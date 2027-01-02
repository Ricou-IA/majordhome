-- ============================================================================
-- 20270109_2 — Droits, lot 3 : entretiens, SAV et devis tenus par la base
--
-- Spec docs/superpowers/specs/2026-12-30-refonte-droits-design.md, lot 3. Une carte d'entretien ou de
-- SAV s'écrivait sous « Clients : modifier » : un commercial sans droit sur le SAV pouvait en déplacer
-- les cartes. Un déclencheur juge maintenant CE QUI CHANGE, comme pour les leads (20270108_2).
-- Les devis reçoivent la portée « les siens » : celui que j'ai créé, ou dont le lead m'est attribué.
--
-- Gestes relevés dans le journal d'audit (60 jours) et gardés au technicien : clôturer, compte rendu et
-- notes d'un SAV, marquer encaissé, ouvrir une demande depuis un certificat.
-- Écart voulu (spec § 15) : il ne change plus le devis, les pièces ni l'urgence d'un SAV.
--
-- Dépend de 20270109_1. Répétée : scripts/migration-rehearsal/assert-droits-interventions.sql.
-- Retour arrière : DROP TRIGGER aa_interventions_garde_droits, et les policies d'avant.
-- ============================================================================

-- ── 1. Entretiens et SAV ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION majordhome.interventions_garde_droits()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public', 'pg_temp'
AS $function$
DECLARE
  c_techniques constant text[] := ARRAY['updated_at','location_lat','location_lng'];
  c_planning   constant text[] := ARRAY['scheduled_date','scheduled_time_start','scheduled_time_end','slot_date','slot_start_time',
    'slot_end_time','slot_notes','technician_id','technician_name','planned_team_size','planned_days','status','includes_entretien',
    'sav_description','sav_urgency']; -- la fenêtre de RDV complète la demande en cours
  c_terrain    constant text[] := ARRAY['work_performed','report_notes','report_date','parts_replaced','duration_minutes','is_billable',
    'photo_before_url','photo_after_url','photos_extra','signature_url','signed_at','signed_by_name','metadata','tags',
    'sav_description','status','scheduled_date','contract_id','equipment_id'];
  c_certificat constant text[] := ARRAY['status','report_notes','report_date','scheduled_date','technician_id','technician_name','contract_id'];
  c_client     constant text[] := ARRAY['client_id','project_id','contract_id','equipment_id','tags'];
  v_org        uuid := majordhome.project_org_id(NEW.project_id);
  v_sav        boolean;
  v_entretien  boolean;
  v_planning   boolean;
  v_terrain    boolean;
  v_devis      boolean;
  v_bureau     boolean;
  v_cles       text[];
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    v_sav       := NEW.intervention_type::text = 'sav';
    v_entretien := NEW.intervention_type::text = 'entretien';
    IF v_sav THEN
      -- Une demande naît aussi d'un certificat ou d'une pièce rangée : « Clients : modifier » suffit (Eric 2026-11-12).
      IF majordhome.role_can(v_org, 'sav', 'create') OR majordhome.role_can(v_org, 'sav', 'cloturer')
         OR majordhome.role_can(v_org, 'clients', 'edit') THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'droit_sav_creer' USING ERRCODE = '42501', HINT = 'Vos droits ne permettent pas d''ouvrir une demande SAV.';
    ELSIF v_entretien THEN
      IF majordhome.role_can(v_org, 'entretiens', 'create') OR majordhome.role_can(v_org, 'entretiens', 'edit')
         OR majordhome.role_can(v_org, 'planning', 'create') THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'droit_entretien_creer' USING ERRCODE = '42501', HINT = 'Vos droits ne permettent pas de créer un entretien.';
    END IF;
    IF majordhome.role_can(v_org, 'clients', 'edit') OR majordhome.role_can(v_org, 'planning', 'create') THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'droit_entretien_creer' USING ERRCODE = '42501', HINT = 'Vos droits ne permettent pas de créer cette intervention.';
  END IF;

  v_org       := majordhome.project_org_id(OLD.project_id);
  v_sav       := OLD.intervention_type::text = 'sav';
  v_entretien := OLD.intervention_type::text = 'entretien';

  -- Qui modifie ce type de carte modifie tout. Un SAV fait avec l'entretien se suit côté Entretiens.
  IF (CASE WHEN v_sav       THEN majordhome.role_can(v_org, 'sav', 'edit')
                                OR (COALESCE(OLD.includes_entretien, false) AND majordhome.role_can(v_org, 'entretiens', 'edit'))
          WHEN v_entretien THEN majordhome.role_can(v_org, 'entretiens', 'edit')
          ELSE majordhome.role_can(v_org, 'clients', 'edit') END) THEN
    RETURN NEW;
  END IF;

  v_cles := majordhome.cles_modifiees(to_jsonb(OLD), to_jsonb(NEW));
  v_cles := ARRAY(SELECT unnest(v_cles) EXCEPT SELECT unnest(c_techniques));
  IF cardinality(v_cles) = 0 THEN RETURN NEW; END IF;

  -- Sinon : ce qu'entraîne un geste permis ailleurs, sur les colonnes de CE geste.
  v_planning := majordhome.role_can(v_org, 'planning', 'create');
  v_terrain  := v_sav AND majordhome.role_can(v_org, 'sav', 'cloturer');
  v_devis    := v_sav AND majordhome.portee(v_org, 'devis', 'edit') <> 'aucun';
  v_bureau   := v_entretien AND majordhome.role_can(v_org, 'entretiens', 'certificats');

  IF 'workflow_status' = ANY (v_cles) THEN
    IF (v_planning AND NEW.workflow_status IN ('planifie', 'a_planifier') AND COALESCE(OLD.workflow_status, '') NOT IN ('realise', 'facture'))
       -- « Intervention faite », et le retour en arrière si le RDV n'a pas pu être inscrit (savCloture)
       OR (v_terrain AND (NEW.workflow_status = 'realise' OR OLD.workflow_status = 'realise') AND 'facture' NOT IN (COALESCE(OLD.workflow_status, ''), NEW.workflow_status))
       OR (((OLD.workflow_status = 'realise' AND NEW.workflow_status = 'facture') OR (OLD.workflow_status = 'facture' AND NEW.workflow_status = 'realise'))
           AND (majordhome.role_can(v_org, 'facturation', 'encaisser') OR majordhome.role_can(v_org, 'facturation', 'emettre')))
       OR (v_devis AND NEW.workflow_status IN ('demande', 'devis_envoye', 'pieces_commandees', 'a_planifier')
           AND COALESCE(OLD.workflow_status, '') NOT IN ('planifie', 'realise', 'facture'))
       OR (v_bureau AND NEW.workflow_status IN ('planifie', 'realise') AND OLD.workflow_status IN ('planifie', 'realise')) THEN
      v_cles := array_remove(v_cles, 'workflow_status');
    END IF;
  END IF;
  IF v_planning THEN v_cles := ARRAY(SELECT unnest(v_cles) EXCEPT SELECT unnest(c_planning)); END IF;
  IF v_terrain  THEN v_cles := ARRAY(SELECT unnest(v_cles) EXCEPT SELECT unnest(c_terrain)); END IF;
  IF v_bureau   THEN v_cles := ARRAY(SELECT unnest(v_cles) EXCEPT SELECT unnest(c_certificat)); END IF;
  IF v_devis    THEN v_cles := ARRAY(SELECT unnest(v_cles) EXCEPT SELECT unnest(ARRAY['devis_amount','devis_status'])); END IF;
  IF majordhome.role_can(v_org, 'facturation', 'emettre') THEN
    v_cles := ARRAY(SELECT unnest(v_cles) EXCEPT SELECT unnest(ARRAY['invoice_id','invoiced_at','contract_id']));
  END IF;
  IF majordhome.role_can(v_org, 'clients', 'edit') THEN
    v_cles := ARRAY(SELECT unnest(v_cles) EXCEPT SELECT unnest(c_client));
  END IF;
  IF cardinality(v_cles) = 0 THEN RETURN NEW; END IF;

  RAISE EXCEPTION USING MESSAGE = CASE WHEN v_sav THEN 'droit_sav_modifier' ELSE 'droit_entretien_modifier' END,
    ERRCODE = '42501', DETAIL = array_to_string(v_cles, ', '),
    HINT = CASE WHEN v_sav THEN 'Vos droits ne permettent pas de modifier ce SAV.' ELSE 'Vos droits ne permettent pas de modifier cet entretien.' END;
END;
$function$;

DROP TRIGGER IF EXISTS aa_interventions_garde_droits ON majordhome.interventions;
CREATE TRIGGER aa_interventions_garde_droits BEFORE INSERT OR UPDATE ON majordhome.interventions
  FOR EACH ROW EXECUTE FUNCTION majordhome.interventions_garde_droits();

-- La policy vérifie l'adhésion active, le déclencheur juge le geste (son refus se dit ; celui d'une
-- policy serait muet : 0 ligne modifiée). Supprimer reste à l'administrateur, policy inchangée.
DROP POLICY IF EXISTS interventions_insert_role_can ON majordhome.interventions;
DROP POLICY IF EXISTS interventions_update_role_can ON majordhome.interventions;
DROP POLICY IF EXISTS interventions_insert_membre ON majordhome.interventions;
CREATE POLICY interventions_insert_membre ON majordhome.interventions FOR INSERT TO authenticated
  WITH CHECK (majordhome.user_effective_role(majordhome.project_org_id(project_id)) IS NOT NULL);
DROP POLICY IF EXISTS interventions_update_membre ON majordhome.interventions;
CREATE POLICY interventions_update_membre ON majordhome.interventions FOR UPDATE TO authenticated
  USING (majordhome.user_effective_role(majordhome.project_org_id(project_id)) IS NOT NULL)
  WITH CHECK (majordhome.user_effective_role(majordhome.project_org_id(project_id)) IS NOT NULL);

-- ── 2. Visites d'entretien et certificats (ils étaient à tout membre) ───────
DROP POLICY IF EXISTS maintenance_visits_insert ON majordhome.maintenance_visits;
DROP POLICY IF EXISTS maintenance_visits_update ON majordhome.maintenance_visits;
DROP POLICY IF EXISTS maintenance_visits_delete ON majordhome.maintenance_visits;
-- « Programmer » note aussi un passage refusé pendant la campagne d'appels.
CREATE POLICY maintenance_visits_insert ON majordhome.maintenance_visits FOR INSERT TO authenticated
  WITH CHECK (majordhome.role_can(org_id, 'entretiens', 'edit') OR majordhome.role_can(org_id, 'entretiens', 'certificats')
              OR majordhome.role_can(org_id, 'entretiens', 'programmer'));
CREATE POLICY maintenance_visits_update ON majordhome.maintenance_visits FOR UPDATE TO authenticated
  USING (majordhome.role_can(org_id, 'entretiens', 'edit') OR majordhome.role_can(org_id, 'entretiens', 'certificats')
         OR majordhome.role_can(org_id, 'entretiens', 'programmer'))
  WITH CHECK (majordhome.role_can(org_id, 'entretiens', 'edit') OR majordhome.role_can(org_id, 'entretiens', 'certificats')
              OR majordhome.role_can(org_id, 'entretiens', 'programmer'));
CREATE POLICY maintenance_visits_delete ON majordhome.maintenance_visits FOR DELETE TO authenticated
  USING (majordhome.role_can(org_id, 'entretiens', 'edit'));

CREATE OR REPLACE FUNCTION public.maintenance_visit_clear(p_visit_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_visit        majordhome.maintenance_visits%ROWTYPE;
  v_card_id      uuid;
  v_card_wf      text;
  v_card_type    text;
  v_rdv_date     date;
  v_reverted_to  text := NULL;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_visit_id IS NULL THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_visit FROM majordhome.maintenance_visits WHERE id = p_visit_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'visit_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- Autoriser positivement (cf. CLAUDE.md) : NULL = refus.
  IF majordhome.role_can(v_visit.org_id, 'entretiens', 'edit') IS NOT TRUE THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;

  -- ── 1. Carte Kanban : seule une visite réalisée de l'année en cours l'a fait bouger ───
  IF v_visit.status = 'completed'
     AND v_visit.visit_year = date_part('year', (now() AT TIME ZONE 'Europe/Paris'))::int
  THEN
    -- Même cible que sync_intervention_from_visit (racine la plus récente du contrat),
    -- restreinte aux entretiens ; la visite peut aussi porter sa carte (recordRootVisit).
    IF v_visit.intervention_id IS NOT NULL THEN
      SELECT id, workflow_status, intervention_type INTO v_card_id, v_card_wf, v_card_type
      FROM majordhome.interventions WHERE id = v_visit.intervention_id AND parent_id IS NULL;
    END IF;
    IF v_card_id IS NULL THEN
      SELECT id, workflow_status, intervention_type INTO v_card_id, v_card_wf, v_card_type
      FROM majordhome.interventions
      WHERE contract_id = v_visit.contract_id
        AND parent_id IS NULL
        AND intervention_type = 'entretien'
      ORDER BY created_at DESC
      LIMIT 1;
    END IF;

    IF v_card_id IS NOT NULL AND v_card_type = 'entretien' THEN
      IF v_card_wf = 'facture' THEN
        RAISE EXCEPTION 'visite_facturee' USING ERRCODE = 'P0001';
      END IF;

      IF v_card_wf = 'realise' THEN
        IF EXISTS (
          SELECT 1
          FROM majordhome.certificats ce
          JOIN majordhome.interventions c ON c.id = ce.intervention_id
          WHERE (c.id = v_card_id OR c.parent_id = v_card_id)
            AND ce.statut = 'signe'
        ) THEN
          RAISE EXCEPTION 'certificat_signe' USING ERRCODE = 'P0001';
        END IF;

        -- Un RDV planning encore lié ⇒ la carte était « Planifié » ; sinon « À planifier ».
        SELECT max(a.scheduled_date::date) INTO v_rdv_date
        FROM majordhome.appointments a
        WHERE a.intervention_id = v_card_id
          AND a.status IS DISTINCT FROM 'cancelled';

        IF v_rdv_date IS NOT NULL THEN
          v_reverted_to := 'planifie';
          UPDATE majordhome.interventions
             SET workflow_status = 'planifie',
                 status          = 'scheduled',
                 scheduled_date  = v_rdv_date,
                 report_date     = NULL,
                 updated_at      = now()
           WHERE id = v_card_id;
        ELSE
          v_reverted_to := 'a_planifier';
          UPDATE majordhome.interventions
             SET workflow_status = 'a_planifier',
                 status          = 'scheduled',
                 scheduled_date  = NULL,
                 report_date     = NULL,
                 updated_at      = now()
           WHERE id = v_card_id;
        END IF;
      END IF;
    END IF;
  END IF;

  -- ── 2. La visite elle-même ───────────────────────────────────────────────────────
  DELETE FROM majordhome.maintenance_visits WHERE id = p_visit_id;

  RETURN jsonb_build_object(
    'visit_id',         p_visit_id,
    'visit_year',       v_visit.visit_year,
    'card_id',          CASE WHEN v_reverted_to IS NULL THEN NULL ELSE v_card_id END,
    'card_reverted_to', v_reverted_to
  );
END;
$function$
;

DROP POLICY IF EXISTS certificats_org_members ON majordhome.certificats;
DROP POLICY IF EXISTS certificats_select ON majordhome.certificats;
CREATE POLICY certificats_select ON majordhome.certificats FOR SELECT TO authenticated
  USING (org_id IN (SELECT om.org_id FROM core.organization_members om WHERE om.user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS certificats_insert ON majordhome.certificats;
CREATE POLICY certificats_insert ON majordhome.certificats FOR INSERT TO authenticated
  WITH CHECK (majordhome.role_can(org_id, 'entretiens', 'edit') OR majordhome.role_can(org_id, 'entretiens', 'certificats'));
DROP POLICY IF EXISTS certificats_update ON majordhome.certificats;
CREATE POLICY certificats_update ON majordhome.certificats FOR UPDATE TO authenticated
  USING (majordhome.role_can(org_id, 'entretiens', 'edit') OR majordhome.role_can(org_id, 'entretiens', 'certificats'))
  WITH CHECK (majordhome.role_can(org_id, 'entretiens', 'edit') OR majordhome.role_can(org_id, 'entretiens', 'certificats'));
-- Seul le certificat « conforme » du bureau se retire (certificats.service.js, deleteAllege).
DROP POLICY IF EXISTS certificats_delete ON majordhome.certificats;
CREATE POLICY certificats_delete ON majordhome.certificats FOR DELETE TO authenticated
  USING (mode = 'allege' AND majordhome.role_can(org_id, 'entretiens', 'certificats'));

-- ── 3. Devis : « les siens » ────────────────────────────────────────────────
/* Mon devis : je l'ai créé, ou son lead m'est attribué (devisEstLeMien, src/lib/perimetre.js). */
CREATE OR REPLACE FUNCTION majordhome.devis_est_le_mien(p_org_id uuid, p_created_by uuid, p_lead_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT COALESCE(p_created_by = auth.uid(), false)
      OR EXISTS (SELECT 1 FROM majordhome.leads l
                  WHERE l.id = p_lead_id AND l.assigned_user_id IN (SELECT majordhome.mes_fiches_commerciales(p_org_id)));
$function$;

/* Un droit sur UN devis : pour les edges, au jeton de l'utilisateur (devis-accord). */
CREATE OR REPLACE FUNCTION public.devis_can(p_quote_id uuid, p_action text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT COALESCE((SELECT majordhome.role_can_sur(q.org_id, 'devis', p_action, majordhome.devis_est_le_mien(q.org_id, q.created_by, q.lead_id))
                     FROM majordhome.quotes q WHERE q.id = p_quote_id), false);
$function$;

DROP POLICY IF EXISTS quotes_update_role_can ON majordhome.quotes;
CREATE POLICY quotes_update_role_can ON majordhome.quotes FOR UPDATE TO authenticated
  USING (majordhome.role_can_sur(org_id, 'devis', 'edit', majordhome.devis_est_le_mien(org_id, created_by, lead_id)))
  WITH CHECK (majordhome.role_can_sur(org_id, 'devis', 'edit', majordhome.devis_est_le_mien(org_id, created_by, lead_id)));

CREATE OR REPLACE FUNCTION majordhome.quote_lignes_modifiables(p_quote_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT COALESCE((
    SELECT majordhome.role_can_sur(q.org_id, 'devis', 'edit', majordhome.devis_est_le_mien(q.org_id, q.created_by, q.lead_id))
        OR (q.created_by = auth.uid() AND majordhome.role_can(q.org_id, 'devis', 'create'))
      FROM majordhome.quotes q WHERE q.id = p_quote_id), false);
$function$;

/* Le lead suit un devis que JE peux modifier (envoyé, accepté) : appelé par leads_garde_droits. */
CREATE OR REPLACE FUNCTION majordhome.lead_a_un_devis_modifiable(p_org_id uuid, p_lead_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM majordhome.quotes q
                  WHERE q.lead_id = p_lead_id
                    AND majordhome.role_can_sur(p_org_id, 'devis', 'edit', majordhome.devis_est_le_mien(q.org_id, q.created_by, q.lead_id)))
      OR (majordhome.role_can(p_org_id, 'devis', 'edit')
          AND EXISTS (SELECT 1 FROM majordhome.lead_pennylane_quotes p WHERE p.lead_id = p_lead_id AND p.ejected_at IS NULL));
$function$;

-- Gardes de 20270108_2, mêmes corps : seule la lecture de « Devis : modifier » change.
CREATE OR REPLACE FUNCTION majordhome.leads_garde_droits()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public', 'pg_temp'
AS $function$
DECLARE
  -- Valeurs calculées ou techniques : elles ne disent rien de l'affaire.
  c_techniques constant text[] := ARRAY['updated_at','status_changed_at','sort_order','latitude','longitude',
    'geocoded_at','zone','email_sent','email_unsubscribed_at','email_unsubscribe_reason'];
  c_planning   constant text[] := ARRAY['appointment_date','appointment_id'];
  c_devis      constant text[] := ARRAY['quote_sent_date','order_amount_ht','estimated_revenue','won_date','project_family_key'];
  c_client     constant text[] := ARRAY['client_id','project_id','converted_date'];
  -- Colonnes de chantier restées sur le lead (avant l'entité chantier, 20260930_16).
  c_chantier   constant text[] := ARRAY['chantier_status','equipment_order_status','materials_order_status','estimated_date',
    'chantier_notes','planification_date','pv_reception_path','planned_team_size','planned_days'];
  v_cles     text[];
  v_planning boolean;
  v_devis    boolean;
  v_avant    int;
  v_apres    int;
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    -- Un RDV posé sur un client sans lead en crée un (appointmentActivation) : droit du planning.
    IF (majordhome.role_can(NEW.org_id, 'pipeline', 'create') OR majordhome.role_can(NEW.org_id, 'planning', 'create')) IS NOT TRUE THEN
      RAISE EXCEPTION 'droit_lead_creer' USING ERRCODE = '42501', HINT = 'Vos droits ne permettent pas de créer un lead.';
    END IF;
    RETURN NEW;
  END IF;

  IF majordhome.user_effective_role(OLD.org_id) = 'org_admin' THEN RETURN NEW; END IF;

  v_cles := majordhome.cles_modifiees(to_jsonb(OLD), to_jsonb(NEW));
  v_cles := ARRAY(SELECT unnest(v_cles) EXCEPT SELECT unnest(c_techniques));
  IF cardinality(v_cles) = 0 THEN RETURN NEW; END IF;

  v_planning := majordhome.role_can(OLD.org_id, 'planning', 'create');

  -- Attribution : changer de commercial demande « Attribuer ». Poser le premier (lead sans commercial,
  -- commercial du RDV, secteur) relève aussi de qui modifie des leads ou tient le planning.
  IF 'assigned_user_id' = ANY (v_cles) THEN
    IF (majordhome.role_can(OLD.org_id, 'pipeline', 'assign')
        OR (OLD.assigned_user_id IS NULL
            AND (v_planning OR majordhome.portee(OLD.org_id, 'pipeline', 'edit') <> 'aucun'))) IS NOT TRUE THEN
      RAISE EXCEPTION 'droit_lead_attribuer' USING ERRCODE = '42501',
        HINT = 'Vos droits ne permettent pas de changer le commercial de ce lead.';
    END IF;
    v_cles := array_remove(v_cles, 'assigned_user_id');
  END IF;

  IF cardinality(v_cles) = 0
     OR majordhome.lead_modifiable(OLD.org_id, COALESCE(OLD.assigned_user_id, NEW.assigned_user_id)) THEN
    RETURN NEW;
  END IF;

  -- Sans le droit de modifier ce lead : seulement ce qu'entraîne un geste permis ailleurs.
  v_devis := majordhome.lead_a_un_devis_modifiable(OLD.org_id, OLD.id);

  IF 'status_id' = ANY (v_cles) THEN
    SELECT display_order INTO v_avant FROM majordhome.statuses WHERE id = OLD.status_id;
    SELECT display_order INTO v_apres FROM majordhome.statuses WHERE id = NEW.status_id;
    IF (v_planning AND v_apres = 3 AND COALESCE(v_avant, 0) < 3)   -- RDV posé → « RDV planifié »
       OR (v_devis AND v_apres IN (4, 5)) THEN                     -- devis envoyé, devis accepté
      v_cles := array_remove(v_cles, 'status_id');
    END IF;
  END IF;
  IF v_planning THEN v_cles := ARRAY(SELECT unnest(v_cles) EXCEPT SELECT unnest(c_planning)); END IF;
  IF v_devis    THEN v_cles := ARRAY(SELECT unnest(v_cles) EXCEPT SELECT unnest(c_devis || 'chantier_status'::text)); END IF;
  IF majordhome.role_can(OLD.org_id, 'clients', 'edit') THEN
    v_cles := ARRAY(SELECT unnest(v_cles) EXCEPT SELECT unnest(c_client));
  END IF;
  IF majordhome.role_can(OLD.org_id, 'chantiers', 'edit') THEN
    v_cles := ARRAY(SELECT unnest(v_cles) EXCEPT SELECT unnest(c_chantier));
  END IF;
  IF cardinality(v_cles) = 0 THEN RETURN NEW; END IF;

  RAISE EXCEPTION 'droit_lead_modifier' USING ERRCODE = '42501',
    DETAIL = array_to_string(v_cles, ', '),
    HINT = 'Vos droits ne permettent pas de modifier ce lead.';
END;
$function$;

CREATE OR REPLACE FUNCTION majordhome.chantiers_garde_droits()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public', 'pg_temp'
AS $function$
DECLARE
  c_techniques constant text[] := ARRAY['updated_at','sort_order','realized_date'];
  c_pv         constant text[] := ARRAY['pv_reception_path','pv_levee_path'];
  c_planning   constant text[] := ARRAY['planification_date','planned_team_size','planned_days','estimated_date'];
  v_cles text[];
  v_mien boolean;
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    -- Naît d'un lead gagné, d'un devis accepté ou d'un chantier scindé.
    IF majordhome.portee(NEW.org_id, 'pipeline', 'edit') = 'aucun'
       AND majordhome.portee(NEW.org_id, 'chantiers', 'edit') = 'aucun'
       AND majordhome.portee(NEW.org_id, 'devis', 'edit') = 'aucun' THEN
      RAISE EXCEPTION 'droit_chantier_modifier' USING ERRCODE = '42501', HINT = 'Vos droits ne permettent pas de créer un chantier.';
    END IF;
    RETURN NEW;
  END IF;

  IF majordhome.role_can(OLD.org_id, 'chantiers', 'edit') THEN RETURN NEW; END IF;

  v_cles := majordhome.cles_modifiees(to_jsonb(OLD), to_jsonb(NEW));
  v_cles := ARRAY(SELECT unnest(v_cles) EXCEPT SELECT unnest(c_techniques));
  IF cardinality(v_cles) = 0 THEN RETURN NEW; END IF;

  v_mien := majordhome.chantier_est_le_mien(OLD.org_id, OLD.id, OLD.lead_id);
  IF majordhome.role_can_sur(OLD.org_id, 'chantiers', 'edit', v_mien) THEN RETURN NEW; END IF;

  -- Réceptionner une pose : Planifié → Réceptionné, et le PV.
  IF majordhome.role_can_sur(OLD.org_id, 'chantiers', 'receptionner', v_mien) THEN
    v_cles := ARRAY(SELECT unnest(v_cles) EXCEPT SELECT unnest(c_pv));
    IF OLD.chantier_status = 'planification' AND NEW.chantier_status = 'realise' THEN
      v_cles := array_remove(v_cles, 'chantier_status');
    END IF;
  END IF;
  -- Poser ou annuler un RDV d'installation déplace la carte entre « À planifier » et « Planifié ».
  IF majordhome.role_can(OLD.org_id, 'planning', 'create') THEN
    v_cles := ARRAY(SELECT unnest(v_cles) EXCEPT SELECT unnest(c_planning));
    IF NEW.chantier_status IN ('commande_recue', 'planification') THEN
      v_cles := array_remove(v_cles, 'chantier_status');
    END IF;
  END IF;
  IF cardinality(v_cles) = 0 THEN RETURN NEW; END IF;

  RAISE EXCEPTION 'droit_chantier_modifier' USING ERRCODE = '42501',
    DETAIL = array_to_string(v_cles, ', '),
    HINT = 'Vos droits ne permettent pas de modifier ce chantier.';
END;
$function$;

-- L'écran sait à qui est le lead d'un devis (colonne ajoutée en fin de liste).
CREATE OR REPLACE VIEW public.majordhome_quotes WITH (security_invoker = true) AS
 SELECT q.id,
    q.org_id,
    q.quote_number,
    q.lead_id,
    q.client_id,
    q.status,
    q.subject,
    q.validity_days,
    q.validity_date,
    q.total_ht,
    q.total_tva,
    q.total_ttc,
    q.global_discount_percent,
    q.conditions,
    q.notes_internes,
    q.sent_at,
    q.accepted_at,
    q.refused_at,
    q.quote_pdf_path,
    q.pennylane_quote_id,
    q.pennylane_synced_at,
    q.created_by,
    q.created_at,
    q.updated_at,
    COALESCE(c.first_name, l.first_name) AS client_first_name,
    COALESCE(c.last_name, l.last_name) AS client_last_name,
    COALESCE(s.societe, NULLIF(concat_ws(' '::text, c.first_name, c.last_name), ''::text), NULLIF(concat_ws(' '::text, l.first_name, l.last_name), ''::text), ''::text) AS client_display_name,
    COALESCE(c.address, l.address) AS client_address,
    COALESCE(c.postal_code, l.postal_code) AS client_postal_code,
    COALESCE(c.city, l.city) AS client_city,
    COALESCE(c.phone, l.phone) AS client_phone,
    COALESCE(c.email, l.email) AS client_email,
    l.first_name AS lead_first_name,
    l.last_name AS lead_last_name,
    l.status_id AS lead_status_id,
    q.commentaire,
    q.intervention_id,
    s.societe AS client_company_name,
    l.assigned_user_id AS lead_assigned_user_id
   FROM ((((majordhome.quotes q
     LEFT JOIN majordhome.clients c ON ((c.id = q.client_id)))
     LEFT JOIN majordhome.leads l ON ((l.id = q.lead_id)))
     LEFT JOIN majordhome.clients f ON ((f.id = COALESCE(q.client_id, l.client_id))))
     CROSS JOIN LATERAL ( SELECT
                CASE
                    WHEN ((f.id IS NULL) OR ((f.client_category)::text = ANY (ARRAY['entreprise'::text, 'public'::text]))) THEN COALESCE(NULLIF(btrim(f.company_name), ''::text), NULLIF(btrim(l.company_name), ''::text))
                    ELSE NULL::text
                END AS societe) s);

-- ── 4. Droits d'exécution ───────────────────────────────────────────────────
REVOKE ALL ON FUNCTION majordhome.interventions_garde_droits()                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION majordhome.devis_est_le_mien(uuid, uuid, uuid)          FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION majordhome.lead_a_un_devis_modifiable(uuid, uuid)       FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.devis_can(uuid, text)                            FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.devis_est_le_mien(uuid, uuid, uuid)       TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION majordhome.lead_a_un_devis_modifiable(uuid, uuid)    TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.devis_can(uuid, text)                         TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

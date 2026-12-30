-- ============================================================================
-- 20270108_2 — Droits : la base tient la grille en écriture (leads, chantiers, lignes de devis),
--              et la recherche de leads suit la portée
--
-- Spec docs/superpowers/specs/2026-12-30-refonte-droits-design.md, lot 2. `update_majordhome_lead`
-- et une vingtaine d'autres fonctions n'exigeaient que d'être membre de l'entreprise : un technicien
-- pouvait modifier n'importe quel lead par l'API.
--
-- UNE garde par table, en déclencheur, plutôt qu'une ligne recopiée dans chaque fonction : elle
-- compare l'avant et l'après, et demande le droit qui correspond à CE QUI CHANGE. Aucune voie
-- d'écriture n'y échappe, y compris celles qu'on ajoutera.
--   - Pas d'utilisateur (crons, Pennylane, formulaires du site, edges) : rien n'est retenu.
--   - Écriture faite par un autre déclencheur : rien n'est retenu (conséquence d'un geste permis).
--   - Conséquence d'un geste d'un autre module (RDV posé, devis envoyé, fiche client créée) : retenue
--     sur les colonnes que ce geste touche, sous le droit de CE module.
--
-- Dépend de 20270108_1. Répétée : scripts/migration-rehearsal/assert-droits-gardes.sql.
-- Retour arrière : DROP TRIGGER aa_leads_garde_droits / aa_chantiers_garde_droits /
-- aa_lead_interactions_garde_droits / aa_lead_pennylane_quotes_garde_droits, et les policies d'avant.
-- ============================================================================

-- ── 1. Leads ────────────────────────────────────────────────────────────────
/* Clés dont la valeur diffère entre deux versions d'une ligne. */
CREATE OR REPLACE FUNCTION majordhome.cles_modifiees(p_avant jsonb, p_apres jsonb)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT COALESCE(array_agg(n.key), '{}'::text[])
    FROM jsonb_each(p_apres) n
   WHERE n.value IS DISTINCT FROM p_avant -> n.key;
$function$;

/* Puis-je modifier ce lead ? (droit « Leads : modifier », sur ce lead-là) */
CREATE OR REPLACE FUNCTION majordhome.lead_modifiable(p_org_id uuid, p_assigned_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT majordhome.role_can_sur(p_org_id, 'pipeline', 'edit',
           p_assigned_user_id IN (SELECT majordhome.mes_fiches_commerciales(p_org_id)));
$function$;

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
  v_devis := majordhome.role_can(OLD.org_id, 'devis', 'edit')
    AND (EXISTS (SELECT 1 FROM majordhome.quotes q WHERE q.lead_id = OLD.id)
      OR EXISTS (SELECT 1 FROM majordhome.lead_pennylane_quotes p WHERE p.lead_id = OLD.id AND p.ejected_at IS NULL));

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

-- « aa_ » : avant les autres déclencheurs BEFORE (ordre alphabétique), pour ne juger que ce que la personne a changé.
DROP TRIGGER IF EXISTS aa_leads_garde_droits ON majordhome.leads;
CREATE TRIGGER aa_leads_garde_droits BEFORE INSERT OR UPDATE ON majordhome.leads
  FOR EACH ROW EXECUTE FUNCTION majordhome.leads_garde_droits();

-- ── 2. Échanges du suivi moyen et long terme : c'est modifier le lead ───────
CREATE OR REPLACE FUNCTION majordhome.lead_interactions_garde_droits()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public', 'pg_temp'
AS $function$
DECLARE
  v_lead_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.lead_id ELSE NEW.lead_id END;
  v_lead    record;
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN RETURN COALESCE(NEW, OLD); END IF;
  SELECT l.org_id, l.assigned_user_id INTO v_lead FROM majordhome.leads l WHERE l.id = v_lead_id;
  -- Lead déjà parti : suppression en cascade d'un geste d'administrateur.
  IF NOT FOUND OR majordhome.lead_modifiable(v_lead.org_id, v_lead.assigned_user_id) THEN RETURN COALESCE(NEW, OLD); END IF;
  RAISE EXCEPTION 'droit_lead_modifier' USING ERRCODE = '42501', HINT = 'Vos droits ne permettent pas de modifier ce lead.';
END;
$function$;

DROP TRIGGER IF EXISTS aa_lead_interactions_garde_droits ON majordhome.lead_interactions;
CREATE TRIGGER aa_lead_interactions_garde_droits BEFORE INSERT OR UPDATE OR DELETE ON majordhome.lead_interactions
  FOR EACH ROW EXECUTE FUNCTION majordhome.lead_interactions_garde_droits();

-- ── 3. Devis Pennylane rattachés à un lead ──────────────────────────────────
-- Rattacher, détacher, choisir le devis gagnant, déplacer vers un autre chantier : trois modules le
-- font. Le seul geste d'un tiers est de poser la fiche client qu'on vient de créer.
CREATE OR REPLACE FUNCTION majordhome.lead_pennylane_quotes_garde_droits()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public', 'pg_temp'
AS $function$
DECLARE
  v_org uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.org_id ELSE NEW.org_id END;
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN RETURN COALESCE(NEW, OLD); END IF;
  IF majordhome.portee(v_org, 'pipeline', 'edit') <> 'aucun'
     OR majordhome.role_can(v_org, 'devis', 'edit')
     OR majordhome.role_can(v_org, 'chantiers', 'edit') THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'UPDATE'
     AND majordhome.cles_modifiees(to_jsonb(OLD), to_jsonb(NEW)) <@ ARRAY['pennylane_client_id']
     AND majordhome.role_can(v_org, 'clients', 'edit') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'droit_devis_modifier' USING ERRCODE = '42501', HINT = 'Vos droits ne permettent pas de modifier les devis de ce lead.';
END;
$function$;

DROP TRIGGER IF EXISTS aa_lead_pennylane_quotes_garde_droits ON majordhome.lead_pennylane_quotes;
CREATE TRIGGER aa_lead_pennylane_quotes_garde_droits BEFORE INSERT OR UPDATE OR DELETE ON majordhome.lead_pennylane_quotes
  FOR EACH ROW EXECUTE FUNCTION majordhome.lead_pennylane_quotes_garde_droits();

-- ── 4. Chantiers ────────────────────────────────────────────────────────────
/* Mon chantier : son lead m'est attribué, ou je suis posé dessus au planning (chantierEstLeMien). */
CREATE OR REPLACE FUNCTION majordhome.chantier_est_le_mien(p_org_id uuid, p_chantier_id uuid, p_lead_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM majordhome.leads l
                  WHERE l.id = p_lead_id AND l.assigned_user_id IN (SELECT majordhome.mes_fiches_commerciales(p_org_id)))
      OR EXISTS (SELECT 1 FROM majordhome.mes_poses_au_planning(p_org_id) p WHERE p.chantier_id = p_chantier_id);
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
       AND majordhome.role_can(NEW.org_id, 'devis', 'edit') IS NOT TRUE THEN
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

DROP TRIGGER IF EXISTS aa_chantiers_garde_droits ON majordhome.chantiers;
CREATE TRIGGER aa_chantiers_garde_droits BEFORE INSERT OR UPDATE ON majordhome.chantiers
  FOR EACH ROW EXECUTE FUNCTION majordhome.chantiers_garde_droits();

-- La policy ouvre la porte à qui a UN des droits en jeu ; le déclencheur juge le geste (elle ne voit
-- pas l'avant et l'après, et son refus serait muet : 0 ligne modifiée).
DROP POLICY IF EXISTS chantiers_update_role_can ON majordhome.chantiers;
CREATE POLICY chantiers_update_role_can ON majordhome.chantiers FOR UPDATE TO authenticated
  USING (majordhome.role_can(org_id, 'chantiers', 'edit_own') OR majordhome.role_can(org_id, 'planning', 'create'))
  WITH CHECK (majordhome.role_can(org_id, 'chantiers', 'edit_own') OR majordhome.role_can(org_id, 'planning', 'create'));

-- ── 5. Lignes de devis : elles suivent le devis (elles étaient à tout membre) ─
CREATE OR REPLACE FUNCTION majordhome.quote_lignes_modifiables(p_quote_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT COALESCE((
    SELECT majordhome.role_can(q.org_id, 'devis', 'edit')
        OR (q.created_by = auth.uid() AND majordhome.role_can(q.org_id, 'devis', 'create'))
      FROM majordhome.quotes q WHERE q.id = p_quote_id), false);
$function$;

DROP POLICY IF EXISTS quote_lines_insert ON majordhome.quote_lines;
DROP POLICY IF EXISTS quote_lines_update ON majordhome.quote_lines;
DROP POLICY IF EXISTS quote_lines_delete ON majordhome.quote_lines;
CREATE POLICY quote_lines_insert ON majordhome.quote_lines FOR INSERT TO authenticated
  WITH CHECK (majordhome.quote_lignes_modifiables(quote_id));
CREATE POLICY quote_lines_update ON majordhome.quote_lines FOR UPDATE TO authenticated
  USING (majordhome.quote_lignes_modifiables(quote_id)) WITH CHECK (majordhome.quote_lignes_modifiables(quote_id));
CREATE POLICY quote_lines_delete ON majordhome.quote_lines FOR DELETE TO authenticated
  USING (majordhome.quote_lignes_modifiables(quote_id));

-- ── 6. Recherche de leads : suit « Leads : voir » ───────────────────────────
-- Elle rendait tous les leads de l'entreprise à qui n'en voit que les siens. `p_tous` = contrôle des
-- doublons à la création, qui doit voir toute l'entreprise : l'écran n'en montre que « déjà suivi par … ».
-- Colonnes ajoutées en fin : assigned_user_id, suivi_par.
DROP FUNCTION IF EXISTS public.lead_search(uuid, text, uuid[], integer);
CREATE OR REPLACE FUNCTION public.lead_search(
  p_org_id uuid, p_term text, p_status_ids uuid[] DEFAULT NULL::uuid[], p_limit integer DEFAULT 10, p_tous boolean DEFAULT false)
 RETURNS TABLE(id uuid, first_name text, last_name text, email text, phone text, city text, postal_code text, address text,
               client_id uuid, status_id uuid, status_label text, status_color text, source_name text, created_at timestamp with time zone,
               assigned_user_id uuid, suivi_par text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
WITH tokens AS (
  SELECT t FROM unnest(majordhome.lead_search_tokens(p_term)) AS t
),
droit AS MATERIALIZED (
  SELECT CASE WHEN p_tous OR auth.uid() IS NULL THEN 'tous' ELSE majordhome.portee(p_org_id, 'pipeline', 'view') END AS portee
),
leads AS (
  SELECT l.*,
         -- Meule de foin : identité + contact + ville, sans accent ni casse. Le téléphone
         -- est présent tel que stocké (« 06 10 36 56 72 ») ET en chiffres seuls, pour
         -- qu'une saisie « 0610365672 » le trouve aussi.
         lower(public.unaccent(concat_ws(' ',
           l.first_name, l.last_name, l.email, l.phone,
           regexp_replace(coalesce(l.phone, ''), '\D', '', 'g'),
           l.city
         ))) AS hay
  FROM majordhome.leads l
  WHERE l.org_id = p_org_id
    AND coalesce(l.is_deleted, false) = false
    AND (p_status_ids IS NULL OR l.status_id = ANY (p_status_ids))
    AND ((SELECT portee FROM droit) = 'tous'
         OR ((SELECT portee FROM droit) = 'siens'
             AND l.assigned_user_id IN (SELECT majordhome.mes_fiches_commerciales(p_org_id))))
)
SELECT l.id, l.first_name, l.last_name, l.email, l.phone, l.city, l.postal_code, l.address,
       l.client_id, l.status_id, s.label AS status_label, s.color AS status_color,
       src.name AS source_name, l.created_at, l.assigned_user_id, c.full_name AS suivi_par
FROM leads l
LEFT JOIN majordhome.statuses s     ON s.id = l.status_id
LEFT JOIN majordhome.sources  src   ON src.id = l.source_id
LEFT JOIN majordhome.commercials c  ON c.id = l.assigned_user_id
WHERE EXISTS (SELECT 1 FROM tokens)
  AND NOT EXISTS (SELECT 1 FROM tokens WHERE l.hay NOT LIKE '%' || tokens.t || '%')
ORDER BY l.created_at DESC
LIMIT greatest(1, least(coalesce(p_limit, 10), 50));
$function$;

-- ── 7. Droits d'exécution ───────────────────────────────────────────────────
REVOKE ALL ON FUNCTION majordhome.cles_modifiees(jsonb, jsonb)              FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION majordhome.lead_modifiable(uuid, uuid)               FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION majordhome.chantier_est_le_mien(uuid, uuid, uuid)    FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION majordhome.quote_lignes_modifiables(uuid)            FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION majordhome.leads_garde_droits()                      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION majordhome.lead_interactions_garde_droits()          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION majordhome.lead_pennylane_quotes_garde_droits()      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION majordhome.chantiers_garde_droits()                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_search(uuid, text, uuid[], integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.cles_modifiees(jsonb, jsonb)           TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION majordhome.lead_modifiable(uuid, uuid)            TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION majordhome.chantier_est_le_mien(uuid, uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION majordhome.quote_lignes_modifiables(uuid)         TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lead_search(uuid, text, uuid[], integer, boolean) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

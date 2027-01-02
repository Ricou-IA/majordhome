-- Droits, lot 5 : définitions de production relevées le 2027-01-02, avant 20270112_1 et _2. À rejouer pour revenir en arrière.
-- D'abord la partie 2 (vues, role_can, deux policies), puis la partie 1 (huit fonctions, table de l'historique : ses lignes sont perdues).

-- ── Partie 2 : annule 20270112_2 ──
CREATE VIEW majordhome.v_equipments_maintenance AS
 SELECT e.id,
    e.project_id,
    e.category,
    e.brand,
    e.model,
    e.serial_number,
    e.install_date,
    e.warranty_end_date,
    e.maintenance_frequency_months,
    e.last_maintenance_date,
    e.next_maintenance_due,
    e.contract_type,
    e.contract_tarif,
    e.contract_start_date,
    e.contract_status,
    e.invoice_file_id,
    e.manual_file_id,
    e.status,
    e.notes,
    e.metadata,
    e.created_by,
    e.created_at,
    e.updated_at,
    p.name AS client_name,
    (p.identity ->> 'address'::text) AS client_address,
    (p.identity ->> 'city'::text) AS client_city,
        CASE
            WHEN (e.next_maintenance_due < CURRENT_DATE) THEN 'overdue'::text
            WHEN (e.next_maintenance_due <= (CURRENT_DATE + '30 days'::interval)) THEN 'due_soon'::text
            ELSE 'ok'::text
        END AS maintenance_alert
   FROM (majordhome.equipments e
     JOIN core.projects p ON ((e.project_id = p.id)))
  WHERE (e.status = 'active'::majordhome.equipment_status);
GRANT SELECT, INSERT, UPDATE, DELETE ON majordhome.v_equipments_maintenance TO authenticated;
GRANT SELECT, INSERT, UPDATE ON majordhome.v_equipments_maintenance TO service_role;
GRANT SELECT ON majordhome.v_equipments_maintenance TO baikal_reader;

CREATE VIEW majordhome.v_homes AS
 SELECT p.id AS project_id,
    p.name AS display_name,
    p.org_id,
    p.created_by AS owner_id,
    h.property_type,
    h.qr_status,
    h.listing_status,
    p.created_at
   FROM (core.projects p
     JOIN majordhome.home_details h ON ((p.id = h.project_id)));
GRANT SELECT, INSERT, UPDATE, DELETE ON majordhome.v_homes TO authenticated;
GRANT SELECT, INSERT, UPDATE ON majordhome.v_homes TO service_role;
GRANT SELECT ON majordhome.v_homes TO baikal_reader;

CREATE VIEW majordhome.v_leads_pipeline AS
 SELECT l.id,
    l.first_name,
    l.last_name,
    COALESCE(((l.first_name || ' '::text) || l.last_name), l.first_name, l.last_name, 'Sans nom'::text) AS full_name,
    l.email,
    l.phone,
    l.address,
    l.postal_code,
    l.city,
    l.order_amount_ht,
    l.estimated_revenue,
    l.probability,
    l.notes,
    l.next_action,
    l.next_action_date,
    l.created_date,
    l.converted_date,
    l.lost_reason,
    l.is_deleted,
    l.created_at,
    l.updated_at,
    l.source_id,
    s.name AS source_name,
    s.color AS source_color,
    l.status_id,
    st.label AS status_label,
    st.color AS status_color,
    st.display_order AS status_order,
    st.is_final AS status_is_final,
    st.is_won AS status_is_won,
    l.assigned_user_id,
    p.full_name AS assigned_user_name,
    l.project_id
   FROM (((majordhome.leads l
     LEFT JOIN majordhome.sources s ON ((l.source_id = s.id)))
     LEFT JOIN majordhome.statuses st ON ((l.status_id = st.id)))
     LEFT JOIN core.profiles p ON ((l.assigned_user_id = p.id)))
  WHERE (l.is_deleted = false);
GRANT SELECT, INSERT, UPDATE, DELETE ON majordhome.v_leads_pipeline TO authenticated;
GRANT SELECT, INSERT, UPDATE ON majordhome.v_leads_pipeline TO service_role;
GRANT SELECT ON majordhome.v_leads_pipeline TO baikal_reader;

CREATE VIEW majordhome.v_pipeline_stats AS
 SELECT st.id AS status_id,
    st.label AS status_label,
    st.display_order,
    st.color,
    st.is_final,
    st.is_won,
    count(l.id) AS leads_count,
    COALESCE(sum(l.order_amount_ht), (0)::numeric) AS total_amount,
    COALESCE(sum(l.estimated_revenue), (0)::numeric) AS total_estimated,
    COALESCE(avg(l.probability), (0)::numeric) AS avg_probability
   FROM (majordhome.statuses st
     LEFT JOIN majordhome.leads l ON (((l.status_id = st.id) AND (l.is_deleted = false))))
  GROUP BY st.id, st.label, st.display_order, st.color, st.is_final, st.is_won
  ORDER BY st.display_order;
GRANT SELECT, INSERT, UPDATE, DELETE ON majordhome.v_pipeline_stats TO authenticated;
GRANT SELECT, INSERT, UPDATE ON majordhome.v_pipeline_stats TO service_role;
GRANT SELECT ON majordhome.v_pipeline_stats TO baikal_reader;

CREATE VIEW majordhome.v_planning AS
 SELECT i.id AS intervention_id,
    i.scheduled_date,
    i.scheduled_time_start,
    i.scheduled_time_end,
    i.intervention_type,
    i.status,
    i.technician_id,
    i.technician_name,
    e.category AS equipment_category,
    e.brand AS equipment_brand,
    e.model AS equipment_model,
    p.name AS client_name,
    (p.identity ->> 'address'::text) AS client_address,
    (p.identity ->> 'city'::text) AS client_city,
    (p.identity ->> 'phone'::text) AS client_phone
   FROM ((majordhome.interventions i
     LEFT JOIN majordhome.equipments e ON ((i.equipment_id = e.id)))
     JOIN core.projects p ON ((i.project_id = p.id)));
GRANT SELECT, INSERT, UPDATE, DELETE ON majordhome.v_planning TO authenticated;
GRANT SELECT, INSERT, UPDATE ON majordhome.v_planning TO service_role;
GRANT SELECT ON majordhome.v_planning TO baikal_reader;

CREATE OR REPLACE FUNCTION majordhome.role_can(p_org_id uuid, p_resource text, p_action text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
BEGIN
  -- Ancien nom de « modifier les siens » : l'edge chantier-pv et les pages ouvertes avant la mise à
  -- jour l'appellent encore. Le technicien y passait pour le PV : c'est « réceptionner » aujourd'hui.
  IF p_action = 'edit_own' THEN
    RETURN majordhome.portee(p_org_id, p_resource, 'edit') <> 'aucun'
        OR (p_resource = 'chantiers' AND majordhome.portee(p_org_id, 'chantiers', 'receptionner') <> 'aucun');
  END IF;
  IF p_action = 'view' THEN
    RETURN majordhome.portee(p_org_id, p_resource, p_action) <> 'aucun';
  END IF;
  RETURN majordhome.portee(p_org_id, p_resource, p_action) = 'tous';
END;
$function$;
ALTER POLICY leads_update_role_can ON majordhome.leads
  USING (majordhome.role_can(org_id, 'pipeline', 'edit') OR majordhome.role_can(org_id, 'pipeline', 'edit_own'))
  WITH CHECK (majordhome.role_can(org_id, 'pipeline', 'edit') OR majordhome.role_can(org_id, 'pipeline', 'edit_own'));
ALTER POLICY chantiers_update_role_can ON majordhome.chantiers
  USING (majordhome.role_can(org_id, 'chantiers', 'edit_own') OR majordhome.role_can(org_id, 'planning', 'create'))
  WITH CHECK (majordhome.role_can(org_id, 'chantiers', 'edit_own') OR majordhome.role_can(org_id, 'planning', 'create'));

-- ── Partie 1 : annule 20270112_1 ──
CREATE OR REPLACE FUNCTION public.org_upsert_role_permission(p_org_id uuid, p_role text, p_resource text, p_action text, p_allowed boolean, p_portee text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_modele text;
  v_defaut majordhome.app_role_permissions;
  v_portee text;
BEGIN
  PERFORM majordhome.org_roles_require_admin(p_org_id);
  IF p_role IS NULL OR p_role = 'org_admin' OR p_allowed IS NULL THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;

  v_modele := COALESCE((SELECT o.base_role FROM majordhome.org_roles o WHERE o.org_id = p_org_id AND o.code = p_role), p_role);
  SELECT * INTO v_defaut FROM majordhome.app_role_permissions
   WHERE role = v_modele AND resource = p_resource AND action = p_action;
  IF v_defaut.role IS NULL THEN
    RAISE EXCEPTION 'droit_inconnu' USING ERRCODE = '22023', DETAIL = p_resource || '.' || p_action;
  END IF;
  IF v_defaut.verrou THEN
    RAISE EXCEPTION 'droit_verrouille' USING ERRCODE = '42501', HINT = 'Ce droit reste à l''administrateur.';
  END IF;
  IF p_portee IS NOT NULL AND (p_portee NOT IN ('siens', 'tous') OR (p_portee = 'siens' AND NOT v_defaut.portees)) THEN
    RAISE EXCEPTION 'portee_invalide' USING ERRCODE = '22023', DETAIL = p_portee;
  END IF;

  -- Droit à portée coché sans portée (ancien site) : celle déjà réglée, sinon celle d'origine.
  IF p_allowed AND v_defaut.portees THEN
    v_portee := COALESCE(p_portee,
      (SELECT r.portee FROM majordhome.role_permissions r
        WHERE r.org_id = p_org_id AND r.role = p_role AND r.resource = p_resource AND r.action = p_action),
      v_defaut.portee, 'tous');
  END IF;

  INSERT INTO majordhome.role_permissions (org_id, role, resource, action, allowed, portee, updated_at)
  VALUES (p_org_id, p_role, p_resource, p_action, p_allowed, v_portee, now())
  ON CONFLICT (org_id, role, resource, action)
  DO UPDATE SET allowed = EXCLUDED.allowed, portee = EXCLUDED.portee, updated_at = now();
END;
$function$;
CREATE OR REPLACE FUNCTION public.org_role_permissions_reset(p_org_id uuid, p_role text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE v_n integer;
BEGIN
  PERFORM majordhome.org_roles_require_admin(p_org_id);
  IF p_role IS NULL THEN RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023'; END IF;
  DELETE FROM majordhome.role_permissions WHERE org_id = p_org_id AND role = p_role;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;
CREATE OR REPLACE FUNCTION public.org_role_create(p_org_id uuid, p_label text, p_base_role text)
 RETURNS majordhome.org_roles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_label text := NULLIF(trim(p_label), '');
  v_base  text;
  v_code  text;
  v_i     int := 1;
  v_row   majordhome.org_roles;
BEGIN
  PERFORM majordhome.org_roles_require_admin(p_org_id);
  IF v_label IS NULL THEN
    RAISE EXCEPTION 'label_required' USING ERRCODE = '22023';
  END IF;
  IF p_base_role NOT IN ('team_leader', 'commercial', 'technicien') THEN
    RAISE EXCEPTION 'invalid_base_role (%)', p_base_role USING ERRCODE = '22023';
  END IF;

  -- code : translittération (unaccent) → minuscules → [a-z0-9_] → bornes nettoyées
  v_base := trim(both '_' from regexp_replace(lower(public.unaccent(v_label)), '[^a-z0-9]+', '_', 'g'));
  IF v_base = '' OR v_base IN ('org_admin', 'team_leader', 'commercial', 'technicien') THEN
    v_base := 'profil_' || v_base;
  END IF;
  v_code := v_base;
  WHILE EXISTS (SELECT 1 FROM majordhome.org_roles WHERE org_id = p_org_id AND code = v_code) LOOP
    v_i := v_i + 1;
    v_code := v_base || '_' || v_i;
  END LOOP;

  INSERT INTO majordhome.org_roles (org_id, code, label, base_role)
  VALUES (p_org_id, v_code, v_label, p_base_role)
  RETURNING * INTO v_row;

  INSERT INTO majordhome.role_permissions (org_id, role, resource, action, allowed, portee, updated_at)
  SELECT p_org_id, v_code, r.resource, r.action, r.allowed, r.portee, now()
    FROM majordhome.role_permissions r
   WHERE r.org_id = p_org_id AND r.role = p_base_role
  ON CONFLICT (org_id, role, resource, action) DO NOTHING;

  RETURN v_row;
END;
$function$;
CREATE OR REPLACE FUNCTION public.org_role_update(p_org_role_id uuid, p_label text DEFAULT NULL::text, p_is_active boolean DEFAULT NULL::boolean)
 RETURNS majordhome.org_roles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_row majordhome.org_roles;
BEGIN
  SELECT * INTO v_row FROM majordhome.org_roles WHERE id = p_org_role_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'org_role_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM majordhome.org_roles_require_admin(v_row.org_id);
  IF p_label IS NOT NULL AND NULLIF(trim(p_label), '') IS NULL THEN
    RAISE EXCEPTION 'label_required' USING ERRCODE = '22023';
  END IF;

  UPDATE majordhome.org_roles
     SET label      = COALESCE(NULLIF(trim(p_label), ''), label),
         is_active  = COALESCE(p_is_active, is_active),
         updated_at = now()
   WHERE id = p_org_role_id
   RETURNING * INTO v_row;
  RETURN v_row;
END;
$function$;
CREATE OR REPLACE FUNCTION public.org_role_delete(p_org_role_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_row       majordhome.org_roles;
  v_members   int;
  v_overrides int;
BEGIN
  SELECT * INTO v_row FROM majordhome.org_roles WHERE id = p_org_role_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'org_role_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM majordhome.org_roles_require_admin(v_row.org_id);

  SELECT count(*) INTO v_members FROM majordhome.member_org_roles WHERE org_role_id = v_row.id;
  -- surcharges : pas de FK possible sur un code texte → purge explicite
  DELETE FROM majordhome.role_permissions WHERE org_id = v_row.org_id AND role = v_row.code;
  GET DIAGNOSTICS v_overrides = ROW_COUNT;
  -- assignations : CASCADE de la FK ; les champs core des membres portent déjà le modèle
  DELETE FROM majordhome.org_roles WHERE id = v_row.id;

  RETURN jsonb_build_object('members_reset', v_members, 'overrides_deleted', v_overrides);
END;
$function$;
CREATE OR REPLACE FUNCTION public.member_set_org_role(p_org_id uuid, p_user_id uuid, p_org_role_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_row       majordhome.org_roles;
  v_is_member boolean;
BEGIN
  PERFORM majordhome.org_roles_require_admin(p_org_id);
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM core.organization_members WHERE org_id = p_org_id AND user_id = p_user_id
  ) INTO v_is_member;
  IF v_is_member IS NOT TRUE THEN
    RAISE EXCEPTION 'not_an_org_member' USING ERRCODE = '42501';
  END IF;

  -- retour à un rôle standard : on retire la ligne, l'appelant pose le standard (update_member_role)
  IF p_org_role_id IS NULL THEN
    DELETE FROM majordhome.member_org_roles WHERE org_id = p_org_id AND user_id = p_user_id;
    RETURN NULL;
  END IF;

  SELECT * INTO v_row FROM majordhome.org_roles WHERE id = p_org_role_id AND org_id = p_org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'org_role_not_found' USING ERRCODE = '42501'; -- profil inconnu OU d'une autre org : même refus
  END IF;

  INSERT INTO majordhome.member_org_roles (org_id, user_id, org_role_id)
  VALUES (p_org_id, p_user_id, v_row.id)
  ON CONFLICT (org_id, user_id) DO UPDATE SET org_role_id = EXCLUDED.org_role_id;

  -- les champs core, partagés avec d'autres applications, portent le rôle standard dont part le profil
  CASE v_row.base_role
    WHEN 'team_leader' THEN PERFORM core.update_member_role(p_org_id, p_user_id, 'team_leader', NULL, 'team_leader');
    WHEN 'commercial'  THEN PERFORM core.update_member_role(p_org_id, p_user_id, 'user', 'Commercial', 'member');
    WHEN 'technicien'  THEN PERFORM core.update_member_role(p_org_id, p_user_id, 'user', 'Technicien', 'member');
  END CASE;

  RETURN v_row.code;
END;
$function$;
CREATE OR REPLACE FUNCTION public.update_member_role(p_org_id uuid, p_user_id uuid, p_app_role text, p_business_role text DEFAULT NULL::text, p_membership_role text DEFAULT 'member'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'public'
AS $function$
BEGIN
  PERFORM core.update_member_role(p_org_id, p_user_id, p_app_role, p_business_role, p_membership_role);
END;
$function$;
CREATE OR REPLACE FUNCTION public.commercial_set_for_user(p_core_org_id uuid, p_user_id uuid, p_active boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_caller_role text;
  v_is_member   boolean;
  v_full_name   text;
  v_email       text;
  v_id          uuid;
BEGIN
  IF p_core_org_id IS NULL OR p_user_id IS NULL OR p_active IS NULL THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;

  SELECT role INTO v_caller_role
  FROM core.organization_members
  WHERE user_id = auth.uid() AND org_id = p_core_org_id;

  IF v_caller_role IS DISTINCT FROM 'org_admin' THEN
    RAISE EXCEPTION 'org_admin_required (role=%)', v_caller_role USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM core.organization_members
    WHERE user_id = p_user_id AND org_id = p_core_org_id
  ) INTO v_is_member;

  IF v_is_member IS NOT TRUE THEN
    RAISE EXCEPTION 'not_an_org_member' USING ERRCODE = '42501';
  END IF;

  SELECT NULLIF(TRIM(full_name), ''), NULLIF(TRIM(email), '')
    INTO v_full_name, v_email
  FROM core.profiles
  WHERE id = p_user_id;

  -- Ligne déjà reliée au membre
  SELECT id INTO v_id
  FROM majordhome.commercials
  WHERE org_id = p_core_org_id AND profile_id = p_user_id;

  -- Sinon : ligne orpheline de même e-mail (posée à la main avant le lien profil)
  IF v_id IS NULL AND v_email IS NOT NULL THEN
    SELECT id INTO v_id
    FROM majordhome.commercials
    WHERE org_id = p_core_org_id
      AND profile_id IS NULL
      AND LOWER(email) = LOWER(v_email)
    ORDER BY created_at
    LIMIT 1;
  END IF;

  IF v_id IS NOT NULL THEN
    UPDATE majordhome.commercials
       SET is_active  = p_active,
           profile_id = p_user_id,
           full_name  = COALESCE(v_full_name, full_name),
           email      = COALESCE(v_email, email),
           updated_at = NOW()
     WHERE id = v_id;
    RETURN v_id;
  END IF;

  IF p_active IS NOT TRUE THEN
    RETURN NULL; -- rien à désactiver
  END IF;

  INSERT INTO majordhome.commercials (org_id, full_name, email, profile_id, is_active)
  VALUES (p_core_org_id, COALESCE(v_full_name, v_email, 'Utilisateur'), v_email, p_user_id, true)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;
DROP FUNCTION IF EXISTS public.membre_ajout_noter(uuid,uuid,uuid), majordhome.membre_profil_noter(uuid,uuid,text), majordhome.membres_du_profil(uuid), majordhome.profil_du_membre(uuid,uuid), majordhome.portee_du_profil(uuid,text,text,text,text), majordhome.droits_noter(uuid,text,text,text,text,uuid,text,text,text,jsonb,uuid);
DROP TABLE IF EXISTS majordhome.droits_historique CASCADE;
NOTIFY pgrst, 'reload schema';

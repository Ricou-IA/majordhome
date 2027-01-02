-- ============================================================================
-- 20270109_1 — Droits, lot 3 : un geste = une ligne de la grille
--
-- Spec docs/superpowers/specs/2026-12-30-refonte-droits-design.md, lot 3. Ce que le code réservait
-- aux « responsables » par leur nom (factures, avoirs, mensualisation, certificats du bureau, tournées
-- de la boutique, chiffre et journées du planning) se règle maintenant par profil. Contrats, Boutique,
-- Campagnes, Cédants, Prospection, Visibilité locale et Climatisation ont leur propre ligne au lieu de
-- suivre un autre droit.
--
-- Rien ne change pour personne le jour de l'application : les droits d'origine reprennent le
-- comportement du jour, et un réglage posé sur l'ancien droit est recopié sur le nouveau (§ 2).
-- Écart voulu, écrit dans la spec § 15 : un profil qui voit la boutique sans la traiter (le commercial)
-- ne modifie plus une commande.
--
-- S'applique AVANT le site qui lit ces lignes, et avant les edges invoice-send, mensualisation,
-- pennylane-invoice-import et geogrid-scan. L'ancien site et les anciennes edges continuent de marcher.
-- Répétée : scripts/migration-rehearsal/assert-droits-gestes.sql. Ne pas la rejouer plus tard : le § 2
-- recopierait sur les profils maison les réglages posés depuis sur le profil dont ils partent.
-- ============================================================================

-- ── 1. Droits d'origine (générés : node scripts/gen-app-role-permissions-sql.mjs) ──
DELETE FROM majordhome.app_role_permissions;
INSERT INTO majordhome.app_role_permissions (role, resource, action, allowed, portee, portees, verrou) VALUES
  ('team_leader','dashboard','view',true,NULL,false,false),
  ('commercial','dashboard','view',true,NULL,false,false),
  ('technicien','dashboard','view',true,NULL,false,false),
  ('team_leader','clients','view',true,NULL,false,false),
  ('commercial','clients','view',true,NULL,false,false),
  ('technicien','clients','view',true,NULL,false,false),
  ('team_leader','clients','create',true,NULL,false,false),
  ('commercial','clients','create',true,NULL,false,false),
  ('technicien','clients','create',false,NULL,false,false),
  ('team_leader','clients','edit',true,NULL,false,false),
  ('commercial','clients','edit',true,NULL,false,false),
  ('technicien','clients','edit',true,NULL,false,false),
  ('team_leader','clients','delete',false,NULL,false,true),
  ('commercial','clients','delete',false,NULL,false,true),
  ('technicien','clients','delete',false,NULL,false,true),
  ('team_leader','contrats','view',true,NULL,false,false),
  ('commercial','contrats','view',true,NULL,false,false),
  ('technicien','contrats','view',true,NULL,false,false),
  ('team_leader','contrats','edit',true,NULL,false,false),
  ('commercial','contrats','edit',true,NULL,false,false),
  ('technicien','contrats','edit',true,NULL,false,false),
  ('team_leader','contrats','prix',false,NULL,false,true),
  ('commercial','contrats','prix',false,NULL,false,true),
  ('technicien','contrats','prix',false,NULL,false,true),
  ('team_leader','contrats','delete',false,NULL,false,true),
  ('commercial','contrats','delete',false,NULL,false,true),
  ('technicien','contrats','delete',false,NULL,false,true),
  ('team_leader','pipeline','view',true,'tous',true,false),
  ('commercial','pipeline','view',true,'siens',true,false),
  ('technicien','pipeline','view',false,NULL,true,false),
  ('team_leader','pipeline','create',true,NULL,false,false),
  ('commercial','pipeline','create',true,NULL,false,false),
  ('technicien','pipeline','create',false,NULL,false,false),
  ('team_leader','pipeline','edit',true,'tous',true,false),
  ('commercial','pipeline','edit',true,'siens',true,false),
  ('technicien','pipeline','edit',false,NULL,true,false),
  ('team_leader','pipeline','delete',false,NULL,false,true),
  ('commercial','pipeline','delete',false,NULL,false,true),
  ('technicien','pipeline','delete',false,NULL,false,true),
  ('team_leader','pipeline','assign',true,NULL,false,false),
  ('commercial','pipeline','assign',false,NULL,false,false),
  ('technicien','pipeline','assign',false,NULL,false,false),
  ('team_leader','chantiers','view',true,'tous',true,false),
  ('commercial','chantiers','view',true,'siens',true,false),
  ('technicien','chantiers','view',true,'tous',true,false),
  ('team_leader','chantiers','avant_pose',true,NULL,false,false),
  ('commercial','chantiers','avant_pose',true,NULL,false,false),
  ('technicien','chantiers','avant_pose',false,NULL,false,false),
  ('team_leader','chantiers','edit',true,'tous',true,false),
  ('commercial','chantiers','edit',true,'siens',true,false),
  ('technicien','chantiers','edit',false,NULL,true,false),
  ('team_leader','chantiers','receptionner',true,'tous',true,false),
  ('commercial','chantiers','receptionner',true,'siens',true,false),
  ('technicien','chantiers','receptionner',true,'tous',true,false),
  ('team_leader','planning','view',true,NULL,false,false),
  ('commercial','planning','view',true,NULL,false,false),
  ('technicien','planning','view',true,NULL,false,false),
  ('team_leader','planning','create',true,NULL,false,false),
  ('commercial','planning','create',true,NULL,false,false),
  ('technicien','planning','create',false,NULL,false,false),
  ('team_leader','planning','chiffre',true,NULL,false,false),
  ('commercial','planning','chiffre',false,NULL,false,false),
  ('technicien','planning','chiffre',false,NULL,false,false),
  ('team_leader','planning','journees',true,NULL,false,false),
  ('commercial','planning','journees',false,NULL,false,false),
  ('technicien','planning','journees',false,NULL,false,false),
  ('team_leader','entretiens','view',true,'tous',true,false),
  ('commercial','entretiens','view',true,'siens',true,false),
  ('technicien','entretiens','view',true,'tous',true,false),
  ('team_leader','entretiens','create',true,NULL,false,false),
  ('commercial','entretiens','create',true,NULL,false,false),
  ('technicien','entretiens','create',true,NULL,false,false),
  ('team_leader','entretiens','edit',true,NULL,false,false),
  ('commercial','entretiens','edit',false,NULL,false,false),
  ('technicien','entretiens','edit',true,NULL,false,false),
  ('team_leader','entretiens','programmer',true,NULL,false,false),
  ('commercial','entretiens','programmer',true,NULL,false,false),
  ('technicien','entretiens','programmer',false,NULL,false,false),
  ('team_leader','entretiens','certificats',true,NULL,false,false),
  ('commercial','entretiens','certificats',false,NULL,false,false),
  ('technicien','entretiens','certificats',false,NULL,false,false),
  ('team_leader','sav','view',true,'tous',true,false),
  ('commercial','sav','view',true,'siens',true,false),
  ('technicien','sav','view',true,'tous',true,false),
  ('team_leader','sav','create',true,NULL,false,false),
  ('commercial','sav','create',false,NULL,false,false),
  ('technicien','sav','create',false,NULL,false,false),
  ('team_leader','sav','edit',true,NULL,false,false),
  ('commercial','sav','edit',false,NULL,false,false),
  ('technicien','sav','edit',false,NULL,false,false),
  ('team_leader','sav','cloturer',true,NULL,false,false),
  ('commercial','sav','cloturer',false,NULL,false,false),
  ('technicien','sav','cloturer',true,NULL,false,false),
  ('team_leader','facturation','emettre',true,NULL,false,false),
  ('commercial','facturation','emettre',false,NULL,false,false),
  ('technicien','facturation','emettre',false,NULL,false,false),
  ('team_leader','facturation','encaisser',true,NULL,false,false),
  ('commercial','facturation','encaisser',true,NULL,false,false),
  ('technicien','facturation','encaisser',true,NULL,false,false),
  ('team_leader','facturation','mensualiser',true,NULL,false,false),
  ('commercial','facturation','mensualiser',false,NULL,false,false),
  ('technicien','facturation','mensualiser',false,NULL,false,false),
  ('team_leader','devis','view',true,'tous',true,false),
  ('commercial','devis','view',true,'tous',true,false),
  ('technicien','devis','view',false,NULL,true,false),
  ('team_leader','devis','create',true,NULL,false,false),
  ('commercial','devis','create',true,NULL,false,false),
  ('technicien','devis','create',false,NULL,false,false),
  ('team_leader','devis','edit',true,'tous',true,false),
  ('commercial','devis','edit',true,'tous',true,false),
  ('technicien','devis','edit',false,NULL,true,false),
  ('team_leader','devis','delete',false,NULL,false,false),
  ('commercial','devis','delete',false,NULL,false,false),
  ('technicien','devis','delete',false,NULL,false,false),
  ('team_leader','devis','marges',true,NULL,false,false),
  ('commercial','devis','marges',false,NULL,false,false),
  ('technicien','devis','marges',false,NULL,false,false),
  ('team_leader','articles','create',true,NULL,false,false),
  ('commercial','articles','create',false,NULL,false,false),
  ('technicien','articles','create',false,NULL,false,false),
  ('team_leader','articles','edit',true,NULL,false,false),
  ('commercial','articles','edit',false,NULL,false,false),
  ('technicien','articles','edit',false,NULL,false,false),
  ('team_leader','documents','view',true,NULL,false,false),
  ('commercial','documents','view',true,NULL,false,false),
  ('technicien','documents','view',true,NULL,false,false),
  ('team_leader','documents','deposer_large',true,NULL,false,false),
  ('commercial','documents','deposer_large',false,NULL,false,false),
  ('technicien','documents','deposer_large',false,NULL,false,false),
  ('team_leader','territoire','view',true,NULL,false,false),
  ('commercial','territoire','view',true,NULL,false,false),
  ('technicien','territoire','view',true,NULL,false,false),
  ('team_leader','boutique','view',true,NULL,false,false),
  ('commercial','boutique','view',true,NULL,false,false),
  ('technicien','boutique','view',false,NULL,false,false),
  ('team_leader','boutique','traiter',true,NULL,false,false),
  ('commercial','boutique','traiter',false,NULL,false,false),
  ('technicien','boutique','traiter',false,NULL,false,false),
  ('team_leader','boutique','tournees',true,NULL,false,false),
  ('commercial','boutique','tournees',false,NULL,false,false),
  ('technicien','boutique','tournees',false,NULL,false,false),
  ('team_leader','campagnes','view',false,NULL,false,false),
  ('commercial','campagnes','view',false,NULL,false,false),
  ('technicien','campagnes','view',false,NULL,false,false),
  ('team_leader','campagnes','gerer',false,NULL,false,true),
  ('commercial','campagnes','gerer',false,NULL,false,true),
  ('technicien','campagnes','gerer',false,NULL,false,true),
  ('team_leader','cedants','view',false,NULL,false,false),
  ('commercial','cedants','view',false,NULL,false,false),
  ('technicien','cedants','view',false,NULL,false,false),
  ('team_leader','prospection_commerciale','view',false,NULL,false,false),
  ('commercial','prospection_commerciale','view',false,NULL,false,false),
  ('technicien','prospection_commerciale','view',false,NULL,false,false),
  ('team_leader','visibilite','view',false,NULL,false,false),
  ('commercial','visibilite','view',false,NULL,false,false),
  ('technicien','visibilite','view',false,NULL,false,false),
  ('team_leader','meta_ads','view',false,NULL,false,false),
  ('commercial','meta_ads','view',false,NULL,false,false),
  ('technicien','meta_ads','view',false,NULL,false,false),
  ('team_leader','voice_recorder','use',true,NULL,false,false),
  ('commercial','voice_recorder','use',false,NULL,false,false),
  ('technicien','voice_recorder','use',false,NULL,false,false),
  ('team_leader','pv_calculator','view',true,NULL,false,false),
  ('commercial','pv_calculator','view',true,NULL,false,false),
  ('technicien','pv_calculator','view',false,NULL,false,false),
  ('team_leader','thermal_study','view',true,NULL,false,false),
  ('commercial','thermal_study','view',true,NULL,false,false),
  ('technicien','thermal_study','view',false,NULL,false,false),
  ('team_leader','clim','view',true,NULL,false,false),
  ('commercial','clim','view',true,NULL,false,false),
  ('technicien','clim','view',false,NULL,false,false),
  ('team_leader','assistant_pieces','use',true,NULL,false,false),
  ('commercial','assistant_pieces','use',true,NULL,false,false),
  ('technicien','assistant_pieces','use',true,NULL,false,false),
  ('team_leader','maintenance','view',true,NULL,false,false),
  ('commercial','maintenance','view',true,NULL,false,false),
  ('technicien','maintenance','view',true,NULL,false,false),
  ('team_leader','maintenance','edit',false,NULL,false,false),
  ('commercial','maintenance','edit',false,NULL,false,false),
  ('technicien','maintenance','edit',false,NULL,false,false),
  ('team_leader','settings','view',false,NULL,false,true),
  ('commercial','settings','view',false,NULL,false,true),
  ('technicien','settings','view',false,NULL,false,true);

-- ── 2. Réglages déjà posés par les entreprises ──────────────────────────────
-- La ligne nouvelle reprend ce que l'ancien droit décidait : voir si on voyait quelque chose, le reste
-- seulement si l'ancien droit valait pour tous.
INSERT INTO majordhome.role_permissions (org_id, role, resource, action, allowed, portee, updated_at)
SELECT r.org_id, r.role, n.resource, n.action,
       r.allowed AND (r.action = 'view' OR r.portee IS DISTINCT FROM 'siens'), NULL, now()
  FROM majordhome.role_permissions r
  JOIN (VALUES
('entretiens','view','contrats','view'),
  ('clients','edit','contrats','edit'),
  ('pipeline','view','boutique','view'),
  ('pipeline','edit','boutique','traiter'),
  ('settings','view','campagnes','view'),
  ('settings','view','visibilite','view'),
  ('devis','view','clim','view')
  ) AS n(de_resource, de_action, resource, action) ON n.de_resource = r.resource AND n.de_action = r.action
ON CONFLICT (org_id, role, resource, action) DO NOTHING;

-- « Devis : voir » et « modifier » acceptent maintenant « les siens » : coché = tous, comme avant.
UPDATE majordhome.role_permissions
   SET portee = 'tous'
 WHERE resource = 'devis' AND action IN ('view', 'edit') AND allowed AND portee IS NULL;

-- Un profil maison part d'une COPIE et vit ensuite sa vie : il ne suit plus les réglages du profil dont
-- il vient. Ceux qu'il suivait aujourd'hui sont écrits à son nom.
INSERT INTO majordhome.role_permissions (org_id, role, resource, action, allowed, portee, updated_at)
SELECT r.org_id, o.code, r.resource, r.action, r.allowed, r.portee, now()
  FROM majordhome.role_permissions r
  JOIN majordhome.org_roles o ON o.org_id = r.org_id AND o.base_role = r.role
ON CONFLICT (org_id, role, resource, action) DO NOTHING;

-- Un droit sous cadenas ne se règle pas (« Paramètres : voir » en est un maintenant).
DELETE FROM majordhome.role_permissions r
 WHERE EXISTS (SELECT 1 FROM majordhome.app_role_permissions d
                WHERE d.resource = r.resource AND d.action = r.action AND d.verrou);

-- ── 3. La portée : un profil maison lit SES réglages, puis les droits d'origine ──
-- Même chaîne que resoudrePortee (src/lib/permissionsRegistry.js).
CREATE OR REPLACE FUNCTION majordhome.portee(p_org_id uuid, p_resource text, p_action text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_role   text := majordhome.user_effective_role(p_org_id);
  v_defaut majordhome.app_role_permissions;
  v_regle  majordhome.role_permissions;
BEGIN
  IF v_role IS NULL THEN RETURN 'aucun'; END IF;        -- pas membre actif de l'entreprise
  IF v_role = 'org_admin' THEN RETURN 'tous'; END IF;

  SELECT * INTO v_defaut FROM majordhome.app_role_permissions
   WHERE role = v_role AND resource = p_resource AND action = p_action;
  IF v_defaut.verrou THEN RETURN 'aucun'; END IF;        -- cadenas : administrateur seul

  -- réglage de l'entreprise sur SON profil (maison, sinon standard)
  SELECT * INTO v_regle FROM majordhome.role_permissions
   WHERE org_id = p_org_id AND role = COALESCE(majordhome.user_org_role_code(p_org_id), v_role)
     AND resource = p_resource AND action = p_action;
  IF v_regle.id IS NOT NULL THEN
    IF v_regle.allowed IS NOT TRUE THEN RETURN 'aucun'; END IF;
    RETURN CASE WHEN v_defaut.portees AND v_regle.portee = 'siens' THEN 'siens' ELSE 'tous' END;
  END IF;

  -- droit d'origine ; droit inconnu = refus
  IF v_defaut.allowed IS NOT TRUE THEN RETURN 'aucun'; END IF;
  RETURN COALESCE(v_defaut.portee, 'tous');
END;
$function$;

/* Création d'un profil : il copie les réglages en vigueur du profil dont il part. */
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

-- Une adhésion suspendue ne règle plus rien (le statut n'était pas lu).
CREATE OR REPLACE FUNCTION majordhome.org_roles_require_admin(p_org_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'core', 'public'
AS $function$
DECLARE v_role text;
BEGIN
  IF p_org_id IS NULL THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  SELECT role INTO v_role
  FROM core.organization_members
  WHERE user_id = auth.uid() AND org_id = p_org_id AND status = 'active';
  IF (v_role = 'org_admin') IS NOT TRUE THEN
    RAISE EXCEPTION 'org_admin_required (role=%)', v_role USING ERRCODE = '42501';
  END IF;
END;
$function$;

-- ── 4. La place au planning se règle à part ─────────────────────────────────
-- Elle était recalculée à chaque changement de rôle. À la création d'un membre elle reste proposée
-- d'après son profil (team_member_ensure_for_user) ; ensuite seul l'administrateur la change.
CREATE OR REPLACE FUNCTION public.team_member_set_planning_role(p_team_member_id uuid, p_role text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE v_core uuid;
BEGIN
  IF p_role IS NULL OR p_role NOT IN ('admin', 'commercial', 'technician') THEN
    RAISE EXCEPTION 'place_invalide' USING ERRCODE = '22023', DETAIL = p_role;
  END IF;
  SELECT o.core_org_id INTO v_core
    FROM majordhome.team_members tm JOIN majordhome.organizations o ON o.id = tm.org_id
   WHERE tm.id = p_team_member_id;
  IF v_core IS NULL THEN
    RAISE EXCEPTION 'membre_introuvable' USING ERRCODE = 'P0002';
  END IF;
  PERFORM majordhome.org_roles_require_admin(v_core);
  UPDATE majordhome.team_members SET role = p_role, updated_at = now() WHERE id = p_team_member_id;
  RETURN p_role;
END;
$function$;

-- Donner un profil maison ne déplace plus la personne au planning.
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

-- ── 5. Fonctions réservées aux responsables : la grille décide ──────────────
-- Corps inchangés hors la garde. Les codes d'erreur (`team_leader_required`, `not_authorized`) restent :
-- le site et les edges les lisent.
CREATE OR REPLACE FUNCTION public.invoice_create_draft(p_invoice jsonb, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public', 'core'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_org uuid;
  v_id uuid;
  v_line jsonb;
  v_count int := 0;
  v_header_ht numeric(12,2);
  v_header_tva numeric(12,2);
  v_header_ttc numeric(12,2);
  v_sum_ht numeric(12,2);
  v_sum_tva numeric(12,2);
  v_sum_ttc numeric(12,2);
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;
  v_org := (p_invoice->>'org_id')::uuid;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'org_id_required' USING ERRCODE = '22023';
  END IF;
  IF majordhome.role_can(v_org, 'facturation', 'emettre') IS NOT TRUE THEN
    RAISE EXCEPTION 'team_leader_required' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'lines_required' USING ERRCODE = '22023';
  END IF;

  INSERT INTO majordhome.invoices (
    org_id, kind, context, client_id, contract_id, intervention_id, customer, subject, currency,
    due_days, total_ht, total_tva, total_ttc, vat_breakdown, discount, created_by, client_note
  ) VALUES (
    v_org,
    COALESCE(p_invoice->>'kind', 'invoice'),
    COALESCE(p_invoice->>'context', 'contrat'),
    (p_invoice->>'client_id')::uuid,
    (p_invoice->>'contract_id')::uuid,
    (p_invoice->>'intervention_id')::uuid,
    COALESCE(p_invoice->'customer', '{}'::jsonb),
    p_invoice->>'subject',
    COALESCE(p_invoice->>'currency', 'EUR'),
    COALESCE((p_invoice->>'due_days')::int, 30),
    COALESCE((p_invoice->>'total_ht')::numeric, 0),
    COALESCE((p_invoice->>'total_tva')::numeric, 0),
    COALESCE((p_invoice->>'total_ttc')::numeric, 0),
    COALESCE(p_invoice->'vat_breakdown', '[]'::jsonb),
    p_invoice->'discount',
    v_user,
    NULLIF(btrim(p_invoice->>'client_note'), '')
  ) RETURNING id, total_ht, total_tva, total_ttc INTO v_id, v_header_ht, v_header_tva, v_header_ttc;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    v_count := v_count + 1;
    INSERT INTO majordhome.invoice_lines (
      invoice_id, org_id, position, kind, label, description, quantity, unit_price_ht, vat_rate,
      discount_percent, ht, tva, ttc, ledger_account_number, ledger_account_pl_id, metier_key,
      equipment_id, category_id, vat_code
    ) VALUES (
      v_id, v_org,
      COALESCE((v_line->>'position')::int, v_count),
      COALESCE(v_line->>'kind', 'libre'),
      v_line->>'label',
      v_line->>'description',
      COALESCE((v_line->>'quantity')::numeric, 1),
      COALESCE((v_line->>'unit_price_ht')::numeric, 0),
      COALESCE((v_line->>'vat_rate')::numeric, 20),
      COALESCE((v_line->>'discount_percent')::numeric, 0),
      COALESCE((v_line->>'ht')::numeric, 0),
      COALESCE((v_line->>'tva')::numeric, 0),
      COALESCE((v_line->>'ttc')::numeric, 0),
      v_line->>'ledger_account_number',
      (v_line->>'ledger_account_pl_id')::bigint,
      v_line->>'metier_key',
      (v_line->>'equipment_id')::uuid,
      (v_line->>'category_id')::uuid,
      v_line->>'vat_code'
    );
  END LOOP;

  SELECT sum(ht), sum(tva), sum(ttc) INTO v_sum_ht, v_sum_tva, v_sum_ttc
    FROM majordhome.invoice_lines WHERE invoice_id = v_id;
  IF v_sum_ht IS DISTINCT FROM v_header_ht
     OR v_sum_tva IS DISTINCT FROM v_header_tva
     OR v_sum_ttc IS DISTINCT FROM v_header_ttc
  THEN
    RAISE EXCEPTION 'totals_mismatch' USING ERRCODE = '22023',
      DETAIL = format('en-tête (ht=%s, tva=%s, ttc=%s) ≠ somme des lignes (ht=%s, tva=%s, ttc=%s)',
        v_header_ht, v_header_tva, v_header_ttc, v_sum_ht, v_sum_tva, v_sum_ttc);
  END IF;

  RETURN v_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.invoice_issue(p_invoice_id uuid, p_number_prefix text DEFAULT 'F'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public', 'core'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_inv majordhome.invoices%ROWTYPE;
  v_prefix text := upper(coalesce(nullif(trim(p_number_prefix), ''), 'F'));
  v_date date := (now() AT TIME ZONE 'Europe/Paris')::date;
  v_year int;
  v_n int;
  v_number text;
  v_lines int;
  v_sum_ht numeric(12,2);
  v_sum_tva numeric(12,2);
  v_sum_ttc numeric(12,2);
  v_existing_prefix text;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;
  IF v_prefix !~ '^[A-Z][A-Z0-9]{0,5}$' THEN
    RAISE EXCEPTION 'invalid_prefix' USING ERRCODE = '22023', DETAIL = 'Préfixe : 1 à 6 caractères A-Z / 0-9, commence par une lettre.';
  END IF;

  SELECT * INTO v_inv FROM majordhome.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_not_found' USING ERRCODE = 'P0002'; END IF;

  IF majordhome.role_can(v_inv.org_id, 'facturation', 'emettre') IS NOT TRUE THEN
    RAISE EXCEPTION 'team_leader_required' USING ERRCODE = '42501';
  END IF;
  IF v_inv.status <> 'draft' THEN
    RAISE EXCEPTION 'invoice_already_issued' USING ERRCODE = '42501', DETAIL = v_inv.number;
  END IF;
  IF v_inv.kind = 'invoice' AND v_inv.intervention_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM majordhome.invoices
     WHERE intervention_id = v_inv.intervention_id AND status = 'issued' AND kind = 'invoice' AND id <> p_invoice_id
  ) THEN
    RAISE EXCEPTION 'intervention_already_invoiced' USING ERRCODE = '23505',
      DETAIL = 'Cette intervention a déjà une facture émise.';
  END IF;
  SELECT count(*) INTO v_lines FROM majordhome.invoice_lines WHERE invoice_id = p_invoice_id;
  IF v_lines = 0 THEN
    RAISE EXCEPTION 'lines_required' USING ERRCODE = '22023';
  END IF;

  SELECT sum(ht), sum(tva), sum(ttc) INTO v_sum_ht, v_sum_tva, v_sum_ttc
    FROM majordhome.invoice_lines WHERE invoice_id = p_invoice_id;
  IF v_sum_ht IS DISTINCT FROM v_inv.total_ht
     OR v_sum_tva IS DISTINCT FROM v_inv.total_tva
     OR v_sum_ttc IS DISTINCT FROM v_inv.total_ttc
  THEN
    RAISE EXCEPTION 'totals_mismatch' USING ERRCODE = '22023',
      DETAIL = format('en-tête (ht=%s, tva=%s, ttc=%s) ≠ somme des lignes (ht=%s, tva=%s, ttc=%s)',
        v_inv.total_ht, v_inv.total_tva, v_inv.total_ttc, v_sum_ht, v_sum_tva, v_sum_ttc);
  END IF;

  v_year := extract(year FROM v_date)::int;
  INSERT INTO majordhome.invoice_sequences (org_id, year, last_number, prefix)
  VALUES (v_inv.org_id, v_year, 0, NULL)
  ON CONFLICT (org_id, year) DO NOTHING;

  SELECT prefix INTO v_existing_prefix
    FROM majordhome.invoice_sequences
   WHERE org_id = v_inv.org_id AND year = v_year
   FOR UPDATE;

  IF v_existing_prefix IS NOT NULL AND v_existing_prefix <> v_prefix THEN
    RAISE EXCEPTION 'prefix_mismatch' USING ERRCODE = '22023',
      DETAIL = format('série %s déjà amorcée avec le préfixe %s, reçu %s', v_year, v_existing_prefix, v_prefix);
  END IF;

  UPDATE majordhome.invoice_sequences
     SET last_number = last_number + 1,
         prefix = COALESCE(prefix, v_prefix)
   WHERE org_id = v_inv.org_id AND year = v_year
   RETURNING last_number INTO v_n;
  v_number := format('%s-%s-%s', v_prefix, v_year, lpad(v_n::text, 5, '0'));

  PERFORM set_config('majordhome.invoice_issue_id', p_invoice_id::text, true);
  UPDATE majordhome.invoices
     SET status = 'issued', number = v_number, year = v_year, invoice_date = v_date,
         due_at = v_date + (due_days || ' days')::interval, issued_at = now()
   WHERE id = p_invoice_id;
  PERFORM set_config('majordhome.invoice_issue_id', '', true);

  RETURN jsonb_build_object(
    'id', p_invoice_id, 'number', v_number, 'year', v_year,
    'invoice_date', v_date, 'due_at', (v_date + (v_inv.due_days || ' days')::interval)::date,
    'issued_at', now()
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.invoice_cancel_with_credit_note(p_invoice_id uuid, p_number_prefix text DEFAULT 'F'::text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public', 'core'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_src majordhome.invoices%ROWTYPE;
  v_credit_id uuid;
  v_issued jsonb;
  v_subject text;
  v_vat jsonb;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_src FROM majordhome.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_not_found' USING ERRCODE = 'P0002'; END IF;

  IF majordhome.role_can(v_src.org_id, 'facturation', 'emettre') IS NOT TRUE THEN
    RAISE EXCEPTION 'team_leader_required' USING ERRCODE = '42501';
  END IF;
  IF v_src.status <> 'issued' OR v_src.kind <> 'invoice' THEN
    RAISE EXCEPTION 'credit_note_source_invalid' USING ERRCODE = '22023',
      DETAIL = format('status=%s kind=%s', v_src.status, v_src.kind);
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.invoices WHERE credited_invoice_id = p_invoice_id AND kind = 'credit_note' AND status = 'issued') THEN
    RAISE EXCEPTION 'already_credited' USING ERRCODE = '23505', DETAIL = v_src.number;
  END IF;

  v_subject := format('Avoir sur la facture %s', v_src.number)
    || CASE WHEN nullif(trim(p_reason), '') IS NOT NULL THEN ' — ' || left(trim(p_reason), 200) ELSE '' END;

  IF jsonb_typeof(COALESCE(v_src.vat_breakdown, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'credit_note_source_invalid' USING ERRCODE = '22023', DETAIL = 'vat_breakdown non tabulaire';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'rate', (e->>'rate')::numeric,
           'base', -((e->>'base')::numeric),
           'amount', -((e->>'amount')::numeric))), '[]'::jsonb)
    INTO v_vat
    FROM jsonb_array_elements(COALESCE(v_src.vat_breakdown, '[]'::jsonb)) e;

  INSERT INTO majordhome.invoices (
    org_id, kind, credited_invoice_id, context, client_id, contract_id, intervention_id, customer,
    subject, currency, due_days, total_ht, total_tva, total_ttc, vat_breakdown, discount, created_by
  ) VALUES (
    v_src.org_id, 'credit_note', v_src.id, v_src.context, v_src.client_id, v_src.contract_id, v_src.intervention_id, v_src.customer,
    v_subject, v_src.currency, 0, -v_src.total_ht, -v_src.total_tva, -v_src.total_ttc, v_vat, NULL, v_user
  ) RETURNING id INTO v_credit_id;

  INSERT INTO majordhome.invoice_lines (
    invoice_id, org_id, position, kind, label, description, quantity, unit_price_ht, vat_rate,
    discount_percent, ht, tva, ttc, ledger_account_number, ledger_account_pl_id, metier_key,
    equipment_id, category_id, vat_code
  )
  SELECT v_credit_id, l.org_id, l.position, l.kind, l.label, l.description, l.quantity, -l.unit_price_ht, l.vat_rate,
         l.discount_percent, -l.ht, -l.tva, -l.ttc, l.ledger_account_number, l.ledger_account_pl_id, l.metier_key,
         l.equipment_id, l.category_id, l.vat_code
    FROM majordhome.invoice_lines l
   WHERE l.invoice_id = v_src.id
   ORDER BY l.position;

  v_issued := public.invoice_issue(v_credit_id, p_number_prefix);

  UPDATE majordhome.invoices SET status = 'cancelled' WHERE id = v_src.id;

  RETURN jsonb_build_object(
    'credit_note_id', v_credit_id,
    'number', v_issued->>'number',
    'credited_invoice_id', v_src.id,
    'credited_number', v_src.number,
    'total_ttc', -v_src.total_ttc
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.certificat_delete_piece(p_intervention_id uuid, p_piece_index integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public', 'core'
AS $function$
DECLARE
  v_org_id uuid;
  v_len int;
BEGIN
  SELECT org_id, jsonb_array_length(COALESCE(pieces_remplacees, '[]'::jsonb))
    INTO v_org_id, v_len
  FROM majordhome.certificats
  WHERE intervention_id = p_intervention_id;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'certificat_not_found';
  END IF;

  IF majordhome.role_can(v_org_id, 'entretiens', 'certificats') IS NOT TRUE THEN
    RAISE EXCEPTION 'team_leader_required';
  END IF;

  IF p_piece_index < 0 OR p_piece_index >= v_len THEN
    RAISE EXCEPTION 'piece_index_out_of_range';
  END IF;

  UPDATE majordhome.certificats
  SET pieces_remplacees = pieces_remplacees - p_piece_index,
      updated_at = now()
  WHERE intervention_id = p_intervention_id;

  RETURN jsonb_build_object(
    'ok', true,
    'intervention_id', p_intervention_id,
    'removed_index', p_piece_index
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.certificat_set_piece_offert(p_intervention_id uuid, p_piece_index integer, p_offert boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public', 'core'
AS $function$
DECLARE
  v_org_id uuid;
  v_len int;
BEGIN
  SELECT org_id, jsonb_array_length(COALESCE(pieces_remplacees, '[]'::jsonb))
    INTO v_org_id, v_len
  FROM majordhome.certificats
  WHERE intervention_id = p_intervention_id;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'certificat_not_found';
  END IF;

  IF majordhome.role_can(v_org_id, 'entretiens', 'certificats') IS NOT TRUE THEN
    RAISE EXCEPTION 'team_leader_required';
  END IF;

  IF p_piece_index < 0 OR p_piece_index >= v_len THEN
    RAISE EXCEPTION 'piece_index_out_of_range';
  END IF;

  UPDATE majordhome.certificats
  SET pieces_remplacees = jsonb_set(
        pieces_remplacees,
        ARRAY[p_piece_index::text, 'offert'],
        to_jsonb(p_offert),
        true
      ),
      updated_at = now()
  WHERE intervention_id = p_intervention_id;

  RETURN jsonb_build_object(
    'ok', true,
    'intervention_id', p_intervention_id,
    'piece_index', p_piece_index,
    'offert', p_offert
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION majordhome.webshop_slot_guard(p_slot_id uuid)
 RETURNS majordhome.webshop_delivery_slots
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public', 'pg_temp'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_slot majordhome.webshop_delivery_slots;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_slot FROM majordhome.webshop_delivery_slots WHERE id = p_slot_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'slot_not_found' USING ERRCODE = 'P0002'; END IF;
  IF majordhome.role_can(v_slot.org_id, 'boutique', 'tournees') IS NOT TRUE THEN
    RAISE EXCEPTION 'team_leader_required' USING ERRCODE = '42501';
  END IF;
  RETURN v_slot;
END $function$
;

CREATE OR REPLACE FUNCTION public.webshop_can_process(p_org_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT majordhome.role_can(p_org_id, 'boutique', 'traiter') IS TRUE;
$function$
;

CREATE OR REPLACE FUNCTION public.team_member_set_day_endpoints(p_team_member_id uuid, p_date date, p_depart text DEFAULT NULL::text, p_retour text DEFAULT NULL::text)
 RETURNS TABLE(team_member_id uuid, date date, depart text, retour text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_org_id uuid;
  v_core_org_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentification requise' USING ERRCODE = '42501';
  END IF;
  IF p_date IS NULL THEN
    RAISE EXCEPTION 'Date requise' USING ERRCODE = '22023';
  END IF;
  IF (p_depart IS NOT NULL AND p_depart NOT IN ('agence', 'perso'))
     OR (p_retour IS NOT NULL AND p_retour NOT IN ('agence', 'perso')) THEN
    RAISE EXCEPTION 'Valeur hors liste (agence | perso)' USING ERRCODE = '22023';
  END IF;

  SELECT tm.org_id, o.core_org_id INTO v_org_id, v_core_org_id
  FROM majordhome.team_members tm JOIN majordhome.organizations o ON o.id = tm.org_id
  WHERE tm.id = p_team_member_id;
  IF v_core_org_id IS NULL THEN
    RAISE EXCEPTION 'Team member % introuvable', p_team_member_id USING ERRCODE = 'P0002';
  END IF;

  IF majordhome.role_can(v_core_org_id, 'planning', 'journees') IS NOT TRUE THEN
    RAISE EXCEPTION 'droit_planning_journees' USING ERRCODE = '42501', HINT = 'Vos droits ne permettent pas d''organiser les journées.';
  END IF;

  IF p_depart IS NULL AND p_retour IS NULL THEN
    DELETE FROM majordhome.team_member_day_endpoints e
     WHERE e.team_member_id = p_team_member_id AND e.date = p_date AND e.org_id = v_org_id;
    RETURN;
  END IF;

  RETURN QUERY
  INSERT INTO majordhome.team_member_day_endpoints AS e (org_id, team_member_id, date, depart, retour, created_by)
  VALUES (v_org_id, p_team_member_id, p_date, p_depart, p_retour, v_user_id)
  ON CONFLICT ON CONSTRAINT team_member_day_endpoints_uniq DO UPDATE
     SET depart = EXCLUDED.depart, retour = EXCLUDED.retour, updated_at = now()
  RETURNING e.team_member_id, e.date, e.depart, e.retour;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.tournees_figer_journee_user(p_lignes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_mdh   uuid;
  v_core  uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF p_lignes IS NULL OR jsonb_typeof(p_lignes) <> 'array' OR jsonb_array_length(p_lignes) = 0 THEN
    RAISE EXCEPTION 'invalid_args';
  END IF;
  SELECT a.org_id INTO v_mdh FROM majordhome.appointments a
   WHERE a.id = (p_lignes->0->>'id')::uuid;
  IF v_mdh IS NULL THEN RAISE EXCEPTION 'appointment_not_found'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_lignes) l
    JOIN majordhome.appointments a ON a.id = (l->>'id')::uuid
    WHERE a.org_id <> v_mdh
  ) THEN RAISE EXCEPTION 'mixed_orgs'; END IF;
  SELECT o.core_org_id INTO v_core FROM majordhome.organizations o WHERE o.id = v_mdh;
  IF majordhome.role_can(v_core, 'planning', 'journees') IS NOT TRUE THEN RAISE EXCEPTION 'not_authorized'; END IF;
  RETURN majordhome.figer_journee(v_mdh, p_lignes, 'user:' || v_uid::text);
END
$function$
;

-- ── 6. Écritures directes ───────────────────────────────────────────────────
-- Factures : mise à jour (PDF, envoi) et brouillon retiré.
DROP POLICY IF EXISTS invoices_update ON majordhome.invoices;
DROP POLICY IF EXISTS invoices_delete_draft ON majordhome.invoices;
CREATE POLICY invoices_update ON majordhome.invoices FOR UPDATE TO authenticated
  USING (majordhome.role_can(org_id, 'facturation', 'emettre')) WITH CHECK (majordhome.role_can(org_id, 'facturation', 'emettre'));
CREATE POLICY invoices_delete_draft ON majordhome.invoices FOR DELETE TO authenticated
  USING (status = 'draft' AND majordhome.role_can(org_id, 'facturation', 'emettre'));

-- Grands secteurs et trace du figeage d'une journée.
DROP POLICY IF EXISTS journees_secteur_write ON majordhome.journees_secteur;
CREATE POLICY journees_secteur_write ON majordhome.journees_secteur FOR ALL TO authenticated
  USING (majordhome.role_can(org_id, 'planning', 'journees')) WITH CHECK (majordhome.role_can(org_id, 'planning', 'journees'));

-- Contrats. Ils suivaient « Clients : modifier » ; leurs appareils et leurs prix étaient à tout membre.
DROP POLICY IF EXISTS contracts_insert_role_can ON majordhome.contracts;
DROP POLICY IF EXISTS contracts_update_role_can ON majordhome.contracts;
DROP POLICY IF EXISTS contracts_delete_role_can ON majordhome.contracts;
CREATE POLICY contracts_insert_role_can ON majordhome.contracts FOR INSERT TO authenticated
  WITH CHECK (majordhome.role_can(org_id, 'contrats', 'edit'));
CREATE POLICY contracts_update_role_can ON majordhome.contracts FOR UPDATE TO authenticated
  USING (majordhome.role_can(org_id, 'contrats', 'edit')) WITH CHECK (majordhome.role_can(org_id, 'contrats', 'edit'));
CREATE POLICY contracts_delete_role_can ON majordhome.contracts FOR DELETE TO authenticated
  USING (majordhome.role_can(org_id, 'contrats', 'delete'));

/* Puis-je agir sur ce contrat ? (droit « Contrats », action `edit` ou `prix`) */
CREATE OR REPLACE FUNCTION majordhome.contrat_can(p_contract_id uuid, p_action text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT COALESCE((SELECT majordhome.role_can(c.org_id, 'contrats', p_action)
                     FROM majordhome.contracts c WHERE c.id = p_contract_id), false);
$function$;

DROP POLICY IF EXISTS contract_equip_insert ON majordhome.contract_equipments;
DROP POLICY IF EXISTS contract_equip_delete ON majordhome.contract_equipments;
CREATE POLICY contract_equip_insert ON majordhome.contract_equipments FOR INSERT TO authenticated
  WITH CHECK (majordhome.contrat_can(contract_id, 'edit'));
CREATE POLICY contract_equip_delete ON majordhome.contract_equipments FOR DELETE TO authenticated
  USING (majordhome.contrat_can(contract_id, 'edit'));

-- Une ligne de prix qui porte un appareil est un prix FORCÉ : administrateur seul (cadenas).
DROP POLICY IF EXISTS contract_pricing_items_auth ON majordhome.contract_pricing_items;
DROP POLICY IF EXISTS contract_pricing_items_select ON majordhome.contract_pricing_items;
CREATE POLICY contract_pricing_items_select ON majordhome.contract_pricing_items FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM majordhome.contracts c JOIN core.organization_members om ON om.org_id = c.org_id
                  WHERE c.id = contract_pricing_items.contract_id AND om.user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS contract_pricing_items_insert ON majordhome.contract_pricing_items;
CREATE POLICY contract_pricing_items_insert ON majordhome.contract_pricing_items FOR INSERT TO authenticated
  WITH CHECK (majordhome.contrat_can(contract_id, CASE WHEN equipment_id IS NULL THEN 'edit' ELSE 'prix' END));
DROP POLICY IF EXISTS contract_pricing_items_update ON majordhome.contract_pricing_items;
CREATE POLICY contract_pricing_items_update ON majordhome.contract_pricing_items FOR UPDATE TO authenticated
  USING (majordhome.contrat_can(contract_id, CASE WHEN equipment_id IS NULL THEN 'edit' ELSE 'prix' END))
  WITH CHECK (majordhome.contrat_can(contract_id, CASE WHEN equipment_id IS NULL THEN 'edit' ELSE 'prix' END));
DROP POLICY IF EXISTS contract_pricing_items_delete ON majordhome.contract_pricing_items;
CREATE POLICY contract_pricing_items_delete ON majordhome.contract_pricing_items FOR DELETE TO authenticated
  USING (majordhome.contrat_can(contract_id, CASE WHEN equipment_id IS NULL THEN 'edit' ELSE 'prix' END));

/* Remise exceptionnelle : administrateur seul, quelle que soit la voie d'écriture. */
CREATE OR REPLACE FUNCTION majordhome.contracts_garde_prix()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'core', 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN RETURN NEW; END IF;
  IF COALESCE(NEW.exceptional_discount, 0) IS NOT DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN COALESCE(OLD.exceptional_discount, 0) ELSE 0 END)
     OR majordhome.role_can(NEW.org_id, 'contrats', 'prix') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'droit_contrat_prix' USING ERRCODE = '42501', HINT = 'Une remise exceptionnelle reste à l''administrateur.';
END;
$function$;
DROP TRIGGER IF EXISTS aa_contracts_garde_prix ON majordhome.contracts;
CREATE TRIGGER aa_contracts_garde_prix BEFORE INSERT OR UPDATE ON majordhome.contracts
  FOR EACH ROW EXECUTE FUNCTION majordhome.contracts_garde_prix();

-- Boutique : les commandes étaient modifiables et supprimables par tout membre.
DROP POLICY IF EXISTS webshop_orders_insert_org_members ON majordhome.webshop_orders;
DROP POLICY IF EXISTS webshop_orders_update_org_members ON majordhome.webshop_orders;
DROP POLICY IF EXISTS webshop_orders_delete_org_members ON majordhome.webshop_orders;
DROP POLICY IF EXISTS webshop_orders_insert ON majordhome.webshop_orders;
CREATE POLICY webshop_orders_insert ON majordhome.webshop_orders FOR INSERT TO authenticated
  WITH CHECK (majordhome.role_can(org_id, 'boutique', 'traiter'));
DROP POLICY IF EXISTS webshop_orders_update ON majordhome.webshop_orders;
CREATE POLICY webshop_orders_update ON majordhome.webshop_orders FOR UPDATE TO authenticated
  USING (majordhome.role_can(org_id, 'boutique', 'traiter')) WITH CHECK (majordhome.role_can(org_id, 'boutique', 'traiter'));
DROP POLICY IF EXISTS webshop_orders_delete ON majordhome.webshop_orders;
CREATE POLICY webshop_orders_delete ON majordhome.webshop_orders FOR DELETE TO authenticated
  USING (majordhome.user_effective_role(org_id) = 'org_admin');
DROP POLICY IF EXISTS webshop_order_items_org ON majordhome.webshop_order_items;
DROP POLICY IF EXISTS webshop_order_items_select ON majordhome.webshop_order_items;
CREATE POLICY webshop_order_items_select ON majordhome.webshop_order_items FOR SELECT TO authenticated
  USING (org_id IN (SELECT om.org_id FROM core.organization_members om WHERE om.user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS webshop_order_items_write ON majordhome.webshop_order_items;
CREATE POLICY webshop_order_items_write ON majordhome.webshop_order_items FOR ALL TO authenticated
  USING (majordhome.role_can(org_id, 'boutique', 'traiter')) WITH CHECK (majordhome.role_can(org_id, 'boutique', 'traiter'));

-- Campagnes : textes et segments à l'administrateur. L'envoi passe par l'edge mailing-send.
DROP POLICY IF EXISTS mail_campaigns_insert ON majordhome.mail_campaigns;
DROP POLICY IF EXISTS mail_campaigns_update ON majordhome.mail_campaigns;
DROP POLICY IF EXISTS mail_campaigns_delete ON majordhome.mail_campaigns;
CREATE POLICY mail_campaigns_insert ON majordhome.mail_campaigns FOR INSERT TO authenticated
  WITH CHECK (majordhome.role_can(org_id, 'campagnes', 'gerer'));
CREATE POLICY mail_campaigns_update ON majordhome.mail_campaigns FOR UPDATE TO authenticated
  USING (majordhome.role_can(org_id, 'campagnes', 'gerer')) WITH CHECK (majordhome.role_can(org_id, 'campagnes', 'gerer'));
CREATE POLICY mail_campaigns_delete ON majordhome.mail_campaigns FOR DELETE TO authenticated
  USING (majordhome.role_can(org_id, 'campagnes', 'gerer'));
DROP POLICY IF EXISTS mail_segments_insert ON majordhome.mail_segments;
DROP POLICY IF EXISTS mail_segments_update ON majordhome.mail_segments;
DROP POLICY IF EXISTS mail_segments_delete ON majordhome.mail_segments;
CREATE POLICY mail_segments_insert ON majordhome.mail_segments FOR INSERT TO authenticated
  WITH CHECK (majordhome.role_can(org_id, 'campagnes', 'gerer'));
CREATE POLICY mail_segments_update ON majordhome.mail_segments FOR UPDATE TO authenticated
  USING (majordhome.role_can(org_id, 'campagnes', 'gerer')) WITH CHECK (majordhome.role_can(org_id, 'campagnes', 'gerer'));
CREATE POLICY mail_segments_delete ON majordhome.mail_segments FOR DELETE TO authenticated
  USING (majordhome.role_can(org_id, 'campagnes', 'gerer'));

-- Cédants et Prospection : un fichier, deux droits.
/* Droit qui gouverne un prospect d'après son module. */
CREATE OR REPLACE FUNCTION majordhome.prospect_can(p_org_id uuid, p_module text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
  SELECT majordhome.role_can(p_org_id, CASE WHEN p_module = 'cedants' THEN 'cedants' ELSE 'prospection_commerciale' END, 'view');
$function$;
DROP POLICY IF EXISTS prospects_insert ON majordhome.prospects;
DROP POLICY IF EXISTS prospects_update ON majordhome.prospects;
DROP POLICY IF EXISTS prospects_delete ON majordhome.prospects;
CREATE POLICY prospects_insert ON majordhome.prospects FOR INSERT TO authenticated
  WITH CHECK (majordhome.prospect_can(org_id, module));
CREATE POLICY prospects_update ON majordhome.prospects FOR UPDATE TO authenticated
  USING (majordhome.prospect_can(org_id, module)) WITH CHECK (majordhome.prospect_can(org_id, module));
CREATE POLICY prospects_delete ON majordhome.prospects FOR DELETE TO authenticated
  USING (majordhome.prospect_can(org_id, module));
DROP POLICY IF EXISTS interactions_insert ON majordhome.prospect_interactions;
CREATE POLICY interactions_insert ON majordhome.prospect_interactions FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM majordhome.prospects p
                       WHERE p.id = prospect_interactions.prospect_id AND majordhome.prospect_can(p.org_id, p.module)));

-- Visibilité locale. Lire reste à tout membre jusqu'au lot 4.
DROP POLICY IF EXISTS geogrid_scans_org_access ON majordhome.geogrid_scans;
DROP POLICY IF EXISTS geogrid_results_org_access ON majordhome.geogrid_results;
DROP POLICY IF EXISTS geogrid_benchmarks_org_members ON majordhome.geogrid_benchmarks;
DROP POLICY IF EXISTS geogrid_keyword_lists_org_members ON majordhome.geogrid_keyword_lists;
DROP POLICY IF EXISTS geogrid_scans_select ON majordhome.geogrid_scans;
CREATE POLICY geogrid_scans_select ON majordhome.geogrid_scans FOR SELECT TO authenticated
  USING (org_id IN (SELECT om.org_id FROM core.organization_members om WHERE om.user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS geogrid_scans_write ON majordhome.geogrid_scans;
CREATE POLICY geogrid_scans_write ON majordhome.geogrid_scans FOR ALL TO authenticated
  USING (majordhome.role_can(org_id, 'visibilite', 'view')) WITH CHECK (majordhome.role_can(org_id, 'visibilite', 'view'));
DROP POLICY IF EXISTS geogrid_results_select ON majordhome.geogrid_results;
CREATE POLICY geogrid_results_select ON majordhome.geogrid_results FOR SELECT TO authenticated
  USING (scan_id IN (SELECT s.id FROM majordhome.geogrid_scans s));
DROP POLICY IF EXISTS geogrid_results_write ON majordhome.geogrid_results;
CREATE POLICY geogrid_results_write ON majordhome.geogrid_results FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM majordhome.geogrid_scans s WHERE s.id = geogrid_results.scan_id AND majordhome.role_can(s.org_id, 'visibilite', 'view')))
  WITH CHECK (EXISTS (SELECT 1 FROM majordhome.geogrid_scans s WHERE s.id = geogrid_results.scan_id AND majordhome.role_can(s.org_id, 'visibilite', 'view')));
DROP POLICY IF EXISTS geogrid_benchmarks_select ON majordhome.geogrid_benchmarks;
CREATE POLICY geogrid_benchmarks_select ON majordhome.geogrid_benchmarks FOR SELECT TO authenticated
  USING (org_id IN (SELECT om.org_id FROM core.organization_members om WHERE om.user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS geogrid_benchmarks_write ON majordhome.geogrid_benchmarks;
CREATE POLICY geogrid_benchmarks_write ON majordhome.geogrid_benchmarks FOR ALL TO authenticated
  USING (majordhome.role_can(org_id, 'visibilite', 'view')) WITH CHECK (majordhome.role_can(org_id, 'visibilite', 'view'));
DROP POLICY IF EXISTS geogrid_keyword_lists_select ON majordhome.geogrid_keyword_lists;
CREATE POLICY geogrid_keyword_lists_select ON majordhome.geogrid_keyword_lists FOR SELECT TO authenticated
  USING (org_id IN (SELECT om.org_id FROM core.organization_members om WHERE om.user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS geogrid_keyword_lists_write ON majordhome.geogrid_keyword_lists;
CREATE POLICY geogrid_keyword_lists_write ON majordhome.geogrid_keyword_lists FOR ALL TO authenticated
  USING (majordhome.role_can(org_id, 'visibilite', 'view')) WITH CHECK (majordhome.role_can(org_id, 'visibilite', 'view'));

-- ── 7. Droits d'exécution ───────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.team_member_set_planning_role(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION majordhome.contrat_can(uuid, text)               FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION majordhome.prospect_can(uuid, text)              FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION majordhome.contracts_garde_prix()                FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.team_member_set_planning_role(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION majordhome.contrat_can(uuid, text)            TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION majordhome.prospect_can(uuid, text)           TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

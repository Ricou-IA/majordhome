-- Essai de 20261222_1 en production, dans une transaction ANNULÉE : à envoyer en une seule requête, à la suite
-- de la migration (node scripts/inscription/essai-en-prod.mjs). Un compte confirmé fabriqué ici s'inscrit ;
-- on contrôle ce que la fonction a écrit, puis l'exception finale défait tout, migration comprise.
DO $essai$
DECLARE
  v_uid uuid := gen_random_uuid();
  v_avant text; v_res jsonb; v_org uuid; v_settings jsonb; v_echecs text[] := '{}';
  v_attendu jsonb;
BEGIN
  v_avant := concat_ws('/', (SELECT count(*) FROM core.organizations), (SELECT count(*) FROM core.profiles));

  INSERT INTO auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  VALUES (v_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'essai-' || v_uid || '@exemple.invalid', now(),
          jsonb_build_object('entreprise_nom', '  Chauffage Essai 20261222  ', 'full_name', 'Essai Annulé'), now(), now());

  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_uid::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;
  v_res := public.inscription_finaliser();
  RESET ROLE;

  IF (v_res->'cree') IS DISTINCT FROM 'true'::jsonb THEN v_echecs := v_echecs || format('retour inattendu (%s)', v_res); END IF;
  v_org := (v_res->>'org_id')::uuid;
  SELECT settings INTO v_settings FROM core.organizations WHERE id = v_org AND name = 'Chauffage Essai 20261222' AND app_id = 'majordhome';
  v_attendu := jsonb_build_object(
    'statut_commercial', 'essai',
    'essai_depuis', to_char((now() AT TIME ZONE 'Europe/Paris')::date, 'YYYY-MM-DD'),
    'brand_name', 'Chauffage Essai 20261222',
    'modules', jsonb_build_object('entretiens', false, 'solaire', false, 'thermique', false));
  IF v_settings IS DISTINCT FROM v_attendu THEN v_echecs := v_echecs || format('settings : %s attendu, %s lu', v_attendu, v_settings); END IF;
  IF (SELECT count(*) FROM majordhome.organizations WHERE core_org_id = v_org) <> 1 THEN v_echecs := v_echecs || text 'ligne majordhome.organizations absente'; END IF;
  IF NOT EXISTS (SELECT 1 FROM core.profiles WHERE id = v_uid AND org_id = v_org AND app_role = 'org_admin') THEN v_echecs := v_echecs || text 'profil org_admin absent'; END IF;
  IF NOT EXISTS (SELECT 1 FROM core.organization_members WHERE user_id = v_uid AND org_id = v_org AND role = 'org_admin' AND status = 'active') THEN v_echecs := v_echecs || text 'adhésion org_admin active absente'; END IF;

  -- Rejouable : le second appel rend la même entreprise, sans rien créer.
  SET LOCAL ROLE authenticated;
  v_res := public.inscription_finaliser();
  RESET ROLE;
  IF (v_res->'cree') IS DISTINCT FROM 'false'::jsonb OR (v_res->>'org_id')::uuid IS DISTINCT FROM v_org THEN v_echecs := v_echecs || format('second appel : même entreprise et cree=false attendus (%s)', v_res); END IF;

  -- Les entreprises existantes ne sont pas touchées : aucune n'a reçu de drapeau par cette migration.
  IF EXISTS (SELECT 1 FROM core.organizations WHERE id <> v_org AND app_id = 'majordhome' AND updated_at >= transaction_timestamp()) THEN
    v_echecs := v_echecs || text 'une entreprise existante a été modifiée';
  END IF;

  IF array_length(v_echecs, 1) > 0 THEN
    RAISE EXCEPTION 'ESSAI_ECHEC %', array_to_string(v_echecs, ' | ');
  END IF;
  RAISE EXCEPTION 'ESSAI_OK avant=% settings=%', v_avant, v_settings;
END $essai$;

-- essai-etancheite.sql — essai ANNULÉ en production de la lecture libre de l'assistant (cadrage § 5.4, § 7 geste 6).
-- À jouer À LA SUITE de la migration, dans la même transaction annulée :
--   node scripts/documents/essai-en-prod.mjs \
--     --absent majordhome.assistant_questions,majordhome.assistant_signalements,public.assistant_base_lire \
--     supabase/migrations/20261204_2_assistant_base.sql scripts/assistant/essai-etancheite.sql
-- Ce que le harnais local ne peut pas prouver (le schéma core n'y a pas de RLS, les droits par objet n'y sont pas
-- photographiés) se mesure ici, sur les vraies règles d'accès : à la place d'un administrateur d'une AUTRE entreprise,
-- la lecture refuse ; à la place de l'administrateur de Mayer, module ouvert DANS CETTE TRANSACTION SEULEMENT, une
-- requête témoin ne rend aucune ligne d'une autre entreprise (cinq vues à identifiant « core », une à identifiant
-- « majordhome », les vues du socle : un sondage, pas les 146 vues — l'étanchéité vue par vue est celle de la RLS, que
-- l'assistant ne change pas). Ne se joue qu'AVEC la migration : la commande refuse une migration déjà appliquée ; une
-- variante à rejouer après application reste à écrire. Rien n'est conservé : la dernière instruction lève
-- ESSAI_OK, ce qui annule tout (migration, ouverture du module, ligne du journal des modules).
-- Aucune instruction de transaction dans ce fichier (le script d'essai les refuse).

-- Se met à la place d'un utilisateur, appelle la lecture, puis ANNULE (sous-transaction) : ni le rôle ni le passage en
-- lecture seule ne survivent à l'appel. Rend 'OK:<json>' ou 'ERR:<sqlstate>:<message>'.
CREATE FUNCTION pg_temp.tente(p_user uuid, p_org uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_res text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_res := public.assistant_base_lire(p_org, p_sql)::text;
    RAISE EXCEPTION 'sentinelle' USING ERRCODE = 'ZZ001';
  EXCEPTION
    WHEN SQLSTATE 'ZZ001' THEN RETURN 'OK:' || v_res;
    WHEN OTHERS THEN RETURN 'ERR:' || SQLSTATE || ':' || SQLERRM;
  END;
END $f$;

DO $$
DECLARE
  v_mayer uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1'; -- organisation CORE de Mayer (entreprise pilote)
  v_autre uuid := '62cd2073-96e0-4300-adae-4c1bb8934546'; -- organisation CORE de Cimaj (l'autre entreprise)
  v_admin_mayer uuid; v_admin_autre uuid; v_mayer_mdh uuid;
  r text; v_json json; v_vue text;
BEGIN
  SELECT om.user_id INTO v_admin_mayer FROM core.organization_members om JOIN core.profiles p ON p.id = om.user_id
   WHERE om.org_id = v_mayer AND om.role = 'org_admin' AND om.status = 'active' AND p.org_id = v_mayer
   ORDER BY om.user_id LIMIT 1;
  SELECT om.user_id INTO v_admin_autre FROM core.organization_members om
   WHERE om.org_id = v_autre AND om.role = 'org_admin' AND om.status = 'active'
   ORDER BY om.user_id LIMIT 1;
  IF v_admin_mayer IS NULL OR v_admin_autre IS NULL THEN
    RAISE EXCEPTION 'ESSAI_KO administrateur introuvable (Mayer : %, autre entreprise : %)', v_admin_mayer IS NOT NULL, v_admin_autre IS NOT NULL;
  END IF;

  -- (a) Module fermé partout : même l'administrateur de Mayer est refusé.
  r := pg_temp.tente(v_admin_mayer, v_mayer, 'select 1 as un');
  IF r <> 'ERR:42501:module_ferme' THEN RAISE EXCEPTION 'ESSAI_KO (a) module fermé : %', left(r, 200); END IF;

  -- (b) L'administrateur d'une autre entreprise ne lit pas Mayer.
  r := pg_temp.tente(v_admin_autre, v_mayer, 'select 1 as un');
  IF r <> 'ERR:42501:non_autorise' THEN RAISE EXCEPTION 'ESSAI_KO (b) autre entreprise sur Mayer : %', left(r, 200); END IF;

  -- (c) … ni sa propre entreprise, dont le module est fermé (ou dont le compte n'est pas admis).
  r := pg_temp.tente(v_admin_autre, v_autre, 'select 1 as un');
  IF r NOT IN ('ERR:42501:module_ferme', 'ERR:42501:plusieurs_organisations', 'ERR:42501:compte_non_admis') THEN
    RAISE EXCEPTION 'ESSAI_KO (c) autre entreprise sur elle-même : %', left(r, 200);
  END IF;

  -- (d) Module ouvert pour Mayer, DANS CETTE TRANSACTION SEULEMENT (annulée à la fin, journal des modules compris).
  PERFORM public.org_set_modules(v_mayer, '{"ia_service": true, "exploration_base": true}'::jsonb, 'essai annulé — étanchéité de l''assistant');

  r := pg_temp.tente(v_admin_mayer, v_mayer, 'select 1 as un');
  IF r NOT LIKE 'OK:%' THEN RAISE EXCEPTION 'ESSAI_KO (d) administrateur de Mayer, module ouvert : %', left(r, 200); END IF;

  -- (e) Requêtes témoins : aucune ligne d'une autre entreprise, vue par vue.
  FOREACH v_vue IN ARRAY ARRAY['majordhome_clients', 'majordhome_leads', 'majordhome_contracts', 'majordhome_entretien_sav', 'majordhome_kanban_cards'] LOOP
    r := pg_temp.tente(v_admin_mayer, v_mayer, format('select org_id, count(*) as n from public.%I group by 1', v_vue));
    IF r NOT LIKE 'OK:%' THEN RAISE EXCEPTION 'ESSAI_KO (e) % : %', v_vue, left(r, 200); END IF;
    v_json := substr(r, 4)::json;
    IF json_array_length(v_json->'lignes') <> 1 OR (v_json->'lignes'->0->>'org_id') IS DISTINCT FROM v_mayer::text THEN
      RAISE EXCEPTION 'ESSAI_KO (e) % rend autre chose que Mayer : %', v_vue, left(r, 300);
    END IF;
  END LOOP;

  -- (e bis) Une vue à identifiant « majordhome » : les RDV ne sont que ceux de Mayer.
  SELECT o.id INTO v_mayer_mdh FROM majordhome.organizations o WHERE o.core_org_id = v_mayer;
  r := pg_temp.tente(v_admin_mayer, v_mayer, 'select org_id, count(*) as n from public.majordhome_appointments group by 1');
  IF r NOT LIKE 'OK:%' THEN RAISE EXCEPTION 'ESSAI_KO (e bis) RDV : %', left(r, 200); END IF;
  v_json := substr(r, 4)::json;
  IF v_mayer_mdh IS NULL OR json_array_length(v_json->'lignes') <> 1 OR (v_json->'lignes'->0->>'org_id') IS DISTINCT FROM v_mayer_mdh::text THEN
    RAISE EXCEPTION 'ESSAI_KO (e bis) les RDV rendent autre chose que Mayer : %', left(r, 300);
  END IF;

  -- (f) Vues du socle : une seule organisation, des profils d'une seule organisation.
  r := pg_temp.tente(v_admin_mayer, v_mayer, 'select count(*) as n from public.organizations');
  IF r NOT LIKE 'OK:%' OR (substr(r, 4)::json->'lignes'->0->>'n') IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'ESSAI_KO (f) organisations visibles : %', left(r, 200); END IF;
  r := pg_temp.tente(v_admin_mayer, v_mayer, 'select count(distinct org_id) as n from public.profiles');
  IF r NOT LIKE 'OK:%' OR (substr(r, 4)::json->'lignes'->0->>'n') IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'ESSAI_KO (f) profils visibles : %', left(r, 200); END IF;

  -- (g) Module ouvert pour Mayer : l'autre entreprise reste refusée sur Mayer.
  r := pg_temp.tente(v_admin_autre, v_mayer, 'select 1 as un');
  IF r <> 'ERR:42501:non_autorise' THEN RAISE EXCEPTION 'ESSAI_KO (g) autre entreprise, module de Mayer ouvert : %', left(r, 200); END IF;

  -- (h) Ce que le filtre de texte refuse : attente, changement d'identité, schéma interne, deux instructions.
  r := pg_temp.tente(v_admin_mayer, v_mayer, 'select pg_sleep(7)');
  IF r <> 'ERR:42501:requete_refusee' THEN RAISE EXCEPTION 'ESSAI_KO (h) pg_sleep : %', left(r, 200); END IF;
  r := pg_temp.tente(v_admin_mayer, v_mayer, 'select set_config(''role'', ''service_role'', true)');
  IF r <> 'ERR:42501:requete_refusee' THEN RAISE EXCEPTION 'ESSAI_KO (h) set_config : %', left(r, 200); END IF;
  r := pg_temp.tente(v_admin_mayer, v_mayer, 'select * from majordhome.clients limit 1');
  IF r <> 'ERR:42501:requete_refusee' THEN RAISE EXCEPTION 'ESSAI_KO (h) schéma majordhome : %', left(r, 200); END IF;
  r := pg_temp.tente(v_admin_mayer, v_mayer, 'select * from core.organizations limit 1');
  IF r <> 'ERR:42501:requete_refusee' THEN RAISE EXCEPTION 'ESSAI_KO (h) schéma core : %', left(r, 200); END IF;
  r := pg_temp.tente(v_admin_mayer, v_mayer, 'select 1; select 2');
  IF r <> 'ERR:42501:requete_refusee' THEN RAISE EXCEPTION 'ESSAI_KO (h) deux instructions : %', left(r, 200); END IF;

  -- (i) Une écriture par une vue de public est arrêtée par la lecture seule de la transaction.
  r := pg_temp.tente(v_admin_mayer, v_mayer, 'with d as (delete from public.majordhome_clients where false returning 1) select count(*) as n from d');
  IF r NOT LIKE 'ERR:25006:%' THEN RAISE EXCEPTION 'ESSAI_KO (i) écriture : %', left(r, 200); END IF;

  -- (j) Droits : rien pour anon ; les écritures au serveur seul.
  IF has_function_privilege('anon', 'public.assistant_base_lire(uuid, text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.assistant_question_ranger(uuid, uuid, jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.assistant_signalement_creer(uuid, uuid, uuid, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.assistant_question_ranger(uuid, uuid, jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.assistant_signalement_creer(uuid, uuid, uuid, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'ESSAI_KO (j) une fonction de l''assistant est trop ouverte';
  END IF;
  IF has_table_privilege('anon', 'majordhome.assistant_questions', 'SELECT')
     OR has_table_privilege('authenticated', 'majordhome.assistant_questions', 'INSERT')
     OR has_table_privilege('authenticated', 'majordhome.assistant_signalements', 'INSERT')
     OR has_table_privilege('anon', 'public.majordhome_assistant_questions', 'SELECT')
     OR has_table_privilege('anon', 'public.majordhome_assistant_signalements', 'SELECT') THEN
    RAISE EXCEPTION 'ESSAI_KO (j) une table ou une vue de l''assistant est trop ouverte';
  END IF;

  RAISE EXCEPTION 'ESSAI_OK assistant, étanchéité (a)-(j)';
END $$;

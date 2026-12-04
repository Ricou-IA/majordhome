-- assert-rdv-imprevus.sql — vérifie 20261204_1_rdv_imprevus.sql sur le cluster de répétition.
-- Couvre : structure (vue security_invoker, ACL effectives, anon, baikal_reader), garde du
-- trigger (RDV inconnu ou d'une autre organisation refusé, auteur posé par la base),
-- contraintes (motif fermé, « autre » commenté, décalage daté), RLS (non-membre, membre),
-- journal non réécrivable (UPDATE / DELETE sans effet).
CREATE OR REPLACE FUNCTION pg_temp.expect_err(p_label text, p_sql text, p_code text) RETURNS void
LANGUAGE plpgsql AS $f$
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION '% : aucune erreur levée', p_label;
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE <> p_code THEN
    RAISE EXCEPTION '% : SQLSTATE % attendu, % reçu (%)', p_label, p_code, SQLSTATE, SQLERRM;
  END IF;
END;
$f$;

DO $$
DECLARE
  v_core   uuid := '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  v_org    uuid;
  v_autre  uuid;
  v_membre uuid;
  v_rdv    uuid := gen_random_uuid();
  v_rdv2   uuid := gen_random_uuid();
  n        int;
  r        record;
BEGIN
  SELECT id INTO v_org FROM majordhome.organizations WHERE core_org_id = v_core;
  SELECT id INTO v_autre FROM majordhome.organizations WHERE id <> v_org LIMIT 1;
  SELECT user_id INTO v_membre FROM core.organization_members WHERE org_id = v_core LIMIT 1;
  IF v_org IS NULL OR v_membre IS NULL THEN RAISE EXCEPTION 'fixtures org / membre absentes'; END IF;

  -- Fixtures : un RDV de Mayer, un RDV d'une autre organisation (s'il y en a une).
  INSERT INTO majordhome.appointments (id, org_id, appointment_type, status, scheduled_date, scheduled_start, scheduled_end)
  VALUES (v_rdv, v_org, 'other', 'scheduled', '2026-12-10', '08:30', '10:00');
  IF v_autre IS NOT NULL THEN
    INSERT INTO majordhome.appointments (id, org_id, appointment_type, status, scheduled_date, scheduled_start, scheduled_end)
    VALUES (v_rdv2, v_autre, 'other', 'scheduled', '2026-12-10', '08:30', '10:00');
  END IF;

  -- 1. Structure et ACL effectives ------------------------------------------------------------
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.majordhome_appointment_imprevus'::regclass
                  AND 'security_invoker=true' = ANY (reloptions)) THEN
    RAISE EXCEPTION 'vue : security_invoker manquant';
  END IF;
  IF has_table_privilege('anon', 'majordhome.appointment_imprevus', 'SELECT')
     OR has_table_privilege('anon', 'public.majordhome_appointment_imprevus', 'SELECT')
     OR has_table_privilege('anon', 'public.majordhome_appointment_imprevus', 'INSERT') THEN
    RAISE EXCEPTION 'anon lit ou écrit le journal';
  END IF;
  IF has_table_privilege('authenticated', 'public.majordhome_appointment_imprevus', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.majordhome_appointment_imprevus', 'DELETE')
     OR has_table_privilege('authenticated', 'majordhome.appointment_imprevus', 'UPDATE')
     OR has_table_privilege('authenticated', 'majordhome.appointment_imprevus', 'DELETE') THEN
    RAISE EXCEPTION 'authenticated peut réécrire le journal';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.majordhome_appointment_imprevus', 'INSERT')
     OR NOT has_table_privilege('authenticated', 'public.majordhome_appointment_imprevus', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated ne lit ou n''écrit pas le journal';
  END IF;
  IF NOT has_table_privilege('service_role', 'majordhome.appointment_imprevus', 'SELECT') THEN
    RAISE EXCEPTION 'service_role ne lit pas la table';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'baikal_reader')
     AND has_table_privilege('baikal_reader', 'majordhome.appointment_imprevus', 'SELECT') THEN
    RAISE EXCEPTION 'baikal_reader lit le journal';
  END IF;
  FOR r IN SELECT p.oid FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
            WHERE ns.nspname = 'majordhome' AND p.proname = 'appointment_imprevus_avant_ajout' LOOP
    IF has_function_privilege('anon', r.oid, 'EXECUTE') THEN RAISE EXCEPTION 'anon exécute le trigger'; END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'majordhome.appointment_imprevus'::regclass) THEN
    RAISE EXCEPTION 'RLS inactive';
  END IF;

  -- 2. Non-membre authentifié : rien à lire, rien à écrire -------------------------------------
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  PERFORM pg_temp.expect_err('non-membre écrit',
    format($q$INSERT INTO public.majordhome_appointment_imprevus (org_id, appointment_id, kind, motif)
              VALUES (%L, %L, 'annulation', 'meteo')$q$, v_org, v_rdv), '42501');

  -- 3. Membre : écrit, l'auteur est posé par la base ----------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_membre::text, true);
  INSERT INTO public.majordhome_appointment_imprevus
    (org_id, appointment_id, kind, motif, commentaire, ancien_date, ancien_debut, ancien_fin, created_by)
  VALUES (v_org, v_rdv, 'annulation', 'meteo', 'pluie forte', '2026-12-10', '08:30', '10:00', gen_random_uuid());
  SELECT count(*) INTO n FROM public.majordhome_appointment_imprevus
   WHERE appointment_id = v_rdv AND created_by = v_membre;
  IF n <> 1 THEN RAISE EXCEPTION 'auteur : posé par la base attendu (% ligne)', n; END IF;

  INSERT INTO public.majordhome_appointment_imprevus
    (org_id, appointment_id, kind, motif, ancien_date, ancien_debut, nouveau_date, nouveau_debut, client_etait_confirme)
  VALUES (v_org, v_rdv, 'decalage', 'materiel_non_livre', '2026-12-10', '08:30', '2026-12-12', '09:00', true);

  -- Contraintes
  PERFORM pg_temp.expect_err('motif hors liste',
    format($q$INSERT INTO public.majordhome_appointment_imprevus (org_id, appointment_id, kind, motif)
              VALUES (%L, %L, 'annulation', 'grève')$q$, v_org, v_rdv), '23514');
  PERFORM pg_temp.expect_err('autre sans commentaire',
    format($q$INSERT INTO public.majordhome_appointment_imprevus (org_id, appointment_id, kind, motif, commentaire)
              VALUES (%L, %L, 'annulation', 'autre', '  ')$q$, v_org, v_rdv), '23514');
  PERFORM pg_temp.expect_err('décalage sans nouvelle date',
    format($q$INSERT INTO public.majordhome_appointment_imprevus (org_id, appointment_id, kind, motif)
              VALUES (%L, %L, 'decalage', 'panne')$q$, v_org, v_rdv), '23514');
  PERFORM pg_temp.expect_err('RDV inconnu',
    format($q$INSERT INTO public.majordhome_appointment_imprevus (org_id, appointment_id, kind, motif)
              VALUES (%L, %L, 'annulation', 'panne')$q$, v_org, gen_random_uuid()), '23503');
  IF v_autre IS NOT NULL THEN
    -- RDV d'une autre organisation déclaré sous l'org du membre : refusé par le trigger.
    PERFORM pg_temp.expect_err('RDV d''une autre organisation',
      format($q$INSERT INTO public.majordhome_appointment_imprevus (org_id, appointment_id, kind, motif)
                VALUES (%L, %L, 'annulation', 'panne')$q$, v_org, v_rdv2), '23503');
  END IF;

  SELECT count(*) INTO n FROM public.majordhome_appointment_imprevus WHERE appointment_id = v_rdv;
  IF n <> 2 THEN RAISE EXCEPTION 'membre : 2 lignes attendues, % visibles', n; END IF;

  -- 4. Journal non réécrivable ---------------------------------------------------------------------
  PERFORM pg_temp.expect_err('UPDATE du journal',
    format($q$UPDATE public.majordhome_appointment_imprevus SET motif = 'panne' WHERE appointment_id = %L$q$, v_rdv), '42501');
  PERFORM pg_temp.expect_err('DELETE du journal',
    format($q$DELETE FROM public.majordhome_appointment_imprevus WHERE appointment_id = %L$q$, v_rdv), '42501');

  -- 5. Non-membre ne lit pas les lignes du membre ----------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  SELECT count(*) INTO n FROM public.majordhome_appointment_imprevus;
  IF n <> 0 THEN RAISE EXCEPTION 'non-membre : % lignes visibles', n; END IF;

  PERFORM set_config('role', 'postgres', true);
  RAISE NOTICE 'assert-rdv-imprevus : OK';
END $$;

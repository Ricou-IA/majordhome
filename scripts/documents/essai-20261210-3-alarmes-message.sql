-- assert-ref-alarmes-message.sql — vérifie 20261210_3_ref_alarmes_message.sql (alarme reconnue par son message quand
-- l'afficheur n'a pas de code, décision d'Eric du 2026-12-05).
--   (1) majordhome.ref_cle_alarme : même jeu que scripts/documents/data/alarmes-messages.json (copie voulue, à tenir
--       identique), NULL → '', STABLE, fermée à anon et PUBLIC ;
--   (2) code_cle posé par la base : un message est accepté (« MSG:… »), un texte sans lettre ni chiffre ou un code mal
--       tapé (« A5/ », « E1O1 », « 5.A5 », « A ») refusé, unicité
--       (carte, clé) sur les messages, recalcul à la modification du code ;
--   (3) ref_proposition_couverte : une proposition « no pellet » est couverte par l'alarme NO PELLET de SA carte ;
--   (4) reference_validation_agir : ajouter une proposition d'alarme dont le code est un message ; code illisible refusé ;
--   (5) chargeur : alarmes à message chargées, proposition couverte close « rattachee » ;
--   (6) droits des fonctions recréées inchangés.
-- Chaîne : 20261130_2, 20261130_3, 20261130_4, 20261130_5, 20261130_6, 20261201_1, 20261201_3, 20261202_1, 20261203_1,
-- 20261203_2, 20261203_3, 20261205_1, 20261205_2, 20261207_1, 20261207_2, 20261207_3, 20261209_1, 20261209_3, 20261210_1,
-- 20261210_3 (20261210_2 se passe : elle ne touche aucune fonction recréée ici, et pgvector manque au harnais).
-- Les écarts lèvent une exception → run.mjs sort en ECHEC. Fixtures annulées (ROLLBACK).

CREATE FUNCTION pg_temp.essai(p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE || ':' || SQLERRM;
END $f$;

DO $$
DECLARE
  v_rec record;
  v_txt text;
  v_id uuid;
  r jsonb;
BEGIN
  -- ── (1) ref_cle_alarme : jeu partagé avec cleAlarme ───────────────────────────────────────────────────────────
  FOR v_rec IN SELECT * FROM (VALUES
      ('A05', 'A5'), ('a 05', 'A5'), ('AL 04', 'AL4'), ('E-108', 'E108'),
      ('NO PELLET', 'MSG:no pellet'), ('no pellet', 'MSG:no pellet'), (E'NO\u00A0PELLET', 'MSG:no pellet'),
      (E'NO\u202FPELLET', 'MSG:no pellet'), (E'ALLUM. RAT\u00C9', 'MSG:allum rate'),
      ('FLAMME IRR.', 'MSG:flamme irr'), ('TFUM. ELEV.', 'MSG:tfum elev'), ('S. FUMEES', 'MSG:s fumees'), ('KCC', 'MSG:kcc'),
      ('STATUS XX', 'MSG:status xx'), ('CORRUPTED MEMORY', 'MSG:corrupted memory'), (E'D\u00E9blocage', 'MSG:deblocage'),
      (E'\u0152', 'MSG:oe'), ('TEMP+', 'MSG:temp plus'),
      ('A5/', ''), ('E1O1', ''), ('A 5,', ''), ('5.A5', ''), ('AB12C', ''), ('A', ''), ('A B', ''), ('05', ''),
      ('', ''), ('...', ''), (' - ', '')
    ) AS t(texte, cle) LOOP
    IF majordhome.ref_cle_alarme(v_rec.texte) IS DISTINCT FROM v_rec.cle THEN
      RAISE EXCEPTION '(1) ref_cle_alarme(%) = % ; attendu %', v_rec.texte, majordhome.ref_cle_alarme(v_rec.texte), v_rec.cle;
    END IF;
  END LOOP;
  IF majordhome.ref_cle_alarme(NULL) IS DISTINCT FROM '' THEN RAISE EXCEPTION '(1) ref_cle_alarme(NULL) doit rendre une chaîne vide'; END IF;
  -- un code se lit toujours comme un code : ref_cle_code inchangée
  IF majordhome.ref_cle_code('NO PELLET') <> '' OR majordhome.ref_cle_code('A05') <> 'A5' THEN
    RAISE EXCEPTION '(1) ref_cle_code doit rester inchangée';
  END IF;
  IF (SELECT p.provolatile FROM pg_proc p WHERE p.oid = 'majordhome.ref_cle_alarme(text)'::regprocedure) <> 's' THEN
    RAISE EXCEPTION '(1) ref_cle_alarme doit être STABLE (comme ref_cle_nom)';
  END IF;
  IF has_function_privilege('anon', 'majordhome.ref_cle_alarme(text)', 'EXECUTE') OR has_function_privilege('public', 'majordhome.ref_cle_alarme(text)', 'EXECUTE') THEN
    RAISE EXCEPTION '(1) ref_cle_alarme ouverte à anon ou PUBLIC';
  END IF;
  IF NOT has_function_privilege('service_role', 'majordhome.ref_cle_alarme(text)', 'EXECUTE') THEN
    RAISE EXCEPTION '(1) ref_cle_alarme fermée à service_role';
  END IF;

  -- ── (2) code_cle posé par la base ─────────────────────────────────────────────────────────────────────────────
  INSERT INTO majordhome.ref_electroniques (cle, libelle, fabricant) VALUES
    ('assertmsg_carte_a', 'Carte A', 'Test'), ('assertmsg_carte_b', 'Carte B', 'Test');
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alarmes (cle, electronique, code, libelle)
                            VALUES ('assertmsg_no_pellet', 'assertmsg_carte_a', 'NO PELLET', 'Manque de granulés')$q$);
  IF v_txt <> 'ok' THEN RAISE EXCEPTION '(2) alarme à message refusée : %', v_txt; END IF;
  IF (SELECT code_cle FROM majordhome.ref_alarmes WHERE cle = 'assertmsg_no_pellet') <> 'MSG:no pellet' THEN
    RAISE EXCEPTION '(2) code_cle d''un message : MSG:no pellet attendu';
  END IF;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alarmes (cle, electronique, code, libelle)
                            VALUES ('assertmsg_a5', 'assertmsg_carte_a', 'A05', 'Code')$q$);
  IF v_txt <> 'ok' OR (SELECT code_cle FROM majordhome.ref_alarmes WHERE cle = 'assertmsg_a5') <> 'A5' THEN
    RAISE EXCEPTION '(2) un code garde sa clé de code (A5) : %', v_txt;
  END IF;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alarmes (cle, electronique, code, libelle)
                            VALUES ('assertmsg_vide', 'assertmsg_carte_a', '...', 'x')$q$);
  IF v_txt NOT LIKE '23514:%' THEN RAISE EXCEPTION '(2) un texte sans lettre ni chiffre doit être refusé (23514) : %', v_txt; END IF;
  -- un code mal tapé n'est jamais un message fantôme
  FOR v_rec IN SELECT * FROM (VALUES ('A5/'), ('E1O1'), ('5.A5'), ('A')) AS t(code) LOOP
    v_txt := pg_temp.essai(format($q$INSERT INTO majordhome.ref_alarmes (cle, electronique, code, libelle)
                                     VALUES ('assertmsg_fantome', 'assertmsg_carte_a', %L, 'x')$q$, v_rec.code));
    IF v_txt NOT LIKE '23514:%' THEN RAISE EXCEPTION '(2) code mal tapé « % » : refus 23514 attendu : %', v_rec.code, v_txt; END IF;
  END LOOP;
  -- le même message (écrit autrement) sous la même carte : refusé ; sous une autre carte : accepté
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alarmes (cle, electronique, code, libelle)
                            VALUES ('assertmsg_no_pellet_bis', 'assertmsg_carte_a', 'no pellet', 'doublon')$q$);
  IF v_txt NOT LIKE '23505:%' THEN RAISE EXCEPTION '(2) doublon (carte, message) : refus 23505 attendu : %', v_txt; END IF;
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alarmes (cle, electronique, code, libelle)
                            VALUES ('assertmsg_no_pellet_b', 'assertmsg_carte_b', 'NO PELLET', 'Carte B')$q$);
  IF v_txt <> 'ok' THEN RAISE EXCEPTION '(2) le même message sous une autre carte doit être accepté : %', v_txt; END IF;
  -- un code_cle fourni par l'appelant est ignoré ; une modification du code recalcule la clé
  v_txt := pg_temp.essai($q$INSERT INTO majordhome.ref_alarmes (cle, electronique, code, code_cle, libelle)
                            VALUES ('assertmsg_kcc', 'assertmsg_carte_a', 'KCC', 'ZZ9', 'KCC')$q$);
  IF v_txt <> 'ok' OR (SELECT code_cle FROM majordhome.ref_alarmes WHERE cle = 'assertmsg_kcc') <> 'MSG:kcc' THEN
    RAISE EXCEPTION '(2) code_cle fourni par l''appelant : ignoré, recalculé (MSG:kcc) : %', v_txt;
  END IF;
  UPDATE majordhome.ref_alarmes SET code = 'TFUM. ELEV.' WHERE cle = 'assertmsg_kcc';
  IF (SELECT code_cle FROM majordhome.ref_alarmes WHERE cle = 'assertmsg_kcc') <> 'MSG:tfum elev' THEN
    RAISE EXCEPTION '(2) un code modifié recalcule code_cle';
  END IF;
  UPDATE majordhome.ref_alarmes SET code = 'KCC' WHERE cle = 'assertmsg_kcc';

  -- ── (3) ref_proposition_couverte ──────────────────────────────────────────────────────────────────────────────
  IF (majordhome.ref_proposition_couverte('alarme', 'no pellet', NULL, 'assertmsg_carte_a')) IS NOT TRUE THEN
    RAISE EXCEPTION '(3) « no pellet » doit être couverte par l''alarme NO PELLET de sa carte';
  END IF;
  IF (majordhome.ref_proposition_couverte('alarme', 'no pellet', NULL, 'assertmsg_rien')) IS NOT FALSE THEN
    RAISE EXCEPTION '(3) une autre carte ne couvre pas';
  END IF;
  IF (majordhome.ref_proposition_couverte('alarme', 'no pellet', NULL)) IS NOT FALSE THEN
    RAISE EXCEPTION '(3) sans carte : jamais couverte';
  END IF;
  IF (majordhome.ref_proposition_couverte('alarme', 'a 05', NULL, 'assertmsg_carte_a')) IS NOT TRUE THEN
    RAISE EXCEPTION '(3) un code reste couvert par sa clé de code (a 05 → A5)';
  END IF;
  IF (majordhome.ref_proposition_couverte('alarme', 'flamme irr', NULL, 'assertmsg_carte_a')) IS NOT FALSE THEN
    RAISE EXCEPTION '(3) un message absent de la carte n''est pas couvert';
  END IF;

  -- ── (4) reference_validation_agir : ajouter une alarme dont le code est un message ─────────────────────────────
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, electronique)
    VALUES ('alarme', 'FLAMME IRR.', 'flamme irr', 'assertmsg_carte_a') RETURNING id INTO v_id;
  v_txt := pg_temp.essai(format($q$SELECT public.reference_validation_agir('ajouter', %L, '{"cle":"assertmsg_vide2","code":"...","libelle":"x"}'::jsonb, 'test')$q$, v_id));
  IF v_txt NOT LIKE '22023:correction_invalide%' THEN RAISE EXCEPTION '(4) code illisible : correction_invalide attendu : %', v_txt; END IF;
  r := public.reference_validation_agir('ajouter', v_id, '{"cle":"assertmsg_flamme_irr","code":"FLAMME IRR.","libelle":"Flamme irrégulière"}'::jsonb, 'test');
  IF NOT EXISTS (SELECT 1 FROM majordhome.ref_alarmes a WHERE a.cle = 'assertmsg_flamme_irr' AND a.electronique = 'assertmsg_carte_a'
                   AND a.code = 'FLAMME IRR.' AND a.code_cle = 'MSG:flamme irr') THEN
    RAISE EXCEPTION '(4) alarme à message ajoutée sous la carte de la proposition : %', r;
  END IF;
  IF (SELECT statut FROM majordhome.ref_propositions WHERE id = v_id) <> 'ajoutee'
     OR NOT EXISTS (SELECT 1 FROM majordhome.ref_alias WHERE nature = 'alarme' AND cible = 'assertmsg_flamme_irr' AND texte_cle = 'flamme irr') THEN
    RAISE EXCEPTION '(4) proposition ajoutée et alias posé';
  END IF;

  -- ── (5) chargeur : alarmes à message, proposition couverte close « rattachee » ─────────────────────────────────
  INSERT INTO majordhome.ref_propositions (nature, texte, texte_cle, electronique)
    VALUES ('alarme', 'Speed up', 'speed up', 'assertmsg_carte_b') RETURNING id INTO v_id;
  r := public.ref_reference_charger(jsonb_build_object(
         'alarmes', jsonb_build_array(
           jsonb_build_object('cle', 'assertmsg_speed_up', 'electronique', 'assertmsg_carte_b', 'code', 'SPEED UP', 'libelle', 'Encodeur'),
           jsonb_build_object('cle', 'assertmsg_corrupted', 'electronique', 'assertmsg_carte_b', 'code', 'CORRUPTED MEMORY', 'libelle', 'Mémoire')),
         'alias', jsonb_build_array(jsonb_build_object('nature', 'alarme', 'cible', 'assertmsg_speed_up', 'texte', 'ALARME SPEED UP'))));
  IF (SELECT code_cle FROM majordhome.ref_alarmes WHERE cle = 'assertmsg_speed_up') <> 'MSG:speed up'
     OR (SELECT code_cle FROM majordhome.ref_alarmes WHERE cle = 'assertmsg_corrupted') <> 'MSG:corrupted memory' THEN
    RAISE EXCEPTION '(5) alarmes à message chargées : code_cle posé par la base : %', r;
  END IF;
  IF (SELECT statut FROM majordhome.ref_propositions WHERE id = v_id) <> 'rattachee' OR (r->>'propositions_rattachees')::int < 1 THEN
    RAISE EXCEPTION '(5) la proposition « speed up » est couverte par le lot : rattachee attendue : %', r;
  END IF;
  -- un lot dont un code est illisible est refusé en entier (23514)
  v_txt := pg_temp.essai($q$SELECT public.ref_reference_charger('{"alarmes":[{"cle":"assertmsg_rien","electronique":"assertmsg_carte_b","code":"--","libelle":"x"}]}'::jsonb)$q$);
  IF v_txt NOT LIKE '23514:%' THEN RAISE EXCEPTION '(5) code illisible dans un lot : refus 23514 attendu : %', v_txt; END IF;

  -- ── (6) droits des fonctions recréées inchangés ───────────────────────────────────────────────────────────────
  FOR v_rec IN SELECT * FROM (VALUES
      ('majordhome.ref_proposition_couverte(text,text,text,text)'), ('public.reference_validation_agir(text,uuid,jsonb,text)')
    ) AS t(f) LOOP
    IF has_function_privilege('anon', v_rec.f, 'EXECUTE') OR has_function_privilege('public', v_rec.f, 'EXECUTE')
       OR has_function_privilege('authenticated', v_rec.f, 'EXECUTE') THEN
      RAISE EXCEPTION '(6) % ouverte au-delà de service_role', v_rec.f;
    END IF;
    IF NOT has_function_privilege('service_role', v_rec.f, 'EXECUTE') THEN RAISE EXCEPTION '(6) % fermée à service_role', v_rec.f; END IF;
  END LOOP;
  IF has_function_privilege('authenticated', 'majordhome.ref_alarmes_poser_cle()', 'EXECUTE') THEN
    RAISE EXCEPTION '(6) ref_alarmes_poser_cle ouverte à authenticated';
  END IF;
  IF (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = 'public.reference_validation_agir(text,uuid,jsonb,text)'::regprocedure) IS NOT TRUE THEN
    RAISE EXCEPTION '(6) reference_validation_agir doit rester SECURITY DEFINER';
  END IF;

  RAISE NOTICE 'assert-ref-alarmes-message : OK';
END $$;


DO $fin$ BEGIN RAISE EXCEPTION 'ESSAI_OK 20261210_1..3 : alarmes à message'; END $fin$;

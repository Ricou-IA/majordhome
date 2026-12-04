-- 20261204_2_assistant_base.sql — assistant IA, bêta « explorer la base » : questions gardées, signalements, lecture seule.
-- Cadrage : docs/superpowers/specs/2026-12-04-assistant-ia-design.md §§ 5.3 (parcours), 5.4 (lecture), 5.7 (signalements).
-- Plan : docs/superpowers/plans/2026-12-04-assistant-ia.md (tâche 2).
-- org_id de ces tables = org CORE (core.organizations.id), comme majordhome.ia_usages.
-- Le front ne lit que par deux vues security_invoker ; les écritures passent par deux RPC service_role (edge
-- `assistant-base`). Aucune policy d'écriture : volontaire.
-- `public.assistant_base_lire` exécute une requête écrite par un modèle, AU NOM DE L'UTILISATEUR (SECURITY INVOKER) : ce
-- qu'elle rend est borné par la RLS de l'appelant, jamais par cette fonction. Elle n'ajoute que des refus.
-- Répétée sur scripts/migration-rehearsal/ (assert-assistant-base.sql). L'étanchéité entre entreprises d'une requête
-- libre ne se prouve pas sur le harnais (core sans RLS, ACL par objet non photographiées) : essai annulé en production.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Questions gardées : la question, ce que le modèle a compris, la requête, le nombre de lignes. Jamais une ligne
--    de résultat (elle se relit en rejouant la requête, sous les droits du moment).
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.assistant_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES core.organizations(id),
  created_by uuid NOT NULL,
  question text NOT NULL,
  comprehension text NOT NULL DEFAULT '',
  requete text NOT NULL DEFAULT '',
  impossible boolean NOT NULL DEFAULT false,
  raison text NOT NULL DEFAULT '',
  nb_lignes int NULL CHECK (nb_lignes >= 0),
  plus boolean NOT NULL DEFAULT false,
  erreur text NULL,
  duree_ms int NULL CHECK (duree_ms >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE majordhome.assistant_questions IS 'Assistant IA (bêta « explorer la base ») : questions posées à la base (org_id = org CORE). Écrite par public.assistant_question_ranger (service_role) seulement ; lue par l''org_admin de l''org via public.majordhome_assistant_questions. Ne contient aucune ligne de résultat.';
COMMENT ON COLUMN majordhome.assistant_questions.comprehension IS 'Ce que le modèle a compris de la question, en une phrase, affiché à l''utilisateur.';
COMMENT ON COLUMN majordhome.assistant_questions.requete IS 'Requête SQL proposée par le modèle (vide quand impossible).';
COMMENT ON COLUMN majordhome.assistant_questions.impossible IS 'Le modèle a répondu que la base ne permet pas de répondre (raison dans `raison`).';
COMMENT ON COLUMN majordhome.assistant_questions.nb_lignes IS 'Nombre de lignes rendues, plafonné à 500 ; NULL quand la requête n''a pas abouti.';
COMMENT ON COLUMN majordhome.assistant_questions.plus IS 'Vrai quand la requête rendait plus de 500 lignes.';
COMMENT ON COLUMN majordhome.assistant_questions.erreur IS 'Message de la base quand la requête a été refusée deux fois (lu par l''administrateur seul).';
CREATE INDEX IF NOT EXISTS assistant_questions_org_created_idx ON majordhome.assistant_questions (org_id, created_at DESC);

ALTER TABLE majordhome.assistant_questions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS assistant_questions_select ON majordhome.assistant_questions;
CREATE POLICY assistant_questions_select ON majordhome.assistant_questions FOR SELECT
  USING (org_id IN (SELECT om.org_id FROM core.organization_members om
                    WHERE om.user_id = auth.uid() AND om.role = 'org_admin' AND om.status = 'active'));
-- L'ACL par défaut du schéma accorde arwd à authenticated : on repart de zéro, SELECT seul.
REVOKE ALL ON majordhome.assistant_questions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.assistant_questions TO authenticated, service_role; -- vue security_invoker : SELECT de table requis

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Signalements « Ce n'est pas juste » : le registre de la dette du modèle de données. `statut` et `traitement`
--    sont posés par nous, à la main, quand la cause est corrigée (pas d'écran, pas de RPC).
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.assistant_signalements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES core.organizations(id),
  question_id uuid NOT NULL REFERENCES majordhome.assistant_questions(id) ON DELETE CASCADE,
  commentaire text NOT NULL DEFAULT '',
  statut text NOT NULL DEFAULT 'ouvert' CHECK (statut IN ('ouvert', 'traite')),
  traitement text NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  traite_at timestamptz NULL
);
COMMENT ON TABLE majordhome.assistant_signalements IS 'Assistant IA : réponses signalées fausses par l''administrateur (org_id = org CORE). Écrite par public.assistant_signalement_creer (service_role) ; statut et traitement posés à la main quand la cause est corrigée.';
COMMENT ON COLUMN majordhome.assistant_signalements.traitement IS 'Ce qui a été fait (colonne corrigée, note ajoutée à la carte…), affiché à l''administrateur.';
CREATE INDEX IF NOT EXISTS assistant_signalements_org_created_idx ON majordhome.assistant_signalements (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS assistant_signalements_question_idx ON majordhome.assistant_signalements (question_id);

ALTER TABLE majordhome.assistant_signalements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS assistant_signalements_select ON majordhome.assistant_signalements;
CREATE POLICY assistant_signalements_select ON majordhome.assistant_signalements FOR SELECT
  USING (org_id IN (SELECT om.org_id FROM core.organization_members om
                    WHERE om.user_id = auth.uid() AND om.role = 'org_admin' AND om.status = 'active'));
REVOKE ALL ON majordhome.assistant_signalements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.assistant_signalements TO authenticated, service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'baikal_reader') THEN
    REVOKE ALL ON majordhome.assistant_questions, majordhome.assistant_signalements FROM baikal_reader;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Vues de lecture (security_invoker : la RLS des tables s'applique).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.majordhome_assistant_questions WITH (security_invoker = true) AS
  SELECT q.id, q.org_id, q.created_by, q.question, q.comprehension, q.requete, q.impossible, q.raison, q.nb_lignes, q.plus,
         q.erreur, q.duree_ms, q.created_at,
         (SELECT p.full_name FROM public.profiles p WHERE p.id = q.created_by) AS user_name
  FROM majordhome.assistant_questions q;
REVOKE ALL ON public.majordhome_assistant_questions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.majordhome_assistant_questions TO authenticated, service_role;

CREATE OR REPLACE VIEW public.majordhome_assistant_signalements WITH (security_invoker = true) AS
  SELECT s.id, s.org_id, s.question_id, s.commentaire, s.statut, s.traitement, s.created_by, s.created_at, s.traite_at,
         q.question, q.comprehension, q.requete,
         (SELECT p.full_name FROM public.profiles p WHERE p.id = s.created_by) AS user_name
  FROM majordhome.assistant_signalements s
  JOIN majordhome.assistant_questions q ON q.id = s.question_id;
REVOKE ALL ON public.majordhome_assistant_signalements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.majordhome_assistant_signalements TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Garde de la lecture : QUI peut exécuter une requête libre. SECURITY DEFINER parce que la RLS de
--    core.organization_members ne montre à un utilisateur que les adhésions de l'organisation de son profil : un
--    compte membre de deux organisations ne se verrait qu'une adhésion. Dérivée d'auth.uid(), jamais d'un paramètre.
--    Garde positive partout (`IS NOT TRUE THEN refuser`).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.assistant_base_garde(p_org_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_modules jsonb;
BEGIN
  IF v_uid IS NULL OR p_org_id IS NULL THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;
  -- administrateur ACTIF de l'organisation demandée
  IF (EXISTS (SELECT 1 FROM core.organization_members om
              WHERE om.user_id = v_uid AND om.org_id = p_org_id AND om.role = 'org_admin' AND om.status = 'active')) IS NOT TRUE THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;
  -- UNE seule organisation, quel que soit l'état de l'adhésion : une requête libre lit tout ce que la RLS de
  -- l'appelant laisse passer, donc les lignes de toutes ses organisations.
  IF ((SELECT count(DISTINCT om.org_id) FROM core.organization_members om WHERE om.user_id = v_uid) = 1) IS NOT TRUE THEN
    RAISE EXCEPTION 'plusieurs_organisations' USING ERRCODE = '42501';
  END IF;
  -- profil rangé dans cette organisation, et pas super_admin (la RLS de core lui montre toutes les entreprises)
  IF ((SELECT p.org_id = p_org_id AND p.app_role <> 'super_admin' FROM core.profiles p WHERE p.id = v_uid)) IS NOT TRUE THEN
    RAISE EXCEPTION 'compte_non_admis' USING ERRCODE = '42501';
  END IF;
  -- modules ouverts par Baikal : booléens JSON stricts
  SELECT o.settings -> 'modules' INTO v_modules FROM core.organizations o WHERE o.id = p_org_id;
  IF (v_modules -> 'ia_service' = 'true'::jsonb AND v_modules -> 'exploration_base' = 'true'::jsonb) IS NOT TRUE THEN
    RAISE EXCEPTION 'module_ferme' USING ERRCODE = '42501';
  END IF;
END;
$$;
COMMENT ON FUNCTION majordhome.assistant_base_garde(uuid) IS 'Assistant IA : refuse (42501) tout appelant qui n''est pas l''org_admin actif d''une seule organisation (profil rangé dans celle-ci, pas super_admin) dont les modules ia_service et exploration_base sont ouverts. Appelée par public.assistant_base_lire.';
REVOKE EXECUTE ON FUNCTION majordhome.assistant_base_garde(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.assistant_base_garde(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Lecture : une requête SELECT / WITH, dans le schéma public, en lecture seule, 501 lignes au plus.
--    L'ORDRE DES ÉTAPES DÉCIDE DE LA SÉCURITÉ : garde → texte → lecture seule → exécution.
--    - SECURITY INVOKER : la requête tourne sous la RLS de l'appelant ; cette fonction ne donne aucun droit.
--    - Contre l'ÉCRITURE, la barrière est la lecture seule de la transaction (pas le filtre).
--    - Contre le CHANGEMENT D'IDENTITÉ, la barrière EST le filtre de noms : sous PostgREST la session appartient à
--      `authenticator`, qui peut prendre le rôle service_role ; `set_config('role', …)` rendrait donc la RLS
--      inopérante. Le filtre refuse set_config et toutes les fonctions de pg_catalog qui exécutent un texte reçu
--      (…_to_xml…, ts_stat, ts_rewrite, dblink) : sans elles, un nom interdit ne se fabrique pas par concaténation.
--      Reste ouvert, à relire avant toute ouverture plus large : une fonction de `public` exécutable par
--      authenticated qui exécuterait un texte reçu (mesure du 2026-12-04 : six fonctions SECURITY DEFINER à EXECUTE
--      dynamique — find_or_create_client, mail_fetch_recipients, mail_segment_count, mail_segment_preview,
--      rag_rechercher, update_majordhome_technical_visit — où PostgreSQL interdit de toute façon de changer de rôle).
--    - Contre la lecture hors du schéma public : tout nom de schéma présent dans la base, lu à l'appel.
--    - La requête est exécutée SEULE, par un curseur (pas enveloppée dans une sous-requête : une enveloppe se quitte
--      par des parenthèses déséquilibrées). On s'arrête à la 501ᵉ ligne.
--    - json (pas jsonb) : les clés gardent l'ordre des colonnes.
--    - Délai : PostgREST remonte `statement_timeout` au niveau de la transaction ; en SQL direct il n'arme pas
--      l'instruction en cours (authenticated garde son plafond de 8 s). Le délai ne coupe pas certains calculs
--      (xpath, normalize sur un très long texte) : ils sont refusés par le filtre.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assistant_base_lire(p_org_id uuid, p_sql text)
RETURNS json
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public
SET statement_timeout = '5s'
AS $$
DECLARE
  v_sql text;
  v_t text;
  v_schemas text;
  v_ligne record;
  v_lignes json[] := ARRAY[]::json[];
  v_n int := 0;
BEGIN
  PERFORM majordhome.assistant_base_garde(p_org_id);

  -- un point-virgule final est toléré (les modèles en écrivent un) ; tout autre est refusé plus bas
  v_sql := regexp_replace(btrim(coalesce(p_sql, ''), E' \t\r\n'), E';[ \t\r\n]*$', '');
  v_t := lower(v_sql);
  -- tous les schémas de la base sauf public, lus à l'appel (un schéma créé plus tard est couvert sans migration),
  -- en plus de la liste fixe des schémas de la plateforme (plus bas)
  SELECT string_agg(regexp_replace(lower(n.nspname), '([^a-z0-9_])', '\\\1', 'g'), '|') INTO v_schemas
  FROM pg_catalog.pg_namespace n WHERE n.nspname <> 'public';
  IF (v_sql <> '' AND length(v_sql) <= 8000
      AND v_t ~ '^(select|with)\M'
      AND v_t !~ ';'
      AND v_t !~ '--|/\*'
      AND v_t !~ 'u&[''"]'
      -- réglages de session, objets et fonctions du système, lecture de fichiers
      AND v_t !~ '\m(set_config|current_setting|setseed|dblink|lo_|copy|pg_)'
      -- fonctions qui exécutent un texte reçu
      AND v_t !~ '_to_xml|\mts_stat\M|\mts_rewrite\M'
      -- calculs que le délai ne coupe pas
      AND v_t !~ 'xml|xpath|\m(normalize|normalized|is_normalized|repeat)\M'
      -- noms d'objets et descriptions lus par conversion (les fonctions obj_ / col_ / shobj_description seulement :
      -- des colonnes de la carte finissent par « _description », sav_description par exemple)
      AND v_t !~ '\m(regclass|regproc|regprocedure|regoper|regoperator|regtype|regrole|regnamespace|regconfig|regdictionary|regcollation)\M|\mto_reg|\m(obj|col|shobj)_description\M'
      -- tout autre schéma que public
      AND v_t !~ '\m(majordhome|core|auth|vault|net|storage|realtime|extensions|catalog|sources|config|cron|graphql|graphql_public|pgbouncer|information_schema|supabase_migrations)"?\s*\.'
      AND v_t !~ ('\m(' || coalesce(v_schemas, 'pg_catalog') || ')"?\s*\.')
     ) IS NOT TRUE THEN
    RAISE EXCEPTION 'requete_refusee' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('transaction_read_only', 'on', true);

  FOR v_ligne IN EXECUTE v_sql LOOP
    v_n := v_n + 1;
    v_lignes := v_lignes || row_to_json(v_ligne);
    EXIT WHEN v_n >= 501;
  END LOOP;
  RETURN json_build_object('lignes', array_to_json(v_lignes), 'nombre', v_n);
END;
$$;
COMMENT ON FUNCTION public.assistant_base_lire(uuid, text) IS 'Assistant IA (bêta) : exécute au nom de l''appelant une requête SELECT / WITH du schéma public, en lecture seule, 501 lignes au plus. Réservée à l''org_admin actif d''une seule organisation, modules ia_service et exploration_base ouverts. Refus : non_autorise, plusieurs_organisations, compte_non_admis, module_ferme, requete_refusee (42501).';
REVOKE EXECUTE ON FUNCTION public.assistant_base_lire(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assistant_base_lire(uuid, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Écritures du serveur (edge `assistant-base`). Elles prennent org_id et user_id en paramètre : service_role seul,
--    et l'utilisateur reçu doit être membre de l'organisation (règle des RPC qui prennent un user_id).
--    Une valeur mal formée de p_ligne ne fait pas perdre la question : elle est rangée vide ou bornée.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assistant_question_ranger(p_org_id uuid, p_user_id uuid, p_ligne jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_id uuid;
  v_nb numeric := CASE WHEN jsonb_typeof(p_ligne -> 'nb_lignes') = 'number' THEN (p_ligne ->> 'nb_lignes')::numeric END;
  v_duree numeric := CASE WHEN jsonb_typeof(p_ligne -> 'duree_ms') = 'number' THEN (p_ligne ->> 'duree_ms')::numeric END;
BEGIN
  IF p_org_id IS NULL OR p_user_id IS NULL
     OR (EXISTS (SELECT 1 FROM core.organization_members om WHERE om.org_id = p_org_id AND om.user_id = p_user_id)) IS NOT TRUE THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;
  IF (jsonb_typeof(p_ligne -> 'question') = 'string' AND btrim(p_ligne ->> 'question') <> '') IS NOT TRUE THEN
    RAISE EXCEPTION 'question_requise' USING ERRCODE = '22023';
  END IF;
  INSERT INTO majordhome.assistant_questions (org_id, created_by, question, comprehension, requete, impossible, raison, nb_lignes, plus, erreur, duree_ms)
  VALUES (
    p_org_id, p_user_id,
    left(btrim(p_ligne ->> 'question'), 500),
    left(CASE WHEN jsonb_typeof(p_ligne -> 'comprehension') = 'string' THEN p_ligne ->> 'comprehension' ELSE '' END, 1000),
    left(CASE WHEN jsonb_typeof(p_ligne -> 'requete') = 'string' THEN p_ligne ->> 'requete' ELSE '' END, 8000),
    coalesce(p_ligne -> 'impossible' = 'true'::jsonb, false),
    left(CASE WHEN jsonb_typeof(p_ligne -> 'raison') = 'string' THEN p_ligne ->> 'raison' ELSE '' END, 1000),
    CASE WHEN v_nb IS NOT NULL THEN least(greatest(floor(v_nb), 0), 500)::int END, -- greatest() ignore les NULL : sans CASE, absent deviendrait 0
    coalesce(p_ligne -> 'plus' = 'true'::jsonb, false),
    left(CASE WHEN jsonb_typeof(p_ligne -> 'erreur') = 'string' THEN nullif(p_ligne ->> 'erreur', '') END, 2000),
    CASE WHEN v_duree IS NOT NULL THEN least(greatest(floor(v_duree), 0), 2147483647)::int END
  )
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
COMMENT ON FUNCTION public.assistant_question_ranger(uuid, uuid, jsonb) IS 'Assistant IA : garde une question posée à la base (question, comprehension, requete, impossible, raison, nb_lignes, plus, erreur, duree_ms). L''auteur doit être membre de l''organisation. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.assistant_question_ranger(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assistant_question_ranger(uuid, uuid, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.assistant_signalement_creer(p_org_id uuid, p_user_id uuid, p_question_id uuid, p_commentaire text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p_org_id IS NULL OR p_user_id IS NULL
     OR (EXISTS (SELECT 1 FROM core.organization_members om WHERE om.org_id = p_org_id AND om.user_id = p_user_id)) IS NOT TRUE THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;
  IF (EXISTS (SELECT 1 FROM majordhome.assistant_questions q WHERE q.id = p_question_id AND q.org_id = p_org_id)) IS NOT TRUE THEN
    RAISE EXCEPTION 'question_inconnue' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO majordhome.assistant_signalements (org_id, question_id, commentaire, created_by)
  VALUES (p_org_id, p_question_id, left(btrim(coalesce(p_commentaire, '')), 1000), p_user_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
COMMENT ON FUNCTION public.assistant_signalement_creer(uuid, uuid, uuid, text) IS 'Assistant IA : signale une réponse fausse. L''auteur doit être membre de l''organisation et la question doit être de celle-ci (question_inconnue sinon). service_role seul.';
REVOKE EXECUTE ON FUNCTION public.assistant_signalement_creer(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assistant_signalement_creer(uuid, uuid, uuid, text) TO service_role;

-- 20261205_1_documents_questions.sql — « Interroger la documentation » (POC) : questions gardées et lectures de service.
-- Cadrage : docs/superpowers/specs/2026-12-04-recyclage-arpet-ged-design.md § 6.
-- Plan : docs/superpowers/plans/2026-12-04-interroger-documentation-tranche-1.md (tâche 5).
-- org_id de cette table = org CORE (core.organizations.id), comme majordhome.ia_usages et majordhome.rag_sources.
-- Le front ne lit que par une vue security_invoker ; les écritures passent par deux RPC service_role (edge
-- `documents-repondre`). Aucune policy d'écriture : volontaire.
-- Aucune table existante n'est modifiée, aucune vue existante n'est recréée.
-- Répétée sur scripts/migration-rehearsal/ (assert-documents-questions.sql).

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Questions posées à la documentation : la question, la réponse rendue (texte, étapes, sources), son coût.
--    `client_id` et `equipment_model_id` n'ont PAS de clé étrangère (comme majordhome.audit_log) : une question ne
--    doit ni retenir une fiche importée qu'on retire, ni compter dans une fusion de fiches ; leur organisation est
--    contrôlée à l'écriture par documents_question_ranger.
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.documents_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES core.organizations(id),
  created_by uuid NOT NULL,
  created_by_name text NULL,
  client_id uuid NULL,
  equipment_model_id uuid NULL,
  question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 500),
  reponse jsonb NOT NULL CHECK (jsonb_typeof(reponse) = 'object'),
  rien_trouve boolean NOT NULL DEFAULT false,
  modele text NULL,
  cout_usd numeric NULL CHECK (cout_usd >= 0),
  credits int NULL CHECK (credits >= 0),
  duree_ms int NULL CHECK (duree_ms >= 0),
  ia_usage_id uuid NULL,
  signalee_at timestamptz NULL,
  signalee_par uuid NULL,
  signalement text NULL CHECK (signalement IS NULL OR char_length(signalement) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT documents_questions_client_ou_modele CHECK (client_id IS NULL OR equipment_model_id IS NULL)
);
COMMENT ON TABLE majordhome.documents_questions IS 'Interroger la documentation (POC) : questions posées et réponses rendues (org_id = org CORE). Écrite par public.documents_question_ranger et public.documents_question_signaler (service_role) seulement ; lue par public.majordhome_documents_questions. La question et la réponse ne sont gardées nulle part ailleurs.';
COMMENT ON COLUMN majordhome.documents_questions.reponse IS '{ texte, etapes, rien_trouve, d_apres_la_fiche, sans_source, sources: [{ documentId, titre, typeDocument, appareils, pages, pageDebut, bucket, chemin }], modele } — forme de reponseAGarder (src/lib/documents/reponseQuestion.js).';
COMMENT ON COLUMN majordhome.documents_questions.client_id IS 'Client sur la fiche duquel la question a été posée (sans clé étrangère). Une question sur un client n''est lue que par qui a le droit de voir les clients.';
COMMENT ON COLUMN majordhome.documents_questions.modele IS 'Modèle qui a répondu ; NULL quand rien n''a été envoyé au modèle (aucun passage, rien à lire).';
COMMENT ON COLUMN majordhome.documents_questions.signalee_at IS 'Premier « Ce n''est pas juste » ; un second signalement ne le remplace pas.';
CREATE INDEX IF NOT EXISTS documents_questions_org_created_idx ON majordhome.documents_questions (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS documents_questions_org_client_created_idx ON majordhome.documents_questions (org_id, client_id, created_at DESC);

ALTER TABLE majordhome.documents_questions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS documents_questions_select ON majordhome.documents_questions;
-- Garde écrite en positif : il faut être membre ACTIF de l'organisation, puis être l'auteur, ou avoir le droit de
-- voir les clients quand la question porte sur un client, ou être administrateur.
CREATE POLICY documents_questions_select ON majordhome.documents_questions FOR SELECT TO authenticated
  USING (
    org_id IN (SELECT om.org_id FROM core.organization_members om
               WHERE om.user_id = auth.uid() AND om.status = 'active')
    AND (
      created_by = auth.uid()
      OR (client_id IS NOT NULL AND (majordhome.role_can(org_id, 'clients', 'view')) IS TRUE)
      OR org_id IN (SELECT om.org_id FROM core.organization_members om
                    WHERE om.user_id = auth.uid() AND om.role = 'org_admin' AND om.status = 'active')
    )
  );
-- L'ACL par défaut du schéma accorde arwd à authenticated : on repart de zéro, SELECT seul.
REVOKE ALL ON majordhome.documents_questions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.documents_questions TO authenticated, service_role; -- vue security_invoker : SELECT de table requis

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'baikal_reader') THEN
    REVOKE ALL ON majordhome.documents_questions FROM baikal_reader;
  END IF;
END $$;

CREATE OR REPLACE VIEW public.majordhome_documents_questions WITH (security_invoker = true) AS
  SELECT q.id, q.org_id, q.created_by, q.created_by_name, q.client_id, q.equipment_model_id, q.question, q.reponse,
         q.rien_trouve, q.modele, q.cout_usd, q.credits, q.duree_ms, q.ia_usage_id, q.signalee_at, q.signalee_par,
         q.signalement, q.created_at
  FROM majordhome.documents_questions q;
REVOKE ALL ON public.majordhome_documents_questions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.majordhome_documents_questions TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Ranger une question. L'organisation et l'auteur sont reçus du serveur (service_role seul) : l'auteur doit être
--    membre ACTIF de l'organisation, le client et le modèle doivent être de cette organisation (règle des RPC qui
--    prennent un identifiant : vérifier l'appelant ne suffit pas).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.documents_question_ranger(
  p_org_id uuid, p_user_id uuid, p_client_id uuid, p_equipment_model_id uuid, p_question text, p_reponse jsonb,
  p_rien_trouve boolean, p_details jsonb, p_ia_usage_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_question text := btrim(p_question);
  v_d jsonb := CASE WHEN jsonb_typeof(p_details) = 'object' THEN p_details ELSE '{}'::jsonb END;
  v_cout numeric := CASE WHEN jsonb_typeof(v_d -> 'cout_usd') = 'number' THEN (v_d ->> 'cout_usd')::numeric END;
  v_credits numeric := CASE WHEN jsonb_typeof(v_d -> 'credits') = 'number' THEN (v_d ->> 'credits')::numeric END;
  v_duree numeric := CASE WHEN jsonb_typeof(v_d -> 'duree_ms') = 'number' THEN (v_d ->> 'duree_ms')::numeric END;
  v_id uuid;
BEGIN
  IF (p_org_id IS NOT NULL AND p_user_id IS NOT NULL AND char_length(v_question) BETWEEN 1 AND 500
      AND jsonb_typeof(p_reponse) = 'object' AND (p_client_id IS NULL OR p_equipment_model_id IS NULL)) IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  IF (EXISTS (SELECT 1 FROM core.organization_members om
              WHERE om.org_id = p_org_id AND om.user_id = p_user_id AND om.status = 'active')) IS NOT TRUE THEN
    RAISE EXCEPTION 'membre_requis' USING ERRCODE = '42501';
  END IF;
  IF p_client_id IS NOT NULL AND (EXISTS (SELECT 1 FROM majordhome.clients c
              WHERE c.id = p_client_id AND c.org_id = p_org_id)) IS NOT TRUE THEN
    RAISE EXCEPTION 'client_autre_organisation' USING ERRCODE = '42501';
  END IF;
  IF p_equipment_model_id IS NOT NULL AND (EXISTS (SELECT 1 FROM majordhome.equipment_models m
              WHERE m.id = p_equipment_model_id AND m.org_id = p_org_id)) IS NOT TRUE THEN
    RAISE EXCEPTION 'modele_autre_organisation' USING ERRCODE = '42501';
  END IF;
  IF p_ia_usage_id IS NOT NULL AND (EXISTS (SELECT 1 FROM majordhome.ia_usages u
              WHERE u.id = p_ia_usage_id AND u.org_id = p_org_id)) IS NOT TRUE THEN
    RAISE EXCEPTION 'usage_introuvable' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO majordhome.documents_questions (
    org_id, created_by, created_by_name, client_id, equipment_model_id, question, reponse, rien_trouve,
    modele, cout_usd, credits, duree_ms, ia_usage_id)
  VALUES (
    p_org_id, p_user_id,
    (SELECT nullif(btrim(pr.full_name), '') FROM core.profiles pr WHERE pr.id = p_user_id),
    p_client_id, p_equipment_model_id, v_question, p_reponse, coalesce(p_rien_trouve, false),
    left(CASE WHEN jsonb_typeof(v_d -> 'modele') = 'string' THEN nullif(v_d ->> 'modele', '') END, 100),
    CASE WHEN v_cout IS NOT NULL THEN greatest(v_cout, 0) END, -- greatest() ignore les NULL : sans CASE, absent deviendrait 0
    CASE WHEN v_credits IS NOT NULL THEN least(greatest(floor(v_credits), 0), 2147483647)::int END,
    CASE WHEN v_duree IS NOT NULL THEN least(greatest(floor(v_duree), 0), 2147483647)::int END,
    p_ia_usage_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
COMMENT ON FUNCTION public.documents_question_ranger(uuid, uuid, uuid, uuid, text, jsonb, boolean, jsonb, uuid) IS 'Interroger la documentation : garde une question et sa réponse. p_details = { modele, cout_usd, credits, duree_ms }. Refus : parametres_invalides, membre_requis, client_autre_organisation, modele_autre_organisation, usage_introuvable. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.documents_question_ranger(uuid, uuid, uuid, uuid, text, jsonb, boolean, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.documents_question_ranger(uuid, uuid, uuid, uuid, text, jsonb, boolean, jsonb, uuid) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. « Ce n'est pas juste ». Vrai si la question est de l'organisation ; le premier signalement est gardé.
--    L'edge vérifie d'abord, au jeton de la personne, qu'elle peut lire la question.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.documents_question_signaler(p_org_id uuid, p_id uuid, p_user_id uuid, p_commentaire text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
BEGIN
  IF p_org_id IS NULL OR p_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  IF (EXISTS (SELECT 1 FROM core.organization_members om
              WHERE om.org_id = p_org_id AND om.user_id = p_user_id AND om.status = 'active')) IS NOT TRUE THEN
    RAISE EXCEPTION 'membre_requis' USING ERRCODE = '42501';
  END IF;
  UPDATE majordhome.documents_questions q
     SET signalee_at = now(), signalee_par = p_user_id,
         signalement = nullif(left(btrim(coalesce(p_commentaire, '')), 1000), '')
   WHERE q.id = p_id AND q.org_id = p_org_id AND q.signalee_at IS NULL;
  RETURN EXISTS (SELECT 1 FROM majordhome.documents_questions q WHERE q.id = p_id AND q.org_id = p_org_id);
END;
$$;
COMMENT ON FUNCTION public.documents_question_signaler(uuid, uuid, uuid, text) IS 'Interroger la documentation : signale une réponse fausse. Rend faux si la question n''est pas de l''organisation ; un second signalement ne remplace pas le premier. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.documents_question_signaler(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.documents_question_signaler(uuid, uuid, uuid, text) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Où en est la documentation des appareils d'un client : une ligne par appareil.
--    « Quels documents s'appliquent à un équipement » n'a qu'une définition, la vue
--    public.majordhome_equipment_model_documents (comme rag_rechercher). Ne sont comptés que les documents que la
--    base interrogeable connaît (une photo ou un document « autre » n'y entre pas) et qui ne sont pas en échec :
--    documents − prets = ce qui est encore en préparation.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.documents_question_etat_client(p_org_id uuid, p_client_id uuid)
RETURNS TABLE (equipment_id uuid, equipment_model_id uuid, documents int, prets int, sources_en_attente uuid[])
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
  SELECT e.id,
         e.equipment_model_id,
         (count(DISTINCT rd.id) FILTER (WHERE rd.statut IN ('en_attente', 'en_cours', 'pret')))::int,
         (count(DISTINCT rd.id) FILTER (WHERE rd.statut = 'pret'))::int,
         COALESCE(array_agg(DISTINCT vd.id) FILTER (WHERE rd.statut = 'en_attente'), ARRAY[]::uuid[])
  FROM majordhome.clients c
  JOIN majordhome.equipments e ON e.project_id = c.project_id
  LEFT JOIN public.majordhome_equipment_model_documents vd ON vd.equipment_id = e.id AND vd.org_id = p_org_id
  LEFT JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = vd.id AND s.org_id = p_org_id
  LEFT JOIN majordhome.rag_documents rd ON rd.id = s.rag_document_id
  WHERE p_org_id IS NOT NULL AND c.id = p_client_id AND c.org_id = p_org_id
  GROUP BY e.id, e.equipment_model_id
  ORDER BY e.id;
$$;
COMMENT ON FUNCTION public.documents_question_etat_client(uuid, uuid) IS 'Interroger la documentation : par appareil du client, documents interrogeables (hors échec), documents prêts, et lignes equipment_documents dont le document attend (à passer à rag_document_prioriser). Rien pour un client d''une autre organisation. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.documents_question_etat_client(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.documents_question_etat_client(uuid, uuid) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. À quels appareils appartient un document trouvé : rag_rechercher ne rend ni marque ni modèle, et le titre d'un
--    document relevé est souvent son nom de fichier. Toujours par les lignes de p_org_id seulement.
--    Sans client : les fiches de modèle que le document sert (ou la marque et le modèle saisis au dépôt, ou la
--    marque seule). Avec un client : seulement ses appareils que le document sert.
--    Le nom d'un modèle suit la Bibliothèque : model_name, à défaut name.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rag_documents_appareils(p_org_id uuid, p_document_ids uuid[], p_client_id uuid DEFAULT NULL)
RETURNS TABLE (document_id uuid, appareil text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
  SELECT DISTINCT x.document_id, x.appareil
  FROM (
    -- sans client : par les lignes de l'organisation rattachées au document
    SELECT s.rag_document_id AS document_id,
           btrim(concat_ws(' ',
             nullif(btrim(coalesce(m.brand, ed.brand)), ''),
             nullif(btrim(coalesce(nullif(btrim(m.model_name), ''), m.name, ed.model)), ''))) AS appareil
    FROM majordhome.rag_sources s
    JOIN majordhome.equipment_documents ed ON ed.id = s.source_id AND ed.org_id = p_org_id
    LEFT JOIN majordhome.equipment_models m ON m.id = ed.equipment_model_id AND m.org_id = p_org_id
    WHERE p_client_id IS NULL AND s.source_type = 'equipment_document' AND s.org_id = p_org_id
      AND s.rag_document_id = ANY (p_document_ids)
    UNION ALL
    -- avec un client : ses appareils que le document sert
    SELECT s.rag_document_id,
           btrim(concat_ws(' ',
             nullif(btrim(coalesce(m.brand, e.brand)), ''),
             nullif(btrim(coalesce(nullif(btrim(m.model_name), ''), m.name, e.model)), '')))
    FROM majordhome.clients c
    JOIN majordhome.equipments e ON e.project_id = c.project_id
    JOIN public.majordhome_equipment_model_documents vd ON vd.equipment_id = e.id AND vd.org_id = p_org_id
    JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = vd.id AND s.org_id = p_org_id
    LEFT JOIN majordhome.equipment_models m ON m.id = e.equipment_model_id AND m.org_id = p_org_id
    WHERE p_client_id IS NOT NULL AND c.id = p_client_id AND c.org_id = p_org_id
      AND s.rag_document_id = ANY (p_document_ids)
  ) x
  WHERE p_org_id IS NOT NULL AND x.appareil <> ''
  ORDER BY x.document_id, x.appareil;
$$;
COMMENT ON FUNCTION public.rag_documents_appareils(uuid, uuid[], uuid) IS 'Interroger la documentation : appareils que servent des documents du RAG, par les lignes de l''organisation seulement (marque et modèle). Avec p_client_id, seulement les appareils de ce client. Rien pour un document ou un client d''une autre organisation. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_documents_appareils(uuid, uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_documents_appareils(uuid, uuid[], uuid) TO service_role;

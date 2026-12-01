-- 20261203_2_documents_classement.sql — le type d'un document déposé est posé par la base et classé par le serveur
--
-- Eric 2026-12-01 : « le type de document devrait être vu par l'IA ». Le déposant choisissait à la main entre Notice,
-- Vue éclatée, Fiche technique, Procédure et Autre, et c'est ce choix qui décidait du partage du contenu entre les
-- entreprises (R403). Désormais :
--   1. un dépôt à la main (source nulle, pas de modèle fabricant) naît « à classer » si c'est un PDF, « autre » sinon ;
--      le type envoyé par l'écran est ignoré — un écran ancien resté en cache ne partage donc rien sans classement ;
--   2. un document à classer n'entre pas dans la file du RAG (ni à l'insertion, ni au rattrapage) ;
--   3. l'edge `documents-ingestion` liste les documents à classer, lit le début du texte, demande le type au modèle et
--      écrit par `equipment_document_classer` — qui ne touche que les lignes ENCORE à classer : un type corrigé à la
--      main entre-temps n'est jamais écrasé. Le changement de type déclenche la mise en file existante
--      (trg_rag_maj_equipment_document) : le partage découle du type et de la portée, comme avant ;
--   4. un document où le modèle a lu une donnée de client est classé « autre » avec `partage_bloque` : il ne reprend
--      plus un type de produit pour un modèle ou une marque, par personne (écran ou serveur) ;
--   5. un document ne reste jamais « à classer » : trois essais ratés, ou 24 heures, le rangent « autre » ; de même
--      trois PRISES sans issue (edge coupée en plein traitement) — chaque prise est comptée par la base.
-- Les 1 944 lignes relevées chez le fabricant (source non nulle) ne sont ni reclassées ni touchées.
--
-- `classement` (jsonb, écrit par le serveur seul — aucun droit d'UPDATE pour authenticated) :
--   { type_lu, donnees_client, raison, raison_code, partage_bloque, modele, classe_le, essais, prises, pris_le, dernier_code }
--   raison_code ∈ donnees_client | illisible | fichier_introuvable | trop_lourd | non_classe | retire_du_partage.
--   `essais` (pannes rapportées), `prises` (prises par l'edge) et `pris_le` ne vivent que tant que le document est à classer.
--
-- Corps repris de 20261202_1 (mise en file, rattrapage, cron) ; vues relues en production par pg_get_viewdef le
-- 2026-12-01. Aucun GRANT UPDATE sur la table ni sur le miroir (droits par colonne de 20261114_3 conservés par
-- CREATE OR REPLACE VIEW). Répétition : scripts/migration-rehearsal/assert-documents-classement.sql.
-- À appliquer avec le déploiement de `documents-ingestion` dans la foulée : sans l'edge, un dépôt resterait à classer.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Type « à classer » et trace du classement
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE majordhome.equipment_documents DROP CONSTRAINT IF EXISTS equipment_documents_document_type_check;
ALTER TABLE majordhome.equipment_documents ADD CONSTRAINT equipment_documents_document_type_check
  CHECK (document_type = ANY (ARRAY['notice'::text, 'vue_eclatee'::text, 'fiche_technique'::text, 'procedure'::text, 'autre'::text, 'a_classer'::text]));
ALTER TABLE majordhome.equipment_documents ADD COLUMN IF NOT EXISTS classement jsonb;
COMMENT ON COLUMN majordhome.equipment_documents.classement IS 'Trace du classement par l''IA d''un document déposé (type lu, donnée de client, raison, partage bloqué). Écrite par le serveur seul.';
CREATE INDEX IF NOT EXISTS equipment_documents_a_classer_idx ON majordhome.equipment_documents (created_at) WHERE document_type = 'a_classer';

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Le type d'un dépôt à la main ne vient jamais de l'écran
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.equipment_documents_type_au_depot() RETURNS trigger
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
BEGIN
  -- Dépôt à la main = ni relevé chez le fabricant, ni trouvé sur le web (ceux-là portent `source`).
  IF NEW.source IS NULL AND NEW.equipment_model_id IS NULL THEN
    NEW.document_type := CASE
      WHEN (lower(COALESCE(NEW.storage_path, '')) LIKE '%.pdf' OR NEW.mime_type = 'application/pdf') THEN 'a_classer'
      ELSE 'autre' END;
    NEW.classement := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.equipment_documents_type_au_depot() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS equipment_documents_type_au_depot ON majordhome.equipment_documents;
CREATE TRIGGER equipment_documents_type_au_depot BEFORE INSERT ON majordhome.equipment_documents
  FOR EACH ROW EXECUTE FUNCTION majordhome.equipment_documents_type_au_depot();

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Garde du changement de type
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.equipment_documents_garde_type() RETURNS trigger
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
BEGIN
  IF NEW.document_type IS NOT DISTINCT FROM OLD.document_type THEN
    RETURN NEW;
  END IF;
  -- « À classer » est un état posé par la base au dépôt, jamais un choix de l'écran.
  IF current_user = 'authenticated' AND NEW.document_type = 'a_classer' THEN
    RAISE EXCEPTION 'type_reserve' USING ERRCODE = '42501';
  END IF;
  -- Partage bloqué (donnée de client lue, ou retiré du partage) : plus de type de produit pour un modèle ou une
  -- marque, pour personne. Un document de portée « appareil » reste au dossier du client quel que soit son type.
  IF OLD.classement ->> 'partage_bloque' = 'true' AND OLD.scope IS DISTINCT FROM 'appareil'
     AND NEW.document_type IN ('notice', 'fiche_technique', 'procedure', 'vue_eclatee') THEN
    RAISE EXCEPTION 'partage_bloque' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.equipment_documents_garde_type() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS equipment_documents_garde_type ON majordhome.equipment_documents;
CREATE TRIGGER equipment_documents_garde_type BEFORE UPDATE OF document_type ON majordhome.equipment_documents
  FOR EACH ROW EXECUTE FUNCTION majordhome.equipment_documents_garde_type();

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Mise en file et rattrapage : un document à classer attend son type
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.rag_enfiler_equipment_document(p_doc majordhome.equipment_documents, p_priorite int DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_couche text;
  v_client uuid;
  v_etag text;
  v_empreinte text;
  v_origine text;
  v_statut text := 'en_attente';
  v_erreur text;
  v_titre text;
  v_id uuid;
BEGIN
  IF p_doc.id IS NULL OR p_doc.org_id IS NULL OR p_doc.storage_path IS NULL THEN
    RETURN NULL;
  END IF;
  IF (lower(p_doc.storage_path) LIKE '%.pdf' OR p_doc.mime_type = 'application/pdf') IS NOT TRUE THEN
    RETURN NULL;
  END IF;
  -- Pas encore classé : la couche dépend du type, que le serveur n'a pas encore posé.
  IF p_doc.document_type = 'a_classer' THEN
    RETURN NULL;
  END IF;

  -- « Ce client seulement » l'emporte : la portée « appareil » va au dossier du client, quel que soit le type.
  -- Sinon la nature décide. Même règle que coucheDuDocument (src/lib/documents/reglages.js).
  v_couche := CASE
    WHEN p_doc.scope = 'appareil' THEN 'dossier'
    WHEN p_doc.document_type IN ('notice', 'fiche_technique', 'procedure', 'vue_eclatee') THEN 'commune'
    ELSE 'entreprise' END;

  IF v_couche = 'dossier' THEN
    SELECT c.id INTO v_client
    FROM majordhome.equipments e
    JOIN majordhome.clients c ON c.project_id = e.project_id AND c.org_id = p_doc.org_id
    WHERE e.id = p_doc.equipment_id
    LIMIT 1;
    IF v_client IS NULL THEN
      RETURN NULL;
    END IF;
  END IF;

  v_origine := CASE
    WHEN p_doc.source IS NULL THEN 'depot'
    WHEN p_doc.storage_path LIKE '%/equipment-models/web/%' THEN 'web'
    ELSE 'releve' END;

  -- Empreinte : même règle que l'edge ia-notice (empreinteReleve) pour un fichier relevé ; sinon l'eTag de l'objet.
  v_etag := substring(p_doc.storage_path from '/equipment-models/site/doc-([A-Za-z0-9-]+)\.pdf$');
  IF v_etag IS NOT NULL THEN
    v_empreinte := 'etag:' || lower(v_etag);
  ELSE
    SELECT lower(btrim(replace(regexp_replace(btrim(o.metadata->>'eTag'), '^W/', '', 'i'), '"', ''))) INTO v_etag
    FROM storage.objects o
    WHERE o.bucket_id = 'product-documents' AND o.name = p_doc.storage_path
    LIMIT 1;
    IF v_etag ~ '^[a-z0-9-]{1,180}$' THEN
      v_empreinte := 'md5:' || v_etag;
    ELSE
      v_empreinte := 'chemin:' || left(p_doc.storage_path, 600);
      v_statut := 'echec';
      v_erreur := 'objet_introuvable';
    END IF;
  END IF;

  -- Titre. Un document commun déposé à la main est visible de toutes les entreprises : son titre est bâti du type,
  -- de la marque et du modèle, jamais du libellé ni du nom de fichier saisis (ils peuvent nommer un client).
  IF v_couche = 'commune' AND v_origine = 'depot' THEN
    SELECT btrim(concat_ws(' ',
             CASE p_doc.document_type WHEN 'notice' THEN 'Notice' WHEN 'fiche_technique' THEN 'Fiche technique'
                                      WHEN 'procedure' THEN 'Procédure' ELSE 'Vue éclatée' END,
             NULLIF(btrim(COALESCE(p_doc.brand, e.brand)), ''), NULLIF(btrim(COALESCE(p_doc.model, e.model)), '')))
      INTO v_titre
    FROM (SELECT 1) un
    LEFT JOIN majordhome.equipments e ON e.id = p_doc.equipment_id;
  ELSE
    v_titre := COALESCE(NULLIF(btrim(p_doc.label), ''), NULLIF(btrim(p_doc.file_name), ''), 'Document');
  END IF;

  INSERT INTO majordhome.rag_documents AS d
    (couche, org_id, client_id, origine, apporte_par_org, empreinte, source_path, titre, document_type, marque,
     statut, erreur, essais, termine_at, priorite)
  VALUES
    (v_couche,
     CASE WHEN v_couche = 'commune' THEN NULL ELSE p_doc.org_id END,
     v_client, v_origine, p_doc.org_id, left(v_empreinte, 700), p_doc.storage_path,
     left(COALESCE(NULLIF(v_titre, ''), 'Document'), 300),
     p_doc.document_type, NULLIF(btrim(p_doc.brand), ''),
     v_statut, v_erreur, CASE WHEN v_statut = 'echec' THEN 1 ELSE 0 END,
     CASE WHEN v_statut = 'echec' THEN now() ELSE NULL END,
     COALESCE(p_priorite, CASE WHEN v_origine = 'releve' THEN 0 ELSE 1 END))
  ON CONFLICT (couche, empreinte, (COALESCE(org_id, '00000000-0000-0000-0000-000000000000'::uuid)),
               (COALESCE(client_id, '00000000-0000-0000-0000-000000000000'::uuid)))
  DO UPDATE SET priorite = GREATEST(d.priorite, EXCLUDED.priorite), updated_at = now()
  RETURNING d.id INTO v_id;

  INSERT INTO majordhome.rag_sources (rag_document_id, source_type, source_id, org_id)
  VALUES (v_id, 'equipment_document', p_doc.id, p_doc.org_id)
  ON CONFLICT (source_type, source_id) DO UPDATE SET rag_document_id = EXCLUDED.rag_document_id;

  RETURN v_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.rag_enfiler_equipment_document(majordhome.equipment_documents, int) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rag_rattraper_sources(p_limite int DEFAULT 200)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_doc majordhome.equipment_documents%ROWTYPE;
  v_n int := 0;
BEGIN
  FOR v_doc IN
    SELECT d.* FROM majordhome.equipment_documents d
    WHERE NOT EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.source_type = 'equipment_document' AND s.source_id = d.id)
      AND (lower(d.storage_path) LIKE '%.pdf' OR d.mime_type = 'application/pdf')
      -- un document à classer attend son type : il ne doit pas occuper la limite
      AND d.document_type <> 'a_classer'
      -- un document de dossier sans client retrouvé ne se met pas en file : il ne doit pas occuper la limite
      AND (d.scope IS DISTINCT FROM 'appareil'
           OR EXISTS (SELECT 1 FROM majordhome.equipments e
                      JOIN majordhome.clients c ON c.project_id = e.project_id AND c.org_id = d.org_id
                      WHERE e.id = d.equipment_id))
    ORDER BY d.created_at
    LIMIT GREATEST(1, LEAST(COALESCE(p_limite, 200), 5000))
  LOOP
    IF majordhome.rag_enfiler_equipment_document(v_doc) IS NOT NULL THEN
      v_n := v_n + 1;
    END IF;
  END LOOP;
  RETURN v_n;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.rag_rattraper_sources(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_rattraper_sources(int) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Les trois RPC du classement (serveur seul)
-- ---------------------------------------------------------------------------------------------------------------
-- Documents à classer, les plus anciens d'abord, dix au plus ; chaque document rendu est « pris » pour trois minutes
-- (deux passages du cron ne classent pas le même document, un passage interrompu le rend) et sa prise est COMPTÉE.
-- Sortie de secours, avant la liste : un document dont la prise a expiré sans issue — l'edge a été coupée en plein
-- traitement, aucun essai raté n'a pu être rapporté — est rangé « autre » à la troisième prise, ou dès la première
-- s'il attend depuis plus de 24 heures. Sans elle, un PDF qui fait tomber l'edge serait repris toutes les trois
-- minutes, sans fin. Un document de plus de 24 heures jamais pris (cron à l'arrêt) a droit à un essai.
CREATE OR REPLACE FUNCTION public.equipment_documents_a_classer(p_limite int DEFAULT 10)
RETURNS TABLE (id uuid, org_id uuid, storage_path text, essais int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
#variable_conflict use_column
BEGIN
  UPDATE majordhome.equipment_documents d
  SET document_type = 'autre',
      classement = jsonb_build_object(
        'raison_code', 'non_classe',
        'dernier_code', CASE WHEN COALESCE((d.classement ->> 'prises')::int, 0) >= 3 THEN 'prise_sans_issue' ELSE 'delai_depasse' END,
        'classe_le', now())
  WHERE d.document_type = 'a_classer'
    AND (d.classement ->> 'pris_le')::timestamptz < now() - interval '3 minutes'
    AND (COALESCE((d.classement ->> 'prises')::int, 0) >= 3
         OR (COALESCE((d.classement ->> 'prises')::int, 0) >= 1 AND d.created_at < now() - interval '24 hours'));

  RETURN QUERY
  WITH a_prendre AS (
    SELECT d.id
    FROM majordhome.equipment_documents d
    WHERE d.document_type = 'a_classer'
      AND (d.classement ->> 'pris_le' IS NULL OR (d.classement ->> 'pris_le')::timestamptz < now() - interval '3 minutes')
    ORDER BY d.created_at, d.id
    LIMIT LEAST(GREATEST(COALESCE(p_limite, 10), 1), 10)
    FOR UPDATE SKIP LOCKED
  ), pris AS (
    UPDATE majordhome.equipment_documents d
    SET classement = COALESCE(d.classement, '{}'::jsonb)
                     || jsonb_build_object('pris_le', now(), 'prises', COALESCE((d.classement ->> 'prises')::int, 0) + 1)
    FROM a_prendre
    WHERE d.id = a_prendre.id
    RETURNING d.id, d.org_id, d.storage_path, d.created_at, COALESCE((d.classement ->> 'essais')::int, 0) AS essais
  )
  SELECT pris.id, pris.org_id, pris.storage_path, pris.essais FROM pris ORDER BY pris.created_at, pris.id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.equipment_documents_a_classer(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.equipment_documents_a_classer(int) TO service_role;

-- Écrit le type et la trace d'un document ENCORE à classer. Rend vrai si la ligne a été écrite, faux sinon (document
-- inconnu, déjà classé, ou type corrigé à la main entre-temps : rien n'est écrasé).
CREATE OR REPLACE FUNCTION public.equipment_document_classer(p_id uuid, p_type text, p_classement jsonb)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_classement jsonb := COALESCE(p_classement, '{}'::jsonb);
BEGIN
  IF p_type IS NULL OR p_type NOT IN ('notice', 'vue_eclatee', 'fiche_technique', 'procedure', 'autre') THEN
    RAISE EXCEPTION 'type_invalide' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(v_classement) <> 'object' THEN
    RAISE EXCEPTION 'classement_invalide' USING ERRCODE = '22023';
  END IF;
  -- Un partage bloqué ne va qu'avec « autre » : sinon la trace dirait bloqué et le type partagerait.
  IF v_classement ->> 'partage_bloque' = 'true' AND p_type <> 'autre' THEN
    RAISE EXCEPTION 'partage_bloque_exige_autre' USING ERRCODE = '22023';
  END IF;

  UPDATE majordhome.equipment_documents d
  SET document_type = p_type,
      classement = (v_classement - 'essais' - 'pris_le') || jsonb_build_object('classe_le', now())
  WHERE d.id = p_id AND d.document_type = 'a_classer';
  RETURN FOUND;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.equipment_document_classer(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.equipment_document_classer(uuid, text, jsonb) TO service_role;

-- Compte un essai raté (panne passagère). Au troisième, ou si le document attend depuis plus de 24 heures, il est
-- classé « autre » (raison `non_classe`) : un document ne reste jamais « à classer ». `pris_le` est gardé : l'essai
-- suivant n'a lieu que trois minutes plus tard. Rend le type du document après l'appel (NULL = document inconnu).
-- (Une edge coupée avant de rapporter son essai est couverte par le compte des prises d'equipment_documents_a_classer.)
CREATE OR REPLACE FUNCTION public.equipment_document_classement_rate(p_id uuid, p_code text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_doc majordhome.equipment_documents%ROWTYPE;
  v_essais int;
  v_code text := left(COALESCE(NULLIF(btrim(p_code), ''), 'erreur'), 60);
BEGIN
  SELECT * INTO v_doc FROM majordhome.equipment_documents d WHERE d.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_doc.document_type <> 'a_classer' THEN
    RETURN v_doc.document_type;
  END IF;
  v_essais := COALESCE((v_doc.classement ->> 'essais')::int, 0) + 1;
  IF v_essais >= 3 OR v_doc.created_at < now() - interval '24 hours' THEN
    UPDATE majordhome.equipment_documents d
    SET document_type = 'autre',
        classement = jsonb_build_object('raison_code', 'non_classe', 'dernier_code', v_code, 'classe_le', now())
    WHERE d.id = p_id;
    RETURN 'autre';
  END IF;
  UPDATE majordhome.equipment_documents d
  SET classement = COALESCE(d.classement, '{}'::jsonb) || jsonb_build_object('essais', v_essais, 'dernier_code', v_code)
  WHERE d.id = p_id;
  RETURN 'a_classer';
END;
$$;
REVOKE EXECUTE ON FUNCTION public.equipment_document_classement_rate(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.equipment_document_classement_rate(uuid, text) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Vues : `classement` en dernière colonne (corps relus en production le 2026-12-01)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.majordhome_equipment_documents WITH (security_invoker = true) AS
  SELECT id, org_id, brand, model, brand_key, model_key, document_type, label, file_name, storage_path, file_size,
         mime_type, uploaded_by, created_at, equipment_model_id, source, scope, equipment_id, classement
  FROM majordhome.equipment_documents;
REVOKE ALL ON public.majordhome_equipment_documents FROM PUBLIC, anon;

CREATE OR REPLACE VIEW public.majordhome_equipment_model_documents WITH (security_invoker = true) AS
  SELECT e.id AS equipment_id, d.id, d.org_id, d.brand, d.model, d.document_type, d.label, d.file_name, d.storage_path,
         d.file_size, d.mime_type, d.uploaded_by, d.created_at, d.equipment_model_id, false AS from_site, d.scope, d.classement
  FROM majordhome.equipments e
  JOIN majordhome.equipment_documents d
    ON d.equipment_model_id IS NULL AND d.scope = 'modele'
   AND d.org_id = majordhome.project_org_id(e.project_id)
   AND d.brand_key = majordhome.equipment_model_key(e.brand)
   AND d.model_key = majordhome.equipment_model_key(e.model)
  UNION ALL
  SELECT e.id AS equipment_id, d.id, d.org_id, d.brand, d.model, d.document_type, d.label, d.file_name, d.storage_path,
         d.file_size, d.mime_type, d.uploaded_by, d.created_at, d.equipment_model_id, true AS from_site, 'modele'::text AS scope, d.classement
  FROM majordhome.equipments e
  JOIN majordhome.equipment_documents d
    ON d.equipment_model_id = e.equipment_model_id
   AND d.org_id = majordhome.project_org_id(e.project_id)
  UNION ALL
  SELECT e.id AS equipment_id, d.id, d.org_id, d.brand, d.model, d.document_type, d.label, d.file_name, d.storage_path,
         d.file_size, d.mime_type, d.uploaded_by, d.created_at, d.equipment_model_id, false AS from_site, d.scope, d.classement
  FROM majordhome.equipments e
  JOIN majordhome.equipment_documents d
    ON d.equipment_model_id IS NULL AND d.scope = 'marque'
   AND d.org_id = majordhome.project_org_id(e.project_id)
   AND d.brand_key = majordhome.equipment_model_key(e.brand)
  UNION ALL
  SELECT e.id AS equipment_id, d.id, d.org_id, d.brand, d.model, d.document_type, d.label, d.file_name, d.storage_path,
         d.file_size, d.mime_type, d.uploaded_by, d.created_at, d.equipment_model_id, false AS from_site, d.scope, d.classement
  FROM majordhome.equipments e
  JOIN majordhome.equipment_documents d
    ON d.scope = 'appareil' AND d.equipment_id = e.id
   AND d.org_id = majordhome.project_org_id(e.project_id);
REVOKE ALL ON public.majordhome_equipment_model_documents FROM PUBLIC, anon;

-- ---------------------------------------------------------------------------------------------------------------
-- 7. Cron : même cadence, même commande ; l'edge se réveille aussi quand un document est à classer
--    Vérifier : SELECT jobname, schedule FROM cron.job WHERE jobname = 'documents-ingestion';
-- ---------------------------------------------------------------------------------------------------------------
DO $$ BEGIN
  PERFORM cron.unschedule('documents-ingestion');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

SELECT cron.schedule('documents-ingestion', '* * * * *', $$
    SELECT net.http_post(
      url := 'https://ejqqqwudmizqisdkxohw.supabase.co/functions/v1/documents-ingestion',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'mdh_cron_secret' LIMIT 1)),
      body := '{"action":"traiter"}'::jsonb, timeout_milliseconds := 140000)
    WHERE EXISTS (SELECT 1 FROM majordhome.rag_documents d
                  WHERE d.couche = 'commune' AND d.priorite >= 1
                    AND (d.reprendre_apres IS NULL OR d.reprendre_apres <= now())
                    AND (d.statut = 'en_attente'
                         OR (d.statut = 'en_cours' AND COALESCE(d.bail_jusqu_a, '-infinity'::timestamptz) <= now())
                         OR (d.statut = 'echec' AND d.essais < 3 AND COALESCE(d.termine_at, '-infinity'::timestamptz) < now() - interval '24 hours')))
       OR EXISTS (SELECT 1 FROM majordhome.rag_copies_a_purger)
       OR EXISTS (SELECT 1 FROM majordhome.equipment_documents ed WHERE ed.document_type = 'a_classer')
       OR EXISTS (SELECT 1 FROM majordhome.equipment_documents ed
                  WHERE ed.created_at > now() - interval '2 days'
                    AND (lower(ed.storage_path) LIKE '%.pdf' OR ed.mime_type = 'application/pdf')
                    AND ed.scope IS DISTINCT FROM 'appareil'
                    AND ed.document_type <> 'a_classer'
                    AND NOT EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.source_type = 'equipment_document' AND s.source_id = ed.id));
$$);

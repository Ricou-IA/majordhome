-- 20261202_1_rag_portee_appareil_jamais_commune.sql
-- Recette de l'outil Documents, 2026-12-01, R403 (décision d'Eric : « ce client seulement » l'emporte).
--
-- Avant : la NATURE du document décidait seule de sa couche. Une notice déposée pour « Cet appareil (ce client
-- seulement) » — les deux choix par défaut de la fenêtre de dépôt — rangeait son CONTENU en couche commune, donc
-- consultable par toutes les entreprises, alors que l'écran écrivait « Visible seulement sur cet appareil, chez ce
-- client ». Un document propre à un client (courrier, devis, facture en PDF) déposé sans changer le type partait
-- ainsi chez tout le monde.
--
-- Après : un document de portée « appareil » va TOUJOURS au dossier du client, quel que soit son type. La nature ne
-- décide que pour les portées « modèle » et « marque » (type de produit → commune, sinon entreprise).
-- Même règle côté application : coucheDuDocument (src/lib/documents/reglages.js).
--
-- Trois objets suivent la règle : la mise en file, le rattrapage et la commande du cron (qui ne réveille plus
-- l'edge pour un document de dossier sans source : la couche dossier n'est pas traitée).
-- Rien à reprendre dans les données : au 2026-12-01, aucun document d'appareil n'a été déposé à la main (les 1 944
-- lignes d'equipment_documents sont des relevés de portée « modèle »). La garde ci-dessous le vérifie et REFUSE la
-- migration si un document de portée « appareil » est déjà rangé en couche commune : il faudrait d'abord le retirer.
-- Répétition : scripts/migration-rehearsal/assert-rag-portee-appareil.sql (chaîne 20261130_2, _3, 20261201_1, _3).

DO $garde$
DECLARE
  v_n int;
BEGIN
  SELECT count(*) INTO v_n
  FROM majordhome.rag_sources s
  JOIN majordhome.equipment_documents ed ON ed.id = s.source_id
  JOIN majordhome.rag_documents d ON d.id = s.rag_document_id
  WHERE s.source_type = 'equipment_document' AND ed.scope = 'appareil' AND d.couche = 'commune';
  IF v_n > 0 THEN
    RAISE EXCEPTION 'document_appareil_en_couche_commune : % document(s) de portée « appareil » sont déjà en couche commune, à retirer avant', v_n;
  END IF;
END
$garde$;

-- 1. Mise en file d'un document d'appareil.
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

-- 2. Rattrapage : un document de dossier sans client retrouvé ne se met pas en file, quel que soit son type.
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

-- 3. Cron : même commande, même cadence ; un document de portée « appareil » ne réveille plus l'edge.
--    Vérifier : SELECT jobname, schedule FROM cron.job WHERE jobname = 'documents-ingestion';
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
       OR EXISTS (SELECT 1 FROM majordhome.equipment_documents ed
                  WHERE ed.created_at > now() - interval '2 days'
                    AND (lower(ed.storage_path) LIKE '%.pdf' OR ed.mime_type = 'application/pdf')
                    AND ed.scope IS DISTINCT FROM 'appareil'
                    AND NOT EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.source_type = 'equipment_document' AND s.source_id = ed.id));
$$);

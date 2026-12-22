-- 20270102_1_ia_reservee_au_module.sql
-- L'offre de base n'appelle aucun modèle (Eric, 2026-12-22) : le classement et la lecture des documents d'appareil sont
-- réservés aux entreprises dont le module IA (`ia_service`) est ouvert.
--   - module_ia_ouvert(org) : garde commune, booléen JSON strict (même règle que assistant_base_garde) ;
--   - un PDF déposé sans le module naît « autre », avec classement.raison_code = 'module_ferme' ;
--   - rien n'entre dans la file du RAG sans le module (dépôt, changement de type, rattrapage, réveil du cron) ;
--   - à l'ouverture du module, le rattrapage reprend ces documents, à l'entreprise seulement : ils n'ont pas été
--     contrôlés, ils ne rejoignent jamais la bibliothèque commune.
-- Corps relus en PRODUCTION le 2026-12-22 (pg_get_functiondef), pas dans les migrations du dépôt : la mise en file y
-- porte le type « bulletin ». À passer en une transaction. Répétition : assert-ia-reservee-au-module.sql.

CREATE OR REPLACE FUNCTION majordhome.module_ia_ouvert(p_org_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'core', 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM core.organizations o
                 WHERE o.id = p_org_id AND o.settings -> 'modules' -> 'ia_service' = 'true'::jsonb);
$function$;
COMMENT ON FUNCTION majordhome.module_ia_ouvert(uuid) IS 'Module IA (settings.modules.ia_service = true) ouvert pour cette organisation (core). Fermé par défaut. Interne : appelée par des fonctions SECURITY DEFINER.';
REVOKE ALL ON FUNCTION majordhome.module_ia_ouvert(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.module_ia_ouvert(uuid) TO service_role;

CREATE OR REPLACE FUNCTION majordhome.equipment_documents_type_au_depot()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
BEGIN
  -- Dépôt à la main = ni relevé chez le fabricant, ni trouvé sur le web (ceux-là portent `source`).
  IF NEW.source IS NULL AND NEW.equipment_model_id IS NULL THEN
    NEW.document_type := CASE
      WHEN (lower(COALESCE(NEW.storage_path, '')) LIKE '%.pdf' OR NEW.mime_type = 'application/pdf') THEN 'a_classer'
      ELSE 'autre' END;
    NEW.classement := NULL;
    -- Module IA fermé : personne ne lira ce PDF. Il naît « autre », l'administrateur le range à la main, et la marque
    -- dit qu'aucun contrôle des données de client n'a eu lieu (voir rag_enfiler_equipment_document).
    IF NEW.document_type = 'a_classer' AND majordhome.module_ia_ouvert(NEW.org_id) IS NOT TRUE THEN
      NEW.document_type := 'autre';
      NEW.classement := jsonb_build_object('raison_code', 'module_ferme');
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION majordhome.equipment_documents_type_au_depot() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION majordhome.rag_enfiler_equipment_document(p_doc majordhome.equipment_documents, p_priorite integer DEFAULT NULL::integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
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

  -- Module IA fermé : rien n'est lu par un modèle, rien ne rejoint la bibliothèque. Le rattrapage reprend à l'ouverture.
  IF majordhome.module_ia_ouvert(p_doc.org_id) IS NOT TRUE THEN
    RETURN NULL;
  END IF;

  -- « Ce client seulement » l'emporte : la portée « appareil » va au dossier du client, quel que soit le type.
  -- Sinon la nature décide. Même règle que coucheDuDocument (src/lib/documents/reglages.js).
  v_couche := CASE
    WHEN p_doc.scope = 'appareil' THEN 'dossier'
    -- Déposé quand le module était fermé : jamais contrôlé, il reste à l'entreprise même corrigé en « notice ».
    WHEN p_doc.classement ->> 'raison_code' = 'module_ferme' THEN 'entreprise'
    WHEN p_doc.document_type IN ('notice', 'fiche_technique', 'procedure', 'vue_eclatee', 'bulletin') THEN 'commune'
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
                                      WHEN 'procedure' THEN 'Procédure'
                                      WHEN 'bulletin' THEN 'Bulletin' ELSE 'Vue éclatée' END,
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
$function$;
REVOKE ALL ON FUNCTION majordhome.rag_enfiler_equipment_document(majordhome.equipment_documents, integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rag_rattraper_sources(p_limite integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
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
      -- module IA fermé : le document ne se met pas en file, il ne doit pas occuper la limite
      AND majordhome.module_ia_ouvert(d.org_id)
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
$function$;
REVOKE ALL ON FUNCTION public.rag_rattraper_sources(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_rattraper_sources(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.equipment_documents_a_classer(p_limite integer DEFAULT 10)
 RETURNS TABLE(id uuid, org_id uuid, storage_path text, essais integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'majordhome', 'public'
AS $function$
#variable_conflict use_column
BEGIN
  -- Module IA fermé pendant l'attente : le document est rangé « autre » sans être lu.
  UPDATE majordhome.equipment_documents d
  SET document_type = 'autre',
      classement = jsonb_build_object('raison_code', 'module_ferme')
  WHERE d.document_type = 'a_classer'
    AND majordhome.module_ia_ouvert(d.org_id) IS NOT TRUE;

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
$function$;
REVOKE ALL ON FUNCTION public.equipment_documents_a_classer(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.equipment_documents_a_classer(integer) TO service_role;

-- Réveil de l'ingestion : un PDF récent d'une entreprise sans le module ne la réveille plus (sinon, un appel par minute
-- pendant deux jours). cron.schedule remplace la tâche du même nom.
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
                    AND majordhome.module_ia_ouvert(ed.org_id)
                    AND NOT EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.source_type = 'equipment_document' AND s.source_id = ed.id))
       OR majordhome.rag_identification_a_reveiller()
       OR majordhome.rag_enrichissement_a_reveiller();
$$);

NOTIFY pgrst, 'reload schema';

-- 20261201_3 — Outil Documents (RAG), migration C : mesure du stock et passage automatique de l'ingestion.
-- Après 20261201_1 et _2. Le cron est séparé des tables : le harnais de répétition n'a ni pg_cron, ni net, ni vault.
--
-- Mesure du stock (spec § 6) : avant de traiter les documents déjà en base, on compte SANS appel payant les pages à
-- lire par l'image de chacun (edge documents-ingestion, action `mesurer`) ; l'estimation est rangée sur la ligne.
-- Le stock est en priorité 0 : le cron ne le traite pas. Il ne part que sur le oui d'Eric, par une requête versionnée
-- qui relève sa priorité.

ALTER TABLE majordhome.rag_documents ADD COLUMN IF NOT EXISTS qualite_estimee jsonb NULL;
COMMENT ON COLUMN majordhome.rag_documents.qualite_estimee IS 'Estimation sans appel payant : { nb_pages, pages_a_lire, caracteres, cout_lecture_usd, cout_vecteurs_usd } ou { erreur } (edge documents-ingestion, action mesurer).';

-- Documents de la couche commune pas encore mesurés (service_role).
CREATE OR REPLACE FUNCTION public.rag_documents_a_mesurer(p_limite int DEFAULT 5)
RETURNS TABLE (id uuid, empreinte text, source_bucket text, source_path text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
  SELECT d.id, d.empreinte, d.source_bucket, d.source_path
  FROM majordhome.rag_documents d
  WHERE d.couche = 'commune' AND d.qualite_estimee IS NULL AND d.statut IN ('en_attente', 'echec')
  ORDER BY d.created_at
  LIMIT GREATEST(1, LEAST(COALESCE(p_limite, 5), 50));
$$;
REVOKE EXECUTE ON FUNCTION public.rag_documents_a_mesurer(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_documents_a_mesurer(int) TO service_role;

CREATE OR REPLACE FUNCTION public.rag_document_noter_estimation(p_document_id uuid, p_estimation jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
BEGIN
  IF (jsonb_typeof(p_estimation) = 'object') IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  UPDATE majordhome.rag_documents d SET qualite_estimee = p_estimation, updated_at = now() WHERE d.id = p_document_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.rag_document_noter_estimation(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_document_noter_estimation(uuid, jsonb) TO service_role;

-- Estimations des documents communs en attente (une ligne par document, NULL = pas encore mesuré), et état de la file.
CREATE OR REPLACE FUNCTION public.rag_file_etat()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
  SELECT jsonb_build_object(
    'par_statut', (SELECT COALESCE(jsonb_object_agg(x.cle, x.n), '{}'::jsonb)
                   FROM (SELECT d.couche || ':' || d.statut || ':p' || LEAST(d.priorite, 2) AS cle, count(*) AS n
                         FROM majordhome.rag_documents d GROUP BY 1) x),
    'estimations', (SELECT COALESCE(jsonb_agg(d.qualite_estimee), '[]'::jsonb)
                    FROM majordhome.rag_documents d
                    WHERE d.couche = 'commune' AND d.statut IN ('en_attente', 'echec')),
    'cout_reel_usd', (SELECT COALESCE(sum(d.cout_usd), 0) FROM majordhome.rag_documents d),
    'dernier_passage', (SELECT to_jsonb(r) FROM majordhome.rag_ingestion_runs r ORDER BY r.id DESC LIMIT 1));
$$;
REVOKE EXECUTE ON FUNCTION public.rag_file_etat() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_file_etat() TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Écran « Utilisation de l'IA » : le travail de fond payé par la plateforme (aucun utilisateur, aucun crédit) n'y
-- apparaît pas — l'ingestion du stock écrirait sinon des centaines de lignes « 0 crédit » chez l'entreprise qui a
-- apporté les documents. Ces lignes restent au journal (majordhome.ia_usages) pour le suivi des coûts.
-- CREATE OR REPLACE conserve les droits de la vue : aucun GRANT n'est réémis.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.majordhome_ia_usages WITH (security_invoker = true) AS
  SELECT u.id, u.org_id, u.user_id, u.usage, u.statut, u.credits_reserves, u.credits_reels, u.cout_usd, u.fournisseur, u.modele,
         u.jetons, u.duree_ms, u.intervention_id, u.equipment_id, u.equipment_model_id, u.code_erreur, u.created_at, u.regle_at,
         (SELECT p.full_name FROM public.profiles p WHERE p.id = u.user_id) AS user_name
  FROM majordhome.ia_usages u
  WHERE u.user_id IS NOT NULL OR u.credits_reels > 0 OR u.credits_reserves > 0;

-- ---------------------------------------------------------------------------------------------------------------
-- Cron : chaque minute, l'edge documents-ingestion (verify_jwt:false, MDH_CRON_SECRET lu au coffre). La commande
-- n'appelle l'edge QUE s'il y a du travail : un document commun de priorité ≥ 1 à prendre (en attente, en cours à
-- bail expiré, ou en échec de plus de 24 h et de moins de 3 essais), une copie à purger, ou un document d'appareil
-- récent sans ligne de source (déclencheur en échec). Sans travail, aucune requête ne part.
-- timeout_milliseconds 140000 : l'edge ne commence plus d'étape après 90 s et finit celle en cours.
-- Vérifier : SELECT jobname, schedule FROM cron.job WHERE jobname = 'documents-ingestion';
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
       OR EXISTS (SELECT 1 FROM majordhome.equipment_documents ed
                  WHERE ed.created_at > now() - interval '2 days'
                    AND (lower(ed.storage_path) LIKE '%.pdf' OR ed.mime_type = 'application/pdf')
                    AND (ed.document_type IN ('notice', 'fiche_technique', 'procedure', 'vue_eclatee') OR ed.scope <> 'appareil')
                    AND NOT EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.source_type = 'equipment_document' AND s.source_id = ed.id));
$$);

-- 20261222_3_quotes_storage_pdf_courant.sql
-- Depuis 20261216_1 / _2, « Générer PDF » échoue sur tout devis (« new row violates row-level security »).
-- Les règles restrictives du compartiment `quotes` s'écrivaient `NOT (bucket_id = 'quotes' AND dossier[2] IN (…))`.
-- Pour le PDF courant d'un devis (`${org}/${devis}.pdf`) il n'y a pas de second dossier : `dossier[2]` est NULL,
-- la comparaison aussi, `NOT NULL` reste NULL, et une règle qui ne rend pas TRUE refuse. Le dépôt, le
-- remplacement et la suppression du PDF courant étaient donc refusés à tout membre.
-- Correction : le cas interdit est nommé, tout le reste passe (`IS NOT TRUE`). Les dossiers `envois` et
-- `accords` gardent exactement les mêmes interdits ; les autres compartiments ne sont pas concernés.
DROP POLICY IF EXISTS quotes_envois_no_update ON storage.objects;
CREATE POLICY quotes_envois_no_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated, anon
  USING ((bucket_id = 'quotes' AND (storage.foldername(name))[2] IN ('envois', 'accords')) IS NOT TRUE)
  WITH CHECK ((bucket_id = 'quotes' AND (storage.foldername(name))[2] IN ('envois', 'accords')) IS NOT TRUE);
DROP POLICY IF EXISTS quotes_envois_no_delete ON storage.objects;
CREATE POLICY quotes_envois_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated, anon
  USING ((bucket_id = 'quotes' AND (storage.foldername(name))[2] IN ('envois', 'accords')) IS NOT TRUE);
DROP POLICY IF EXISTS quotes_accords_no_insert ON storage.objects;
CREATE POLICY quotes_accords_no_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated, anon
  WITH CHECK ((bucket_id = 'quotes' AND (storage.foldername(name))[2] = 'accords') IS NOT TRUE);

-- Contrôle : chaque règle posée est évaluée telle qu'elle est en base, sur les chemins réels du compartiment.
-- Un verdict inattendu (NULL compris) annule la migration.
DO $$
DECLARE
  c record;
  v_expr text;
  v_res boolean;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      -- règle, compartiment, chemin, verdict attendu
      ('quotes_envois_no_update',  'quotes', 'org/devis.pdf',                 true),
      ('quotes_envois_no_update',  'quotes', 'org/envois/devis/envoi.pdf',    false),
      ('quotes_envois_no_update',  'quotes', 'org/accords/devis/envoi-v1.pdf', false),
      ('quotes_envois_no_update',  'autre',  'org/envois/x.pdf',              true),
      ('quotes_envois_no_update',  'autre',  'fichier.pdf',                   true),
      ('quotes_envois_no_delete',  'quotes', 'org/devis.pdf',                 true),
      ('quotes_envois_no_delete',  'quotes', 'org/envois/devis/envoi.pdf',    false),
      ('quotes_envois_no_delete',  'quotes', 'org/accords/devis/envoi-v1.pdf', false),
      ('quotes_envois_no_delete',  'autre',  'fichier.pdf',                   true),
      ('quotes_accords_no_insert', 'quotes', 'org/devis.pdf',                 true),
      ('quotes_accords_no_insert', 'quotes', 'org/envois/devis/envoi.pdf',    true),
      ('quotes_accords_no_insert', 'quotes', 'org/accords/devis/envoi-v1.pdf', false),
      ('quotes_accords_no_insert', 'autre',  'fichier.pdf',                   true)
    ) AS t(regle, compartiment, chemin, attendu)
  LOOP
    FOR v_expr IN
      SELECT e FROM pg_policies p, LATERAL (VALUES (p.qual), (p.with_check)) AS x(e)
       WHERE p.schemaname = 'storage' AND p.tablename = 'objects' AND p.policyname = c.regle
         AND p.permissive = 'RESTRICTIVE' AND e IS NOT NULL
    LOOP
      EXECUTE format('SELECT %s FROM (SELECT $1::text AS bucket_id, $2::text AS name) o', v_expr)
        INTO v_res USING c.compartiment, c.chemin;
      IF v_res IS DISTINCT FROM c.attendu THEN
        RAISE EXCEPTION '% sur %/% : % au lieu de %', c.regle, c.compartiment, c.chemin, coalesce(v_res::text, 'NULL'), c.attendu;
      END IF;
    END LOOP;
    IF NOT FOUND THEN RAISE EXCEPTION 'règle restrictive % absente', c.regle; END IF;
  END LOOP;
END $$;

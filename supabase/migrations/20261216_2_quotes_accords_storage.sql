-- 20261216_2_quotes_accords_storage.sql
-- Le devis signé (PDF envoyé + page d'accord, dossier `${org}/accords/${devis}/…` du compartiment `quotes`)
-- est fabriqué par l'edge `devis-accord` (service_role) et fait preuve comme le PDF de l'envoi :
-- depuis l'application il ne se dépose, ne se remplace ni ne se supprime. Le dossier `envois` garde
-- son dépôt par un membre (chemin neuf à chaque envoi). Règles RESTRICTIVES : rien ne change pour les
-- autres objets du compartiment ; la lecture reste celle des membres de l'organisation.
DROP POLICY IF EXISTS quotes_envois_no_update ON storage.objects;
CREATE POLICY quotes_envois_no_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated, anon
  USING (NOT (bucket_id = 'quotes' AND (storage.foldername(name))[2] IN ('envois', 'accords')))
  WITH CHECK (NOT (bucket_id = 'quotes' AND (storage.foldername(name))[2] IN ('envois', 'accords')));
DROP POLICY IF EXISTS quotes_envois_no_delete ON storage.objects;
CREATE POLICY quotes_envois_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated, anon
  USING (NOT (bucket_id = 'quotes' AND (storage.foldername(name))[2] IN ('envois', 'accords')));
DROP POLICY IF EXISTS quotes_accords_no_insert ON storage.objects;
CREATE POLICY quotes_accords_no_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated, anon
  WITH CHECK (NOT (bucket_id = 'quotes' AND (storage.foldername(name))[2] = 'accords'));

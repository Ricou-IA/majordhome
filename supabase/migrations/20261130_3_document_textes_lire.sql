-- 20261130_3_document_textes_lire.sql — lecture du texte vérifié des documents par l'edge ia-notice (service_role seul).
-- Spec : docs/superpowers/specs/2026-11-28-socle-ia-notice-sav-design.md § 6.2. Complète 20261130_2 (à appliquer après).
-- Le schéma majordhome n'est pas exposé par PostgREST et majordhome.document_textes n'a pas de vue publique : l'edge lit
-- par cette fonction, SANS poser de bail (document_texte_prendre, lui, prend la préparation).
-- Rend, pour chaque empreinte demandée, la ligne commune et la ligne propre à p_org_id ; jamais celle d'une autre org.
-- Répétée sur scripts/migration-rehearsal/ (assert-document-textes-lire.sql).

CREATE OR REPLACE FUNCTION public.document_textes_lire(p_empreintes text[], p_org_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
BEGIN
  IF (p_org_id IS NOT NULL AND p_empreintes IS NOT NULL AND cardinality(p_empreintes) <= 200) IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'id', t.id, 'empreinte', t.empreinte, 'portee', t.portee, 'statut', t.statut, 'methode', t.methode,
             'nb_pages', t.nb_pages, 'pages', t.pages, 'qualite', t.qualite, 'erreur', t.erreur, 'termine_at', t.termine_at)
           ORDER BY t.empreinte, t.portee)
    FROM majordhome.document_textes t
    WHERE t.empreinte = ANY (p_empreintes)
      AND ((t.portee = 'commun' AND t.org_id IS NULL) OR (t.portee = 'organisation' AND t.org_id = p_org_id))
  ), '[]'::jsonb);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.document_textes_lire(text[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.document_textes_lire(text[], uuid) TO service_role;

-- 20261130_5 — Rendre le bail d'une préparation de document à la fin d'un lot (recette R301, 2026-11-29).
--
-- `document_texte_avancer` en `en_cours` prolonge le bail de 3 minutes : c'est voulu avant l'appel au modèle (le bail
-- couvre l'appel), pas à la fin d'un lot. Jusqu'ici l'appel suivant de la même fenêtre recevait `occupe` et attendait
-- l'expiration du bail : 3 minutes par lot, et la fenêtre abandonnait au bout de 40 appels (notice Lodi 10 : 2 lots sur
-- 3). L'edge `ia-notice` appelle désormais `document_texte_liberer` après avoir écrit un lot qui laisse des pages à lire.
--
-- Réservé au porteur du jeton (même contrôle que `document_texte_avancer`) ; un texte qui n'est plus `en_cours`, un
-- autre jeton ou un bail déjà expiré : rien n'est fait, la fonction rend faux (jamais d'erreur : l'appelant a déjà écrit
-- son lot, il ne doit pas échouer pour ça). service_role seul.

CREATE OR REPLACE FUNCTION public.document_texte_liberer(p_id uuid, p_jeton uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_n int;
BEGIN
  IF p_id IS NULL OR p_jeton IS NULL THEN
    RETURN false;
  END IF;
  UPDATE majordhome.document_textes t
  SET bail_jusqu_a = NULL, bail_jeton = NULL
  WHERE t.id = p_id
    AND t.statut = 'en_cours'
    AND t.bail_jeton = p_jeton
    AND t.bail_jusqu_a > now();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n = 1;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.document_texte_liberer(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.document_texte_liberer(uuid, uuid) TO service_role;

COMMENT ON FUNCTION public.document_texte_liberer(uuid, uuid) IS
  'Rend le bail d''une préparation de document (porteur du jeton, texte en_cours, bail non expiré) : appelée par ia-notice à la fin d''un lot. Rend vrai si le bail a été rendu. service_role seul.';

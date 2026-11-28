-- 20261130_3_document_textes_lire.sql — lecture du texte vérifié des documents par l'edge ia-notice (service_role seul).
-- Ajoute aussi public.ia_solde (seule définition du solde de crédits) et la fait lire par ia_credit_reserver.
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

-- ---------------------------------------------------------------------------------------------------------------
-- Solde de crédits : UNE définition, lue par ia_credit_reserver (sous son verrou) et par l'edge ia-notice (affichage).
-- solde = dotation − Σ crédits réels des lignes réglées du mois (heure de Paris) − Σ crédits des réservations de moins
-- de 15 minutes. Peut être négatif (réglé au-delà d'une dotation abaissée) : l'appelant borne l'affichage à 0.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ia_solde(p_org_id uuid, p_dotation int)
RETURNS int
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_debut_mois timestamptz := date_trunc('month', now() AT TIME ZONE 'Europe/Paris') AT TIME ZONE 'Europe/Paris';
  v_reels bigint;
  v_reserves bigint;
BEGIN
  IF (p_org_id IS NOT NULL AND p_dotation >= 0) IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(SUM(u.credits_reels) FILTER (WHERE u.statut = 'reglee' AND COALESCE(u.regle_at, u.created_at) >= v_debut_mois), 0),
         COALESCE(SUM(u.credits_reserves) FILTER (WHERE u.statut = 'reservee' AND u.created_at > now() - interval '15 minutes'), 0)
    INTO v_reels, v_reserves
  FROM majordhome.ia_usages u
  WHERE u.org_id = p_org_id;
  RETURN (p_dotation - v_reels - v_reserves)::int;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.ia_solde(uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ia_solde(uuid, int) TO service_role;

-- Réserver des crédits : même logique que 20261130_2 (gardes, verrou par organisation, refus sans erreur), le solde est
-- désormais lu par ia_solde, sous le même verrou.
CREATE OR REPLACE FUNCTION public.ia_credit_reserver(
  p_org_id uuid,
  p_user_id uuid,
  p_usage text,
  p_credits_max int,
  p_dotation int,
  p_objet jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_usage text := btrim(p_usage);
  v_objet jsonb := COALESCE(p_objet, '{}'::jsonb);
  v_ref jsonb;
  v_solde bigint;
  v_id uuid;
BEGIN
  IF (p_org_id IS NOT NULL AND p_credits_max > 0 AND p_dotation >= 0
      AND char_length(v_usage) BETWEEN 1 AND 100 AND jsonb_typeof(v_objet) = 'object') IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  IF (EXISTS (SELECT 1 FROM core.organizations o WHERE o.id = p_org_id)) IS NOT TRUE THEN
    RAISE EXCEPTION 'organisation_introuvable' USING ERRCODE = 'P0002';
  END IF;
  IF p_user_id IS NOT NULL AND (EXISTS (SELECT 1 FROM core.organization_members om
        WHERE om.org_id = p_org_id AND om.user_id = p_user_id AND om.status = 'active')) IS NOT TRUE THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  v_ref := majordhome.ia_objet_verifier(p_org_id, v_objet);

  PERFORM pg_advisory_xact_lock(hashtext('ia:' || p_org_id::text));

  v_solde := public.ia_solde(p_org_id, p_dotation);
  IF (v_solde >= p_credits_max) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'credits_epuises', 'solde', GREATEST(v_solde, 0));
  END IF;

  INSERT INTO majordhome.ia_usages (org_id, user_id, usage, statut, credits_reserves, intervention_id, equipment_id, equipment_model_id)
  VALUES (p_org_id, p_user_id, v_usage, 'reservee', p_credits_max,
          (v_ref->>'intervention_id')::uuid, (v_ref->>'equipment_id')::uuid, (v_ref->>'equipment_model_id')::uuid)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'solde', v_solde - p_credits_max);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.ia_credit_reserver(uuid, uuid, text, int, int, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ia_credit_reserver(uuid, uuid, text, int, int, jsonb) TO service_role;

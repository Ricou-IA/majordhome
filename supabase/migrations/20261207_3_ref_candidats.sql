-- 20261207_3_ref_candidats.sql
-- Étiquetage des documents (tranche 1, tâche 5) : ce dont la passe « identifier » de l'edge documents-ingestion a
-- besoin et qu'elle ne peut pas lire elle-même (le schéma majordhome n'est pas exposé par PostgREST).
--   • public.ref_candidats(p_marque) : alias de recherche et candidats montrés au modèle pour une marque — ses modèles
--     et familles, TOUTES les électroniques et tous les composants, et les marques ; sans marque reconnue (NULL,
--     inconnue, ou ambiguë) : marques, électroniques et composants seulement, jamais un modèle.
--   • public.rag_identification_rendre(p_document_id, p_jeton) : rend l'essai d'un document pris mais non lu (aucune
--     organisation de journal) ; le bail court jusqu'à son terme, le document n'est donc pas repris dans le même
--     passage et ne finit jamais en échec pour cette raison.
-- Spec : docs/superpowers/specs/2026-12-05-etiquetage-documents-reference-commune-design.md § 5.4.
--
-- RETOUR ARRIÈRE :
--   DROP FUNCTION IF EXISTS public.rag_identification_rendre(uuid, uuid);
--   DROP FUNCTION IF EXISTS public.ref_candidats(text);
--
-- Appliquée sur le oui d'Eric, après 20261207_1 et 20261207_2 (harnais assert-ref-candidats.sql).

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Candidats d'une marque
-- ---------------------------------------------------------------------------------------------------------------
-- Rend { marque, alias: [{ nature, cible, texte_cle }], candidats: [{ nature, cle, libelle, est_famille, alias: [texte] }],
--        tronque }. `marque` = clé de la marque reconnue (NULL sinon). Une famille est un candidat de nature « modele »
-- (la table d'alias n'a pas de nature famille) avec `est_famille` vrai : c'est à l'appelant de l'écrire « famille ».
-- La marque est reconnue par sa clé, son libellé ou un alias de marque, comparés par ref_cle_nom ; deux marques
-- possibles = aucune (jamais un choix entre deux). Chaque liste est bornée à 2 000 éléments, modèles d'abord ;
-- `tronque` le dit.
CREATE OR REPLACE FUNCTION public.ref_candidats(p_marque text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_texte text := btrim(COALESCE(p_marque, ''));
  v_cle text := majordhome.ref_cle_nom(p_marque);
  v_marques text[];
  v_marque text;
  v_borne constant int := 2000;
  v_candidats jsonb;
  v_alias jsonb;
  v_n_candidats int;
  v_n_alias int;
BEGIN
  IF v_cle <> '' THEN
    SELECT array_agg(DISTINCT m.cle) INTO v_marques
    FROM majordhome.ref_marques m
    WHERE m.cle = v_texte
       OR m.cle = replace(v_cle, ' ', '_')
       OR majordhome.ref_cle_nom(m.libelle) = v_cle
       OR EXISTS (SELECT 1 FROM majordhome.ref_alias a
                  WHERE a.nature = 'marque' AND a.cible = m.cle AND a.texte_cle = v_cle);
    IF COALESCE(array_length(v_marques, 1), 0) = 1 THEN
      v_marque := v_marques[1];
    END IF;
  END IF;

  WITH c AS (
    SELECT 1 AS rang, 'modele'::text AS nature, mo.cle, mo.libelle, mo.est_famille
    FROM majordhome.ref_modeles mo
    WHERE v_marque IS NOT NULL AND mo.marque = v_marque
    UNION ALL
    SELECT 2, 'marque', m.cle, m.libelle, false FROM majordhome.ref_marques m
    UNION ALL
    SELECT 3, 'electronique', e.cle, e.libelle, false FROM majordhome.ref_electroniques e
    UNION ALL
    SELECT 4, 'composant', co.cle, co.libelle, false FROM majordhome.ref_composants co
  ), garde AS (
    SELECT c.*, row_number() OVER (ORDER BY c.rang, c.cle) AS n, count(*) OVER () AS total FROM c
  ), retenus AS (
    SELECT * FROM garde WHERE n <= v_borne
  ), les_alias AS (
    SELECT r.rang, a.nature, a.cible, a.texte, a.texte_cle
    FROM retenus r
    JOIN majordhome.ref_alias a ON a.nature = r.nature AND a.cible = r.cle
  ), alias_garde AS (
    SELECT al.*, row_number() OVER (ORDER BY al.rang, al.cible, al.texte_cle) AS n, count(*) OVER () AS total FROM les_alias al
  )
  SELECT
    COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'nature', r.nature, 'cle', r.cle, 'libelle', r.libelle, 'est_famille', r.est_famille,
                'alias', COALESCE((SELECT jsonb_agg(a.texte ORDER BY a.texte_cle) FROM les_alias a WHERE a.nature = r.nature AND a.cible = r.cle), '[]'::jsonb))
              ORDER BY r.n) FROM retenus r), '[]'::jsonb),
    COALESCE((SELECT jsonb_agg(jsonb_build_object('nature', ag.nature, 'cible', ag.cible, 'texte_cle', ag.texte_cle) ORDER BY ag.n)
              FROM alias_garde ag WHERE ag.n <= v_borne), '[]'::jsonb),
    COALESCE((SELECT max(total) FROM garde), 0),
    COALESCE((SELECT max(total) FROM alias_garde), 0)
  INTO v_candidats, v_alias, v_n_candidats, v_n_alias;

  RETURN jsonb_build_object('marque', v_marque, 'alias', v_alias, 'candidats', v_candidats,
                            'tronque', (v_n_candidats > v_borne OR v_n_alias > v_borne));
END;
$$;
COMMENT ON FUNCTION public.ref_candidats(text) IS 'Étiquetage : alias et candidats de la référence commune pour une marque (ses modèles et familles, toutes les électroniques, tous les composants, les marques) ; sans marque reconnue, pas de modèle. Bornée à 2 000 éléments par liste (tronque). Lue par l''edge documents-ingestion. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.ref_candidats(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ref_candidats(text) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Rendre l'essai d'un document pris mais non lu (porteur du jeton, bail non expiré)
-- ---------------------------------------------------------------------------------------------------------------
-- rag_identification_prendre compte un essai à chaque prise et met en échec un document au 3ᵉ bail expiré. Un document
-- que l'edge ne peut pas lire faute d'organisation de journal n'est pas en panne : son essai est rendu, son bail
-- gardé (pas de reprise dans le même passage). Rend vrai si l'essai a été rendu.
CREATE OR REPLACE FUNCTION public.rag_identification_rendre(p_document_id uuid, p_jeton uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_n int;
BEGIN
  UPDATE majordhome.rag_documents d
  SET identification_essais = GREATEST(d.identification_essais - 1, 0), updated_at = now()
  WHERE d.id = p_document_id
    AND d.identification = 'en_cours'
    AND p_jeton IS NOT NULL AND d.identification_jeton = p_jeton
    AND d.identification_bail > now();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n = 1;
END;
$$;
COMMENT ON FUNCTION public.rag_identification_rendre(uuid, uuid) IS 'Étiquetage : rend l''essai d''un document pris sous bail et non lu (aucune organisation de journal) ; le bail court jusqu''à son terme. service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_identification_rendre(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_identification_rendre(uuid, uuid) TO service_role;

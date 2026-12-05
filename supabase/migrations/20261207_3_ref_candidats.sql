-- 20261207_3_ref_candidats.sql
-- Étiquetage des documents (tranche 1, tâche 5) : ce dont la passe « identifier » de l'edge documents-ingestion a
-- besoin et qu'elle ne peut pas lire elle-même (le schéma majordhome n'est pas exposé par PostgREST).
--   • public.ref_candidats(p_marque) : alias de recherche et candidats montrés au modèle pour une marque — ses modèles
--     et familles, TOUTES les électroniques et tous les composants, et les marques ; sans marque reconnue (NULL,
--     inconnue, ou ambiguë) : marques, électroniques et composants seulement, jamais un modèle.
--   • public.rag_identification_rendre(p_document_id, p_jeton) : rend l'essai d'un document pris mais non lu (aucune
--     organisation de journal) ; le bail court jusqu'à son terme, le document n'est donc pas repris dans le même
--     passage et ne finit jamais en échec pour cette raison.
--   • majordhome.rag_identification_prenable(d) : seule définition de « document identifiable » (couche commune, à
--     faire ou bail expiré, référence commune NON VIDE, texte commun prêt), lue par rag_identification_prendre
--     (recréée) ET par le cron : sans référence, rien n'est pris (chaque document serait « identifié » sans cible, avec
--     des propositions et un type lus sans référence, et il faudrait tout relancer).
--   • majordhome.rag_identification_a_reveiller() : le cron réveille l'edge quand un document est identifiable.
--   • Cron documents-ingestion : commande de 20261203_2 reprise À L'IDENTIQUE, plus `OR rag_identification_a_reveiller()`.
-- Spec : docs/superpowers/specs/2026-12-05-etiquetage-documents-reference-commune-design.md § 5.4.
--
-- RETOUR ARRIÈRE :
--   D'abord remettre ce que cette migration RECRÉE, en rejouant leur définition précédente telle quelle :
--     • tâche cron « documents-ingestion »      → § 7 de 20261203_2_documents_classement.sql (unschedule puis schedule) ;
--     • public.rag_identification_prendre(int)  → § 8.1 de 20261207_2_rag_identification.sql (critère sans la garde
--       « référence non vide »).
--   Ces deux-là ne citent plus les fonctions ci-dessous ; on peut alors :
--   DROP FUNCTION IF EXISTS majordhome.rag_identification_a_reveiller();
--   DROP FUNCTION IF EXISTS majordhome.rag_identification_prenable(majordhome.rag_documents);
--   DROP FUNCTION IF EXISTS majordhome.rag_identification_texte_pret(text);
--   DROP FUNCTION IF EXISTS majordhome.rag_identification_etat_prenable(majordhome.rag_documents);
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

-- ---------------------------------------------------------------------------------------------------------------
-- 3. « Document identifiable » : une seule définition (prise ET réveil du cron)
-- ---------------------------------------------------------------------------------------------------------------
-- Trois fonctions SQL, sans SET ni SECURITY DEFINER, noms qualifiés :
--   • rag_identification_etat_prenable(d) : couche commune, à faire ou bail expiré. Aucune sous-requête : PostgreSQL
--     l'INCORPORE dans la requête appelante (inline_function), ses conditions deviennent celles de la requête et
--     l'index partiel rag_documents_identification_idx resserre les lignes lues.
--   • rag_identification_texte_pret(empreinte) : référence commune non vide ET texte commun prêt. Ses sous-requêtes
--     (EXISTS) empêchent l'incorporation : elle est appelée ligne à ligne, mais seulement sur les lignes que l'index a
--     déjà retenues.
--   • rag_identification_prenable(d) = les deux. Sans sous-requête elle-même : incorporée, elle laisse la première
--     incorporée à son tour et la seconde en filtre. Vérifié par EXPLAIN sur le harnais (assert-ref-candidats.sql § 7).
-- L'incorporation exige le droit EXECUTE de l'appelant : la prise (SECURITY DEFINER) et le cron tournent en propriétaire.
CREATE OR REPLACE FUNCTION majordhome.rag_identification_etat_prenable(d majordhome.rag_documents)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT d.couche = 'commune'
     AND (d.identification = 'a_faire'
          OR (d.identification = 'en_cours' AND COALESCE(d.identification_bail, '-infinity'::timestamptz) <= now()));
$$;
COMMENT ON FUNCTION majordhome.rag_identification_etat_prenable(majordhome.rag_documents) IS 'Étiquetage : état d''un document identifiable (couche commune, à faire ou bail expiré). Sans sous-requête : incorporée par le planificateur, l''index partiel rag_documents_identification_idx reste utilisable. Partie de rag_identification_prenable.';
REVOKE EXECUTE ON FUNCTION majordhome.rag_identification_etat_prenable(majordhome.rag_documents) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.rag_identification_etat_prenable(majordhome.rag_documents) TO service_role;

CREATE OR REPLACE FUNCTION majordhome.rag_identification_texte_pret(p_empreinte text)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (SELECT 1 FROM majordhome.ref_marques)
     AND EXISTS (SELECT 1 FROM majordhome.document_textes t
                 WHERE t.empreinte = p_empreinte AND t.portee = 'commun' AND t.org_id IS NULL AND t.statut = 'pret');
$$;
COMMENT ON FUNCTION majordhome.rag_identification_texte_pret(text) IS 'Étiquetage : la référence commune n''est pas vide et le texte commun du document est prêt. Partie de rag_identification_prenable.';
REVOKE EXECUTE ON FUNCTION majordhome.rag_identification_texte_pret(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.rag_identification_texte_pret(text) TO service_role;

CREATE OR REPLACE FUNCTION majordhome.rag_identification_prenable(d majordhome.rag_documents)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT majordhome.rag_identification_etat_prenable(d) AND majordhome.rag_identification_texte_pret(d.empreinte);
$$;
COMMENT ON FUNCTION majordhome.rag_identification_prenable(majordhome.rag_documents) IS 'Étiquetage : le document est-il identifiable (couche commune, à faire ou bail expiré, référence commune non vide, texte commun prêt) ? Seule définition, lue par rag_identification_prendre et rag_identification_a_reveiller.';
REVOKE EXECUTE ON FUNCTION majordhome.rag_identification_prenable(majordhome.rag_documents) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.rag_identification_prenable(majordhome.rag_documents) TO service_role;

CREATE OR REPLACE FUNCTION majordhome.rag_identification_a_reveiller()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE majordhome.rag_identification_prenable(d));
$$;
COMMENT ON FUNCTION majordhome.rag_identification_a_reveiller() IS 'Étiquetage : vrai quand un document est identifiable (rag_identification_prenable : référence commune non vide comprise). Lue par la commande du cron documents-ingestion.';
REVOKE EXECUTE ON FUNCTION majordhome.rag_identification_a_reveiller() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.rag_identification_a_reveiller() TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. rag_identification_prendre : corps de 20261207_2 repris, seul le critère « identifiable » passe par la fonction
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rag_identification_prendre(p_limite int DEFAULT 5)
RETURNS TABLE (id uuid, empreinte text, couche text, apporte_par_org uuid, titre text, document_type text, marque text,
               indice jsonb, origine text, jeton uuid, rattachements jsonb)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
BEGIN
  UPDATE majordhome.rag_documents d
  SET identification = 'echec', identification_jeton = NULL, identification_bail = NULL, updated_at = now()
  WHERE d.couche = 'commune' AND d.identification = 'en_cours'
    AND COALESCE(d.identification_bail, '-infinity'::timestamptz) <= now() AND d.identification_essais >= 3;

  RETURN QUERY
  WITH choisis AS (
    SELECT d.id
    FROM majordhome.rag_documents d
    WHERE majordhome.rag_identification_prenable(d)
    ORDER BY d.priorite DESC, d.created_at
    LIMIT GREATEST(1, LEAST(COALESCE(p_limite, 5), 20))
    FOR UPDATE SKIP LOCKED
  ), pris AS (
    UPDATE majordhome.rag_documents d
    SET identification = 'en_cours',
        identification_jeton = gen_random_uuid(),
        identification_bail = now() + interval '3 minutes',
        identification_essais = d.identification_essais + 1,
        updated_at = now()
    FROM choisis c
    WHERE d.id = c.id
    RETURNING d.*
  )
  SELECT p.id, p.empreinte, p.couche, p.apporte_par_org, p.titre, p.document_type, p.marque, p.indice, p.origine,
         p.identification_jeton,
         COALESCE((SELECT jsonb_agg(DISTINCT em.ref_modele ORDER BY em.ref_modele)
                   FROM majordhome.rag_sources s
                   JOIN majordhome.equipment_documents ed ON ed.id = s.source_id
                   JOIN majordhome.equipment_models em ON em.id = ed.equipment_model_id
                   WHERE s.rag_document_id = p.id AND s.source_type = 'equipment_document' AND em.ref_modele IS NOT NULL),
                  '[]'::jsonb)
  FROM pris p;
END;
$$;
COMMENT ON FUNCTION public.rag_identification_prendre(int) IS 'Étiquetage : prend des documents communs identifiables (rag_identification_prenable), bail de 3 min et jeton ; échec au 3ᵉ essai sans issue. Rend aussi les modèles de la référence rattachés par les sources (sans organisation). service_role seul.';
REVOKE EXECUTE ON FUNCTION public.rag_identification_prendre(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_identification_prendre(int) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Cron : commande de 20261203_2 § 7 reprise à l'identique, plus le réveil pour l'identification
--    Vérifier : SELECT jobname, schedule, command FROM cron.job WHERE jobname = 'documents-ingestion';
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
                    AND NOT EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.source_type = 'equipment_document' AND s.source_id = ed.id))
       OR majordhome.rag_identification_a_reveiller();
$$);

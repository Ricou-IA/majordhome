-- 20261209_1_recherche_par_cibles.sql
-- Étiquetage des documents, tranche 2, tâche 1 : les documents communs d'un appareil se trouvent par leurs cibles.
-- Un appareil (fiche modèle de l'organisation, ou appareil d'un client de l'organisation) est résolu vers la référence
-- commune ; on en déduit l'ensemble de ses cibles (modèle, famille, variantes, marque, cartes, composants), puis les
-- documents de la couche commune dont le niveau le plus précis porté répond à cet ensemble.
--   • majordhome.serie_numerique(text)                      : numéro de série lisible → nombre, sinon NULL ;
--   • majordhome.ref_modele_de_texte(text, text)            : marque + modèle saisis en texte → clé de la référence ;
--   • majordhome.rag_cibles_appareil(text, bigint)          : cibles d'une référence, filtrées par la série ;
--   • majordhome.rag_documents_par_cibles(uuid, uuid, uuid, text[]) : documents communs qui répondent (interne,
--     lu par rag_rechercher dans 20261209_2) ;
--   • public.rag_cibles_question(uuid, uuid, uuid)          : état des appareils pour la question (authenticated).
-- Spec : docs/superpowers/specs/2026-12-05-etiquetage-documents-reference-commune-design.md § 5.5, § 7 (tranche 2).
-- Plan : docs/superpowers/plans/2026-12-05-etiquetage-documents-tranche-2-recherche-par-cibles.md (tâche 1).
--
-- Règles :
--   • Le pont appareil → référence se lit sur la fiche modèle (equipment_models.ref_modele), sinon sur le texte de
--     l'appareil (equipments.brand + model) par les alias de la référence, AU MOMENT DE LA LECTURE, sans rien stocker.
--     Une résolution ambiguë (deux cibles) ne rattache rien.
--   • Le plus précis l'emporte : un document qui porte un modèle ou une famille ne répond que par eux ; sinon par une
--     carte ou un composant ; sinon par sa marque. Une notice d'un autre modèle qui partage une carte ne répond donc
--     pas, et un document de marque seule ne répond que s'il n'a rien de plus précis.
--   • Une plage de série (lien modèle ↔ carte, ou cible d'un document) n'écarte que si la série de l'appareil est
--     connue et hors de la plage. Série inconnue ou illisible : toutes les cartes possibles.
--   • Seule la couche commune porte des cibles ; toute lecture d'appareil ou de client est bornée à p_org_id.
--   • Une cible rejetée ne compte jamais, même demandée.
-- Répétition : scripts/migration-rehearsal/assert-recherche-par-cibles.sql (chaîne dans son en-tête) ; essai annulé en
-- production : scripts/documents/essai-20261209-cibles.sql.
--
-- RETOUR ARRIÈRE (après celui de 20261209_2, qui cite rag_documents_par_cibles) :
--   DROP FUNCTION IF EXISTS public.rag_cibles_question(uuid, uuid, uuid);
--   DROP FUNCTION IF EXISTS majordhome.rag_documents_par_cibles(uuid, uuid, uuid, text[]);
--   DROP FUNCTION IF EXISTS majordhome.rag_cibles_appareil(text, bigint);
--   DROP FUNCTION IF EXISTS majordhome.ref_modele_de_texte(text, text);
--   DROP FUNCTION IF EXISTS majordhome.serie_numerique(text);
--
-- Appliquée sur le oui d'Eric, après 20261207_1 à _3, et après essai annulé.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Numéro de série lisible
-- ---------------------------------------------------------------------------------------------------------------
-- Espaces, points et tirets retirés ; ce qui reste doit être : lettres facultatives, 1 à 18 chiffres, lettres
-- facultatives (« SN 3 917.474 » → 3917474). Sinon NULL (« N° 12/45 », vide, chiffres coupés par des lettres).
CREATE OR REPLACE FUNCTION majordhome.serie_numerique(p_texte text)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT CASE WHEN s.v ~ '^[A-Za-z]*[0-9]{1,18}[A-Za-z]*$'
              THEN regexp_replace(s.v, '[^0-9]', '', 'g')::bigint END
  FROM (SELECT regexp_replace(COALESCE(p_texte, ''), '[[:space:].-]', '', 'g') AS v) s;
$$;
COMMENT ON FUNCTION majordhome.serie_numerique(text) IS 'Étiquetage : numéro de série d''un appareil en nombre (espaces, points, tirets retirés ; lettres facultatives autour de 1 à 18 chiffres), NULL s''il est illisible. Seule définition, comparée aux plages de série de la référence et des cibles.';
REVOKE EXECUTE ON FUNCTION majordhome.serie_numerique(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.serie_numerique(text) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Appareil saisi en texte → référence
-- ---------------------------------------------------------------------------------------------------------------
-- Marque : la seule ref_marques dont la clé vaut la clé de nom (espaces → _), ou cible d'un alias de marque de même
-- clé de nom ; deux marques possibles = aucune. Modèle : union des cibles d'alias de nature modèle (la table d'alias
-- n'a pas de nature famille : une famille s'y cherche en « modele » ; « famille » est admise pour le jour où elle
-- existerait) de même clé de nom et de cette marque, et des modèles de cette marque dont le libellé a la même clé de
-- nom. Rend la cible si l'union en compte exactement une, sinon NULL. Texte vide = NULL.
CREATE OR REPLACE FUNCTION majordhome.ref_modele_de_texte(p_marque text, p_modele text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = majordhome, public
AS $$
  WITH cles AS (
    SELECT majordhome.ref_cle_nom(p_marque) AS marque, majordhome.ref_cle_nom(p_modele) AS modele
  ), marques AS (
    SELECT m.cle FROM majordhome.ref_marques m, cles
    WHERE cles.marque <> '' AND m.cle = replace(cles.marque, ' ', '_')
    UNION
    SELECT a.cible FROM majordhome.ref_alias a, cles
    WHERE cles.marque <> '' AND a.nature = 'marque' AND a.texte_cle = cles.marque
  ), marque AS (
    SELECT CASE WHEN count(*) = 1 THEN min(cle) END AS cle FROM marques
  ), candidats AS (
    SELECT a.cible FROM majordhome.ref_alias a
    JOIN majordhome.ref_modeles mo ON mo.cle = a.cible
    JOIN marque ON mo.marque = marque.cle
    CROSS JOIN cles
    WHERE cles.modele <> '' AND a.nature IN ('modele', 'famille') AND a.texte_cle = cles.modele
    UNION
    SELECT mo.cle FROM majordhome.ref_modeles mo
    JOIN marque ON mo.marque = marque.cle
    CROSS JOIN cles
    WHERE cles.modele <> '' AND majordhome.ref_cle_nom(mo.libelle) = cles.modele
  )
  SELECT CASE WHEN count(*) = 1 THEN min(cible) END FROM candidats;
$$;
COMMENT ON FUNCTION majordhome.ref_modele_de_texte(text, text) IS 'Étiquetage : clé de la référence commune d''un appareil saisi en texte (marque + modèle), par la clé de la marque ou ses alias, puis les alias et libellés de ses modèles et familles. NULL si rien ou plus d''une cible. Ne stocke rien.';
REVOKE EXECUTE ON FUNCTION majordhome.ref_modele_de_texte(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.ref_modele_de_texte(text, text) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Cibles d'une référence
-- ---------------------------------------------------------------------------------------------------------------
-- La référence elle-même (modele ou famille), sa famille si c'est un modèle, ses modèles si c'est une famille, sa
-- marque, et les cartes et composants liés à ces modèles (référence, famille, variantes). Un lien à plage de série
-- n'est écarté que si p_serie est connu et hors de la plage. Référence inconnue ou NULL : rien.
CREATE OR REPLACE FUNCTION majordhome.rag_cibles_appareil(p_ref text, p_serie bigint)
RETURNS TABLE (nature text, cible text)
LANGUAGE sql
STABLE
SET search_path = majordhome, public
AS $$
  WITH r AS (
    SELECT mo.cle, mo.marque, mo.famille, mo.est_famille FROM majordhome.ref_modeles mo WHERE mo.cle = p_ref
  ), modeles AS (
    SELECT r.cle, r.est_famille FROM r
    UNION
    SELECT f.cle, f.est_famille FROM r JOIN majordhome.ref_modeles f ON f.cle = r.famille WHERE r.est_famille IS FALSE
    UNION
    SELECT v.cle, v.est_famille FROM r JOIN majordhome.ref_modeles v ON v.famille = r.cle WHERE r.est_famille IS TRUE
  )
  SELECT CASE WHEN m.est_famille THEN 'famille' ELSE 'modele' END, m.cle FROM modeles m
  UNION
  SELECT 'marque', r.marque FROM r
  UNION
  SELECT 'electronique', l.electronique
  FROM majordhome.ref_modele_electroniques l JOIN modeles m ON m.cle = l.modele
  WHERE p_serie IS NULL OR ((l.serie_min IS NULL OR p_serie >= l.serie_min) AND (l.serie_max IS NULL OR p_serie <= l.serie_max))
  UNION
  SELECT 'composant', l.composant
  FROM majordhome.ref_modele_composants l JOIN modeles m ON m.cle = l.modele
  WHERE p_serie IS NULL OR ((l.serie_min IS NULL OR p_serie >= l.serie_min) AND (l.serie_max IS NULL OR p_serie <= l.serie_max));
$$;
COMMENT ON FUNCTION majordhome.rag_cibles_appareil(text, bigint) IS 'Étiquetage : ensemble des cibles d''une référence commune (modèle ou famille, famille ou variantes, marque, cartes et composants de ces modèles). Une plage de série n''écarte un lien que si la série est connue et hors de la plage.';
REVOKE EXECUTE ON FUNCTION majordhome.rag_cibles_appareil(text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.rag_cibles_appareil(text, bigint) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Documents communs d'un appareil par ses cibles (interne)
-- ---------------------------------------------------------------------------------------------------------------
-- Appareils lus : la fiche p_equipment_model_id de p_org_id (série inconnue) et les appareils du client p_client_id
-- de p_org_id (fiche de p_org_id si rattachée, sinon texte ; série lue par serie_numerique).
-- Niveau le plus précis d'un document (modèle/famille, puis carte/composant, puis marque) : calculé sur TOUTES ses
-- cibles non rejetées, quel que soit p_statuts. Une notice dont le modèle Lodi est « à valider » et la marque « posée »
-- est une notice de Lodi, jamais un document de marque seule (sinon elle répondrait pour tout appareil de la marque).
-- p_statuts (posee, a_valider ; jamais rejetee) dit seulement quelles cibles de CE niveau peuvent répondre : pour chaque
-- appareil, le document répond quand l'une d'elles est dans l'ensemble de l'appareil, et que sa plage de série (s'il en
-- a une) contient la série de l'appareil ou que celle-ci est inconnue.
-- Rend un tableau sans doublon, vide (jamais NULL) quand rien ne répond.
CREATE OR REPLACE FUNCTION majordhome.rag_documents_par_cibles(p_org_id uuid, p_client_id uuid, p_equipment_model_id uuid, p_statuts text[])
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
  WITH appareils AS (
    SELECT m.ref_modele AS ref, NULL::bigint AS serie
    FROM majordhome.equipment_models m
    WHERE p_equipment_model_id IS NOT NULL AND m.id = p_equipment_model_id AND m.org_id = p_org_id
    UNION ALL
    SELECT COALESCE(fm.ref_modele, majordhome.ref_modele_de_texte(e.brand, e.model)), majordhome.serie_numerique(e.serial_number)
    FROM majordhome.clients c
    JOIN majordhome.equipments e ON e.project_id = c.project_id
    LEFT JOIN majordhome.equipment_models fm ON fm.id = e.equipment_model_id AND fm.org_id = p_org_id
    WHERE p_client_id IS NOT NULL AND c.id = p_client_id AND c.org_id = p_org_id
  ), numerotes AS (
    SELECT row_number() OVER () AS n, a.ref, a.serie FROM appareils a WHERE a.ref IS NOT NULL
  ), ensemble AS (
    SELECT DISTINCT a.n, a.serie, x.nature, x.cible
    FROM numerotes a CROSS JOIN LATERAL majordhome.rag_cibles_appareil(a.ref, a.serie) x
  ), statuts AS (
    SELECT s FROM unnest(COALESCE(p_statuts, ARRAY['posee'])) s WHERE s IN ('posee', 'a_valider')
  ), candidats AS (
    -- documents communs qui portent au moins une cible de l'ensemble (index rag_document_cibles_cible_idx)
    SELECT DISTINCT c.document_id
    FROM (SELECT DISTINCT e.nature, e.cible FROM ensemble e) u
    JOIN majordhome.rag_document_cibles c ON c.nature = u.nature AND c.cible = u.cible
    JOIN majordhome.rag_documents d ON d.id = c.document_id AND d.couche = 'commune'
    WHERE c.statut IN (SELECT s FROM statuts)
  ), cibles_doc AS (
    -- toutes les cibles non rejetées des candidats : elles fixent le niveau ; `repond` dit si la cible peut répondre
    SELECT c.document_id, c.nature, c.cible, c.serie_min, c.serie_max,
           CASE WHEN c.nature IN ('modele', 'famille') THEN 1
                WHEN c.nature IN ('electronique', 'composant') THEN 2
                ELSE 3 END AS niveau,
           c.statut IN (SELECT s FROM statuts) AS repond
    FROM candidats k
    JOIN majordhome.rag_document_cibles c ON c.document_id = k.document_id
    WHERE c.statut <> 'rejetee'
  ), niveau_doc AS (
    SELECT cd.document_id, min(cd.niveau) AS niveau FROM cibles_doc cd GROUP BY cd.document_id
  )
  SELECT COALESCE(array_agg(DISTINCT cd.document_id), ARRAY[]::uuid[])
  FROM cibles_doc cd
  JOIN niveau_doc nd ON nd.document_id = cd.document_id AND nd.niveau = cd.niveau
  JOIN ensemble e ON e.nature = cd.nature AND e.cible = cd.cible
  WHERE cd.repond
    AND (e.serie IS NULL
     OR ((cd.serie_min IS NULL OR e.serie >= cd.serie_min) AND (cd.serie_max IS NULL OR e.serie <= cd.serie_max)));
$$;
COMMENT ON FUNCTION majordhome.rag_documents_par_cibles(uuid, uuid, uuid, text[]) IS 'Étiquetage : documents de la couche commune dont le niveau le plus précis porté (modèle/famille, puis carte/composant, puis marque) répond à la fiche modèle ou aux appareils du client, lus dans p_org_id seulement. Le niveau se calcule sur toutes les cibles non rejetées ; seules les cibles de statut p_statuts (posee, a_valider ; jamais rejetee) peuvent répondre. Interne : lue par rag_rechercher.';
REVOKE EXECUTE ON FUNCTION majordhome.rag_documents_par_cibles(uuid, uuid, uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.rag_documents_par_cibles(uuid, uuid, uuid, text[]) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. État des appareils pour la question (au jeton de la personne)
-- ---------------------------------------------------------------------------------------------------------------
-- Gardes de rag_rechercher : utilisateur connu, membre actif de p_org_id ; nommer un client exige le droit de voir les
-- clients. Rend { appareils: [ { libelle, ref_modele, ref_libelle, reconnu, serie_connue, cartes: [libellés],
-- cartes_incertaines } ] } : la fiche p_equipment_model_id de p_org_id et les appareils du client p_client_id de
-- p_org_id ; un appareil sans marque ni modèle n'est pas rendu. cartes = libellés des cartes possibles après le filtre
-- de série ; cartes_incertaines = plus d'une. Ni numéro de série, ni identifiant d'appareil ne sont rendus.
CREATE OR REPLACE FUNCTION public.rag_cibles_question(p_org_id uuid, p_client_id uuid, p_equipment_model_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_appareils jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;
  IF (EXISTS (SELECT 1 FROM core.organization_members om
              WHERE om.user_id = v_uid AND om.org_id = p_org_id AND om.status = 'active')) IS NOT TRUE THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;
  IF p_client_id IS NOT NULL AND (majordhome.rag_peut_lire('dossier', p_org_id, NULL)) IS NOT TRUE THEN
    RAISE EXCEPTION 'non_autorise' USING ERRCODE = '42501';
  END IF;

  WITH appareils AS (
    SELECT 0 AS rang, m.created_at, m.id,
           btrim(concat_ws(' ', NULLIF(btrim(m.brand), ''), NULLIF(btrim(COALESCE(NULLIF(btrim(m.model_name), ''), m.name)), ''))) AS libelle,
           m.ref_modele AS ref, NULL::bigint AS serie
    FROM majordhome.equipment_models m
    WHERE p_equipment_model_id IS NOT NULL AND m.id = p_equipment_model_id AND m.org_id = p_org_id
    UNION ALL
    SELECT 1, e.created_at, e.id,
           btrim(concat_ws(' ', NULLIF(btrim(e.brand), ''), NULLIF(btrim(e.model), ''))),
           COALESCE(fm.ref_modele, majordhome.ref_modele_de_texte(e.brand, e.model)),
           majordhome.serie_numerique(e.serial_number)
    FROM majordhome.clients c
    JOIN majordhome.equipments e ON e.project_id = c.project_id
    LEFT JOIN majordhome.equipment_models fm ON fm.id = e.equipment_model_id AND fm.org_id = p_org_id
    WHERE p_client_id IS NOT NULL AND c.id = p_client_id AND c.org_id = p_org_id
  ), lus AS (
    SELECT a.*,
           (SELECT btrim(concat_ws(' ', mq.libelle, mo.libelle))
              FROM majordhome.ref_modeles mo JOIN majordhome.ref_marques mq ON mq.cle = mo.marque
             WHERE mo.cle = a.ref) AS ref_libelle,
           COALESCE((SELECT jsonb_agg(el.libelle ORDER BY el.libelle)
                       FROM majordhome.rag_cibles_appareil(a.ref, a.serie) x
                       JOIN majordhome.ref_electroniques el ON el.cle = x.cible
                      WHERE x.nature = 'electronique'), '[]'::jsonb) AS cartes
    FROM appareils a
    WHERE a.libelle <> ''
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'libelle', l.libelle,
           'ref_modele', l.ref,
           'ref_libelle', l.ref_libelle,
           'reconnu', l.ref IS NOT NULL,
           'serie_connue', l.serie IS NOT NULL,
           'cartes', l.cartes,
           'cartes_incertaines', jsonb_array_length(l.cartes) > 1)
         ORDER BY l.rang, l.created_at, l.id), '[]'::jsonb)
  INTO v_appareils
  FROM lus l;

  RETURN jsonb_build_object('appareils', v_appareils);
END;
$$;
COMMENT ON FUNCTION public.rag_cibles_question(uuid, uuid, uuid) IS 'Étiquetage : état des appareils d''une question (fiche modèle ou appareils d''un client de p_org_id) : référence reconnue ou non, série connue ou non, cartes possibles et carte incertaine. Gardes de rag_rechercher (membre actif ; droit de voir les clients pour un client). Lue par l''edge documents-repondre au jeton de la personne.';
REVOKE EXECUTE ON FUNCTION public.rag_cibles_question(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rag_cibles_question(uuid, uuid, uuid) TO authenticated, service_role;

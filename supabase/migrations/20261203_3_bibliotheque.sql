-- 20261203_3_bibliotheque.sql — bibliothèque des documents : lecture par entreprise, administration par la plateforme
--
-- Eric 2026-12-01 : « il faudrait aussi un accès ailleurs pour voir les documents partagés (comme le ferait un TCD)
-- et ça facilite l'administration aussi ». Trois fonctions et un journal :
--   1. public.bibliotheque_lire(p_org_id) — pour l'écran « Bibliothèque » (droit `documents.view`). Rend en UN objet
--      les documents partagés (couche commune du RAG) et ceux de l'entreprise (portées modèle et marque), leurs liens
--      aux modèles, et les modèles du référentiel (ceux qu'un document sert, ceux installés chez un client).
--      `authenticated` ne lit de `rag_documents` ni l'origine, ni l'erreur, ni le coût, ni qui a apporté le document :
--      la fonction est SECURITY DEFINER et ne rend, pour un document partagé, que titre, type, marque, état, origine
--      et le chemin de sa copie commune — JAMAIS l'entreprise qui l'a apporté, sa raison d'échec ni son coût.
--      Un document de portée « appareil » (dossier d'un client) n'y figure pas.
--   2. public.bibliotheque_admin_lister() — pour Baikal (service_role) : tous les documents partagés, avec ce que
--      l'entreprise ne voit pas (erreur, essais, coût, apporteur).
--   3. public.bibliotheque_admin_agir(document, geste, auteur) — pour Baikal : `preparer` (priorité 3, traité au
--      prochain passage), `relancer` (un document en échec repart de zéro), `retirer_partage` (un document déposé ou
--      trouvé sur le web quitte la couche commune : ses lignes sources passent « autre » avec `partage_bloque`, les
--      fichiers des entreprises restent). Chaque geste réussi écrit majordhome.bibliotheque_journal.
-- L'administration ne passe que par l'edge `baikal-admin` (clé de Baikal) : aucun geste dans l'application.
--
-- Répétition : scripts/migration-rehearsal/assert-bibliotheque.sql.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Journal des gestes d'administration
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.bibliotheque_journal (
  id bigserial PRIMARY KEY,
  document_id uuid NOT NULL,
  titre text NULL,
  geste text NOT NULL CHECK (geste IN ('preparer', 'relancer', 'retirer_partage')),
  auteur text NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  fait_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE majordhome.bibliotheque_journal IS 'Bibliothèque commune : gestes d''administration faits depuis Baikal (préparer, relancer, retirer du partage). Écrit par bibliotheque_admin_agir seulement. document_id sans clé étrangère : la trace survit au retrait du document.';
CREATE INDEX IF NOT EXISTS bibliotheque_journal_document_idx ON majordhome.bibliotheque_journal (document_id, fait_at DESC);
ALTER TABLE majordhome.bibliotheque_journal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON majordhome.bibliotheque_journal FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.bibliotheque_journal TO service_role;
REVOKE ALL ON SEQUENCE majordhome.bibliotheque_journal_id_seq FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Lecture de la bibliothèque par une entreprise
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bibliotheque_lire(p_org_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
DECLARE
  v_resultat jsonb;
BEGIN
  -- Gardes en positif : un verdict NULL refuse.
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  IF (p_org_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM core.organization_members om
                  WHERE om.user_id = auth.uid() AND om.org_id = p_org_id AND om.status = 'active')
      -- entreprise DE MAJORD'HOME : core.organization_members est partagée avec les autres applications de l'instance
      AND EXISTS (SELECT 1 FROM majordhome.organizations mo WHERE mo.core_org_id = p_org_id)
      AND majordhome.role_can(p_org_id, 'documents', 'view') IS TRUE) IS NOT TRUE THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;

  WITH lignes AS (
    -- documents de l'entreprise valables pour un modèle ou une marque, et le document partagé dont ils sont la source
    -- `modele_ref` : le modèle du référentiel que la ligne sert. Une ligne relevée le porte ; un dépôt à la main
    -- (« Tous les <modèle> », toujours sans equipment_model_id) est rattaché au modèle de même marque et de même nom
    -- s'il est UNIQUE — sinon la ligne du modèle resterait vide alors qu'un document le sert. Deux modèles de même
    -- nom : on ne devine pas, le dépôt reste sous le modèle tel que saisi.
    SELECT ed.id, ed.scope, ed.brand, ed.model, ed.brand_key, ed.model_key, ed.document_type,
           ed.label, ed.file_name, ed.storage_path, ed.source, c.id AS commun_id,
           COALESCE(ed.equipment_model_id, ref.id) AS modele_ref
    FROM majordhome.equipment_documents ed
    LEFT JOIN majordhome.rag_sources s ON s.source_type = 'equipment_document' AND s.source_id = ed.id
    LEFT JOIN majordhome.rag_documents c ON c.id = s.rag_document_id AND c.couche = 'commune'
    LEFT JOIN LATERAL (
      SELECT (array_agg(m.id))[1] AS id
      FROM majordhome.equipment_models m
      WHERE ed.scope = 'modele' AND ed.equipment_model_id IS NULL
        AND ed.brand_key IS NOT NULL AND ed.model_key IS NOT NULL
        AND m.org_id = p_org_id AND m.brand_key = ed.brand_key AND m.model_name_key = ed.model_key
      HAVING count(*) = 1
    ) ref ON true
    WHERE ed.org_id = p_org_id AND ed.scope IN ('modele', 'marque')
  ),
  liens AS (
    SELECT DISTINCT COALESCE(l.commun_id, l.id) AS document_id,
           CASE WHEN l.scope = 'marque' THEN NULL
                WHEN l.modele_ref IS NOT NULL THEN l.modele_ref::text
                ELSE 'texte:' || COALESCE(l.brand_key, '') || '|' || COALESCE(l.model_key, '') END AS modele_id,
           l.scope AS portee
    FROM lignes l
  ),
  documents AS (
    -- partagés : toute la couche commune, y compris ce que l'entreprise n'a pas apporté
    SELECT c.id, true AS partage, c.titre, c.document_type AS type, c.marque, c.statut AS etat, c.origine,
           c.storage_path AS copie,
           (SELECT min(l.storage_path) FROM lignes l WHERE l.commun_id = c.id) AS fichier
    FROM majordhome.rag_documents c
    WHERE c.couche = 'commune'
    UNION ALL
    -- propres à l'entreprise : ses lignes qui ne sont la source d'aucun document partagé
    SELECT l.id, false, COALESCE(NULLIF(btrim(l.label), ''), NULLIF(btrim(l.file_name), ''), 'Document'), l.document_type,
           NULLIF(btrim(l.brand), ''), 'non_indexe',
           CASE WHEN l.source IS NULL THEN 'depot' WHEN l.storage_path LIKE '%/equipment-models/web/%' THEN 'web' ELSE 'releve' END,
           NULL, l.storage_path
    FROM lignes l
    WHERE l.commun_id IS NULL
  ),
  modeles AS (
    -- modèles du référentiel de l'entreprise : servis par un document, ou installés chez un client
    SELECT m.id::text AS id, m.brand AS marque, COALESCE(NULLIF(btrim(m.model_name), ''), m.name) AS nom,
           EXISTS (SELECT 1 FROM majordhome.equipments e WHERE e.equipment_model_id = m.id) AS installe
    FROM majordhome.equipment_models m
    WHERE m.org_id = p_org_id
      AND (EXISTS (SELECT 1 FROM lignes l WHERE l.modele_ref = m.id)
           OR EXISTS (SELECT 1 FROM majordhome.equipments e WHERE e.equipment_model_id = m.id))
    UNION ALL
    -- modèles saisis à la main sur un dépôt, absents du référentiel (ou ambigus) : marque et modèle tels que saisis
    SELECT 'texte:' || COALESCE(l.brand_key, '') || '|' || COALESCE(l.model_key, ''), min(l.brand), min(l.model), false
    FROM lignes l
    WHERE l.scope = 'modele' AND l.modele_ref IS NULL
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'documents', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', d.id, 'partage', d.partage, 'titre', d.titre, 'type', d.type, 'marque', d.marque, 'etat', d.etat,
        'origine', d.origine, 'copie', d.copie, 'fichier', d.fichier) ORDER BY d.titre, d.id) FROM documents d), '[]'::jsonb),
    'liens', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'document_id', l.document_id, 'modele_id', l.modele_id, 'portee', l.portee)) FROM liens l), '[]'::jsonb),
    'modeles', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'marque', m.marque, 'nom', m.nom, 'installe', m.installe) ORDER BY m.marque, m.nom, m.id) FROM modeles m), '[]'::jsonb)
  ) INTO v_resultat;
  RETURN v_resultat;
END;
$$;
COMMENT ON FUNCTION public.bibliotheque_lire(uuid) IS 'Bibliothèque des documents d''une entreprise (droit documents.view) : documents partagés et propres à l''entreprise, liens aux modèles, modèles du référentiel. Ne rend jamais qui a apporté un document partagé, son erreur ni son coût.';
REVOKE EXECUTE ON FUNCTION public.bibliotheque_lire(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bibliotheque_lire(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Administration (Baikal, service_role)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bibliotheque_admin_lister()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', d.id, 'titre', d.titre, 'type', d.document_type, 'marque', d.marque, 'statut', d.statut, 'erreur', d.erreur,
    'essais', d.essais, 'rendus', d.rendus, 'priorite', d.priorite, 'cout_usd', d.cout_usd, 'origine', d.origine,
    -- un document relevé chez le fabricant n'est « apporté » par personne : la première entreprise à l'avoir relevé
    -- n'en est pas l'auteur
    'apporte_par', CASE WHEN d.origine = 'releve' OR d.apporte_par_org IS NULL THEN NULL
                        ELSE jsonb_build_object('id', d.apporte_par_org, 'nom', o.name) END,
    'nb_passages', d.nb_passages, 'created_at', d.created_at, 'termine_at', d.termine_at
  ) ORDER BY d.created_at DESC, d.id), '[]'::jsonb)
  FROM majordhome.rag_documents d
  LEFT JOIN core.organizations o ON o.id = d.apporte_par_org
  WHERE d.couche = 'commune';
$$;
REVOKE EXECUTE ON FUNCTION public.bibliotheque_admin_lister() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bibliotheque_admin_lister() TO service_role;

CREATE OR REPLACE FUNCTION public.bibliotheque_admin_agir(p_document_id uuid, p_geste text, p_auteur text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_doc majordhome.rag_documents%ROWTYPE;
  v_auteur text := NULLIF(left(btrim(COALESCE(p_auteur, '')), 200), '');
  v_lignes int := 0;
  v_detail jsonb := '{}'::jsonb;
BEGIN
  IF p_geste IS NULL OR p_geste NOT IN ('preparer', 'relancer', 'retirer_partage') THEN
    RAISE EXCEPTION 'geste_inconnu' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_doc FROM majordhome.rag_documents d WHERE d.id = p_document_id AND d.couche = 'commune' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'document_introuvable' USING ERRCODE = 'P0002';
  END IF;

  IF p_geste = 'preparer' THEN
    IF v_doc.statut = 'pret' THEN RAISE EXCEPTION 'deja_pret' USING ERRCODE = 'P0001'; END IF;
    IF v_doc.statut = 'echec' THEN RAISE EXCEPTION 'en_echec' USING ERRCODE = 'P0001'; END IF;
    -- priorité 3 : devant un dépôt (1) et un appareil ouvert à l'écran (2) ; pris au prochain passage du cron
    UPDATE majordhome.rag_documents d
    SET priorite = GREATEST(d.priorite, 3), reprendre_apres = NULL, updated_at = now()
    WHERE d.id = p_document_id;
    v_detail := jsonb_build_object('priorite_avant', v_doc.priorite);

  ELSIF p_geste = 'relancer' THEN
    IF v_doc.statut <> 'echec' THEN RAISE EXCEPTION 'pas_en_echec' USING ERRCODE = 'P0001'; END IF;
    -- repart de zéro ; priorité 1 au moins, sinon il resterait en file sans jamais être traité
    UPDATE majordhome.rag_documents d
    SET statut = 'en_attente', essais = 0, rendus = 0, erreur = NULL, termine_at = NULL, reprendre_apres = NULL,
        bail_jusqu_a = NULL, bail_jeton = NULL, priorite = GREATEST(d.priorite, 1), updated_at = now()
    WHERE d.id = p_document_id;
    v_detail := jsonb_build_object('erreur_avant', v_doc.erreur, 'essais_avant', v_doc.essais);

  ELSE -- retirer_partage
    IF v_doc.origine = 'releve' THEN RAISE EXCEPTION 'document_releve' USING ERRCODE = 'P0001'; END IF;
    -- Les lignes sources (toutes les entreprises qui ont apporté ce fichier) passent « autre », partage bloqué : le
    -- déclencheur de changement de type les détache, et le document commun part avec sa dernière source.
    UPDATE majordhome.equipment_documents ed
    SET document_type = 'autre',
        classement = COALESCE(ed.classement, '{}'::jsonb)
                     || jsonb_build_object('partage_bloque', true, 'raison_code', 'retire_du_partage', 'classe_le', now())
    WHERE ed.id IN (SELECT s.source_id FROM majordhome.rag_sources s
                    WHERE s.rag_document_id = p_document_id AND s.source_type = 'equipment_document');
    GET DIAGNOSTICS v_lignes = ROW_COUNT;
    -- Document commun sans aucune source (ligne d'origine déjà retirée) : rien ne l'emporte, on le retire ici.
    IF v_lignes = 0 THEN
      PERFORM public.rag_document_retirer_commun(p_document_id);
    END IF;
    -- Le déclencheur avale ses erreurs en avertissement : sans cette vérification, un retrait raté s'annoncerait réussi.
    IF EXISTS (SELECT 1 FROM majordhome.rag_documents d WHERE d.id = p_document_id) THEN
      RAISE EXCEPTION 'retrait_incomplet' USING ERRCODE = 'P0001';
    END IF;
    v_detail := jsonb_build_object('lignes', v_lignes, 'origine', v_doc.origine, 'apporte_par_org', v_doc.apporte_par_org);
  END IF;

  INSERT INTO majordhome.bibliotheque_journal (document_id, titre, geste, auteur, detail)
  VALUES (p_document_id, v_doc.titre, p_geste, v_auteur, v_detail);

  RETURN (
    SELECT jsonb_build_object('id', p_document_id, 'geste', p_geste, 'retire', p_geste = 'retirer_partage', 'lignes', v_lignes,
                              'statut', d.statut, 'priorite', d.priorite)
    FROM (SELECT 1) un
    LEFT JOIN majordhome.rag_documents d ON d.id = p_document_id
  );
END;
$$;
COMMENT ON FUNCTION public.bibliotheque_admin_agir(uuid, text, text) IS 'Bibliothèque commune, geste d''administration (Baikal) : preparer | relancer | retirer_partage. Refus : geste_inconnu (22023), document_introuvable (P0002), deja_pret, en_echec, pas_en_echec, document_releve, retrait_incomplet (P0001). Journalisé.';
REVOKE EXECUTE ON FUNCTION public.bibliotheque_admin_agir(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bibliotheque_admin_agir(uuid, text, text) TO service_role;

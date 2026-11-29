-- 20261130_2_socle_ia.sql — socle IA : crédits et journal, texte vérifié des documents, « Réponses gardées »
-- Spec : docs/superpowers/specs/2026-11-28-socle-ia-notice-sav-design.md §§ 6.1 (crédits, journal), 6.2 (texte vérifié),
-- 6.3 (réponses gardées). Plan : docs/superpowers/plans/ (tâche 4).
-- org_id de toutes ces tables = org CORE (core.organizations.id), comme majordhome.assistant_recherches et
-- majordhome.equipment_documents. Les écritures passent par six RPC service_role seul (edges) ; le front lit par deux vues
-- security_invoker. Aucune policy d'écriture : volontaire.
-- Répétée sur scripts/migration-rehearsal/ (assert-socle-ia.sql).

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Journal et crédits : une ligne par appel IA (réservée, puis réglée ou annulée). Jamais le texte de la question
--    ni la réponse (le texte peut citer un client malgré le contrôle).
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.ia_usages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES core.organizations(id),
  user_id uuid NULL,
  usage text NOT NULL,
  statut text NOT NULL CHECK (statut IN ('reservee', 'reglee', 'annulee')),
  credits_reserves int NOT NULL CHECK (credits_reserves >= 0),
  credits_reels int NULL CHECK (credits_reels >= 0),
  cout_usd numeric(10, 5) NULL,
  fournisseur text NULL,
  modele text NULL,
  jetons jsonb NULL,
  duree_ms int NULL,
  intervention_id uuid NULL,
  equipment_id uuid NULL,
  equipment_model_id uuid NULL,
  code_erreur text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  regle_at timestamptz NULL
);
COMMENT ON TABLE majordhome.ia_usages IS 'Journal et crédits de l''IA (org_id = org CORE). Écrite par les RPC public.ia_credit_reserver / ia_credit_regler / ia_usage_journaliser (service_role) seulement ; lue par les org_admin de l''org via public.majordhome_ia_usages. Solde = dotation du palier moins les crédits réels réglés du mois (Paris) et les réservations de moins de 15 minutes.';
COMMENT ON COLUMN majordhome.ia_usages.statut IS 'reservee (crédits retenus avant l''appel ; au-delà de 15 minutes elle ne compte plus), reglee (coût réel posé, plafonné à la réserve), annulee (appel échoué : rien débité).';
CREATE INDEX IF NOT EXISTS ia_usages_org_created_idx ON majordhome.ia_usages (org_id, created_at);

ALTER TABLE majordhome.ia_usages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ia_usages_select ON majordhome.ia_usages;
CREATE POLICY ia_usages_select ON majordhome.ia_usages FOR SELECT
  USING (org_id IN (SELECT om.org_id FROM core.organization_members om
                    WHERE om.user_id = auth.uid() AND om.role = 'org_admin' AND om.status = 'active'));
-- Pas de policy INSERT / UPDATE / DELETE : écritures par les RPC ci-dessous (service_role).
-- L'ACL par défaut du schéma accorde arwd à authenticated : on repart de zéro, SELECT seul.
REVOKE ALL ON majordhome.ia_usages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.ia_usages TO authenticated, service_role; -- vue security_invoker : SELECT de table requis

CREATE OR REPLACE VIEW public.majordhome_ia_usages WITH (security_invoker = true) AS
  SELECT u.id, u.org_id, u.user_id, u.usage, u.statut, u.credits_reserves, u.credits_reels, u.cout_usd, u.fournisseur, u.modele,
         u.jetons, u.duree_ms, u.intervention_id, u.equipment_id, u.equipment_model_id, u.code_erreur, u.created_at, u.regle_at,
         (SELECT p.full_name FROM public.profiles p WHERE p.id = u.user_id) AS user_name
  FROM majordhome.ia_usages u;
REVOKE ALL ON public.majordhome_ia_usages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.majordhome_ia_usages TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Texte vérifié des documents : rangé par empreinte du contenu, commun à la plateforme (document relevé sur le site
--    d'un fabricant) ou propre à une organisation (document déposé à la main).
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.document_textes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empreinte text NOT NULL,
  portee text NOT NULL CHECK (portee IN ('commun', 'organisation')),
  org_id uuid NULL REFERENCES core.organizations(id),
  nb_pages int NULL CHECK (nb_pages >= 0),
  methode text NULL CHECK (methode IN ('texte', 'decalage', 'lecture_image')),
  qualite jsonb NULL,
  pages jsonb NOT NULL DEFAULT '[]'::jsonb,
  statut text NOT NULL DEFAULT 'en_cours' CHECK (statut IN ('en_cours', 'pret', 'echec')),
  erreur text NULL,
  bail_jusqu_a timestamptz NULL,
  bail_jeton uuid NULL,
  prepare_at timestamptz NULL,
  termine_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT document_textes_portee_org CHECK ((portee = 'commun') = (org_id IS NULL))
);
COMMENT ON TABLE majordhome.document_textes IS 'Texte vérifié d''un document, une fois par contenu (sha256). portee commun = org_id NULL, lisible de tout authenticated ; organisation = lisible des membres de l''org. Écrite par public.document_texte_prendre / document_texte_avancer (service_role) seulement.';
COMMENT ON COLUMN majordhome.document_textes.pages IS 'Texte par page : [{ page, texte }], ajouté au fil de la préparation.';
COMMENT ON COLUMN majordhome.document_textes.bail_jusqu_a IS 'Bail (3 min) de la préparation en cours : au-delà, un autre processus peut la reprendre ; NULL une fois terminée.';
COMMENT ON COLUMN majordhome.document_textes.bail_jeton IS 'Jeton du preneur actuel, renouvelé à chaque prise (document_texte_prendre) : seul le porteur du jeton, bail non expiré, peut avancer la préparation. NULL une fois terminée.';
COMMENT ON COLUMN majordhome.document_textes.termine_at IS 'Fin de la préparation (pret comme echec) : un echec de plus de 24 h est remis à zéro à la prise suivante.';
-- org_id est nullable : l'unicité passe par une expression (NULL ≠ NULL dans un index unique ordinaire).
CREATE UNIQUE INDEX IF NOT EXISTS document_textes_empreinte_portee_org_uidx
  ON majordhome.document_textes (empreinte, portee, (COALESCE(org_id, '00000000-0000-0000-0000-000000000000'::uuid)));

ALTER TABLE majordhome.document_textes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS document_textes_select ON majordhome.document_textes;
CREATE POLICY document_textes_select ON majordhome.document_textes FOR SELECT
  USING (
    (portee = 'commun' AND auth.uid() IS NOT NULL)
    OR (portee = 'organisation' AND org_id IN (SELECT om.org_id FROM core.organization_members om
                                               WHERE om.user_id = auth.uid() AND om.status = 'active'))
  );
REVOKE ALL ON majordhome.document_textes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.document_textes TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Réponses gardées : question posée à la notice d'un appareil et réponse, rangées par l'edge (service_role)
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.notice_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES core.organizations(id),
  equipment_id uuid NOT NULL REFERENCES majordhome.equipments(id) ON DELETE CASCADE,
  equipment_model_id uuid NOT NULL REFERENCES majordhome.equipment_models(id) ON DELETE CASCADE,
  intervention_id uuid NULL REFERENCES majordhome.interventions(id) ON DELETE SET NULL,
  demande text NOT NULL,
  reponse jsonb NOT NULL,
  ia_usage_id uuid NULL REFERENCES majordhome.ia_usages(id) ON DELETE SET NULL,
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE majordhome.notice_questions IS 'Réponses gardées : question posée à la notice d''un appareil et réponse rendue (org_id = org CORE). Écrite par public.notice_question_ranger (service_role) seulement ; lue par les membres de l''org via public.majordhome_notice_questions.';
CREATE INDEX IF NOT EXISTS notice_questions_org_equipment_idx ON majordhome.notice_questions (org_id, equipment_id, created_at DESC);

ALTER TABLE majordhome.notice_questions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notice_questions_select ON majordhome.notice_questions;
CREATE POLICY notice_questions_select ON majordhome.notice_questions FOR SELECT
  USING (org_id IN (SELECT om.org_id FROM core.organization_members om WHERE om.user_id = auth.uid() AND om.status = 'active'));
REVOKE ALL ON majordhome.notice_questions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.notice_questions TO authenticated, service_role;

CREATE OR REPLACE VIEW public.majordhome_notice_questions WITH (security_invoker = true) AS
  SELECT q.id, q.org_id, q.equipment_id, q.equipment_model_id, q.intervention_id, q.demande, q.reponse, q.ia_usage_id,
         q.created_by, q.created_at,
         (SELECT p.full_name FROM public.profiles p WHERE p.id = q.created_by) AS created_by_name
  FROM majordhome.notice_questions q;
REVOKE ALL ON public.majordhome_notice_questions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.majordhome_notice_questions TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Recherche de pièce (Hermes) : la ligne garde le lien vers sa ligne de journal. Vue non touchée (colonne lue par l'edge).
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE majordhome.assistant_recherches
  ADD COLUMN IF NOT EXISTS ia_usage_id uuid NULL REFERENCES majordhome.ia_usages(id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Contrôle de l'objet d'un appel (équipement, modèle, intervention) : tous de l'org CORE de l'appel.
--    Interne : appelée par les RPC ci-dessous (propriétaire), jamais exposée.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.ia_objet_verifier(p_org_id uuid, p_objet jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
DECLARE
  v_eq uuid := NULLIF(p_objet->>'equipment_id', '')::uuid;
  v_model uuid := NULLIF(p_objet->>'equipment_model_id', '')::uuid;
  v_inter uuid := NULLIF(p_objet->>'intervention_id', '')::uuid;
BEGIN
  IF v_eq IS NOT NULL THEN
    IF (SELECT majordhome.project_org_id(e.project_id) = p_org_id FROM majordhome.equipments e WHERE e.id = v_eq) IS NOT TRUE THEN
      RAISE EXCEPTION 'equipement_introuvable' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  IF v_model IS NOT NULL THEN
    IF (SELECT em.org_id = p_org_id FROM majordhome.equipment_models em WHERE em.id = v_model) IS NOT TRUE THEN
      RAISE EXCEPTION 'modele_introuvable' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  IF v_inter IS NOT NULL THEN
    -- org de l'intervention = client OU contrat (une intervention peut n'être rattachée qu'à un contrat)
    IF (SELECT COALESCE(c.org_id, ct.org_id) = p_org_id
        FROM majordhome.interventions i
        LEFT JOIN majordhome.clients c ON c.id = i.client_id
        LEFT JOIN majordhome.contracts ct ON ct.id = i.contract_id
        WHERE i.id = v_inter) IS NOT TRUE THEN
      RAISE EXCEPTION 'intervention_introuvable' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  RETURN jsonb_build_object('equipment_id', v_eq, 'equipment_model_id', v_model, 'intervention_id', v_inter);
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.ia_objet_verifier(uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Réserver des crédits (service_role) : sous verrou par organisation. Un refus n'est PAS une erreur : il est rendu
--    en { ok: false, code: 'credits_epuises', solde } pour que l'appelant affiche le repli.
--    solde = dotation − Σ crédits réels des lignes réglées du mois (heure de Paris) − Σ crédits des réservations de
--    moins de 15 minutes. Réponse ok : solde APRÈS la réservation.
-- ---------------------------------------------------------------------------------------------------------------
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
  v_debut_mois timestamptz := date_trunc('month', now() AT TIME ZONE 'Europe/Paris') AT TIME ZONE 'Europe/Paris';
  v_ref jsonb;
  v_reels bigint;
  v_reserves bigint;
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

  SELECT COALESCE(SUM(u.credits_reels) FILTER (WHERE u.statut = 'reglee' AND COALESCE(u.regle_at, u.created_at) >= v_debut_mois), 0),
         COALESCE(SUM(u.credits_reserves) FILTER (WHERE u.statut = 'reservee' AND u.created_at > now() - interval '15 minutes'), 0)
    INTO v_reels, v_reserves
  FROM majordhome.ia_usages u
  WHERE u.org_id = p_org_id;

  v_solde := p_dotation - v_reels - v_reserves;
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

-- ---------------------------------------------------------------------------------------------------------------
-- 7. Régler une réservation (service_role) : coût réel plafonné à la réserve ; p_credits_reels NULL = appel échoué,
--    ligne annulée (rien débité). p_details : cout_usd, fournisseur, modele, jetons, duree_ms, code_erreur.
--    Déjà réglée ou annulée : { ok: false, code: 'deja_reglee' }, rien ne change. Id inconnu : P0002.
--    Un règlement plus de 15 minutes après la réservation est accepté et débité (l'appel a bien eu lieu) : les 15
--    minutes ne servent qu'au calcul du solde pour une réservation jamais réglée.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ia_credit_regler(p_id uuid, p_credits_reels int, p_details jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_details jsonb := COALESCE(p_details, '{}'::jsonb);
  v_row majordhome.ia_usages%ROWTYPE;
  v_reels int;
BEGIN
  IF jsonb_typeof(v_details) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM majordhome.ia_usages u WHERE u.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'reservation_introuvable' USING ERRCODE = 'P0002';
  END IF;
  IF v_row.statut IS DISTINCT FROM 'reservee' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'deja_reglee');
  END IF;

  v_reels := CASE WHEN p_credits_reels IS NULL THEN NULL ELSE LEAST(GREATEST(p_credits_reels, 0), v_row.credits_reserves) END;
  UPDATE majordhome.ia_usages u
  SET statut = CASE WHEN v_reels IS NULL THEN 'annulee' ELSE 'reglee' END,
      credits_reels = v_reels,
      regle_at = now(),
      cout_usd = NULLIF(v_details->>'cout_usd', '')::numeric,
      fournisseur = NULLIF(v_details->>'fournisseur', ''),
      modele = NULLIF(v_details->>'modele', ''),
      jetons = NULLIF(v_details->'jetons', 'null'::jsonb),
      duree_ms = round(NULLIF(v_details->>'duree_ms', '')::numeric)::int,
      code_erreur = NULLIF(v_details->>'code_erreur', '')
  WHERE u.id = p_id;
  RETURN jsonb_build_object('ok', true, 'statut', CASE WHEN v_reels IS NULL THEN 'annulee' ELSE 'reglee' END, 'credits_reels', v_reels);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.ia_credit_regler(uuid, int, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ia_credit_regler(uuid, int, jsonb) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 8. Journaliser sans débiter (service_role) : ligne directement réglée à 0 crédit (préparation d'un document commun,
--    payée par la plateforme). p_user_id peut être NULL. p_details : mêmes clés que le règlement, plus l'objet
--    facultatif (equipment_id, equipment_model_id, intervention_id).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ia_usage_journaliser(p_org_id uuid, p_user_id uuid, p_usage text, p_details jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_usage text := btrim(p_usage);
  v_details jsonb := COALESCE(p_details, '{}'::jsonb);
  v_ref jsonb;
  v_id uuid;
BEGIN
  IF (p_org_id IS NOT NULL AND char_length(v_usage) BETWEEN 1 AND 100 AND jsonb_typeof(v_details) = 'object') IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  IF (EXISTS (SELECT 1 FROM core.organizations o WHERE o.id = p_org_id)) IS NOT TRUE THEN
    RAISE EXCEPTION 'organisation_introuvable' USING ERRCODE = 'P0002';
  END IF;
  IF p_user_id IS NOT NULL AND (EXISTS (SELECT 1 FROM core.organization_members om
        WHERE om.org_id = p_org_id AND om.user_id = p_user_id AND om.status = 'active')) IS NOT TRUE THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  v_ref := majordhome.ia_objet_verifier(p_org_id, v_details);

  INSERT INTO majordhome.ia_usages (org_id, user_id, usage, statut, credits_reserves, credits_reels, regle_at,
                                    cout_usd, fournisseur, modele, jetons, duree_ms, code_erreur,
                                    intervention_id, equipment_id, equipment_model_id)
  VALUES (p_org_id, p_user_id, v_usage, 'reglee', 0, 0, now(),
          NULLIF(v_details->>'cout_usd', '')::numeric, NULLIF(v_details->>'fournisseur', ''), NULLIF(v_details->>'modele', ''),
          NULLIF(v_details->'jetons', 'null'::jsonb), round(NULLIF(v_details->>'duree_ms', '')::numeric)::int, NULLIF(v_details->>'code_erreur', ''),
          (v_ref->>'intervention_id')::uuid, (v_ref->>'equipment_id')::uuid, (v_ref->>'equipment_model_id')::uuid)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.ia_usage_journaliser(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ia_usage_journaliser(uuid, uuid, text, jsonb) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 9. Prendre la préparation d'un texte (service_role) : une seule préparation en cours par (empreinte, portée, org).
--    pret → { etat: 'pret', id } ; echec récent (moins de 24 h) → { etat: 'echec', erreur } ; en cours sous bail →
--    { etat: 'occupe' } ; sinon (nouvelle ligne, bail expiré, ou echec de plus de 24 h remis à zéro) →
--    { etat: 'pris', id, pages_faites, jeton }, bail de 3 minutes posé et jeton renouvelé : seul le porteur du jeton
--    peut ensuite avancer (document_texte_avancer). pages_faites = plus grand numéro de page présent (0 si aucune).
--    CONTRAT DE L'EDGE : elle ne marque `echec` que pour un échec DÉFINITIF (document illisible). Sur une erreur
--    passagère (fournisseur, réseau, délai), elle n'écrit rien et laisse expirer le bail : la prochaine demande
--    reprend là où la préparation s'est arrêtée.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.document_texte_prendre(p_empreinte text, p_portee text, p_org_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_vide constant uuid := '00000000-0000-0000-0000-000000000000';
  v_empreinte text := btrim(p_empreinte);
  v_row majordhome.document_textes%ROWTYPE;
  v_id uuid;
  v_jeton uuid := gen_random_uuid();
BEGIN
  IF (char_length(v_empreinte) BETWEEN 1 AND 200
      AND ((p_portee = 'commun' AND p_org_id IS NULL) OR (p_portee = 'organisation' AND p_org_id IS NOT NULL))) IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  IF p_org_id IS NOT NULL AND (EXISTS (SELECT 1 FROM core.organizations o WHERE o.id = p_org_id)) IS NOT TRUE THEN
    RAISE EXCEPTION 'organisation_introuvable' USING ERRCODE = 'P0002';
  END IF;

  LOOP
    SELECT * INTO v_row FROM majordhome.document_textes t
    WHERE t.empreinte = v_empreinte AND t.portee = p_portee AND COALESCE(t.org_id, v_vide) = COALESCE(p_org_id, v_vide)
    FOR UPDATE;
    IF FOUND THEN EXIT; END IF;
    -- absente : on la crée avec son bail ; un conflit (autre processus arrivé entre-temps) relance la lecture
    INSERT INTO majordhome.document_textes (empreinte, portee, org_id, statut, bail_jusqu_a, bail_jeton)
    VALUES (v_empreinte, p_portee, p_org_id, 'en_cours', now() + interval '3 minutes', v_jeton)
    ON CONFLICT (empreinte, portee, (COALESCE(org_id, '00000000-0000-0000-0000-000000000000'::uuid))) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NOT NULL THEN
      RETURN jsonb_build_object('etat', 'pris', 'id', v_id, 'pages_faites', 0, 'jeton', v_jeton);
    END IF;
  END LOOP;

  IF v_row.statut = 'pret' THEN
    RETURN jsonb_build_object('etat', 'pret', 'id', v_row.id);
  END IF;
  IF v_row.statut = 'echec' THEN
    IF COALESCE(v_row.termine_at, '-infinity'::timestamptz) >= now() - interval '24 hours' THEN
      RETURN jsonb_build_object('etat', 'echec', 'erreur', v_row.erreur);
    END IF;
    -- échec de plus de 24 h : remis à zéro, nouvelle tentative (qualite comprise : compteurs d'essais, lot, abandon)
    UPDATE majordhome.document_textes t
    SET statut = 'en_cours', pages = '[]'::jsonb, erreur = NULL, termine_at = NULL, prepare_at = NULL, qualite = NULL,
        bail_jusqu_a = now() + interval '3 minutes', bail_jeton = v_jeton
    WHERE t.id = v_row.id;
    RETURN jsonb_build_object('etat', 'pris', 'id', v_row.id, 'pages_faites', 0, 'jeton', v_jeton);
  END IF;
  IF COALESCE(v_row.bail_jusqu_a, '-infinity'::timestamptz) > now() THEN
    RETURN jsonb_build_object('etat', 'occupe');
  END IF;
  UPDATE majordhome.document_textes t SET bail_jusqu_a = now() + interval '3 minutes', bail_jeton = v_jeton WHERE t.id = v_row.id;
  RETURN jsonb_build_object('etat', 'pris', 'id', v_row.id, 'jeton', v_jeton,
    'pages_faites', COALESCE((SELECT max((x->>'page')::int) FROM jsonb_array_elements(v_row.pages) x), 0));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.document_texte_prendre(text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.document_texte_prendre(text, text, uuid) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 10. Avancer la préparation (service_role) : réservé au porteur du jeton rendu par document_texte_prendre, bail non
--     expiré (sinon 'bail_perdu', 55000) ; un texte pret ou en échec ne se réécrit plus. Pages reçues = [{ page, texte }],
--     fusionnées PAR NUMÉRO (une page déjà présente est remplacée, jamais dupliquée). Prolonge le bail tant que en_cours,
--     libère bail et jeton sinon (pret : prepare_at ; pret et echec : termine_at). Les champs NULL gardent l'existant.
--     Voir le contrat de l'edge sur `echec` (section 9).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.document_texte_avancer(
  p_id uuid,
  p_pages jsonb,
  p_methode text,
  p_qualite jsonb,
  p_nb_pages int,
  p_statut text,
  p_erreur text,
  p_jeton uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_pages jsonb := COALESCE(p_pages, '[]'::jsonb);
  v_row majordhome.document_textes%ROWTYPE;
BEGIN
  IF (p_statut IN ('en_cours', 'pret', 'echec')
      AND jsonb_typeof(v_pages) = 'array'
      AND (SELECT bool_and(jsonb_typeof(x) = 'object' AND (x->>'page') ~ '^[0-9]+$') FROM jsonb_array_elements(v_pages) x) IS NOT FALSE
      AND (p_methode IS NULL OR p_methode IN ('texte', 'decalage', 'lecture_image'))
      AND (p_nb_pages IS NULL OR p_nb_pages >= 0)) IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM majordhome.document_textes t WHERE t.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'document_introuvable' USING ERRCODE = 'P0002';
  END IF;
  IF v_row.statut IS DISTINCT FROM 'en_cours' THEN
    RAISE EXCEPTION 'document_deja_termine' USING ERRCODE = '55000';
  END IF;
  IF (p_jeton IS NOT NULL AND v_row.bail_jeton = p_jeton AND v_row.bail_jusqu_a > now()) IS NOT TRUE THEN
    RAISE EXCEPTION 'bail_perdu' USING ERRCODE = '55000';
  END IF;

  UPDATE majordhome.document_textes t
  SET pages = COALESCE((SELECT jsonb_agg(d.e ORDER BY d.pg)
                        FROM (SELECT DISTINCT ON (u.pg) u.e, u.pg
                              FROM (SELECT x AS e, (x->>'page')::int AS pg, 1 AS prio FROM jsonb_array_elements(v_pages) x
                                    UNION ALL
                                    SELECT x, (x->>'page')::int, 2 FROM jsonb_array_elements(t.pages) x) u
                              ORDER BY u.pg, u.prio) d), '[]'::jsonb),
      methode = COALESCE(p_methode, t.methode),
      qualite = COALESCE(p_qualite, t.qualite),
      nb_pages = COALESCE(p_nb_pages, t.nb_pages),
      statut = p_statut,
      erreur = p_erreur,
      bail_jusqu_a = CASE WHEN p_statut = 'en_cours' THEN now() + interval '3 minutes' ELSE NULL END,
      bail_jeton = CASE WHEN p_statut = 'en_cours' THEN t.bail_jeton ELSE NULL END,
      prepare_at = CASE WHEN p_statut = 'pret' THEN now() ELSE t.prepare_at END,
      termine_at = CASE WHEN p_statut IN ('pret', 'echec') THEN now() ELSE NULL END
  WHERE t.id = p_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.document_texte_avancer(uuid, jsonb, text, jsonb, int, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.document_texte_avancer(uuid, jsonb, text, jsonb, int, text, text, uuid) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 11. Garder une réponse (service_role) : p_user_id membre actif de l'org ; équipement, modèle, intervention et ligne
--     de journal de la même org ; le modèle est celui de l'équipement (modele_incoherent sinon) ; demande non vide ; réponse = objet JSON.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notice_question_ranger(
  p_org_id uuid,
  p_equipment_id uuid,
  p_equipment_model_id uuid,
  p_intervention_id uuid,
  p_demande text,
  p_reponse jsonb,
  p_ia_usage_id uuid,
  p_user_id uuid
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_demande text := btrim(p_demande);
  v_id uuid;
BEGIN
  IF (p_org_id IS NOT NULL AND p_equipment_id IS NOT NULL AND p_equipment_model_id IS NOT NULL
      AND char_length(v_demande) >= 1 AND jsonb_typeof(p_reponse) = 'object') IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  IF (EXISTS (SELECT 1 FROM core.organization_members om
        WHERE om.org_id = p_org_id AND om.user_id = p_user_id AND om.status = 'active')) IS NOT TRUE THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  PERFORM majordhome.ia_objet_verifier(p_org_id, jsonb_build_object(
    'equipment_id', p_equipment_id, 'equipment_model_id', p_equipment_model_id, 'intervention_id', p_intervention_id));
  IF (SELECT e.equipment_model_id = p_equipment_model_id FROM majordhome.equipments e WHERE e.id = p_equipment_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'modele_incoherent' USING ERRCODE = '22023';
  END IF;
  IF p_ia_usage_id IS NOT NULL AND (EXISTS (SELECT 1 FROM majordhome.ia_usages u
        WHERE u.id = p_ia_usage_id AND u.org_id = p_org_id)) IS NOT TRUE THEN
    RAISE EXCEPTION 'usage_introuvable' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO majordhome.notice_questions (org_id, equipment_id, equipment_model_id, intervention_id, demande, reponse, ia_usage_id, created_by)
  VALUES (p_org_id, p_equipment_id, p_equipment_model_id, p_intervention_id, v_demande, p_reponse, p_ia_usage_id, p_user_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.notice_question_ranger(uuid, uuid, uuid, uuid, text, jsonb, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notice_question_ranger(uuid, uuid, uuid, uuid, text, jsonb, uuid, uuid) TO service_role;

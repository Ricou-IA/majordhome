-- supabase/migrations/20261216_1_quote_accords.sql
-- ============================================================================
-- Envoi d'un devis au client et accord en ligne (Eric, 2026-12-12 : « envoyer le
-- devis par e-mail et ensuite garder la preuve d'acceptation du devis », comme le
-- PV de réception). Spec : docs/superpowers/specs/2026-12-12-devis-envoi-acceptation-en-ligne-design.md
--
-- 1. majordhome.quote_accords : une ligne par devis — l'envoi (PDF figé, empreinte,
--    photo de ce que le client lit) puis SA réponse, donnée de référence.
--    Aucune écriture hors des RPC ci-dessous (service_role), appelées par l'edge
--    `devis-accord`. Lecture sous le droit « devis · voir ».
-- 2. Une ligne qui porte une réponse est figée ; un devis qui porte une réponse
--    ne se supprime plus.
-- 3. RPC : contexte, envoyer, repondre, noter (accord reçu autrement), archiver.
--    Le devis ET la carte SAV fléchée sont écrits dans la même transaction que la
--    réponse : le client répond quand aucun écran du bureau n'est ouvert.
--
-- quotes.org_id = organisation CORE (c'est elle que lit majordhome.role_can).
-- ============================================================================

CREATE TABLE majordhome.quote_accords (
  quote_id            uuid PRIMARY KEY REFERENCES majordhome.quotes(id) ON DELETE CASCADE,
  org_id              uuid NOT NULL REFERENCES core.organizations(id),
  -- envoi
  envoi_id            uuid,
  envoi_at            timestamptz,
  envoi_par           uuid,
  canal               text CHECK (canal IN ('email', 'lien')),
  sent_to             text,
  sent_count          integer NOT NULL DEFAULT 0,
  opened_at           timestamptz,
  pdf_path            text,
  pdf_sha256          text CHECK (pdf_sha256 IS NULL OR pdf_sha256 ~ '^[0-9a-f]{64}$'),
  photo               jsonb,
  total_ttc_centimes  bigint,
  contenu_md5         text,   -- empreinte du contenu du devis à l'envoi (quote_accord_empreinte)
  lien_exp            bigint,
  -- réponse
  reponse             text CHECK (reponse IN ('accepte', 'refuse')),
  repondu_at          timestamptz,
  signataire_nom      text CHECK (signataire_nom IS NULL OR char_length(signataire_nom) <= 120),
  signature_png       text CHECK (signature_png IS NULL OR char_length(signature_png) <= 400000),
  motif_refus         text CHECK (motif_refus IS NULL OR char_length(motif_refus) <= 500),
  origine             text CHECK (origine IN ('client_en_ligne', 'bureau')),
  origine_motif       text CHECK (origine_motif IS NULL OR origine_motif IN ('telephone', 'papier', 'email', 'autre')),
  origine_commentaire text CHECK (origine_commentaire IS NULL OR char_length(origine_commentaire) <= 500),
  repondu_par         uuid,
  ip                  text CHECK (ip IS NULL OR char_length(ip) <= 45),
  user_agent          text CHECK (user_agent IS NULL OR char_length(user_agent) <= 300),
  accord_pdf_path     text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quote_accords_reponse_complete CHECK (
    (reponse IS NULL AND repondu_at IS NULL AND origine IS NULL)
    OR (reponse IS NOT NULL AND repondu_at IS NOT NULL AND origine IS NOT NULL))
);

CREATE INDEX quote_accords_org_idx ON majordhome.quote_accords (org_id);

COMMENT ON TABLE majordhome.quote_accords IS
  'Envoi d''un devis au client et sa réponse (accord ou refus). Écrite par les seules RPC quote_accord_* (service_role).';

ALTER TABLE majordhome.quote_accords ENABLE ROW LEVEL SECURITY;

-- Lecture : le droit « devis · voir » de l'organisation. Aucune policy d'écriture.
CREATE POLICY quote_accords_select_role_can ON majordhome.quote_accords
  FOR SELECT TO authenticated
  USING (majordhome.role_can(org_id, 'devis', 'view'));

REVOKE ALL ON majordhome.quote_accords FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.quote_accords TO authenticated, service_role;

-- L'ACL par défaut du schéma ouvre les nouvelles tables au rôle de lecture d'une app voisine :
-- une signature et une adresse IP n'ont rien à y faire.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'baikal_reader') THEN
    REVOKE ALL ON majordhome.quote_accords FROM baikal_reader;
  END IF;
END $$;

-- ── Une réponse ne se réécrit pas et ne se supprime pas ─────────────────────
CREATE FUNCTION majordhome.quote_accords_fige() RETURNS trigger
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
BEGIN
  IF OLD.reponse IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'accord_fige' USING HINT = 'La réponse du client à un devis ne se supprime pas.';
  END IF;
  -- Seuls le chemin du document « Devis accepté » et la date de mise à jour peuvent encore changer.
  IF (to_jsonb(NEW) - 'accord_pdf_path' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'accord_pdf_path' - 'updated_at') THEN
    RAISE EXCEPTION 'accord_fige' USING HINT = 'La réponse du client à un devis ne se modifie pas.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER quote_accords_fige
  BEFORE UPDATE OR DELETE ON majordhome.quote_accords
  FOR EACH ROW EXECUTE FUNCTION majordhome.quote_accords_fige();

-- Un devis qui porte une réponse ne se supprime plus (message clair, avant la cascade).
CREATE FUNCTION majordhome.quotes_refus_suppression_repondu() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM majordhome.quote_accords a WHERE a.quote_id = OLD.id AND a.reponse IS NOT NULL) THEN
    RAISE EXCEPTION 'devis_avec_reponse' USING HINT = 'Ce devis porte la réponse du client : il ne se supprime pas.';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION majordhome.quotes_refus_suppression_repondu() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER quotes_refus_suppression_repondu
  BEFORE DELETE ON majordhome.quotes
  FOR EACH ROW EXECUTE FUNCTION majordhome.quotes_refus_suppression_repondu();

-- ── Vues de lecture (security_invoker : la RLS de la table s'applique) ──────
-- Liste : sans l'image de la signature, l'adresse IP, le navigateur ni la photo.
CREATE VIEW public.majordhome_quote_accords WITH (security_invoker = true) AS
  SELECT quote_id, org_id, envoi_id, envoi_at, envoi_par, canal, sent_to, sent_count, opened_at, pdf_path,
         total_ttc_centimes, lien_exp, reponse, repondu_at, signataire_nom, motif_refus, origine, origine_motif,
         origine_commentaire, repondu_par, accord_pdf_path, created_at, updated_at
    FROM majordhome.quote_accords;

-- Détail : tout, pour la fenêtre du devis.
CREATE VIEW public.majordhome_quote_accord_detail WITH (security_invoker = true) AS
  SELECT quote_id, org_id, envoi_id, envoi_at, envoi_par, canal, sent_to, sent_count, opened_at, pdf_path, pdf_sha256,
         photo, total_ttc_centimes, lien_exp, reponse, repondu_at, signataire_nom, signature_png, motif_refus, origine,
         origine_motif, origine_commentaire, repondu_par, ip, user_agent, accord_pdf_path, created_at, updated_at
    FROM majordhome.quote_accords;

REVOKE ALL ON public.majordhome_quote_accords FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.majordhome_quote_accord_detail FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.majordhome_quote_accords TO authenticated, service_role;
GRANT SELECT ON public.majordhome_quote_accord_detail TO authenticated, service_role;

-- ── Effet d'un devis sur sa carte SAV (interne) ─────────────────────────────
-- `p_effet` = { devisStatus, workflow } calculé par l'edge avec effetDevisSurCarte (savDevis.js,
-- seule définition de la règle). La base revérifie sous verrou que la carte est ENCORE dans un
-- statut d'attente : une carte planifiée, réalisée ou annulée ne change jamais de colonne.
CREATE FUNCTION majordhome.quote_accord_effet_carte(p_intervention_id uuid, p_effet jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
DECLARE
  v_devis    text := NULLIF(p_effet ->> 'devisStatus', '');
  v_workflow text := NULLIF(p_effet ->> 'workflow', '');
  v_actuel   text;
BEGIN
  IF p_intervention_id IS NULL OR p_effet IS NULL OR jsonb_typeof(p_effet) <> 'object' THEN
    RETURN;
  END IF;
  SELECT i.workflow_status INTO v_actuel
    FROM majordhome.interventions i WHERE i.id = p_intervention_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_devis IN ('envoye', 'accepte', 'refuse') THEN
    UPDATE majordhome.interventions SET devis_status = v_devis
     WHERE id = p_intervention_id AND devis_status IS DISTINCT FROM v_devis;
  END IF;

  IF (v_workflow = 'devis_envoye' AND v_actuel = 'demande')
     OR (v_workflow = 'pieces_commandees' AND v_actuel IN ('demande', 'devis_envoye')) THEN
    UPDATE majordhome.interventions SET workflow_status = v_workflow WHERE id = p_intervention_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION majordhome.quote_accord_effet_carte(uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- ───────────────────────── RPC (service_role seul) ─────────────────────────

-- Tout ce dont l'edge a besoin pour un devis. NULL si le devis n'existe pas.
-- `p_marquer_ouverture` : note la première ouverture du lien par le client (jamais après une réponse).
-- Ni notes internes, ni prix d'achat : ils ne sortent pas de la base par cette fonction.
CREATE FUNCTION public.quote_accord_contexte(p_quote_id uuid, p_marquer_ouverture boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v jsonb;
BEGIN
  IF p_marquer_ouverture IS TRUE THEN
    UPDATE majordhome.quote_accords
       SET opened_at = now(), updated_at = now()
     WHERE quote_id = p_quote_id AND opened_at IS NULL AND reponse IS NULL AND envoi_id IS NOT NULL;
  END IF;

  SELECT jsonb_build_object(
    'devis', jsonb_build_object(
      'id', q.id, 'org_id', q.org_id, 'quote_number', q.quote_number, 'status', q.status, 'subject', q.subject,
      'validity_date', q.validity_date, 'total_ttc', q.total_ttc, 'intervention_id', q.intervention_id,
      'client_id', q.client_id, 'lead_id', q.lead_id, 'pennylane_quote_id', q.pennylane_quote_id),
    'lignes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('line_type', ql.line_type, 'unit_price_ht', ql.unit_price_ht) ORDER BY ql.sort_order)
        FROM majordhome.quote_lines ql WHERE ql.quote_id = q.id), '[]'::jsonb),
    'client', CASE WHEN cl.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', cl.id, 'nom', cl.display_name, 'email', NULLIF(btrim(cl.email), '')) END,
    'carte', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', i.id, 'workflow_status', i.workflow_status, 'devis_status', i.devis_status) END,
    'settings', COALESCE(o.settings, '{}'::jsonb),
    'accord', CASE WHEN a.quote_id IS NULL THEN NULL ELSE to_jsonb(a) END
  ) INTO v
    FROM majordhome.quotes q
    JOIN core.organizations o ON o.id = q.org_id
    LEFT JOIN majordhome.clients cl ON cl.id = q.client_id
    LEFT JOIN majordhome.interventions i ON i.id = q.intervention_id
    LEFT JOIN majordhome.quote_accords a ON a.quote_id = q.id
   WHERE q.id = p_quote_id;

  RETURN v;
END;
$$;

-- Note l'envoi d'un devis (e-mail parti ou lien copié). `p_envoi` =
-- { envoi_id, canal, sent_to, pdf_path, pdf_sha256, photo, total_ttc_centimes, lien_exp, effet_carte }.
-- Empreinte de ce que le client lit : objet, validité, commentaire, conditions, remise, total et
-- lignes dans l'ordre. Prise à l'envoi, recalculée à la réponse : un devis modifié sans être renvoyé
-- (même à total égal) ne s'accepte pas par l'ancien lien. Ni prix d'achat ni note interne n'y entrent.
-- L'id des lignes n'y entre pas non plus : l'écran supprime et recrée les lignes à chaque enregistrement.
CREATE FUNCTION majordhome.quote_accord_empreinte(p_quote_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = majordhome, public
AS $$
  SELECT md5(
    (SELECT concat_ws(chr(31), COALESCE(q.subject, ''), COALESCE(q.validity_date::text, ''), COALESCE(q.commentaire, ''),
                      COALESCE(q.conditions, ''), COALESCE(q.global_discount_percent, 0)::text, COALESCE(q.total_ttc, 0)::text)
       FROM majordhome.quotes q WHERE q.id = p_quote_id)
    || chr(30) ||
    COALESCE((SELECT string_agg(concat_ws(chr(31), l.sort_order::text, l.line_type, l.designation, COALESCE(l.description, ''),
                                          COALESCE(l.reference, ''), l.quantity::text, l.unit, l.unit_price_ht::text, l.tva_rate::text,
                                          l.discount_percent::text, l.hide_prices::text, l.show_specs::text,
                                          array_to_string(l.caracteristiques, chr(29))),
                                chr(30) ORDER BY l.sort_order, l.line_type, l.designation, l.quantity, l.unit_price_ht)
                FROM majordhome.quote_lines l WHERE l.quote_id = p_quote_id), ''));
$$;
REVOKE ALL ON FUNCTION majordhome.quote_accord_empreinte(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.quote_accord_envoyer(p_quote_id uuid, p_envoi jsonb, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_quote   majordhome.quotes%ROWTYPE;
  v_reponse text;
  v_total   bigint;
  v_envoi   uuid;
  v_canal   text := p_envoi ->> 'canal';
  v_sha     text := p_envoi ->> 'pdf_sha256';
  v_path    text := p_envoi ->> 'pdf_path';
BEGIN
  IF p_quote_id IS NULL OR p_envoi IS NULL OR jsonb_typeof(p_envoi) <> 'object' OR p_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  BEGIN
    v_envoi := (p_envoi ->> 'envoi_id')::uuid;
    v_total := (p_envoi ->> 'total_ttc_centimes')::bigint;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END;
  IF v_envoi IS NULL OR v_total IS NULL OR (v_canal IN ('email', 'lien')) IS NOT TRUE
     OR (v_sha ~ '^[0-9a-f]{64}$') IS NOT TRUE OR COALESCE(v_path, '') = ''
     OR jsonb_typeof(p_envoi -> 'photo') IS DISTINCT FROM 'object'
     OR (p_envoi ->> 'lien_exp') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;

  SELECT * INTO v_quote FROM majordhome.quotes WHERE id = p_quote_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'devis_inconnu');
  END IF;
  -- Le PDF de l'envoi est rangé sous le dossier de l'organisation du devis, nulle part ailleurs.
  IF (v_path = v_quote.org_id::text || '/envois/' || v_quote.id::text || '/' || v_envoi::text || '.pdf') IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;

  SELECT a.reponse INTO v_reponse FROM majordhome.quote_accords a WHERE a.quote_id = p_quote_id FOR UPDATE;
  IF v_reponse IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'deja_repondu');
  END IF;
  IF (v_total = round(COALESCE(v_quote.total_ttc, 0) * 100)::bigint) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'photo_incoherente');
  END IF;

  INSERT INTO majordhome.quote_accords AS a
    (quote_id, org_id, envoi_id, envoi_at, envoi_par, canal, sent_to, sent_count, opened_at, pdf_path, pdf_sha256,
     photo, total_ttc_centimes, contenu_md5, lien_exp)
  VALUES
    (p_quote_id, v_quote.org_id, v_envoi, now(), p_user_id, v_canal, NULLIF(btrim(p_envoi ->> 'sent_to'), ''), 1, NULL,
     v_path, v_sha, p_envoi -> 'photo', v_total, majordhome.quote_accord_empreinte(p_quote_id), (p_envoi ->> 'lien_exp')::bigint)
  ON CONFLICT (quote_id) DO UPDATE SET
    envoi_id = EXCLUDED.envoi_id, envoi_at = EXCLUDED.envoi_at, envoi_par = EXCLUDED.envoi_par, canal = EXCLUDED.canal,
    sent_to = EXCLUDED.sent_to, sent_count = a.sent_count + 1, opened_at = NULL, pdf_path = EXCLUDED.pdf_path,
    pdf_sha256 = EXCLUDED.pdf_sha256, photo = EXCLUDED.photo, total_ttc_centimes = EXCLUDED.total_ttc_centimes,
    contenu_md5 = EXCLUDED.contenu_md5, lien_exp = EXCLUDED.lien_exp, updated_at = now();

  -- Un devis déjà accepté ou refusé autrement garde son statut : seul un brouillon ou un devis envoyé bouge.
  UPDATE majordhome.quotes SET status = 'envoye', sent_at = now(), updated_at = now()
   WHERE id = p_quote_id AND status IN ('brouillon', 'envoye');

  PERFORM majordhome.quote_accord_effet_carte(v_quote.intervention_id, p_envoi -> 'effet_carte');

  RETURN jsonb_build_object('ok', true, 'envoi_id', v_envoi);
END;
$$;

-- Écrit la réponse d'un devis, son statut et l'effet sur la carte (commun au client et au bureau).
CREATE FUNCTION majordhome.quote_accord_ecrire_reponse(p_quote majordhome.quotes, p_reponse text, p_effet jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = majordhome, public
AS $$
BEGIN
  IF p_reponse = 'accepte' THEN
    UPDATE majordhome.quotes SET status = 'accepte', accepted_at = now(), updated_at = now() WHERE id = p_quote.id;
  ELSE
    UPDATE majordhome.quotes SET status = 'refuse', refused_at = now(), updated_at = now() WHERE id = p_quote.id;
  END IF;
  PERFORM majordhome.quote_accord_effet_carte(p_quote.intervention_id, p_effet);
END;
$$;

REVOKE ALL ON FUNCTION majordhome.quote_accord_ecrire_reponse(majordhome.quotes, text, jsonb) FROM PUBLIC, anon, authenticated;

-- Réponse du client en ligne. `p_reponse` =
-- { envoi_id, reponse, signataire_nom, signature_png, motif, ip, user_agent, effet_carte }.
CREATE FUNCTION public.quote_accord_repondre(p_quote_id uuid, p_reponse jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_quote  majordhome.quotes%ROWTYPE;
  v_accord majordhome.quote_accords%ROWTYPE;
  v_choix  text := p_reponse ->> 'reponse';
  v_nom    text := NULLIF(btrim(p_reponse ->> 'signataire_nom'), '');
  v_sig    text := NULLIF(p_reponse ->> 'signature_png', '');
  v_at     timestamptz := now();
BEGIN
  IF p_quote_id IS NULL OR p_reponse IS NULL OR jsonb_typeof(p_reponse) <> 'object'
     OR (v_choix IN ('accepte', 'refuse')) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'reponse_requise');
  END IF;

  SELECT * INTO v_quote FROM majordhome.quotes WHERE id = p_quote_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'devis_inconnu');
  END IF;
  SELECT * INTO v_accord FROM majordhome.quote_accords WHERE quote_id = p_quote_id FOR UPDATE;
  IF NOT FOUND OR v_accord.envoi_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'devis_modifie');
  END IF;
  IF v_accord.reponse IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'deja_repondu');
  END IF;
  -- Devis déjà accepté ou refusé autrement (à la main, avant ce parcours) : plus de réponse en ligne.
  IF v_quote.status IN ('accepte', 'refuse') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'deja_repondu');
  END IF;
  -- Le client répond à la version qu'il a lue : renvoyé ou modifié depuis (total ou contenu) ⇒ refus.
  IF (v_accord.envoi_id::text = (p_reponse ->> 'envoi_id')) IS NOT TRUE
     OR (v_accord.total_ttc_centimes = round(COALESCE(v_quote.total_ttc, 0) * 100)::bigint) IS NOT TRUE
     OR (v_accord.contenu_md5 = majordhome.quote_accord_empreinte(p_quote_id)) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'devis_modifie');
  END IF;
  IF (v_accord.lien_exp >= extract(epoch FROM v_at)::bigint) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'devis_expire');
  END IF;
  IF v_choix = 'accepte' THEN
    IF v_nom IS NULL OR char_length(v_nom) > 120 THEN
      RETURN jsonb_build_object('ok', false, 'code', 'nom_requis');
    END IF;
    IF v_sig IS NULL OR v_sig NOT LIKE 'data:image/png;base64,%' OR char_length(v_sig) > 400000 THEN
      RETURN jsonb_build_object('ok', false, 'code', 'signature_requise');
    END IF;
  END IF;

  UPDATE majordhome.quote_accords SET
    reponse = v_choix, repondu_at = v_at, origine = 'client_en_ligne',
    signataire_nom = CASE WHEN v_choix = 'accepte' THEN v_nom END,
    signature_png = CASE WHEN v_choix = 'accepte' THEN v_sig END,
    motif_refus = CASE WHEN v_choix = 'refuse' THEN left(NULLIF(btrim(p_reponse ->> 'motif'), ''), 500) END,
    ip = left(NULLIF(p_reponse ->> 'ip', ''), 45),
    user_agent = left(NULLIF(p_reponse ->> 'user_agent', ''), 300),
    updated_at = v_at
  WHERE quote_id = p_quote_id;

  PERFORM majordhome.quote_accord_ecrire_reponse(v_quote, v_choix, p_reponse -> 'effet_carte');

  RETURN jsonb_build_object('ok', true, 'reponse', v_choix, 'repondu_at', v_at);
END;
$$;

-- Accord ou refus reçu autrement qu'en ligne (téléphone, papier signé, e-mail), noté par le bureau.
-- `p_note` = { reponse, motif, commentaire, effet_carte }. Jamais de signature : ce n'est pas celle du client.
CREATE FUNCTION public.quote_accord_noter(p_quote_id uuid, p_note jsonb, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_quote   majordhome.quotes%ROWTYPE;
  v_reponse text;
  v_choix   text := p_note ->> 'reponse';
  v_motif   text := p_note ->> 'motif';
  v_comm    text := left(NULLIF(btrim(p_note ->> 'commentaire'), ''), 500);
  v_at      timestamptz := now();
BEGIN
  IF p_quote_id IS NULL OR p_user_id IS NULL OR p_note IS NULL OR jsonb_typeof(p_note) <> 'object'
     OR (v_choix IN ('accepte', 'refuse')) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'reponse_requise');
  END IF;
  IF (v_motif IN ('telephone', 'papier', 'email', 'autre')) IS NOT TRUE OR (v_motif = 'autre' AND v_comm IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'motif_requis');
  END IF;

  SELECT * INTO v_quote FROM majordhome.quotes WHERE id = p_quote_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'devis_inconnu');
  END IF;
  SELECT a.reponse INTO v_reponse FROM majordhome.quote_accords a WHERE a.quote_id = p_quote_id FOR UPDATE;
  -- Réponse déjà enregistrée, ou devis déjà accepté / refusé à la main avant ce parcours : rien à noter.
  IF v_reponse IS NOT NULL OR v_quote.status IN ('accepte', 'refuse') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'deja_repondu');
  END IF;

  INSERT INTO majordhome.quote_accords
    (quote_id, org_id, reponse, repondu_at, origine, origine_motif, origine_commentaire, repondu_par)
  VALUES
    (p_quote_id, v_quote.org_id, v_choix, v_at, 'bureau', v_motif, v_comm, p_user_id)
  ON CONFLICT (quote_id) DO UPDATE SET
    reponse = EXCLUDED.reponse, repondu_at = EXCLUDED.repondu_at, origine = EXCLUDED.origine,
    origine_motif = EXCLUDED.origine_motif, origine_commentaire = EXCLUDED.origine_commentaire,
    repondu_par = EXCLUDED.repondu_par, updated_at = v_at;

  PERFORM majordhome.quote_accord_ecrire_reponse(v_quote, v_choix, p_note -> 'effet_carte');

  RETURN jsonb_build_object('ok', true, 'reponse', v_choix, 'repondu_at', v_at);
END;
$$;

-- Chemin du document « Devis accepté » archivé (tranche 2) : sous le dossier de l'organisation du devis.
CREATE FUNCTION public.quote_accord_archiver(p_quote_id uuid, p_path text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_org uuid;
BEGIN
  SELECT a.org_id INTO v_org FROM majordhome.quote_accords a
   WHERE a.quote_id = p_quote_id AND a.reponse IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'devis_inconnu');
  END IF;
  IF (p_path LIKE v_org::text || '/accords/' || p_quote_id::text || '/%') IS NOT TRUE OR p_path LIKE '%..%' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'parametres_invalides');
  END IF;
  UPDATE majordhome.quote_accords SET accord_pdf_path = p_path, updated_at = now() WHERE quote_id = p_quote_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Charte : PUBLIC est obligatoire dans le REVOKE (sinon anon garde EXECUTE par héritage).
REVOKE ALL ON FUNCTION public.quote_accord_contexte(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.quote_accord_envoyer(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.quote_accord_repondre(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.quote_accord_noter(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.quote_accord_archiver(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_accord_contexte(uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.quote_accord_envoyer(uuid, jsonb, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.quote_accord_repondre(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.quote_accord_noter(uuid, jsonb, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.quote_accord_archiver(uuid, text) TO service_role;

-- Le PDF d'un envoi fait preuve : depuis l'application il se dépose une fois (chemin neuf à chaque envoi),
-- il ne se remplace ni ne se supprime. Règles RESTRICTIVES : elles ne changent rien aux autres objets du
-- compartiment (PDF courant du devis `${org}/${devis}.pdf`). service_role n'est pas concerné.
DROP POLICY IF EXISTS quotes_envois_no_update ON storage.objects;
CREATE POLICY quotes_envois_no_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated, anon
  USING (NOT (bucket_id = 'quotes' AND (storage.foldername(name))[2] = 'envois'))
  WITH CHECK (NOT (bucket_id = 'quotes' AND (storage.foldername(name))[2] = 'envois'));
DROP POLICY IF EXISTS quotes_envois_no_delete ON storage.objects;
CREATE POLICY quotes_envois_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated, anon
  USING (NOT (bucket_id = 'quotes' AND (storage.foldername(name))[2] = 'envois'));

-- ============================================================================
-- 20261204_3 — Fusion de deux fiches client
-- ============================================================================
-- Cadrage : docs/superpowers/specs/2026-12-04-fusion-fiches-clients-design.md
-- Plan    : docs/superpowers/plans/2026-12-04-fusion-fiches-clients-tranche-1.md
--
-- Depuis une fiche (celle qui RESTE), un administrateur absorbe une autre fiche de la même organisation.
-- Règles (décisions d'Eric, 2026-12-04) :
--   - la fiche qui reste garde ses valeurs, n'hérite que de ce qui lui manque ; ce qui ne trouve pas de place
--     (autre nom, troisième téléphone, autre adresse) est écrit dans ses notes internes ;
--   - tout ce qui pointe sur la fiche absorbée (ou sur son projet) la suit ;
--   - la fiche absorbée n'est jamais supprimée : archivée, marquée `merged_into`, privée de son e-mail et de ses
--     téléphones (ils sont dans l'instantané) pour qu'aucun rapprochement automatique ne retombe sur elle ;
--   - instantané complet dans majordhome.dedup_merge_history ;
--   - UNE définition : l'aperçu (client_merge_preview) et la fusion (client_merge) appellent les mêmes fonctions
--     internes (cibles, calcul, refus). Rien n'est recalculé à l'écran.
--
-- Sécurité : fonctions publiques SECURITY DEFINER, auth.uid() nul refusé en première instruction, garde POSITIVE
-- (administrateur ACTIF de l'organisation des deux fiches, organisation dérivée des fiches, jamais reçue),
-- REVOKE PUBLIC / anon. `merged_into` ne s'écrit que par la fusion (trigger de garde) : la vue majordhome_clients
-- est modifiable par tout membre.
--
-- Codes d'erreur (message de l'exception) : unauthenticated, org_admin_required, autre_organisation (42501) ;
-- paire_invalide (22023) ; fiche_introuvable (P0002) ; refus métier (P0001) : survivant_archive, deja_fusionnee,
-- deux_contrats, pennylane_deux_clients, deux_comptes_portail, rapport_sav_archive, facture_emise, fk_inconnue ;
-- fiche_fusionnee_garde (42501, trigger).

-- Base partagée : la pose de colonnes sur `clients` demande un verrou exclusif ; mieux vaut échouer et rejouer
-- que faire attendre toutes les requêtes de l'instance derrière une longue lecture.
SET lock_timeout = '3s';

-- ----------------------------------------------------------------------------
-- 1. Marqueur de fusion sur la fiche
-- ----------------------------------------------------------------------------
ALTER TABLE majordhome.clients
  ADD COLUMN merged_into uuid REFERENCES majordhome.clients(id) ON DELETE SET NULL,
  ADD COLUMN merged_at   timestamptz;

COMMENT ON COLUMN majordhome.clients.merged_into IS 'Fiche dans laquelle celle-ci a été fusionnée (écrit par client_merge seulement). Une fiche fusionnée est archivée et ne se désarchive pas.';
COMMENT ON COLUMN majordhome.clients.merged_at IS 'Date de la fusion (écrit par client_merge seulement).';

CREATE INDEX clients_merged_into_idx ON majordhome.clients (merged_into) WHERE merged_into IS NOT NULL;

-- Garde : la table et la vue sont modifiables par tout membre. Le marqueur ne s'écrit que par une fonction du
-- propriétaire (client_merge) ou par le rôle de service ; une fiche fusionnée ne se désarchive pas.
-- PAS SECURITY DEFINER : la fonction doit lire le vrai current_user (authenticated par la vue, postgres dans
-- une fonction SECURITY DEFINER). Liste POSITIVE des rôles admis : tout autre rôle est tenu par la garde.
CREATE OR REPLACE FUNCTION majordhome.clients_garde_fusion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'majordhome', 'public', 'pg_temp'
AS $function$
BEGIN
  IF current_user IN ('postgres', 'service_role', 'supabase_admin') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.merged_into IS NOT NULL OR NEW.merged_at IS NOT NULL THEN
      RAISE EXCEPTION 'fiche_fusionnee_garde' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.merged_into IS DISTINCT FROM OLD.merged_into
     OR NEW.merged_at IS DISTINCT FROM OLD.merged_at
     OR (OLD.merged_into IS NOT NULL AND NEW.is_archived IS NOT TRUE) THEN
    RAISE EXCEPTION 'fiche_fusionnee_garde' USING ERRCODE = '42501';
  END IF;
  -- Une fiche fusionnée n'a plus ni e-mail ni téléphone (ils sont dans l'instantané) : les lui rendre la
  -- remettrait à portée des rapprochements automatiques (find_or_create_client ne regarde pas l'archivage).
  IF OLD.merged_into IS NOT NULL
     AND (btrim(COALESCE(NEW.email, '')) <> '' OR btrim(COALESCE(NEW.phone, '')) <> ''
          OR btrim(COALESCE(NEW.phone_secondary, '')) <> '') THEN
    RAISE EXCEPTION 'fiche_fusionnee_garde' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION majordhome.clients_garde_fusion() FROM PUBLIC, anon;

CREATE TRIGGER trg_clients_garde_fusion
  BEFORE INSERT OR UPDATE ON majordhome.clients
  FOR EACH ROW EXECUTE FUNCTION majordhome.clients_garde_fusion();

-- ----------------------------------------------------------------------------
-- 2. Vue publique : merged_into, merged_at en fin de liste
-- ----------------------------------------------------------------------------
-- Définition de la production au 2026-12-04 (pg_get_viewdef), recopiée telle quelle. CREATE OR REPLACE VIEW
-- n'accepte un ajout qu'en FIN de liste : les deux colonnes suivent donc `recherche`, qui n'est plus la dernière.
-- Aucun GRANT réémis : la vue garde ses droits.
CREATE OR REPLACE VIEW public.majordhome_clients
WITH (security_invoker = true) AS
 SELECT id,
    project_id,
    org_id,
    first_name,
    last_name,
    display_name,
    company_name,
    email,
    phone,
    phone_secondary,
    address,
    address_complement,
    postal_code,
    city,
    country,
    housing_type,
    surface,
    floor_count,
    construction_year,
    dpe_number,
    dpe_rating,
    access_instructions,
    lead_source,
    tags,
    is_reliable,
    import_source,
    notes,
    internal_notes,
    created_by,
    created_at,
    updated_at,
    is_archived,
    archived_at,
    client_category,
    client_number,
    siren,
    latitude,
    longitude,
    geocoded_at,
    is_web_draft,
    owner_client_id,
    mail_optin,
    sms_optin,
    email_unsubscribed_at,
    email_unsubscribe_reason,
    auth_user_id,
    pennylane_account_number,
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM majordhome.contracts ct
              WHERE ct.client_id = c.id AND ct.status = 'active'::majordhome.contract_status)) THEN true
            ELSE false
        END AS has_active_contract,
    external_ref,
    lower(public.unaccent(concat_ws(' '::text, display_name, city))) AS recherche,
    merged_into,
    merged_at
   FROM majordhome.clients c
  WHERE is_web_draft IS NOT TRUE;

REVOKE ALL ON public.majordhome_clients FROM PUBLIC, anon;

-- ----------------------------------------------------------------------------
-- 3. Historique des fusions : lecture d'administrateur, écriture par la fusion seule
-- ----------------------------------------------------------------------------
-- La table date de la campagne de mai 2026 (29 lignes). Elle laissait tout membre écrire et supprimer.
ALTER TABLE majordhome.dedup_merge_history ADD COLUMN canonical_before jsonb;
COMMENT ON COLUMN majordhome.dedup_merge_history.canonical_before IS 'Fiche qui reste, telle qu''elle était avant la fusion (absent des fusions de mai 2026).';
COMMENT ON TABLE majordhome.dedup_merge_history IS 'Instantané de chaque fusion de fiches client (fiche absorbée entière, fiche qui reste avant fusion, lignes déplacées). Écrit par client_merge seulement ; lu par un administrateur de l''organisation.';

ALTER TABLE majordhome.dedup_merge_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dedup_merge_history_org_members ON majordhome.dedup_merge_history;
CREATE POLICY dedup_merge_history_select_org_admin ON majordhome.dedup_merge_history
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM core.organization_members m
     WHERE m.org_id = dedup_merge_history.org_id
       AND m.user_id = auth.uid()
       AND m.status = 'active'
       AND m.role = 'org_admin'
  ));

REVOKE ALL ON majordhome.dedup_merge_history FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON majordhome.dedup_merge_history FROM authenticated;

-- ----------------------------------------------------------------------------
-- 4. Ce qui pointe sur une fiche ou sur son projet : la seule liste
-- ----------------------------------------------------------------------------
-- `cle` : la colonne porte l'identifiant de la FICHE ('client') ou celui de son PROJET ('project').
-- `mode` : 'deplacer' = la ligne suit la fiche qui reste ; 'laisser' = elle reste où elle est (trace, ou donnée
-- propre à la fiche absorbée). Toute clé étrangère vers majordhome.clients, et toute clé d'une table majordhome
-- vers core.projects, doit figurer ici : sinon client_merge refuse (`fk_inconnue`). Une table ajoutée plus tard
-- n'est donc jamais oubliée en silence.
CREATE OR REPLACE FUNCTION majordhome.client_merge_cibles()
RETURNS TABLE(tbl text, col text, cle text, mode text)
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  VALUES
    ('contracts',             'client_id',           'client',  'deplacer'),
    ('appointments',          'client_id',           'client',  'deplacer'),
    ('leads',                 'client_id',           'client',  'deplacer'),
    ('chantiers',             'client_id',           'client',  'deplacer'),
    ('quotes',                'client_id',           'client',  'deplacer'),
    ('invoices',              'client_id',           'client',  'deplacer'),
    ('interventions',         'client_id',           'client',  'deplacer'),
    ('certificats',           'client_id',           'client',  'deplacer'),
    ('client_activities',     'client_id',           'client',  'deplacer'),
    ('mailing_logs',          'client_id',           'client',  'deplacer'),
    ('sms_logs',              'client_id',           'client',  'deplacer'),
    ('pellets_orders',        'client_id',           'client',  'deplacer'),
    ('agent_verifications',   'client_id',           'client',  'deplacer'),
    ('rag_documents',         'client_id',           'client',  'deplacer'),
    ('rag_passages',          'client_id',           'client',  'deplacer'),
    ('pv_dossiers',           'client_id',           'client',  'deplacer'),
    ('pv_simulations',        'client_id',           'client',  'deplacer'),
    ('thermal_studies',       'client_id',           'client',  'deplacer'),
    ('voice_memos',           'client_id',           'client',  'deplacer'),
    ('webshop_orders',        'client_id',           'client',  'deplacer'),
    ('campaign_inscriptions', 'client_id',           'client',  'deplacer'),
    ('parrainage_leads',      'parrain_id',          'client',  'deplacer'),
    ('prospects',             'converted_client_id', 'client',  'deplacer'),
    ('clients',               'owner_client_id',     'client',  'deplacer'),
    ('clients',               'parrain_id',          'client',  'deplacer'),
    ('clients',               'merged_into',         'client',  'deplacer'),
    ('client_dpe',            'client_id',           'client',  'laisser'),
    ('dpe_report_accesses',   'client_id',           'client',  'laisser'),
    ('dedup_candidates',      'canonical_client_id', 'client',  'laisser'),
    ('dedup_candidates',      'duplicate_client_id', 'client',  'laisser'),
    ('equipments',            'project_id',          'project', 'deplacer'),
    ('interventions',         'project_id',          'project', 'deplacer'),
    ('leads',                 'project_id',          'project', 'deplacer'),
    ('conversations',         'project_id',          'project', 'deplacer'),
    ('home_details',          'project_id',          'project', 'deplacer'),
    ('service_requests',      'project_id',          'project', 'deplacer'),
    ('project_access',        'project_id',          'project', 'deplacer'),
    ('clients',               'project_id',          'project', 'laisser')
$function$;

REVOKE ALL ON FUNCTION majordhome.client_merge_cibles() FROM PUBLIC, anon, authenticated;

-- Clés étrangères que la liste ne connaît pas (vide = tout est connu).
CREATE OR REPLACE FUNCTION majordhome.client_merge_fk_inconnues()
RETURNS text[]
LANGUAGE sql
STABLE
SET search_path TO 'majordhome', 'public', 'core', 'pg_temp'
AS $function$
  SELECT COALESCE(array_agg(n.nspname || '.' || r.relname || '.' || a.attname ORDER BY 1), '{}'::text[])
    FROM pg_constraint c
    JOIN pg_class r      ON r.oid = c.conrelid
    JOIN pg_namespace n  ON n.oid = r.relnamespace
    JOIN pg_attribute a  ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
   WHERE c.contype = 'f'
     AND (c.confrelid = 'majordhome.clients'::regclass
          OR (c.confrelid = 'core.projects'::regclass AND n.nspname = 'majordhome'))
     AND NOT EXISTS (
       SELECT 1 FROM majordhome.client_merge_cibles() t
        WHERE n.nspname = 'majordhome'
          AND t.tbl = r.relname
          AND t.col = a.attname
          AND t.cle = CASE WHEN c.confrelid = 'majordhome.clients'::regclass THEN 'client' ELSE 'project' END)
$function$;

REVOKE ALL ON FUNCTION majordhome.client_merge_fk_inconnues() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. Sort de chaque champ : ce que la fiche qui reste reçoit de la fiche absorbée
-- ----------------------------------------------------------------------------
-- Comparaison sans casse ni accent, espaces de bord ignorés.
CREATE OR REPLACE FUNCTION majordhome.client_merge_norm(p text)
RETURNS text LANGUAGE sql STABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$ SELECT lower(public.unaccent(btrim(COALESCE(p, '')))) $function$;

-- Clé d'un téléphone : ses 9 derniers chiffres (« 06 12… », « +33 6 12… », « 612… » ne font qu'un).
-- Moins de 9 chiffres, ou plus de 13 (deux numéros dans le même champ) : comparé tel qu'il est écrit.
CREATE OR REPLACE FUNCTION majordhome.client_merge_tel(p text)
RETURNS text LANGUAGE sql IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN btrim(COALESCE(p, '')) = '' THEN NULL
    WHEN length(regexp_replace(p, '[^0-9]', '', 'g')) BETWEEN 9 AND 13 THEN right(regexp_replace(p, '[^0-9]', '', 'g'), 9)
    ELSE lower(btrim(p))
  END
$function$;

REVOKE ALL ON FUNCTION majordhome.client_merge_norm(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION majordhome.client_merge_tel(text) FROM PUBLIC, anon, authenticated;

-- Rend { patch, non_repris, note } :
--   patch      : colonnes de la fiche qui reste dont la valeur CHANGE (une clé présente à null = mise à null) ;
--   non_repris : valeurs d'identité de la fiche absorbée qui n'ont pas trouvé de place ;
--   note       : ligne ajoutée aux notes internes (déjà comprise dans patch.internal_notes).
-- Jamais dans le patch : id, org_id, project_id, client_number, display_name, client_category, DPE, import,
-- coordonnées (le géocodage repart de lui-même si l'adresse change), marqueur de fusion, archivage.
CREATE OR REPLACE FUNCTION majordhome.client_merge_calcul(s majordhome.clients, a majordhome.clients)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO 'majordhome', 'public', 'pg_temp'
AS $function$
DECLARE
  js jsonb := to_jsonb(s);
  ja jsonb := to_jsonb(a);
  v_patch jsonb := '{}'::jsonb;
  v_non   jsonb := '[]'::jsonb;        -- dans l'ordre de la note
  v_tels_non text[] := '{}';
  v_col text;
  v_meme_nom boolean;
  v_meme_lieu boolean;
  v_principal text;
  v_cle_principal text;
  v_second text;
  v_vus text[] := '{}';
  v_tel text;
  v_k text;
  v_tags text[];
  v_notes text;
  v_int text;
  v_note text;
  v_bool boolean;
  v_adr_a text;
  v_libelles constant jsonb := jsonb_build_object(
    'last_name', 'Nom', 'first_name', 'Prénom', 'company_name', 'Société', 'email', 'E-mail', 'phone', 'Tél.',
    'adresse', 'Adresse', 'siren', 'SIREN', 'external_ref', 'Ancien n°', 'parrainage_code', 'Code de parrainage',
    'pennylane_account_number', 'Compte Pennylane');
BEGIN
  v_meme_nom := majordhome.client_merge_norm(s.last_name) = majordhome.client_merge_norm(a.last_name);

  -- Même lieu : l'adresse et le logement décrivent une maison. On ne les hérite qu'en bloc, et seulement quand
  -- RIEN ne contredit : ni le code postal, ni la ville (égaux, ou absents d'un côté), ni la rue (absente de la
  -- fiche qui reste, ou la même). Sinon une rue d'une ville serait accolée au code postal ou à la ville d'une
  -- autre, et le logement d'une maison décrirait l'autre.
  v_meme_lieu :=
    (btrim(COALESCE(s.postal_code, '')) = '' OR btrim(COALESCE(a.postal_code, '')) = ''
       OR btrim(s.postal_code) = btrim(a.postal_code))
    AND (majordhome.client_merge_norm(s.city) = '' OR majordhome.client_merge_norm(a.city) = ''
       OR majordhome.client_merge_norm(s.city) = majordhome.client_merge_norm(a.city))
    AND (btrim(COALESCE(s.address, '')) = ''
       OR majordhome.client_merge_norm(s.address) = majordhome.client_merge_norm(a.address));

  -- Champs hérités s'ils manquent (nul ou vide) à la fiche qui reste.
  FOREACH v_col IN ARRAY ARRAY['last_name', 'company_name', 'email', 'siren', 'external_ref', 'lead_source',
                               'pennylane_account_number'] LOOP
    IF btrim(COALESCE(js ->> v_col, '')) = '' AND btrim(COALESCE(ja ->> v_col, '')) <> '' THEN
      v_patch := v_patch || jsonb_build_object(v_col, ja -> v_col);
    END IF;
  END LOOP;
  IF v_meme_nom AND btrim(COALESCE(s.first_name, '')) = '' AND btrim(COALESCE(a.first_name, '')) <> '' THEN
    v_patch := v_patch || jsonb_build_object('first_name', a.first_name);
  END IF;
  IF v_meme_lieu THEN
    FOREACH v_col IN ARRAY ARRAY['address', 'address_complement', 'postal_code', 'city', 'housing_type', 'surface',
                                 'floor_count', 'construction_year', 'access_instructions'] LOOP
      IF btrim(COALESCE(js ->> v_col, '')) = '' AND btrim(COALESCE(ja ->> v_col, '')) <> '' THEN
        v_patch := v_patch || jsonb_build_object(v_col, ja -> v_col);
      END IF;
    END LOOP;
  END IF;

  -- Téléphones.
  IF btrim(COALESCE(s.phone, '')) <> '' THEN
    v_principal := s.phone;
  ELSIF btrim(COALESCE(a.phone, '')) <> '' THEN
    v_principal := a.phone;
    v_patch := v_patch || jsonb_build_object('phone', a.phone);
  END IF;
  v_cle_principal := majordhome.client_merge_tel(v_principal);
  FOREACH v_tel IN ARRAY ARRAY[s.phone_secondary, a.phone, a.phone_secondary] LOOP
    v_k := majordhome.client_merge_tel(v_tel);
    CONTINUE WHEN v_k IS NULL OR v_k IS NOT DISTINCT FROM v_cle_principal OR v_k = ANY (v_vus);
    v_vus := v_vus || v_k;
    IF v_second IS NULL THEN
      v_second := v_tel;
    ELSE
      v_tels_non := v_tels_non || btrim(v_tel);
    END IF;
  END LOOP;
  IF v_second IS NOT NULL AND btrim(COALESCE(s.phone_secondary, '')) = '' THEN
    v_patch := v_patch || jsonb_build_object('phone_secondary', v_second);
  END IF;

  -- Étiquettes : celles de la fiche qui reste, puis les nouvelles.
  SELECT array_agg(t ORDER BY ord) INTO v_tags FROM (
    SELECT DISTINCT ON (t) t, ord
      FROM unnest(COALESCE(s.tags, '{}'::text[]) || COALESCE(a.tags, '{}'::text[])) WITH ORDINALITY AS u(t, ord)
     WHERE btrim(COALESCE(t, '')) <> ''
     ORDER BY t, ord) x;
  IF EXISTS (SELECT 1 FROM unnest(COALESCE(a.tags, '{}'::text[])) t
              WHERE btrim(COALESCE(t, '')) <> '' AND NOT (t = ANY (COALESCE(s.tags, '{}'::text[])))) THEN
    v_patch := v_patch || jsonb_build_object('tags', to_jsonb(v_tags));
  END IF;

  -- Notes visibles par le client.
  IF btrim(COALESCE(a.notes, '')) <> '' AND a.notes IS DISTINCT FROM s.notes THEN
    v_notes := CASE WHEN btrim(COALESCE(s.notes, '')) = '' THEN a.notes
                    ELSE s.notes || E'\n\n[fusion ' || a.client_number || E']\n' || a.notes END;
    v_patch := v_patch || jsonb_build_object('notes', v_notes);
  END IF;

  -- Désinscriptions : le plus protecteur gagne.
  v_bool := COALESCE(s.mail_optin, true) AND COALESCE(a.mail_optin, true);
  IF v_bool IS DISTINCT FROM COALESCE(s.mail_optin, true) THEN v_patch := v_patch || jsonb_build_object('mail_optin', v_bool); END IF;
  v_bool := COALESCE(s.sms_optin, true) AND COALESCE(a.sms_optin, true);
  IF v_bool IS DISTINCT FROM COALESCE(s.sms_optin, true) THEN v_patch := v_patch || jsonb_build_object('sms_optin', v_bool); END IF;
  IF a.email_unsubscribed_at IS NOT NULL AND (s.email_unsubscribed_at IS NULL OR a.email_unsubscribed_at < s.email_unsubscribed_at) THEN
    v_patch := v_patch || jsonb_build_object('email_unsubscribed_at', a.email_unsubscribed_at,
                                             'email_unsubscribe_reason', a.email_unsubscribe_reason);
  END IF;

  -- Valeurs uniques : reprises si la fiche qui reste n'en a pas (libérées sur l'absorbée par client_merge).
  IF s.auth_user_id IS NULL AND a.auth_user_id IS NOT NULL THEN
    v_patch := v_patch || jsonb_build_object('auth_user_id', a.auth_user_id);
  END IF;
  IF s.parrainage_code IS NULL AND a.parrainage_code IS NOT NULL THEN
    v_patch := v_patch || jsonb_build_object('parrainage_code', a.parrainage_code);
  END IF;
  IF s.pellets_total_token IS NULL AND a.pellets_total_token IS NOT NULL THEN
    v_patch := v_patch || jsonb_build_object('pellets_total_token', a.pellets_total_token,
                                             'pellets_total_token_used_at', a.pellets_total_token_used_at,
                                             'pellets_total_inscrit_at', a.pellets_total_inscrit_at);
  END IF;

  -- Ce qui n'a pas trouvé de place, dans l'ordre de la note : nom, prénom, société, e-mail, téléphones, adresse,
  -- SIREN, ancien numéro, code de parrainage.
  FOREACH v_col IN ARRAY ARRAY['last_name', 'first_name', 'company_name', 'email'] LOOP
    IF btrim(COALESCE(ja ->> v_col, '')) <> ''
       AND majordhome.client_merge_norm(ja ->> v_col) <> majordhome.client_merge_norm(COALESCE(v_patch ->> v_col, js ->> v_col)) THEN
      v_non := v_non || jsonb_build_object('champ', v_col, 'valeur', btrim(ja ->> v_col));
    END IF;
  END LOOP;
  FOREACH v_tel IN ARRAY v_tels_non LOOP
    v_non := v_non || jsonb_build_object('champ', 'phone', 'valeur', v_tel);
  END LOOP;
  v_adr_a := NULLIF(concat_ws(' ', NULLIF(btrim(a.address), ''), NULLIF(btrim(a.postal_code), ''), NULLIF(btrim(a.city), '')), '');
  -- Adresse notée dès qu'un de ses éléments (rue, code postal, ville) n'est pas celui de la fiche finale.
  IF v_adr_a IS NOT NULL AND EXISTS (
       SELECT 1 FROM unnest(ARRAY['address', 'postal_code', 'city']) AS e(col)
        WHERE btrim(COALESCE(ja ->> e.col, '')) <> ''
          AND majordhome.client_merge_norm(ja ->> e.col) <> majordhome.client_merge_norm(COALESCE(v_patch ->> e.col, js ->> e.col))) THEN
    v_non := v_non || jsonb_build_object('champ', 'adresse', 'valeur', v_adr_a);
  END IF;
  FOREACH v_col IN ARRAY ARRAY['siren', 'external_ref', 'parrainage_code', 'pennylane_account_number'] LOOP
    IF btrim(COALESCE(ja ->> v_col, '')) <> ''
       AND majordhome.client_merge_norm(ja ->> v_col) <> majordhome.client_merge_norm(COALESCE(v_patch ->> v_col, js ->> v_col)) THEN
      v_non := v_non || jsonb_build_object('champ', v_col, 'valeur', btrim(ja ->> v_col));
    END IF;
  END LOOP;

  -- Note interne : toujours une ligne de marque, puis ce qui n'a pas trouvé de place.
  v_note := '[Fiche ' || a.client_number || ' fusionnée le ' || to_char(now() AT TIME ZONE 'Europe/Paris', 'DD/MM/YYYY') || ']';
  IF jsonb_array_length(v_non) > 0 THEN
    v_note := v_note || ' ' || (
      SELECT string_agg((v_libelles ->> (e.value ->> 'champ')) || ' : ' || (e.value ->> 'valeur'), ' · ' ORDER BY e.ord)
        FROM jsonb_array_elements(v_non) WITH ORDINALITY AS e(value, ord));
  END IF;
  v_int := CASE
    WHEN btrim(COALESCE(a.internal_notes, '')) = '' OR a.internal_notes IS NOT DISTINCT FROM s.internal_notes THEN s.internal_notes
    WHEN btrim(COALESCE(s.internal_notes, '')) = '' THEN a.internal_notes
    ELSE s.internal_notes || E'\n\n[fusion ' || a.client_number || E']\n' || a.internal_notes
  END;
  v_patch := v_patch || jsonb_build_object('internal_notes', concat_ws(E'\n\n', NULLIF(btrim(COALESCE(v_int, '')), ''), v_note));

  RETURN jsonb_build_object('patch', v_patch, 'non_repris', v_non, 'note', v_note);
END;
$function$;

REVOKE ALL ON FUNCTION majordhome.client_merge_calcul(majordhome.clients, majordhome.clients) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. Ce que porte une fiche (annoncé par l'aperçu)
-- ----------------------------------------------------------------------------
-- Les e-mails sont comptés en SQL dynamique : la table n'existe pas sur le cluster de répétition.
CREATE OR REPLACE FUNCTION majordhome.client_merge_comptes(c majordhome.clients)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO 'majordhome', 'public', 'pg_temp'
AS $function$
DECLARE
  v_emails bigint := 0;
BEGIN
  IF to_regclass('majordhome.mailing_logs') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM majordhome.mailing_logs WHERE client_id = $1' INTO v_emails USING c.id;
  END IF;
  RETURN jsonb_build_object(
    'contrats',      (SELECT count(*) FROM majordhome.contracts WHERE client_id = c.id),
    'contrat_actif', EXISTS (SELECT 1 FROM majordhome.contracts WHERE client_id = c.id AND status = 'active'),
    'equipements',   (SELECT count(*) FROM majordhome.equipments WHERE project_id = c.project_id),
    'interventions', (SELECT count(*) FROM majordhome.interventions
                       WHERE (client_id = c.id OR project_id = c.project_id) AND parent_id IS NULL),
    'rdv',           (SELECT count(*) FROM majordhome.appointments WHERE client_id = c.id),
    'rdv_a_venir',   (SELECT count(*) FROM majordhome.appointments
                       WHERE client_id = c.id AND scheduled_date >= current_date AND status IS DISTINCT FROM 'cancelled'),
    'projets',       (SELECT count(*) FROM majordhome.leads WHERE client_id = c.id AND is_deleted IS NOT TRUE),
    'chantiers',     (SELECT count(*) FROM majordhome.chantiers WHERE client_id = c.id),
    'devis',         (SELECT count(*) FROM majordhome.quotes WHERE client_id = c.id),
    'factures',      (SELECT count(*) FROM majordhome.invoices WHERE client_id = c.id),
    'certificats',   (SELECT count(*) FROM majordhome.certificats WHERE client_id = c.id),
    'emails',        v_emails,
    'sms',           (SELECT count(*) FROM majordhome.sms_logs WHERE client_id = c.id));
END;
$function$;

REVOKE ALL ON FUNCTION majordhome.client_merge_comptes(majordhome.clients) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 7. Ce que la fusion refuse (V1) : codes, dans l'ordre où ils sont rendus
-- ----------------------------------------------------------------------------
--   survivant_archive      la fiche qui reste est archivée (ou déjà fusionnée ailleurs)
--   deja_fusionnee         la fiche à absorber a déjà été fusionnée
--   deux_contrats          un contrat de chaque côté (une fiche = un contrat, quel que soit son statut)
--   pennylane_deux_clients deux clients Pennylane différents
--   deux_comptes_portail   deux comptes du portail client
--   rapport_sav_archive    un rapport d'intervention SAV archivé sous le projet de la fiche absorbée
--                          (son chemin de fichier est dérivé du projet par l'edge sav-report-send)
--   facture_emise          une facture émise par Majord'home : elle est figée (trigger invoices_guard_immutable)
--   fk_inconnue            une table référence les fiches sans figurer dans client_merge_cibles()
CREATE OR REPLACE FUNCTION majordhome.client_merge_refus(s majordhome.clients, a majordhome.clients)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SET search_path TO 'majordhome', 'public', 'core', 'pg_temp'
AS $function$
DECLARE
  v text[] := '{}'::text[];
  v_ps bigint;
  v_pa bigint;
BEGIN
  IF s.is_archived IS TRUE OR s.merged_into IS NOT NULL THEN
    v := array_append(v, 'survivant_archive');
  END IF;
  IF a.merged_into IS NOT NULL THEN
    v := array_append(v, 'deja_fusionnee');
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.contracts WHERE client_id = s.id)
     AND EXISTS (SELECT 1 FROM majordhome.contracts WHERE client_id = a.id) THEN
    v := array_append(v, 'deux_contrats');
  END IF;
  SELECT pennylane_id INTO v_ps FROM majordhome.pennylane_sync WHERE entity_type = 'client' AND local_id = s.id LIMIT 1;
  SELECT pennylane_id INTO v_pa FROM majordhome.pennylane_sync WHERE entity_type = 'client' AND local_id = a.id LIMIT 1;
  -- Deux liens vers deux clients Pennylane, ou deux comptes client (411) différents : ce sont deux clients.
  IF (v_ps IS NOT NULL AND v_pa IS NOT NULL AND v_ps <> v_pa)
     OR (btrim(COALESCE(s.pennylane_account_number, '')) <> '' AND btrim(COALESCE(a.pennylane_account_number, '')) <> ''
         AND majordhome.client_merge_norm(s.pennylane_account_number) <> majordhome.client_merge_norm(a.pennylane_account_number)) THEN
    v := array_append(v, 'pennylane_deux_clients');
  END IF;
  IF s.auth_user_id IS NOT NULL AND a.auth_user_id IS NOT NULL THEN
    v := array_append(v, 'deux_comptes_portail');
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.interventions i
              WHERE (i.client_id = a.id OR i.project_id = a.project_id) AND i.metadata ? 'rapport_sav') THEN
    v := array_append(v, 'rapport_sav_archive');
  END IF;
  IF EXISTS (SELECT 1 FROM majordhome.invoices f WHERE f.client_id = a.id AND f.status IS DISTINCT FROM 'draft') THEN
    v := array_append(v, 'facture_emise');
  END IF;
  IF array_length(majordhome.client_merge_fk_inconnues(), 1) IS NOT NULL THEN
    v := array_append(v, 'fk_inconnue');
  END IF;
  RETURN v;
END;
$function$;

REVOKE ALL ON FUNCTION majordhome.client_merge_refus(majordhome.clients, majordhome.clients) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 8. Garde commune à l'aperçu et à la fusion : qui appelle, quelles fiches
-- ----------------------------------------------------------------------------
-- Rend les deux fiches. `p_verrou` : les verrouille, dans l'ordre de leur identifiant (deux fusions croisées ne
-- s'attendent pas l'une l'autre). L'organisation est celle de la fiche qui reste, jamais une valeur reçue.
-- N'est appelée que par les deux fonctions publiques (SECURITY DEFINER) : aucun droit pour un membre.
CREATE OR REPLACE FUNCTION majordhome.client_merge_lire(p_survivor_id uuid, p_absorbed_id uuid, p_verrou boolean,
                                                        OUT s majordhome.clients, OUT a majordhome.clients)
RETURNS record
LANGUAGE plpgsql
SET search_path TO 'majordhome', 'public', 'core', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_ok boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;
  IF p_survivor_id IS NULL OR p_absorbed_id IS NULL OR p_survivor_id = p_absorbed_id THEN
    RAISE EXCEPTION 'paire_invalide' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM majordhome.clients c WHERE c.id = p_survivor_id;
  SELECT * INTO a FROM majordhome.clients c WHERE c.id = p_absorbed_id;
  IF s.id IS NULL OR a.id IS NULL THEN
    RAISE EXCEPTION 'fiche_introuvable' USING ERRCODE = 'P0002';
  END IF;
  -- Garde POSITIVE : administrateur ACTIF de l'organisation de la fiche qui reste.
  SELECT EXISTS (
    SELECT 1 FROM core.organization_members m
     WHERE m.org_id = s.org_id AND m.user_id = v_uid AND m.status = 'active' AND m.role = 'org_admin'
  ) INTO v_ok;
  IF v_ok IS NOT TRUE THEN
    RAISE EXCEPTION 'org_admin_required' USING ERRCODE = '42501';
  END IF;
  IF (a.org_id = s.org_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'autre_organisation' USING ERRCODE = '42501';
  END IF;
  -- Verrous pris APRÈS le contrôle des droits (un compte sans droit ne verrouille rien), puis relecture : ce
  -- sont les fiches lues sous verrou qui servent à la fusion.
  IF p_verrou THEN
    PERFORM 1 FROM majordhome.clients c WHERE c.id IN (p_survivor_id, p_absorbed_id) ORDER BY c.id FOR UPDATE;
    SELECT * INTO s FROM majordhome.clients c WHERE c.id = p_survivor_id;
    SELECT * INTO a FROM majordhome.clients c WHERE c.id = p_absorbed_id;
    IF s.id IS NULL OR a.id IS NULL THEN
      RAISE EXCEPTION 'fiche_introuvable' USING ERRCODE = 'P0002';
    END IF;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION majordhome.client_merge_lire(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 9. Clés uniques : ce qui ne peut pas suivre reste sur la fiche absorbée
-- ----------------------------------------------------------------------------
-- Rend la condition à ajouter au déplacement d'une colonne pour qu'aucune ligne ne heurte une clé unique de la
-- fiche qui reste (home_details : une ligne par projet ; project_access : une ligne par projet et par
-- utilisateur). La ligne laissée n'est pas perdue : la fiche absorbée n'est jamais supprimée, et le retour de la
-- fusion la compte dans `laissees`. Lu dans le catalogue : une clé unique ajoutée plus tard est couverte.
-- `t` = la table déplacée, `$1` = la fiche (ou le projet) qui reste.
CREATE OR REPLACE FUNCTION majordhome.client_merge_sauf(p_rel regclass, p_col text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT COALESCE(string_agg(
           format(' AND NOT EXISTS (SELECT 1 FROM %I.%I x WHERE x.%I = $1%s)', n.nspname, r.relname, p_col,
                  COALESCE((SELECT string_agg(format(' AND x.%I IS NOT DISTINCT FROM t.%I', o.attname, o.attname), '' ORDER BY k.ord)
                              FROM unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
                              JOIN pg_attribute o ON o.attrelid = i.indrelid AND o.attnum = k.attnum
                             WHERE o.attname <> p_col), '')),
           '' ORDER BY i.indexrelid), '')
    FROM pg_index i
    JOIN pg_class r     ON r.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = r.relnamespace
   WHERE i.indrelid = p_rel
     AND i.indisunique
     AND EXISTS (SELECT 1 FROM pg_attribute c
                  WHERE c.attrelid = i.indrelid AND c.attnum = ANY (i.indkey::int2[]) AND c.attname = p_col)
$function$;

REVOKE ALL ON FUNCTION majordhome.client_merge_sauf(regclass, text) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 10. Aperçu : ce que la fusion ferait (rien n'est écrit)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.client_merge_preview(p_survivor_id uuid, p_absorbed_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'majordhome', 'public', 'core', 'pg_temp'
AS $function$
DECLARE
  g record;
  s majordhome.clients;
  a majordhome.clients;
  v_cles constant text[] := ARRAY['id', 'client_number', 'display_name', 'first_name', 'last_name', 'company_name', 'email',
                                  'phone', 'phone_secondary', 'address', 'postal_code', 'city', 'is_archived'];
BEGIN
  SELECT * INTO g FROM majordhome.client_merge_lire(p_survivor_id, p_absorbed_id, false);
  s := g.s;
  a := g.a;
  RETURN jsonb_build_object(
    'survivor',          (SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(to_jsonb(s)) e WHERE e.key = ANY (v_cles)),
    'absorbed',          (SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(to_jsonb(a)) e WHERE e.key = ANY (v_cles)),
    'comptes_survivant', majordhome.client_merge_comptes(s),
    'comptes_absorbee',  majordhome.client_merge_comptes(a),
    'calcul',            majordhome.client_merge_calcul(s, a),
    'refus',             to_jsonb(majordhome.client_merge_refus(s, a)),
    'pennylane',         jsonb_build_object(
      'survivant', (SELECT pennylane_id FROM majordhome.pennylane_sync WHERE entity_type = 'client' AND local_id = s.id LIMIT 1),
      'absorbee',  (SELECT pennylane_id FROM majordhome.pennylane_sync WHERE entity_type = 'client' AND local_id = a.id LIMIT 1)));
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.client_merge_preview(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.client_merge_preview(uuid, uuid) TO authenticated;

COMMENT ON FUNCTION public.client_merge_preview(uuid, uuid) IS
  'Aperçu de la fusion de deux fiches client (administrateur de l''organisation) : fiches, ce qu''elles portent, sort de chaque champ, refus. Mêmes fonctions internes que client_merge : rien n''est recalculé à l''écran. N''écrit rien.';

-- ----------------------------------------------------------------------------
-- 11. Fusion
-- ----------------------------------------------------------------------------
-- Tout ou rien (une transaction). Ordre : garde et verrous → refus → calcul → déplacements → Pennylane →
-- fiche absorbée (archivée, marquée, valeurs uniques libérées) → fiche qui reste → paire en attente → instantané.
-- Le contrat est déplacé AVANT l'archivage de la fiche absorbée : archiver une fiche archive son contrat
-- (trigger_cascade_client_archive).
CREATE OR REPLACE FUNCTION public.client_merge(p_survivor_id uuid, p_absorbed_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'majordhome', 'public', 'core', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  g record;
  s majordhome.clients;
  a majordhome.clients;
  n majordhome.clients;            -- la fiche qui reste, patch appliqué
  v_refus text[];
  v_patch jsonb;
  c record;
  v_rel regclass;
  v_de uuid;
  v_vers uuid;
  v_sauf text;
  v_n bigint;
  v_ids jsonb;
  v_reste bigint;
  v_deplacees jsonb := '{}'::jsonb;   -- { "table.colonne": nombre }
  v_ids_tout jsonb := '{}'::jsonb;    -- { "table.colonne": [identifiants] }
  v_laissees jsonb := '{}'::jsonb;    -- { "table.colonne": nombre }
  v_ps_id uuid; v_ps bigint;
  v_pa_id uuid; v_pa bigint;
  v_pennylane text := 'aucun';
  v_paire uuid;
  v_jour text := to_char(now() AT TIME ZONE 'Europe/Paris', 'DD/MM/YYYY');
BEGIN
  -- 1. Garde et verrous, puis refus (rejugés ici : l'aperçu a pu vieillir).
  SELECT * INTO g FROM majordhome.client_merge_lire(p_survivor_id, p_absorbed_id, true);
  s := g.s;
  a := g.a;
  v_refus := majordhome.client_merge_refus(s, a);
  IF array_length(v_refus, 1) IS NOT NULL THEN
    RAISE EXCEPTION '%', v_refus[1] USING ERRCODE = 'P0001';
  END IF;

  -- 2. Sort des champs : la même fonction que l'aperçu.
  v_patch := majordhome.client_merge_calcul(s, a) -> 'patch';

  -- 3. Déplacements. La fiche qui reste ne doit pas finir par pointer sur elle-même.
  UPDATE majordhome.clients
     SET owner_client_id = NULLIF(owner_client_id, a.id),
         parrain_id      = NULLIF(parrain_id, a.id)
   WHERE id = s.id AND (owner_client_id = a.id OR parrain_id = a.id);

  FOR c IN SELECT t.tbl, t.col, t.cle FROM majordhome.client_merge_cibles() t WHERE t.mode = 'deplacer' LOOP
    v_rel := to_regclass('majordhome.' || quote_ident(c.tbl));
    CONTINUE WHEN v_rel IS NULL;     -- table absente de cette base
    v_de   := CASE c.cle WHEN 'client' THEN a.id ELSE a.project_id END;
    v_vers := CASE c.cle WHEN 'client' THEN s.id ELSE s.project_id END;
    v_sauf := majordhome.client_merge_sauf(v_rel, c.col);
    IF EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = v_rel AND x.attname = 'id' AND NOT x.attisdropped) THEN
      EXECUTE format('WITH u AS (UPDATE majordhome.%I t SET %I = $1 WHERE t.%I = $2%s RETURNING t.id::text AS id)
                      SELECT count(*), COALESCE(jsonb_agg(u.id), ''[]''::jsonb) FROM u', c.tbl, c.col, c.col, v_sauf)
         INTO v_n, v_ids USING v_vers, v_de;
    ELSE
      EXECUTE format('UPDATE majordhome.%I t SET %I = $1 WHERE t.%I = $2%s', c.tbl, c.col, c.col, v_sauf)
        USING v_vers, v_de;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_ids := to_jsonb(v_n);
    END IF;
    IF v_n > 0 THEN
      v_deplacees := v_deplacees || jsonb_build_object(c.tbl || '.' || c.col, v_n);
      v_ids_tout  := v_ids_tout  || jsonb_build_object(c.tbl || '.' || c.col, v_ids);
    END IF;
    IF v_sauf <> '' THEN
      EXECUTE format('SELECT count(*) FROM majordhome.%I t WHERE t.%I = $1', c.tbl, c.col) INTO v_reste USING v_de;
      IF v_reste > 0 THEN
        v_laissees := v_laissees || jsonb_build_object(c.tbl || '.' || c.col, v_reste);
      END IF;
    END IF;
  END LOOP;

  -- Un contrat resté sur la fiche absorbée serait archivé avec elle : on refuse (contrat apparu sur la fiche qui
  -- reste entre le contrôle des refus et le déplacement).
  IF v_laissees ? 'contracts.client_id' THEN
    RAISE EXCEPTION 'deux_contrats' USING ERRCODE = 'P0001';
  END IF;

  -- 4. Pennylane (deux clients différents : déjà refusé).
  SELECT id, pennylane_id INTO v_ps_id, v_ps FROM majordhome.pennylane_sync WHERE entity_type = 'client' AND local_id = s.id LIMIT 1;
  SELECT id, pennylane_id INTO v_pa_id, v_pa FROM majordhome.pennylane_sync WHERE entity_type = 'client' AND local_id = a.id LIMIT 1;
  -- Le compte client (411) n'est pas traité ici : il est hérité par le patch s'il manque à la fiche qui reste,
  -- et deux comptes différents sont refusés. L'envoi en attente de la fiche absorbée est abandonné : l'écran
  -- renvoie l'identité de la fiche qui reste après la fusion.
  IF v_ps_id IS NOT NULL AND v_pa_id IS NOT NULL THEN
    DELETE FROM majordhome.pennylane_sync WHERE id = v_pa_id;
    v_pennylane := 'meme_client';
  ELSIF v_pa_id IS NOT NULL THEN
    UPDATE majordhome.pennylane_sync SET local_id = s.id, metadata = metadata - 'pending_push', updated_at = now() WHERE id = v_pa_id;
    v_pennylane := 'repris';
  ELSIF v_ps_id IS NOT NULL THEN
    v_pennylane := 'garde';
  END IF;

  -- 5. Fiche absorbée : archivée, marquée, privée de son e-mail, de ses téléphones et de ses valeurs uniques
  --    (elles sont dans l'instantané). AVANT la fiche qui reste : les valeurs uniques doivent être libres.
  UPDATE majordhome.clients
     SET is_archived = true,
         archived_at = COALESCE(archived_at, now()),
         merged_into = s.id,
         merged_at = now(),
         email = NULL,
         phone = NULL,
         phone_secondary = NULL,
         auth_user_id = NULL,
         parrainage_code = NULL,
         pellets_total_token = NULL,
         pennylane_account_number = NULL,
         internal_notes = concat_ws(E'\n\n', NULLIF(btrim(COALESCE(internal_notes, '')), ''),
                                    '[Fusionnée dans ' || s.client_number || ' le ' || v_jour || ']'),
         updated_at = now()
   WHERE id = a.id;

  -- 6. Fiche qui reste : liste FERMÉE de colonnes (jamais un nom de colonne lu dans le patch) ; une clé absente
  --    du patch garde la valeur lue sous verrou.
  n := jsonb_populate_record(s, v_patch);
  UPDATE majordhome.clients
     SET last_name = n.last_name,
         first_name = n.first_name,
         company_name = n.company_name,
         email = n.email,
         phone = n.phone,
         phone_secondary = n.phone_secondary,
         address = n.address,
         address_complement = n.address_complement,
         postal_code = n.postal_code,
         city = n.city,
         housing_type = n.housing_type,
         surface = n.surface,
         floor_count = n.floor_count,
         construction_year = n.construction_year,
         access_instructions = n.access_instructions,
         siren = n.siren,
         external_ref = n.external_ref,
         lead_source = n.lead_source,
         tags = n.tags,
         notes = n.notes,
         internal_notes = n.internal_notes,
         mail_optin = n.mail_optin,
         sms_optin = n.sms_optin,
         email_unsubscribed_at = n.email_unsubscribed_at,
         email_unsubscribe_reason = n.email_unsubscribe_reason,
         auth_user_id = n.auth_user_id,
         parrainage_code = n.parrainage_code,
         pellets_total_token = n.pellets_total_token,
         pellets_total_token_used_at = n.pellets_total_token_used_at,
         pellets_total_inscrit_at = n.pellets_total_inscrit_at,
         pennylane_account_number = n.pennylane_account_number,
         updated_at = now()
   WHERE id = s.id;

  -- 7. Paire en attente (rangée dans un sens ou dans l'autre) : décidée.
  SELECT d.id INTO v_paire FROM majordhome.dedup_candidates d
   WHERE (d.canonical_client_id = s.id AND d.duplicate_client_id = a.id)
      OR (d.canonical_client_id = a.id AND d.duplicate_client_id = s.id)
   ORDER BY d.created_at LIMIT 1;
  UPDATE majordhome.dedup_candidates d
     SET decision = 'merge', decided_at = now(), decided_by = v_uid, decision_reason = 'Fusion depuis la fiche client'
   WHERE (d.canonical_client_id = s.id AND d.duplicate_client_id = a.id)
      OR (d.canonical_client_id = a.id AND d.duplicate_client_id = s.id);

  -- 8. Instantané : les deux fiches telles qu'elles étaient, ce qui a bougé, ce qui est resté.
  INSERT INTO majordhome.dedup_merge_history (org_id, pair_id, canonical_client_id, duplicate_client_id, duplicate_project_id,
                                              duplicate_snapshot, canonical_before, fk_migration, merge_strategy, merged_by)
  VALUES (s.org_id, v_paire, s.id, a.id, a.project_id, to_jsonb(a), to_jsonb(s),
          jsonb_build_object('deplacees', v_ids_tout, 'laissees', v_laissees, 'pennylane', v_pennylane, 'patch', v_patch),
          'manuel', v_uid);

  RETURN jsonb_build_object(
    'survivor_id', s.id,
    'absorbed_id', a.id,
    'deplacees', v_deplacees,
    'laissees', v_laissees,
    'herites', COALESCE((SELECT jsonb_agg(k ORDER BY k) FROM jsonb_object_keys(v_patch) k WHERE k <> 'internal_notes'), '[]'::jsonb),
    'pennylane', v_pennylane);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.client_merge(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.client_merge(uuid, uuid) TO authenticated;

COMMENT ON FUNCTION public.client_merge(uuid, uuid) IS
  'Fusionne la fiche p_absorbed_id dans p_survivor_id (administrateur actif de l''organisation des deux fiches). Seul écrivain de clients.merged_into et de dedup_merge_history. La fiche absorbée est archivée, jamais supprimée. Toute table qui référence une fiche ou un projet doit figurer dans majordhome.client_merge_cibles(), sinon la fusion est refusée (fk_inconnue).';

-- ----------------------------------------------------------------------------
-- 12. Retrait de la fonction de fusion de mai 2026
-- ----------------------------------------------------------------------------
-- Sans garde, elle SUPPRIMAIT la fiche absorbée. Aucun appelant (ni écran, ni edge, ni cron ; non exposée par
-- PostgREST). Décision 7 du cadrage.
DROP FUNCTION IF EXISTS majordhome.merge_dedup_pair(uuid);

RESET lock_timeout;

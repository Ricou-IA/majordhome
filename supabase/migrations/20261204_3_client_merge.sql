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
-- deux_contrats, pennylane_deux_clients, deux_comptes_portail, rapport_sav_archive, fk_inconnue ;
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
SET search_path TO 'majordhome', 'public'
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
    lower(unaccent(concat_ws(' '::text, display_name, city))) AS recherche,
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
SET search_path TO 'majordhome', 'public', 'core'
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
AS $function$ SELECT lower(public.unaccent(btrim(COALESCE(p, '')))) $function$;

-- Clé d'un téléphone : ses 9 derniers chiffres (« 06 12… », « +33 6 12… », « 612… » ne font qu'un).
-- Un numéro de moins de 9 chiffres se compare tel qu'il est écrit.
CREATE OR REPLACE FUNCTION majordhome.client_merge_tel(p text)
RETURNS text LANGUAGE sql IMMUTABLE
AS $function$
  SELECT CASE
    WHEN btrim(COALESCE(p, '')) = '' THEN NULL
    WHEN length(regexp_replace(p, '[^0-9]', '', 'g')) >= 9 THEN right(regexp_replace(p, '[^0-9]', '', 'g'), 9)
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
SET search_path TO 'majordhome', 'public'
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
  v_adr_fin text;
  v_libelles constant jsonb := jsonb_build_object(
    'last_name', 'Nom', 'first_name', 'Prénom', 'company_name', 'Société', 'email', 'E-mail', 'phone', 'Tél.',
    'adresse', 'Adresse', 'siren', 'SIREN', 'external_ref', 'Ancien n°', 'parrainage_code', 'Code de parrainage');
BEGIN
  v_meme_nom := majordhome.client_merge_norm(s.last_name) = majordhome.client_merge_norm(a.last_name);

  -- Même lieu : l'adresse et le logement décrivent une maison. On ne les hérite qu'en bloc, quand la fiche qui
  -- reste n'a pas de rue et que son code postal ne contredit pas celui de l'absorbée, ou quand les rues sont
  -- les mêmes. Sinon une rue d'une ville serait accolée au code postal d'une autre.
  v_meme_lieu :=
    (btrim(COALESCE(s.address, '')) = ''
       AND (btrim(COALESCE(s.postal_code, '')) = '' OR btrim(COALESCE(a.postal_code, '')) = ''
            OR btrim(s.postal_code) = btrim(a.postal_code)))
    OR (btrim(COALESCE(s.address, '')) <> ''
        AND majordhome.client_merge_norm(s.address) = majordhome.client_merge_norm(a.address));

  -- Champs hérités s'ils manquent (nul ou vide) à la fiche qui reste.
  FOREACH v_col IN ARRAY ARRAY['last_name', 'company_name', 'email', 'siren', 'external_ref', 'lead_source'] LOOP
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
  v_adr_fin := concat_ws(' ',
    NULLIF(btrim(COALESCE(v_patch ->> 'address', s.address)), ''),
    NULLIF(btrim(COALESCE(v_patch ->> 'postal_code', s.postal_code)), ''),
    NULLIF(btrim(COALESCE(v_patch ->> 'city', s.city)), ''));
  IF v_adr_a IS NOT NULL AND btrim(COALESCE(a.address, '')) <> ''
     AND majordhome.client_merge_norm(v_adr_a) <> majordhome.client_merge_norm(v_adr_fin) THEN
    v_non := v_non || jsonb_build_object('champ', 'adresse', 'valeur', v_adr_a);
  END IF;
  FOREACH v_col IN ARRAY ARRAY['siren', 'external_ref', 'parrainage_code'] LOOP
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

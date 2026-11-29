-- 20261201_1 — Outil Documents (RAG), migration A : file des documents, passages, quatre couches, accès.
-- Spec : docs/superpowers/specs/2026-11-29-outil-documents-rag-design.md. Les vecteurs et la recherche sont dans
-- 20261201_2 (pgvector, absent du harnais local) ; le cron dans 20261201_3.
--
-- Quatre couches, reprises d'Arpet (app / org / project / user) :
--   commune    : tout ce qui décrit un produit (notice, fiche technique, procédure, vue éclatée), quelle que soit
--                l'origine — visible de toute entreprise ; org_id NULL.
--   entreprise : ce qui n'appartient qu'à une entreprise — visible de ses membres.
--   dossier    : ce qui concerne un client (le dossier, c'est le client) — membres qui voient les clients.
--   personnel  : brouillon d'une personne — rien de branché.
-- Seule `commune` est traitée par l'ingestion dans ce projet ; les autres sont mises en file et attendent.
-- On classe un document selon ce qu'il EST (`document_type`), pas selon qui l'envoie (Eric, 2026-11-29).
--
-- Écriture : aucune pour `authenticated` ; seules les RPC `service_role` ci-dessous et les déclencheurs écrivent.

-- ---------------------------------------------------------------------------------------------------------------
-- 0. Recherche plein texte en français, sans accent (« felee » retrouve « fêlée », « poele » retrouve « poêle »)
-- ---------------------------------------------------------------------------------------------------------------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_ts_config c JOIN pg_namespace n ON n.oid = c.cfgnamespace
                 WHERE n.nspname = 'majordhome' AND c.cfgname = 'rag_fr') THEN
    CREATE TEXT SEARCH CONFIGURATION majordhome.rag_fr (COPY = pg_catalog.french);
    ALTER TEXT SEARCH CONFIGURATION majordhome.rag_fr
      ALTER MAPPING FOR hword, hword_part, word WITH public.unaccent, pg_catalog.french_stem;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Documents indexés (la file) : une ligne par contenu et par couche
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.rag_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  couche text NOT NULL CHECK (couche IN ('commune', 'entreprise', 'dossier', 'personnel')),
  org_id uuid NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  client_id uuid NULL REFERENCES majordhome.clients(id) ON DELETE CASCADE,
  created_by uuid NULL,
  origine text NOT NULL DEFAULT 'depot' CHECK (origine IN ('releve', 'web', 'depot')),
  apporte_par_org uuid NULL REFERENCES core.organizations(id) ON DELETE SET NULL,
  empreinte text NOT NULL CHECK (char_length(empreinte) BETWEEN 1 AND 700),
  source_bucket text NOT NULL DEFAULT 'product-documents',
  source_path text NOT NULL,
  storage_path text NULL,
  titre text NOT NULL,
  document_type text NOT NULL,
  marque text NULL,
  statut text NOT NULL DEFAULT 'en_attente' CHECK (statut IN ('en_attente', 'en_cours', 'pret', 'echec')),
  erreur text NULL,
  essais int NOT NULL DEFAULT 0,
  priorite int NOT NULL DEFAULT 0,
  nb_passages int NULL,
  decoupage_version int NULL,
  vecteurs_modele text NULL,
  cout_usd numeric(12, 6) NOT NULL DEFAULT 0,
  generation_active int NOT NULL DEFAULT 0,
  generation_en_cours int NULL,
  bail_jusqu_a timestamptz NULL,
  bail_jeton uuid NULL,
  termine_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rag_documents_commune_sans_org CHECK ((couche = 'commune') = (org_id IS NULL)),
  CONSTRAINT rag_documents_dossier_client CHECK ((couche = 'dossier') = (client_id IS NOT NULL)),
  CONSTRAINT rag_documents_personnel_auteur CHECK (couche <> 'personnel' OR created_by IS NOT NULL)
);
COMMENT ON TABLE majordhome.rag_documents IS 'Outil Documents (RAG) : un document indexé dans une couche, et sa place dans la file d''ingestion. commune = org_id NULL (bien de la plateforme) ; dossier = client_id. Écrite par les déclencheurs de mise en file et les RPC rag_* (service_role) seulement.';
COMMENT ON COLUMN majordhome.rag_documents.empreinte IS 'Clé de contenu, celle de document_textes : etag:<etag> pour un fichier relevé (…/equipment-models/site/doc-<etag>.pdf), md5:<eTag de l''objet Storage> sinon. Un même PDF apporté deux fois n''est indexé qu''une fois par couche.';
COMMENT ON COLUMN majordhome.rag_documents.source_path IS 'Fichier d''origine (compartiment source_bucket), celui de la première entreprise qui l''a apporté.';
COMMENT ON COLUMN majordhome.rag_documents.storage_path IS 'Couche commune : copie dans le compartiment documents-communs, posée par l''ingestion ; c''est elle que l''on cite et ouvre.';
COMMENT ON COLUMN majordhome.rag_documents.priorite IS '0 = en file sans traitement automatique (stock, relevé en masse) ; ≥ 1 = traité par le cron. Ouvrir la fenêtre d''un appareil la relève.';
COMMENT ON COLUMN majordhome.rag_documents.generation_active IS 'Seuls les passages de cette génération sont cherchés ; une ré-indexation écrit generation_en_cours puis bascule en une transaction.';

CREATE UNIQUE INDEX IF NOT EXISTS rag_documents_contenu_uidx ON majordhome.rag_documents
  (couche, empreinte, (COALESCE(org_id, '00000000-0000-0000-0000-000000000000'::uuid)),
   (COALESCE(client_id, '00000000-0000-0000-0000-000000000000'::uuid)));
CREATE INDEX IF NOT EXISTS rag_documents_file_idx ON majordhome.rag_documents (priorite DESC, created_at)
  WHERE statut IN ('en_attente', 'en_cours', 'echec');
CREATE INDEX IF NOT EXISTS rag_documents_org_idx ON majordhome.rag_documents (org_id) WHERE org_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS rag_documents_client_idx ON majordhome.rag_documents (client_id) WHERE client_id IS NOT NULL;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Sources : les lignes d'origine qui pointent un document indexé (un même fichier commun sert plusieurs modèles
--    et plusieurs entreprises). Le filtre « par modèle » de la recherche passe par elles.
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.rag_sources (
  rag_document_id uuid NOT NULL REFERENCES majordhome.rag_documents(id) ON DELETE CASCADE,
  source_type text NOT NULL CHECK (source_type IN ('equipment_document')),
  source_id uuid NOT NULL,
  org_id uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_type, source_id)
);
COMMENT ON TABLE majordhome.rag_sources IS 'Outil Documents : ligne d''origine (equipment_documents) → document indexé. org_id = entreprise de la ligne d''origine.';
CREATE INDEX IF NOT EXISTS rag_sources_document_idx ON majordhome.rag_sources (rag_document_id);
CREATE INDEX IF NOT EXISTS rag_sources_org_idx ON majordhome.rag_sources (org_id, rag_document_id);

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Passages
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.rag_passages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES majordhome.rag_documents(id) ON DELETE CASCADE,
  couche text NOT NULL CHECK (couche IN ('commune', 'entreprise', 'dossier', 'personnel')),
  org_id uuid NULL,
  client_id uuid NULL,
  created_by uuid NULL,
  generation int NOT NULL,
  niveau smallint NOT NULL DEFAULT 1 CHECK (niveau IN (0, 1)),
  parent_id uuid NULL REFERENCES majordhome.rag_passages(id) ON DELETE SET NULL,
  ordre int NOT NULL,
  page_debut int NOT NULL,
  page_fin int NOT NULL,
  titre_section text NULL,
  contenu text NOT NULL,
  contenu_indexe text NOT NULL,
  fts tsvector GENERATED ALWAYS AS (to_tsvector('majordhome.rag_fr'::regconfig, contenu_indexe)) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rag_passages_pages CHECK (page_debut >= 1 AND page_fin >= page_debut),
  CONSTRAINT rag_passages_ordre_uniq UNIQUE (document_id, generation, niveau, ordre)
);
COMMENT ON TABLE majordhome.rag_passages IS 'Outil Documents : passages d''un document. couche / org_id / client_id / created_by recopiés du document (accès et filtres). contenu = texte tel quel (montré, cité) ; contenu_indexe = en-tête de contexte + contenu (vectorisé, indexé). niveau 0 (résumé de section, comme Arpet) réservé.';
CREATE INDEX IF NOT EXISTS rag_passages_fts_idx ON majordhome.rag_passages USING gin (fts);
CREATE INDEX IF NOT EXISTS rag_passages_document_idx ON majordhome.rag_passages (document_id, generation);

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Journal des passages de l'ingestion (« un cron sans ligne dans le journal ne tourne pas »)
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS majordhome.rag_ingestion_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  debut timestamptz NOT NULL,
  fin timestamptz NOT NULL DEFAULT now(),
  traites int NOT NULL DEFAULT 0,
  erreurs int NOT NULL DEFAULT 0,
  detail jsonb NULL
);
COMMENT ON TABLE majordhome.rag_ingestion_runs IS 'Outil Documents : une ligne par passage de l''edge documents-ingestion (écrite par rag_ingestion_noter, service_role).';

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Accès en lecture (RLS). Gardes en positif ; `anon` n'a rien.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.rag_peut_lire(p_couche text, p_org_id uuid, p_created_by uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = majordhome, core, public
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN false
    WHEN p_couche = 'commune' THEN
      EXISTS (SELECT 1 FROM core.organization_members om WHERE om.user_id = auth.uid() AND om.status = 'active')
    WHEN p_couche = 'entreprise' THEN
      EXISTS (SELECT 1 FROM core.organization_members om
              WHERE om.user_id = auth.uid() AND om.status = 'active' AND om.org_id = p_org_id)
    WHEN p_couche = 'dossier' THEN
      EXISTS (SELECT 1 FROM core.organization_members om
              WHERE om.user_id = auth.uid() AND om.status = 'active' AND om.org_id = p_org_id)
      AND (majordhome.role_can(p_org_id, 'clients', 'view')) IS TRUE
    WHEN p_couche = 'personnel' THEN p_created_by IS NOT NULL AND p_created_by = auth.uid()
    ELSE false
  END;
$$;
COMMENT ON FUNCTION majordhome.rag_peut_lire(text, uuid, uuid) IS 'Outil Documents : l''utilisateur connecté peut-il lire cette couche ? commune = membre actif d''une entreprise ; entreprise = membre actif de l''org ; dossier = membre actif de l''org qui voit les clients (role_can clients.view) ; personnel = son auteur. Seule définition, lue par les règles d''accès et par la recherche.';
REVOKE EXECUTE ON FUNCTION majordhome.rag_peut_lire(text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION majordhome.rag_peut_lire(text, uuid, uuid) TO authenticated, service_role;

ALTER TABLE majordhome.rag_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rag_documents_select ON majordhome.rag_documents;
CREATE POLICY rag_documents_select ON majordhome.rag_documents FOR SELECT
  USING ((majordhome.rag_peut_lire(couche, org_id, created_by)) IS TRUE);
REVOKE ALL ON majordhome.rag_documents FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.rag_documents TO authenticated, service_role;

ALTER TABLE majordhome.rag_passages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rag_passages_select ON majordhome.rag_passages;
CREATE POLICY rag_passages_select ON majordhome.rag_passages FOR SELECT
  USING ((majordhome.rag_peut_lire(couche, org_id, created_by)) IS TRUE);
REVOKE ALL ON majordhome.rag_passages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.rag_passages TO authenticated, service_role;

ALTER TABLE majordhome.rag_sources ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rag_sources_select ON majordhome.rag_sources;
CREATE POLICY rag_sources_select ON majordhome.rag_sources FOR SELECT
  USING (org_id IN (SELECT om.org_id FROM core.organization_members om WHERE om.user_id = auth.uid() AND om.status = 'active'));
REVOKE ALL ON majordhome.rag_sources FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.rag_sources TO authenticated, service_role;

ALTER TABLE majordhome.rag_ingestion_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON majordhome.rag_ingestion_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON majordhome.rag_ingestion_runs TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Mise en file d'un document d'appareil. Rend l'id du document indexé, ou NULL s'il n'est pas indexable
--    (pas un PDF, ou document de dossier sans client retrouvé).
--    Priorité : 0 pour un relevé de fabricant (arrivée en masse : pas de traitement automatique), 1 sinon.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION majordhome.rag_enfiler_equipment_document(p_doc majordhome.equipment_documents, p_priorite int DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_couche text;
  v_client uuid;
  v_etag text;
  v_empreinte text;
  v_origine text;
  v_statut text := 'en_attente';
  v_erreur text;
  v_id uuid;
BEGIN
  IF p_doc.id IS NULL OR p_doc.org_id IS NULL OR p_doc.storage_path IS NULL THEN
    RETURN NULL;
  END IF;
  IF (lower(p_doc.storage_path) LIKE '%.pdf' OR p_doc.mime_type = 'application/pdf') IS NOT TRUE THEN
    RETURN NULL;
  END IF;

  v_couche := CASE
    WHEN p_doc.document_type IN ('notice', 'fiche_technique', 'procedure', 'vue_eclatee') THEN 'commune'
    WHEN p_doc.scope = 'appareil' THEN 'dossier'
    ELSE 'entreprise' END;

  IF v_couche = 'dossier' THEN
    SELECT c.id INTO v_client
    FROM majordhome.equipments e
    JOIN majordhome.clients c ON c.project_id = e.project_id AND c.org_id = p_doc.org_id
    WHERE e.id = p_doc.equipment_id
    LIMIT 1;
    IF v_client IS NULL THEN
      RETURN NULL;
    END IF;
  END IF;

  v_origine := CASE
    WHEN p_doc.source IS NULL THEN 'depot'
    WHEN p_doc.storage_path LIKE '%/equipment-models/web/%' THEN 'web'
    ELSE 'releve' END;

  -- Empreinte : même règle que l'edge ia-notice (empreinteReleve) pour un fichier relevé ; sinon l'eTag de l'objet.
  v_etag := substring(p_doc.storage_path from '/equipment-models/site/doc-([A-Za-z0-9-]+)\.pdf$');
  IF v_etag IS NOT NULL THEN
    v_empreinte := 'etag:' || lower(v_etag);
  ELSE
    SELECT lower(btrim(replace(o.metadata->>'eTag', '"', ''))) INTO v_etag
    FROM storage.objects o
    WHERE o.bucket_id = 'product-documents' AND o.name = p_doc.storage_path
    LIMIT 1;
    IF v_etag ~ '^[a-z0-9-]{1,180}$' THEN
      v_empreinte := 'md5:' || v_etag;
    ELSE
      v_empreinte := 'chemin:' || left(p_doc.storage_path, 600);
      v_statut := 'echec';
      v_erreur := 'objet_introuvable';
    END IF;
  END IF;

  INSERT INTO majordhome.rag_documents AS d
    (couche, org_id, client_id, origine, apporte_par_org, empreinte, source_path, titre, document_type, marque,
     statut, erreur, essais, termine_at, priorite)
  VALUES
    (v_couche,
     CASE WHEN v_couche = 'commune' THEN NULL ELSE p_doc.org_id END,
     v_client, v_origine, p_doc.org_id, v_empreinte, p_doc.storage_path,
     COALESCE(NULLIF(btrim(p_doc.label), ''), NULLIF(btrim(p_doc.file_name), ''), 'Document'),
     p_doc.document_type, NULLIF(btrim(p_doc.brand), ''),
     v_statut, v_erreur, CASE WHEN v_statut = 'echec' THEN 1 ELSE 0 END,
     CASE WHEN v_statut = 'echec' THEN now() ELSE NULL END,
     COALESCE(p_priorite, CASE WHEN v_origine = 'releve' THEN 0 ELSE 1 END))
  ON CONFLICT (couche, empreinte, (COALESCE(org_id, '00000000-0000-0000-0000-000000000000'::uuid)),
               (COALESCE(client_id, '00000000-0000-0000-0000-000000000000'::uuid)))
  DO UPDATE SET priorite = GREATEST(d.priorite, EXCLUDED.priorite), updated_at = now()
  RETURNING d.id INTO v_id;

  INSERT INTO majordhome.rag_sources (rag_document_id, source_type, source_id, org_id)
  VALUES (v_id, 'equipment_document', p_doc.id, p_doc.org_id)
  ON CONFLICT (source_type, source_id) DO UPDATE SET rag_document_id = EXCLUDED.rag_document_id;

  RETURN v_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.rag_enfiler_equipment_document(majordhome.equipment_documents, int) FROM PUBLIC, anon, authenticated;

-- Déclencheurs : la mise en file ne fait jamais échouer le dépôt d'un document (WARNING) ; le rattrapage
-- (rag_rattraper_sources, appelé par l'ingestion) remet en file ce qu'un échec aurait laissé de côté.
CREATE OR REPLACE FUNCTION majordhome.rag_sur_equipment_document()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
BEGIN
  BEGIN
    PERFORM majordhome.rag_enfiler_equipment_document(NEW);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'rag_sur_equipment_document % : %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.rag_sur_equipment_document() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION majordhome.rag_retrait_equipment_document()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_doc uuid;
BEGIN
  BEGIN
    DELETE FROM majordhome.rag_sources s
    WHERE s.source_type = 'equipment_document' AND s.source_id = OLD.id
    RETURNING s.rag_document_id INTO v_doc;
    -- Un document d'entreprise ou de dossier part avec sa dernière source ; un document commun reste (partagé).
    IF v_doc IS NOT NULL THEN
      DELETE FROM majordhome.rag_documents d
      WHERE d.id = v_doc AND d.couche IN ('entreprise', 'dossier')
        AND NOT EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.rag_document_id = d.id);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'rag_retrait_equipment_document % : %', OLD.id, SQLERRM;
  END;
  RETURN OLD;
END;
$$;
REVOKE EXECUTE ON FUNCTION majordhome.rag_retrait_equipment_document() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_rag_sur_equipment_document ON majordhome.equipment_documents;
CREATE TRIGGER trg_rag_sur_equipment_document
  AFTER INSERT ON majordhome.equipment_documents
  FOR EACH ROW EXECUTE FUNCTION majordhome.rag_sur_equipment_document();
DROP TRIGGER IF EXISTS trg_rag_retrait_equipment_document ON majordhome.equipment_documents;
CREATE TRIGGER trg_rag_retrait_equipment_document
  AFTER DELETE ON majordhome.equipment_documents
  FOR EACH ROW EXECUTE FUNCTION majordhome.rag_retrait_equipment_document();

-- ---------------------------------------------------------------------------------------------------------------
-- 7. RPC de l'ingestion (service_role seul)
-- ---------------------------------------------------------------------------------------------------------------
-- 7.1 Rattrapage : documents d'appareil sans ligne de source (déclencheur en échec, ligne antérieure).
CREATE OR REPLACE FUNCTION public.rag_rattraper_sources(p_limite int DEFAULT 200)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_doc majordhome.equipment_documents%ROWTYPE;
  v_n int := 0;
BEGIN
  FOR v_doc IN
    SELECT d.* FROM majordhome.equipment_documents d
    WHERE NOT EXISTS (SELECT 1 FROM majordhome.rag_sources s WHERE s.source_type = 'equipment_document' AND s.source_id = d.id)
      AND (lower(d.storage_path) LIKE '%.pdf' OR d.mime_type = 'application/pdf')
    ORDER BY d.created_at
    LIMIT GREATEST(1, LEAST(COALESCE(p_limite, 200), 5000))
  LOOP
    IF majordhome.rag_enfiler_equipment_document(v_doc) IS NOT NULL THEN
      v_n := v_n + 1;
    END IF;
  END LOOP;
  RETURN v_n;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.rag_rattraper_sources(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_rattraper_sources(int) TO service_role;

-- 7.2 Prendre des documents à traiter : bail de 3 minutes, jeton, génération de travail.
--     Pris : en_attente ; en_cours à bail expiré ; echec de plus de 24 h et de moins de 3 essais.
CREATE OR REPLACE FUNCTION public.rag_document_prendre(p_couches text[], p_limite int DEFAULT 1, p_priorite_min int DEFAULT 1)
RETURNS TABLE (id uuid, empreinte text, couche text, org_id uuid, source_bucket text, source_path text, storage_path text,
               titre text, document_type text, jeton uuid, generation int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
BEGIN
  IF p_couches IS NULL OR cardinality(p_couches) = 0 THEN
    RETURN;
  END IF;
  RETURN QUERY
  WITH choisis AS (
    SELECT d.id
    FROM majordhome.rag_documents d
    WHERE d.couche = ANY (p_couches)
      AND d.priorite >= COALESCE(p_priorite_min, 1)
      AND (
        d.statut = 'en_attente'
        OR (d.statut = 'en_cours' AND COALESCE(d.bail_jusqu_a, '-infinity'::timestamptz) <= now())
        OR (d.statut = 'echec' AND d.essais < 3 AND COALESCE(d.termine_at, '-infinity'::timestamptz) < now() - interval '24 hours')
      )
    ORDER BY d.priorite DESC, d.created_at
    LIMIT GREATEST(1, LEAST(COALESCE(p_limite, 1), 20))
    FOR UPDATE SKIP LOCKED
  ), pris AS (
    UPDATE majordhome.rag_documents d
    SET statut = 'en_cours',
        bail_jusqu_a = now() + interval '3 minutes',
        bail_jeton = gen_random_uuid(),
        generation_en_cours = COALESCE(d.generation_en_cours, d.generation_active + 1),
        erreur = NULL,
        updated_at = now()
    FROM choisis c
    WHERE d.id = c.id
    RETURNING d.*
  )
  SELECT p.id, p.empreinte, p.couche, p.org_id, p.source_bucket, p.source_path, p.storage_path, p.titre, p.document_type,
         p.bail_jeton, p.generation_en_cours
  FROM pris p;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.rag_document_prendre(text[], int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_document_prendre(text[], int, int) TO service_role;

-- 7.3 Écrire un lot de passages de la génération de travail (porteur du jeton, bail non expiré ; 100 au plus).
--     p_passages = [{ id, ordre, page_debut, page_fin, titre_section, contenu, contenu_indexe }] ; p_remplacer vide
--     d'abord la génération de travail (premier lot d'un découpage). Rend le nombre de passages écrits.
CREATE OR REPLACE FUNCTION public.rag_passages_ecrire(p_document_id uuid, p_jeton uuid, p_generation int, p_passages jsonb, p_remplacer boolean DEFAULT false)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_doc majordhome.rag_documents%ROWTYPE;
  v_n int;
BEGIN
  IF (jsonb_typeof(p_passages) = 'array' AND jsonb_array_length(p_passages) <= 100) IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_doc FROM majordhome.rag_documents d WHERE d.id = p_document_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'document_introuvable' USING ERRCODE = 'P0002';
  END IF;
  IF (v_doc.statut = 'en_cours' AND p_jeton IS NOT NULL AND v_doc.bail_jeton = p_jeton AND v_doc.bail_jusqu_a > now()
      AND v_doc.generation_en_cours = p_generation) IS NOT TRUE THEN
    RAISE EXCEPTION 'bail_perdu' USING ERRCODE = '55000';
  END IF;

  IF p_remplacer IS TRUE THEN
    DELETE FROM majordhome.rag_passages p WHERE p.document_id = p_document_id AND p.generation = p_generation;
  END IF;

  INSERT INTO majordhome.rag_passages
    (id, document_id, couche, org_id, client_id, created_by, generation, ordre, page_debut, page_fin, titre_section, contenu, contenu_indexe)
  SELECT COALESCE((x->>'id')::uuid, gen_random_uuid()), v_doc.id, v_doc.couche, v_doc.org_id, v_doc.client_id, v_doc.created_by,
         p_generation, (x->>'ordre')::int, (x->>'page_debut')::int, (x->>'page_fin')::int,
         NULLIF(btrim(x->>'titre_section'), ''), x->>'contenu', x->>'contenu_indexe'
  FROM jsonb_array_elements(p_passages) x
  ON CONFLICT (document_id, generation, niveau, ordre) DO UPDATE
    SET page_debut = EXCLUDED.page_debut, page_fin = EXCLUDED.page_fin, titre_section = EXCLUDED.titre_section,
        contenu = EXCLUDED.contenu, contenu_indexe = EXCLUDED.contenu_indexe;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  UPDATE majordhome.rag_documents d SET bail_jusqu_a = now() + interval '3 minutes', updated_at = now() WHERE d.id = p_document_id;
  RETURN v_n;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.rag_passages_ecrire(uuid, uuid, int, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_passages_ecrire(uuid, uuid, int, jsonb, boolean) TO service_role;

-- 7.4 Avancer ou terminer (porteur du jeton, bail non expiré).
--     en_cours   : prolonge le bail (étape longue), garde copie et coût ;
--     en_attente : rend le document à la file (panne passagère, budget de temps épuisé), progrès gardé ;
--     pret       : bascule la génération active et supprime les autres passages, en une transaction ;
--     echec      : échec définitif de cet essai (repris après 24 h, 3 essais au plus) ; la génération active reste.
CREATE OR REPLACE FUNCTION public.rag_document_terminer(
  p_document_id uuid, p_jeton uuid, p_statut text, p_generation int DEFAULT NULL, p_erreur text DEFAULT NULL,
  p_cout_usd numeric DEFAULT NULL, p_storage_path text DEFAULT NULL, p_decoupage_version int DEFAULT NULL,
  p_vecteurs_modele text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_doc majordhome.rag_documents%ROWTYPE;
  v_n int;
BEGIN
  IF (p_statut IN ('en_cours', 'en_attente', 'pret', 'echec')) IS NOT TRUE THEN
    RAISE EXCEPTION 'parametres_invalides' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_doc FROM majordhome.rag_documents d WHERE d.id = p_document_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'document_introuvable' USING ERRCODE = 'P0002';
  END IF;
  IF (v_doc.statut = 'en_cours' AND p_jeton IS NOT NULL AND v_doc.bail_jeton = p_jeton AND v_doc.bail_jusqu_a > now()) IS NOT TRUE THEN
    RAISE EXCEPTION 'bail_perdu' USING ERRCODE = '55000';
  END IF;

  IF p_statut = 'pret' THEN
    IF (p_generation IS NOT NULL AND p_generation = v_doc.generation_en_cours) IS NOT TRUE THEN
      RAISE EXCEPTION 'generation_invalide' USING ERRCODE = '22023';
    END IF;
    DELETE FROM majordhome.rag_passages p WHERE p.document_id = p_document_id AND p.generation <> p_generation;
    SELECT count(*) INTO v_n FROM majordhome.rag_passages p WHERE p.document_id = p_document_id AND p.generation = p_generation;
    UPDATE majordhome.rag_documents d
    SET statut = 'pret', generation_active = p_generation, generation_en_cours = NULL, nb_passages = v_n,
        erreur = NULL, essais = 0, termine_at = now(), bail_jusqu_a = NULL, bail_jeton = NULL,
        cout_usd = d.cout_usd + COALESCE(p_cout_usd, 0), storage_path = COALESCE(p_storage_path, d.storage_path),
        decoupage_version = COALESCE(p_decoupage_version, d.decoupage_version),
        vecteurs_modele = COALESCE(p_vecteurs_modele, d.vecteurs_modele), updated_at = now()
    WHERE d.id = p_document_id;
  ELSIF p_statut = 'echec' THEN
    DELETE FROM majordhome.rag_passages p
    WHERE p.document_id = p_document_id AND p.generation = v_doc.generation_en_cours AND p.generation <> v_doc.generation_active;
    UPDATE majordhome.rag_documents d
    SET statut = 'echec', erreur = left(COALESCE(p_erreur, 'erreur'), 300), essais = d.essais + 1, termine_at = now(),
        generation_en_cours = NULL, bail_jusqu_a = NULL, bail_jeton = NULL,
        cout_usd = d.cout_usd + COALESCE(p_cout_usd, 0), storage_path = COALESCE(p_storage_path, d.storage_path), updated_at = now()
    WHERE d.id = p_document_id;
  ELSE
    UPDATE majordhome.rag_documents d
    SET statut = p_statut,
        bail_jusqu_a = CASE WHEN p_statut = 'en_cours' THEN now() + interval '3 minutes' ELSE NULL END,
        bail_jeton = CASE WHEN p_statut = 'en_cours' THEN d.bail_jeton ELSE NULL END,
        cout_usd = d.cout_usd + COALESCE(p_cout_usd, 0), storage_path = COALESCE(p_storage_path, d.storage_path), updated_at = now()
    WHERE d.id = p_document_id;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.rag_document_terminer(uuid, uuid, text, int, text, numeric, text, int, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_document_terminer(uuid, uuid, text, int, text, numeric, text, int, text) TO service_role;

-- 7.5 Relever la priorité des documents d'un appareil ouvert par un technicien : ils passent devant la file.
--     p_source_ids = lignes equipment_documents que l'edge vient de lire POUR CETTE ORG ; les autres sont ignorées.
CREATE OR REPLACE FUNCTION public.rag_document_prioriser(p_org_id uuid, p_source_ids uuid[])
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_n int;
BEGIN
  IF p_org_id IS NULL OR p_source_ids IS NULL OR cardinality(p_source_ids) = 0 THEN
    RETURN 0;
  END IF;
  UPDATE majordhome.rag_documents d
  SET priorite = 2, updated_at = now()
  WHERE d.priorite < 2 AND d.statut IN ('en_attente', 'en_cours', 'echec')
    AND d.id IN (SELECT s.rag_document_id FROM majordhome.rag_sources s
                 WHERE s.source_type = 'equipment_document' AND s.org_id = p_org_id AND s.source_id = ANY (p_source_ids));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.rag_document_prioriser(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_document_prioriser(uuid, uuid[]) TO service_role;

-- 7.6 Retirer un document de la couche commune : geste de la plateforme (il touche toutes les entreprises).
--     Rend le chemin de la copie commune à supprimer du stockage par l'appelant.
CREATE OR REPLACE FUNCTION public.rag_document_retirer_commun(p_document_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
DECLARE
  v_chemin text;
BEGIN
  DELETE FROM majordhome.rag_documents d WHERE d.id = p_document_id AND d.couche = 'commune'
  RETURNING d.storage_path INTO v_chemin;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'document_introuvable' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_chemin;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.rag_document_retirer_commun(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_document_retirer_commun(uuid) TO service_role;

-- 7.7 Journal d'un passage de l'ingestion.
CREATE OR REPLACE FUNCTION public.rag_ingestion_noter(p_debut timestamptz, p_traites int, p_erreurs int, p_detail jsonb DEFAULT NULL)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = majordhome, public
AS $$
  INSERT INTO majordhome.rag_ingestion_runs (debut, traites, erreurs, detail)
  VALUES (COALESCE(p_debut, now()), GREATEST(COALESCE(p_traites, 0), 0), GREATEST(COALESCE(p_erreurs, 0), 0), p_detail);
$$;
REVOKE EXECUTE ON FUNCTION public.rag_ingestion_noter(timestamptz, int, int, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rag_ingestion_noter(timestamptz, int, int, jsonb) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 8. Espace commun des fichiers : compartiment privé ; lecture par tout membre actif d'une entreprise, aucune
--    écriture hors service_role (pas de règle d'écriture).
-- ---------------------------------------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public) VALUES ('documents-communs', 'documents-communs', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS documents_communs_lecture ON storage.objects;
CREATE POLICY documents_communs_lecture ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'documents-communs'
         AND EXISTS (SELECT 1 FROM core.organization_members om WHERE om.user_id = auth.uid() AND om.status = 'active'));

-- ---------------------------------------------------------------------------------------------------------------
-- 9. Mise en file du stock existant, sans traitement : priorité 0 (le cron ne prend que la priorité ≥ 1).
-- ---------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_doc majordhome.equipment_documents%ROWTYPE;
BEGIN
  FOR v_doc IN SELECT * FROM majordhome.equipment_documents ORDER BY created_at LOOP
    PERFORM majordhome.rag_enfiler_equipment_document(v_doc, 0);
  END LOOP;
END $$;

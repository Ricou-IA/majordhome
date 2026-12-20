-- fixture-rag-retirer-index.sql — tables du RAG nécessaires à 20261229_1_rag_documents_retirer_index.sql, pour une
-- répétition AUTONOME (la photographie du harnais ne contient pas les tables du RAG, et pgvector n'y est pas).
-- Fidèle à la production du 2026-12-20 pour ce que la fonction touche : toutes les colonnes et contraintes de
-- rag_documents, l'index unique des signatures, et les clés étrangères de chaque table qui pend à un document ou à un
-- passage, avec leur action (CASCADE / SET NULL). Les colonnes de vecteurs sont des real[] (pgvector absent) ; les
-- autres colonnes des tables filles sont réduites à leurs clés.
-- Ordre : bootstrap-pre.sql, ce fichier, la migration, assert-rag-retirer-index.sql (commande dans ce dernier).

CREATE TABLE majordhome.rag_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  couche text NOT NULL CONSTRAINT rag_documents_couche_check CHECK (couche = ANY (ARRAY['commune','entreprise','dossier','personnel'])),
  org_id uuid, client_id uuid, created_by uuid,
  origine text NOT NULL DEFAULT 'depot' CONSTRAINT rag_documents_origine_check CHECK (origine = ANY (ARRAY['releve','web','depot','editeur'])),
  apporte_par_org uuid,
  empreinte text NOT NULL CONSTRAINT rag_documents_empreinte_check CHECK (char_length(empreinte) >= 1 AND char_length(empreinte) <= 700),
  source_bucket text NOT NULL DEFAULT 'product-documents', source_path text NOT NULL, storage_path text,
  titre text NOT NULL,
  document_type text NOT NULL CONSTRAINT rag_documents_document_type_check CHECK (document_type = ANY (ARRAY['notice','vue_eclatee','fiche_technique','procedure','bulletin','autre','a_classer','a_identifier'])),
  marque text,
  statut text NOT NULL DEFAULT 'en_attente' CONSTRAINT rag_documents_statut_check CHECK (statut = ANY (ARRAY['en_attente','en_cours','pret','echec','doublon'])),
  erreur text, essais integer NOT NULL DEFAULT 0, priorite integer NOT NULL DEFAULT 0, nb_passages integer,
  decoupage_version integer, vecteurs_modele text, cout_usd numeric NOT NULL DEFAULT 0,
  generation_active integer NOT NULL DEFAULT 0, generation_en_cours integer,
  bail_jusqu_a timestamptz, bail_jeton uuid, termine_at timestamptz, rendus integer NOT NULL DEFAULT 0,
  reprendre_apres timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  qualite_estimee jsonb,
  identification text NOT NULL DEFAULT 'a_faire' CONSTRAINT rag_documents_identification_check CHECK (identification = ANY (ARRAY['a_faire','en_cours','faite','echec'])),
  identification_jeton uuid, identification_bail timestamptz, identification_essais integer NOT NULL DEFAULT 0,
  indice jsonb CONSTRAINT rag_documents_indice_objet CHECK (indice IS NULL OR jsonb_typeof(indice) = 'object'),
  enrichissement text CONSTRAINT rag_documents_enrichissement_check CHECK (enrichissement IS NULL OR enrichissement = ANY (ARRAY['a_faire','en_cours','faite','echec'])),
  enrichissement_version integer, enrichissement_jeton uuid, enrichissement_bail_jusqua timestamptz,
  enrichissement_essais integer NOT NULL DEFAULT 0, enrichissement_reprendre_apres timestamptz,
  signature text,
  doublon_de uuid REFERENCES majordhome.rag_documents(id) ON DELETE CASCADE,
  metiers text[],
  autorite smallint CONSTRAINT rag_documents_autorite_check CHECK (autorite >= 1 AND autorite <= 4),
  reference_norme text, edition text,
  remplace_par uuid REFERENCES majordhome.rag_documents(id) ON DELETE SET NULL,
  CONSTRAINT rag_documents_commune_sans_org CHECK ((couche = 'commune') = (org_id IS NULL)),
  CONSTRAINT rag_documents_dossier_client CHECK ((couche = 'dossier') = (client_id IS NOT NULL)),
  CONSTRAINT rag_documents_doublon_coherent CHECK (((statut = 'doublon') = (doublon_de IS NOT NULL)) AND (doublon_de IS NULL OR doublon_de <> id)),
  CONSTRAINT rag_documents_personnel_auteur CHECK (couche <> 'personnel' OR created_by IS NOT NULL)
);
CREATE UNIQUE INDEX rag_documents_signature_uidx ON majordhome.rag_documents (signature)
  WHERE couche = 'commune' AND signature IS NOT NULL AND statut <> 'doublon';

-- Déclencheur de génération : en production il remet l'enrichissement à faire. Ici il note son passage : la fonction
-- ne doit PAS changer la génération active.
CREATE TABLE majordhome.essai_generation_changee (document_id uuid);
CREATE FUNCTION majordhome.rag_documents_enrichissement_generation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN INSERT INTO majordhome.essai_generation_changee VALUES (NEW.id); RETURN NEW; END $$;
CREATE TRIGGER rag_documents_enrichissement_generation AFTER UPDATE OF generation_active ON majordhome.rag_documents
  FOR EACH ROW WHEN (OLD.generation_active IS DISTINCT FROM NEW.generation_active)
  EXECUTE FUNCTION majordhome.rag_documents_enrichissement_generation();

CREATE TABLE majordhome.rag_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rag_document_id uuid REFERENCES majordhome.rag_documents(id) ON DELETE CASCADE
);
CREATE TABLE majordhome.rag_document_cibles (
  document_id uuid NOT NULL REFERENCES majordhome.rag_documents(id) ON DELETE CASCADE,
  cible text NOT NULL,
  CONSTRAINT rag_document_cibles_unique UNIQUE (document_id, cible)
);
CREATE TABLE majordhome.rag_passages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES majordhome.rag_documents(id) ON DELETE CASCADE,
  generation integer NOT NULL DEFAULT 0,
  ordre integer NOT NULL,
  parent_id uuid REFERENCES majordhome.rag_passages(id) ON DELETE SET NULL,
  contenu text NOT NULL DEFAULT ''
);
CREATE INDEX rag_passages_document_idx ON majordhome.rag_passages (document_id);
CREATE INDEX rag_passages_parent_idx ON majordhome.rag_passages (parent_id);
CREATE TABLE majordhome.rag_vecteurs (
  passage_id uuid NOT NULL REFERENCES majordhome.rag_passages(id) ON DELETE CASCADE,
  modele text NOT NULL, embedding real[],
  PRIMARY KEY (passage_id, modele)
);
CREATE TABLE majordhome.rag_passage_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  passage_id uuid NOT NULL REFERENCES majordhome.rag_passages(id) ON DELETE CASCADE,
  ordre integer NOT NULL, question text NOT NULL DEFAULT '',
  CONSTRAINT rag_passage_questions_ordre_uniq UNIQUE (passage_id, ordre)
);
CREATE TABLE majordhome.rag_question_vecteurs (
  question_id uuid NOT NULL REFERENCES majordhome.rag_passage_questions(id) ON DELETE CASCADE,
  modele text NOT NULL, embedding real[],
  PRIMARY KEY (question_id, modele)
);
CREATE TABLE majordhome.rag_passage_enrichis (
  passage_id uuid PRIMARY KEY REFERENCES majordhome.rag_passages(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES majordhome.rag_documents(id) ON DELETE CASCADE
);
CREATE TABLE majordhome.rag_passage_cibles (
  passage_id uuid NOT NULL REFERENCES majordhome.rag_passages(id) ON DELETE CASCADE,
  cible text NOT NULL, PRIMARY KEY (passage_id, cible)
);
CREATE TABLE majordhome.rag_passage_concepts (
  passage_id uuid NOT NULL REFERENCES majordhome.rag_passages(id) ON DELETE CASCADE,
  concept text NOT NULL, PRIMARY KEY (passage_id, concept)
);
CREATE TABLE majordhome.rag_passage_references (
  passage_id uuid NOT NULL REFERENCES majordhome.rag_passages(id) ON DELETE CASCADE,
  reference text NOT NULL, PRIMARY KEY (passage_id, reference)
);

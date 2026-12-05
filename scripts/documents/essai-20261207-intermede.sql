-- Intermède de l'essai annulé de 20261207_1..3 (entre assert-rag-identification et assert-ref-candidats).
-- Sur le harnais, chaque fichier d'assertions est annulé par son propre ROLLBACK ; dans l'essai en production tout
-- tient dans UNE transaction, donc les fixtures d'assert-rag-identification (référence « assertid », documents
-- d'essai) resteraient visibles d'assert-ref-candidats, qui exige une référence vide au départ. La référence étant
-- vide en production avant ces migrations, on la revide ici (dans la transaction annulée) et on remet de côté tous
-- les documents, réels comme d'essai. Rien n'est conservé.
DO $int$
BEGIN
  UPDATE majordhome.equipment_models SET ref_modele = NULL WHERE ref_modele IS NOT NULL;
  DELETE FROM majordhome.ref_alias;
  DELETE FROM majordhome.ref_modele_composants;
  DELETE FROM majordhome.ref_modele_electroniques;
  UPDATE majordhome.ref_modeles SET famille = NULL WHERE famille IS NOT NULL;
  DELETE FROM majordhome.ref_modeles;
  DELETE FROM majordhome.ref_composants;
  DELETE FROM majordhome.ref_electroniques;
  DELETE FROM majordhome.ref_marques;
  UPDATE majordhome.rag_documents
     SET identification = 'en_cours', identification_bail = now() + interval '1 hour', identification_jeton = gen_random_uuid()
   WHERE identification IN ('a_faire', 'en_cours', 'faite', 'echec');
END $int$;

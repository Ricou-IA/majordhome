-- Index de la clé étrangère rag_passages.parent_id (ON DELETE SET NULL).
--
-- Sans lui, chaque passage supprimé (rag_passages_ecrire en remplacement, rag_document_terminer qui retire l'ancienne
-- génération) fait relire toute la table pour y chercher ses enfants : une lecture complète PAR LIGNE supprimée.
-- Constaté le 2026-12-15 : 13 des 15 requêtes coupées par le délai de 8 s (57014) entre 9 h et 15 h UTC étaient
-- arrêtées sur « UPDATE ONLY rag_passages SET parent_id = NULL WHERE $1 = parent_id », table de 71 Mo et
-- 39 170 passages. Le coût croissait avec la taille du document et celle de la bibliothèque.
--
-- La colonne n'est pas encore utilisée (aucun parent renseigné) : l'index ne coûte presque rien à tenir.
CREATE INDEX IF NOT EXISTS rag_passages_parent_idx ON majordhome.rag_passages (parent_id);

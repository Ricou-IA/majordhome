-- Étape 4 de la migration vers Arpet : le commentaire de la vue des devis est lu par
-- l'assistant IA (carte de la base), qui peut le répéter dans une réponse. Seul le texte
-- change ; le nom de la vue et la valeur d'origine « majordhome » ne bougent pas.

COMMENT ON VIEW public.majordhome_quotes_all IS
  'Devis de toutes origines (majordhome | pennylane), une ligne par devis, sans doublon : un devis Arpet envoyé à Pennylane compte une fois (statut de Pennylane). lignes_connues faux = contenu Pennylane pas encore relevé. Lignes : majordhome_quote_lines_all (jointure par cle).';

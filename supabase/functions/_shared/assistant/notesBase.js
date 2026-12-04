// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/assistant/notesBase.js — ne pas éditer.
// src/lib/assistant/notesBase.js — ce que la structure de la base ne dit pas. Module PUR, copié pour Deno.
// Écrit à la main, une phrase par note, sans aucune donnée de personne ni identifiant d'entreprise. Chaque
// signalement traité enrichit ces notes, ou les allège quand la dette est corrigée à la source (cadrage § 5.5).
// Toute modif : `npm run sync:tournee-engine` puis redéployer l'edge `assistant-base`.

/** Notes jointes à la carte de la base dans la demande au modèle. */
export const NOTES_BASE = Object.freeze([
  'La colonne du pipeline d’un projet (nouveau, contacté, RDV planifié, devis envoyé, gagné, perdu) se lit dans public.majordhome_kanban_cards (column_key, une ou deux cartes par lead_id), jamais dans le statut du lead (status_id, status_label), qui reste figé dès qu’un devis est rattaché.',
  'Il y a deux identifiants d’entreprise : la carte dit, pour chaque vue, lequel sa colonne org_id attend (« core » pour presque toutes, « majordhome » pour public.majordhome_appointments notamment) ; ne jamais comparer org_id à l’autre.',
  'Un appareil (public.majordhome_equipments) n’a pas de colonne d’entreprise : il se rattache à son client par project_id, égal au project_id de public.majordhome_clients, et c’est le client qui porte l’entreprise.',
  'Un appareil est « sous contrat » quand il a une ligne dans public.majordhome_contract_equipments reliée à un contrat de public.majordhome_contracts au statut actif ; la colonne contract_status de l’appareil est ancienne et fausse.',
  'Qui est passé sur une intervention, et quand, se lit sur ses RDV : public.majordhome_appointments (intervention_id, scheduled_date) puis public.majordhome_appointment_technicians (appointment_id, technician_id vers public.majordhome_team_members) ; technician_name d’une intervention n’est jamais rempli.',
  'Le commercial d’un RDV (assigned_commercial_id de public.majordhome_appointments) porte selon le cas un id de public.majordhome_commercials ou un id de public.majordhome_team_members : joindre les deux (LEFT JOIN) et prendre le nom trouvé.',
  'Le commercial d’un projet est assigned_user_id du lead, égal à l’id de public.majordhome_commercials.',
  'Le montant d’un contrat (amount) est TTC ; les montants d’un devis et d’une carte du pipeline sont HT, sauf colonne nommée ttc.',
  'Une marque ou un modèle d’appareil est saisi de plusieurs façons : comparer avec ILIKE et des jokers (brand ILIKE \'%invicta%\'), jamais avec une égalité.',
  'Un client archivé (is_archived) ou un brouillon du site (is_web_draft) n’est pas un client courant ; un lead supprimé (is_deleted) n’existe plus : les écarter sauf demande contraire.',
  'Un RDV annulé garde sa ligne (status vaut cancelled) : l’écarter quand la question parle de RDV planifiés ou à venir.',
  'Chaque ligne rend l’identifiant de ce qu’elle désigne : client_id pour un client, lead_id pour un projet, quote_id pour un devis d’origine majordhome (un devis Pennylane n’a pas de fiche : rendre le lead_id de son projet, sinon le client_id) ; pour un appareil ou un contrat, rendre le client_id de son client.',
  'Les devis de toutes origines (Majord’home et Pennylane) sont dans public.majordhome_quotes_all, leurs lignes dans public.majordhome_quote_lines_all (jointure par cle) ; majordhome_quotes n’a que ceux de Majord’home ; un produit se cherche avec ILIKE dans designation, description et brand des lignes et dans subject ; lignes_connues faux = contenu pas encore relevé, à dire.',
  'L’étape d’un chantier (chantier_status de public.majordhome_chantiers) porte un nom qui trompe : gagne = « Gagné », commande_a_faire = « À commander », commande_recue = « À planifier » (commandes reçues, pose à dater), planification = « Planifié » (pose déjà au planning), realise = « Réceptionné », facture = « Facturé ».',
  'La date de gain d’un projet est won_date du lead et, seulement quand elle est vide, la date de validation du devis (quotes_validated_at de la carte, à l’heure de Paris) : COALESCE(won_date, quotes_validated_at), jamais l’inverse.',
  'Un client « qui n’a pas reçu son devis » est un projet dont le RDV commercial est passé et qui attend encore son devis : carte en colonne rdv_planifie de public.majordhome_kanban_cards dont next_rdv_date est avant aujourd’hui ; ce n’est pas un devis en brouillon.',
]);

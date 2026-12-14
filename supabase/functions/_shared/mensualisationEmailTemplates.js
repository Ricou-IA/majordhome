// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/mensualisationEmailTemplates.js — ne pas éditer.
// src/lib/mensualisationEmailTemplates.js
// ============================================================================
// Texte par défaut de l'e-mail de confirmation de la mensualisation : envoyé
// quand le client a signé son mandat de prélèvement pour son contrat d'entretien.
// Même patron que autoRdvEmailTemplates.js : gabarit transactionnel, modifiable
// dans Mailing → Éditeur (registre emailsAutomatiques.js). Placeholders
// {{UPPER_SNAKE}} : ceux-ci + le branding (mail.ts::brandingReplacements).
// {{ECHEANCIER}} est du HTML : une ligne par échéance. {{NOMBRE_PRELEVEMENTS}} : « 12 prélèvements » / « 1 prélèvement ».
// Module PUR, copié pour Deno (PARTAGES) : ne jamais éditer la copie.
// ============================================================================

export const MENSUALISATION_CONFIRMATION_TEMPLATE_KEY = 'mensualisation_confirmation';

export const DEFAULT_MENSUALISATION_CONFIRMATION_EMAIL = Object.freeze({
  key: MENSUALISATION_CONFIRMATION_TEMPLATE_KEY,
  label: 'Mensualisation — confirmation du prélèvement',
  subject: 'Votre entretien {{ANNEE}} en {{NOMBRE_PRELEVEMENTS}} : confirmation',
  html_body: [
    '<p>Bonjour {{PRENOM}},</p>',
    '<p>Votre mandat de prélèvement est signé.</p>',
    '<p>L’entretien de votre contrat {{CONTRAT}}, soit {{MONTANT_ANNUEL}} pour l’année, sera réglé en {{NOMBRE_PRELEVEMENTS}}. Voici les dates et les montants prévus :</p>',
    '<div style="margin:0 0 16px 0">{{ECHEANCIER}}</div>',
    '<p>Votre contrat de mensualisation est joint à cet e-mail.</p>',
    '<p>Vous vous engagez pour l’année {{ANNEE}}. Si un prélèvement est annulé, le reste de l’année reste dû.</p>',
    '<p>Les pièces éventuelles restent réglées lors de l’entretien.</p>',
    '<p>Pour toute question, répondez simplement à cet e-mail.</p>',
    '<p>À bientôt,<br>{{BRAND_NAME}}</p>',
  ].join(''),
  is_transactional: true,
});

// ── Alerte au bureau : prélèvements en retard ──
// Envoyée par l'edge mensualisation-echeances à l'adresse de réponse de l'entreprise (à défaut son adresse de
// contact), un e-mail par passage regroupant les échéances à signaler. {{NOMBRE}} : nombre d'échéances ;
// {{LIGNES}} est du HTML : une ligne par échéance, déjà échappée.

export const MENSUALISATION_INCIDENT_TEMPLATE_KEY = 'mensualisation_incident';

export const DEFAULT_MENSUALISATION_INCIDENT_EMAIL = Object.freeze({
  key: MENSUALISATION_INCIDENT_TEMPLATE_KEY,
  label: 'Mensualisation — prélèvements à vérifier',
  subject: 'Mensualisation : prélèvements à vérifier',
  html_body: [
    '<p>Bonjour,</p>',
    '<p>Des prélèvements de mensualisation demandent votre attention. Échéances concernées : {{NOMBRE}}.</p>',
    '<div style="margin:0 0 16px 0">{{LIGNES}}</div>',
    '<p>Une échéance en retard est de nouveau tentée aux passages suivants. Au-delà de 10 jours de retard, elle n’est plus prélevée automatiquement : voyez avec le client comment la régler.</p>',
    '<p>Quand le contrat est clos, ses échéances ne sont plus prélevées : voyez avec le client ce qui reste dû. Un prélèvement envoyé et resté sans nouvelle plus de 14 jours est à vérifier dans le tableau de bord du prestataire de paiement.</p>',
    '<p>{{BRAND_NAME}}</p>',
  ].join(''),
  is_transactional: true,
});

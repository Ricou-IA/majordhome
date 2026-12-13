// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/mensualisationEmailTemplates.js — ne pas éditer.
// src/lib/mensualisationEmailTemplates.js
// ============================================================================
// Texte par défaut de l'e-mail de confirmation de la mensualisation : envoyé
// quand le client a signé son mandat de prélèvement pour son contrat d'entretien.
// Même patron que autoRdvEmailTemplates.js : gabarit transactionnel, modifiable
// dans Mailing → Éditeur (registre emailsAutomatiques.js). Placeholders
// {{UPPER_SNAKE}} : ceux-ci + le branding (mail.ts::brandingReplacements).
// {{ECHEANCIER}} est du HTML : une ligne par échéance.
// Module PUR, copié pour Deno (PARTAGES) : ne jamais éditer la copie.
// ============================================================================

export const MENSUALISATION_CONFIRMATION_TEMPLATE_KEY = 'mensualisation_confirmation';

export const DEFAULT_MENSUALISATION_CONFIRMATION_EMAIL = Object.freeze({
  key: MENSUALISATION_CONFIRMATION_TEMPLATE_KEY,
  label: 'Mensualisation — confirmation du prélèvement',
  subject: 'Votre entretien {{ANNEE}} sera réglé par prélèvements',
  html_body: [
    '<p>Bonjour {{PRENOM}},</p>',
    '<p>Nous avons bien reçu votre mandat de prélèvement : l’entretien de votre contrat {{CONTRAT}}, soit {{MONTANT_ANNUEL}} pour l’année, sera réglé en plusieurs prélèvements.</p>',
    '<p>Voici les dates et les montants prévus :</p>',
    '<div style="margin:0 0 16px 0">{{ECHEANCIER}}</div>',
    '<p>Vous vous engagez pour l’année {{ANNEE}}. Si un prélèvement est annulé, le reste de l’année reste dû.</p>',
    '<p>Les pièces éventuelles restent réglées lors de l’entretien.</p>',
    '<p>Pour toute question, répondez simplement à cet e-mail.</p>',
    '<p>À bientôt,<br>{{BRAND_NAME}}</p>',
  ].join(''),
  is_transactional: true,
});

// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/mensualisationEmailTemplates.js — ne pas éditer.
// src/lib/mensualisationEmailTemplates.js
// ============================================================================
// Texte par défaut de l'e-mail de confirmation de la mensualisation : envoyé
// quand le client a signé son mandat de prélèvement pour son contrat d'entretien.
// Même patron que autoRdvEmailTemplates.js : gabarit transactionnel, modifiable
// dans Mailing → Éditeur (registre emailsAutomatiques.js). Placeholders
// {{UPPER_SNAKE}} : ceux-ci + le branding (mail.ts::brandingReplacements).
// {{ECHEANCIER}} est du HTML : une ligne par échéance. {{NOMBRE_PRELEVEMENTS}} : « 12 prélèvements » / « 1 prélèvement ».
// {{PHRASE_CONTRAT}} : la phrase « Votre contrat … est joint à cet e-mail. » quand le PDF est bien en pièce jointe, vide sinon
// (corpsConfirmation) : l'e-mail n'annonce jamais un contrat absent.
// Module PUR, copié pour Deno (PARTAGES) : ne jamais éditer la copie.
// ============================================================================

export const MENSUALISATION_CONFIRMATION_TEMPLATE_KEY = 'mensualisation_confirmation';

/** Phrase qui annonce le contrat en pièce jointe : la valeur de {{PHRASE_CONTRAT}} quand il est joint. */
export const PHRASE_CONTRAT_JOINT = 'Votre contrat de mensualisation est joint à cet e-mail.';

export const DEFAULT_MENSUALISATION_CONFIRMATION_EMAIL = Object.freeze({
  key: MENSUALISATION_CONFIRMATION_TEMPLATE_KEY,
  label: 'Mensualisation — confirmation du prélèvement',
  subject: 'Votre entretien {{ANNEE}} en {{NOMBRE_PRELEVEMENTS}} : confirmation',
  html_body: [
    '<p>Bonjour {{PRENOM}},</p>',
    '<p>Votre mandat de prélèvement est signé.</p>',
    '<p>L’entretien de votre contrat {{CONTRAT}}, soit {{MONTANT_ANNUEL}} pour l’année, sera réglé en {{NOMBRE_PRELEVEMENTS}}. Voici les dates et les montants prévus :</p>',
    '<div style="margin:0 0 16px 0">{{ECHEANCIER}}</div>',
    '<p>{{PHRASE_CONTRAT}}</p>',
    '<p>Vous vous engagez pour l’année {{ANNEE}}. Si un prélèvement est annulé, le reste de l’année reste dû.</p>',
    '<p>Les pièces éventuelles restent réglées lors de l’entretien.</p>',
    '<p>Pour toute question, répondez simplement à cet e-mail.</p>',
    '<p>À bientôt,<br>{{BRAND_NAME}}</p>',
  ].join(''),
  is_transactional: true,
});

/**
 * Corps de l'e-mail de confirmation selon que le contrat est joint ou non. {{PHRASE_CONTRAT}} devient la phrase (contrat
 * joint) ou du vide, et le paragraphe qui ne contenait que lui disparaît. Un texte enregistré avant ce repère n'en a pas :
 * sans contrat joint, son paragraphe « Votre contrat … est joint » (celui du texte par défaut d'alors) est retiré.
 * @param {string} htmlBody
 * @param {boolean} contratJoint
 * @returns {string}
 */
export function corpsConfirmation(htmlBody, contratJoint) {
  const corps = String(htmlBody ?? '');
  if (contratJoint) return corps.replaceAll('{{PHRASE_CONTRAT}}', PHRASE_CONTRAT_JOINT);
  return corps
    .replace(/<p>\s*\{\{PHRASE_CONTRAT\}\}\s*<\/p>/g, '')
    .replaceAll('{{PHRASE_CONTRAT}}', '')
    .replaceAll(`<p>${PHRASE_CONTRAT_JOINT}</p>`, '');
}

// ── Récapitulatif hebdomadaire des incidents ──
// Envoyé par l'edge mensualisation-echeances (action « recap ») chaque lundi à 7 h de Paris, à l'adresse de réponse de
// l'entreprise (à défaut son adresse de contact) : un seul e-mail par entreprise. {{OBJET}} : « Mensualisation : 2 incidents
// cette semaine, 1 toujours ouvert ». {{A_VERIFIER}} (en premier), {{NOUVEAUX}} et {{OUVERTS}} sont du HTML (titre de section et une ligne par incident,
// déjà échappés), vides quand la section l'est. Les anciens {{NOMBRE}} et {{LIGNES}} d'un texte enregistré avant le récapitulatif
// restent remplis par l'edge (nombre total, toutes les lignes, « à vérifier » comprises) : un texte personnalisé ne part jamais avec un repère brut.

export const MENSUALISATION_INCIDENT_TEMPLATE_KEY = 'mensualisation_incident';

export const DEFAULT_MENSUALISATION_INCIDENT_EMAIL = Object.freeze({
  key: MENSUALISATION_INCIDENT_TEMPLATE_KEY,
  label: 'Mensualisation — récapitulatif hebdomadaire des incidents',
  subject: '{{OBJET}}',
  html_body: [
    '<p>Bonjour,</p>',
    '{{A_VERIFIER}}',
    '{{NOUVEAUX}}',
    '{{OUVERTS}}',
    '<p>Ouvrez la fiche du client dans Majord’home pour voir le détail.</p>',
    '<p>{{BRAND_NAME}}</p>',
  ].join(''),
  is_transactional: true,
});

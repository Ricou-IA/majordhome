// supabase/functions/demande-demo/demande.js
// Règles pures de la demande de démonstration (vitrine www.arpet.ai) : contrôle de la saisie et
// contenu de l'e-mail. Testé par scripts/demande-demo.test.mjs.

export const DESTINATAIRE = 'contact@arpet.ai';
export const ORIGINES = Object.freeze(['https://www.arpet.ai', 'https://arpet.ai']);
export const LONGUEUR_MAX = Object.freeze({ nom: 150, contact: 150, metier: 80, taille: 40 });

const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

/** Une seule ligne, sans caractère de contrôle : la valeur va dans l'objet et le corps d'un e-mail. */
function uneLigne(valeur) {
  if (typeof valeur !== 'string') return '';
  return valeur.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * @param {unknown} corps corps JSON reçu
 * @returns {{ ok: true, demande: { nom: string, contact: string, metier: string, taille: string } }
 *   | { ok: false, code: string }}
 */
export function lireDemande(corps) {
  if (!corps || typeof corps !== 'object' || Array.isArray(corps)) return { ok: false, code: 'demande_illisible' };
  // Champ caché du formulaire : un visiteur ne le voit pas, un robot le remplit.
  if (uneLigne(corps.complement)) return { ok: false, code: 'demande_refusee' };
  const demande = {};
  for (const champ of Object.keys(LONGUEUR_MAX)) {
    demande[champ] = uneLigne(corps[champ]);
    if (demande[champ].length > LONGUEUR_MAX[champ]) return { ok: false, code: 'trop_long' };
  }
  if (!demande.nom || !demande.contact || !demande.metier) return { ok: false, code: 'champ_manquant' };
  return { ok: true, demande };
}

/** Adresse de réponse : celle du visiteur quand il a laissé un e-mail, sinon rien. */
export function adresseReponse(contact) {
  return EMAIL_RE.test(contact) ? contact : undefined;
}

/**
 * @param {{ nom: string, contact: string, metier: string, taille: string }} demande
 * @param {(s: string) => string} echapper échappement HTML
 */
export function composerMail(demande, echapper) {
  const lignes = [
    ['Nom et entreprise', demande.nom],
    ['Téléphone ou e-mail', demande.contact],
    ['Métier', demande.metier],
    ['Taille de l’équipe', demande.taille || 'Non précisée'],
  ];
  const rangees = lignes
    .map(([titre, valeur]) =>
      `<tr><td style="padding:6px 16px 6px 0;color:#6b6358">${titre}</td><td style="padding:6px 0"><strong>${echapper(valeur)}</strong></td></tr>`)
    .join('');
  return {
    subject: `Demande de démonstration : ${demande.nom}`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;color:#2b2723"><p>Nouvelle demande de démonstration depuis www.arpet.ai.</p><table style="border-collapse:collapse">${rangees}</table></div>`,
  };
}

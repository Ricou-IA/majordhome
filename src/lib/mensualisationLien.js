// src/lib/mensualisationLien.js
// ============================================================================
// État du bouton « Copier le lien d'adhésion » de la fiche du contrat (mensualisation).
// Fonction PURE : ce qui est ouvert, pourquoi c'est fermé, et l'état en une ligne ; et la copie
// du lien, qui ne le perd jamais quand le presse-papiers refuse.
// ============================================================================

import { ETATS_PAYES, enCentimes } from './mensualisation.js';

const VIVANTES = ['active', 'en_defaut'];

const plus = (n, mot) => (n > 1 ? `${mot}s` : mot);

function resumeMensualisation(mensualisation, echeances) {
  const liste = Array.isArray(echeances) ? echeances : [];
  const total = Number.isInteger(mensualisation.nb_echeances) ? mensualisation.nb_echeances : liste.length;
  const prelevees = liste.filter((e) => ETATS_PAYES.includes(e.etat)).length;
  const base = `Mensualisé, ${prelevees} ${plus(prelevees, 'échéance')} sur ${total} ${plus(prelevees, 'prélevée')}`;
  return mensualisation.etat === 'en_defaut' ? `${base}, incident de paiement à traiter` : base;
}

/** Avertissement du bureau : mandat signé mais échéancier absent chez GoCardless (incident noté par l'edge). */
function resumeIncident(code) {
  return `Prélèvements non programmés chez GoCardless (${code}) — à reprendre`;
}

/**
 * @param {object} p
 * @param {{ status?: string, amount?: number|string|null }} [p.contrat]
 * @param {string|null} [p.clientEmail]
 * @param {{ etat?: string, nb_echeances?: number, incident_code?: string|null }|null} [p.mensualisation] celle de
 *   l'année : vivante, terminée ou résiliée
 * @param {Array<{ etat: string }>} [p.echeances]
 * @returns {{ ouvert: boolean, raison?: string, resume?: string, alerte?: true }}
 */
export function etatLienAdhesion({ contrat, clientEmail, mensualisation, echeances } = {}) {
  const r = etatSansIncident({ contrat, clientEmail, mensualisation, echeances });
  const incident = typeof mensualisation?.incident_code === 'string' && mensualisation.incident_code.trim();
  return incident ? { ...r, resume: resumeIncident(incident), alerte: true } : r;
}

function etatSansIncident({ contrat, clientEmail, mensualisation, echeances }) {
  const etat = mensualisation?.etat;

  // Résiliée cette année : l'edge refuse un nouveau lien (une ré-adhésion sur le solde dû est de la tranche 2).
  if (etat === 'resiliee') {
    return { ouvert: false, raison: 'Mensualisation résiliée cette année : pas de nouveau lien (ré-adhésion prévue en tranche 2)' };
  }

  // Mandat à signer : le lien peut être renvoyé tant que le client n'a pas fini.
  const enAttente = etat === 'en_attente_mandat';
  // Déjà mensualisé : plus d'offre, on montre où en est le contrat.
  if (VIVANTES.includes(etat) || etat === 'terminee') {
    return {
      ouvert: false,
      raison: 'Ce contrat est déjà mensualisé cette année.',
      resume: resumeMensualisation(mensualisation, echeances),
    };
  }

  const resume = enAttente ? 'Mandat en attente de signature' : undefined;
  const ferme = (raison) => ({ ouvert: false, raison, ...(resume ? { resume } : {}) });

  if (contrat?.status !== 'active') return ferme('Le contrat n’est pas en cours : le lien ne peut pas être créé.');
  if (enCentimes(contrat?.amount) <= 0) return ferme('Le contrat n’a pas de montant : le lien ne peut pas être créé.');
  if (typeof clientEmail !== 'string' || !clientEmail.trim()) return ferme('Le client n’a pas d’adresse e-mail : renseignez-la sur sa fiche.');

  return resume ? { ouvert: true, resume } : { ouvert: true };
}

/**
 * Copie le lien dans le presse-papiers. Presse-papiers absent ou refusé (page non sécurisée, permission, navigateur) :
 * `{ copie: false, url }`, pour que l'écran montre le lien à sélectionner au lieu de le perdre.
 * @param {string} url
 * @param {{ writeText?: (t: string) => Promise<void> }|undefined} presse navigator.clipboard
 * @returns {Promise<{ copie: true } | { copie: false, url: string }>}
 */
export async function copierLien(url, presse) {
  if (typeof presse?.writeText !== 'function') return { copie: false, url };
  try {
    await presse.writeText(url);
    return { copie: true };
  } catch {
    return { copie: false, url };
  }
}

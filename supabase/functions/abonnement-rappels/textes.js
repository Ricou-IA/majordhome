// supabase/functions/abonnement-rappels/textes.js
// Textes des rappels d'abonnement. Module pur, testé par scripts/abonnement-rappels.test.mjs.

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

function jourMois(iso) {
  const [, m, j] = String(iso).split('-').map(Number);
  return `${j === 1 ? '1er' : j} ${MOIS[m - 1]}`;
}

/**
 * @param {{ type: 'essai_j7'|'essai_veille'|'paiement_refuse', jour_vise: string, fermeture_le: string|null }} rappel
 * @param {string} appUrl
 * @returns {{ subject: string, html: string }}
 */
export function composerRappel(rappel, appUrl) {
  let subject;
  let texte;
  let bouton;
  if (rappel.type === 'paiement_refuse') {
    subject = 'Votre paiement Arpet n’a pas abouti';
    texte = 'Votre paiement n’a pas abouti. Mettez à jour votre moyen de paiement.';
    if (rappel.fermeture_le) texte += ` Sans paiement, l’accès de votre entreprise ferme le ${jourMois(rappel.fermeture_le)}.`;
    bouton = 'Mettre à jour mon paiement';
  } else if (rappel.type === 'essai_j7' || rappel.type === 'essai_veille') {
    const jour = jourMois(rappel.jour_vise);
    subject = `Votre mois offert se termine le ${jour}`;
    texte = `Votre mois offert Arpet se termine le ${jour}. Abonnez-vous pour continuer. Sans abonnement, l’accès ferme et vos données sont conservées.`;
    bouton = 'S’abonner';
  } else {
    throw new Error(`rappel inconnu : ${rappel.type}`);
  }
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#292524;max-width:520px">
<p>Bonjour,</p>
<p>${texte}</p>
<p><a href="${appUrl}/settings/abonnement" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#292524;color:#ffffff;text-decoration:none">${bouton}</a></p>
<p>Une question ? Répondez à cet e-mail.</p>
<p>L’équipe Arpet</p>
</div>`;
  return { subject, html };
}

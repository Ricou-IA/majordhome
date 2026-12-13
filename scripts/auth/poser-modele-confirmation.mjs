// Pose le modèle de l'e-mail de confirmation d'adresse (supabase/templates/confirmation.html) et son objet
// dans les réglages d'authentification du projet, par l'API de management.
//
//   node scripts/auth/poser-modele-confirmation.mjs --essai   → montre ce qui serait envoyé, n'écrit rien
//   node scripts/auth/poser-modele-confirmation.mjs           → écrit, puis relit et compare
//
// À ne lancer que sur le oui d'Eric, et APRÈS la mise en ligne de la page /auth/callback qui sait lire le
// jeton (src/lib/inscription.js, jetonDuLien) : sinon le lien de l'e-mail mène à « Ce lien n'a pas fonctionné ».
// N'écrit que deux réglages (objet et modèle de la confirmation) ; ni l'expéditeur ni le service d'envoi.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PROJET = 'ejqqqwudmizqisdkxohw';
const OBJET = 'Confirmez votre adresse pour ouvrir votre espace Arpet';
const racine = fileURLToPath(new URL('../..', import.meta.url));
const essai = process.argv.includes('--essai');

const modele = readFileSync(`${racine}/supabase/templates/confirmation.html`, 'utf8')
  .replace(/<!--[\s\S]*?-->\s*/, '') // le commentaire d'en-tête reste dans le dépôt, pas dans l'e-mail
  .replace(/\r\n/g, '\n')
  .trim();

for (const attendu of ['{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=email']) {
  if (!modele.includes(attendu)) throw new Error(`Modèle sans son lien à jeton : ${attendu}`);
}
if (modele.includes('ConfirmationURL')) throw new Error('Le modèle ne doit pas porter ConfirmationURL (lien qui ne connecte que dans un navigateur).');

const corps = { mailer_subjects_confirmation: OBJET, mailer_templates_confirmation_content: modele };

if (essai) {
  console.log(`Essai, rien n'est écrit.\nObjet : ${OBJET}\nModèle : ${modele.length} caractères\n\n${modele}`);
  process.exit(0);
}

const env = readFileSync(`${racine}/.env.local`, 'utf8');
const jeton = (env.match(/^SUPABASE_ACCESS_TOKEN=(.*)$/m)?.[1] || '').replace(/["'\r]/g, '').trim();
if (!jeton) throw new Error('SUPABASE_ACCESS_TOKEN absent de .env.local');

const adresse = `https://api.supabase.com/v1/projects/${PROJET}/config/auth`;
const entetes = { Authorization: `Bearer ${jeton}`, 'Content-Type': 'application/json' };

const ecriture = await fetch(adresse, { method: 'PATCH', headers: entetes, body: JSON.stringify(corps) });
if (!ecriture.ok) throw new Error(`Écriture refusée (${ecriture.status}) : ${(await ecriture.text()).slice(0, 300)}`);

const relu = await (await fetch(adresse, { headers: entetes })).json();
const memeObjet = relu.mailer_subjects_confirmation === OBJET;
const memeModele = (relu.mailer_templates_confirmation_content || '').trim() === modele;
console.log(`Objet posé : ${memeObjet ? 'oui' : 'NON'} · modèle posé : ${memeModele ? 'oui' : 'NON'}`);
if (!memeObjet || !memeModele) process.exit(1);

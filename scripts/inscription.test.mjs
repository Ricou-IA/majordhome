import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MOT_DE_PASSE_MIN, CODES_REFUS, validerInscription, metadonneesInscription, issueInscription,
  doitFinaliser, codeRefus, messageRefus, retourDuLien, jetonDuLien, issueDuJeton,
} from '../src/lib/inscription.js';

const BON = { entreprise: 'Démonstration', nom: 'Camille Durand', email: 'gerant@exemple.fr', motDePasse: 'motdepasse' };

test('un formulaire correct passe', () => {
  assert.deepEqual(validerInscription(BON), {});
  assert.equal(MOT_DE_PASSE_MIN, 8);
});

test('le nom de l’entreprise fait de 2 à 120 caractères, blancs des bords retirés', () => {
  for (const entreprise of ['A', '   ', ' A ', 'x'.repeat(121), '', undefined]) {
    assert.ok(validerInscription({ ...BON, entreprise }).entreprise, `refusé : ${JSON.stringify(entreprise)}`);
  }
  assert.equal(validerInscription({ ...BON, entreprise: 'x'.repeat(120) }).entreprise, undefined);
  assert.equal(validerInscription({ ...BON, entreprise: '  AB  ' }).entreprise, undefined);
});

test('le nom de la personne, l’adresse et le mot de passe sont contrôlés', () => {
  assert.ok(validerInscription({ ...BON, nom: '  ' }).nom);
  for (const email of ['a@b', 'sans-arobase', '', 'a b@exemple.fr', '@exemple.fr']) {
    assert.ok(validerInscription({ ...BON, email }).email, `refusé : ${email}`);
  }
  assert.equal(validerInscription({ ...BON, email: '  Gerant@Exemple.fr ' }).email, undefined);
  assert.equal(validerInscription({ ...BON, motDePasse: '1234567' }).motDePasse, 'Au moins 8 caractères.');
  assert.equal(validerInscription({ ...BON, motDePasse: '12345678' }).motDePasse, undefined);
  assert.deepEqual(Object.keys(validerInscription({})).sort(), ['email', 'entreprise', 'motDePasse', 'nom']);
});

test('conditions de vente : case exigée seulement quand une version est publiée', () => {
  const version = { version: '2027-01', url: 'https://exemple.fr/c.pdf' };
  assert.deepEqual(validerInscription({ ...BON, conditions: null }, null), {});
  // Non cochée, ou cochée pour un texte remplacé depuis.
  for (const conditions of [null, undefined, true, '', '2026-12']) {
    assert.deepEqual(Object.keys(validerInscription({ ...BON, conditions }, version)), ['conditions']);
    assert.equal('conditions_version' in metadonneesInscription({ ...BON, conditions }, version), false);
  }
  assert.deepEqual(validerInscription({ ...BON, conditions: '2027-01' }, version), {});
  assert.equal(metadonneesInscription({ ...BON, conditions: '2027-01' }, version).conditions_version, '2027-01');
  assert.equal('conditions_version' in metadonneesInscription({ ...BON, conditions: '2027-01' }, null), false);
  assert.equal(codeRefus({ message: 'conditions_a_accepter' }), 'conditions_a_accepter');
});

test('les métadonnées portent le nom de l’entreprise et celui de la personne, sans blancs', () => {
  assert.deepEqual(
    metadonneesInscription({ entreprise: '  Démonstration  ', nom: ' Camille Durand ' }),
    { entreprise_nom: 'Démonstration', full_name: 'Camille Durand' },
  );
});

test('issue d’une inscription', () => {
  assert.equal(issueInscription({ data: { user: { identities: [{}] }, session: null }, error: null }).issue, 'a_confirmer');
  assert.equal(issueInscription({ data: { user: { identities: [] }, session: null }, error: null }).issue, 'deja_inscrit');
  assert.equal(issueInscription({ data: { user: { identities: [{}] }, session: { access_token: 'x' } }, error: null }).issue, 'connecte');
  assert.equal(issueInscription({ data: null, error: null }).issue, 'erreur');
  assert.equal(issueInscription(undefined).issue, 'erreur');
});

test('chaque erreur d’inscription a son message français', () => {
  const erreurs = [
    { code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' },
    { code: 'weak_password', message: 'Password should be at least 6 characters' },
    { code: 'email_address_invalid', message: 'Email address is invalid' },
    { code: 'signup_disabled', message: 'Signups not allowed for this instance' },
    { code: 'user_already_exists', message: 'User already registered' },
    new TypeError('Failed to fetch'),
    { message: 'Something unexpected' },
  ];
  const messages = erreurs.map((error) => {
    const r = issueInscription({ data: null, error });
    assert.equal(r.issue, 'erreur');
    assert.ok(r.message.length > 10);
    assert.doesNotMatch(r.message, /rate limit|Password should|invalid|Signups|registered|Failed to fetch|unexpected/i);
    return r.message;
  });
  assert.equal(new Set(messages).size, erreurs.length);
});

const COMPTE = { email_confirmed_at: '2026-12-13T10:00:00Z', user_metadata: { entreprise_nom: 'Démonstration' } };
const PRET = { user: COMPTE, profilAbsent: true, issue: 'aucune', estClient: false };

test('on finalise un compte confirmé, sans profil, sans entreprise, qui porte le nom', () => {
  assert.equal(doitFinaliser(PRET), true);
});

test('on ne finalise dans aucun autre cas', () => {
  const non = [
    { ...PRET, user: { ...COMPTE, email_confirmed_at: null } },
    { ...PRET, user: { ...COMPTE, user_metadata: {} } },
    { ...PRET, user: { ...COMPTE, user_metadata: { entreprise_nom: '   ' } } },
    { ...PRET, user: { ...COMPTE, user_metadata: { entreprise_nom: 42 } } },
    { ...PRET, user: { ...COMPTE, user_metadata: null } },
    { ...PRET, user: null },
    { ...PRET, profilAbsent: false },
    { ...PRET, profilAbsent: undefined },
    { ...PRET, issue: 'inconnue' },
    { ...PRET, issue: 'connue' },
    { ...PRET, estClient: true },
    { ...PRET, estClient: undefined },
    {},
  ];
  non.forEach((cas, i) => assert.equal(doitFinaliser(cas), false, `cas ${i}`));
  assert.equal(doitFinaliser(), false);
});

test('le code d’un refus se lit dans le message de l’exception', () => {
  assert.equal(CODES_REFUS.length, 7);
  for (const code of CODES_REFUS) {
    assert.equal(codeRefus({ message: code, code: code === 'nom_entreprise_manquant' ? '22023' : '42501' }), code);
  }
  for (const autre of [{ message: 'JWT expired' }, null, undefined, new TypeError('Failed to fetch'), { message: '' }, 'deja']) {
    assert.equal(codeRefus(autre), 'panne');
  }
});

test('chaque refus a un titre et un texte en clair', () => {
  for (const code of [...CODES_REFUS, 'panne']) {
    const m = messageRefus(code);
    assert.ok(m.titre.length > 5 && m.texte.length > 10, code);
    assert.doesNotMatch(m.titre + m.texte, new RegExp(CODES_REFUS.join('|')), code);
    assert.equal(typeof m.reessayer, 'boolean');
  }
  assert.deepEqual(
    [...CODES_REFUS, 'panne'].filter((c) => messageRefus(c).reessayer).sort(),
    ['email_non_confirme', 'non_authentifie', 'panne'],
  );
  assert.deepEqual(messageRefus('inconnu_au_bataillon'), messageRefus('panne'));
});

test('retour du lien de confirmation', () => {
  assert.equal(retourDuLien({ search: '?code=abc', hash: '', session: { user: {} } }), 'connecte');
  assert.equal(retourDuLien({ search: '', hash: '', session: { user: {} } }), 'connecte');
  assert.equal(retourDuLien({ search: '?code=abc', hash: '', session: null }), 'confirme_ailleurs');
  assert.equal(retourDuLien({ search: '?error=access_denied&error_code=otp_expired', hash: '', session: null }), 'lien_expire');
  assert.equal(retourDuLien({ search: '', hash: '#error=access_denied&error_code=otp_expired&error_description=x', session: null }), 'lien_expire');
  assert.equal(retourDuLien({ search: '?error=server_error', hash: '', session: null }), 'lien_invalide');
  assert.equal(retourDuLien({ search: '', hash: '', session: null }), 'lien_invalide');
  assert.equal(retourDuLien(), 'lien_invalide');
});

test('jeton du lien : le lien de l’e-mail porte un jeton que la page vérifie elle-même', () => {
  assert.deepEqual(jetonDuLien({ search: '?token_hash=abc123&type=email' }), { token_hash: 'abc123', type: 'email' });
  assert.deepEqual(jetonDuLien({ search: '?type=signup&token_hash=xyz' }), { token_hash: 'xyz', type: 'signup' });
  // Un type inconnu, un jeton vide ou l'ancien lien (code) : pas de jeton.
  assert.equal(jetonDuLien({ search: '?token_hash=abc&type=recovery' }), null);
  assert.equal(jetonDuLien({ search: '?token_hash=&type=email' }), null);
  assert.equal(jetonDuLien({ search: '?token_hash=abc' }), null);
  assert.equal(jetonDuLien({ search: '?code=abc' }), null);
  assert.equal(jetonDuLien(), null);
});

test('issue de la vérification du jeton', () => {
  assert.equal(issueDuJeton({ data: { session: { user: {} } }, error: null }), 'connecte');
  assert.equal(issueDuJeton({ data: { session: null }, error: { code: 'otp_expired' } }), 'lien_expire');
  assert.equal(issueDuJeton({ data: null, error: { message: 'Email link is invalid or has expired' } }), 'lien_expire');
  assert.equal(issueDuJeton({ data: null, error: { code: 'unexpected_failure' } }), 'lien_invalide');
  // Vérifié sans session rendue : on ne dit jamais « connecté ».
  assert.equal(issueDuJeton({ data: { session: null }, error: null }), 'lien_invalide');
  assert.equal(issueDuJeton(), 'lien_invalide');
});

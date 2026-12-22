// Demande de démonstration de la vitrine : contrôle de la saisie et contenu de l'e-mail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { adresseReponse, composerMail, lireDemande } from '../supabase/functions/demande-demo/demande.js';

const bonne = { nom: 'Camille Essai, Chauffage Essai', contact: 'camille@example.com', metier: 'Chauffage', taille: '2 à 5' };
const echapper = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

test('une demande complète est acceptée telle quelle', () => {
  assert.deepEqual(lireDemande(bonne), { ok: true, demande: bonne });
});

test('la taille est facultative, les trois autres champs non', () => {
  assert.equal(lireDemande({ ...bonne, taille: undefined }).ok, true);
  for (const champ of ['nom', 'contact', 'metier']) {
    assert.equal(lireDemande({ ...bonne, [champ]: '   ' }).code, 'champ_manquant');
  }
});

test('le champ caché rempli, un corps illisible ou trop long sont refusés', () => {
  assert.equal(lireDemande({ ...bonne, complement: 'x' }).code, 'demande_refusee');
  for (const corps of [null, 'texte', [], 3]) assert.equal(lireDemande(corps).code, 'demande_illisible');
  assert.equal(lireDemande({ ...bonne, nom: 'a'.repeat(151) }).code, 'trop_long');
});

test('un retour à la ligne ne passe pas dans l’objet de l’e-mail', () => {
  const { demande } = lireDemande({ ...bonne, nom: 'Camille\r\nBcc: tiers@example.com' });
  assert.equal(composerMail(demande, echapper).subject, 'Demande de démonstration : Camille Bcc: tiers@example.com');
});

test('la réponse va au visiteur seulement s’il a laissé un e-mail', () => {
  assert.equal(adresseReponse('camille@example.com'), 'camille@example.com');
  assert.equal(adresseReponse('06 00 00 00 00'), undefined);
  assert.equal(adresseReponse('a@example.com, b@example.com'), undefined);
});

test('la saisie est échappée dans le corps', () => {
  const { html } = composerMail({ ...bonne, nom: '<img src=x>' }, echapper);
  assert.ok(html.includes('&lt;img src=x&gt;') && !html.includes('<img'));
});

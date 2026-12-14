// scripts/ia/gardes.test.mjs — ordre des gardes et état de préparation de l'edge ia-notice
// node --test scripts/ia/gardes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ordreDesGardes, etatPreparation, gardesAppareil, documentsUtilisables, empreinteReleve, statutDocument, pagesRestantes,
  PAGES_PAR_LOT, consigneTranscription, lireTranscription, assemblerDocuments, creditsMaxQuestion, creditsMaxPreparation,
  COLONNES_NOMENCLATURE, reponseAGarder, MAX_TOKENS_TRANSCRIPTION, decisionApresEchec, documentTropLourd, OCTETS_MAX, pagesOmises, SYSTEM_TRANSCRIPTION,
} from '../../supabase/functions/ia-notice/gardes.js';
import { USAGES } from '../../supabase/functions/_shared/ia/credits.js';

const client = { nom: 'Durand', prenom: 'Paul', societe: null, telephone: '06 12 34 56 78', telephone2: null, email: 'paul.durand@exemple.fr' };
const appareil = { id: 'e1', equipment_model_id: 'm1' };
const base = { moduleOuvert: true, droit: true, appareil, demande: 'Le poêle affiche une alarme', client };

test('tout est en ordre : aucune garde', () => {
  assert.equal(ordreDesGardes(base), null);
});

test('module fermé avant tout, même sans droit ni appareil', () => {
  assert.equal(ordreDesGardes({ ...base, moduleOuvert: false, droit: false, appareil: null, demande: '' }), 'module_ferme');
  assert.equal(ordreDesGardes({ ...base, moduleOuvert: undefined }), 'module_ferme');
});

test('droit absent : droit_requis (valeur non booléenne refusée)', () => {
  assert.equal(ordreDesGardes({ ...base, droit: false }), 'droit_requis');
  assert.equal(ordreDesGardes({ ...base, droit: null }), 'droit_requis');
  assert.equal(ordreDesGardes({ ...base, droit: 'true' }), 'droit_requis');
});

test('appareil inconnu : equipement_introuvable', () => {
  assert.equal(ordreDesGardes({ ...base, appareil: null }), 'equipement_introuvable');
});

test('appareil sans modèle fabricant : sans_modele, avant le contrôle de la demande', () => {
  assert.equal(ordreDesGardes({ ...base, appareil: { id: 'e1', equipment_model_id: null } }), 'sans_modele');
  assert.equal(ordreDesGardes({ ...base, appareil: { id: 'e1' }, demande: '' }), 'sans_modele');
});

test('demande contenant le nom de famille du client : donnee_client', () => {
  assert.equal(ordreDesGardes({ ...base, demande: 'Poêle de M. Durand en alarme' }), 'donnee_client');
});

test('demande vide ou trop longue : codes de controlerDemande', () => {
  assert.equal(ordreDesGardes({ ...base, demande: '   ' }), 'demande_vide');
  assert.equal(ordreDesGardes({ ...base, demande: 'a'.repeat(5000) }), 'demande_trop_longue');
});

test('etatPreparation : un document en cours suffit à rendre en_cours', () => {
  assert.equal(etatPreparation([{ statut: 'pret' }, { statut: 'en_cours' }]), 'en_cours');
});

test('etatPreparation : aucun document = a_preparer', () => {
  assert.equal(etatPreparation([]), 'a_preparer');
  assert.equal(etatPreparation(undefined), 'a_preparer');
});

test('etatPreparation : à préparer prime, tout prêt = pret', () => {
  assert.equal(etatPreparation([{ statut: 'en_cours' }, { statut: 'a_preparer' }]), 'a_preparer');
  assert.equal(etatPreparation([{ statut: 'pret' }, { statut: 'pret' }]), 'pret');
});

test('etatPreparation : un document en échec est écarté ; tous en échec = echec', () => {
  assert.equal(etatPreparation([{ statut: 'pret' }, { statut: 'echec' }]), 'pret');
  assert.equal(etatPreparation([{ statut: 'echec' }, { statut: 'echec' }]), 'echec');
});

test('etatPreparation : un statut inconnu compte comme à préparer', () => {
  assert.equal(etatPreparation([{ statut: 'pret' }, { statut: 'bizarre' }]), 'a_preparer');
});

// ── Règles pures de la préparation et de la question ──────────────────────────────────────────────────────────

test('gardesAppareil : même ordre que ordreDesGardes, modèle exigé ou non', () => {
  assert.equal(gardesAppareil({ moduleOuvert: false, droit: true, appareil, exigerModele: true }), 'module_ferme');
  assert.equal(gardesAppareil({ moduleOuvert: true, droit: false, appareil, exigerModele: true }), 'droit_requis');
  assert.equal(gardesAppareil({ moduleOuvert: true, droit: true, appareil: null, exigerModele: false }), 'equipement_introuvable');
  assert.equal(gardesAppareil({ moduleOuvert: true, droit: true, appareil: { id: 'e' }, exigerModele: true }), 'sans_modele');
  assert.equal(gardesAppareil({ moduleOuvert: true, droit: true, appareil: { id: 'e' }, exigerModele: false }), null);
});

test('documentsUtilisables : PDF seulement, notice puis procédure puis fiche technique', () => {
  const d = (id, type, mime = 'application/pdf', created_at = '2026-01-01') => ({ id, document_type: type, mime_type: mime, created_at });
  const r = documentsUtilisables([
    d('f', 'fiche_technique'), d('v', 'vue_eclatee'), d('p', 'procedure'), d('n2', 'notice', 'application/pdf', '2026-02-01'),
    d('n1', 'notice'), d('i', 'notice', 'image/webp'), d('a', 'autre'),
  ]);
  assert.deepEqual(r.map((x) => x.id), ['n1', 'n2', 'p', 'f']);
  assert.deepEqual(documentsUtilisables(null), []);
});

test('empreinteReleve : etag lu dans le chemin rangé par contenu, sinon null', () => {
  assert.equal(empreinteReleve('3c68/equipment-models/site/doc-abc-123.pdf'), 'etag:abc-123');
  assert.equal(empreinteReleve('3c68/equipment-models/site/doc-ABC.PDF'), 'etag:abc');
  assert.equal(empreinteReleve('3c68/equipment-models/notice.pdf'), null);
  assert.equal(empreinteReleve('3c68/equipment-models/site/img-12.webp'), null);
  assert.equal(empreinteReleve(null), null);
});

test('statutDocument : ligne absente, prête, en cours, échec récent ou de plus de 24 h', () => {
  const maintenant = Date.parse('2026-11-29T12:00:00Z');
  assert.equal(statutDocument(null, maintenant), 'a_preparer');
  assert.equal(statutDocument({ statut: 'pret' }, maintenant), 'pret');
  assert.equal(statutDocument({ statut: 'en_cours' }, maintenant), 'en_cours');
  assert.equal(statutDocument({ statut: 'echec', termine_at: '2026-11-29T01:00:00Z' }, maintenant), 'echec');
  assert.equal(statutDocument({ statut: 'echec', termine_at: '2026-11-27T01:00:00Z' }, maintenant), 'a_preparer');
});

test('pagesRestantes : pages à lire moins les pages déjà présentes', () => {
  assert.deepEqual(pagesRestantes([2, 9, 18, 54], [{ page: 9, texte: 'x' }, { page: 1, texte: 'y' }]), [2, 18, 54]);
  assert.deepEqual(pagesRestantes([], []), []);
  assert.equal(PAGES_PAR_LOT, 4);
  assert.equal(MAX_TOKENS_TRANSCRIPTION, 16000);
});

test("consigneTranscription : numéros d'origine dans l'ordre, séparateur demandé", () => {
  const t = consigneTranscription([2, 9, 18]);
  assert.match(t, /=== PAGE <numéro> ===/);
  assert.match(t, /2, 9, 18/);
  assert.match(t, /1re page du PDF est la page 2/);
});

test('lireTranscription : découpe par séparateur, ne garde que les pages demandées, première occurrence', () => {
  const texte = 'préambule\n=== PAGE 2 ===\nAllumage du poêle\n===PAGE 9===\nNettoyage\n=== PAGE 77 ===\ninventée\n=== PAGE 2 ===\ndoublon';
  const r = lireTranscription(texte, [2, 9, 18], { complet: true });
  assert.deepEqual(r.pages, [{ page: 2, texte: 'Allumage du poêle' }, { page: 9, texte: 'Nettoyage' }]);
  assert.deepEqual(r.manquantes, [18]);
});

test('lireTranscription : réponse coupée (max_tokens) → la dernière page rendue est retirée', () => {
  const r = lireTranscription('=== PAGE 2 ===\nA\n=== PAGE 9 ===\nB coup', [2, 9, 18], { complet: false });
  assert.deepEqual(r.pages, [{ page: 2, texte: 'A' }]);
  assert.deepEqual(r.manquantes, [9, 18]);
});

test('lireTranscription : texte sans séparateur → rien', () => {
  const r = lireTranscription('Je ne peux pas', [2], { complet: true });
  assert.deepEqual(r.pages, []);
  assert.deepEqual(r.manquantes, [2]);
});

test("assemblerDocuments : pages vides retirées, plafond en pages entières, notice d'abord", () => {
  const docs = [
    { titre: 'Notice', pages: [{ page: 1, texte: 'a'.repeat(40) }, { page: 2, texte: '' }, { page: 3, texte: 'b'.repeat(40) }] },
    { titre: 'Fiche', pages: [{ page: 1, texte: 'c'.repeat(40) }] },
  ];
  const r = assemblerDocuments(docs, 90);
  assert.equal(r.tronque, true);
  assert.deepEqual(r.documents.map((d) => d.pages.map((p) => p.page)), [[1, 3]]);
  const tout = assemblerDocuments(docs, 1000);
  assert.equal(tout.tronque, false);
  assert.equal(tout.documents.length, 2);
});

test("creditsMaxQuestion : au moins l'estimation, croît avec la taille", () => {
  const petit = creditsMaxQuestion({ caracteresDocuments: 1000, caracteresReste: 500, maxTokens: 4096 });
  assert.ok(petit >= USAGES.question_notice.estimation);
  const gros = creditsMaxQuestion({ caracteresDocuments: 1_000_000, caracteresReste: 500, maxTokens: 4096 });
  assert.ok(gros > petit);
  assert.ok(Number.isInteger(gros));
});

test('creditsMaxPreparation : entier ≥ 1, croît avec les pages', () => {
  const un = creditsMaxPreparation(1, MAX_TOKENS_TRANSCRIPTION);
  assert.ok(un >= 1 && Number.isInteger(un));
  assert.ok(creditsMaxPreparation(PAGES_PAR_LOT, MAX_TOKENS_TRANSCRIPTION) > un);
});

test("reponseAGarder : la ligne de nomenclature ne garde que les colonnes autorisées (aucun prix d'achat)", () => {
  assert.ok(!COLONNES_NOMENCLATURE.includes('purchase_price_ht'));
  assert.ok(!COLONNES_NOMENCLATURE.includes('selling_price_ht'));
  assert.ok(!COLONNES_NOMENCLATURE.includes('taux_remise'));
  const verif = {
    ok: true, reponse: 'Changez le joint.', rienTrouve: false, citations: [{ document: 1, page: 3 }], etapes: ['Ouvrir'],
    pieces: [{ reference: '41', designation: 'Joint', pourquoi: '', statut: 'trouvee',
      ligne: { id: 'l1', repere: '12', piece_reference: '41', piece_name: 'Joint', purchase_price_ht: 9, selling_price_ht: 20, taux_remise: 0.3, prix_public_ht: 15 } }],
  };
  const g = reponseAGarder(verif, [{ rang: 1, id: 'd1', titre: 'Notice' }], { tronque: false });
  assert.deepEqual(Object.keys(g.pieces[0].ligne).sort(), ['id', 'piece_name', 'piece_reference', 'prix_public_ht', 'repere']);
  assert.equal(g.rien_trouve, false);
  assert.deepEqual(g.documents, [{ rang: 1, id: 'd1', titre: 'Notice' }]);
  assert.equal(JSON.stringify(g).includes('purchase'), false);
  assert.equal(reponseAGarder({ ...verif, pieces: [{ ...verif.pieces[0], statut: 'a_verifier', ligne: null }] }, [], {}).pieces[0].ligne, null);
});

// ── Correctif round 1 ─────────────────────────────────────────────────────────────────────────────────────────

test('decisionApresEchec : refus du modèle, 413, 422 → pages abandonnées ; délai sans texte, 400 → essai compté ; le reste → réessayer', () => {
  assert.equal(decisionApresEchec({ transitoire: false, refus: true, statut: null }), 'abandonner_pages');
  for (const statut of [413, 422]) assert.equal(decisionApresEchec({ transitoire: false, refus: false, statut }), 'abandonner_pages', String(statut));
  // 400 : peut-être une erreur de configuration commune à tous les documents → jamais un abandon d'emblée
  assert.equal(decisionApresEchec({ transitoire: false, refus: false, statut: 400 }), 'compter_essai');
  assert.equal(decisionApresEchec({ transitoire: true, refus: false, delaiSansTexte: true, statut: null }), 'compter_essai');
  for (const statut of [401, 403, 404, null]) assert.equal(decisionApresEchec({ transitoire: false, refus: false, statut }), 'reessayer_plus_tard', String(statut));
  for (const statut of [408, 429, 500, 529, null]) assert.equal(decisionApresEchec({ transitoire: true, refus: false, statut }), 'reessayer_plus_tard', String(statut));
  // délai AVEC du texte reçu (sans garderPartiel) : passager, pas un essai raté
  assert.equal(decisionApresEchec({ transitoire: true, refus: false, delaiSansTexte: false, statut: null }), 'reessayer_plus_tard');
});

test('decisionApresEchec + essaisSansTexte : trois 400 consécutifs sur le même lot → abandon au 3e', () => {
  let qualite = null;
  const lot = [3, 4];
  const issues = [];
  for (let i = 0; i < 3; i++) {
    assert.equal(decisionApresEchec({ transitoire: false, refus: false, statut: 400 }), 'compter_essai');
    const c = essaisSansTexte(qualite, lot);
    issues.push(c.abandonner);
    qualite = { essais_sans_texte: c.essais, lot_essai: c.lotEssai };
  }
  assert.deepEqual(issues, [false, false, true]);
});

test('lireTranscription : séparateurs décorés en Markdown, casse indifférente', () => {
  const texte = [
    '**=== PAGE 2 ===**', 'Allumage',
    '### === Page 9 ===', 'Nettoyage',
    '`=== PAGE 18 ===`', 'Alarmes',
    '## PAGE 21', 'Pièces',
    '> === page 30 ===', 'Garantie',
  ].join('\n');
  const r = lireTranscription(texte, [2, 9, 18, 21, 30], { complet: true });
  assert.deepEqual(r.pages, [
    { page: 2, texte: 'Allumage' }, { page: 9, texte: 'Nettoyage' }, { page: 18, texte: 'Alarmes' },
    { page: 21, texte: 'Pièces' }, { page: 30, texte: 'Garantie' },
  ]);
  assert.deepEqual(r.manquantes, []);
});

test('lireTranscription : un pied de page « Page 12 sur 22 » ou « Page 12 » nu ne coupe pas la page', () => {
  const r = lireTranscription('=== PAGE 11 ===\nTexte\nPage 12 sur 22\nPage 12\nSuite', [11, 12], { complet: true });
  assert.deepEqual(r.pages, [{ page: 11, texte: 'Texte\nPage 12 sur 22\nPage 12\nSuite' }]);
  assert.deepEqual(r.manquantes, [12]);
});

test('lireTranscription : abandon par délai traité comme réponse coupée (dernière page retirée)', () => {
  const r = lireTranscription('=== PAGE 2 ===\nA\n=== PAGE 9 ===\nB\n=== PAGE 18 ===\nC coup', [2, 9, 18, 21], { complet: false });
  assert.deepEqual(r.pages.map((p) => p.page), [2, 9]);
  assert.deepEqual(r.manquantes, [18, 21]);
});

test('creditsMaxPreparation : un lot plein tient dans quelques dizaines de crédits', () => {
  const lot = creditsMaxPreparation(PAGES_PAR_LOT, MAX_TOKENS_TRANSCRIPTION);
  assert.ok(lot >= 10 && lot <= 20, String(lot)); // 4 × 3 000 + 1 000 jetons à 2 $/M + 8 000 à 10 $/M ≈ 0,106 $ → 11
});

test('documentTropLourd : d’après la taille enregistrée, inconnue = non', () => {
  assert.equal(documentTropLourd({ file_size: OCTETS_MAX + 1 }), true);
  assert.equal(documentTropLourd({ file_size: OCTETS_MAX }), false);
  assert.equal(documentTropLourd({ file_size: null }), false);
  assert.equal(documentTropLourd({}), false);
});

test("codes rendus par l'edge : tous dans IA_CODES (messages synchronisés)", async () => {
  const { readFileSync } = await import('node:fs');
  const { IA_CODES } = await import('../../src/lib/ia/codes.js');
  const source = readFileSync(new URL('../../supabase/functions/ia-notice/index.ts', import.meta.url), 'utf8');
  const codes = [...source.matchAll(/refus\("([a-z_]+)"/g)].map((m) => m[1]);
  assert.ok(codes.length > 10);
  for (const c of codes) assert.ok(IA_CODES.includes(c), `code ${c} absent de IA_CODES`);
});

// ── Correctif round 2 ─────────────────────────────────────────────────────────────────────────────────────────
import { essaisSansTexte, issueDuLot, stockageIntrouvable, ESSAIS_SANS_TEXTE_MAX } from '../../supabase/functions/ia-notice/gardes.js';

test('issueDuLot : un lot refusé n’emporte pas les lots déjà transcrits (document scanné)', () => {
  // Lots 1 et 2 transcrits lors d'appels précédents, lot 3 refusé (pages notées vides), aucune page de texte brut.
  const deja = [{ page: 1, texte: 'Allumage' }, { page: 2, texte: 'Réglages' }, { page: 5, texte: '' }];
  const r = issueDuLot({
    restantes: [9, 10], ecrites: [{ page: 9, texte: '' }, { page: 10, texte: '' }], pagesTexte: [], deja, erreurSansTexte: 'document_refuse',
  });
  assert.deepEqual(r, { statut: 'pret', resteApres: [], erreur: null });
});

test('issueDuLot : lot refusé avec d’autres lots à venir → en_cours, seules ses pages abandonnées', () => {
  const r = issueDuLot({
    restantes: [3, 4, 7, 8, 11], ecrites: [3, 4, 7, 8].map((page) => ({ page, texte: '' })), pagesTexte: [], deja: [],
    erreurSansTexte: 'document_refuse',
  });
  assert.equal(r.statut, 'en_cours');
  assert.deepEqual(r.resteApres, [11]);
});

test('issueDuLot : aucune page de texte nulle part → échec avec l’erreur donnée', () => {
  const r = issueDuLot({
    restantes: [1], ecrites: [{ page: 1, texte: '  ' }], pagesTexte: [], deja: [{ page: 2, texte: '' }], erreurSansTexte: 'document_refuse',
  });
  assert.deepEqual(r, { statut: 'echec', resteApres: [], erreur: 'document_refuse' });
  assert.equal(issueDuLot({ restantes: [], ecrites: [], pagesTexte: [{ page: 1, texte: 'x' }], deja: null, erreurSansTexte: 'e' }).statut, 'pret');
});

test('essaisSansTexte : compte par lot, abandon au 3e essai consécutif', () => {
  assert.equal(ESSAIS_SANS_TEXTE_MAX, 3);
  const un = essaisSansTexte(null, [9, 10]);
  assert.deepEqual(un, { essais: 1, lotEssai: 9, abandonner: false });
  const deux = essaisSansTexte({ essais_sans_texte: 1, lot_essai: 9 }, [9, 10]);
  assert.deepEqual(deux, { essais: 2, lotEssai: 9, abandonner: false });
  assert.equal(essaisSansTexte({ essais_sans_texte: 2, lot_essai: 9 }, [9, 10]).abandonner, true);
  // autre lot : on repart de 1 ; valeur abîmée : 0
  assert.deepEqual(essaisSansTexte({ essais_sans_texte: 2, lot_essai: 9 }, [11]), { essais: 1, lotEssai: 11, abandonner: false });
  assert.equal(essaisSansTexte({ essais_sans_texte: 'x', lot_essai: 9 }, [9]).essais, 1);
});

test('stockageIntrouvable : 404 sous ses diverses formes ; autre erreur = panne', () => {
  assert.equal(stockageIntrouvable({ status: 404 }), true);
  assert.equal(stockageIntrouvable({ status: 400, statusCode: '404', message: 'Object not found' }), true);
  assert.equal(stockageIntrouvable({ name: 'StorageUnknownError', originalError: { status: 404 } }), true);
  assert.equal(stockageIntrouvable({ message: 'Object not found' }), true);
  assert.equal(stockageIntrouvable({ status: 500, message: 'Internal' }), false);
  assert.equal(stockageIntrouvable(new Error('fetch failed')), false);
  assert.equal(stockageIntrouvable(null), false);
});

import { empreinteManuelle, empreinteCommuneDepot, modePreparation } from '../../supabase/functions/ia-notice/gardes.js';

test('empreinteManuelle : etag des métadonnées Storage (guillemets, W/, casse), sans téléchargement', () => {
  assert.equal(empreinteManuelle({ etag: '"9A0364B9E99BB480DD25E1F0284C8555"', size: 12, lastModified: '2026-11-28T10:00:00Z' }),
    'etag-org:9a0364b9e99bb480dd25e1f0284c8555');
  assert.equal(empreinteManuelle({ etag: 'W/"abc-2"' }), 'etag-org:abc-2');
  // jamais confondue avec l'empreinte commune d'un document relevé
  assert.notEqual(empreinteManuelle({ etag: 'abc' }), empreinteReleve('x/equipment-models/site/doc-abc.pdf'));
});

test('empreinteManuelle : sans etag, taille et date de dernière modification ; sinon null', () => {
  assert.equal(empreinteManuelle({ size: 1024, lastModified: '2026-11-28T10:00:00.000Z' }), 'taille-date:1024:2026-11-28T10:00:00.000Z');
  assert.equal(empreinteManuelle({ etag: '', size: 0, last_modified: '2026-11-28' }), 'taille-date:0:2026-11-28');
  assert.equal(empreinteManuelle({ etag: '"a b"', size: 5 }), null); // etag hors forme et pas de date
  assert.equal(empreinteManuelle({ size: 5 }), null);
  assert.equal(empreinteManuelle(null), null);
});

import { issueFichierAbsent } from '../../supabase/functions/ia-notice/gardes.js';

test('issueFichierAbsent : copie absente d’un document relevé → échec de l’appel seul, ligne commune intacte', () => {
  assert.equal(issueFichierAbsent('commun'), 'echec_appel');
  assert.equal(issueFichierAbsent('organisation'), 'echec_definitif');
});

import { codeRefusReservation } from '../../supabase/functions/ia-notice/gardes.js';

test('codeRefusReservation : P0002 / 42501 de ia_credit_reserver traduits, le reste relevé (500)', () => {
  assert.equal(codeRefusReservation({ code: 'P0002', message: 'intervention_introuvable' }), 'intervention_introuvable');
  assert.equal(codeRefusReservation({ code: 'P0002', message: 'equipement_introuvable' }), 'equipement_introuvable');
  assert.equal(codeRefusReservation({ code: 'P0002', message: 'modele_introuvable' }), 'equipement_introuvable');
  assert.equal(codeRefusReservation({ code: '42501', message: 'not_authorized' }), 'droit_requis');
  assert.equal(codeRefusReservation({ code: '42501', message: 'permission denied for function x' }), null);
  assert.equal(codeRefusReservation({ code: '22023', message: 'parametres_invalides' }), null);
  assert.equal(codeRefusReservation(new Error('fetch failed')), null);
  assert.equal(codeRefusReservation(null), null);
});

test('empreinteCommuneDepot : même clé que la mise en file du RAG (md5 + etag de l’objet), type mutualisé seulement', () => {
  assert.equal(empreinteCommuneDepot('notice', { etag: '"9A0364B9E99BB480DD25E1F0284C8555"' }), 'md5:9a0364b9e99bb480dd25e1f0284c8555');
  assert.equal(empreinteCommuneDepot('fiche_technique', { etag: 'W/"abc-3"' }), 'md5:abc-3');
  assert.equal(empreinteCommuneDepot('procedure', { etag: 'abc' }), 'md5:abc');
  assert.equal(empreinteCommuneDepot('vue_eclatee', { etag: 'abc' }), 'md5:abc');
  // un document « autre » reste propre à l'entreprise ; sans etag, pas de clé commune
  assert.equal(empreinteCommuneDepot('autre', { etag: 'abc' }), null);
  assert.equal(empreinteCommuneDepot('notice', { size: 12, lastModified: '2026-11-28T10:00:00Z' }), null);
  assert.equal(empreinteCommuneDepot('notice', null), null);
  // R403 : déposé pour UN appareil, le texte reste à l'entreprise, quel que soit le type
  for (const t of ['notice', 'fiche_technique', 'procedure', 'vue_eclatee']) assert.equal(empreinteCommuneDepot(t, { etag: 'abc' }, 'appareil'), null);
  assert.equal(empreinteCommuneDepot('notice', { etag: 'abc' }, 'modele'), 'md5:abc');
  assert.equal(empreinteCommuneDepot('notice', { etag: 'abc' }, 'marque'), 'md5:abc');
});

test('modePreparation : automatique seulement si la file a bien pris les documents', () => {
  assert.equal(modePreparation({ fileDisponible: true, documents: [{ type: 'notice', statut: 'a_preparer' }, { type: 'procedure', statut: 'pret' }] }), 'automatique');
  // la file n'a pas répondu (migration absente, erreur) : le bouton reste
  assert.equal(modePreparation({ fileDisponible: false, documents: [{ type: 'notice', statut: 'a_preparer' }] }), 'manuelle');
  // un document « autre » à préparer n'est pas traité par la file : le bouton reste
  assert.equal(modePreparation({ fileDisponible: true, documents: [{ type: 'autre', statut: 'a_preparer' }] }), 'manuelle');
  // R403 : une notice déposée pour UN appareil n'est pas en couche commune, la file ne la traite pas
  assert.equal(modePreparation({ fileDisponible: true, documents: [{ type: 'notice', scope: 'appareil', statut: 'a_preparer' }] }), 'manuelle');
  assert.equal(modePreparation({ fileDisponible: true, documents: [{ type: 'notice', scope: 'modele', statut: 'a_preparer' }] }), 'automatique');
  assert.equal(modePreparation({ fileDisponible: true, documents: [{ type: 'autre', statut: 'pret' }, { type: 'notice', statut: 'en_cours' }] }), 'automatique');
});

test('decisionEnregistree : un lot suivant repart de la décision enregistrée, jamais d’une ligne incohérente', async () => {
  const { decisionEnregistree } = await import('../../supabase/functions/ia-notice/gardes.js');
  const ligne = { methode: 'lecture_image', nb_pages: 6, qualite: { part: 0, pagesAbimees: 6, a_lire: [3, 1, 2, 2], pagesNonTranscrites: 1, essais_sans_texte: 0, lot_essai: null } };
  assert.deepEqual(decisionEnregistree(ligne), { methode: 'lecture_image', nbPages: 6, pagesALire: [1, 2, 3], qualite: { part: 0, pagesAbimees: 6 } });
  assert.deepEqual(decisionEnregistree({ ...ligne, qualite: { ...ligne.qualite, a_lire: [] } })?.pagesALire, []);
  assert.equal(decisionEnregistree(null), null);
  assert.equal(decisionEnregistree({ ...ligne, qualite: { part: 0 } }), null); // ancienne ligne sans liste
  assert.equal(decisionEnregistree({ ...ligne, methode: null }), null);
  assert.equal(decisionEnregistree({ ...ligne, nb_pages: null }), null);
  assert.equal(decisionEnregistree({ ...ligne, qualite: { a_lire: [7] } }), null); // hors du document
  assert.equal(decisionEnregistree({ ...ligne, qualite: { a_lire: ['2'] } }), null);
});

test('consigneTranscription : tableaux, abaques et schémas en image transcrits, numéro du PDF et non numéro imprimé (R807)', () => {
  const t = consigneTranscription([59, 62]);
  assert.match(t, /tableau[^.]*image/i);
  assert.match(t, /\[Figure/);
  assert.match(t, /numéro imprimé/i);
  assert.doesNotMatch(SYSTEM_TRANSCRIPTION, /notice d'appareil/);
});

test('pagesOmises : une page omise d’une réponse complète est reprise une fois, vide à la seconde omission', () => {
  assert.deepEqual(pagesOmises([59, 87], {}), { vides: [], reessayees: [59, 87] });
  assert.deepEqual(pagesOmises([59], { omises_reessayees: [59, 87] }), { vides: [59], reessayees: [59, 87] });
  assert.deepEqual(pagesOmises([12, 59], { omises_reessayees: [59] }), { vides: [59], reessayees: [12, 59] });
  assert.deepEqual(pagesOmises([], { omises_reessayees: 'x' }), { vides: [], reessayees: [] });
});

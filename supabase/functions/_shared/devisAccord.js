// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/devisAccord.js — ne pas éditer.
// src/lib/devisAccord.js
// ============================================================================
// Envoi d'un devis au client et accord en ligne — règles PURES partagées par la fenêtre du
// devis, la page publique /accord/:token et l'edge `devis-accord` (copie Deno générée par
// `npm run sync:tournee-engine`, ne jamais éditer la copie).
// Spec : docs/superpowers/specs/2026-12-12-devis-envoi-acceptation-en-ligne-design.md
//
// ⚠ Ce fichier doit rester exécutable sous Deno : imports relatifs seulement, pas d'alias Vite.
// Testé : node --test scripts/devis-accord.test.mjs
// ============================================================================
import { PV_NOM_MAX, PV_SIGNATURE_MAX } from './pvReception.js';

/** Gabarit transactionnel de l'e-mail qui porte le devis et le lien de réponse. */
export const DEVIS_ENVOI_TEMPLATE_KEY = 'devis_envoi';

export const DEFAULT_DEVIS_ENVOI_EMAIL = Object.freeze({
  key: DEVIS_ENVOI_TEMPLATE_KEY,
  label: 'Devis à accepter en ligne',
  subject: 'Votre devis {{QUOTE_NUMBER}}',
  html_body: [
    '<p>Bonjour {{CLIENT_NAME}},</p>',
    '<p>Voici notre devis {{QUOTE_NUMBER}} ({{QUOTE_SUBJECT}}), d’un montant de {{QUOTE_AMOUNT}}. Il est joint à cet e-mail.</p>',
    '<p>Vous pouvez le consulter et nous donner votre réponse en ligne, depuis votre téléphone :</p>',
    '<p style="text-align:center;margin:28px 0">',
    '<a href="{{LIEN}}" style="background:{{ACCENT_COLOR}};color:#ffffff;padding:12px 22px;border-radius:6px;text-decoration:none;font-weight:600">Voir et répondre au devis</a>',
    '</p>',
    '<p>Ce devis est valable jusqu’au {{VALIDITY_DATE}}. Une question ? Répondez à cet e-mail.</p>',
    '<p>Merci de votre confiance,<br>{{BRAND_NAME}}</p>',
  ].join(''),
  is_transactional: true,
});

/** Durée maximale du lien, quelle que soit la validité du devis. */
export const ACCORD_LIEN_MAX_JOURS = 90;
export const ACCORD_MOTIF_MAX = 500;
/** Poids maximal du PDF envoyé (plafond des pièces jointes). */
export const ACCORD_PDF_MAX_OCTETS = 10 * 1024 * 1024; // limite du compartiment `quotes` (20260827_3)

const SIGNATURE_MIN = 200;
const PREFIXE_PNG = 'data:image/png;base64,';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Comment un accord a été reçu quand il n'a pas été donné en ligne. */
export const MOTIFS_ACCORD_BUREAU = Object.freeze([
  Object.freeze({ value: 'telephone', label: 'Par téléphone' }),
  Object.freeze({ value: 'papier', label: 'Devis papier signé' }),
  Object.freeze({ value: 'email', label: 'Par e-mail' }),
  Object.freeze({ value: 'autre', label: 'Autre' }),
]);

/** Codes rendus par l'edge `devis-accord` et ses RPC → message à l'écran. Un code ajouté d'un côté s'ajoute ici. */
const MESSAGES = Object.freeze({
  // réponse du client
  reponse_requise: 'Indiquez si vous acceptez ou refusez ce devis.',
  nom_requis: 'Écrivez votre nom et votre prénom.',
  accord_requis: 'Cochez « Bon pour accord » pour accepter le devis.',
  signature_requise: 'Signez dans le cadre.',
  motif_requis: 'Indiquez comment la réponse a été reçue.',
  // état du devis ou du lien
  deja_repondu: 'Une réponse a déjà été donnée à ce devis.',
  devis_modifie: 'Ce devis a été mis à jour.',
  devis_expire: 'Ce devis n’est plus valable.',
  devis_inconnu: 'Ce devis est introuvable.',
  devis_avec_reponse: 'Ce devis porte la réponse du client : il ne peut plus être supprimé.',
  invalid_token: 'Ce lien n’est pas valable.',
  signature_mismatch: 'Ce lien n’est pas valable.',
  token_expired: 'Ce lien a expiré. Demandez-en un nouveau à votre installateur.',
  too_many_requests: 'Trop de tentatives. Réessayez dans une heure.',
  // envoi par le bureau
  pdf_signe_indisponible: 'Le devis signé n’a pas pu être préparé.',
  sans_email: 'Le client n’a pas d’adresse e-mail : copiez le lien pour l’envoyer autrement.',
  lignes_a_chiffrer: 'Des lignes sont encore à 0 € : chiffrez-les avant l’envoi.',
  devis_vide: 'Ce devis n’a aucune ligne.',
  devis_hors_perimetre: 'L’envoi au client n’est ouvert que pour les devis d’une demande SAV.',
  module_ferme: 'L’envoi d’e-mails n’est pas ouvert pour votre entreprise : copiez le lien pour l’envoyer autrement.',
  pdf_absent: 'Le PDF du devis n’a pas été trouvé. Réessayez.',
  pdf_invalide: 'Le PDF du devis est illisible. Réessayez.',
  pdf_trop_lourd: 'Le PDF du devis dépasse 10 Mo avec ses annexes : retirez des annexes avant de l’envoyer.',
  photo_incoherente: 'Le devis a changé pendant l’envoi. Réessayez.',
  expediteur_absent: 'L’adresse d’expédition des e-mails n’est pas renseignée (Paramètres → E-mails & SMS).',
  envoi_echoue: 'L’e-mail n’est pas parti. Le devis est prêt à être lu : renvoyez-le, ou copiez le lien.',
  not_authorized: 'Vous n’avez pas le droit de modifier les devis.',
  secret_non_configure: 'Le lien de réponse n’est pas configuré sur le serveur.',
  resend_non_configure: 'L’envoi d’e-mails n’est pas configuré sur le serveur.',
  action_inconnue: 'Cette action n’est pas encore disponible sur le serveur : réessayez dans quelques minutes.',
});

/**
 * @param {string|null|undefined} code
 * @param {string} [defaut]
 * @returns {string}
 */
export function messageAccord(code, defaut = 'Une erreur est survenue. Réessayez dans un instant.') {
  return MESSAGES[/** @type {keyof typeof MESSAGES} */ (code)] || defaut;
}

/** Les codes connus (pour les tests et l'alignement avec l'edge). */
export const ACCORD_CODES = Object.freeze(Object.keys(MESSAGES));

/**
 * @param {unknown} v
 * @returns {string}
 */
const texte = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));

/**
 * @param {unknown} v
 * @returns {string[]}
 */
const lignesDe = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

/**
 * Valide la réponse du client, avant l'envoi (page publique) et avant la RPC (edge).
 * @param {any} reponse `{ envoi_id, reponse, signataire_nom, bon_pour_accord, signature_png, motif }`
 * @returns {{ ok: true, valeur: { envoi_id: string, reponse: 'accepte'|'refuse', signataire_nom: string|null, signature_png: string|null, motif: string|null } } | { ok: false, code: string }}
 */
export function validerReponseAccord(reponse) {
  const r = reponse && typeof reponse === 'object' ? reponse : {};
  if (r.reponse !== 'accepte' && r.reponse !== 'refuse') return { ok: false, code: 'reponse_requise' };
  if (!UUID_RE.test(texte(r.envoi_id))) return { ok: false, code: 'devis_modifie' };
  if (r.reponse === 'refuse') {
    const motif = texte(r.motif).trim().slice(0, ACCORD_MOTIF_MAX);
    return { ok: true, valeur: { envoi_id: r.envoi_id, reponse: 'refuse', signataire_nom: null, signature_png: null, motif: motif || null } };
  }
  const nom = texte(r.signataire_nom).trim();
  if (!nom || nom.length > PV_NOM_MAX) return { ok: false, code: 'nom_requis' };
  if (r.bon_pour_accord !== true) return { ok: false, code: 'accord_requis' };
  const signature = texte(r.signature_png);
  if (!signature.startsWith(PREFIXE_PNG) || signature.length < SIGNATURE_MIN || signature.length > PV_SIGNATURE_MAX) {
    return { ok: false, code: 'signature_requise' };
  }
  return { ok: true, valeur: { envoi_id: r.envoi_id, reponse: 'accepte', signataire_nom: nom, signature_png: signature, motif: null } };
}

/**
 * Valide un accord (ou un refus) reçu autrement qu'en ligne et noté par le bureau.
 * @param {any} saisie `{ reponse, motif, commentaire }`
 * @returns {{ ok: true, valeur: { reponse: 'accepte'|'refuse', motif: string, commentaire: string|null } } | { ok: false, code: string }}
 */
export function validerNoteBureau(saisie) {
  const s = saisie && typeof saisie === 'object' ? saisie : {};
  if (s.reponse !== 'accepte' && s.reponse !== 'refuse') return { ok: false, code: 'reponse_requise' };
  if (!MOTIFS_ACCORD_BUREAU.some((m) => m.value === s.motif)) return { ok: false, code: 'motif_requis' };
  const commentaire = texte(s.commentaire).trim().slice(0, ACCORD_MOTIF_MAX);
  if (s.motif === 'autre' && !commentaire) return { ok: false, code: 'motif_requis' };
  return { ok: true, valeur: { reponse: s.reponse, motif: s.motif, commentaire: commentaire || null } };
}

/**
 * Photo du devis : ce que le client lit sur la page publique, et rien d'autre. Reconstruite clé
 * par clé depuis le modèle de document (`buildDevisDocumentModel`) : une clé absente d'ici ne sort
 * jamais. Nom et adresse du client viennent du devis, jamais de `model.client.lignes` (qui porte
 * son téléphone et son e-mail).
 * @param {any} model modèle de document du devis
 * @param {any} quote devis (`client_display_name`, `client_address`, `client_postal_code`, `client_city`)
 * @returns {{ entete: { titre: string, numero: string, date: string }, emetteur: { nom: string, lignes: string[], couleur: string },
 *   client: { nom: string, adresse: string }, objet: string, intro: string[], acompte: string[],
 *   tableau: { colonnes: { reference: boolean, prix_unitaire: boolean, remise: boolean, tva: boolean, detail: boolean }, chapitres: Array<{ titre: string, sous_total: string, prix_masques: boolean, lignes: Array<Record<string, any>> }> },
 *   totaux: Array<{ libelle: string, valeur: string, gras: boolean }>, commentaire: string[], validite: string,
 *   conditions: { titre: string, lignes: string[] }, mention_speciale: string[], signature: string, pied_de_page: string }}
 */
export function photoDuDevis(model, quote) {
  const m = model && typeof model === 'object' ? model : {};
  const q = quote && typeof quote === 'object' ? quote : {};
  const col = m.tableau?.colonnes || {};
  const chapitres = Array.isArray(m.tableau?.chapitres) ? m.tableau.chapitres : [];
  const adresse = [texte(q.client_address).trim(), [texte(q.client_postal_code).trim(), texte(q.client_city).trim()].filter(Boolean).join(' ')]
    .filter(Boolean).join(', ');
  return {
    entete: { titre: texte(m.entete?.titre), numero: texte(m.entete?.numero), date: texte(m.entete?.date) },
    emetteur: { nom: texte(m.emetteur?.nom), lignes: lignesDe(m.emetteur?.lignes), couleur: texte(m.emetteur?.couleur) },
    client: { nom: texte(q.client_display_name).trim(), adresse },
    objet: texte(m.objet?.texte),
    intro: lignesDe(m.intro?.lignes),
    acompte: lignesDe(m.acompte?.lignes),
    tableau: {
      colonnes: {
        reference: col.reference === true, prix_unitaire: col.prix_unitaire === true, remise: col.remise === true,
        tva: col.tva === true, detail: col.detail === true,
      },
      chapitres: chapitres.map((/** @type {any} */ c) => {
        const masque = c?.prix_masques === true;
        return {
          titre: texte(c?.titre),
          sous_total: texte(c?.sous_total),
          prix_masques: masque,
          lignes: (Array.isArray(c?.lignes) ? c.lignes : []).map((/** @type {any} */ l) => ({
            designation: texte(l?.designation), description: texte(l?.description), reference: texte(l?.reference),
            quantite: texte(l?.quantite), unite: texte(l?.unite),
            prix_unitaire: masque ? '' : texte(l?.prix_unitaire), remise: masque ? '' : texte(l?.remise),
            tva: texte(l?.tva), total: masque ? '' : texte(l?.total),
            caracteristiques: lignesDe(l?.caracteristiques),
          })),
        };
      }),
    },
    totaux: (Array.isArray(m.totaux?.lignes) ? m.totaux.lignes : []).map((/** @type {any} */ t) => ({
      libelle: texte(t?.libelle), valeur: texte(t?.valeur), gras: t?.gras === true,
    })),
    commentaire: lignesDe(m.commentaire?.lignes),
    validite: texte(m.validite?.texte),
    conditions: { titre: texte(m.conditions?.titre), lignes: lignesDe(m.conditions?.lignes) },
    mention_speciale: lignesDe(m.mention_speciale?.lignes),
    signature: texte(m.signature?.libelle),
    pied_de_page: texte(m.pied_de_page?.texte),
  };
}

/** Taille maximale d'une photo sérialisée (un devis de 300 lignes tient largement). */
export const ACCORD_PHOTO_MAX = 300000;

/**
 * Repasse une photo REÇUE (du navigateur du bureau) par la liste fermée : toute clé hors liste
 * disparaît, tout champ devient du texte. C'est ce que l'edge enregistre et sert à la page publique.
 * `null` si ce n'est pas un objet ou si elle est trop lourde.
 * @param {any} photo
 * @returns {ReturnType<typeof photoDuDevis> | null}
 */
export function normaliserPhoto(photo) {
  if (!photo || typeof photo !== 'object' || Array.isArray(photo)) return null;
  const p = photo;
  const propre = photoDuDevis({
    entete: p.entete,
    emetteur: p.emetteur,
    objet: { texte: p.objet },
    intro: { lignes: p.intro },
    acompte: { lignes: p.acompte },
    tableau: p.tableau,
    totaux: { lignes: p.totaux },
    commentaire: { lignes: p.commentaire },
    validite: { texte: p.validite },
    conditions: p.conditions,
    mention_speciale: { lignes: p.mention_speciale },
    signature: { libelle: p.signature },
    pied_de_page: { texte: p.pied_de_page },
  }, null);
  propre.client = { nom: texte(p.client?.nom).trim(), adresse: texte(p.client?.adresse).trim() };
  return JSON.stringify(propre).length > ACCORD_PHOTO_MAX ? null : propre;
}

/**
 * Total TTC de la photo, en centimes (« 1 234,56 € » → 123456). `null` si la ligne manque.
 * @param {any} photo
 * @returns {number | null}
 */
export function totalTtcCentimes(photo) {
  const ligne = (Array.isArray(photo?.totaux) ? photo.totaux : []).find((/** @type {any} */ t) => t?.libelle === 'Total TTC');
  if (!ligne) return null;
  const brut = texte(ligne.valeur).replace(/[^0-9,.-]/g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(brut)) return null;
  return Math.round(Number(brut) * 100);
}

/**
 * @param {any} v
 * @returns {any}
 */
function trie(v) {
  if (Array.isArray(v)) return v.map(trie);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, trie(v[k])]));
  return v;
}

/**
 * Deux photos disent-elles la même chose au client ? (ordre des clés indifférent)
 * @param {any} a
 * @param {any} b
 * @returns {boolean}
 */
export function photosIdentiques(a, b) {
  if (!a || !b) return false;
  return JSON.stringify(trie(a)) === JSON.stringify(trie(b));
}

/**
 * Dernière seconde d'un jour `YYYY-MM-DD` à l'heure de Paris, en secondes Unix.
 * @param {string} jour
 * @returns {number | null}
 */
function finDuJourParis(jour) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(texte(jour));
  if (!m) return null;
  const visee = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59);
  if (Number.isNaN(visee)) return null;
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(visee));
  const v = (/** @type {string} */ t) => Number(p.find((x) => x.type === t)?.value);
  const vuDeParis = Date.UTC(v('year'), v('month') - 1, v('day'), v('hour'), v('minute'), v('second'));
  return Math.floor((visee - (vuDeParis - visee)) / 1000);
}

/**
 * Jusqu'à quand le lien vaut : fin du jour de validité du devis (heure de Paris), 90 jours au plus.
 * @param {{ validityDate?: string | null, maintenant?: Date }} p
 * @returns {{ exp: number } | { code: 'devis_expire' }}
 */
export function expirationDuLien({ validityDate, maintenant = new Date() } = {}) {
  const t0 = Math.floor(maintenant.getTime() / 1000);
  const plafond = t0 + ACCORD_LIEN_MAX_JOURS * 86400;
  const fin = validityDate ? finDuJourParis(validityDate) : null;
  if (fin == null) return { exp: plafond };
  if (fin < t0) return { code: 'devis_expire' };
  return { exp: Math.min(fin, plafond) };
}

/**
 * Où en est l'envoi d'un devis, pour l'écran.
 * @param {{ quote?: any, accord?: any, photoCourante?: any }} p `photoCourante` : photo du devis tel qu'il est
 *   maintenant ; absente (ou photo gardée absente) ⇒ on ne dit pas « à renvoyer » sans le savoir.
 * @returns {'non_envoye' | 'envoye' | 'a_renvoyer' | 'accepte' | 'refuse'}
 */
export function etatAccord({ accord, photoCourante } = {}) {
  if (accord?.reponse === 'accepte') return 'accepte';
  if (accord?.reponse === 'refuse') return 'refuse';
  if (!accord?.envoi_at) return 'non_envoye';
  if (accord.photo && photoCourante && !photosIdentiques(accord.photo, photoCourante)) return 'a_renvoyer';
  return 'envoye';
}

/**
 * Une ligne produit sans prix. Un prix négatif (prime CEE) est un prix : seuls 0, vide ou illisible restent à chiffrer.
 * @param {{ line_type?: string, unit_price_ht?: number | string | null } | null | undefined} line
 * @returns {boolean}
 */
export function ligneAChiffrer(line) {
  return line?.line_type === 'product' && !Number(line.unit_price_ht);
}

/**
 * Une ligne produit à 0 € bloque l'envoi (main d'œuvre et titres ne bloquent jamais).
 * @param {Array<{ line_type?: string, unit_price_ht?: number | string | null }> | null | undefined} lines
 * @returns {boolean}
 */
export function lignesAChiffrer(lines) {
  return (lines || []).some(ligneAChiffrer);
}

/**
 * Ce que le bureau peut faire : envoyer par e-mail, copier le lien. Chaque voie fermée dit pourquoi.
 * @param {{ quote?: any, lines?: Array<any> | null, client?: { email?: string | null } | null, moduleCommunication?: boolean, accord?: any, maintenant?: Date }} p
 * @returns {{ email: { ouvert: boolean, raison: string | null }, lien: { ouvert: boolean, raison: string | null } }}
 */
export function disponibiliteEnvoi({ quote, lines, client, moduleCommunication = false, accord = null, maintenant = new Date() } = {}) {
  const ferme = (/** @type {string} */ raison) => ({ email: { ouvert: false, raison }, lien: { ouvert: false, raison } });
  if (!quote?.intervention_id) return ferme('devis_hors_perimetre');
  // Réponse enregistrée, ou devis déjà accepté / refusé à la main avant ce parcours : plus rien à envoyer.
  if (accord?.reponse || quote.status === 'accepte' || quote.status === 'refuse') return ferme('deja_repondu');
  const produits = (lines || []).filter((l) => l.line_type !== 'section_title');
  if (produits.length === 0) return ferme('devis_vide');
  if (lignesAChiffrer(lines)) return ferme('lignes_a_chiffrer');
  if ('code' in expirationDuLien({ validityDate: quote.validity_date, maintenant })) return ferme('devis_expire');
  const lien = { ouvert: true, raison: null };
  if (!moduleCommunication) return { email: { ouvert: false, raison: 'module_ferme' }, lien };
  if (!texte(client?.email).trim()) return { email: { ouvert: false, raison: 'sans_email' }, lien };
  return { email: { ouvert: true, raison: null }, lien };
}

// ── PDF du devis signé (page d'accord ajoutée au PDF envoyé) ─────────────────

const CP1252_EN_PLUS = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';

/**
 * Texte que la police standard d'un PDF sait écrire : espaces ramenées à l'espace simple,
 * tout caractère hors Windows-1252 remplacé par « ? » (sinon la page ne se fabrique pas).
 * @param {unknown} texte
 * @returns {string}
 */
export function pdfSur(texte) {
  return Array.from(String(texte ?? '').replace(/\s+/g, ' ').trim())
    .map((c) => (c.codePointAt(0) <= 0xff || CP1252_EN_PLUS.includes(c) ? c : '?')).join('');
}

/**
 * Ce qu'écrit la page d'accord ajoutée au devis envoyé, une fois le devis accepté en ligne.
 * @param {{ numero?: string, entreprise?: string, signataire?: string, reponduAt?: string, mention?: string, sha256?: string }} p
 * @returns {{ zone: string[], titre: string, lignes: string[] } | null} null sans signataire ou sans date lisible
 */
export function texteAccordPdf({ numero, entreprise, signataire, reponduAt, mention, sha256 } = {}) {
  const nom = pdfSur(signataire);
  const date = new Date(reponduAt);
  if (!nom || Number.isNaN(date.getTime())) return null;
  const quand = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(date).replace(/^1 /, '1er ');
  const court = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(date).replace(',', '').replace(/\s+/g, ' ');
  const [jour, heure] = court.split(' ');
  return {
    // Posé dans la zone de signature du devis quand elle se retrouve dans le PDF (sinon : page d'accord ajoutée)
    zone: [pdfSur(`Le ${jour} à ${heure}`), nom],
    titre: pdfSur(mention) || 'Bon pour accord',
    lignes: [
      pdfSur(`Devis ${numero || ''}${entreprise ? ` - ${entreprise}` : ''}`),
      pdfSur(`Accepté en ligne le ${quand} par ${nom}.`),
      'Le signataire a lu le devis ci-avant et en accepte le contenu et les conditions.',
      ...(sha256 ? ['Empreinte du document accepté (SHA-256) :', pdfSur(sha256)] : []),
    ],
  };
}


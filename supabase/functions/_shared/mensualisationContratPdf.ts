// Contrat de mensualisation en PDF : ce que le client a accepté (montant, échéancier, engagement, accord), remis
// avec le mail de confirmation. Police standard Helvetica (WinAnsi) uniquement : aucun IBAN, aucune donnée bancaire,
// aucun nom de prestataire de paiement dans le document. Même bibliothèque que `devis-accord/accordPdf.ts`.
import { PDFDocument, type PDFFont, type PDFPage, StandardFonts, rgb } from "npm:@cantoo/pdf-lib@2.11.1";
import { orgBranding, sanitizeFilename } from "./mail.ts";
import { jourDeParis, reglagesMensualisation } from "./mensualisation.js";

export interface DonneesContratPdf {
  marque: { nom: string; telephone?: string | null; adresse?: string | null };
  client: { prenom?: string | null; nom?: string | null };
  contrat: { numero: string; equipements: string[]; moisVisite: number | null };
  annee: number;
  montantAnnuelCentimes: number;
  echeances: { rang: number; date: string; montantCentimes: number }[];
  texteEngagement: string;
  accord: { nom: string; at: string };
  mandatReference: string | null;
  prestations: string[];
}

// deno-lint-ignore no-explicit-any
type Json = any;

const ETATS_AVEC_CONTRAT = ["active", "en_defaut", "terminee"];
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const NOTE_PIECES = "Les pièces éventuelles restent réglées lors de l’entretien.";

const formatEuros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const formatHeure = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Texte que la police standard sait écrire : le reste devient `?` (jamais d'exception au dessin). */
export function texteSur(s: string): string {
  const REMPLACEMENTS: Record<string, string> = {
    " ": " ", " ": " ", " ": " ", " ": " ", "\n": " ", "\r": " ", "\t": " ",
    "œ": "oe", "Œ": "OE", "’": "'", "‘": "'", "“": '"', "”": '"', "–": "-", "—": "-", "…": "...",
  };
  let sortie = "";
  for (const c of String(s ?? "")) { // par point de code : un emoji vaut un seul `?`
    if (c in REMPLACEMENTS) { sortie += REMPLACEMENTS[c]; continue; }
    const n = c.codePointAt(0) ?? 0;
    sortie += (n >= 0x20 && n <= 0x7e) || (n >= 0xa1 && n <= 0xff) || c === "€" ? c : "?";
  }
  return sortie;
}

export function nomFichierContrat(numero: string): string {
  return `${sanitizeFilename(`Contrat-mensualisation-${numero}`).replace(/[-_]+$/, "")}.pdf`;
}

const montant = (centimes: number) => formatEuros.format((Number(centimes) || 0) / 100);

/** « 10 décembre 2026 » depuis 'AAAA-MM-JJ'. */
function dateLongue(jour: string): string {
  const [a, m, j] = String(jour).slice(0, 10).split("-").map(Number);
  if (!a || !m || !j || m < 1 || m > 12) return String(jour);
  return `${j === 1 ? "1er" : j} ${MOIS[m - 1]} ${a}`;
}

function heureDeParis(instant: Date): string {
  return formatHeure.format(instant).replace(":", " h ");
}

const texte = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Le contrat tel que le contexte de mensualisation le décrit ; null tant que le client n'a pas son mandat actif. */
export function donneesContratDepuisContexte(ctx: Json): DonneesContratPdf | null {
  const m = ctx?.mensualisation;
  if (!m || !ETATS_AVEC_CONTRAT.includes(m.etat)) return null;
  const settings = (ctx.settings ?? {}) as Record<string, unknown>;
  const b = orgBranding(settings);
  const reglages = reglagesMensualisation(settings);
  const ville = [texte(settings.postal_code), texte(settings.city)].filter(Boolean).join(" ");
  const adresse = [texte(settings.address), ville].filter(Boolean).join(", ");
  const annee = Number.isInteger(m.annee) ? m.annee : Number(ctx.annee) || reglages.annee;
  const mois = Number(ctx.contrat?.maintenance_month);
  const echeances = (Array.isArray(m.echeances) ? m.echeances : [])
    .map((e: Json) => ({ rang: Number(e.rang), date: String(e.date_prevue ?? "").slice(0, 10), montantCentimes: Number(e.montant_centimes) || 0 }))
    .sort((x: { rang: number }, y: { rang: number }) => x.rang - y.rang);
  return {
    marque: { nom: b.brandName || "", telephone: b.phone || null, adresse: adresse || null },
    client: { prenom: ctx.client?.first_name ?? null, nom: ctx.client?.last_name ?? null },
    contrat: {
      numero: String(ctx.contrat?.contract_number ?? ""),
      equipements: Array.isArray(ctx.equipements) ? ctx.equipements.filter((e: unknown) => typeof e === "string" && e.trim()) : [],
      moisVisite: Number.isInteger(mois) && mois >= 1 && mois <= 12 ? mois : null,
    },
    annee,
    montantAnnuelCentimes: Number(m.montant_annuel_centimes) || 0,
    echeances,
    // Le texte que le client a accepté (déjà résolu : {{ANNEE}} remplacé à l'accord), pas celui des réglages d'aujourd'hui ;
    // à défaut (ligne d'avant l'enregistrement du texte), les réglages. Le dessin remplace {{ANNEE}} : sans effet sur un texte résolu.
    texteEngagement: texte(m.accord_texte) || reglages.texteEngagement,
    accord: { nom: String(m.accord_nom ?? ""), at: String(m.accord_at ?? "") },
    mandatReference: texte(m.stripe_mandate_id) || null,
    prestations: reglages.prestations,
  };
}

const LARGEUR = 595.28;
const HAUTEUR = 841.89;
const MARGE = 56;
const BAS = 60;
const SOMBRE = rgb(0.13, 0.13, 0.13);
const GRIS = rgb(0.4, 0.4, 0.4);
const TRAIT = rgb(0.8, 0.8, 0.8);

/** Retour à la ligne aux espaces ; un mot plus large que la ligne est coupé. */
function enLignes(s: string, font: PDFFont, taille: number, largeur: number): string[] {
  const lignes: string[] = [];
  let courante = "";
  for (let mot of s.split(" ").filter(Boolean)) {
    while (font.widthOfTextAtSize(mot, taille) > largeur && mot.length > 1) {
      let n = mot.length - 1;
      while (n > 1 && font.widthOfTextAtSize(mot.slice(0, n), taille) > largeur) n--;
      if (courante) { lignes.push(courante); courante = ""; }
      lignes.push(mot.slice(0, n));
      mot = mot.slice(n);
    }
    const essai = courante ? `${courante} ${mot}` : mot;
    if (courante && font.widthOfTextAtSize(essai, taille) > largeur) { lignes.push(courante); courante = mot; } else courante = essai;
  }
  if (courante) lignes.push(courante);
  return lignes.length ? lignes : [""];
}

/**
 * A4, Helvetica ; une page, deux ou plus si l'échéancier ne tient pas.
 * DÉTERMINISTE : mêmes données ⇒ mêmes octets. Le PDF part en pièce jointe sous une clé d'idempotence Resend
 * (`mens-confirmation-<id>`), qui refuse (409) une même clé avec un contenu différent : aucune date du jour ici,
 * les métadonnées sont figées sur l'instant de l'accord.
 */
export async function genererContratPdf(d: DonneesContratPdf): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const figee = new Date(Date.parse(d.accord.at) || 0);
  doc.setCreationDate(figee);
  doc.setModificationDate(figee);
  doc.setProducer("pdf-lib");
  doc.setCreator("pdf-lib");
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const gras = await doc.embedFont(StandardFonts.HelveticaBold);
  const utile = LARGEUR - 2 * MARGE;

  let page: PDFPage = doc.addPage([LARGEUR, HAUTEUR]);
  let y = HAUTEUR - MARGE;
  const place = (hauteur: number) => {
    if (y - hauteur >= BAS) return;
    page = doc.addPage([LARGEUR, HAUTEUR]);
    y = HAUTEUR - MARGE;
  };
  const ligne = (s: string, o: { font?: PDFFont; taille?: number; couleur?: ReturnType<typeof rgb>; x?: number; pas?: number } = {}) => {
    const taille = o.taille ?? 10;
    place(o.pas ?? taille + 4);
    page.drawText(texteSur(s), { x: o.x ?? MARGE, y: y - taille, size: taille, font: o.font ?? normal, color: o.couleur ?? SOMBRE });
    y -= o.pas ?? taille + 4;
  };
  const paragraphe = (s: string, o: { font?: PDFFont; taille?: number; couleur?: ReturnType<typeof rgb>; x?: number } = {}) => {
    const taille = o.taille ?? 10;
    for (const l of enLignes(texteSur(s), o.font ?? normal, taille, utile - ((o.x ?? MARGE) - MARGE))) ligne(l, { ...o, taille });
  };
  const titreSection = (s: string) => {
    place(40);
    y -= 10;
    ligne(s, { font: gras, taille: 12, pas: 18 });
  };
  const champ = (libelle: string, valeur: string) => {
    const x = MARGE + 110;
    const lignesValeur = enLignes(texteSur(valeur), normal, 10, utile - 110);
    place(14 * lignesValeur.length);
    page.drawText(texteSur(libelle), { x: MARGE, y: y - 10, size: 10, font: gras, color: SOMBRE });
    for (const l of lignesValeur) ligne(l, { x, pas: 14 });
  };

  // En-tête : l'entreprise
  ligne(d.marque.nom || "Contrat d’entretien", { font: gras, taille: 16, pas: 22 });
  if (d.marque.telephone) ligne(d.marque.telephone, { couleur: GRIS, pas: 14 });
  if (d.marque.adresse) paragraphe(d.marque.adresse, { couleur: GRIS });
  y -= 14;
  ligne(`Contrat de mensualisation ${d.annee}`, { font: gras, taille: 20, pas: 30 });
  page.drawLine({ start: { x: MARGE, y }, end: { x: LARGEUR - MARGE, y }, thickness: 0.75, color: TRAIT });
  y -= 14;

  // Les faits du contrat
  const client = [d.client.prenom, d.client.nom].map(texte).filter(Boolean).join(" ");
  champ("Client", client || "—");
  champ("Contrat", d.contrat.numero);
  champ("Équipements", d.contrat.equipements.length ? d.contrat.equipements.join(", ") : "—");
  if (d.contrat.moisVisite && d.contrat.moisVisite >= 1 && d.contrat.moisVisite <= 12) champ("Visite annuelle", MOIS[d.contrat.moisVisite - 1]);
  champ("Montant annuel", montant(d.montantAnnuelCentimes));

  if (d.prestations.length) titreSection("Ce qui est compris");
  for (const p of d.prestations) paragraphe(`- ${p}`, { x: MARGE + 8 });

  titreSection("Échéancier");
  const droite = LARGEUR - MARGE;
  for (const e of d.echeances) {
    const m = texteSur(montant(e.montantCentimes));
    place(15);
    page.drawText(texteSur(`${e.rang}.  ${dateLongue(e.date)}`), { x: MARGE + 8, y: y - 10, size: 10, font: normal, color: SOMBRE });
    page.drawText(m, { x: droite - normal.widthOfTextAtSize(m, 10), y: y - 10, size: 10, font: normal, color: SOMBRE });
    y -= 15;
  }

  titreSection("Votre engagement");
  paragraphe(d.texteEngagement.replaceAll("{{ANNEE}}", String(d.annee)));
  y -= 4;
  paragraphe(NOTE_PIECES);

  // Accord
  y -= 10;
  const instant = new Date(d.accord.at);
  const valide = Number.isFinite(instant.getTime());
  const quand = valide ? ` le ${dateLongue(jourDeParis(instant))} à ${heureDeParis(instant)}` : "";
  paragraphe(`Accord donné par ${d.accord.nom}${quand}`, { font: gras });
  if (d.mandatReference) paragraphe(`Référence du mandat : ${d.mandatReference}`, { couleur: GRIS, taille: 9 });

  return await doc.save();
}

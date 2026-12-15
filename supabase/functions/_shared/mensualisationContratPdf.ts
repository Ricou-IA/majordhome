// Contrat de mensualisation en PDF : ce que le client a accepté (montant, échéancier, engagement, accord), remis
// avec le mail de confirmation. Police standard Helvetica (WinAnsi) uniquement : aucun IBAN, aucune donnée bancaire,
// aucun nom de prestataire de paiement dans le document. Même bibliothèque que `devis-accord/accordPdf.ts`.
// PRÉSENTATION : celle du devis (`src/apps/artisan/components/devis/DevisPDF.jsx`, Eric 2026-12-15, recette A7) :
// titre à la couleur de l'entreprise, logo et coordonnées à droite, cadres « Prestataire » / « Client », cadre
// « Objet », tableau à en-tête coloré, blocs gris, cadre d'accord à droite, pied de page légal. Une mesure qui
// change là-bas se reporte ici à la main (react-pdf ne tourne pas dans une edge).
import { PDFDocument, type PDFFont, type PDFImage, type PDFPage, StandardFonts, rgb } from "npm:@cantoo/pdf-lib@2.11.1";
import { orgBranding, sanitizeFilename } from "./mail.ts";
import { jourDeParis, reglagesMensualisation } from "./mensualisation.js";

export interface DonneesContratPdf {
  marque: {
    nom: string;
    telephone?: string | null;
    adresse?: string | null;
    email?: string | null;
    siret?: string | null;
    tvaIntra?: string | null;
    /** « SAS — capital 6 000 € — RCS … » : la fin du pied de page, comme sur le devis. */
    mentionsLegales?: string | null;
    /** Couleur de l'entreprise (`accent_color`, `#rrggbb`) ; absente ou illisible : le gris neutre du devis. */
    couleur?: string | null;
    /** Adresse https du logo (PNG ou JPEG) ; absent, illisible ou injoignable : pas de logo. */
    logoUrl?: string | null;
  };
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
const SEP = " — ";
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
    marque: {
      nom: b.brandName || "", telephone: b.phone || null, adresse: adresse || null,
      email: b.contactEmail || null,
      siret: texte(settings.siret) || null,
      tvaIntra: texte(settings.tva_intra) || null,
      mentionsLegales: [texte(settings.legal_form), texte(settings.capital) ? `capital ${texte(settings.capital)} €` : "", texte(settings.rcs)]
        .filter(Boolean).join(SEP) || null,
      couleur: texte(settings.accent_color) || null,
      logoUrl: texte(settings.logo_url) || null,
    },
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
const MARGE = 40;
/** Sous cette ligne : le pied de page (trois lignes au plus). */
const BAS = 68;
const ENCRE = rgb(0.102, 0.102, 0.102); // #1a1a1a
const GRIS_SOUS_TITRE = rgb(0.4, 0.4, 0.4); // #666
const GRIS_LIBELLE = rgb(0.612, 0.639, 0.686); // #9ca3af
const GRIS_TEXTE = rgb(0.294, 0.333, 0.388); // #4b5563
const GRIS_DETAIL = rgb(0.42, 0.447, 0.502); // #6b7280
const FOND_CADRE = rgb(0.976, 0.98, 0.984); // #f9fafb
const FOND_OBJET = rgb(1, 0.969, 0.929); // #fff7ed
const FOND_LIGNE_PAIRE = rgb(0.98, 0.98, 0.98); // #fafafa
const TRAIT = rgb(0.898, 0.906, 0.922); // #e5e7eb
const TRAIT_CADRE = rgb(0.82, 0.835, 0.859); // #d1d5db
const BLANC = rgb(1, 1, 1);
const COULEUR_NEUTRE = "#64748b";

type Couleur = ReturnType<typeof rgb>;
export interface LogoContrat { octets: Uint8Array; type: "png" | "jpg" }

function couleurDe(hex: string | null | undefined): Couleur {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? "").trim()) ?? /^#([0-9a-f]{6})$/i.exec(COULEUR_NEUTRE)!;
  const n = parseInt(m[1], 16);
  return rgb((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** `texteSur`, tirets longs gardés (la police sait les écrire) : séparateurs du pied de page et de l'adresse. */
function texteDoc(s: string): string {
  return String(s ?? "").split(/([—–])/).map((p, i) => (i % 2 ? p : texteSur(p))).join("");
}

/**
 * Le logo de l'entreprise : https seulement, 4 s et 1,5 Mo au plus, PNG ou JPEG reconnu à ses premiers octets.
 * Ne lève pas : null, et le contrat sort sans logo.
 */
export async function chargerLogo(url: string): Promise<LogoContrat | null> {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return null;
    const r = await fetch(u, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) { await r.body?.cancel(); return null; }
    const octets = new Uint8Array(await r.arrayBuffer());
    if (octets.length < 8 || octets.length > 1_500_000) return null;
    if (octets[0] === 0x89 && octets[1] === 0x50 && octets[2] === 0x4e && octets[3] === 0x47) return { octets, type: "png" };
    if (octets[0] === 0xff && octets[1] === 0xd8 && octets[2] === 0xff) return { octets, type: "jpg" };
    return null;
  } catch (_e) {
    return null;
  }
}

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

/** Rectangle aux coins arrondis, tracé depuis son coin haut gauche (repère SVG : y vers le bas). */
function cheminArrondi(l: number, h: number, r: number): string {
  return `M ${r} 0 H ${l - r} Q ${l} 0 ${l} ${r} V ${h - r} Q ${l} ${h} ${l - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`;
}

interface Bloc { titre: string; lignes: string[]; hauteur: number }

/**
 * A4, Helvetica, à la présentation du devis ; une page, deux ou plus si le contenu ne tient pas.
 * DÉTERMINISTE : mêmes données (et même logo) ⇒ mêmes octets. Le PDF part en pièce jointe sous une clé d'idempotence
 * Resend (`mens-confirmation-<id>`), qui refuse (409) une même clé avec un contenu différent : aucune date du jour
 * ici, les métadonnées sont figées sur l'instant de l'accord. Le logo est lu à l'adresse des réglages : s'il change
 * ou devient injoignable entre deux générations, les octets changent (le premier envoi, lui, est déjà parti).
 */
export async function genererContratPdf(
  d: DonneesContratPdf,
  deps: { chargerLogo?: (url: string) => Promise<LogoContrat | null> } = {},
): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const figee = new Date(Date.parse(d.accord.at) || 0);
  doc.setCreationDate(figee);
  doc.setModificationDate(figee);
  doc.setProducer("pdf-lib");
  doc.setCreator("pdf-lib");
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const gras = await doc.embedFont(StandardFonts.HelveticaBold);
  const accent = couleurDe(d.marque.couleur);
  const utile = LARGEUR - 2 * MARGE;
  const droite = LARGEUR - MARGE;

  let logo: PDFImage | null = null;
  if (d.marque.logoUrl) {
    const lu = await (deps.chargerLogo ?? chargerLogo)(d.marque.logoUrl);
    try {
      if (lu) logo = lu.type === "png" ? await doc.embedPng(lu.octets) : await doc.embedJpg(lu.octets);
    } catch (_e) {
      logo = null; // image illisible : le contrat sort sans logo
    }
  }

  let page: PDFPage = doc.addPage([LARGEUR, HAUTEUR]);
  let y = HAUTEUR - MARGE;
  const place = (hauteur: number) => {
    if (y - hauteur >= BAS) return;
    page = doc.addPage([LARGEUR, HAUTEUR]);
    y = HAUTEUR - MARGE;
  };
  const largeurDe = (s: string, taille: number, font: PDFFont = normal) => font.widthOfTextAtSize(s, taille);
  /** Écrit une ligne déjà sûre ; `haut` = haut de la boîte de ligne, `pas` = sa hauteur. */
  const ecrire = (
    s: string,
    x: number,
    haut: number,
    o: { taille?: number; pas?: number; font?: PDFFont; couleur?: Couleur; aDroite?: boolean; centre?: number } = {},
  ) => {
    const taille = o.taille ?? 9;
    const font = o.font ?? normal;
    const l = o.aDroite || o.centre ? font.widthOfTextAtSize(s, taille) : 0;
    const gauche = o.aDroite ? x - l : o.centre ? x + (o.centre - l) / 2 : x;
    page.drawText(s, { x: gauche, y: haut - (o.pas ?? taille * 1.4) / 2 - taille * 0.36, size: taille, font, color: o.couleur ?? ENCRE });
  };
  const fond = (x: number, haut: number, l: number, h: number, couleur: Couleur, rayon = 4) =>
    page.drawSvgPath(cheminArrondi(l, h, rayon), { x, y: haut, color: couleur });

  // ── En-tête : titre à gauche, logo et entreprise à droite ────────────────────────────────────────────────────────
  const adresseDoc = texteDoc(d.marque.adresse ?? "");
  const contact = [d.marque.telephone ? `Tél. ${texteDoc(d.marque.telephone)}` : "", texteDoc(d.marque.email ?? "")].filter(Boolean).join("  ·  ");
  const sousEntreprise = [adresseDoc, contact].filter(Boolean);
  const nomMarque = texteDoc(d.marque.nom);
  const largeurDroite = Math.max(logo ? 110 : 0, largeurDe(nomMarque, 14, gras), ...sousEntreprise.map((l) => largeurDe(l, 10)));
  const titre = "Contrat de mensualisation";
  let tailleTitre = 24;
  while (tailleTitre > 16 && largeurDe(titre, tailleTitre, gras) > utile - largeurDroite - 16) tailleTitre -= 1;
  const hautEntete = y;
  ecrire(titre, MARGE, y, { taille: tailleTitre, pas: tailleTitre * 1.2, font: gras, couleur: accent });
  let yg = y - tailleTitre * 1.2 - 4;
  for (const l of [`Année ${d.annee}`, d.contrat.numero ? `Contrat n° ${texteDoc(d.contrat.numero)}` : ""].filter(Boolean)) {
    ecrire(l, MARGE, yg, { taille: 10, pas: 14, couleur: GRIS_SOUS_TITRE });
    yg -= 14;
  }
  let yd = y;
  if (logo) {
    const echelle = Math.min(110 / logo.width, 50 / logo.height);
    const l = logo.width * echelle;
    const h = logo.height * echelle;
    page.drawImage(logo, { x: droite - l, y: yd - h, width: l, height: h });
    yd -= h + 6;
  }
  if (nomMarque) {
    ecrire(nomMarque, droite, yd, { taille: 14, pas: 17, font: gras, couleur: accent, aDroite: true });
    yd -= 17 + 4;
  }
  for (const l of sousEntreprise) {
    ecrire(l, droite, yd, { taille: 10, pas: 14, couleur: GRIS_SOUS_TITRE, aDroite: true });
    yd -= 14;
  }
  y = Math.min(yg, yd, hautEntete - 40) - 18;

  // ── Prestataire / Client ─────────────────────────────────────────────────────────────────────────────────────────
  const client = [d.client.prenom, d.client.nom].map(texte).filter(Boolean).join(" ");
  const largeurCadre = (utile - 20) / 2;
  const enCadre = (lignes: string[]) => lignes.filter(Boolean).flatMap((l) => enLignes(texteDoc(l), normal, 9, largeurCadre - 24));
  const prestataire = enCadre([
    d.marque.nom, d.marque.adresse ?? "", contact,
    d.marque.siret ? `SIRET : ${d.marque.siret}` : "", d.marque.tvaIntra ? `TVA : ${d.marque.tvaIntra}` : "",
  ]);
  const lignesClient = enCadre([client || "-", d.contrat.numero ? `Contrat d’entretien n° ${d.contrat.numero}` : ""]);
  const hauteurCadres = 24 + 14 + Math.max(prestataire.length, lignesClient.length, 1) * 13.5;
  const cadre = (x: number, libelle: string, lignes: string[]) => {
    fond(x, y, largeurCadre, hauteurCadres, FOND_CADRE);
    ecrire(libelle, x + 12, y - 12, { taille: 8, pas: 8, font: gras, couleur: GRIS_LIBELLE });
    lignes.forEach((l, i) => ecrire(l, x + 12, y - 12 - 14 - i * 13.5, { taille: 9, pas: 13.5 }));
  };
  cadre(MARGE, "PRESTATAIRE", prestataire);
  cadre(MARGE + largeurCadre + 20, "CLIENT", lignesClient);
  y -= hauteurCadres + 14;

  // ── Objet ────────────────────────────────────────────────────────────────────────────────────────────────────────
  const objet = enLignes(
    texteDoc(`Mensualisation du contrat d’entretien${d.contrat.numero ? ` ${d.contrat.numero}` : ""} pour l’année ${d.annee}`),
    gras, 10, utile - 20,
  );
  const hauteurObjet = 20 + 12 + objet.length * 13;
  fond(MARGE, y, utile, hauteurObjet, FOND_OBJET);
  ecrire("OBJET", MARGE + 10, y - 10, { taille: 8, pas: 8, font: gras, couleur: GRIS_LIBELLE });
  objet.forEach((l, i) => ecrire(l, MARGE + 10, y - 22 - i * 13, { taille: 10, pas: 13, font: gras }));
  y -= hauteurObjet + 12;

  // ── Le contrat : désignation, visite annuelle, montant annuel ────────────────────────────────────────────────────
  const enTeteTableau = (x: number, l: number, colonnes: { texte: string; x: number; aDroite?: boolean; centre?: number }[]) => {
    fond(x, y, l, 20, accent, 2);
    for (const c of colonnes) ecrire(c.texte, c.x, y, { taille: 8, pas: 20, font: gras, couleur: BLANC, aDroite: c.aDroite, centre: c.centre });
    y -= 20;
  };
  const visite = d.contrat.moisVisite && d.contrat.moisVisite >= 1 && d.contrat.moisVisite <= 12 ? MOIS[d.contrat.moisVisite - 1] : "";
  const xVisite = droite - 8 - 90 - 100;
  const largeurDesignation = (visite ? xVisite : droite - 8 - 90) - MARGE - 16;
  const equipements = enLignes(
    texteDoc(`Équipements : ${d.contrat.equipements.length ? d.contrat.equipements.join(", ") : "-"}`), normal, 7.5, largeurDesignation,
  );
  enTeteTableau(MARGE, utile, [
    { texte: "Désignation", x: MARGE + 8 },
    ...(visite ? [{ texte: "Visite annuelle", x: xVisite, centre: 100 }] : []),
    { texte: "Montant annuel", x: droite - 8, aDroite: true },
  ]);
  const hauteurLigne = 10 + 12 + equipements.length * 9.5;
  ecrire(texteDoc(`Contrat d’entretien${d.contrat.numero ? ` n° ${d.contrat.numero}` : ""}`), MARGE + 8, y - 5, { taille: 9, pas: 12, font: gras });
  equipements.forEach((l, i) => ecrire(l, MARGE + 8, y - 17 - i * 9.5, { taille: 7.5, pas: 9.5, couleur: GRIS_DETAIL }));
  if (visite) ecrire(visite, xVisite, y - 5, { taille: 9, pas: 12, centre: 100 });
  ecrire(texteDoc(montant(d.montantAnnuelCentimes)), droite - 8, y - 5, { taille: 9, pas: 12, font: gras, aDroite: true });
  y -= hauteurLigne;
  page.drawLine({ start: { x: MARGE, y }, end: { x: droite, y }, thickness: 0.5, color: TRAIT });
  y -= 14;

  // ── Blocs gris (« Ce qui est compris », « Votre engagement ») et échéancier ──────────────────────────────────────
  const PAS_BLOC = 12.8;
  const mesurerBloc = (titreBloc: string, paragraphes: string[], largeur: number): Bloc => {
    const lignes = paragraphes.flatMap((p) => (p ? enLignes(texteDoc(p), normal, 8, largeur - 20) : [""]));
    return { titre: titreBloc, lignes, hauteur: 20 + 12 + lignes.reduce((h, l) => h + (l ? PAS_BLOC : 5), 0) };
  };
  const dessinerBloc = (b: Bloc, x: number, haut: number, largeur: number) => {
    fond(x, haut, largeur, b.hauteur, FOND_CADRE);
    ecrire(b.titre, x + 10, haut - 10, { taille: 8, pas: 8, font: gras, couleur: GRIS_LIBELLE });
    let yl = haut - 22;
    for (const l of b.lignes) {
      if (l) ecrire(l, x + 10, yl, { taille: 8, pas: PAS_BLOC, couleur: GRIS_TEXTE });
      yl -= l ? PAS_BLOC : 5;
    }
  };
  /** Bloc en pleine largeur, à la suite ; plus haut qu'une page : ses lignes s'écoulent sans fond. */
  const blocALaSuite = (b: Bloc) => {
    if (b.hauteur <= HAUTEUR - MARGE - BAS) {
      place(b.hauteur);
      dessinerBloc(b, MARGE, y, utile);
      y -= b.hauteur + 14;
      return;
    }
    place(30);
    ecrire(b.titre, MARGE, y, { taille: 8, pas: 12, font: gras, couleur: GRIS_LIBELLE });
    y -= 14;
    for (const l of b.lignes) {
      place(PAS_BLOC);
      if (l) ecrire(l, MARGE, y, { taille: 8, pas: PAS_BLOC, couleur: GRIS_TEXTE });
      y -= l ? PAS_BLOC : 5;
    }
    y -= 14;
  };
  const PAS_ECHEANCE = 16;
  const ligneEcheance = (e: DonneesContratPdf["echeances"][number], i: number, x: number, l: number) => {
    if (i % 2 === 1) page.drawRectangle({ x, y: y - PAS_ECHEANCE, width: l, height: PAS_ECHEANCE, color: FOND_LIGNE_PAIRE });
    ecrire(texteDoc(`${e.rang}.  ${dateLongue(e.date)}`), x + 8, y, { taille: 9, pas: PAS_ECHEANCE });
    ecrire(texteDoc(montant(e.montantCentimes)), x + l - 8, y, { taille: 9, pas: PAS_ECHEANCE, aDroite: true });
    y -= PAS_ECHEANCE;
    page.drawLine({ start: { x, y }, end: { x: x + l, y }, thickness: 0.5, color: TRAIT });
  };
  const enTeteEcheancier = (x: number, l: number) =>
    enTeteTableau(x, l, [{ texte: "Échéancier", x: x + 8 }, { texte: "Montant", x: x + l - 8, aDroite: true }]);

  const prestations = d.prestations.map((p) => `- ${p}`);
  const engagement = [d.texteEngagement.replaceAll("{{ANNEE}}", String(d.annee)), "", NOTE_PIECES];
  const ECART = 16;
  const largeurGauche = Math.round((utile - ECART) * 0.56);
  const largeurEcheancier = utile - ECART - largeurGauche;
  const gauche = [
    ...(prestations.length ? [mesurerBloc("CE QUI EST COMPRIS", prestations, largeurGauche)] : []),
    mesurerBloc("VOTRE ENGAGEMENT", engagement, largeurGauche),
  ];
  const hauteurGauche = gauche.reduce((h, b) => h + b.hauteur, 0) + (gauche.length - 1) * 12;
  const hauteurEcheancier = 20 + d.echeances.length * PAS_ECHEANCE;
  if (y - Math.max(hauteurGauche, hauteurEcheancier) >= BAS) {
    // Côte à côte : les blocs à gauche, l'échéancier à droite — le contrat tient sur une page.
    const haut = y;
    let yb = haut;
    for (const b of gauche) {
      dessinerBloc(b, MARGE, yb, largeurGauche);
      yb -= b.hauteur + 12;
    }
    const x = MARGE + largeurGauche + ECART;
    enTeteEcheancier(x, largeurEcheancier);
    d.echeances.forEach((e, i) => ligneEcheance(e, i, x, largeurEcheancier));
    y = haut - Math.max(hauteurGauche, hauteurEcheancier) - 14;
  } else {
    // Trop long pour tenir côte à côte : tout à la suite, en pleine largeur, sur autant de pages qu'il faut.
    if (prestations.length) blocALaSuite(mesurerBloc("CE QUI EST COMPRIS", prestations, utile));
    place(20 + PAS_ECHEANCE);
    enTeteEcheancier(MARGE, utile);
    d.echeances.forEach((e, i) => {
      place(PAS_ECHEANCE);
      ligneEcheance(e, i, MARGE, utile);
    });
    y -= 14;
    blocALaSuite(mesurerBloc("VOTRE ENGAGEMENT", engagement, utile));
  }

  // ── Accord : le cadre de signature du devis, à droite ────────────────────────────────────────────────────────────
  const instant = new Date(d.accord.at);
  const valide = Number.isFinite(instant.getTime());
  const quand = valide ? ` le ${dateLongue(jourDeParis(instant))} à ${heureDeParis(instant)}` : "";
  const LARGEUR_ACCORD = 250;
  const accord = enLignes(texteDoc(`Accord donné par ${d.accord.nom}${quand}`), gras, 9, LARGEUR_ACCORD - 24);
  const mandat = d.mandatReference ? enLignes(texteDoc(`Référence du mandat : ${d.mandatReference}`), normal, 8, LARGEUR_ACCORD - 24) : [];
  const hauteurAccord = 24 + accord.length * 13 + (mandat.length ? 4 + mandat.length * 11 : 0);
  place(hauteurAccord);
  page.drawSvgPath(cheminArrondi(LARGEUR_ACCORD, hauteurAccord, 4), { x: droite - LARGEUR_ACCORD, y, borderColor: TRAIT_CADRE, borderWidth: 1 });
  let ya = y - 12;
  for (const l of accord) {
    ecrire(l, droite - LARGEUR_ACCORD + 12, ya, { taille: 9, pas: 13, font: gras });
    ya -= 13;
  }
  ya -= 4;
  for (const l of mandat) {
    ecrire(l, droite - LARGEUR_ACCORD + 12, ya, { taille: 8, pas: 11, couleur: GRIS_DETAIL });
    ya -= 11;
  }

  // ── Pied de page légal, sur chaque page (celui du devis : nom, adresse, SIRET, TVA, forme, capital, RCS) ─────────
  // Retour à la ligne entre deux mentions, jamais au milieu d'un numéro.
  const pied: string[] = [];
  for (
    const mention of [
      d.marque.nom, d.marque.adresse ?? "", d.marque.siret ? `SIRET ${d.marque.siret}` : "",
      d.marque.tvaIntra ? `TVA ${d.marque.tvaIntra}` : "", ...(d.marque.mentionsLegales ?? "").split(SEP),
    ].map((m) => texteDoc(m).trim()).filter(Boolean)
  ) {
    const essai = pied.length ? `${pied[pied.length - 1]}${SEP}${mention}` : mention;
    if (pied.length && normal.widthOfTextAtSize(essai, 7) <= utile) pied[pied.length - 1] = essai;
    else pied.push(...enLignes(mention, normal, 7, utile));
  }
  pied.splice(3);
  for (const p of doc.getPages()) {
    page = p;
    const hautPied = 25 + pied.length * 9;
    page.drawLine({ start: { x: MARGE, y: hautPied + 8 }, end: { x: droite, y: hautPied + 8 }, thickness: 0.5, color: TRAIT });
    pied.forEach((l, i) => ecrire(l, MARGE, hautPied - i * 9, { taille: 7, pas: 9, couleur: GRIS_LIBELLE, centre: utile }));
  }

  return await doc.save();
}

// Devis signé = le PDF tel qu'il a été envoyé (jamais régénéré), avec l'accord du client posé DANS la zone
// « Bon pour accord » du devis : date, nom et signature (Eric 2026-12-12). La zone est retrouvée par son libellé
// dans la couche texte du PDF ; introuvable (zone absente du modèle, libellé changé), une page d'accord est
// ajoutée à la fin à la place. Le texte vient de `texteAccordPdf` (src/lib/devisAccord.js), déjà réduit aux
// caractères que la police standard sait écrire.
import { PDFDocument, StandardFonts, rgb } from "npm:@cantoo/pdf-lib@2.11.1";
import { getDocumentProxy } from "npm:unpdf@2.1.0";

const PREFIXE_PNG = "data:image/png;base64,";
// Largeur utile de la zone de signature du gabarit (DevisPDF.jsx : 200 de large, 12 de marge intérieure).
const LARGEUR_ZONE = 176;

interface Texte { zone: string[]; titre: string; lignes: string[] }
interface Zone { page: number; x: number; yLibelle: number; largeurLibelle: number; ySous: number | null }

function octetsDeLaSignature(dataUrl: string): Uint8Array | null {
  if (!dataUrl.startsWith(PREFIXE_PNG)) return null;
  try {
    return Uint8Array.from(atob(dataUrl.slice(PREFIXE_PNG.length)), (c) => c.charCodeAt(0));
  } catch (_e) {
    return null;
  }
}

const cle = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Dernière occurrence du libellé de la zone de signature, et la ligne « Date et signature » juste dessous. */
async function trouverZone(pdf: Uint8Array, libelle: string): Promise<Zone | null> {
  const cherche = cle(libelle);
  if (!cherche) return null;
  try {
    // Copie : pdf.js peut s'approprier le tampon qu'on lui confie.
    const doc = await getDocumentProxy(pdf.slice());
    for (let n = doc.numPages; n >= 1; n--) {
      const page = await doc.getPage(n);
      if (page.rotate) continue;
      // deno-lint-ignore no-explicit-any
      const items = ((await page.getTextContent()).items as any[]).filter((i) => typeof i.str === "string" && Array.isArray(i.transform));
      const trouves = items.filter((i) => cle(i.str) === cherche);
      const l = trouves.at(-1);
      if (!l) continue;
      const x = Number(l.transform[4]);
      const y = Number(l.transform[5]);
      const dessous = items
        .filter((i) => Math.abs(Number(i.transform[4]) - x) < 2 && Number(i.transform[5]) < y && Number(i.transform[5]) > y - 90 && cle(i.str))
        .sort((a, b) => Number(b.transform[5]) - Number(a.transform[5]))[0];
      if (![x, y].every(Number.isFinite)) return null;
      return { page: n - 1, x, yLibelle: y, largeurLibelle: Number(l.width) || 60, ySous: dessous ? Number(dessous.transform[5]) : null };
    }
  } catch (_e) {
    // Couche texte illisible : on ajoutera la page d'accord.
  }
  return null;
}

/**
 * @param pdfEnvoye octets du PDF envoyé au client
 * @param texte ce qu'écrit l'accord (`texteAccordPdf`)
 * @param signaturePng image de la signature (data URL PNG)
 * @param libelleZone libellé de la zone de signature du devis (« Bon pour accord »)
 * @returns le PDF signé, ou null si la signature est illisible
 */
export async function apposerAccord(
  pdfEnvoye: Uint8Array,
  texte: Texte,
  signaturePng: string,
  libelleZone = "",
): Promise<Uint8Array | null> {
  const image = octetsDeLaSignature(signaturePng);
  if (!image) return null;
  // Lire la couche texte coûte du calcul : au-delà de 3 Mo (devis à lourdes annexes), la page d'accord est ajoutée.
  const zone = pdfEnvoye.length <= 3_000_000 ? await trouverZone(pdfEnvoye, libelleZone) : null;
  const doc = await PDFDocument.load(pdfEnvoye);
  const gras = await doc.embedFont(StandardFonts.HelveticaBold);
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const signature = await doc.embedPng(image);
  const sombre = rgb(0.13, 0.13, 0.13);
  const gris = rgb(0.4, 0.4, 0.4);

  // Hauteur libre entre le libellé et le trait : il en faut assez pour une signature lisible.
  const bas = zone ? (zone.ySous ?? zone.yLibelle - 43) + 13 : 0;
  if (zone && zone.yLibelle + 8 - bas >= 18 && zone.page < doc.getPageCount()) {
    const page = doc.getPage(zone.page);
    // Date et nom sous le libellé, à gauche ; signature à droite du libellé, sur toute la hauteur libre.
    const xImage = zone.x + Math.min(zone.largeurLibelle, 80) + 8;
    const largeurTexte = xImage - zone.x - 4;
    let y = zone.yLibelle - 10;
    for (const ligne of texte.zone) {
      if (y < bas) break;
      let t = ligne;
      while (t.length > 3 && normal.widthOfTextAtSize(t, 6.5) > largeurTexte) t = t.slice(0, -1);
      page.drawText(t, { x: zone.x, y, size: 6.5, font: normal, color: sombre });
      y -= 8.5;
    }
    const lMax = zone.x + LARGEUR_ZONE - xImage;
    const hMax = zone.yLibelle + 8 - bas;
    const echelle = Math.min(lMax / signature.width, hMax / signature.height);
    const l = signature.width * echelle;
    const h = signature.height * echelle;
    page.drawImage(signature, { x: xImage + (lMax - l) / 2, y: bas + (hMax - h) / 2, width: l, height: h });
    return await doc.save();
  }

  // Zone introuvable : page d'accord ajoutée à la fin.
  const page = doc.addPage([595.28, 841.89]); // A4
  const marge = 56;
  let y = 841.89 - 90;
  page.drawText(texte.titre, { x: marge, y, size: 20, font: gras, color: sombre });
  y -= 34;
  for (const [i, ligne] of texte.lignes.entries()) {
    const petit = i >= 3; // empreinte : en petit, en bas du texte
    page.drawText(ligne, { x: marge, y, size: petit ? 8 : 11, font: normal, color: petit ? gris : sombre, maxWidth: 595.28 - 2 * marge });
    y -= petit ? 12 : i === 2 ? 28 : 18;
  }
  const echelle = Math.min(260 / signature.width, 120 / signature.height);
  const l = signature.width * echelle;
  const h = signature.height * echelle;
  y -= 20;
  page.drawText("Signature du client", { x: marge, y, size: 9, font: normal, color: gris });
  y -= 140;
  page.drawRectangle({ x: marge, y, width: 284, height: 132, borderColor: rgb(0.8, 0.8, 0.8), borderWidth: 0.75 });
  page.drawImage(signature, { x: marge + 12, y: y + (132 - h) / 2, width: l, height: h });
  return await doc.save();
}

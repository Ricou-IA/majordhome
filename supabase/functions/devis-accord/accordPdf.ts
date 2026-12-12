// Devis signé = le PDF tel qu'il a été envoyé (jamais régénéré), suivi d'une page d'accord :
// mention, date, nom, signature du client, empreinte du document accepté.
// Le texte vient de `texteAccordPdf` (src/lib/devisAccord.js), déjà réduit aux caractères
// que la police standard sait écrire.
import { PDFDocument, StandardFonts, rgb } from "npm:@cantoo/pdf-lib@2.11.1";

const PREFIXE_PNG = "data:image/png;base64,";

function octetsDeLaSignature(dataUrl: string): Uint8Array | null {
  if (!dataUrl.startsWith(PREFIXE_PNG)) return null;
  try {
    return Uint8Array.from(atob(dataUrl.slice(PREFIXE_PNG.length)), (c) => c.charCodeAt(0));
  } catch (_e) {
    return null;
  }
}

/**
 * @param pdfEnvoye octets du PDF envoyé au client
 * @param texte titre et lignes de la page d'accord
 * @param signaturePng image de la signature (data URL PNG)
 * @returns le PDF signé, ou null si la signature est illisible
 */
export async function apposerAccord(
  pdfEnvoye: Uint8Array,
  texte: { titre: string; lignes: string[] },
  signaturePng: string,
): Promise<Uint8Array | null> {
  const image = octetsDeLaSignature(signaturePng);
  if (!image) return null;
  const doc = await PDFDocument.load(pdfEnvoye);
  const gras = await doc.embedFont(StandardFonts.HelveticaBold);
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const signature = await doc.embedPng(image);

  const page = doc.addPage([595.28, 841.89]); // A4
  const marge = 56;
  const sombre = rgb(0.13, 0.13, 0.13);
  const gris = rgb(0.4, 0.4, 0.4);
  let y = 841.89 - 90;
  page.drawText(texte.titre, { x: marge, y, size: 20, font: gras, color: sombre });
  y -= 34;
  for (const [i, ligne] of texte.lignes.entries()) {
    const petit = i >= 3; // empreinte : en petit, en bas du texte
    page.drawText(ligne, { x: marge, y, size: petit ? 8 : 11, font: normal, color: petit ? gris : sombre, maxWidth: 595.28 - 2 * marge });
    y -= petit ? 12 : i === 2 ? 28 : 18;
  }

  // Signature : au plus 260 × 120, proportions gardées, dans un cadre.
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

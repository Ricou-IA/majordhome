// deno test --node-modules-dir=none --allow-env --allow-read supabase/functions/_shared/mensualisationContratPdf.test.ts
// (--allow-env : _shared/mail.ts lit l'environnement à l'import)
import { assert, assertEquals } from "jsr:@std/assert@1";
import { PDFDocument } from "npm:@cantoo/pdf-lib@2.11.1";
import {
  type DonneesContratPdf,
  donneesContratDepuisContexte,
  chargerLogo,
  genererContratPdf,
  nomFichierContrat,
  texteSur,
} from "./mensualisationContratPdf.ts";

function exemple(): DonneesContratPdf {
  const echeances = Array.from({ length: 12 }, (_, i) => ({
    rang: i + 1,
    date: `2026-${String(i + 1).padStart(2, "0")}-10`,
    montantCentimes: 1250,
  }));
  return {
    marque: { nom: "Mayer Énergie", telephone: "03 89 00 00 00", adresse: "12 rue des Lilas, 68000 Colmar" },
    client: { prenom: "Jeanne", nom: "Martin" },
    contrat: { numero: "CTR-00408", equipements: ["Chaudière gaz", "Poêle à granulés"], moisVisite: 10 },
    annee: 2026,
    montantAnnuelCentimes: 15000,
    echeances,
    texteEngagement: "Vous vous engagez pour l'année {{ANNEE}}. Si un prélèvement est annulé, le reste de l'année reste dû.",
    accord: { nom: "Jeanne Martin", at: "2026-12-14T09:30:00Z" },
    mandatReference: "mandate_1Abc",
    prestations: ["Contrôle général de l’installation et réglages", "Nettoyage des composants principaux"],
  };
}

Deno.test("genererContratPdf rend un PDF d'une page", async () => {
  const pdf = await genererContratPdf(exemple());
  assertEquals(new TextDecoder().decode(pdf.slice(0, 5)), "%PDF-");
  assertEquals((await PDFDocument.load(pdf)).getPageCount(), 1);
});

Deno.test("caractères hors WinAnsi : aucun rejet", async () => {
  await genererContratPdf({ ...exemple(), client: { prenom: "Zoé 🙂", nom: "Lœuf" } });
});

Deno.test("contrat sans équipement ni mois, une échéance", async () => {
  await genererContratPdf({
    ...exemple(),
    contrat: { numero: "CTR-00930", equipements: [], moisVisite: null },
    echeances: [{ rang: 1, date: "2026-12-14", montantCentimes: 1200 }],
  });
});

Deno.test("aucune prestation : pas de rubrique, sans erreur", async () => {
  const pdf = await genererContratPdf({ ...exemple(), prestations: [] });
  assertEquals((await PDFDocument.load(pdf)).getPageCount(), 1);
});

Deno.test("beaucoup d'échéances : plusieurs pages, sans erreur", async () => {
  const echeances = Array.from({ length: 40 }, (_, i) => ({ rang: i + 1, date: "2026-12-14", montantCentimes: 100 }));
  const pdf = await genererContratPdf({ ...exemple(), echeances });
  assert((await PDFDocument.load(pdf)).getPageCount() >= 2);
});

Deno.test("donneesContratDepuisContexte : null sans mensualisation active", () => {
  assertEquals(donneesContratDepuisContexte({ mensualisation: null }), null);
  assertEquals(donneesContratDepuisContexte({ mensualisation: { etat: "en_attente_mandat" } }), null);
});

Deno.test("donneesContratDepuisContexte : contexte actif", () => {
  const d = donneesContratDepuisContexte({
    annee: 2026,
    contrat: { contract_number: "CTR-00408", maintenance_month: 10 },
    client: { first_name: "Jeanne", last_name: "Martin" },
    equipements: ["Chaudière gaz"],
    settings: { brand_name: "Mayer Énergie", phone: "03 89 00 00 00", address: "12 rue des Lilas", postal_code: "68000", city: "Colmar" },
    mensualisation: {
      etat: "active", annee: 2026, montant_annuel_centimes: 15000, accord_nom: "Jeanne Martin",
      accord_at: "2026-12-14T09:30:00Z", stripe_mandate_id: "mandate_1Abc",
      echeances: [{ rang: 2, date_prevue: "2027-01-10", montant_centimes: 1250, etat: "prevue" }, { rang: 1, date_prevue: "2026-12-10", montant_centimes: 1250, etat: "versee" }],
    },
  });
  assert(d);
  assertEquals(d.contrat, { numero: "CTR-00408", equipements: ["Chaudière gaz"], moisVisite: 10 });
  assertEquals(d.echeances.map((e) => e.rang), [1, 2]);
  assertEquals(d.marque.adresse, "12 rue des Lilas, 68000 Colmar");
  assertEquals(d.mandatReference, "mandate_1Abc");
  assert(d.prestations.length > 0);
});

const CTX_ENGAGEMENT = (accordTexte?: unknown) => ({
  annee: 2026,
  contrat: { contract_number: "CTR-00408", maintenance_month: 10 },
  client: { first_name: "Jeanne", last_name: "Martin" },
  equipements: [],
  settings: { brand_name: "Mayer Énergie", mensualisation: { texte_engagement: "Texte d'aujourd'hui pour {{ANNEE}}." } },
  mensualisation: {
    etat: "active", annee: 2026, montant_annuel_centimes: 15000, accord_nom: "Jeanne Martin", accord_at: "2026-12-14T09:30:00Z",
    ...(accordTexte === undefined ? {} : { accord_texte: accordTexte }), echeances: [],
  },
});

Deno.test("donneesContratDepuisContexte : le texte d'engagement est celui que le client a accepté, pas celui des réglages d'aujourd'hui", () => {
  const d = donneesContratDepuisContexte(CTX_ENGAGEMENT("Vous vous engagez pour l'année 2026, texte d'hier."));
  assertEquals(d?.texteEngagement, "Vous vous engagez pour l'année 2026, texte d'hier.");
});

Deno.test("donneesContratDepuisContexte : sans texte accepté (absent, vide, non textuel) ⇒ texte des réglages", () => {
  for (const accord of [undefined, null, "", "   ", 42]) {
    const d = donneesContratDepuisContexte(CTX_ENGAGEMENT(accord));
    assertEquals(d?.texteEngagement, "Texte d'aujourd'hui pour {{ANNEE}}.", `accord_texte=${String(accord)}`);
  }
});

Deno.test("texteSur", () => {
  assertEquals(texteSur("Lœuf d’été 🙂"), "Loeuf d'été ?");
  assertEquals(texteSur("1 250,00 €"), "1 250,00 €");
});

Deno.test("nomFichierContrat", () => assertEquals(nomFichierContrat("CTR-00408"), "Contrat-mensualisation-CTR-00408.pdf"));

Deno.test("déterminisme : deux générations (à plus d'une seconde d'écart) donnent les mêmes octets (idempotence Resend)", async () => {
  const a = await genererContratPdf(exemple());
  await new Promise((r) => setTimeout(r, 1100));
  const b = await genererContratPdf(exemple());
  assertEquals(a.length, b.length);
  assert(a.every((o, i) => o === b[i]), "les deux PDF diffèrent");
});

// PNG 1 × 1 (transparent) : un logo que la bibliothèque sait lire.
const PNG_1X1 = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
const avecCharte = (): DonneesContratPdf => ({
  ...exemple(),
  marque: {
    ...exemple().marque, email: "contact@exemple.fr", siret: "100 288 224 00015", tvaIntra: "FR 06 449776916",
    mentionsLegales: "SAS — capital 6 000 € — 100 288 224 R.C.S. Albi", couleur: "#f97316", logoUrl: "https://exemple.fr/logo.png",
  },
});

Deno.test("présentation de l'entreprise (logo, couleur, mentions) : une page, mêmes octets d'une génération à l'autre", async () => {
  const appels: string[] = [];
  const chargerLogo = (url: string) => { appels.push(url); return Promise.resolve({ octets: PNG_1X1, type: "png" as const }); };
  const a = await genererContratPdf(avecCharte(), { chargerLogo });
  const b = await genererContratPdf(avecCharte(), { chargerLogo });
  assertEquals(appels, ["https://exemple.fr/logo.png", "https://exemple.fr/logo.png"]);
  assertEquals((await PDFDocument.load(a)).getPageCount(), 1);
  assert(a.length === b.length && a.every((o, i) => o === b[i]), "les deux PDF diffèrent");
  const sansLogo = await genererContratPdf(avecCharte(), { chargerLogo: () => Promise.resolve(null) });
  assert(a.length > sansLogo.length, "le logo n'est pas dans le PDF");
});

Deno.test("logo injoignable ou illisible, couleur illisible : le contrat sort quand même", async () => {
  await genererContratPdf(avecCharte(), { chargerLogo: () => Promise.resolve(null) });
  await genererContratPdf(avecCharte(), { chargerLogo: () => Promise.resolve({ octets: new Uint8Array([1, 2, 3]), type: "png" as const }) });
  await genererContratPdf({ ...avecCharte(), marque: { ...avecCharte().marque, couleur: "orange", logoUrl: null } });
});

Deno.test("sans adresse de logo : aucun appel réseau", async () => {
  let appels = 0;
  await genererContratPdf(exemple(), { chargerLogo: () => { appels++; return Promise.resolve(null); } });
  assertEquals(appels, 0);
});

Deno.test("chargerLogo : refuse ce qui n'est pas https, sans appel", async () => {
  assertEquals(await chargerLogo("http://exemple.fr/logo.png"), null);
  assertEquals(await chargerLogo("pas une adresse"), null);
});

Deno.test("textes très longs : plusieurs pages, sans erreur", async () => {
  const pdf = await genererContratPdf({ ...avecCharte(), marque: { ...avecCharte().marque, logoUrl: null }, texteEngagement: "Engagement très long. ".repeat(900) });
  assert((await PDFDocument.load(pdf)).getPageCount() >= 2);
});

Deno.test("donneesContratDepuisContexte : mentions de l'entreprise pour l'en-tête et le pied de page", () => {
  const d = donneesContratDepuisContexte({
    ...CTX_ENGAGEMENT("x"),
    settings: {
      brand_name: "Mayer Énergie", from_email: "contact@exemple.fr", accent_color: "#f97316", logo_url: "https://exemple.fr/logo.png",
      siret: "100 288 224 00015", tva_intra: "FR 06 449776916", legal_form: "SAS", capital: "6 000", rcs: "100 288 224 R.C.S. Albi",
    },
  });
  assertEquals(d?.marque, {
    nom: "Mayer Énergie", telephone: null, adresse: null, email: "contact@exemple.fr", siret: "100 288 224 00015",
    tvaIntra: "FR 06 449776916", mentionsLegales: "SAS — capital 6 000 € — 100 288 224 R.C.S. Albi", couleur: "#f97316",
    logoUrl: "https://exemple.fr/logo.png",
  });
});

Deno.test("nomFichierContrat : numéro vide ⇒ pas de tiret final", () => {
  assertEquals(nomFichierContrat(""), "Contrat-mensualisation.pdf");
  assertEquals(nomFichierContrat("CTR-1"), "Contrat-mensualisation-CTR-1.pdf");
});

// supabase/functions/_shared/ia/preparationDocument.ts
// Préparation du texte d'un document, UN LOT par appel : bail (document_texte_prendre / _avancer / _liberer),
// téléchargement, choix de la méthode page par page (choisirMethode), lecture par l'image des pages illisibles par
// lots de PAGES_PAR_LOT, écriture dans majordhome.document_textes.
//
// Code sorti tel quel de l'action `preparer` de l'edge ia-notice (2026-11-30) pour être partagé avec l'ingestion en
// tâche de fond (documents-ingestion) : aucune règle de lecture n'est réécrite. Les deux appelants diffèrent par
// QUI paie : ia-notice réserve des crédits pour un document d'organisation ; l'ingestion ne réserve rien (la plateforme
// paie la couche commune) — voir `credits`.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { USAGES } from "./credits.js";
import { choisirMethode } from "./lisibilite.js";
import { appelerClaude, extrairePages, lirePdfTexte, versBase64 } from "../ia.ts";
import type { Jetons } from "../iaCredits.ts";
import {
  MAX_TOKENS_TRANSCRIPTION, OCTETS_MAX, PAGES_PAR_LOT, SYSTEM_TRANSCRIPTION, consigneTranscription, decisionApresEchec,
  decisionEnregistree, essaisSansTexte, issueDuLot, issueFichierAbsent, lireTranscription, pagesOmises, pagesRestantes, statutDocument,
  stockageIntrouvable,
} from "../../ia-notice/gardes.js";

type PageTexte = { page: number; texte: string };
type LigneTexte = {
  id: string; empreinte: string; portee: "commun" | "organisation"; statut: string; methode: string | null;
  nb_pages: number | null; pages: PageTexte[] | null; qualite: Record<string, unknown> | null; erreur: string | null;
  termine_at: string | null;
};

/** Crédits d'un lot lu par l'image (document d'organisation). Absent : rien n'est réservé. */
export type CreditsPreparation = {
  /** Réserve pour un lot de `nbPages` pages. `refus` = code à rendre à l'écran (le bail expire, rien n'est marqué). */
  reserver: (nbPages: number) => Promise<{ ok: true; id: string } | { ok: false; refus: string; extra?: Record<string, unknown> }>;
  regler: (id: string, appel: { modele: string; usage: Jetons | null; dureeMs: number }) => Promise<void>;
  annuler: (id: string, modele: string, dureeMs: number, codeErreur: string, usage: Jetons | null) => Promise<void>;
};

export type ParametresPreparation = {
  empreinte: string;
  portee: "commun" | "organisation";
  /** Org pour lire les textes (document_textes_lire exige une org) : celle de l'appelant, ou celle qui a apporté le document. */
  orgLecture: string;
  /** p_org_id de document_texte_prendre : NULL pour un texte commun, l'org sinon. */
  orgTexte: string | null;
  bucket: string;
  storagePath: string;
  /** Identifiant du document pour les journaux de l'edge (jamais son contenu). */
  documentId: string;
  /** Préfixe des lignes de journal : « ia-notice », « documents-ingestion ». */
  journal: string;
  credits: CreditsPreparation | null;
  /**
   * Une lecture par l'image peut-elle encore commencer ? (tâche de fond : un appel au modèle peut durer 2 minutes,
   * l'edge est coupée avant.) Faux : le bail est rendu et l'appel répond `refus('budget')`, rien n'est payé.
   * Absent : toujours permis (ia-notice, un lot par appel de l'écran).
   */
  peutLireParImage?: () => boolean;
  /** Journal IA d'un appel payé par la plateforme (texte commun). Ne lève jamais. */
  journaliserCommun: (modele: string, usage: Jetons | null, dureeMs: number, codeErreur: string | null) => Promise<void>;
};

/**
 * `etat` : où en est le document (prêt, en cours, échec) — l'appelant le rend tel quel ou continue. `decisionSeule` :
 * cet appel a relu le PDF et enregistré la décision, sans lire de lot ; l'appelant ne doit PAS enchaîner un lot dans
 * le même appel (le temps de calcul de la relecture est déjà dépensé).
 * `refus` : rien n'a été marqué en échec (panne passagère, crédits, configuration) ; `code` est celui des écrans.
 */
export type ResultatPreparation =
  | { issue: "etat"; statut: string; pagesFaites: number | null; nbPages: number | null; decisionSeule?: boolean }
  | { issue: "refus"; code: string; extra?: Record<string, unknown> };

const codeDe = (e: unknown): string | null =>
  e && typeof e === "object" && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : null;
const messageDe = (e: unknown): string =>
  e && typeof e === "object" && typeof (e as { message?: unknown }).message === "string" ? (e as { message: string }).message : "";

/** Un lot de préparation. Lève seulement sur une erreur de base inattendue (l'appelant répond 5xx ou réessaie). */
export async function preparerUnLot(admin: SupabaseClient, p: ParametresPreparation): Promise<ResultatPreparation> {
  const id = { empreinte: p.empreinte, portee: p.portee };
  const etat = (statut: string, pagesFaites: number | null, nbPages: number | null): ResultatPreparation =>
    ({ issue: "etat", statut, pagesFaites, nbPages });
  const refus = (code: string, extra?: Record<string, unknown>): ResultatPreparation => ({ issue: "refus", code, extra });

  const lireLigne = async (): Promise<LigneTexte | null> => {
    const { data, error } = await admin.rpc("document_textes_lire", { p_empreintes: [id.empreinte], p_org_id: p.orgLecture });
    if (error) throw error;
    const lignes = Array.isArray(data) ? data as LigneTexte[] : [];
    return lignes.find((l) => l.empreinte === id.empreinte && l.portee === id.portee) ?? null;
  };
  const etatDe = async (): Promise<ResultatPreparation> => {
    const l = await lireLigne();
    const nb = l?.nb_pages ?? 0;
    const statut = statutDocument(l, Date.now());
    return etat(statut, statut === "pret" ? nb : null, l?.nb_pages ?? null);
  };

  const { data: prise, error: errPrise } = await admin.rpc("document_texte_prendre", {
    p_empreinte: id.empreinte, p_portee: id.portee, p_org_id: p.orgTexte,
  });
  if (errPrise) throw errPrise;
  const pr = (prise ?? {}) as { etat?: string; id?: string; jeton?: string };
  if (pr.etat !== "pris" || !pr.id || !pr.jeton) return await etatDe(); // prêt, occupé ou échec récent
  const texteId = pr.id;
  const jeton = pr.jeton;

  const avancer = async (pages: PageTexte[], statut: "en_cours" | "pret" | "echec", extra: {
    methode?: string | null; qualite?: Record<string, unknown> | null; nbPages?: number | null; erreur?: string | null;
  } = {}) => {
    const { error } = await admin.rpc("document_texte_avancer", {
      p_id: texteId, p_pages: pages, p_methode: extra.methode ?? null, p_qualite: extra.qualite ?? null,
      p_nb_pages: extra.nbPages ?? null, p_statut: statut, p_erreur: extra.erreur ?? null, p_jeton: jeton,
    });
    return error;
  };
  /** Bail perdu ou document terminé par un autre : rien d'écrit, on rend l'état relu. */
  const repli = async (error: { code?: string; message?: string }): Promise<ResultatPreparation> => {
    if (error.code === "55000" && (error.message === "bail_perdu" || error.message === "document_deja_termine")) {
      console.error(`[${p.journal}] préparation ${texteId} : ${error.message}, rien d'écrit`);
      return await etatDe();
    }
    throw error;
  };
  /** Échec définitif (redevient préparable après 24 h, document_texte_prendre). */
  const echecDefinitif = async (erreur: string): Promise<ResultatPreparation> => {
    const e = await avancer([], "echec", { erreur });
    if (e) return await repli(e);
    return etat("echec", 0, null);
  };

  // Seule étape qui télécharge le document (il faut ses octets pour le lire).
  let octets: Uint8Array;
  try {
    const { data, error } = await admin.storage.from(p.bucket).download(p.storagePath);
    if (error || !data) throw error ?? new Error("document introuvable dans le stockage");
    if (data.size > OCTETS_MAX) throw Object.assign(new Error("document trop lourd"), { tropLourd: true });
    octets = new Uint8Array(await data.arrayBuffer());
  } catch (e) {
    if (stockageIntrouvable(e)) {
      // Document relevé : le texte est COMMUN, mais le fichier téléchargé est la copie d'UNE org. Sa copie absente
      // ne dit rien du document pour les autres : rien n'est écrit sur la ligne commune (le bail expire), l'échec
      // ne vaut que pour cet appel. Document déposé : échec définitif de la ligne de l'org (repris après 24 h).
      if (issueFichierAbsent(id.portee) === "echec_appel") {
        console.error(`[${p.journal}] préparation ${texteId} : copie du document ${p.documentId} absente, ligne commune intacte`);
        return etat("echec", 0, null);
      }
      return await echecDefinitif("fichier_introuvable");
    }
    if ((e as { tropLourd?: boolean })?.tropLourd === true) return await echecDefinitif("document_trop_lourd");
    console.error(`[${p.journal}] préparation ${texteId} : stockage indisponible (${codeDe(e) ?? messageDe(e) ?? "erreur"})`);
    return refus("ia_indisponible");
  }
  const deja = await lireLigne();
  // Décision déjà enregistrée par un appel précédent (decisionEnregistree) : le texte de tout le PDF n'est PAS relu.
  // Sinon il est relu, la décision enregistrée, et l'appel s'arrête là (premier passage d'un gros PDF : relire et lire
  // un lot par l'image dans le même appel dépassait le temps de calcul de l'edge, 2026-12-08).
  const reprise = decisionEnregistree(deja);
  let choix: { methode: string; pagesALire: number[]; qualite: Record<string, unknown> };
  let nbPages: number;
  let pagesTexte: PageTexte[] = [];
  if (reprise) {
    choix = { methode: reprise.methode, pagesALire: reprise.pagesALire, qualite: reprise.qualite };
    nbPages = reprise.nbPages;
  } else {
    let brutes: string[];
    try { brutes = await lirePdfTexte(octets); } catch {
      return await echecDefinitif("pdf_illisible");
    }
    if (!brutes.length) return await echecDefinitif("aucune_page");
    const c = choisirMethode(brutes);
    choix = { methode: c.methode, pagesALire: c.pagesALire, qualite: c.qualite };
    nbPages = brutes.length;
    pagesTexte = c.pages.flatMap((t: string, i: number) => (t ? [{ page: i + 1, texte: t }] : []));
  }
  const qualiteAvant = (deja?.qualite ?? {}) as Record<string, unknown>;
  const restantes: number[] = pagesRestantes(choix.pagesALire, deja?.pages ?? []);
  const nonTranscritesAvant = Number(qualiteAvant.pagesNonTranscrites ?? 0) || 0;
  /** `qualite` complète (document_texte_avancer la remplace en entier) : mesure du texte + compteurs. */
  const omisesAvant = pagesOmises([], qualiteAvant).reessayees;
  const qualite = (o: { nonTranscrites: number; essais?: number; lotEssai?: number | null; abandon?: string | null; omises?: number[] }) => ({
    ...choix.qualite, a_lire: choix.pagesALire, pagesNonTranscrites: o.nonTranscrites,
    essais_sans_texte: o.essais ?? 0, lot_essai: o.lotEssai ?? null, omises_reessayees: o.omises ?? omisesAvant,
    ...((o.abandon ?? qualiteAvant.abandon) ? { abandon: o.abandon ?? qualiteAvant.abandon } : {}),
  });

  /**
   * Écrit le lot (pages transcrites ou abandonnées en pages vides) avec le texte lu, puis l'issue décidée par
   * issueDuLot : en_cours s'il reste des pages, pret si le document a une page de texte (lots précédents compris),
   * echec (`erreurSansTexte`) sinon. Compteur de délais remis à 0.
   */
  const terminerLot = async (ecrites: PageTexte[], vides: number, erreurSansTexte: string, abandon: string | null, omises?: number[]): Promise<ResultatPreparation> => {
    const issue = issueDuLot({ restantes, ecrites, pagesTexte, deja: deja?.pages ?? [], erreurSansTexte });
    if (abandon) console.error(`[${p.journal}] préparation ${texteId} : ${abandon}, ${vides} page(s) non transcrite(s)`);
    if (issue.statut === "echec") return await echecDefinitif(issue.erreur ?? erreurSansTexte);
    const e = await avancer([...pagesTexte, ...ecrites], issue.statut, {
      methode: choix.methode, qualite: qualite({ nonTranscrites: nonTranscritesAvant + vides, abandon, omises }), nbPages,
    });
    if (e) return await repli(e);
    // Lot écrit, pages encore à lire : le bail est rendu, sinon l'appel suivant attendrait 3 minutes (recette R301).
    // Un échec ici ne défait rien : le bail expirera seul.
    if (issue.statut === "en_cours") {
      const { error: errLib } = await admin.rpc("document_texte_liberer", { p_id: texteId, p_jeton: jeton });
      if (errLib) console.error(`[${p.journal}] bail non rendu pour ${texteId} (code ${errLib.code ?? "inconnu"})`);
    }
    return etat(issue.statut, nbPages - issue.resteApres.length, nbPages);
  };
  const pagesVides = (numeros: number[]): PageTexte[] => numeros.map((n) => ({ page: n, texte: "" }));

  if (!restantes.length) return await terminerLot([], 0, "aucun_texte", null);

  // Premier passage d'un document à lire par l'image : la décision et le texte retenu sont enregistrés, le bail
  // rendu ; le lot suivant partira de la décision enregistrée, dans un appel qui n'a pas relu le PDF.
  if (!reprise) {
    const e = await avancer(pagesTexte, "en_cours", {
      methode: choix.methode, nbPages,
      qualite: qualite({ nonTranscrites: nonTranscritesAvant, essais: Number(qualiteAvant.essais_sans_texte) || 0,
        lotEssai: (qualiteAvant.lot_essai as number | null | undefined) ?? null }),
    });
    if (e) return await repli(e);
    const { error: errLib } = await admin.rpc("document_texte_liberer", { p_id: texteId, p_jeton: jeton });
    if (errLib) console.error(`[${p.journal}] bail non rendu pour ${texteId} (code ${errLib.code ?? "inconnu"})`);
    return { issue: "etat", statut: "en_cours", pagesFaites: nbPages - restantes.length, nbPages, decisionSeule: true };
  }

  // Pages lues par l'image : un lot de PAGES_PAR_LOT, extrait dans un petit PDF (le fournisseur facture chaque page).
  // Le document entier ne part jamais (il peut être chiffré, et chaque appel le facturerait en entier).
  const lot = restantes.slice(0, PAGES_PAR_LOT);
  let pdfLot: Uint8Array;
  try {
    pdfLot = await extrairePages(octets, lot);
  } catch {
    // L'extraction échoue pour tout le PDF (et non pour ce lot) : toutes les pages restantes sont abandonnées.
    return await terminerLot(pagesVides(restantes), restantes.length, "pdf_illisible", "extraction_impossible");
  }
  const consigne = consigneTranscription(lot);

  if (p.peutLireParImage && !p.peutLireParImage()) {
    const { error: errLib } = await admin.rpc("document_texte_liberer", { p_id: texteId, p_jeton: jeton });
    if (errLib) console.error(`[${p.journal}] bail non rendu pour ${texteId} (code ${errLib.code ?? "inconnu"})`);
    return refus("budget");
  }

  // Le texte déjà lu est écrit avant l'appel : il renouvelle le bail (3 minutes) pour la durée de l'appel.
  const eAvant = await avancer(pagesTexte, "en_cours", {
    methode: choix.methode, nbPages,
    qualite: qualite({ nonTranscrites: nonTranscritesAvant, essais: Number(qualiteAvant.essais_sans_texte) || 0,
      lotEssai: (qualiteAvant.lot_essai as number | null | undefined) ?? null }),
  });
  if (eAvant) return await repli(eAvant);

  // Modèle DEMANDÉ : c'est lui qui est tarifé et journalisé (l'identifiant rendu par l'API peut être daté).
  const modele = USAGES.preparation_document.modele as string;
  let reservation: string | null = null;
  if (id.portee === "organisation" && p.credits) {
    const r = await p.credits.reserver(lot.length);
    if (!r.ok) return refus(r.refus, r.extra);
    reservation = r.id;
  }
  const journaliser = async (usage: Jetons | null, dureeMs: number, codeErreur: string | null) => {
    if (id.portee !== "commun") return;
    await p.journaliserCommun(modele, usage, dureeMs, codeErreur);
  };

  const appel = await appelerClaude({
    modele, system: SYSTEM_TRANSCRIPTION, maxTokens: MAX_TOKENS_TRANSCRIPTION, garderPartiel: true,
    blocs: [
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: versBase64(pdfLot) } },
      { type: "text", text: consigne },
    ],
  });
  if (!appel.ok) {
    const codeErreur = appel.refus ? "refus_modele" : appel.delaiSansTexte ? "delai_sans_texte"
      : appel.statut === 400 ? "requete_refusee" : "ia_indisponible";
    if (reservation && p.credits) await p.credits.annuler(reservation, modele, appel.dureeMs, codeErreur, appel.usage);
    await journaliser(appel.usage, appel.dureeMs, codeErreur);
    const decision = decisionApresEchec(appel);
    // Refus du contenu (modèle, 413, 422) : seules les pages DU LOT sont abandonnées, les autres lots continuent.
    if (decision === "abandonner_pages") return await terminerLot(pagesVides(lot), lot.length, "document_refuse", codeErreur);
    // Délai sans texte ou 400 (peut-être une erreur de configuration commune) : un essai raté de plus, abandon au 3ᵉ.
    if (decision === "compter_essai") {
      const compte = essaisSansTexte(qualiteAvant, lot);
      if (compte.abandonner) return await terminerLot(pagesVides(lot), lot.length, "document_refuse", codeErreur);
      const e = await avancer([], "en_cours", {
        methode: choix.methode, nbPages,
        qualite: qualite({ nonTranscrites: nonTranscritesAvant, essais: compte.essais, lotEssai: compte.lotEssai }),
      });
      if (e) return await repli(e);
    }
    // Panne passagère ou configuration (clé absente, 401 / 403) : rien n'est marqué en échec, le bail expire.
    return refus("ia_indisponible");
  }
  if (reservation && p.credits) {
    try { await p.credits.regler(reservation, { modele, usage: appel.usage, dureeMs: appel.dureeMs }); } catch (e) {
      console.error(`[${p.journal}] règlement de la préparation impossible (code ${codeDe(e) ?? "inconnu"})`);
    }
  }
  await journaliser(appel.usage, appel.dureeMs, null);

  // Réponse coupée (max_tokens) ou abandonnée par délai (texte arrivé gardé) : la dernière page rendue est retirée.
  const complet = appel.stopReason !== "max_tokens" && appel.stopReason !== "delai";
  const lu = lireTranscription(appel.texte, lot, { complet });
  // Réponse complète : une page non rendue est reprise une fois dans un lot suivant (le modèle en omet une sur vingt au
  // hasard), notée vide à la seconde omission (comptée, jamais inventée) pour ne pas la redemander sans fin.
  // Réponse coupée : les pages non rendues restent à lire ; si aucune ne l'a été, la première est notée vide.
  const omises = complet ? pagesOmises(lu.manquantes, qualiteAvant) : { vides: [] as number[], reessayees: omisesAvant };
  let vides: number[] = omises.vides;
  if (!complet && !lu.pages.length) vides = [lot[0]];
  return await terminerLot([...lu.pages, ...pagesVides(vides)], vides.length, "aucun_texte", null, omises.reessayees);
}

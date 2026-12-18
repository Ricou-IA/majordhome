// _shared/documents/recherche.ts — LA recherche dans les documents, seule définition, partagée par les edges
// documents-rechercher (passages rendus tels quels) et documents-repondre (passages donnés au modèle).
// Fichier propre aux edges (pas une copie de src/lib) : il se modifie ici.
//
// L'ACCÈS n'est jamais décidé ici : rag_rechercher est appelée avec le client reçu, qui doit être celui de la
// personne (son jeton) — la fonction SQL dérive d'auth.uid() les couches permises.
// Service de vecteurs en panne : la recherche continue par les mots seuls (`parMotsSeulement`), jamais d'erreur.
// Rien de la question n'est journalisé.

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { requeteDeLaQuestion } from "./motsCles.js";
import { fusionnerAvecPart, metiersDuTexte } from "./natureDocument.js";
import { poidsCoucheCommune } from "./poidsCouche.js";
import { MODELE_VECTEURS_ACTIF, RECHERCHE } from "./reglages.js";
import { vectoriser } from "./vecteurs.ts";

export type LigneRecherche = {
  passage_id: string; document_id: string; couche: string; titre: string | null; document_type: string | null;
  page_debut: number | null; page_fin: number | null; titre_section: string | null; contenu: string;
  similarite: number | null; score: number; provenance: string; bucket: string | null; storage_path: string | null;
  /** Niveau d'autorité du document (20261213_1) : 1 réglementation et normes … 4 fabricant ; null = inconnu. */
  autorite: number | null;
  /** Titre de l'édition qui remplace celle-ci (R811), sinon null. */
  remplace_par_titre: string | null;
};

export type ResultatRecherche =
  | {
    ok: true; lignes: LigneRecherche[]; termes: string[]; parMotsSeulement: boolean;
    /** Vecteur de la question au modèle actif (null : service en panne). Repris par le maillage (rag_passages_mailles). */
    vecteur: number[] | null;
    /** Faux quand il n'y avait ni vecteur ni mot à chercher : la base n'a pas été interrogée. */
    cherche: boolean;
    jetons: number; coutUsd: number | null; codeErreur: string | null; dureeMs: number;
    /** Métiers reconnus (clés de la taxonomie, jamais la question) : dans la question, et de l'appareil nommé. */
    metiers: { question: string[]; appareil: string[] };
  }
  | { ok: false; code: "non_autorise" | "recherche_indisponible" };

/**
 * Cherche les passages qui répondent à une question : vecteur de la question au modèle actif (le même que celui des
 * passages), requête par mots, puis rag_rechercher au jeton de la personne.
 */
export async function rechercherPassages(user: SupabaseClient, p: {
  orgId: string; question: string; couches: string[]; clientId: string | null; equipmentModelId: string | null; nombre: number;
  /** « regles » ou « notices » (question générale seulement, validerGenre) ; null = tous les documents. */
  genre: string | null;
}): Promise<ResultatRecherche> {
  // Vocabulaire du métier (« codes erreurs » → « alarme ») : seulement dans la requête par mots ; les termes rendus
  // restent ceux de la question. Une seule définition, partagée avec les bancs. Question sur un client ou un modèle :
  // les mots de l'appareil connu ne sont pas des termes (mots vides par usage, R808).
  const { termes, requete }: { termes: string[]; requete: string } =
    requeteDeLaQuestion(p.question, { appareilConnu: Boolean(p.clientId || p.equipmentModelId) });

  // Vecteur de la question, au modèle actif. En panne : mots seuls.
  const debut = performance.now();
  let vecteur: number[] | null = null;
  let jetons = 0;
  let coutUsd: number | null = null;
  let codeErreur: string | null = null;
  try {
    const calcul = await vectoriser([p.question], MODELE_VECTEURS_ACTIF);
    vecteur = calcul.vecteurs[0] ?? null;
    jetons = calcul.jetons;
    coutUsd = calcul.coutUsd;
  } catch (e) {
    codeErreur = "vecteurs_indisponibles";
    console.error(`[recherche-documents] vecteurs indisponibles : ${e instanceof Error ? e.message : "erreur"}`);
  }
  // Métiers de la question (« poêle à granulés ») : favorisés, ceux d'un autre appareil reculés (R810). Même règle que
  // pour les titres des documents et les types d'appareil (natureDocument.js).
  const metiersQuestion: string[] = metiersDuTexte(p.question);
  if (!vecteur && !requete) {
    return {
      ok: true, vecteur, lignes: [], termes, parMotsSeulement: true, cherche: false,
      jetons, coutUsd, codeErreur, dureeMs: Math.round(performance.now() - debut), metiers: { question: metiersQuestion, appareil: [] },
    };
  }

  // Métiers de l'appareil nommé (client ou modèle), lus dans les libellés de ses types d'équipement, au jeton.
  // En panne : la recherche continue sans la bibliothèque, jamais une erreur pour elle.
  let metiersAppareil: string[] = [];
  if (p.clientId || p.equipmentModelId) {
    const { data: libelles, error: errLibelles } = await user.rpc("rag_libelles_appareils", {
      p_org_id: p.orgId, p_client_id: p.clientId, p_equipment_model_id: p.equipmentModelId,
    });
    if (errLibelles) {
      if (errLibelles.code === "42501") return { ok: false, code: "non_autorise" };
      console.error(`[recherche-documents] libellés des appareils illisibles (code ${errLibelles.code ?? "inconnu"})`);
    } else {
      metiersAppareil = [...new Set(((libelles ?? []) as string[]).flatMap((l) => metiersDuTexte(l)))].sort();
    }
  }

  // La recherche elle-même, au jeton de la personne : la fonction dérive ses couches d'auth.uid().
  const base = {
    p_org_id: p.orgId,
    p_modele: MODELE_VECTEURS_ACTIF.cle,
    p_vecteur: vecteur ? JSON.stringify(vecteur) : null,
    p_requete_mots: requete,
    p_nombre: p.nombre,
    p_couches: p.couches,
    p_client_id: p.clientId,
    p_equipment_model_id: p.equipmentModelId,
    p_poids_commune: poidsCoucheCommune({ clientId: p.clientId, termesNormatifs: [], question: p.question, poidsRegle: RECHERCHE.poids_commune }),
    p_seuil: RECHERCHE.seuil,
    p_metiers: null as string[] | null,
    p_metiers_favoris: metiersQuestion.length ? metiersQuestion : null,
    // Envoyé seulement s'il est demandé : sans lui, l'appel reste celui d'avant 20261226_1.
    ...(p.genre ? { p_genre: p.genre } : {}),
  };
  // Question sur un client ou un modèle : deux ensembles, ses documents ET la bibliothèque des métiers de l'appareil
  // (R803), fusionnés avec une part garantie à chacun (fusionnerAvecPart).
  const chercher = (parametres: typeof base) => user.rpc("rag_rechercher", parametres);
  const [rAppareil, rBibliotheque] = await Promise.all([
    chercher(base),
    metiersAppareil.length && p.couches.includes("commune")
      ? chercher({ ...base, p_client_id: null, p_equipment_model_id: null, p_couches: ["commune"], p_metiers: metiersAppareil })
      : Promise.resolve(null),
  ]);
  const { data: lignes, error: errRecherche } = rAppareil;
  if (errRecherche) {
    if (errRecherche.code === "42501") return { ok: false, code: "non_autorise" };
    console.error(`[recherche-documents] recherche impossible (code ${errRecherche.code ?? "inconnu"})`);
    return { ok: false, code: "recherche_indisponible" };
  }
  let resultat = (lignes ?? []) as LigneRecherche[];
  if (rBibliotheque) {
    if (rBibliotheque.error) {
      console.error(`[recherche-documents] bibliothèque de métier illisible (code ${rBibliotheque.error.code ?? "inconnu"})`);
    } else {
      resultat = fusionnerAvecPart(resultat, (rBibliotheque.data ?? []) as LigneRecherche[], { nombre: p.nombre });
    }
  }

  return {
    ok: true, vecteur, lignes: resultat, termes, parMotsSeulement: !vecteur, cherche: true,
    jetons, coutUsd, codeErreur, dureeMs: Math.round(performance.now() - debut),
    metiers: { question: metiersQuestion, appareil: metiersAppareil },
  };
}

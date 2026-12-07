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
import { poidsCoucheCommune } from "./poidsCouche.js";
import { MODELE_VECTEURS_ACTIF, RECHERCHE } from "./reglages.js";
import { vectoriser } from "./vecteurs.ts";

export type LigneRecherche = {
  passage_id: string; document_id: string; couche: string; titre: string | null; document_type: string | null;
  page_debut: number | null; page_fin: number | null; titre_section: string | null; contenu: string;
  similarite: number | null; score: number; provenance: string; bucket: string | null; storage_path: string | null;
};

export type ResultatRecherche =
  | {
    ok: true; lignes: LigneRecherche[]; termes: string[]; parMotsSeulement: boolean;
    /** Vecteur de la question au modèle actif (null : service en panne). Repris par le maillage (rag_passages_mailles). */
    vecteur: number[] | null;
    /** Faux quand il n'y avait ni vecteur ni mot à chercher : la base n'a pas été interrogée. */
    cherche: boolean;
    jetons: number; coutUsd: number | null; codeErreur: string | null; dureeMs: number;
  }
  | { ok: false; code: "non_autorise" | "recherche_indisponible" };

/**
 * Cherche les passages qui répondent à une question : vecteur de la question au modèle actif (le même que celui des
 * passages), requête par mots, puis rag_rechercher au jeton de la personne.
 */
export async function rechercherPassages(user: SupabaseClient, p: {
  orgId: string; question: string; couches: string[]; clientId: string | null; equipmentModelId: string | null; nombre: number;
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
  if (!vecteur && !requete) {
    return {
      ok: true, vecteur, lignes: [], termes, parMotsSeulement: true, cherche: false,
      jetons, coutUsd, codeErreur, dureeMs: Math.round(performance.now() - debut),
    };
  }

  // La recherche elle-même, au jeton de la personne : la fonction dérive ses couches d'auth.uid().
  const { data: lignes, error: errRecherche } = await user.rpc("rag_rechercher", {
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
  });
  if (errRecherche) {
    if (errRecherche.code === "42501") return { ok: false, code: "non_autorise" };
    console.error(`[recherche-documents] recherche impossible (code ${errRecherche.code ?? "inconnu"})`);
    return { ok: false, code: "recherche_indisponible" };
  }

  return {
    ok: true, vecteur, lignes: (lignes ?? []) as LigneRecherche[], termes, parMotsSeulement: !vecteur, cherche: true,
    jetons, coutUsd, codeErreur, dureeMs: Math.round(performance.now() - debut),
  };
}

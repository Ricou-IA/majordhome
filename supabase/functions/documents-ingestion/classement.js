// supabase/functions/documents-ingestion/classement.js — étape de classement des documents déposés
// Un document déposé à la main naît « à classer » (migration 20261203_2). Cette étape, appelée par `traiter` avant
// l'ingestion, lit le début du texte de chacun, demande son type au modèle et l'écrit par la RPC du serveur.
// Toutes les règles sont dans _shared/documents/classement.js ; les accès (base, stockage, modèle) sont INJECTÉS,
// ce fichier se teste donc par node (scripts/documents/classement-etape.test.mjs).
//
// Issues d'un document :
//   - définitive sans appel au modèle (PDF illisible ou sans texte, fichier introuvable, trop lourd) : « autre » ;
//   - classé par le modèle : son type, ou « autre » avec partage bloqué s'il a lu une donnée de client ;
//   - panne passagère (stockage, modèle indisponible, réponse hors format, erreur inattendue) : essai raté, compté
//     par la base, qui range le document « autre » au troisième — un document ne reste jamais « à classer ».
// Les documents se prennent UN PAR UN : si l'edge est coupée en plein traitement (PDF qui épuise la mémoire ou le
// temps), seul le document en main reste « pris » ; la base compte ses prises et le range « autre » à la troisième
// sans issue (equipment_documents_a_classer). Pris par lot, un document fautif aurait retenu les neuf suivants.

import { CLASSEMENT, classementSansAppel, decisionClassement, extraitPourClassement, lireClassement } from "../_shared/documents/classement.js";

/**
 * @typedef {{ id: string, org_id: string, storage_path: string, essais: number }} DocumentAClasser
 * @typedef {{ ok: boolean, entree?: unknown, usage?: unknown, dureeMs?: number }} ResultatAppel
 * @typedef {Object} Dependances
 * @property {(limite: number) => Promise<DocumentAClasser[]>} lister documents à classer (appelée pour UN document), marqués « pris » par la base
 * @property {(chemin: string) => Promise<Uint8Array>} telecharger lève `{ introuvable: true }`, `{ tropLourd: true }` ou une erreur ordinaire (panne)
 * @property {(octets: Uint8Array) => Promise<string[]>} lireTexte texte brut par page ; lève si le PDF ne se lit pas
 * @property {(pages: string[]) => { pages: string[], pagesALire: number[] }} choisir texte retenu par page et pages à lire par l'image
 * @property {(extrait: string) => Promise<ResultatAppel>} appeler appel au modèle (outil forcé)
 * @property {(id: string, type: string, classement: Record<string, unknown>) => Promise<boolean>} classer vrai = écrit
 * @property {(id: string, code: string) => Promise<unknown>} rater compte un essai raté
 * @property {(orgId: string, resultat: ResultatAppel) => Promise<void>} journaliser journal de l'appel (0 crédit)
 * @property {() => number} tempsRestant millisecondes encore disponibles pour l'étape
 */

/**
 * Classe les documents à classer, un par un, dix au plus par passage, tant qu'il reste du temps. Rien n'est commencé
 * (ni même pris : la prise est comptée par la base) quand le temps est épuisé. Une erreur sur un document ne bloque
 * pas le suivant.
 * @param {Dependances} deps
 * @returns {Promise<{ vus: number, classes: number, echecs: number }>} `vus` = documents commencés ; `classes` = types
 *   écrits ; `echecs` = essais ratés
 */
export async function classerDocuments(deps) {
  const bilan = { vus: 0, classes: 0, echecs: 0 };

  while (bilan.vus < CLASSEMENT.par_passage && deps.tempsRestant() > 0) {
    const pris = await deps.lister(1);
    const doc = Array.isArray(pris) ? pris[0] : null;
    if (!doc) break;
    bilan.vus += 1;
    const definitif = async (code) => {
      const d = classementSansAppel(code);
      if (await deps.classer(doc.id, d.type, d.classement)) bilan.classes += 1;
    };
    let essaiCompte = false;
    const rate = async (code) => {
      essaiCompte = true;
      bilan.echecs += 1;
      await deps.rater(doc.id, code);
    };
    try {
      let octets;
      try {
        octets = await deps.telecharger(doc.storage_path);
      } catch (e) {
        if (e?.introuvable === true) { await definitif("fichier_introuvable"); continue; }
        if (e?.tropLourd === true) { await definitif("trop_lourd"); continue; }
        await rate("stockage_indisponible");
        continue;
      }

      let brutes;
      try {
        brutes = await deps.lireTexte(octets);
      } catch {
        await definitif("illisible");
        continue;
      }
      const choix = deps.choisir(brutes);
      const extrait = extraitPourClassement(choix?.pages, choix?.pagesALire);
      if (!extrait) { await definitif("illisible"); continue; }

      const reponse = await deps.appeler(extrait);
      try { await deps.journaliser(doc.org_id, reponse); } catch { /* le journal n'échoue jamais le classement */ }
      if (reponse?.ok !== true) { await rate("ia_indisponible"); continue; }
      const lu = lireClassement(reponse.entree);
      if (!lu) { await rate("reponse_invalide"); continue; }

      const decision = decisionClassement(lu, CLASSEMENT.modele);
      // faux = le type a été corrigé à la main pendant l'appel : la base n'a rien écrasé, rien à compter
      if (await deps.classer(doc.id, decision.type, decision.classement)) bilan.classes += 1;
    } catch {
      // Erreur inattendue (base, plus souvent) : essai raté si la base répond encore, puis document suivant.
      // (déjà compté quand c'est le compte de l'essai lui-même qui a échoué)
      if (!essaiCompte) {
        try { await rate("erreur"); } catch { /* la base ne répond pas : le document sera repris dans trois minutes */ }
      }
    }
  }
  return bilan;
}

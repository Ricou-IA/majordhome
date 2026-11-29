// src/lib/ia/consommation.js — lecture du journal des usages IA pour l'écran « Utilisation de l'IA » (module PUR).
// REGROUPEMENT seulement : seules les lignes `reglee` comptent (crédits réels) ; `annulee` est comptée à part ;
// `reservee` n'est pas comptée ici. Le solde n'est jamais calculé ici : il n'a qu'une définition, `public.ia_solde`,
// lue par l'action `solde` de l'edge ia-notice (useSoldeIa).
import { USAGES } from './credits.js';

export const NOM_ANCIEN_MEMBRE = 'Ancien membre';

const credits = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/**
 * @param {Array<object>} lignes lignes de `majordhome_ia_usages`
 * @returns {{ parUsage: Array<{ usage: string, libelle: string, credits: number, appels: number }>,
 *   parPersonne: Array<{ userId: string|null, nom: string, credits: number, appels: number }>,
 *   total: number, appels: number, annulees: number }}
 */
export function regrouper(lignes) {
  const usages = new Map();
  const personnes = new Map();
  let total = 0;
  let appels = 0;
  let annulees = 0;
  for (const ligne of Array.isArray(lignes) ? lignes : []) {
    if (ligne?.statut === 'annulee') { annulees += 1; continue; }
    if (ligne?.statut !== 'reglee') continue;
    const c = credits(ligne.credits_reels);
    total += c;
    appels += 1;
    const cle = ligne.usage;
    const u = usages.get(cle) || {
      usage: cle,
      libelle: Object.hasOwn(USAGES, cle) ? USAGES[cle].libelle : cle,
      credits: 0,
      appels: 0,
    };
    u.credits += c; u.appels += 1;
    usages.set(cle, u);
    const idP = ligne.user_id ?? null;
    const p = personnes.get(idP) || { userId: idP, nom: ligne.user_name || NOM_ANCIEN_MEMBRE, credits: 0, appels: 0 };
    if (p.nom === NOM_ANCIEN_MEMBRE && ligne.user_name) p.nom = ligne.user_name;
    p.credits += c; p.appels += 1;
    personnes.set(idP, p);
  }
  const parCredits = (a, b) => b.credits - a.credits;
  return { parUsage: [...usages.values()].sort(parCredits), parPersonne: [...personnes.values()].sort(parCredits), total, appels, annulees };
}

/** Les `n` dernières lignes du journal (déjà triées de la plus récente à la plus ancienne), tous statuts. */
export function derniersAppels(lignes, n = 50) {
  return (Array.isArray(lignes) ? lignes : []).slice(0, n);
}

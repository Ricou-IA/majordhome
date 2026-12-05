// supabase/functions/_shared/documents/vecteurs.ts — calcul des vecteurs d'un lot de textes par un fournisseur.
// Un adaptateur par fournisseur derrière la même signature : changer de modèle = changer MODELE_VECTEURS_ACTIF
// (reglages.js) et, pour un nouveau fournisseur, ajouter son adaptateur ici. Les lots, la lecture de la réponse et le
// coût sont dans vecteursLots.js (pur, testé).
import { coutVecteursUsd, lireUsage, lireVecteurs, lotsDeTextes } from "./vecteursLots.js";

export type ModeleVecteurs = { cle: string; fournisseur: string; nom: string; dimension: number };

/** Erreur d'un appel de vecteurs : `passagere` = réessayer plus tard (429, 5xx, réseau, délai) ; sinon configuration ou contenu. */
export class ErreurVecteurs extends Error {
  passagere: boolean;
  statut: number | null;
  constructor(message: string, passagere: boolean, statut: number | null = null) {
    super(message);
    this.passagere = passagere;
    this.statut = statut;
  }
}

const DELAI_MS = 60_000;

async function appelOpenAI(textes: string[], modele: ModeleVecteurs, delaiMs: number): Promise<unknown> {
  const cle = Deno.env.get("OPENAI_API_KEY") || "";
  if (!cle) throw new ErreurVecteurs("OPENAI_API_KEY absente", false);
  const ctrl = new AbortController();
  const minuterie = setTimeout(() => ctrl.abort(), delaiMs);
  let r: Response;
  try {
    r = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: { authorization: `Bearer ${cle}`, "content-type": "application/json" },
      body: JSON.stringify({ model: modele.nom, input: textes, encoding_format: "float" }),
      signal: ctrl.signal,
    });
  } catch {
    throw new ErreurVecteurs("service de vecteurs injoignable", true);
  } finally {
    clearTimeout(minuterie);
  }
  if (!r.ok) {
    // Le corps de l'erreur n'est pas journalisé (il peut reprendre un morceau du texte envoyé) : le statut suffit.
    await r.body?.cancel();
    throw new ErreurVecteurs(`service de vecteurs : HTTP ${r.status}`, r.status === 429 || r.status >= 500, r.status);
  }
  try { return await r.json(); } catch { throw new ErreurVecteurs("réponse de vecteurs illisible", true, r.status); }
}

const ADAPTATEURS: Record<string, (textes: string[], modele: ModeleVecteurs, delaiMs: number) => Promise<unknown>> = {
  openai: appelOpenAI,
};

/**
 * Vecteurs de `textes`, dans l'ordre, avec les jetons facturés et le coût (null si le modèle n'a pas de tarif connu).
 * Lève ErreurVecteurs ; un vecteur de mauvaise dimension est une erreur définitive (jamais enregistré).
 * `options.delaiMs` : délai de CHAQUE appel au fournisseur (60 s par défaut, borné à 60 s) ; les appels existants sont inchangés.
 */
export async function vectoriser(
  textes: string[], modele: ModeleVecteurs, options: { delaiMs?: number } = {},
): Promise<{ vecteurs: number[][]; jetons: number; coutUsd: number | null }> {
  const appel = ADAPTATEURS[modele.fournisseur];
  const delaiMs = typeof options.delaiMs === "number" && options.delaiMs > 0 ? Math.min(options.delaiMs, DELAI_MS) : DELAI_MS;
  if (!appel) throw new ErreurVecteurs(`fournisseur de vecteurs inconnu : ${modele.fournisseur}`, false);
  const vecteurs: number[][] = [];
  let jetons = 0;
  for (const lot of lotsDeTextes(textes)) {
    const reponse = await appel(lot, modele, delaiMs);
    const lus = lireVecteurs(reponse, lot.length, modele.dimension);
    if (!lus) throw new ErreurVecteurs("vecteurs inattendus (nombre ou dimension)", false);
    vecteurs.push(...lus);
    jetons += lireUsage(reponse);
  }
  return { vecteurs, jetons, coutUsd: coutVecteursUsd(modele.cle, jetons) };
}

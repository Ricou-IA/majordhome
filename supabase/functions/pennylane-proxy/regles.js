// supabase/functions/pennylane-proxy/regles.js
// Qui peut demander quoi à Pennylane par le relais (droits, lot 4). Module pur, testé par
// scripts/pennylane-proxy-edge.test.mjs. Les portées viennent de la base (RPC `user_portees`), au jeton de la personne.
//
// Le relais porte la clé de l'entreprise : sans ce tri, il rendait tous les devis à tout membre, par-dessus la grille.

/** Un de ces droits suffit. Route absente : aucune donnée de client (plan comptable). */
const DROITS = {
  '/customers': {
    GET: ['clients.view', 'pipeline.view', 'devis.view', 'facturation.emettre'],
    POST: ['clients.create', 'clients.edit', 'devis.create', 'devis.edit', 'facturation.emettre'],
  },
  '/customer_invoices': { GET: ['clients.view', 'facturation.emettre'], POST: ['facturation.emettre'] },
  '/quotes': { POST: ['devis.create', 'devis.edit'], PUT: ['devis.create', 'devis.edit'] },
};

/**
 * L'adresse est-elle écrite sans détour ? `fetch` résout `..`, `%2e%2e` et `\\` : `/customers/../quotes` serait jugée
 * comme des clients et lirait des devis.
 */
export function adresseDirecte(path) {
  try {
    return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//')
      && new URL(`https://pennylane.invalid${path}`).pathname === path.split('?')[0];
  } catch {
    return false;
  }
}

const chemin = (path) => String(path).split('?')[0].replace(/\/+$/, '');
const racine = (path) => `/${chemin(path).split('/')[1] || ''}`;

/** Lecture de devis : jugée devis par devis, pas par un droit d'ensemble. */
export const lectureDeDevis = (method, path) => method === 'GET' && racine(path) === '/quotes';

/** Droits à lire pour cette demande, sous la forme « ressource.action ». */
export function droitsUtiles(method, path) {
  return lectureDeDevis(method, path) ? ['devis.view'] : DROITS[racine(path)]?.[method] ?? [];
}

/** La demande passe-t-elle ? `portees` = { 'ressource.action': 'aucun' | 'siens' | 'tous' }. */
export function demandePermise(method, path, portees) {
  const utiles = droitsUtiles(method, path);
  return utiles.length === 0 || utiles.some((d) => portees?.[d] === 'tous' || portees?.[d] === 'siens');
}

/**
 * Devis visé par une lecture (`/quotes/123`, `/quotes/123/invoice_lines`), null pour une liste.
 * `undefined` = autre adresse sous /quotes : à refuser à qui ne voit pas tous les devis.
 */
export function devisVise(path) {
  const [, , id] = chemin(path).split('/');
  if (id === undefined) return null;
  return /^\d{1,18}$/.test(id) ? id : undefined;
}

/** Liste rendue par Pennylane (`{ items }`, `{ data }` ou tableau), et la même réduite aux devis visibles. */
export function devisDeLaListe(reponse) {
  const liste = Array.isArray(reponse) ? reponse : reponse?.items ?? reponse?.data;
  return Array.isArray(liste) ? liste : [];
}
export function listeReduite(reponse, visibles) {
  const garde = devisDeLaListe(reponse).filter((q) => visibles.has(String(q?.id)));
  if (Array.isArray(reponse)) return garde;
  // Seule la pagination est recopiée : rien d'une réponse de forme inconnue ne passe.
  return { items: garde, has_more: reponse?.has_more ?? false, next_cursor: reponse?.next_cursor ?? null };
}

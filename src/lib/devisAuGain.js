// src/lib/devisAuGain.js
// ============================================================================
// Devis fait dans Arpet et accepté par le client (Eric 2026-12-24). Sans Pennylane, le
// passage du lead en « Gagné » demande quel devis est accepté : c'est lui que le chantier
// montre et dont il prend le montant. Avec Pennylane, le devis accepté vient de Pennylane,
// rien ici ne s'applique.
// Un devis fléché sur un SAV (`intervention_id`) suit son propre accord : jamais proposé.
// Module PUR — testé par `node --test scripts/devis-au-gain.test.mjs`.
// ============================================================================

// Refusé et expiré ne se proposent pas ; un brouillon oui (on oublie souvent de le marquer envoyé).
const RANG = { accepte: 0, envoye: 1, brouillon: 2 };

/** Devis du lead que le client a pu accepter : accepté, envoyé, brouillon, puis le plus récent d'abord. */
export function devisAcceptables(quotes) {
  return (quotes || [])
    .filter((q) => !q.intervention_id && q.status in RANG)
    .sort((a, b) => RANG[a.status] - RANG[b.status] || String(b.created_at || '').localeCompare(String(a.created_at || '')));
}

/** Devis déjà acceptés du lead. */
export function devisAcceptes(quotes) {
  return devisAcceptables(quotes).filter((q) => q.status === 'accepte');
}

/**
 * Ce que le passage en « Gagné » fait des devis du lead.
 * - `aucun` : pas de devis, le lead passe comme avant ;
 * - `direct` : devis déjà accepté, ou un seul devis possible, il n'y a rien à demander ;
 * - `demander` : plusieurs devis possibles, l'utilisateur choisit.
 * @returns {{ geste: 'aucun'|'direct'|'demander', devis: object[] }}
 */
export function gesteAuGain(quotes) {
  const acceptes = devisAcceptes(quotes);
  if (acceptes.length) return { geste: 'direct', devis: acceptes };
  const devis = devisAcceptables(quotes);
  if (!devis.length) return { geste: 'aucun', devis };
  return { geste: devis.length === 1 ? 'direct' : 'demander', devis };
}

/**
 * Écritures à faire pour que les devis acceptés du lead soient exactement ceux choisis.
 * Un devis retiré reprend son statut d'avant : envoyé s'il l'a été, sinon brouillon.
 * @param {object[]} quotes  devis du lead
 * @param {string[]} ids     devis acceptés par le client
 * @returns {{ accepter: string[], retirer: Array<{ id: string, status: string }>, montantHt: number, numeros: string[] }}
 */
export function changementsAcceptation(quotes, ids) {
  const choisis = devisAcceptables(quotes).filter((q) => ids.includes(q.id));
  return {
    accepter: choisis.filter((q) => q.status !== 'accepte').map((q) => q.id),
    retirer: devisAcceptes(quotes)
      .filter((q) => !ids.includes(q.id))
      .map((q) => ({ id: q.id, status: q.sent_at ? 'envoye' : 'brouillon' })),
    // en centimes : 0,1 + 0,2 ne doit pas donner 0,30000000000000004
    montantHt: choisis.reduce((s, q) => s + Math.round((Number(q.total_ht) || 0) * 100), 0) / 100,
    numeros: choisis.map((q) => q.quote_number),
  };
}

/** « devis DEV-1 accepté », « devis DEV-1 et DEV-2 acceptés », vide sans devis. */
export function phraseDevisAcceptes(numeros) {
  if (!numeros?.length) return '';
  if (numeros.length === 1) return `devis ${numeros[0]} accepté`;
  return `devis ${numeros.slice(0, -1).join(', ')} et ${numeros[numeros.length - 1]} acceptés`;
}

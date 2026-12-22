// src/lib/documents/sansModuleIa.js — documents d'appareil d'une entreprise sans le module IA (module PUR).
// Sans le module, personne ne lit le PDF déposé : la base le range « Autre » et le marque (`classement.raison_code` =
// 'module_ferme', migration 20270102_1). Jamais contrôlé, il reste à l'entreprise, même corrigé en « Notice » et même
// si le module s'ouvre ensuite. L'écran ne doit donc annoncer aucun partage.
// Testé : node --test scripts/documents/sans-module-ia.test.mjs
import { mentionPartage, mentionPartageAuDepot } from './reglages.js';

/**
 * @param {{ classement?: Record<string, unknown>|null }|null|undefined} doc
 * @returns {boolean} document déposé pendant que le module était fermé
 */
export function deposeSansModule(doc) {
  return doc?.classement?.raison_code === 'module_ferme';
}

/**
 * Mention de partage de la fenêtre de dépôt : aucune quand le module est fermé.
 * @param {string|null|undefined} scope
 * @param {boolean} moduleIa
 * @returns {string|null}
 */
export function mentionDepot(scope, moduleIa) {
  return moduleIa === true ? mentionPartageAuDepot(scope) : null;
}

/**
 * Mention de partage de la fenêtre « Changer le type ».
 * @param {string|null|undefined} type nouveau type
 * @param {{ scope?: string, classement?: Record<string, unknown>|null }|null|undefined} doc
 * @param {boolean} moduleIa
 * @returns {string|null}
 */
export function mentionChangementType(type, doc, moduleIa) {
  if (moduleIa !== true || !type || deposeSansModule(doc)) return null;
  return mentionPartage(type, doc?.scope);
}

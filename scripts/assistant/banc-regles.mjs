// scripts/assistant/banc-regles.mjs — règles du banc de l'assistant (bêta « explorer la base »). Module PUR.
// Une réponse est jugée sur ce qu'un humain vérifierait : le nombre de lignes (à une tolérance près, la base bouge
// entre le relevé de l'attendu et le banc) et la présence de lignes TÉMOINS choisies à la main. Jamais sur le texte
// de la requête : deux requêtes différentes peuvent être justes.

/**
 * @typedef {{ impossible?: boolean, nombre?: number|null, valeur?: number|null, tolerance?: number, temoins?: string[],
 *   colonne_temoin?: string }} Attendu
 * @typedef {{ impossible: boolean, erreur: string|null, nombre: number, lignes: Array<Record<string, unknown>> }} Obtenu
 */

const estNombre = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * @param {Attendu|null|undefined} attendu
 * @param {Obtenu} obtenu
 * @returns {{ juste: boolean, raison: string }}
 */
export function jugerReponse(attendu, obtenu) {
  if (obtenu?.erreur) return { juste: false, raison: 'la requête a échoué' };
  const impossibleAttendu = attendu?.impossible === true;
  if (impossibleAttendu || obtenu?.impossible === true) {
    if (impossibleAttendu && obtenu?.impossible === true) return { juste: true, raison: 'impossible, comme attendu' };
    return impossibleAttendu
      ? { juste: false, raison: 'une réponse a été donnée alors que la base ne permet pas de répondre' }
      : { juste: false, raison: 'déclarée impossible alors que la base permet de répondre' };
  }
  const tolerance = estNombre(attendu?.tolerance) ? attendu.tolerance : 0;
  const lignes = Array.isArray(obtenu?.lignes) ? obtenu.lignes : [];

  // Question « combien » : la réponse tient en une valeur, lue dans la première ligne.
  if (estNombre(attendu?.valeur)) {
    const valeurs = Object.values(lignes[0] ?? {}).map((v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v)).filter(estNombre);
    const trouvee = valeurs.some((v) => Math.abs(v - attendu.valeur) <= tolerance);
    return trouvee
      ? { juste: true, raison: 'valeur concordante' }
      : { juste: false, raison: `valeur attendue ${attendu.valeur} (± ${tolerance}), obtenu ${valeurs.join(', ') || 'rien'}` };
  }

  const temoins = Array.isArray(attendu?.temoins) ? attendu.temoins : [];
  const aNombre = estNombre(attendu?.nombre);
  if (!aNombre && temoins.length === 0) return { juste: false, raison: 'attendu non établi' };
  if (aNombre && Math.abs(obtenu.nombre - attendu.nombre) > tolerance) {
    return { juste: false, raison: `${obtenu.nombre} lignes, attendu ${attendu.nombre} (± ${tolerance})` };
  }
  if (temoins.length > 0) {
    const vus = new Set(lignes.map((l) => String(l?.[attendu.colonne_temoin] ?? '').toLowerCase()));
    const absents = temoins.filter((t) => !vus.has(String(t).toLowerCase()));
    if (absents.length > 0) return { juste: false, raison: `témoin absent (${absents.length} sur ${temoins.length})` };
  }
  return { juste: true, raison: aNombre && temoins.length > 0 ? 'nombre et témoins concordent' : aNombre ? 'nombre concordant' : 'témoins présents' };
}

/** Centile par le rang le plus proche ; null pour une liste vide. */
function centile(valeurs, p) {
  const tri = valeurs.filter(estNombre).sort((a, b) => a - b);
  if (tri.length === 0) return null;
  return tri[Math.min(tri.length - 1, Math.max(0, Math.ceil(p * tri.length) - 1))];
}

/**
 * @param {Array<{ juste: boolean, attendu_impossible: boolean, obtenu: { impossible: boolean, erreur: string|null },
 *   duree_ms: number|null, cout_usd: number|null }>} resultats
 * @returns {{ questions: number, justes: number, executables: number, impossibles_justes: number,
 *   duree_p50: number|null, duree_p95: number|null, cout_moyen_usd: number|null }}
 */
export function resumer(resultats) {
  const liste = Array.isArray(resultats) ? resultats : [];
  const couts = liste.map((r) => r.cout_usd).filter(estNombre);
  const durees = liste.map((r) => r.duree_ms);
  return {
    questions: liste.length,
    justes: liste.filter((r) => r.juste === true).length,
    // requêtes écrites ET exécutées sans erreur
    executables: liste.filter((r) => r.obtenu && !r.obtenu.impossible && !r.obtenu.erreur).length,
    impossibles_justes: liste.filter((r) => r.attendu_impossible === true && r.juste === true).length,
    duree_p50: centile(durees, 0.5),
    duree_p95: centile(durees, 0.95),
    cout_moyen_usd: couts.length > 0 ? Math.round((couts.reduce((a, b) => a + b, 0) / couts.length) * 10000) / 10000 : null,
  };
}

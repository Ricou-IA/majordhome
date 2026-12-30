// src/lib/permissionsRegistry.js
// ============================================================================
// Registre de permissions — SOURCE UNIQUE des défauts app-level.
// Consommé par : le front (can() après merge, Phase 3) ET le seed DB
// app_role_permissions (Phase 1) + le test de cohérence (Phase plus tard).
// Fichier PUR (aucun import) pour être importable par node et par Vite.
// org_admin n'apparaît jamais ici : il est bypass total partout.
// Ordre des tuples de défaut : [team_leader, commercial, technicien].
//
// PORTÉE (refonte 2026-12-30, spec 2026-12-30-refonte-droits-design.md) : un droit vaut
// 'aucun', 'siens' ou 'tous'. Une action `portees: true` accepte les trois (l'objet a un
// propriétaire, cf. src/lib/perimetre.js) ; toute autre ne connaît que 'aucun' (non) et 'tous' (oui).
// `verrou: true` = administrateur seul, jamais réglable (cadenas dans l'écran, refus en base).
// Même calcul en base : majordhome.portee / role_can (migration 20270108_1).
// Toute action listée ici a un lecteur à l'écran (scripts/audit-droits.mjs l'exige).
// ============================================================================

/** Les trois portées, de la plus étroite à la plus large. */
export const PORTEES = ['aucun', 'siens', 'tous'];

/** 1 / true = 'tous' (ou « oui »), 0 / false = 'aucun' (ou « non »), 'siens' = tel quel. */
const enPortee = (v) => (v === 'siens' ? 'siens' : v ? 'tous' : 'aucun');
const d = ([tl, co, te]) => ({ team_leader: enPortee(tl), commercial: enPortee(co), technicien: enPortee(te) });

// scope d'une table : 'org' (org_id direct) | 'project' (via core.projects)
// | 'client' (via clients) | 'parent:<table>' (hérite) | 'reference' (lecture ouverte)
export const REGISTRY = {
  dashboard: { label: 'Dashboard', tables: {}, actions: {
    view: { sql: 'SELECT', default: d([1, 1, 1]) },
  } },
  clients: { label: 'Clients', tables: {
    clients: 'org', client_activities: 'org', equipments: 'project',
    contracts: 'org', contract_equipments: 'parent:contracts', contract_pricing_items: 'parent:contracts',
    equipment_documents: 'org', // documents du modèle d'appareil (20261028_5) : dépôt = edit, retrait = delete
  }, actions: {
    view:   { sql: 'SELECT', default: d([1, 1, 1]) },
    create: { sql: 'INSERT', default: d([1, 1, 0]) },
    edit:   { sql: 'UPDATE', default: d([1, 1, 1]) },
    delete: { sql: 'DELETE', default: d([0, 0, 0]), verrou: true },
  } },
  pipeline: { label: 'Leads', tables: {
    leads: 'org', lead_activities: 'org', lead_interactions: 'org',
  }, actions: {
    // Un commercial voit et modifie ses leads ; « Tous » se règle par entreprise (Cimaj).
    view:   { sql: 'SELECT', default: d([1, 'siens', 0]), portees: true },
    create: { sql: 'INSERT', default: d([1, 1, 0]) },
    edit:   { sql: 'UPDATE', default: d([1, 'siens', 0]), portees: true },
    // Suppression DÉFINITIVE (lead_hard_delete). Retirer un lead en le requalifiant relève de `edit`.
    delete: { sql: 'DELETE', default: d([0, 0, 0]), verrou: true },
    assign: { sql: null,     default: d([1, 0, 0]) },
  } },
  chantiers: { label: 'Chantiers', tables: { chantier_line_receptions: 'org' }, actions: {
    // Technicien : tous les chantiers, mais seulement aux étapes Planifié et Réceptionné (perimetre.js).
    view: { sql: 'SELECT', default: d([1, 'siens', 1]), portees: true },
    edit: { sql: 'UPDATE', default: d([1, 'siens', 0]), portees: true },
    // Planifié → Réceptionné, et le PV : le geste du terrain, sans le droit de modifier le chantier.
    receptionner: { sql: null, default: d([1, 'siens', 1]), portees: true },
  } },
  planning: { label: 'Planning', tables: {
    appointments: 'org', appointment_technicians: 'parent:appointments',
  }, actions: {
    view:   { sql: 'SELECT', default: d([1, 1, 1]) },
    create: { sql: 'INSERT', default: d([1, 1, 0]) },
  } },
  entretiens: { label: 'Entretiens', tables: {
    interventions: 'project', maintenance_visits: 'org', certificats: 'org',
  }, actions: {
    view:   { sql: 'SELECT', default: d([1, 'siens', 1]), portees: true },
    create: { sql: 'INSERT', default: d([1, 1, 1]) },
    edit:   { sql: 'UPDATE', default: d([1, 0, 1]) },
  } },
  sav: { label: 'SAV', tables: {}, actions: {
    view:   { sql: 'SELECT', default: d([1, 'siens', 1]), portees: true },
    create: { sql: 'INSERT', default: d([1, 0, 0]) },
    edit:   { sql: 'UPDATE', default: d([1, 0, 0]) },
    // Le geste du technicien sur une demande en attente : « Intervention faite » (savCloture.js).
    cloturer: { sql: null, default: d([1, 0, 1]) },
  } },
  devis: { label: 'Devis', tables: {
    quotes: 'org', quote_lines: 'parent:quotes', quote_templates: 'org',
  }, actions: {
    view:   { sql: 'SELECT', default: d([1, 1, 0]) },
    create: { sql: 'INSERT', default: d([1, 1, 0]) },
    edit:   { sql: 'UPDATE', default: d([1, 1, 0]) },
    delete: { sql: 'DELETE', default: d([0, 0, 0]) }, // personne d'office, réglable par entreprise (Eric 2026-12-30)
    // Interrupteur « Afficher les marges » de l'éditeur (prix d'achat, marge). Garde d'ÉCRAN : le devis se fait
    // souvent devant le client. Eric 2026-11-26 : un responsable doit pouvoir les voir (Philippe Mazel), réglable par rôle.
    marges: { sql: null, default: d([1, 0, 0]) },
  } },
  // Articles = base du devis (majordhome.catalog_items). Pas de `delete` : un article se
  // désactive ou se fusionne, il ne se supprime pas. Édition au niveau team_leader (Eric 2026-10-26).
  // Pas de `view` : tout devis lit le catalogue, rien ne lisait cette case (retirée le 2026-12-30).
  articles: { label: 'Catalogue', tables: { catalog_items: 'org' }, actions: {
    create: { sql: 'INSERT', default: d([1, 0, 0]) },
    edit:   { sql: 'UPDATE', default: d([1, 0, 0]) },
  } },
  // Documents d'appareil. `equipment_documents` reste gouvernée par `clients` (déposer pour UN appareil, retirer) ;
  // ce droit ne tient que la portée large (modèle, marque : le document sert tout le parc, et peut être partagé).
  // `view` = la page Bibliothèque.
  documents: { label: "Documents d'appareil", tables: {}, actions: {
    view:          { sql: null, default: d([1, 1, 1]) },
    deposer_large: { sql: null, default: d([1, 0, 0]) },
  } },
  territoire: { label: 'Territoire', tables: {}, actions: {
    view: { sql: 'SELECT', default: d([1, 1, 1]) },
  } },
  meta_ads: { label: 'Meta Ads', tables: { meta_ads_daily_stats: 'org' }, actions: {
    view: { sql: 'SELECT', default: d([0, 0, 0]) },
  } },
  voice_recorder: { label: 'Compte-rendu vocal (PWA)', tables: { voice_memos: 'org' }, actions: {
    use: { sql: null, default: d([1, 0, 0]) },
  } },
  // Outils d'aide à la vente (RouteGuard `resource=pv_calculator` / `thermal_study`).
  // Jusqu'au 2026-09-30 ils n'existaient qu'en surcharges posées à la main chez Mayer et
  // Cimaj : une org sans ces lignes ne voyait ni Solaire ni Thermique pour ses non-admins,
  // sans aucune erreur. Défauts = ces lignes (responsable et commercial oui, technicien non).
  // Écritures DB : RLS owner-or-admin des tables pv_simulations / thermal_studies — rien à gouverner ici.
  pv_calculator: { label: 'Calculateur solaire', tables: {}, actions: {
    view: { sql: null, default: d([1, 1, 0]) },
  } },
  thermal_study: { label: 'Étude thermique', tables: {}, actions: {
    view: { sql: null, default: d([1, 1, 0]) },
  } },
  // Assistant pièces (module `assistant`, opt-in) : recherche web d'une pièce depuis la fiche
  // d'un appareil. Aucune table gouvernée ; ouvert à tous les rôles par défaut.
  assistant_pieces: { label: 'Recherche de pièces et pannes', tables: {}, actions: {
    use: { sql: null, default: d([1, 1, 1]) },
  } },
  // Module Maintenance (opt-in) : suivi/historique ouverts à tous (le compte borne est un
  // simple membre) ; unités & tâches réservées à l'org_admin (bypass). Écritures DB : RLS
  // org_admin + RPC signées (migration 20260925_1) — `tables` vide, rien à gouverner ici.
  maintenance: { label: 'Maintenance', tables: {}, actions: {
    view: { sql: null, default: d([1, 1, 1]) },
    edit: { sql: null, default: d([0, 0, 0]) },
  } },
  // `settings.view` ouvre aujourd'hui les Campagnes et la Visibilité locale ; chaque module aura sa
  // ligne au lot 3 de la refonte. Les réglages eux-mêmes restent à l'administrateur.
  settings: { label: 'Paramètres', tables: {}, actions: {
    view: { sql: null, default: d([0, 0, 0]) },
  } },
  // cedants / prospection_commerciale : pas de ligne => administrateur seul (lot 3 de la refonte).
};

export const EDITABLE_ROLES = ['team_leader', 'commercial', 'technicien'];

/** L'action telle que le registre la décrit, ou null. */
export function actionDuRegistre(resource, action) {
  return REGISTRY[resource]?.actions?.[action] || null;
}

/**
 * Valeur d'une surcharge telle qu'elle arrive : ligne de base ({ allowed, portee }), portée déjà
 * calculée ('siens'), ou booléen. Rend toujours une portée.
 */
export function lirePortee(valeur) {
  if (valeur && typeof valeur === 'object') return valeur.allowed === true ? enPortee(valeur.portee === 'siens' ? 'siens' : true) : 'aucun';
  if (PORTEES.includes(valeur)) return valeur;
  return enPortee(valeur === true);
}

/** Portée par défaut d'un rôle standard. Droit inconnu ⇒ 'aucun' ; org_admin ⇒ 'tous'. */
export function porteeParDefaut(role, resource, action) {
  if (role === 'org_admin') return 'tous';
  return actionDuRegistre(resource, action)?.default[role] || 'aucun';
}

/**
 * Résolution canonique — même chaîne que majordhome.portee (20270108_1) :
 *   administrateur → verrou → surcharge du profil maison (orgRoleCode) → surcharge du modèle (role)
 *   → défaut du modèle → 'aucun'.
 * `role` est TOUJOURS le rôle standard (modèle) ; `orgRoleCode` = code du profil maison
 * actif du membre, ou null/'' s'il n'en porte pas.
 * @param {Object|null} orgOverrideMap map "role:resource:action" -> portée ou booléen (null = aucune surcharge)
 * @param {string} role 'org_admin' | 'team_leader' | 'commercial' | 'technicien'
 * @param {string} resource
 * @param {string} action
 * @param {string|null} [orgRoleCode]
 * @returns {'aucun'|'siens'|'tous'}
 */
export function resoudrePortee(orgOverrideMap, role, resource, action, orgRoleCode = null) {
  if (role === 'org_admin') return 'tous';
  const def = actionDuRegistre(resource, action);
  if (def?.verrou) return 'aucun';
  // Une portée « les siens » n'a de sens que là où l'objet a un propriétaire.
  const lire = (cle) => {
    const p = lirePortee(orgOverrideMap[cle]);
    return p === 'siens' && !def?.portees ? 'tous' : p;
  };
  const has = (cle) => !!orgOverrideMap && Object.prototype.hasOwnProperty.call(orgOverrideMap, cle);
  if (orgRoleCode && has(`${orgRoleCode}:${resource}:${action}`)) return lire(`${orgRoleCode}:${resource}:${action}`);
  if (has(`${role}:${resource}:${action}`)) return lire(`${role}:${resource}:${action}`);
  return porteeParDefaut(role, resource, action);
}

/**
 * Oui ou non à partir d'une portée — même règle que majordhome.role_can :
 * `view` est vrai dès qu'on voit quelque chose (menu, page) ; toute autre action seulement si elle
 * vaut pour TOUS les objets. Pour un objet précis, passer par `peutSur` (perimetre.js).
 */
export function autorise(portee, action) {
  return action === 'view' ? portee !== 'aucun' : portee === 'tous';
}

/** Défaut app-level pour (role, resource, action), en oui / non. org_admin = toujours true. */
export function appDefault(role, resource, action) {
  return autorise(porteeParDefaut(role, resource, action), action);
}

/** Résolution en oui / non (cf. `autorise`). */
export function resolvePermission(orgOverrideMap, role, resource, action, orgRoleCode = null) {
  return autorise(resoudrePortee(orgOverrideMap, role, resource, action, orgRoleCode), action);
}

/** table DB -> { resource, scope } (première resource propriétaire). null si non gérée. */
export function tableScope(table) {
  for (const [resource, def] of Object.entries(REGISTRY)) {
    if (def.tables && Object.prototype.hasOwnProperty.call(def.tables, table)) {
      return { resource, scope: def.tables[table] };
    }
  }
  return null;
}

/** Itère les lignes de majordhome.app_role_permissions (défauts, portée, verrou) pour le seed DB. */
export function* iterAppDefaults() {
  for (const [resource, def] of Object.entries(REGISTRY)) {
    for (const [action, spec] of Object.entries(def.actions)) {
      for (const role of EDITABLE_ROLES) {
        const portee = spec.default[role];
        yield {
          role, resource, action,
          allowed: portee !== 'aucun',
          // null = droit sans portée : `allowed` dit tout.
          portee: spec.portees && portee !== 'aucun' ? portee : null,
          portees: spec.portees === true,
          verrou: spec.verrou === true,
        };
      }
    }
  }
}

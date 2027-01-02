// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/tournee/loaders.js — ne pas éditer.
// src/lib/tournee/loaders.js
// ============================================================================
// Chargement des données du moteur de tournées — version INJECTABLE.
// Le client supabase est passé en paramètre : le MÊME code charge les journées
// dans le navigateur (tournees.service.js::getJourneesHorizon) et dans l'edge
// slots-propose (copie supabase/functions/_shared/tournee/, synchronisée et
// testée). Aucun import d'alias Vite. Testé : node --test scripts/tournee/loaders.test.mjs
//
// ⚠️ ASYMÉTRIE D'ORG : `coreOrgId` (core.organizations) porte contracts /
// clients / pricing_equipment_types / equipment_categories / leads ; `mdhOrgId` (majordhome.organizations)
// porte team_members / appointments. L'appelant résout `mdhOrgId`
// (getMajordhomeOrgId côté app, vue majordhome_organizations côté edge).
// ============================================================================
import { dureeContrat, construireFallbacks } from './duree.js';
import { competencesVides, SKILL_ROLES } from './competences.js';
import { resoudreExtremites } from './extremites.js';

const hhmmEnMinutes = (s) => {
  const [h, m] = String(s || '08:00').split(':').map(Number);
  return h * 60 + (m || 0);
};

/**
 * @typedef {object} Journee
 * @property {string} date  YYYY-MM-DD
 * @property {string} technicienId
 * @property {string} technicienNom
 * @property {string|null} couleur
 * @property {{ debut: number, fin: number }} amplitude  minutes depuis minuit
 * @property {number} budgetMinutes  budget de LA journée (`budgetDuJour`) : celui du technicien, plafonné par l'amplitude du jour moins la pause
 * @property {Array<object>} rdvs  RDV du jour pour ce technicien (colonnes
 *   majordhome_appointments + `lat`/`lng` résolus client → lead → null).
 *   ⚠️ R1 (spec 2026-09-12 « bloc contrat ») : pour un Entretien rattaché à un
 *   contrat, `duration_minutes` est REMPLACÉ par le barème × gain multi-
 *   équipements — le bloc dessiné n'est qu'un dessin, le moteur voit le
 *   barème. La valeur en base reste lisible dans `duration_minutes_saisie`.
 * @property {number} chargeMinutes  somme des `duration_minutes` (barème pour les entretiens), TOUS les RDV
 * @property {boolean} estAmorcee  au moins un RDV de type 'maintenance' ce jour-là
 * @property {{ entretien: string[], pose: string[] }} competences  types cochés par rôle (majordhome_team_member_skills)
 * @property {object|null} depart  point de départ résolu (extremites.js) : exception du jour > réglage du technicien > siège
 * @property {object|null} retour  point de retour résolu, même priorité
 */

/**
 * Budget de travail d'UNE journée (temps d'homme, trajets compris, hors pause) :
 * le budget du technicien (`daily_work_minutes`), plafonné par ce que
 * l'amplitude du jour laisse réellement — sa durée moins la pause quand la
 * journée traverse la fenêtre de pause. Sans ce plafond, un vendredi 8 h – 16 h
 * (7 h utiles) gardait 8 h de budget : la journée n'était jamais « pleine » par
 * le budget alors que plus rien n'y rentrait, donc jamais figée (vécu le
 * 2026-09-30, vendredi 16/10). Amplitude illisible ⇒ budget du technicien.
 *
 * @param {number|null|undefined} dailyWorkMinutes  team_members.daily_work_minutes (défaut 480)
 * @param {{ debut: number, fin: number }|null|undefined} amplitude  minutes depuis minuit
 * @param {{ pause_minutes?: number, pause_fenetre?: [number, number] }|null} [reglages]
 * @returns {number}
 */
export function budgetDuJour(dailyWorkMinutes, amplitude, reglages = null) {
  const budget = dailyWorkMinutes || 480;
  const duree = (amplitude?.fin ?? NaN) - (amplitude?.debut ?? NaN);
  if (!(duree > 0)) return budget;
  const pauseMinutes = reglages?.pause_minutes ?? 0;
  const [pauseDebut, pauseFin] = reglages?.pause_fenetre ?? [12, 14];
  const pauseDue = pauseMinutes > 0 && amplitude.debut < pauseFin * 60 && amplitude.fin > pauseDebut * 60;
  return Math.min(budget, duree - (pauseDue ? pauseMinutes : 0));
}

/**
 * Journées de l'horizon par technicien inclus dans l'optimisation
 * (`include_in_routing = true`, actif). Charge et annote, ne filtre PAS
 * horizon/amorçage (à l'appelant : panneau de remplissage ou proposerPourContrat).
 *
 * @param {object} p
 * @param {object} p.client      client supabase-js
 * @param {string} p.coreOrgId   org CORE (clients/leads)
 * @param {string} p.mdhOrgId    org majordhome (team_members/appointments)
 * @param {number} [p.joursApres=45]
 * @param {Date} [p.maintenant=new Date()]
 * @param {object|null} [p.reglages]  construireReglages(settings) — gain multi-équipements (R1)
 * @param {{ lat: number, lng: number, label?: string }|null} [p.siege]  getOrgHeadquarters(settings) — départ / retour par défaut
 * @param {{ error: Function }} [p.logger=console]
 * @returns {Promise<{ data: Journee[], techniciens: Array<{ id, nom, competences: { entretien: string[], pose: string[] }, couleur }>, error: Error|null }>}
 */
export async function chargerJournees({
  client, coreOrgId, mdhOrgId, joursApres = 45, maintenant = new Date(), reglages = null, siege = null, logger: log = console,
}) {
  try {
  const orgId = mdhOrgId;
  const debut = new Date(maintenant);
  const fin = new Date(maintenant);
  fin.setDate(fin.getDate() + joursApres);
  const iso = (d) => d.toISOString().slice(0, 10);

  const [{ data: membres, error: mErr }, { data: rdvs, error: rErr }] = await Promise.all([
    // I5 (revue finale) — `is_active` manquait ici alors que getTeamMembers
    // (appointments.service.js) le filtre : sans lui, un technicien parti
    // continue de recevoir des propositions de tournée.
    client.from('majordhome_team_members')
      .select('id, display_name, calendar_color, default_availability, daily_work_minutes, include_in_routing, depart_point, retour_point')
      .eq('org_id', orgId).eq('role', 'technician').eq('include_in_routing', true).eq('is_active', true),
    client.from('majordhome_appointments')
      // ⚠️ `lead_id` est INDISPENSABLE ici : la résolution de coordonnées ci-dessous
      // en dépend (RDV rattaché à un lead, cf. bloc `leadIds`). Sans lui dans le
      // SELECT, `r.lead_id` vaut `undefined`, `leadIds` reste vide et TOUT le repli
      // lead est du code mort — silencieusement, puisque le repli suivant (siège)
      // fournit quand même une position plausible. Vécu : livré ainsi, jamais vu.
      .select('id, client_id, lead_id, intervention_id, scheduled_date, scheduled_start, scheduled_end, duration_minutes, appointment_type, status, subject, client_name, client_first_name, client_phone, address, city, postal_code, time_flex_minutes, hour_confirmed_at, announced_start, grand_secteur, created_at')
      .eq('org_id', orgId).gte('scheduled_date', iso(debut)).lte('scheduled_date', iso(fin))
      .not('status', 'in', '(cancelled,no_show)'),
  ]);
  if (mErr) return { data: [], techniciens: [], error: mErr };
  if (rErr) return { data: [], techniciens: [], error: rErr };

  // Deuxième vague — tout ce qui ne dépend que des techniciens et des RDV part EN
  // MÊME TEMPS : compétences, exceptions du jour, coordonnées (clients, leads),
  // barème des entretiens, liens technicien ↔ RDV. En cascade, l'horizon coûtait
  // neuf allers-retours avant l'état des journées (≈ 1,5 s à l'ouverture du
  // Planning, mesuré le 2026-11-15) ; il en reste quatre. Les erreurs sont lues
  // dans l'ordre d'avant : la première rencontrée est celle qui remonte.
  const membreIds = (membres || []).map((m) => m.id);
  const clientIds = [...new Set((rdvs || []).map((r) => r.client_id).filter(Boolean))];
  // Tous les RDV n'ont pas de client : une installation est rattachee a un
  // LEAD (10 RDV sur 30 jours en prod, dont l'installation HACK du 04/09).
  // On tente donc aussi le lead. Note : en pratique ces leads ne sont pas
  // encore geocodes, d'ou le troisieme niveau (siege) applique plus loin,
  // au moment ou le depot est connu.
  const leadIds = [...new Set((rdvs || [])
    .filter((r) => !r.client_id && r.lead_id).map((r) => r.lead_id))];
  const rdvIds = (rdvs || []).map((r) => r.id);
  const vide = { data: [], error: null };
  const [
    { data: skills, error: sErr },
    { data: exceptions, error: exErr },
    { data: clientsCoord, error: ccErr },
    { data: leadsCoord, error: lcErr },
    { data: baremes, error: bErr },
    { data: liens, error: liensErr },
  ] = await Promise.all([
    // Compétences cochées (type × rôle). Un membre sans ligne = rien coché =
    // jamais proposé : on ne devine pas, la grille Settings → Équipe fait foi.
    membreIds.length
      ? client.from('majordhome_team_member_skills')
          .select('team_member_id, equipment_type_id, role').in('team_member_id', membreIds)
      : vide,
    // Exceptions du jour (« Départ / Retour : Agence ») posées depuis la feuille de
    // route. Aucune ligne = la journée suit le réglage du technicien.
    membreIds.length
      ? client.from('majordhome_team_member_day_endpoints')
          .select('team_member_id, date, depart, retour')
          .eq('org_id', orgId).gte('date', iso(debut)).lte('date', iso(fin))
      : vide,
    // Amendement 1 — les RDV existants DOIVENT porter leurs coordonnées :
    // sans elles, `arretsExistants` (proposerPourJournee) est TOUJOURS vide
    // et les candidats sont classés par distance au DÉPÔT au lieu de
    // distance à la TOURNÉE — le défaut central que ce module corrige.
    clientIds.length
      ? client.from('majordhome_clients')
          .select('id, latitude, longitude').eq('org_id', coreOrgId).in('id', clientIds)
      : vide,
    leadIds.length
      ? client.from('majordhome_leads_rdv') // position seule : le moteur ne lit jamais l'affaire
          .select('id, latitude, longitude').eq('org_id', coreOrgId).in('id', leadIds)
      : vide,
    // R1 — le temps de travail d'un Entretien est celui du barème, pas du bloc.
    chargerDureesBareme({ client, coreOrgId, rdvs: rdvs || [], reglages }),
    rdvIds.length
      ? client.from('majordhome_appointment_technicians')
          .select('appointment_id, technician_id').in('appointment_id', rdvIds)
      : vide,
  ]);
  if (sErr) return { data: [], techniciens: [], error: sErr };
  if (exErr) return { data: [], techniciens: [], error: exErr };
  if (ccErr) return { data: [], techniciens: [], error: ccErr };
  if (lcErr) return { data: [], techniciens: [], error: lcErr };
  if (bErr) return { data: [], techniciens: [], error: bErr };
  if (liensErr) return { data: [], techniciens: [], error: liensErr };

  const competencesPar = new Map(membreIds.map((id) => [id, competencesVides()]));
  for (const s of skills || []) {
    if (!SKILL_ROLES.includes(s.role)) continue;
    competencesPar.get(s.team_member_id)?.[s.role].push(s.equipment_type_id);
  }
  const exceptionPar = new Map((exceptions || []).map((e) => [`${e.team_member_id}|${e.date}`, e]));
  const coordByClientId = new Map((clientsCoord || []).map((c) => [c.id, c]));
  const coordByLeadId = new Map((leadsCoord || []).map((l) => [l.id, l]));
  // Un RDV sans coordonnee (ni client ni lead geocode) garde lat/lng null ici :
  // le fallback siege est applique dans proposerPourJournee, seul endroit ou le
  // depot est connu. Il n'est JAMAIS ecarte pour autant (il bloque son creneau).
  // Ancien commentaire conserve pour memoire :
  // Un RDV sans coordonnée reste compté dans chargeMinutes (le technicien y
  // passe du temps) mais sera exclu de arretsExistants côté proposerPourJournee
  // (r.lat/r.lng null) : il ne peut pas participer au séquencement géographique.
  const rdvsAvecCoords = (rdvs || []).map((r) => {
    const co = (r.client_id ? coordByClientId.get(r.client_id) : null)
      || (r.lead_id ? coordByLeadId.get(r.lead_id) : null);
    const bareme = baremes.get(r.id);
    return {
      ...r,
      lat: co?.latitude ?? null, lng: co?.longitude ?? null,
      duration_minutes_saisie: r.duration_minutes,
      duration_minutes: bareme ?? r.duration_minutes,
    };
  });

  const techsParRdv = new Map();
  for (const l of liens || []) {
    if (!techsParRdv.has(l.appointment_id)) techsParRdv.set(l.appointment_id, []);
    techsParRdv.get(l.appointment_id).push(l.technician_id);
  }

  const JOURS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const journees = [];
  for (let i = 0; i <= joursApres; i += 1) {
    const d = new Date(maintenant);
    d.setDate(d.getDate() + i);
    const date = iso(d);
    const jour = JOURS[d.getDay()];
    for (const m of membres || []) {
      const dispo = m.default_availability?.[jour];
      // I6 (revue finale) — deux lectures divergentes du même champ
      // coexistaient : ici, un jour SANS `active` était OFF ; dans
      // `scheduleConflicts.js::memberWorkingHoursForDate` (plus ancien),
      // un jour SANS `active` est ON (seul `active === false` coupe).
      // Alignement sur la lecture de référence (scheduleConflicts.js) —
      // la plus ancienne et la plus permissive. Sans effet sur les
      // données Mayer actuelles (`active` toujours renseigné en base),
      // mais évite une divergence future entre les deux lectures.
      if (!dispo || dispo.active === false) continue;
      const duJour = rdvsAvecCoords.filter(
        (r) => r.scheduled_date === date && (techsParRdv.get(r.id) || []).includes(m.id),
      );
      const amplitude = { debut: hhmmEnMinutes(dispo.start), fin: hhmmEnMinutes(dispo.end) };
      journees.push({
        date,
        technicienId: m.id,
        technicienNom: m.display_name,
        couleur: m.calendar_color,
        amplitude,
        budgetMinutes: budgetDuJour(m.daily_work_minutes, amplitude, reglages),
        rdvs: duJour,
        chargeMinutes: duJour.reduce((s, r) => s + (r.duration_minutes || 60), 0),
        estAmorcee: duJour.some((r) => r.appointment_type === 'maintenance'),
        competences: competencesPar.get(m.id),
        ...resoudreExtremites({ siege, membre: m, exception: exceptionPar.get(`${m.id}|${date}`) ?? null }),
      });
    }
  }
  const techniciens = (membres || []).map((m) => ({
    id: m.id, nom: m.display_name, competences: competencesPar.get(m.id), couleur: m.calendar_color ?? null,
  }));
  return { data: journees, techniciens, error: null };
  } catch (error) {
    log.error('[tournees] chargerJournees', error);
    return { data: [], techniciens: [], error };
  }
}

/**
 * Durée barème × gain des RDV d'ENTRETIEN rattachés à un contrat (R1) :
 * intervention → contrat → équipements → types. Un RDV sans contrat ou sans
 * équipement n'est pas dans la Map (il garde sa durée saisie). Même mécanique
 * que chargerContrat / getContratsDus — une seule définition de la durée.
 *
 * @param {{ client: object, coreOrgId: string, rdvs: Array<object>, reglages?: object|null }} p
 * @returns {Promise<{ data: Map<string, number>, error: Error|null }>}  appointment id → minutes
 */
async function chargerDureesBareme({ client, coreOrgId, rdvs, reglages = null }) {
  const data = new Map();
  const entretiens = (rdvs || []).filter((r) => r.appointment_type === 'maintenance' && r.intervention_id);
  if (entretiens.length === 0) return { data, error: null };
  const interventionIds = [...new Set(entretiens.map((r) => r.intervention_id))];
  // Les types (référentiel de l'org) ne dépendent de rien : ils partent avec les interventions.
  const [{ data: interventions, error: iErr }, { data: types, error: tErr }] = await Promise.all([
    client.from('majordhome_interventions').select('id, contract_id').in('id', interventionIds),
    client.from('majordhome_pricing_equipment_types')
      .select('id, code, category_id, duration_base_minutes, duration_per_extra_unit_minutes, included_units')
      .eq('org_id', coreOrgId),
  ]);
  if (iErr) return { data, error: iErr };
  const contratParIntervention = new Map((interventions || []).filter((i) => i.contract_id).map((i) => [i.id, i.contract_id]));
  const contractIds = [...new Set([...contratParIntervention.values()])];
  if (contractIds.length === 0) return { data, error: null };
  const { data: liens, error: lErr } = await client
    .from('majordhome_contract_equipments').select('contract_id, equipment_id').in('contract_id', contractIds);
  if (lErr) return { data, error: lErr };
  if (tErr) return { data, error: tErr };
  const equipIds = [...new Set((liens || []).map((l) => l.equipment_id))];
  const { data: equipements, error: eErr } = equipIds.length
    ? await client.from('majordhome_equipments').select('id, category_id, unit_count, equipment_type_id').in('id', equipIds)
    : { data: [], error: null };
  if (eErr) return { data, error: eErr };
  const typesById = new Map((types || []).map((t) => [t.id, t]));
  const fallbacks = construireFallbacks(equipements || [], typesById, 90);
  const equipById = new Map((equipements || []).map((e) => [e.id, e]));
  const eqsParContrat = new Map();
  for (const l of liens || []) {
    const eq = equipById.get(l.equipment_id);
    if (!eq) continue;
    if (!eqsParContrat.has(l.contract_id)) eqsParContrat.set(l.contract_id, []);
    eqsParContrat.get(l.contract_id).push(eq);
  }
  const gainMultiPct = reglages?.gain_multi_equipements_pct ?? 0;
  for (const r of entretiens) {
    const contractId = contratParIntervention.get(r.intervention_id);
    const eqs = contractId ? eqsParContrat.get(contractId) : null;
    if (!eqs || eqs.length === 0) continue;
    data.set(r.id, Math.max(15, dureeContrat(eqs, typesById, fallbacks, { gainMultiPct })));
  }
  return { data, error: null };
}

/**
 * Le contrat à proposer : durée barémée (même mécanique que getContratsDus,
 * fallbacks calculés sur les seuls équipements du contrat — l'onglet Tournées,
 * lui, les calcule sur le parc entier ; écart accepté, à unifier si un test
 * terrain montre un décalage de durée), catégories d'équipement (compétence
 * requise) et coordonnées du client.
 *
 * @param {{ client: object, coreOrgId: string, contractId: string, reglages?: object|null }} p
 * @returns {Promise<{ data: { id, clientId, clientName, ville, lat, lng, dureeMinutes,
 *   exigences: Array<{ typeId?: string, categoryId?: string }>,
 *   categories: Array<{ id: string, code: string, label: string }>,
 *   typesParCategorie: Map<string, string[]>,
 *   typesNonRenseignes: number, sansEquipement: boolean }|null, error: Error|null }>}
 */
export async function chargerContrat({ client, coreOrgId, contractId, reglages = null }) {
  const [{ data: contrat, error: cErr }, { data: types, error: tErr }, { data: categories, error: catErr }] = await Promise.all([
    client.from('majordhome_contracts')
      .select('id, client_id, client_name, client_city, client_postal_code, start_date')
      .eq('org_id', coreOrgId).eq('id', contractId).maybeSingle(),
    client.from('majordhome_pricing_equipment_types')
      .select('id, code, category_id, duration_base_minutes, duration_per_extra_unit_minutes, included_units, unfavorable_months')
      .eq('org_id', coreOrgId),
    client.from('majordhome_equipment_categories')
      .select('id, code, label')
      .eq('org_id', coreOrgId),
  ]);
  if (cErr) return { data: null, error: cErr };
  if (tErr) return { data: null, error: tErr };
  if (catErr) return { data: null, error: catErr };
  if (!contrat) return { data: null, error: new Error('contrat_introuvable') };

  const [{ data: clients, error: clErr }, { data: liens, error: lErr }] = await Promise.all([
    contrat.client_id
      ? client.from('majordhome_clients').select('id, latitude, longitude').eq('org_id', coreOrgId).in('id', [contrat.client_id])
      : Promise.resolve({ data: [], error: null }),
    client.from('majordhome_contract_equipments').select('contract_id, equipment_id').in('contract_id', [contractId]),
  ]);
  if (clErr) return { data: null, error: clErr };
  if (lErr) return { data: null, error: lErr };

  const equipIds = [...new Set((liens || []).map((l) => l.equipment_id))];
  const { data: equipements, error: eqErr } = equipIds.length
    ? await client.from('majordhome_equipments').select('id, category_id, unit_count, equipment_type_id').in('id', equipIds)
    : { data: [], error: null };
  if (eqErr) return { data: null, error: eqErr };

  const typesById = new Map((types || []).map((t) => [t.id, t]));
  const categoriesById = new Map((categories || []).map((c) => [c.id, c]));
  // Types par catégorie : ce qui permet à une exigence « catégorie » (équipement
  // non typé) d'être satisfaite par n'importe quel type coché de la catégorie.
  const typesParCategorie = new Map();
  for (const t of types || []) {
    if (!t.category_id) continue;
    if (!typesParCategorie.has(t.category_id)) typesParCategorie.set(t.category_id, []);
    typesParCategorie.get(t.category_id).push(t.id);
  }
  // Exigences de compétence : le type si l'équipement est typé, sinon sa
  // catégorie ; un équipement non catégorisé n'impose rien (mais reste compté
  // dans typesNonRenseignes s'il n'a pas de type).
  const exigences = (equipements || []).flatMap((e) => {
    if (e.equipment_type_id) return [{ typeId: e.equipment_type_id }];
    if (e.category_id) return [{ categoryId: e.category_id }];
    return [];
  });
  const DUREE_DEFAUT = 90;
  const fallbacks = construireFallbacks(equipements || [], typesById, DUREE_DEFAUT);
  const co = (clients || [])[0];
  // Un contrat sans équipement rattaché n'a pas de durée calculable : on ne
  // pose JAMAIS un RDV de 0 minute, on prend la durée par défaut et on le dit.
  const sansEquipement = (equipements || []).length === 0;
  const duree = sansEquipement
    ? DUREE_DEFAUT
    : dureeContrat(equipements, typesById, fallbacks, { gainMultiPct: reglages?.gain_multi_equipements_pct ?? 0 });
  return {
    data: {
      id: contrat.id,
      clientId: contrat.client_id,
      clientName: contrat.client_name,
      ville: contrat.client_city,
      lat: co?.latitude ?? null,
      lng: co?.longitude ?? null,
      dureeMinutes: Math.max(duree, 15),
      exigences,
      categories: [...new Set((equipements || []).map((e) => e.category_id).filter(Boolean))]
        .map((id) => categoriesById.get(id) || { id, code: null, label: null }),
      typesParCategorie,
      typesNonRenseignes: (equipements || []).filter((e) => !e.equipment_type_id).length,
      sansEquipement,
    },
    error: null,
  };
}

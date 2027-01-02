// scripts/permissions-coherence.mjs
// ============================================================================
// Cohérence registre ↔ base (droits app-level, phase 5) — spec 2026-06-02 § 8.3.
//
// Pour chaque table GOUVERNÉE (liste ci-dessous) et chaque action SQL de sa resource au
// registre (INSERT / UPDATE / DELETE), une policy `role_can(…, '<resource>', '<action>')`
// doit exister ; les policies d'écriture « tout membre » ne doivent plus exister ; et les
// défauts DB (`majordhome.app_role_permissions`) doivent être exactement ceux du registre.
// Les tables du registre pas encore basculées sont LISTÉES (avertissement), pas un échec :
// on bascule table par table, ce script dit où on en est.
//
//   node scripts/permissions-coherence.mjs --env C:/Dev/Frontend-Majordhome/.env.local   # prod, lecture seule (exec_sql)
//   node scripts/permissions-coherence.mjs --port 55432                                   # cluster de répétition (psql)
//
// ⚠️ La référence est la PROD (--env) : le cluster de répétition ne reproduit que les
// policies des tables listées dans POLICY_TABLES de snapshot.mjs — les autres y ressortent
// « AUCUNE policy » sans que ce soit vrai.
//
// Sortie 1 (échec) : défaut DB ≠ registre, table gouvernée sans policy role_can complète,
// policy d'écriture legacy restante. Rien n'est écrit, nulle part.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { REGISTRY, iterAppDefaults } from '../src/lib/permissionsRegistry.js';

// Tables dont les écritures passent par role_can. Étendre à chaque bascule.
const GOVERNED = ['clients', 'equipments', 'contracts', 'leads', 'quotes', 'catalog_items', 'invoices', 'webshop_orders', 'mail_campaigns', 'mail_segments',
  'geogrid_scans', 'geogrid_benchmarks', 'geogrid_keyword_lists'];
// Tables dont le « c'est le mien » est tenu par un déclencheur (20270108_2) : la policy dit oui / non,
// la garde compare la ligne avant et après. Sans elle, « modifier les siens » modifierait tout.
const GARDES = {
  leads: 'aa_leads_garde_droits',
  lead_interactions: 'aa_lead_interactions_garde_droits',
  lead_pennylane_quotes: 'aa_lead_pennylane_quotes_garde_droits',
  chantiers: 'aa_chantiers_garde_droits',
  // Entretiens et SAV : la policy ne vérifie que l'adhésion, la garde juge tout (20270109_2).
  interventions: 'aa_interventions_garde_droits',
  contracts: 'aa_contracts_garde_prix', // remise exceptionnelle : administrateur
};
// § 5 : catalog_items porte en plus des privilèges PAR COLONNE (20261028_4).
const SQL_ACTIONS = { INSERT: ['create', 'edit'], UPDATE: ['edit'], DELETE: ['delete'] };
// Tables dont l'écriture suit une autre action que créer / modifier / supprimer.
const ECRIT_PAR = {
  invoices: 'emettre', webshop_orders: 'traiter', mail_campaigns: 'gerer', mail_segments: 'gerer',
  geogrid_scans: 'view', geogrid_benchmarks: 'view', geogrid_keyword_lists: 'view',
};

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i !== -1 ? args[i + 1] : null; };

function lireEnv(fichier) {
  const txt = fs.readFileSync(fichier, 'utf8');
  return Object.fromEntries(txt.split(/\r?\n/).filter((l) => l.includes('=') && !l.startsWith('#'))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
}

async function requeteur() {
  const envFile = opt('--env');
  const port = opt('--port');
  if (envFile) {
    const env = lireEnv(path.resolve(envFile));
    if (!env.DST_URL || !env.DST_KEY) throw new Error('DST_URL / DST_KEY absents du fichier env');
    return async (query) => {
      const r = await fetch(`${env.DST_URL}/rest/v1/rpc/exec_sql`, {
        method: 'POST',
        headers: { apikey: env.DST_KEY, Authorization: `Bearer ${env.DST_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query_text: query.trim() }),
      });
      const txt = await r.text();
      if (!r.ok) throw new Error(`exec_sql ${r.status}: ${txt.slice(0, 300)}`);
      const parsed = JSON.parse(txt);
      if (parsed && !Array.isArray(parsed) && parsed.error) throw new Error(`exec_sql: ${parsed.error}`);
      return parsed;
    };
  }
  if (port) {
    return async (query) => {
      const r = spawnSync('psql', ['-X', '-A', '-t', '-h', 'localhost', '-p', port, '-U', 'postgres', '-d', 'rehearsal',
        '-c', `SELECT coalesce(json_agg(t), '[]'::json) FROM (${query.trim().replace(/;\s*$/, '')}) t`], { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(r.stderr);
      return JSON.parse(r.stdout.trim() || '[]');
    };
  }
  throw new Error('Usage : --env <fichier .env DST_URL/DST_KEY> | --port <port du cluster de répétition>');
}

const erreurs = [];
const avertissements = [];

async function main() {
  const sql = await requeteur();

  // 1. Défauts DB == registre (exactement : ni ligne en plus, ni en moins, ni valeur différente)
  const dbRows = await sql('SELECT role, resource, action, allowed, portee, portees, verrou FROM majordhome.app_role_permissions');
  const cle = (r) => `${r.role}:${r.resource}:${r.action}`;
  const dit = (r) => `${r.allowed ? r.portee || 'oui' : 'non'}${r.portees ? ' (à portée)' : ''}${r.verrou ? ' (administrateur)' : ''}`;
  const db = new Map(dbRows.map((r) => [cle(r), dit(r)]));
  const reg = new Map([...iterAppDefaults()].map((r) => [cle(r), dit(r)]));
  for (const [k, v] of reg) {
    if (!db.has(k)) erreurs.push(`défaut absent en base : ${k} (attendu ${v})`);
    else if (db.get(k) !== v) erreurs.push(`défaut divergent : ${k} base=${db.get(k)} registre=${v}`);
  }
  for (const k of db.keys()) if (!reg.has(k)) erreurs.push(`défaut en base hors registre : ${k}`);

  // 1 bis. Réglages des entreprises : droit connu, portée admise, rien sur un droit d'administrateur
  const reglages = await sql('SELECT org_id, role, resource, action, allowed, portee FROM majordhome.role_permissions');
  for (const r of reglages) {
    const spec = REGISTRY[r.resource]?.actions[r.action];
    const ou = `réglage ${cle(r)} (${r.org_id})`;
    if (!spec) erreurs.push(`${ou} : droit inconnu du registre, sans effet`);
    else if (spec.verrou) erreurs.push(`${ou} : droit réservé à l'administrateur, sans effet`);
    else if (spec.portees && r.allowed && !r.portee) erreurs.push(`${ou} : portée manquante`);
    else if (r.portee && (!spec.portees || !r.allowed)) erreurs.push(`${ou} : portée « ${r.portee} » sans objet`);
  }

  // 2. Policies d'écriture des tables du registre
  const pols = await sql(`SELECT tablename, policyname, cmd, array_to_string(roles, ',') AS roles, coalesce(qual, '') || ' ' || coalesce(with_check, '') AS expr
    FROM pg_policies WHERE schemaname = 'majordhome' AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')`);
  const parTable = new Map();
  for (const p of pols) { if (!parTable.has(p.tablename)) parTable.set(p.tablename, []); parTable.get(p.tablename).push(p); }

  const tablesRegistre = [];
  for (const [resource, def] of Object.entries(REGISTRY)) {
    for (const [table, scope] of Object.entries(def.tables || {})) {
      if (scope.startsWith('parent:') || scope === 'reference') continue;
      tablesRegistre.push({ table, resource });
    }
  }
  for (const { table, resource } of tablesRegistre) {
    const policies = parTable.get(table) || [];
    const gouvernee = GOVERNED.includes(table);
    const actionsSql = Object.entries(REGISTRY[resource].actions).filter(([, s]) => s.sql).map(([a, s]) => ({ action: a, sql: s.sql }));
    if (ECRIT_PAR[table]) {
      const motif = new RegExp(`role_can\\([^,]+, '${resource}'::text, '${ECRIT_PAR[table]}'::text\\)`);
      const ecritures = policies.filter((p) => p.cmd !== 'SELECT' && !/service_role/.test(p.roles));
      if (!ecritures.some((p) => motif.test(p.expr))) erreurs.push(`${table} : aucune écriture sous ${resource}.${ECRIT_PAR[table]}`);
      for (const p of ecritures) if (!motif.test(p.expr) && !/user_effective_role/.test(p.expr)) erreurs.push(`${table} : policy hors grille ${p.policyname}`);
      continue;
    }
    for (const cmd of ['INSERT', 'UPDATE', 'DELETE']) {
      const attendues = actionsSql.filter((a) => a.sql === cmd).map((a) => a.action);
      if (attendues.length === 0) continue;
      const surCmd = policies.filter((p) => p.cmd === cmd);
      const roleCan = surCmd.filter((p) => /role_can(?:_sur)?\(/.test(p.expr) && new RegExp(`'${resource}'`).test(p.expr)
        && SQL_ACTIONS[cmd].some((a) => new RegExp(`'${a}'`).test(p.expr)));
      const legacy = surCmd.filter((p) => !/role_can(?:_sur)?\(/.test(p.expr));
      if (gouvernee) {
        if (roleCan.length === 0) erreurs.push(`${table}.${cmd} : aucune policy role_can(…, '${resource}', …)`);
        if (legacy.length) erreurs.push(`${table}.${cmd} : policy legacy restante (${legacy.map((p) => p.policyname).join(', ')})`);
      } else if (roleCan.length === 0) {
        avertissements.push(`${table}.${cmd} (${resource}) : pas encore sur role_can — ${surCmd.length ? surCmd.map((p) => p.policyname).join(', ') : 'AUCUNE policy'}`);
      }
    }
  }
  for (const t of GOVERNED) if (!tablesRegistre.some((x) => x.table === t)) erreurs.push(`table gouvernée ${t} absente du registre`);

  // 2 bis. Gardes « les siens » : présentes et actives
  const gardes = await sql(`SELECT c.relname AS tablename, t.tgname, t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'majordhome' AND NOT t.tgisinternal AND t.tgname LIKE 'aa\\_%\\_garde\\_%'`);
  for (const [table, nom] of Object.entries(GARDES)) {
    const g = gardes.find((x) => x.tablename === table && x.tgname === nom);
    if (!g) erreurs.push(`${table} : garde ${nom} absente (« modifier les siens » modifierait tout)`);
    else if (g.tgenabled === 'D') erreurs.push(`${table} : garde ${nom} désactivée`);
  }

  // 3. Arbitre : jamais exécutable par anon
  const priv = await sql(`SELECT has_function_privilege('anon', 'majordhome.role_can(uuid, text, text)', 'EXECUTE') AS anon,
    has_function_privilege('authenticated', 'majordhome.role_can(uuid, text, text)', 'EXECUTE') AS auth`);
  if (priv[0]?.anon) erreurs.push('anon a EXECUTE sur majordhome.role_can');
  if (!priv[0]?.auth) erreurs.push('authenticated sans EXECUTE sur majordhome.role_can');

  // 4. Profils maison (20261006_1..2) : intégrité + la portée les consulte + ACL
  const present = await sql(`SELECT to_regclass('majordhome.org_roles') IS NOT NULL AS ok`);
  if (!present[0]?.ok) {
    erreurs.push('majordhome.org_roles absente : migration 20261006_1_org_roles non appliquée');
  }
  const orgRoles = present[0]?.ok ? await sql(`SELECT org_id, code, base_role FROM majordhome.org_roles`) : [];
  for (const r of orgRoles) {
    if (!['team_leader', 'commercial', 'technicien'].includes(r.base_role)) erreurs.push(`profil maison ${r.code} (${r.org_id}) : modèle invalide ${r.base_role}`);
    if (['org_admin', 'team_leader', 'commercial', 'technicien'].includes(r.code)) erreurs.push(`profil maison au code standard : ${r.code} (${r.org_id})`);
  }
  const codesParOrg = new Map();
  for (const r of orgRoles) { if (!codesParOrg.has(r.org_id)) codesParOrg.set(r.org_id, new Set()); codesParOrg.get(r.org_id).add(r.code); }
  const overrides = !present[0]?.ok ? [] : await sql(`SELECT org_id, role FROM majordhome.role_permissions
    WHERE role NOT IN ('org_admin', 'team_leader', 'commercial', 'technicien')`);
  for (const o of overrides) {
    if (!codesParOrg.get(o.org_id)?.has(o.role)) erreurs.push(`surcharge orpheline : role=${o.role} org=${o.org_id} (aucun profil maison de cette org)`);
  }
  const porteeSrc = !present[0]?.ok ? [] : await sql(`SELECT prosrc FROM pg_proc WHERE oid = 'majordhome.portee(uuid, text, text)'::regprocedure`);
  if (!/user_org_role_code/.test(porteeSrc[0]?.prosrc || '')) erreurs.push('majordhome.portee ne consulte pas user_org_role_code (profils maison ignorés en base)');
  const fnsMaison = ['majordhome.user_org_role_code(uuid)', 'public.org_role_create(uuid, text, text)', 'public.org_role_update(uuid, text, boolean)',
    'public.org_role_delete(uuid)', 'public.member_set_org_role(uuid, uuid, uuid)',
    // Portée (20270108_1 et _2)
    'majordhome.portee(uuid, text, text)', 'majordhome.role_can_sur(uuid, text, text, boolean)', 'majordhome.mes_fiches_commerciales(uuid)',
    'majordhome.mes_poses_au_planning(uuid)', 'majordhome.lead_modifiable(uuid, uuid)', 'majordhome.chantier_est_le_mien(uuid, uuid, uuid)',
    'majordhome.quote_lignes_modifiables(uuid)', 'public.mon_perimetre(uuid)', 'public.org_role_permissions_reset(uuid, text)',
    'public.org_upsert_role_permission(uuid, text, text, text, boolean, text)', 'public.lead_search(uuid, text, uuid[], integer, boolean)',
    // Lot 3 (20270109_1 et _2)
    'public.team_member_set_planning_role(uuid, text)', 'majordhome.contrat_can(uuid, text)', 'majordhome.prospect_can(uuid, text)',
    'public.devis_can(uuid, text)', 'majordhome.devis_est_le_mien(uuid, uuid, uuid)', 'majordhome.lead_a_un_devis_modifiable(uuid, uuid)',
    // Lot 4 (20270110_1 et _2)
    'majordhome.orgs_ou(text, text, text)', 'majordhome.mes_leads()', 'majordhome.mes_devis()', 'majordhome.leads_de_mes_chantiers()',
    'public.lead_doublons(uuid, uuid, text, text, text, text)',
    // Lot 4, suite (20270111_1 et _2)
    'majordhome.chantiers_visibles()', 'majordhome.orgs_dossier()', 'public.user_portees(uuid, text[])', 'public.planning_ca_affaires(uuid, date, date)',
    // Lot 5 (20270112_1)
    'public.membre_ajout_noter(uuid, uuid, uuid)', 'majordhome.profil_du_membre(uuid, uuid)', 'majordhome.membre_profil_noter(uuid, uuid, text)'];
  // Historique des droits : personne ne l'écrit à la main, et toute fonction qui change un droit y laisse une trace.
  const journal = await sql(`SELECT has_table_privilege('authenticated', 'majordhome.droits_historique', 'INSERT, UPDATE, DELETE') AS ecrit,
    (SELECT bool_or(has_function_privilege('authenticated', p.oid, 'EXECUTE')) FROM pg_proc p WHERE p.proname = 'droits_noter') AS note`);
  if (journal[0]?.ecrit || journal[0]?.note) erreurs.push('droits_historique : un membre peut écrire dans le journal');
  const muettes = await sql(`SELECT p.oid::regprocedure::text AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosrc ~* '(insert into|update|delete from)\\s+majordhome\\.(role_permissions|org_roles|member_org_roles)\\y'
      AND p.prosrc !~ 'droits_noter|membre_profil_noter'`);
  for (const r of muettes) erreurs.push(`${r.f} : change un droit sans le noter dans l'historique`);
  // Lecture tenue par la base (lot 4, 20270110_2) : toute vue publique qui expose un lead ou un devis pose la portée,
  // ou figure ici avec le droit qui la gouverne.
  const LUES_AUTREMENT = {
    majordhome_entretien_sav: 'le dossier du client (orgs_dossier)', majordhome_webshop_orders: 'Boutique : voir (policy)',
  };
  const vuesLeads = await sql(`SELECT c.relname AS vue FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'v' AND has_table_privilege('authenticated', c.oid, 'SELECT')
      AND pg_get_viewdef(c.oid) ~ 'majordhome\\.(leads|quotes|quote_lines|quote_accords|pennylane_quotes|v_kanban_cards|lead_[a-z_]+)\\y'
      AND pg_get_viewdef(c.oid) !~ 'orgs_ou|chantiers_visibles'`);
  for (const r of vuesLeads) if (!LUES_AUTREMENT[r.vue]) erreurs.push(`vue ${r.vue} : montre des leads ou des devis sans poser la portée`);
  // Modules et dossier du client (20270111_2) : lus selon un droit, jamais par simple adhésion à l'entreprise.
  const vuesChantiers = await sql(`SELECT c.relname AS vue FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'v' AND has_table_privilege('authenticated', c.oid, 'SELECT')
      AND pg_get_viewdef(c.oid) ~ 'FROM .*majordhome\\.(chantiers|chantier_pv|chantier_line_receptions)\\y' AND pg_get_viewdef(c.oid) !~ 'orgs_ou|chantiers_visibles'`);
  for (const r of vuesChantiers) erreurs.push(`vue ${r.vue} : montre des chantiers sans poser la portée`);
  const SELON_UN_DROIT = ['webshop_orders', 'webshop_order_items', 'webshop_delivery_slots', 'geogrid_scans', 'geogrid_benchmarks', 'geogrid_keyword_lists',
    'prospects', 'mail_segments', 'contracts', 'contract_equipments', 'contract_pricing_items', 'interventions', 'certificats', 'maintenance_visits', 'invoices', 'invoice_lines'];
  const polsLecture = await sql(`SELECT tablename, string_agg(policyname, ', ') FILTER (WHERE qual !~ 'orgs_ou|orgs_dossier|role_can|contrat_can' AND policyname !~ '^client_portal_') AS ouvertes, count(*) AS n
    FROM pg_policies WHERE schemaname = 'majordhome' AND cmd IN ('SELECT', 'ALL') AND roles && ARRAY['authenticated', 'public']::name[] AND qual <> 'true'
      AND tablename IN (${SELON_UN_DROIT.map((t) => `'${t}'`).join(', ')}) GROUP BY 1`);
  for (const t of SELON_UN_DROIT) {
    const p = polsLecture.find((r) => r.tablename === t);
    if (!p) erreurs.push(`${t} : aucune règle de lecture`);
    else if (p.ouvertes) erreurs.push(`${t} : lisible par tout membre (${p.ouvertes})`);
  }
  // Plus aucune fonction ne réserve un geste à un nom de rôle (celles qui CALCULENT le rôle sont admises).
  const CALCULENT = ['effective_role_for', 'user_effective_role', 'planning_role_for', 'role_permissions_check_role', 'org_role_create', 'member_set_org_role'];
  const enDur = await sql(`SELECT p.oid::regprocedure::text AS f, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'majordhome') AND p.prosrc ~ '''team_leader'''`);
  for (const r of enDur) if (!CALCULENT.includes(r.proname)) erreurs.push(`${r.f} : réserve un geste à « team_leader » au lieu de la grille`);
  const polsEnDur = await sql(`SELECT tablename, policyname FROM pg_policies WHERE schemaname IN ('majordhome', 'public', 'storage') AND (coalesce(qual, '') || coalesce(with_check, '')) ~ 'team_leader'`);
  for (const r of polsEnDur) erreurs.push(`${r.tablename}.${r.policyname} : policy « team_leader » au lieu de la grille`);
  for (const f of fnsMaison) {
    const p = await sql(`SELECT has_function_privilege('anon', '${f}', 'EXECUTE') AS anon`);
    if (p[0]?.anon) erreurs.push(`anon a EXECUTE sur ${f}`);
  }
  console.log(`${orgRoles.length} profil(s) maison, ${overrides.length} surcharge(s) sur profil maison`);

  // 5. Privilèges PAR COLONNE (20261028_4) : sur catalog_items, authenticated n'a UPDATE que sur les champs humains.
  //    Un `GRANT UPDATE ON <table|vue>` de table entière (boilerplate d'une migration qui recrée la vue) rouvrirait
  //    merged_into / source_product_id / origin / org_id à PostgREST : has_table_privilege(UPDATE) doit rester faux.
  for (const rel of ['majordhome.catalog_items', 'public.majordhome_catalog_items']) {
    const r = await sql(`SELECT has_table_privilege('authenticated', '${rel}', 'UPDATE') AS entier,
      has_column_privilege('authenticated', '${rel}', 'name', 'UPDATE') AS humaine,
      has_column_privilege('authenticated', '${rel}', 'merged_into', 'UPDATE') AS merged_into,
      has_column_privilege('authenticated', '${rel}', 'org_id', 'UPDATE') AS org_id,
      has_column_privilege('authenticated', '${rel}', 'origin', 'UPDATE') AS origin,
      has_column_privilege('authenticated', '${rel}', 'source_product_id', 'UPDATE') AS source_product_id`);
    const x = r[0] || {};
    if (x.entier) erreurs.push(`${rel} : authenticated a UPDATE sur TOUTE la relation (attendu : par colonne, 20261028_4)`);
    if (!x.humaine) erreurs.push(`${rel} : authenticated sans UPDATE sur name (champs humains)`);
    for (const c of ['merged_into', 'org_id', 'origin', 'source_product_id']) if (x[c]) erreurs.push(`${rel} : colonne ${c} modifiable par authenticated`);
  }

  // 6. anon (20261029_1) : plus aucun privilège sur majordhome.* (tables, vues, séquences, ACL par défaut) ni sur les
  //    vues public.majordhome_*. Une vue créée sans `REVOKE ALL … FROM PUBLIC, anon` (ACL par défaut de public) ressort ici.
  const anonRel = await sql(`SELECT n.nspname || '.' || c.relname AS rel FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE ((n.nspname = 'majordhome' AND c.relkind IN ('r', 'v', 'm', 'p')) OR (n.nspname = 'public' AND c.relkind IN ('v', 'm') AND c.relname LIKE 'majordhome\\_%'))
      AND (has_any_column_privilege('anon', c.oid, 'SELECT') OR has_any_column_privilege('anon', c.oid, 'INSERT')
           OR has_any_column_privilege('anon', c.oid, 'UPDATE') OR has_table_privilege('anon', c.oid, 'DELETE'))
    ORDER BY 1`);
  for (const r of anonRel) erreurs.push(`anon a un privilège sur ${r.rel} (REVOKE ALL … FROM PUBLIC, anon manquant)`);
  const anonSeq = await sql(`SELECT c.relname FROM (SELECT c.oid, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'majordhome' AND c.relkind = 'S') c WHERE has_sequence_privilege('anon', c.oid, 'USAGE') OR has_sequence_privilege('anon', c.oid, 'UPDATE')`);
  for (const r of anonSeq) erreurs.push(`anon a un privilège sur la séquence majordhome.${r.relname}`);
  const anonDef = await sql(`SELECT d.defaclobjtype::text AS objtype FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace
    WHERE n.nspname = 'majordhome' AND d.defaclacl::text ~ '(^|[{,])anon='`);
  for (const r of anonDef) erreurs.push(`pg_default_acl du schéma majordhome accorde encore anon (type ${r.objtype})`);
  console.log(`anon : ${anonRel.length} relation(s), ${anonSeq.length} séquence(s), ${anonDef.length} défaut(s) encore ouverts`);

  for (const a of avertissements) console.log('⚠️ ', a);
  for (const e of erreurs) console.error('❌', e);
  console.log(`\n${reg.size} défauts app, ${GOVERNED.length} tables gouvernées, ${avertissements.length} à basculer, ${erreurs.length} erreur(s)`);
  process.exit(erreurs.length ? 1 : 0);
}

main().catch((e) => { console.error(e.message || e); process.exit(2); });

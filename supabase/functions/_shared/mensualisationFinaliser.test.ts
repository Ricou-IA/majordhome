// deno test --node-modules-dir=none --allow-env supabase/functions/_shared/mensualisationFinaliser.test.ts
// (--allow-env : _shared/auth.ts lit SUPABASE_URL à l'import)
// finaliser() avec un client GoCardless et un client Supabase simulés : jamais de réseau, jamais de base réelle.
import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  type AlerteIncident, contenuAlerteIncident, echeancierHtml, finaliser, type EnvoiConfirmation, type GcClient, refusDefinitif,
} from "./mensualisationFinaliser.ts";

const ID = "11111111-2222-4333-8444-555555555555";
const CONTRAT = "66666666-7777-4888-8999-aaaaaaaaaaaa";
const ORG = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";

// deno-lint-ignore no-explicit-any
type Json = any;

interface Etat {
  ligne: Json;
  echeances: Json[];
  rpcs: Array<{ nom: string; args: Json }>;
  insertions: number;
  echecNoterSchedule: number;
  /** Code forcé de mensualisation_activer (ex. echeancier_incoherent). */
  codeActiver: string | null;
}

/** Base simulée : la ligne de mensualisation, ses échéances, et les RPC telles que la migration les décrit. */
function fauxAdmin(ligne: Json): { admin: Json; etat: Etat } {
  const etat: Etat = { ligne: { ...ligne }, echeances: [], rpcs: [], insertions: 0, echecNoterSchedule: 0, codeActiver: null };
  const contexte = {
    annee: 2027,
    contrat: { id: CONTRAT, org_id: ORG, contract_number: "CTR-00457", status: "active", amount: 213, client_id: "k1" },
    client: { first_name: "Jeanne", last_name: "Martin", email: "jeanne@exemple.fr" },
    equipements: ["Poêle à granulés"],
    settings: { brand_name: "Chauffage Dupont", gocardless: { enabled: true, environment: "sandbox" } },
  };
  const ok = (data: Json) => Promise.resolve({ data, error: null });
  const admin = {
    rpc(nom: string, args: Json) {
      etat.rpcs.push({ nom, args: structuredClone(args) });
      const l = etat.ligne;
      if (nom === "mensualisation_contexte") return ok(contexte);
      if (nom === "mensualisation_activer") {
        if (["active", "en_defaut", "terminee"].includes(l.etat)) {
          return ok({ ok: true, deja: true, schedule_id: l.gc_instalment_schedule_id, confirmation_envoyee: !!l.confirmation_sent_at });
        }
        if (l.etat !== "en_attente_mandat") return ok({ ok: false, code: "etat_invalide" });
        if (etat.codeActiver) return ok({ ok: false, code: etat.codeActiver });
        const e = args.p_payload.echeances as Json[];
        const somme = e.reduce((s: number, x: Json) => s + x.montant_centimes, 0);
        if (e.length !== l.nb_echeances || somme !== l.montant_annuel_centimes) return ok({ ok: false, code: "echeancier_incoherent" });
        etat.echeances = e.map((x: Json) => ({ rang: x.rang, date_prevue: x.date, montant_centimes: x.montant_centimes }));
        etat.insertions += 1;
        Object.assign(l, { etat: "active", gc_mandate_id: args.p_payload.mandate_id, gc_customer_id: args.p_payload.customer_id });
        return ok({ ok: true, deja: false });
      }
      if (nom === "mensualisation_noter") {
        const p = args.p_patch;
        if ("gc_instalment_schedule_id" in p && etat.echecNoterSchedule > 0) {
          etat.echecNoterSchedule -= 1;
          return Promise.resolve({ data: null, error: { message: "connexion perdue" } });
        }
        if (p.gc_instalment_schedule_id && l.gc_instalment_schedule_id && l.gc_instalment_schedule_id !== p.gc_instalment_schedule_id) {
          return ok({ ok: false, code: "schedule_deja_pose" });
        }
        l.gc_instalment_schedule_id ??= p.gc_instalment_schedule_id ?? null;
        l.confirmation_sent_at ??= p.confirmation_sent_at ?? null;
        // Incident (migration) : date seulement quand le code change ; alerte notée une fois ; effacé par l'échéancier.
        if (typeof p.incident_code === "string" && p.incident_code !== l.incident_code) {
          l.incident_code = p.incident_code;
          l.incident_at = "maintenant";
        }
        if (p.incident_notifie === true) l.incident_notifie_at ??= "maintenant";
        if (p.gc_instalment_schedule_id) Object.assign(l, { incident_code: null, incident_at: null, incident_notifie_at: null });
        return ok({ ok: true, incident_notifie: !!l.incident_notifie_at });
      }
      return Promise.resolve({ data: null, error: { message: `rpc inconnue ${nom}` } });
    },
    from(table: string) {
      const filtres: Record<string, unknown> = {};
      const b = {
        select: () => b,
        eq: (c: string, v: unknown) => {
          filtres[c] = v;
          return b;
        },
        maybeSingle: () => {
          if (table !== "majordhome_contract_mensualisations") return Promise.resolve({ data: null, error: { message: table } });
          return ok(filtres.id === etat.ligne.id ? { ...etat.ligne } : null);
        },
        order: () => {
          if (table !== "majordhome_mensualisation_echeances") return Promise.resolve({ data: null, error: { message: table } });
          return ok(filtres.mensualisation_id === etat.ligne.id ? etat.echeances.map((e) => ({ ...e })).sort((a, z) => a.rang - z.rang) : []);
        },
      };
      return b;
    },
  };
  return { admin, etat };
}

function ligneEnAttente(extra: Json = {}): Json {
  return {
    id: ID, org_id: ORG, contract_id: CONTRAT, annee: 2027, etat: "en_attente_mandat", montant_annuel_centimes: 21300,
    nb_echeances: 12, jour_prelevement: 10, accord_at: "2027-01-10T09:00:00Z", accord_email: "jeanne@exemple.fr",
    gc_billing_request_id: "BRQ1", gc_mandate_id: null, gc_instalment_schedule_id: null, confirmation_sent_at: null,
    incident_code: null, incident_at: null, incident_notifie_at: null,
    ...extra,
  };
}

type Reponse = { ok: true; data: Json } | { ok: false; status: number; code: string; message: string };

/** Client GoCardless simulé : chaque méthode lit sa prochaine réponse dans une file (la dernière se répète). */
function fauxGc(files: { demande?: Reponse[]; mandat?: Reponse[]; echeancier?: Reponse[] } = {}) {
  const appels: Array<{ methode: string; args: Json }> = [];
  const lire = (file: Reponse[] | undefined, defaut: Reponse) => {
    if (!file || file.length === 0) return defaut;
    return file.length > 1 ? file.shift()! : file[0];
  };
  const gc = {
    lireDemande: (id: string) => {
      appels.push({ methode: "lireDemande", args: id });
      return Promise.resolve(lire(files.demande, { ok: true, data: { status: "fulfilled", mandateId: "MD1", customerId: "CU1" } }));
    },
    lireMandat: (id: string) => {
      appels.push({ methode: "lireMandat", args: id });
      return Promise.resolve(lire(files.mandat, { ok: true, data: { status: "pending_submission", next_possible_charge_date: "2027-01-15" } }));
    },
    creerEcheancier: (p: Json) => {
      appels.push({ methode: "creerEcheancier", args: structuredClone(p) });
      return Promise.resolve(lire(files.echeancier, { ok: true, data: { id: "IS1", status: "pending" } }));
    },
  };
  return { gc: gc as unknown as GcClient, appels };
}

function fauxEnvoi(resultats: boolean[] = [true]) {
  const envois: EnvoiConfirmation[] = [];
  const envoyer = (e: EnvoiConfirmation) => {
    envois.push(e);
    return Promise.resolve(resultats.length > 1 ? resultats.shift()! : resultats[0]);
  };
  return { envoyer, envois };
}

function fauxAlerte(resultats: boolean[] = [true]) {
  const alertes: AlerteIncident[] = [];
  const envoyer = (a: AlerteIncident) => {
    alertes.push(a);
    return Promise.resolve(resultats.length > 1 ? resultats.shift()! : resultats[0]);
  };
  return { envoyer, alertes };
}

/** Journal capturé (console.error) le temps de `f`. */
async function journalDe(f: () => Promise<unknown>): Promise<string[]> {
  const lignes: string[] = [];
  const avant = console.error;
  console.error = (...a: unknown[]) => lignes.push(a.map(String).join(" "));
  try {
    await f();
  } finally {
    console.error = avant;
  }
  return lignes;
}

const MAINTENANT = () => new Date("2027-01-12T08:00:00Z");
const ecritures = (e: Etat) => e.rpcs.filter((r) => r.nom !== "mensualisation_contexte");

Deno.test("deux appels de suite : un échéancier GoCardless (clé is-<id>), une série d'échéances, un seul e-mail (Review Focus 2)", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { gc, appels } = fauxGc();
  const { envoyer, envois } = fauxEnvoi();
  const deps = { gocardless: gc, envoyerConfirmation: envoyer, maintenant: MAINTENANT };

  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "active" });
  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "active" });

  const creations = appels.filter((a) => a.methode === "creerEcheancier");
  assertEquals(creations.length, 1);
  assertEquals(creations[0].args.idempotencyKey, `is-${ID}`);
  const p = creations[0].args;
  assertEquals(p.mandateId, "MD1");
  assertEquals(p.totalCentimes, 21300);
  assertEquals(p.name, "Entretien 2027 CTR-00457");
  assertEquals(p.metadata, { mensualisation_id: ID, contract_id: CONTRAT, org_id: ORG });
  assertEquals(p.echeances.length, 12);
  assertEquals(p.echeances[0], { date: "2027-01-15", montantCentimes: 1775 });
  assertEquals(p.echeances[1], { date: "2027-02-10", montantCentimes: 1775 });
  assertEquals(p.echeances.reduce((s: number, e: Json) => s + e.montantCentimes, 0), 21300);

  assertEquals(etat.insertions, 1);
  assertEquals(etat.echeances.length, 12);
  assertEquals(envois.length, 1);
  assertEquals(envois[0].echeances.length, 12);
  assertEquals(envois[0].idempotencyKey, `mens-confirmation-${ID}`);
  assertEquals(etat.ligne.gc_instalment_schedule_id, "IS1");
  assertEquals(etat.ligne.confirmation_sent_at, "2027-01-12T08:00:00.000Z");
  // L'activation a reçu l'échéancier calculé sur le jour de Paris de l'accord et la date du mandat.
  const activer = etat.rpcs.find((r) => r.nom === "mensualisation_activer")!;
  assertEquals(activer.args.p_payload.mandate_id, "MD1");
  assertEquals(activer.args.p_payload.customer_id, "CU1");
  assertEquals(activer.args.p_payload.echeances[0], { rang: 1, date: "2027-01-15", montant_centimes: 1775 });
});

Deno.test("échéancier créé chez GoCardless mais non noté : le rejeu recrée avec la MÊME clé, un seul e-mail", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  etat.echecNoterSchedule = 1;
  const { gc, appels } = fauxGc();
  const { envoyer, envois } = fauxEnvoi();
  const deps = { gocardless: gc, envoyerConfirmation: envoyer, maintenant: MAINTENANT };

  assertEquals(await finaliser(admin, ID, deps), { ok: false, etat: "active", code: "erreur_interne" });
  assertEquals(envois.length, 0);
  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "active" });

  const creations = appels.filter((a) => a.methode === "creerEcheancier");
  assertEquals(creations.length, 2);
  assertEquals(creations.map((c) => c.args.idempotencyKey), [`is-${ID}`, `is-${ID}`]);
  assertEquals(creations[0].args.echeances, creations[1].args.echeances);
  assertEquals(etat.insertions, 1);
  assertEquals(envois.length, 1);
});

Deno.test("demande non remplie ⇒ mandat_incomplet, aucune écriture", async () => {
  for (const demande of [
    { ok: true, data: { status: "pending", mandateId: null, customerId: null } },
    { ok: true, data: { status: "fulfilled", mandateId: null, customerId: "CU1" } },
    { ok: true, data: { status: "ready_to_fulfil", mandateId: "MD1", customerId: "CU1" } },
  ] as Reponse[]) {
    const { admin, etat } = fauxAdmin(ligneEnAttente());
    const { gc, appels } = fauxGc({ demande: [demande] });
    const { envoyer, envois } = fauxEnvoi();
    assertEquals(await finaliser(admin, ID, { gocardless: gc, envoyerConfirmation: envoyer, maintenant: MAINTENANT }), {
      ok: false, etat: "en_attente_mandat", code: "mandat_incomplet",
    });
    assertEquals(ecritures(etat), []);
    assertEquals(envois.length, 0);
    assertEquals(appels.filter((a) => a.methode === "creerEcheancier").length, 0);
  }
});

Deno.test("aucune demande de mandat liée ⇒ mandat_incomplet, rien n'est demandé à GoCardless", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente({ gc_billing_request_id: null }));
  const { gc, appels } = fauxGc();
  const r = await finaliser(admin, ID, { gocardless: gc, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT });
  assertEquals(r, { ok: false, etat: "en_attente_mandat", code: "mandat_incomplet" });
  assertEquals(appels, []);
  assertEquals(ecritures(etat), []);
});

Deno.test("GoCardless injoignable en lisant la demande ou le mandat ⇒ gocardless_indisponible, aucune écriture", async () => {
  const panne: Reponse = { ok: false, status: 0, code: "reseau", message: "délai dépassé" };
  for (const files of [{ demande: [panne] }, { mandat: [panne] }]) {
    const { admin, etat } = fauxAdmin(ligneEnAttente());
    const { gc } = fauxGc(files);
    const r = await finaliser(admin, ID, { gocardless: gc, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT });
    assertEquals(r, { ok: false, etat: "en_attente_mandat", code: "gocardless_indisponible" });
    assertEquals(ecritures(etat), []);
  }
});

Deno.test("échec de creerEcheancier ⇒ gocardless_indisponible ; le rejeu reprend à la création sans réinsérer les échéances", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { gc, appels } = fauxGc({
    echeancier: [
      { ok: false, status: 503, code: "http_503", message: "indisponible" },
      { ok: true, data: { id: "IS1", status: "pending" } },
    ],
  });
  const { envoyer, envois } = fauxEnvoi();
  const deps = { gocardless: gc, envoyerConfirmation: envoyer, maintenant: MAINTENANT };

  assertEquals(await finaliser(admin, ID, deps), { ok: false, etat: "active", code: "gocardless_indisponible" });
  assertEquals(etat.ligne.etat, "active");
  assertEquals(etat.ligne.gc_instalment_schedule_id, null);
  assertEquals(envois.length, 0);
  assertEquals(etat.insertions, 1);

  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "active" });
  assertEquals(etat.insertions, 1);
  assertEquals(etat.echeances.length, 12);
  assertEquals(etat.rpcs.filter((r) => r.nom === "mensualisation_activer").length, 1);
  // La demande n'est pas relue : la ligne est déjà active.
  assertEquals(appels.filter((a) => a.methode === "lireDemande").length, 1);
  assertEquals(appels.filter((a) => a.methode === "creerEcheancier").map((a) => a.args.idempotencyKey), [`is-${ID}`, `is-${ID}`]);
  assertEquals(etat.ligne.gc_instalment_schedule_id, "IS1");
  assertEquals(envois.length, 1);
});

Deno.test("e-mail en échec : non noté, renvoyé au prochain appel ; la mensualisation reste active", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { gc, appels } = fauxGc();
  const { envoyer, envois } = fauxEnvoi([false, true]);
  const deps = { gocardless: gc, envoyerConfirmation: envoyer, maintenant: MAINTENANT };

  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "active" });
  assertEquals(etat.ligne.confirmation_sent_at, null);
  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "active" });
  assertEquals(envois.length, 2);
  assertEquals(etat.ligne.confirmation_sent_at, "2027-01-12T08:00:00.000Z");
  assertEquals(appels.filter((a) => a.methode === "creerEcheancier").length, 1);
});

Deno.test("mensualisation inconnue, abandonnée ou résiliée : rien n'est fait", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { gc, appels } = fauxGc();
  const deps = { gocardless: gc, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT };
  assertEquals(await finaliser(admin, "99999999-2222-4333-8444-555555555555", deps), { ok: false, etat: "inconnue", code: "erreur_interne" });
  for (const e of ["abandonnee", "resiliee"]) {
    etat.ligne.etat = e;
    assertEquals(await finaliser(admin, ID, deps), { ok: false, etat: e, code: "erreur_interne" });
  }
  etat.ligne.etat = "terminee";
  etat.ligne.gc_instalment_schedule_id = "IS1";
  etat.ligne.confirmation_sent_at = "2027-01-12T08:00:00.000Z";
  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "terminee" });
  assertEquals(appels, []);
  assertEquals(ecritures(etat), []);
});

Deno.test("échéancier de l'e-mail : une ligne par échéance, échappée, jointe par <br>", () => {
  assertEquals(
    echeancierHtml([{ date: "2027-01-22", montantCentimes: 1775 }, { date: "2027-02-01", montantCentimes: 123456 }]),
    "22 janvier : 17,75 €<br>1er février : 1 234,56 €",
  );
  assertEquals(echeancierHtml([]), "");
});

Deno.test("webhook et retour simultanés : les deux envois portent la MÊME clé d'idempotence (un seul e-mail chez Resend)", async () => {
  // A a activé, créé et noté l'échéancier ; A et B relisent la ligne avant que l'un ou l'autre ait noté l'envoi.
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { gc } = fauxGc();
  await finaliser(admin, ID, { gocardless: gc, envoyerConfirmation: () => Promise.resolve(false), maintenant: MAINTENANT });
  assertEquals(etat.ligne.gc_instalment_schedule_id, "IS1");
  assertEquals(etat.ligne.confirmation_sent_at, null);

  const cles: string[] = [];
  let ouvrir = () => {};
  const porte = new Promise<void>((r) => (ouvrir = r));
  const envoyer = async (e: EnvoiConfirmation) => {
    cles.push(e.idempotencyKey);
    if (cles.length === 2) ouvrir();
    await porte; // aucun des deux n'a noté l'envoi quand l'autre envoie
    return true;
  };
  const deps = { gocardless: gc, envoyerConfirmation: envoyer, maintenant: MAINTENANT };
  const [a, b] = await Promise.all([finaliser(admin, ID, deps), finaliser(admin, ID, deps)]);
  assertEquals(a, { ok: true, etat: "active" });
  assertEquals(b, { ok: true, etat: "active" });
  assertEquals(cles, [`mens-confirmation-${ID}`, `mens-confirmation-${ID}`]);
  assertEquals(etat.insertions, 1);
});

Deno.test("refus définitif de l'échéancier (4xx, validation locale) ⇒ echeancier_refuse ; panne (5xx, 429, réseau) ⇒ gocardless_indisponible", async () => {
  const cas: Array<[Reponse, string]> = [
    [{ ok: false, status: 422, code: "validation_failed", message: "charge_date" }, "echeancier_refuse"],
    [{ ok: false, status: 400, code: "invalid_api_usage", message: "x" }, "echeancier_refuse"],
    [{ ok: false, status: 0, code: "echeancier_invalide", message: "somme" }, "echeancier_refuse"],
    [{ ok: false, status: 0, code: "metadata_invalide", message: "metadata" }, "echeancier_refuse"],
    [{ ok: false, status: 503, code: "http_503", message: "x" }, "gocardless_indisponible"],
    [{ ok: false, status: 429, code: "rate_limit_exceeded", message: "x" }, "gocardless_indisponible"],
    [{ ok: false, status: 409, code: "idempotent_creation_conflict", message: "x" }, "gocardless_indisponible"],
    [{ ok: false, status: 0, code: "reseau", message: "délai dépassé" }, "gocardless_indisponible"],
    // Jeton refusé ou droits insuffisants : un réglage à corriger, pas un refus de cet échéancier.
    [{ ok: false, status: 401, code: "invalid_api_usage", message: "x" }, "gocardless_indisponible"],
    [{ ok: false, status: 403, code: "forbidden", message: "x" }, "gocardless_indisponible"],
  ];
  for (const [reponse, code] of cas) {
    const { admin, etat } = fauxAdmin(ligneEnAttente());
    const { gc } = fauxGc({ echeancier: [reponse] });
    const { envoyer, envois } = fauxEnvoi();
    const r = await finaliser(admin, ID, {
      gocardless: gc, envoyerConfirmation: envoyer, envoyerAlerte: fauxAlerte().envoyer, maintenant: MAINTENANT,
    });
    assertEquals(r, { ok: false, etat: "active", code }, JSON.stringify(reponse));
    assertEquals(etat.ligne.gc_instalment_schedule_id, null);
    assertEquals(envois.length, 0);
  }
});

Deno.test("mandat sans date de prélèvement possible ⇒ mandat_incomplet, aucune écriture", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { gc, appels } = fauxGc({ mandat: [{ ok: true, data: { status: "pending_customer_approval", next_possible_charge_date: null } }] });
  const r = await finaliser(admin, ID, { gocardless: gc, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT });
  assertEquals(r, { ok: false, etat: "en_attente_mandat", code: "mandat_incomplet" });
  assertEquals(ecritures(etat), []);
  assertEquals(appels.filter((a) => a.methode === "creerEcheancier").length, 0);
});

Deno.test("refusDefinitif : 401 et 403 ne sont pas définitifs ; le statut est journalisé", async () => {
  assertEquals(refusDefinitif({ status: 401, code: "x" }), false);
  assertEquals(refusDefinitif({ status: 403, code: "x" }), false);
  assertEquals(refusDefinitif({ status: 422, code: "validation_failed" }), true);
  for (const status of [401, 403]) {
    const { admin } = fauxAdmin(ligneEnAttente());
    const { gc } = fauxGc({ echeancier: [{ ok: false, status, code: "x", message: "x" }] });
    let r: unknown;
    const lignes = await journalDe(async () => {
      r = await finaliser(admin, ID, { gocardless: gc, envoyerConfirmation: fauxEnvoi().envoyer, maintenant: MAINTENANT });
    });
    assertEquals(r, { ok: false, etat: "active", code: "gocardless_indisponible" });
    assert(lignes.some((l) => l.includes(`HTTP ${status}`)), `statut ${status} absent du journal : ${lignes.join(" / ")}`);
  }
});

Deno.test("échéancier refusé : incident noté, UNE alerte au bureau (clé mens-incident-<id>) ; rejoué, pas de seconde alerte", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { gc } = fauxGc({ echeancier: [{ ok: false, status: 422, code: "validation_failed", message: "charge_date" }] });
  const { envoyer, alertes } = fauxAlerte();
  const deps = { gocardless: gc, envoyerConfirmation: fauxEnvoi().envoyer, envoyerAlerte: envoyer, maintenant: MAINTENANT };

  assertEquals(await finaliser(admin, ID, deps), { ok: false, etat: "active", code: "echeancier_refuse" });
  assertEquals(etat.ligne.incident_code, "echeancier_refuse");
  assertEquals(etat.ligne.incident_notifie_at, "maintenant");
  assertEquals(alertes.length, 1);
  assertEquals(alertes[0].idempotencyKey, `mens-incident-${ID}`);
  assertEquals(alertes[0].orgId, ORG);
  assertEquals(alertes[0].code, "echeancier_refuse");
  assertEquals(alertes[0].contractNumber, "CTR-00457");
  assertEquals(alertes[0].nomClient, "Jeanne Martin");
  assertEquals(alertes[0].annee, 2027);

  assertEquals(await finaliser(admin, ID, deps), { ok: false, etat: "active", code: "echeancier_refuse" });
  assertEquals(alertes.length, 1);
});

Deno.test("alerte en échec ou qui lève : le résultat ne change pas, l'alerte n'est pas notée et repart au prochain appel", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { gc } = fauxGc({ echeancier: [{ ok: false, status: 422, code: "validation_failed", message: "x" }] });
  let appels = 0;
  const envoyerAlerte = (_a: AlerteIncident) => {
    appels += 1;
    if (appels === 1) return Promise.reject(new Error("panne"));
    return Promise.resolve(appels === 3);
  };
  const deps = { gocardless: gc, envoyerConfirmation: fauxEnvoi().envoyer, envoyerAlerte, maintenant: MAINTENANT };
  for (let i = 0; i < 2; i++) {
    assertEquals(await finaliser(admin, ID, deps), { ok: false, etat: "active", code: "echeancier_refuse" });
    assertEquals(etat.ligne.incident_notifie_at, null);
  }
  assertEquals(await finaliser(admin, ID, deps), { ok: false, etat: "active", code: "echeancier_refuse" });
  assertEquals(etat.ligne.incident_notifie_at, "maintenant");
  assertEquals(appels, 3);
});

Deno.test("échéancier enfin créé : l'incident est effacé (noté avec l'échéancier)", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { gc } = fauxGc({
    echeancier: [{ ok: false, status: 422, code: "validation_failed", message: "x" }, { ok: true, data: { id: "IS1", status: "pending" } }],
  });
  const deps = { gocardless: gc, envoyerConfirmation: fauxEnvoi().envoyer, envoyerAlerte: fauxAlerte().envoyer, maintenant: MAINTENANT };
  await finaliser(admin, ID, deps);
  assertEquals(etat.ligne.incident_code, "echeancier_refuse");
  assertEquals(await finaliser(admin, ID, deps), { ok: true, etat: "active" });
  assertEquals(etat.ligne.gc_instalment_schedule_id, "IS1");
  assertEquals(etat.ligne.incident_code, null);
});

Deno.test("rejeu : première échéance enregistrée antérieure à la première date possible du mandat ⇒ jamais décalée, date_depassee", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  const { gc, appels } = fauxGc({
    mandat: [
      { ok: true, data: { status: "pending_submission", next_possible_charge_date: "2027-01-15" } },
      { ok: true, data: { status: "active", next_possible_charge_date: "2027-01-20" } },
    ],
    echeancier: [{ ok: false, status: 503, code: "http_503", message: "x" }],
  });
  const { envoyer, alertes } = fauxAlerte();
  const deps = { gocardless: gc, envoyerConfirmation: fauxEnvoi().envoyer, envoyerAlerte: envoyer, maintenant: MAINTENANT };

  assertEquals(await finaliser(admin, ID, deps), { ok: false, etat: "active", code: "gocardless_indisponible" });
  assertEquals(etat.echeances[0].date_prevue, "2027-01-15");
  assertEquals(await finaliser(admin, ID, deps), { ok: false, etat: "active", code: "echeancier_refuse" });
  // Une seule tentative de création (la première) : rien n'est envoyé avec une date dépassée.
  assertEquals(appels.filter((a) => a.methode === "creerEcheancier").length, 1);
  assertEquals(etat.ligne.incident_code, "date_depassee");
  assertEquals(alertes.length, 1);
  assertEquals(alertes[0].code, "date_depassee");
  // Les échéances enregistrées ne bougent pas.
  assertEquals(etat.echeances[0].date_prevue, "2027-01-15");
});

Deno.test("rejeu : mandat illisible au moment de vérifier la date ⇒ gocardless_indisponible, rien créé", async () => {
  const { admin } = fauxAdmin(ligneEnAttente());
  const { gc, appels } = fauxGc({
    mandat: [
      { ok: true, data: { status: "pending_submission", next_possible_charge_date: "2027-01-15" } },
      { ok: false, status: 0, code: "reseau", message: "x" },
    ],
    echeancier: [{ ok: false, status: 503, code: "http_503", message: "x" }],
  });
  const deps = { gocardless: gc, envoyerConfirmation: fauxEnvoi().envoyer, envoyerAlerte: fauxAlerte().envoyer, maintenant: MAINTENANT };
  await finaliser(admin, ID, deps);
  assertEquals(await finaliser(admin, ID, deps), { ok: false, etat: "active", code: "gocardless_indisponible" });
  assertEquals(appels.filter((a) => a.methode === "creerEcheancier").length, 1);
});

Deno.test("échéancier incohérent à l'activation : erreur_interne, incident echeancier_incoherent noté", async () => {
  const { admin, etat } = fauxAdmin(ligneEnAttente());
  etat.codeActiver = "echeancier_incoherent";
  const { gc, appels } = fauxGc();
  const { envoyer, alertes } = fauxAlerte();
  const r = await finaliser(admin, ID, { gocardless: gc, envoyerConfirmation: fauxEnvoi().envoyer, envoyerAlerte: envoyer, maintenant: MAINTENANT });
  assertEquals(r, { ok: false, etat: "en_attente_mandat", code: "erreur_interne" });
  assertEquals(etat.ligne.incident_code, "echeancier_incoherent");
  assertEquals(appels.filter((a) => a.methode === "creerEcheancier").length, 0);
  assertEquals(alertes.length, 0);
});

Deno.test("contenu de l'alerte : objet fixe, numéro, client, année et code, échappés ; aucune donnée bancaire", () => {
  const c = contenuAlerteIncident({ contractNumber: "CTR-<1>", nomClient: "Jeanne & Co", annee: 2027, code: "echeancier_refuse" });
  assertEquals(c.subject, "Mensualisation : prélèvements non programmés");
  for (const attendu of ["CTR-&lt;1&gt;", "Jeanne &amp; Co", "2027", "echeancier_refuse"]) assert(c.html.includes(attendu), attendu);
  assert(!/IBAN|BIC|mandat MD|MD1/.test(c.html));
});

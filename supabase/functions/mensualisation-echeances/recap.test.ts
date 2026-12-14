// deno test --node-modules-dir=none --allow-env --allow-read supabase/functions/mensualisation-echeances/
// recapHebdo() avec des dépendances simulées : jamais de réseau, jamais de base réelle, jamais d'e-mail réel.
import { assert, assertEquals, assertMatch, assertStringIncludes } from "jsr:@std/assert@1";
import {
  cleRecap, composerRecap, corpsAvecAVerifier, type DepsRecap, identifiantsOrganisations, type IncidentLigne, type MailRecap, recapHebdo,
  valeursRecap,
} from "./recap.ts";

const ORG = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
const ORG2 = "cccccccc-dddd-4eee-8fff-000000000000";
// Lundi 11 janvier 2027, 7 h à Paris (hiver) : semaine ISO 2027-W02.
const LUNDI_7H = "2027-01-11T06:00:00Z";
const SEMAINE = "2027-W02";

function ligne(extra: Partial<IncidentLigne> = {}): IncidentLigne {
  return {
    client: "Jeanne Martin", contrat: "CTR-00457", rang: 1, date_prevue: "2027-01-05", montant_centimes: 1775,
    etat_echeance: "echouee", etat_mensualisation: "active", depuis: "2027-01-07", reste_du_centimes: 0, ...extra,
  };
}

type Envoi = { orgId: string; mail: MailRecap; cle: string };

function simu(o: {
  orgs?: string[];
  incidents?: Record<string, IncidentLigne[]>;
  maintenant?: string;
  envoyer?: (orgId: string) => boolean | "sans_destinataire";
  orgsErreur?: boolean;
  incidentsErreur?: string[];
} = {}) {
  const envois: Envoi[] = [];
  const journal: Array<[string, Record<string, string>]> = [];
  const deps: DepsRecap = {
    organisations: () =>
      Promise.resolve(o.orgsErreur ? { data: null, error: { message: "base" } } : { data: o.orgs ?? [ORG], error: null }),
    incidents: (orgId) =>
      Promise.resolve(
        o.incidentsErreur?.includes(orgId)
          ? { data: null, error: { message: "base" } }
          : { data: structuredClone(o.incidents?.[orgId] ?? []), error: null },
      ),
    envoyer: (orgId, mail, cle) => {
      envois.push({ orgId, mail, cle });
      return Promise.resolve(o.envoyer ? o.envoyer(orgId) : true);
    },
    journal: (code, details) => journal.push([code, details]),
    maintenant: () => new Date(o.maintenant ?? LUNDI_7H),
  };
  return { deps, envois, journal };
}

Deno.test("aucune organisation avec incident ⇒ aucun envoi, sans_incident compté", async () => {
  const s = simu({ orgs: [ORG, ORG2] });
  const b = await recapHebdo(s.deps);
  assertEquals(s.envois.length, 0);
  assertEquals(
    [b.ok, b.organisations, b.envoyes, b.sans_incident, b.sans_destinataire],
    [true, 2, 0, 2, 0],
  );
});

Deno.test("une organisation, deux nouveaux et un ancien ⇒ un envoi, objet et clé attendus, jamais payment_intent", async () => {
  const s = simu({
    incidents: {
      [ORG]: [
        ligne({ depuis: "2027-01-07" }),
        ligne({ client: "Paul Durand", contrat: "CTR-00312", rang: 3, date_prevue: "2027-01-10", etat_echeance: "rejetee", depuis: "2027-01-09" }),
        ligne({ client: "Anne Petit", contrat: "CTR-00100", rang: 2, date_prevue: "2026-12-05", depuis: "2026-12-20", etat_echeance: "echouee" }),
      ],
    },
  });
  const b = await recapHebdo(s.deps);
  assertEquals([b.ok, b.organisations, b.envoyes, b.sans_incident, b.sans_destinataire], [true, 1, 1, 0, 0]);
  assertEquals(s.envois.length, 1);
  const { orgId, mail, cle } = s.envois[0];
  assertEquals(orgId, ORG);
  assertEquals(mail.objet, "Mensualisation : 2 incidents cette semaine, 1 toujours ouvert");
  assertEquals(cle, `mens-recap-${ORG}-${SEMAINE}`);
  assertStringIncludes(mail.nouveauxHtml, "Nouveaux cette semaine (2)");
  assertStringIncludes(mail.ouvertsHtml, "Toujours ouverts (1)");
  assertStringIncludes(mail.nouveauxHtml, "Contesté par le client");
  assertStringIncludes(mail.ouvertsHtml, "Anne Petit");
  const tout = JSON.stringify({ mail, cle, journal: s.journal });
  assert(!tout.includes("payment_intent"));
});

Deno.test("deux appels la même semaine ⇒ même clé d'idempotence ; la semaine suivante ⇒ autre clé", async () => {
  const inc = { [ORG]: [ligne()] };
  const a = simu({ incidents: inc });
  const b = simu({ incidents: inc, maintenant: "2027-01-11T06:30:00Z" });
  const c = simu({ incidents: inc, maintenant: "2027-01-18T06:00:00Z" });
  await recapHebdo(a.deps);
  await recapHebdo(b.deps);
  await recapHebdo(c.deps);
  assertEquals(a.envois[0].cle, b.envois[0].cle);
  assertEquals(c.envois[0].cle, `mens-recap-${ORG}-2027-W03`);
});

Deno.test("organisation sans adresse ⇒ sans_destinataire compté et journalisé, ni envoi compté ni erreur", async () => {
  const s = simu({
    orgs: [ORG, ORG2],
    incidents: { [ORG]: [ligne()], [ORG2]: [ligne()] },
    envoyer: (org) => (org === ORG ? "sans_destinataire" : true),
  });
  const b = await recapHebdo(s.deps);
  assertEquals([b.ok, b.envoyes, b.sans_destinataire], [true, 1, 1]);
  assertEquals(s.journal, [["recap_sans_destinataire", { org_id: ORG }]]);
});

Deno.test("envoi en échec ⇒ ok: false, l'organisation suivante est quand même servie", async () => {
  const s = simu({
    orgs: [ORG, ORG2],
    incidents: { [ORG]: [ligne()], [ORG2]: [ligne()] },
    envoyer: (org) => org !== ORG,
  });
  const b = await recapHebdo(s.deps);
  assertEquals([b.ok, b.envoyes, b.erreurs], [false, 1, 1]);
  assertEquals(s.envois.length, 2);
});

Deno.test("lecture des organisations ou des incidents en erreur ⇒ ok: false, jamais d'envoi à l'aveugle", async () => {
  const a = simu({ orgsErreur: true });
  const ra = await recapHebdo(a.deps);
  assertEquals([ra.ok, ra.organisations, ra.envoyes], [false, 0, 0]);
  const b = simu({ orgs: [ORG, ORG2], incidents: { [ORG2]: [ligne()] }, incidentsErreur: [ORG] });
  const rb = await recapHebdo(b.deps);
  assertEquals([rb.ok, rb.envoyes, rb.erreurs], [false, 1, 1]);
  assertEquals(b.envois.map((e) => e.orgId), [ORG2]);
});

Deno.test("heure : hors 7 h de Paris rien n'est lu ni envoyé ; force passe outre, et la clé change à chaque minute", async () => {
  const inc = { [ORG]: [ligne()] };
  // Lundi 11 janvier 2027, 6 h UTC = 7 h Paris (ouvert) ; 5 h UTC = 6 h Paris (fermé).
  const ferme = simu({ incidents: inc, maintenant: "2027-01-11T05:00:00Z" });
  const rf = await recapHebdo(ferme.deps);
  assertEquals([rf.ok, rf.ouvert, rf.organisations, rf.envoyes, ferme.envois.length], [true, false, 0, 0, 0]);
  // Été : lundi 12 juillet 2027, 5 h UTC = 7 h Paris.
  const ete = simu({ incidents: inc, maintenant: "2027-07-12T05:00:00Z" });
  assertEquals((await recapHebdo(ete.deps)).envoyes, 1);
  // Forcé (recette à la main) : part hors horaire, avec une clé distincte de celle de la semaine.
  const force = simu({ incidents: inc, maintenant: "2027-01-12T10:07:42Z" });
  const rforce = await recapHebdo(force.deps, { force: true });
  assertEquals([rforce.ouvert, rforce.envoyes], [true, 1]);
  assertEquals(force.envois[0].cle, `mens-recap-${ORG}-${SEMAINE}-force-2027-01-12T10:07`);
  assertEquals(cleRecap(ORG, "2027-01-12", new Date("2027-01-12T10:08:00Z"), true), `mens-recap-${ORG}-${SEMAINE}-force-2027-01-12T10:08`);
  assertEquals(cleRecap(ORG, "2027-01-12", new Date("2027-01-12T10:08:00Z"), false), `mens-recap-${ORG}-${SEMAINE}`);
});

Deno.test("motifs : liste fermée, jamais un code du prestataire de paiement ; échéance neuve ou à jour ignorée", () => {
  const r = composerRecap([
    ligne({ etat_echeance: "echouee" }),
    ligne({ etat_echeance: "rejetee" }),
    ligne({ etat_echeance: "prevue", date_prevue: "2027-01-05", depuis: "2027-01-05" }), // 6 jours de retard
    ligne({ etat_echeance: null, etat_mensualisation: "resiliee", rang: null, date_prevue: null, montant_centimes: null, reste_du_centimes: 15000, depuis: "2027-01-08" }),
    // Pas d'incident : prévue il y a un jour, mandat retiré sans reste dû.
    ligne({ etat_echeance: "prevue", date_prevue: "2027-01-10", depuis: "2027-01-10" }),
    ligne({ etat_echeance: null, etat_mensualisation: "resiliee", reste_du_centimes: 0 }),
  ], "2027-01-11")!;
  assertEquals(r.nombre, 4);
  const html = r.nouveauxHtml + r.ouvertsHtml;
  for (const m of ["Prélèvement refusé", "Contesté par le client", "En retard", "Mandat retiré"]) assertStringIncludes(html, m);
  assertStringIncludes(html, "Reste dû : 150,00");
  assertEquals(composerRecap([ligne({ etat_echeance: "prevue", date_prevue: "2027-01-10", depuis: "2027-01-10" })], "2027-01-11"), null);
});

Deno.test("ligne : client · contrat, échéance (mois, montant), motif ; tout texte de la base est échappé", () => {
  const r = composerRecap([
    ligne({ client: "<b>Jeanne</b> & Fils", contrat: "CTR-<1>", montant_centimes: 1775, date_prevue: "2027-01-05" }),
  ], "2027-01-11")!;
  assertStringIncludes(r.nouveauxHtml, "&lt;b&gt;Jeanne&lt;/b&gt; &amp; Fils · CTR-&lt;1&gt;");
  assert(!r.nouveauxHtml.includes("<b>"));
  assertMatch(r.nouveauxHtml, /échéance de janvier \(17,75\s€\)/);
  assertStringIncludes(r.nouveauxHtml, "Prélèvement refusé");
});

Deno.test("plus de 50 lignes dans une section ⇒ 50 lignes puis « et N autres »", () => {
  const lignes = Array.from({ length: 53 }, (_, i) => ligne({ client: `Client ${String(i).padStart(2, "0")}`, depuis: "2027-01-08" }));
  const r = composerRecap(lignes, "2027-01-11")!;
  assertEquals((r.nouveauxHtml.match(/<li/g) ?? []).length, 50);
  assertStringIncludes(r.nouveauxHtml, "et 3 autres");
  assertStringIncludes(r.nouveauxHtml, "Nouveaux cette semaine (53)");
  const un = composerRecap(Array.from({ length: 51 }, () => ligne({ depuis: "2026-12-01" })), "2027-01-11")!;
  assertStringIncludes(un.ouvertsHtml, "et 1 autre");
  assert(!un.ouvertsHtml.includes("1 autres"));
});

Deno.test("sections : une section vide n'écrit rien ; l'objet suit les comptes", () => {
  const r = composerRecap([ligne({ depuis: "2026-12-01" })], "2027-01-11")!;
  assertEquals(r.nouveauxHtml, "");
  assertEquals(r.objet, "Mensualisation : aucun nouvel incident, 1 toujours ouvert");
});

Deno.test("anciens repères d'un texte enregistré : {{NOMBRE}} et {{LIGNES}} sont aussi remplis, rien de brut ne part", () => {
  const r = composerRecap([ligne(), ligne({ client: "Paul", depuis: "2026-12-01" })], "2027-01-11")!;
  const v = valeursRecap(r);
  assertEquals(Object.keys(v).sort(), ["{{A_VERIFIER}}", "{{LIGNES}}", "{{NOMBRE}}", "{{NOUVEAUX}}", "{{OBJET}}", "{{OUVERTS}}"]);
  assertEquals(v["{{NOMBRE}}"], "2");
  assertStringIncludes(v["{{LIGNES}}"], "Jeanne Martin");
  assertStringIncludes(v["{{LIGNES}}"], "Paul");
  assertEquals(v["{{OBJET}}"], r.objet);
  assert(!/\{\{/.test(Object.values(v).join("")));
});

// ── Les signaux de l'ancienne alerte : section « À vérifier », motifs ajoutés ──

const AUJOURDHUI = "2027-01-11";

Deno.test("Prélèvement en double : section À vérifier, jamais aussi « En retard »", () => {
  const r = composerRecap([
    ligne({ etat_echeance: "prevue", date_prevue: "2026-12-20", depuis: "2027-01-08", double_prelevement: true }),
  ], AUJOURDHUI)!;
  assertEquals(r.nombre, 1);
  assertStringIncludes(r.aVerifierHtml, "À vérifier (1)");
  assertStringIncludes(r.aVerifierHtml, "Prélèvement en double");
  assertStringIncludes(r.aVerifierHtml, "à vérifier, et à rembourser l’un des deux si cela se confirme");
  assert(!(r.nouveauxHtml + r.ouvertsHtml + r.aVerifierHtml).includes("En retard"));
  assertEquals([r.nouveauxHtml, r.ouvertsHtml], ["", ""]);
});

Deno.test("Sans nouvelle de la banque : échéance soumise, section À vérifier", () => {
  const r = composerRecap([ligne({ etat_echeance: "soumise", depuis: "2027-01-02" })], AUJOURDHUI)!;
  assertStringIncludes(r.aVerifierHtml, "Sans nouvelle de la banque");
  assertStringIncludes(r.aVerifierHtml, "plus de 14 jours");
  assertEquals(r.objet, "Mensualisation : 1 point à vérifier");
});

Deno.test("Contrat clos : dès le premier jour, à la place de « En retard », dans Nouveaux", () => {
  const r = composerRecap([
    ligne({ etat_echeance: "prevue", date_prevue: "2027-01-11", depuis: "2027-01-11", contrat_clos: true }),
  ], AUJOURDHUI)!;
  assertStringIncludes(r.nouveauxHtml, "Contrat clos : prélèvement suspendu, à régler avec le client");
  assert(!r.nouveauxHtml.includes("En retard"));
  assertEquals(r.aVerifierHtml, "");
});

Deno.test("En retard : au-delà de 10 jours, la ligne dit qu'elle n'est plus prélevée automatiquement", () => {
  const dix = composerRecap([ligne({ etat_echeance: "prevue", date_prevue: "2027-01-01", depuis: "2027-01-04" })], AUJOURDHUI)!;
  assertStringIncludes(dix.ouvertsHtml + dix.nouveauxHtml, "En retard");
  assert(!(dix.ouvertsHtml + dix.nouveauxHtml).includes("plus prélevée"));
  const douze = composerRecap([ligne({ etat_echeance: "prevue", date_prevue: "2026-12-30", depuis: "2027-01-02" })], AUJOURDHUI)!;
  assertStringIncludes(douze.ouvertsHtml + douze.nouveauxHtml, "En retard, n’est plus prélevée automatiquement");
});

Deno.test("En retard : classé « nouveau » selon date prévue + 3 jours (le jour où c'est devenu un incident)", () => {
  // Prévue le 4 janvier : incident dès le 7 ⇒ nouveau le lundi 11, même si `depuis` (date prévue) est ancien.
  const a = composerRecap([ligne({ etat_echeance: "prevue", date_prevue: "2027-01-04", depuis: "2027-01-04" })], AUJOURDHUI)!;
  assertStringIncludes(a.nouveauxHtml, "Nouveaux cette semaine (1)");
  // Prévue le 28 décembre : incident dès le 31, plus de 7 jours ⇒ toujours ouvert.
  const b = composerRecap([ligne({ etat_echeance: "prevue", date_prevue: "2026-12-28", depuis: "2026-12-28" })], AUJOURDHUI)!;
  assertStringIncludes(b.ouvertsHtml, "Toujours ouverts (1)");
  // Prévue le 6 janvier et la veille du 7 : retard de 5 jours mais incident depuis le 9 ⇒ nouveau (une échéance prévue le
  // 1er janvier, elle, est incident depuis le 4 : encore nouvelle ; celle du 30 décembre l'est depuis le 2 : ouverte).
  const c = composerRecap([ligne({ etat_echeance: "prevue", date_prevue: "2026-12-30", depuis: "2026-12-30" })], AUJOURDHUI)!;
  assertStringIncludes(c.nouveauxHtml + c.ouvertsHtml, "(1)");
});

Deno.test("Paiement à vérifier : ligne sans référence, listée 35 jours puis retirée", () => {
  const pav = (depuis: string) => ligne({
    etat_echeance: "annulee", etat_mensualisation: "resiliee", depuis, paiement_a_verifier: true, reste_du_centimes: 0,
  });
  const r = composerRecap([pav("2027-01-08")], AUJOURDHUI)!;
  assertStringIncludes(r.aVerifierHtml, "Jeanne Martin · CTR-00457");
  assertMatch(r.aVerifierHtml, /échéance de janvier \(17,75\s€\)/);
  assertStringIncludes(r.aVerifierHtml, "Paiement à vérifier : un prélèvement est parti sur une échéance close : à vérifier et à rembourser si besoin");
  assert(!/pi_|payment_intent/.test(JSON.stringify(r)));
  // Jour 35 inclus ; jour 36 : retiré.
  assertEquals(composerRecap([pav("2026-12-07")], AUJOURDHUI)?.nombre, 1); // 35 jours
  assertEquals(composerRecap([pav("2026-12-06")], AUJOURDHUI), null); // 36 jours
});

Deno.test("trois sections dans l'ordre À vérifier, Nouveaux, Toujours ouverts ; objet à trois comptes ; envoi dès qu'une est non vide", async () => {
  const lignes = [
    ligne({ etat_echeance: "soumise", depuis: "2027-01-02" }),
    ligne({ client: "Paul", depuis: "2027-01-09" }),
    ligne({ client: "Anne", depuis: "2026-12-01" }),
    ligne({ client: "Luc", depuis: "2026-12-02" }),
  ];
  const r = composerRecap(lignes, AUJOURDHUI)!;
  assertEquals(r.objet, "Mensualisation : 1 point à vérifier, 1 incident cette semaine, 2 toujours ouverts");
  const v = valeursRecap(r);
  const corps = v["{{A_VERIFIER}}"] + v["{{NOUVEAUX}}"] + v["{{OUVERTS}}"];
  const ordre = ["À vérifier (1)", "Nouveaux cette semaine (1)", "Toujours ouverts (2)"].map((t) => corps.indexOf(t));
  assertEquals([...ordre].sort((a, b) => a - b), ordre);
  assert(ordre.every((i) => i >= 0));
  assertEquals(Object.keys(v).sort(), ["{{A_VERIFIER}}", "{{LIGNES}}", "{{NOMBRE}}", "{{NOUVEAUX}}", "{{OBJET}}", "{{OUVERTS}}"]);
  assertEquals(v["{{NOMBRE}}"], "4");
  assertStringIncludes(v["{{LIGNES}}"], "Sans nouvelle de la banque");
  // Seule la section À vérifier non vide : un envoi part quand même.
  const s = simu({ incidents: { [ORG]: [ligne({ etat_echeance: "soumise", depuis: "2027-01-02" })] } });
  const b = await recapHebdo(s.deps);
  assertEquals([b.envoyes, b.sans_incident], [1, 0]);
});

Deno.test("texte enregistré sans {{A_VERIFIER}} : la section est ajoutée avant {{NOUVEAUX}} ; avec {{LIGNES}} ou déjà présente : inchangé", () => {
  assertEquals(corpsAvecAVerifier("<p>x</p>{{NOUVEAUX}}{{OUVERTS}}"), "<p>x</p>{{A_VERIFIER}}{{NOUVEAUX}}{{OUVERTS}}");
  assertEquals(corpsAvecAVerifier("<p>x</p>"), "{{A_VERIFIER}}<p>x</p>");
  assertEquals(corpsAvecAVerifier("{{A_VERIFIER}}{{NOUVEAUX}}"), "{{A_VERIFIER}}{{NOUVEAUX}}");
  assertEquals(corpsAvecAVerifier("<div>{{LIGNES}}</div>"), "<div>{{LIGNES}}</div>");
});

Deno.test("hors lundi : un appel non forcé à 7 h de Paris ne fait rien ; forcé, il envoie", async () => {
  const inc = { [ORG]: [ligne()] };
  const mardi = simu({ incidents: inc, maintenant: "2027-01-12T06:00:00Z" });
  const r = await recapHebdo(mardi.deps);
  assertEquals([r.ouvert, r.organisations, mardi.envois.length], [false, 0, 0]);
  const force = simu({ incidents: inc, maintenant: "2027-01-12T06:00:00Z" });
  assertEquals((await recapHebdo(force.deps, { force: true })).envoyes, 1);
});

Deno.test("identifiantsOrganisations : tableau de chaînes dédoublonné ; autre chose qu'un tableau ⇒ null (jamais « aucune organisation »)", () => {
  assertEquals(identifiantsOrganisations([ORG, ORG2, ORG, "", 3, null]), [ORG, ORG2]);
  assertEquals(identifiantsOrganisations([]), []);
  for (const x of [null, undefined, "x", { a: 1 }, 7]) assertEquals(identifiantsOrganisations(x), null);
});

Deno.test("organisation dont Stripe est coupé mais qui a un incident en cours : récapitulatif envoyé ; sans incident : rien", async () => {
  // La liste vient de mensualisation_organisations (toute organisation ayant des mensualisations), pas de l'interrupteur Stripe :
  // ORG a coupé Stripe, ORG2 aussi mais n'a rien à signaler.
  const s = simu({
    orgs: identifiantsOrganisations([ORG, ORG2])!,
    incidents: { [ORG]: [ligne({ etat_echeance: "rejetee", depuis: "2027-01-09" })] },
  });
  const b = await recapHebdo(s.deps);
  assertEquals([b.ok, b.organisations, b.envoyes, b.sans_incident], [true, 2, 1, 1]);
  assertEquals(s.envois.map((x) => x.orgId), [ORG]);
  assertEquals(s.envois[0].cle, `mens-recap-${ORG}-${SEMAINE}`);
});

// supabase/functions/pennylane-quotes-sweep/prolongation.ts
// Un devis ouvert n'expire jamais : quand son échéance est atteinte, elle est repoussée dans Pennylane.
// Un devis expiré ne peut plus y être accepté ni refusé sans rallonger sa date à la main.
//
// La base décide (migration 20270109_1) : réglage de l'entreprise, devis concernés, nouvelle date. Ce fichier envoie,
// contrôle la réponse et note le résultat. Il ne calcule aucune date.
// Appelé après la mise à jour de la copie locale : un échec ici n'empêche ni ne défait rien de ce qui précède.
// Plan : docs/superpowers/plans/2027-01-01-devis-sans-expiration.md

import { getAdminClient, sanitizeError } from "../_shared/auth.ts";

export const DEVIS_PAR_PASSAGE = 40;
// 3 envois par seconde, 18 au plus sur 5 secondes glissantes. Pennylane en accepte 25, partagés avec le reste d'Arpet :
// la lecture de la liste juste avant, les autres crons, les écrans ouverts.
export const PAR_GROUPE = 3;
export const PAUSE_MS = 1_000;
export const BUDGET_MS = 40_000; // borné aussi par l'échéance de l'appel entier (index.ts)

/** Seule écriture permise ici : la nouvelle date d'un devis. */
type EnvoiEcheance = (devisId: number, echeance: string) => Promise<{ status: number; data: unknown }>;

interface Reservation {
  prolongation_id: number;
  devis_pl_id: number;
  echeance_avant: string | null;
  echeance_visee: string;
  montant_ht: number | string | null;
}

interface Note { id: number; resultat: "prolonge" | "echec" | "rendu"; raison?: string; statut_apres?: string }

type Arret = "limite_debit" | "cle_refusee" | "montant_different" | "reponse_illisible" | "temps_ecoule" | "journal_illisible";

interface Verdict {
  /** Absente quand on ignore si Pennylane a pris la date : la réservation reste ouverte, la base tranche une heure après. */
  note?: Omit<Note, "id">;
  /** Motif d'arrêt du passage : les devis suivants ne partent pas. */
  arret?: Arret;
}

export interface ResultatProlongation {
  reserves: number;
  prolonges: number;
  echecs: { id: number; raison: string }[];
  rendus: number;
  sans_reponse: number;
  arret: Arret | null;
  duree_ms: number;
}

const ECART_TOLERE = 0.005; // moins d'un centime

/** Message de Pennylane, court et sur une ligne. */
function detail(data: unknown): string {
  const brut = data && typeof data === "object" ? (data as { error?: unknown; message?: unknown }) : {};
  const texte = typeof data === "string" ? data : brut.error ?? brut.message ?? "";
  return (typeof texte === "string" ? texte : JSON.stringify(texte)).replace(/\s+/g, " ").trim().slice(0, 200);
}

/** Ce que vaut une réponse de Pennylane. Fonction pure. */
export function juger(r: Reservation, reponse: { status: number; data: unknown }): Verdict {
  const { status, data } = reponse;
  if (status === 429) return { note: { resultat: "rendu" }, arret: "limite_debit" };
  if (status === 401 || status === 403) return { note: { resultat: "echec", raison: `http_${status}` }, arret: "cle_refusee" };
  if (status < 200 || status >= 300) {
    const message = detail(data);
    return { note: { resultat: "echec", raison: message ? `http_${status} : ${message}` : `http_${status}` } };
  }

  // Pennylane renvoie le devis entier, à la racine. Sans date ou sans montant lisible, le contrôle est impossible :
  // on s'arrête plutôt que de continuer sans vérifier.
  const devis = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const statut_apres = typeof devis.status === "string" ? devis.status : undefined;
  const montantLu = devis.currency_amount_before_tax;
  const montant = montantLu === null || montantLu === undefined || montantLu === "" ? NaN : Number(montantLu);
  if (typeof devis.deadline !== "string" || !Number.isFinite(montant)) {
    return { note: { resultat: "echec", raison: "reponse_illisible", statut_apres }, arret: "reponse_illisible" };
  }
  // Le montant d'abord : c'est l'écart le plus grave.
  if (r.montant_ht !== null && Math.abs(montant - Number(r.montant_ht)) > ECART_TOLERE) {
    return { note: { resultat: "echec", raison: "montant_different", statut_apres }, arret: "montant_different" };
  }
  if (devis.deadline.slice(0, 10) !== r.echeance_visee) {
    return { note: { resultat: "echec", raison: "echeance_non_prise", statut_apres } };
  }
  return { note: { resultat: "prolonge", statut_apres } };
}

export async function prolongerDevis(
  supabase: ReturnType<typeof getAdminClient>,
  orgId: string,
  envoyer: EnvoiEcheance,
  options: {
    essai?: number | null;      // limite le passage à un devis, même réglage éteint
    echeance?: number;          // heure limite de l'appel de l'edge entier (toutes organisations)
    attendre?: (ms: number) => Promise<unknown>; // remplacé dans les tests
  } = {},
): Promise<ResultatProlongation> {
  const debut = Date.now();
  const fin = Math.min(debut + BUDGET_MS, options.echeance ?? Number.POSITIVE_INFINITY);
  const attendre = options.attendre ?? ((ms: number) => new Promise((ok) => setTimeout(ok, ms)));
  const r: ResultatProlongation = {
    reserves: 0, prolonges: 0, echecs: [], rendus: 0, sans_reponse: 0, arret: null, duree_ms: 0,
  };

  // Plus de temps : ne rien réserver, le passage suivant s'en charge.
  if (Date.now() >= fin) { r.arret = "temps_ecoule"; return r; }

  const { data, error } = await supabase.rpc("pennylane_devis_prolonger_reserver", {
    p_org_id: orgId, p_limite: DEVIS_PAR_PASSAGE, p_essai: options.essai ?? null,
  });
  if (error) throw error;
  const file = [...((data ?? []) as Reservation[])];
  r.reserves = file.length;

  /** Faux si le journal n'a pas tout pris : continuer enverrait des dates sans trace du résultat. */
  const noter = async (notes: Note[]): Promise<boolean> => {
    if (notes.length === 0) return true;
    const { data: closes, error: err } = await supabase.rpc("pennylane_devis_prolonger_noter", { p_org_id: orgId, p_rows: notes });
    if (!err && Number(closes) === notes.length) return true;
    console.error("[pennylane-quotes-sweep] journal des prolongations", err ? sanitizeError(err, "noter") : `${closes} notes prises sur ${notes.length}`);
    return false;
  };

  while (file.length > 0 && r.arret === null) {
    if (Date.now() >= fin) { r.arret = "temps_ecoule"; break; }
    const depart = Date.now();
    const groupe = file.splice(0, PAR_GROUPE);

    const verdicts = await Promise.all(groupe.map(async (d): Promise<Verdict> => {
      try {
        return juger(d, await envoyer(d.devis_pl_id, d.echeance_visee));
      } catch (e) {
        // Délai dépassé ou réseau coupé : Pennylane a pu prendre la date. On ne dit ni oui ni non.
        console.warn("[pennylane-quotes-sweep] prolongation sans réponse", sanitizeError(e, "envoi"));
        return {};
      }
    }));

    const notes: Note[] = [];
    verdicts.forEach((v, i) => {
      const d = groupe[i];
      if (v.arret) r.arret = plusGrave(r.arret, v.arret);
      if (!v.note) { r.sans_reponse++; return; }
      notes.push({ id: d.prolongation_id, ...v.note });
      if (v.note.resultat === "prolonge") r.prolonges++;
      else if (v.note.resultat === "rendu") r.rendus++;
      else r.echecs.push({ id: d.devis_pl_id, raison: v.note.raison ?? "echec" });
    });
    if (!(await noter(notes))) r.arret = plusGrave(r.arret, "journal_illisible");

    if (file.length > 0 && r.arret === null) {
      const reste = PAUSE_MS - (Date.now() - depart);
      if (reste > 0) await attendre(reste);
    }
  }

  // Passage arrêté en route : les devis non envoyés sont rendus et repartiront au passage suivant.
  if (file.length > 0) {
    r.rendus += file.length;
    await noter(file.map((d) => ({ id: d.prolongation_id, resultat: "rendu" as const })));
  }

  r.duree_ms = Date.now() - debut;
  return r;
}

/** Un groupe peut donner deux motifs d'arrêt : on garde celui qu'il faut lire en premier. */
const GRAVITE: Arret[] = ["temps_ecoule", "limite_debit", "journal_illisible", "reponse_illisible", "cle_refusee", "montant_different"];
function plusGrave(a: Arret | null, b: Arret): Arret {
  return a !== null && GRAVITE.indexOf(a) >= GRAVITE.indexOf(b) ? a : b;
}

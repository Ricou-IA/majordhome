// supabase/functions/abonnement-rappels/traiter.ts
// Un passage : chaque rappel dû est réservé (une seule fois par la base), envoyé, puis libéré si l'envoi échoue pour
// repartir le lendemain. Une entreprise en erreur n'arrête pas les suivantes.
import { composerRappel } from "./textes.js";

export interface Rappel {
  org_id: string;
  type: "essai_j7" | "essai_veille" | "paiement_refuse";
  jour_vise: string;
  fermeture_le: string | null;
  destinataires: string[];
}
export interface Deps {
  appUrl: string;
  lister(): Promise<Rappel[]>;
  reserver(r: Rappel): Promise<boolean>;
  liberer(r: Rappel): Promise<void>;
  envoyer(p: { to: string[]; subject: string; html: string; cle: string }): Promise<{ ok: boolean; status: number }>;
}
export interface Rapport { org_id: string; type: string; issue: "envoye" | "a_envoyer" | "deja_pris" | "sans_destinataire" | "echec" }

export async function passer(deps: Deps, aBlanc: boolean): Promise<Rapport[]> {
  const rapports: Rapport[] = [];
  for (const r of await deps.lister()) {
    const noter = (issue: Rapport["issue"]) => rapports.push({ org_id: r.org_id, type: r.type, issue });
    if (!r.destinataires?.length) {
      console.error(`[abonnement-rappels] ${r.org_id} : aucun administrateur joignable (${r.type})`);
      noter("sans_destinataire");
      continue;
    }
    if (aBlanc) {
      noter("a_envoyer");
      continue;
    }
    let reserve = false;
    try {
      reserve = await deps.reserver(r);
      if (!reserve) {
        noter("deja_pris");
        continue;
      }
      const { subject, html } = composerRappel(r, deps.appUrl);
      const envoi = await deps.envoyer({ to: r.destinataires, subject, html, cle: `abo:${r.org_id}:${r.type}:${r.jour_vise}` });
      if (!envoi.ok) throw new Error(`envoi refusé (${envoi.status})`);
      noter("envoye");
    } catch (e) {
      console.error(`[abonnement-rappels] ${r.org_id} ${r.type} : ${e instanceof Error ? e.message : "erreur"}`);
      noter("echec");
      if (reserve) {
        try {
          await deps.liberer(r);
        } catch {
          console.error(`[abonnement-rappels] ${r.org_id} ${r.type} : rappel resté réservé, à libérer`);
        }
      }
    }
  }
  return rapports;
}

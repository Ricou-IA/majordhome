// _shared/moduleIa.ts — garde du module IA (`ia_service`) pour les edges qui appellent un modèle.
// L'offre de base n'appelle aucun modèle (Eric, 2026-12-22). À poser juste après l'authentification.
// Fermé par défaut ; une lecture en échec refuse aussi (503), jamais un passage par erreur.

import { jsonResponse, type getAdminClient } from "./auth.ts";
import { moduleActif } from "./modules.js";

export const MESSAGE_MODULE_FERME = "Cette fonction demande le module Intelligence artificielle";

/**
 * @param admin client service_role ; `orgId` déjà validée par l'authentification
 * @returns la réponse de refus, ou null quand le module est ouvert
 */
export async function refusSansModuleIa(
  req: Request,
  admin: ReturnType<typeof getAdminClient>,
  orgId: string,
): Promise<Response | null> {
  const { data, error } = await admin.schema("core").from("organizations")
    .select("settings").eq("id", orgId).maybeSingle();
  if (error) {
    console.error("[moduleIa] lecture des réglages :", error.message);
    return jsonResponse({ error: "Service indisponible, réessayez plus tard", code: "service_indisponible" }, 503, req);
  }
  if (moduleActif((data?.settings as Record<string, unknown> | null) ?? {}, "ia_service")) return null;
  return jsonResponse({ error: MESSAGE_MODULE_FERME, code: "module_ferme" }, 403, req);
}

// _shared/moduleIa.ts — garde des edges qui appellent un modèle : l'option IA (`ia_service`) ET le module amélioré
// (`FONCTIONS_IA` de modules.js, Eric 2026-12-24). Sans l'option, aucun modèle n'est appelé. À poser juste après l'authentification.
// Fermé par défaut ; une lecture en échec refuse aussi (503), jamais un passage par erreur.

import { jsonResponse, type getAdminClient } from "./auth.ts";
import { iaOuverte } from "./modules.js";

export const MESSAGE_MODULE_FERME = "Cette fonction demande l’option Intelligence artificielle et le module qu’elle améliore";

/**
 * @param admin client service_role ; `orgId` déjà validée par l'authentification
 * @param fonction clé de FONCTIONS_IA (une clé inconnue refuse)
 * @returns la réponse de refus, ou null quand la fonction est ouverte
 */
export async function refusSansModuleIa(
  req: Request,
  admin: ReturnType<typeof getAdminClient>,
  orgId: string,
  fonction: string,
): Promise<Response | null> {
  const { data, error } = await admin.schema("core").from("organizations")
    .select("settings").eq("id", orgId).maybeSingle();
  if (error) {
    console.error("[moduleIa] lecture des réglages :", error.message);
    return jsonResponse({ error: "Service indisponible, réessayez plus tard", code: "service_indisponible" }, 503, req);
  }
  if (iaOuverte((data?.settings as Record<string, unknown> | null) ?? {}, fonction)) return null;
  return jsonResponse({ error: MESSAGE_MODULE_FERME, code: "module_ferme" }, 403, req);
}

-- 20270106_1_documentation_entretiens_et_option_ia.sql
-- L'IA améliore un module, elle ne se suffit pas à elle-même (Eric, 2026-12-24) : une fonction IA demande l'option IA
-- (`ia_service`) ET le module qu'elle améliore (FONCTIONS_IA, src/lib/modules.js).
-- En base, `module_ia_ouvert` ne garde que la documentation d'appareil : classement au dépôt, mise en file du RAG,
-- rattrapage, réveil de l'ingestion. La documentation améliore Entretiens : la garde demande donc les deux.
-- Seul le corps de cette fonction change ; ses appelants (20270102_1) restent tels quels.
-- Sans Entretiens, un PDF déposé naît « autre » et se range à la main, comme sans l'option IA. À l'ouverture du module,
-- le rattrapage le reprend, à l'entreprise seulement.
-- Répétition : assert-documentation-entretiens-et-ia.sql.

CREATE OR REPLACE FUNCTION majordhome.module_ia_ouvert(p_org_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'core', 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM core.organizations o
                 WHERE o.id = p_org_id
                   AND o.settings -> 'modules' -> 'ia_service' = 'true'::jsonb
                   AND o.settings -> 'modules' -> 'entretiens' = 'true'::jsonb);
$function$;
COMMENT ON FUNCTION majordhome.module_ia_ouvert(uuid) IS 'Documentation d''appareil lue par l''IA : option IA (settings.modules.ia_service) ET module Entretiens (settings.modules.entretiens) à true pour cette organisation (core). Fermé par défaut. Même règle que iaOuverte(settings, ''documentation'') de src/lib/modules.js. Interne : appelée par des fonctions SECURITY DEFINER.';
REVOKE ALL ON FUNCTION majordhome.module_ia_ouvert(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION majordhome.module_ia_ouvert(uuid) TO service_role;

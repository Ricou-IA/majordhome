-- 20261221_5_rattrapage_entreprises.sql
-- ============================================================================
-- Création d'entreprise, lot 1 : mettre les entreprises d'avant au niveau de
-- celles que pose inscription_finaliser (20261221_3).
--
--   1. Toute entreprise de l'application (app_id = 'majordhome') sans ligne
--      majordhome.organizations la reçoit (majordhome.org_provisionner) : sans
--      elle, planning, pipeline, SAV et tournées lèvent.
--   2. « Démonstration » est marquée entreprise de test (settings.est_test = true)
--      et à l'essai. Désignée par son nom parmi les entreprises d'AVANT (celles
--      nées par inscription_finaliser portent essai_depuis et ne comptent pas) :
--      une seule ligne attendue, sinon la migration s'annule. Si une entreprise
--      de test est déjà marquée, cette étape ne fait rien.
--   3. Les autres reçoivent statut_commercial = 'client'.
--
-- Rien d'autre ne change : écritures par settings || {…}, le statut n'est posé
-- que là où la clé est absente (une entreprise née à l'essai reste à l'essai),
-- aucune ligne majordhome.organizations existante n'est touchée, aucune
-- entreprise d'un autre produit n'est touchée. Aucune ligne supprimée.
-- Jouée sans jeton : le trigger core.organizations_garde_modules laisse passer
-- (20261221_2). Rejouable : le second passage n'écrit rien.
-- Harnais : scripts/migration-rehearsal/assert-rattrapage-entreprises.sql
-- (après fixture-rattrapage-entreprises.sql).
-- ============================================================================

SET LOCAL lock_timeout = '3s';

DO $rattrapage$
DECLARE
  r   record;
  v_n int;
BEGIN
  -- 1. La ligne planning manquante
  FOR r IN
    SELECT o.id FROM core.organizations o
    WHERE o.app_id = 'majordhome'
      AND NOT EXISTS (SELECT 1 FROM majordhome.organizations m WHERE m.core_org_id = o.id)
    ORDER BY o.created_at, o.id
  LOOP
    PERFORM majordhome.org_provisionner(r.id);
  END LOOP;

  -- 2. L'entreprise de démonstration
  IF NOT EXISTS (SELECT 1 FROM core.organizations o WHERE o.app_id = 'majordhome' AND (o.settings->'est_test') = 'true'::jsonb) THEN
    SELECT count(*) INTO v_n FROM core.organizations o
    WHERE o.app_id = 'majordhome' AND o.name ILIKE 'Démonstration%' AND NOT (COALESCE(o.settings, '{}'::jsonb) ? 'essai_depuis');
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'rattrapage : une entreprise « Démonstration » attendue, % trouvée(s)', v_n;
    END IF;

    UPDATE core.organizations o
       SET settings = COALESCE(o.settings, '{}'::jsonb)
                      || '{"est_test": true}'::jsonb
                      || CASE WHEN COALESCE(o.settings, '{}'::jsonb) ? 'statut_commercial' THEN '{}'::jsonb
                              ELSE '{"statut_commercial": "essai"}'::jsonb END
     WHERE o.app_id = 'majordhome' AND o.name ILIKE 'Démonstration%' AND NOT (COALESCE(o.settings, '{}'::jsonb) ? 'essai_depuis');
  END IF;

  -- 3. Les autres : clientes
  UPDATE core.organizations o
     SET settings = COALESCE(o.settings, '{}'::jsonb) || '{"statut_commercial": "client"}'::jsonb
   WHERE o.app_id = 'majordhome'
     AND NOT (COALESCE(o.settings, '{}'::jsonb) ? 'statut_commercial');
END $rattrapage$;

-- ---------------------------------------------------------------------------
-- Contrôle : un écart annule toute la migration.
-- ---------------------------------------------------------------------------
DO $controle$
DECLARE v_sans_ligne int; v_sans_statut int; v_test int;
BEGIN
  SELECT count(*) INTO v_sans_ligne FROM core.organizations o
  WHERE o.app_id = 'majordhome' AND NOT EXISTS (SELECT 1 FROM majordhome.organizations m WHERE m.core_org_id = o.id);
  SELECT count(*) INTO v_sans_statut FROM core.organizations o
  WHERE o.app_id = 'majordhome' AND (o.settings->>'statut_commercial') IS NULL;
  SELECT count(*) INTO v_test FROM core.organizations o
  WHERE o.app_id = 'majordhome' AND (o.settings->'est_test') = 'true'::jsonb;
  IF v_sans_ligne <> 0 OR v_sans_statut <> 0 OR v_test < 1 THEN
    RAISE EXCEPTION 'rattrapage : % entreprise(s) sans ligne planning, % sans statut commercial, % entreprise(s) de test (0, 0 et au moins 1 attendus)',
      v_sans_ligne, v_sans_statut, v_test;
  END IF;
END $controle$;

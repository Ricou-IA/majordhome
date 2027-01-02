-- assert-droits-portee.sql — vérifie 20270108_1 (portée, verrou, « les siens », réglages).
-- Joue fixture-droits.sql d'abord. Chaque bloc prend la place d'une personne, puis redevient postgres.
\o /dev/null

-- A. Portées par défaut, comme avant : un commercial les siens, un responsable tout, un technicien rien sur les leads.
SELECT droits_essai.agir('kevin');
DO $$ DECLARE o uuid := droits_essai.id('A'); BEGIN
  IF majordhome.portee(o,'pipeline','view') <> 'siens' THEN RAISE EXCEPTION '(A) commercial voir leads'; END IF;
  IF majordhome.portee(o,'pipeline','edit') <> 'siens' THEN RAISE EXCEPTION '(A) commercial modifier leads'; END IF;
  IF majordhome.portee(o,'pipeline','assign') <> 'aucun' THEN RAISE EXCEPTION '(A) commercial attribuer'; END IF;
  IF majordhome.portee(o,'devis','edit') <> 'tous' THEN RAISE EXCEPTION '(A) commercial devis'; END IF;
  IF majordhome.portee(o,'inconnu','view') <> 'aucun' THEN RAISE EXCEPTION '(A) droit inconnu'; END IF;
  -- oui / non : la page s'ouvre, mais « modifier » n'est pas « modifier tout »
  IF NOT public.user_can(o,'pipeline','view') OR public.user_can(o,'pipeline','edit') THEN RAISE EXCEPTION '(A) user_can commercial'; END IF;
  -- aucun droit dans l'entreprise voisine
  IF majordhome.portee(droits_essai.id('B'),'pipeline','view') <> 'aucun' THEN RAISE EXCEPTION '(A) entreprise voisine'; END IF;
END $$;
RESET ROLE;
SELECT droits_essai.agir('tech');
DO $$ DECLARE o uuid := droits_essai.id('A'); BEGIN
  IF majordhome.portee(o,'pipeline','view') <> 'aucun' THEN RAISE EXCEPTION '(A) technicien leads'; END IF;
  IF majordhome.portee(o,'chantiers','view') <> 'tous' OR majordhome.portee(o,'chantiers','edit') <> 'aucun'
     OR majordhome.portee(o,'chantiers','receptionner') <> 'tous' THEN RAISE EXCEPTION '(A) technicien chantiers'; END IF;
  -- l'edge du PV demande encore edit_own : le technicien y passe toujours
  IF NOT public.user_can(o,'chantiers','edit_own') OR public.user_can(o,'pipeline','edit_own') THEN RAISE EXCEPTION '(A) edit_own technicien'; END IF;
END $$;
RESET ROLE;
SELECT droits_essai.agir('responsable');
DO $$ DECLARE o uuid := droits_essai.id('A'); BEGIN
  IF majordhome.portee(o,'pipeline','edit') <> 'tous' OR NOT public.user_can(o,'pipeline','edit') THEN RAISE EXCEPTION '(A) responsable'; END IF;
  IF majordhome.portee(o,'pipeline','delete') <> 'aucun' OR majordhome.portee(o,'clients','delete') <> 'aucun' THEN RAISE EXCEPTION '(A) cadenas'; END IF;
END $$;
RESET ROLE;

-- B. Administrateur : tout. Adhésion suspendue : plus rien, même administrateur.
SELECT droits_essai.agir('admin');
DO $$ BEGIN IF majordhome.portee(droits_essai.id('A'),'pipeline','delete') <> 'tous' THEN RAISE EXCEPTION '(B) admin'; END IF; END $$;
RESET ROLE;
SELECT droits_essai.agir('suspendu');
DO $$ BEGIN
  IF majordhome.portee(droits_essai.id('A'),'clients','view') <> 'aucun' THEN RAISE EXCEPTION '(B) suspendu garde des droits'; END IF;
END $$;
RESET ROLE;

-- C. Régler : administrateur seul, valeurs contrôlées, et l'ancien appel à cinq arguments marche encore.
SELECT droits_essai.agir('responsable');
SELECT droits_essai.refuse('(C) responsable règle un droit',
  format('SELECT public.org_upsert_role_permission(%L, ''commercial'', ''pipeline'', ''view'', true, ''tous'')', droits_essai.id('A')), 'org_admin_required');
SELECT droits_essai.refuse('(C) responsable remet à zéro',
  format('SELECT public.org_role_permissions_reset(%L, ''commercial'')', droits_essai.id('A')), 'org_admin_required');
RESET ROLE;
SELECT droits_essai.agir('voisin');
SELECT droits_essai.refuse('(C) administrateur d''une autre entreprise',
  format('SELECT public.org_upsert_role_permission(%L, ''commercial'', ''pipeline'', ''view'', true, ''tous'')', droits_essai.id('A')), 'org_admin_required');
RESET ROLE;
SELECT droits_essai.agir('admin');
SELECT droits_essai.refuse('(C) cadenas', format('SELECT public.org_upsert_role_permission(%L, ''commercial'', ''pipeline'', ''delete'', true)', droits_essai.id('A')), 'droit_verrouille');
SELECT droits_essai.refuse('(C) droit inconnu', format('SELECT public.org_upsert_role_permission(%L, ''commercial'', ''pipeline'', ''edit_own'', true)', droits_essai.id('A')), 'droit_inconnu');
SELECT droits_essai.refuse('(C) portée sur un droit sans propriétaire', format('SELECT public.org_upsert_role_permission(%L, ''commercial'', ''devis'', ''create'', true, ''siens'')', droits_essai.id('A')), 'portee_invalide');
-- ancien site : cocher « Voir » ne donne pas « tous » par surprise
SELECT public.org_upsert_role_permission(droits_essai.id('A'), 'commercial', 'pipeline', 'view', true);
DO $$ BEGIN
  IF (SELECT portee FROM public.majordhome_role_permissions WHERE org_id = droits_essai.id('A') AND role = 'commercial' AND resource = 'pipeline' AND action = 'view') <> 'siens'
  THEN RAISE EXCEPTION '(C) appel à cinq arguments'; END IF;
END $$;
-- le cas Cimaj : voir tous
SELECT public.org_upsert_role_permission(droits_essai.id('A'), 'commercial', 'pipeline', 'view', true, 'tous');
RESET ROLE;
SELECT droits_essai.agir('kevin');
DO $$ BEGIN IF majordhome.portee(droits_essai.id('A'),'pipeline','view') <> 'tous' THEN RAISE EXCEPTION '(C) voir tous'; END IF; END $$;
RESET ROLE;

-- D. Profil maison : ses propres réglages (20270109_1). Il ne suit pas un réglage posé ENSUITE sur le
--    profil dont il part ; sans réglage à lui, il a les droits d'origine de ce profil.
SELECT droits_essai.agir('stagiaire');
DO $$ BEGIN IF majordhome.portee(droits_essai.id('A'),'pipeline','view') <> 'siens' THEN RAISE EXCEPTION '(D) suit encore le profil dont il part'; END IF; END $$;
RESET ROLE;
SELECT droits_essai.agir('admin');
SELECT public.org_upsert_role_permission(droits_essai.id('A'), 'stagiaire', 'pipeline', 'view', false);
RESET ROLE;
SELECT droits_essai.agir('stagiaire');
DO $$ BEGIN IF majordhome.portee(droits_essai.id('A'),'pipeline','view') <> 'aucun' THEN RAISE EXCEPTION '(D) écart du profil'; END IF; END $$;
RESET ROLE;
SELECT droits_essai.agir('admin');
DO $$ BEGIN IF public.org_role_permissions_reset(droits_essai.id('A'), 'stagiaire') <> 1 THEN RAISE EXCEPTION '(D) remise à zéro du profil'; END IF; END $$;
DO $$ BEGIN IF public.org_role_permissions_reset(droits_essai.id('A'), 'commercial') <> 1 THEN RAISE EXCEPTION '(D) remise à zéro du modèle'; END IF; END $$;
RESET ROLE;

-- E. « Moi » : mes fiches (l'ancienne aussi), mes poses actives, rien des autres.
SELECT droits_essai.agir('kevin');
DO $$ DECLARE m jsonb := public.mon_perimetre(droits_essai.id('A')); BEGIN
  IF jsonb_array_length(m->'fiches') <> 2 THEN RAISE EXCEPTION '(E) fiches %', m; END IF;
  IF m->'chantiers' <> to_jsonb(ARRAY[droits_essai.id('c-pose')]) THEN RAISE EXCEPTION '(E) chantiers %', m; END IF;
  IF jsonb_array_length((public.mon_perimetre(droits_essai.id('B')))->'fiches') <> 0 THEN RAISE EXCEPTION '(E) voisin'; END IF;
END $$;
RESET ROLE;
SELECT droits_essai.agir('sansfiche');
DO $$ DECLARE m jsonb := public.mon_perimetre(droits_essai.id('A')); BEGIN
  IF m <> '{"fiches":[],"interventions":[],"chantiers":[]}'::jsonb THEN RAISE EXCEPTION '(E) sans fiche %', m; END IF;
END $$;
RESET ROLE;

-- F. Exécution fermée à anon, vue lue sous les droits de l'appelant.
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['majordhome.portee(uuid,text,text)','majordhome.role_can_sur(uuid,text,text,boolean)','public.mon_perimetre(uuid)',
    'public.org_upsert_role_permission(uuid,text,text,text,boolean,text)','public.org_role_permissions_reset(uuid,text)',
    'majordhome.mes_fiches_commerciales(uuid)','majordhome.mes_poses_au_planning(uuid)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION '(F) anon exécute %', f; END IF;
    IF NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN RAISE EXCEPTION '(F) authenticated sans %', f; END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.majordhome_role_permissions'::regclass AND 'security_invoker=true' = ANY (reloptions)) THEN
    RAISE EXCEPTION '(F) vue sans security_invoker'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub', '', false);
\echo assert-droits-portee : OK

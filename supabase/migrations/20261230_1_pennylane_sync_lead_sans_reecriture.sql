-- 20261230_1_pennylane_sync_lead_sans_reecriture.sql
-- La synchro Pennylane (cron 15 min, étape 4 de `pennylane-sync-quote-status`) réécrivait
-- l'identité de TOUS les leads portant un devis à chaque passage, même sans changement :
-- ~394 leads × 96 passages par jour. Aucune donnée abîmée (rien au journal d'audit), mais
-- `leads.updated_at` valait toujours « il y a moins d'un quart d'heure » : compteur de jours
-- des cartes bloqué à 0, liste des cartes récentes du planning (30 lignes) remplie par les
-- seuls leads que la synchro venait de toucher.
--
-- Correctif : la même écriture, seulement si une valeur change. Le reste de la fonction
-- (abstention multi-payeurs, valeur vide jamais écrite) est repris de 20260916_5 à l'identique.
--
-- Vérification après application : après un passage du cron,
--   select count(*) from majordhome.leads where updated_at > now() - interval '15 minutes';
-- doit rendre quelques lignes au plus, et non ~394.

CREATE OR REPLACE FUNCTION public.pennylane_sync_overwrite_lead_fields(p_lead_id uuid, p_org_id uuid, p_fields jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'majordhome', 'public', 'core'
AS $function$
DECLARE
  v_customers integer;
BEGIN
  -- Multi-payeurs : deux customers PL rattachés au même lead → aucun ne fait
  -- foi. On s'abstient (le tableau de bord remonte le cas via
  -- public.majordhome_lead_multi_customers) plutôt que d'osciller.
  SELECT count(DISTINCT q.pennylane_customer_id)
    INTO v_customers
    FROM majordhome.lead_pennylane_quotes q
   WHERE q.lead_id = p_lead_id
     AND q.org_id = p_org_id
     AND q.ejected_at IS NULL
     AND q.pennylane_customer_id IS NOT NULL;

  IF v_customers > 1 THEN
    RETURN;
  END IF;

  UPDATE majordhome.leads
  SET
    first_name = COALESCE(NULLIF(p_fields->>'first_name', ''), first_name),
    last_name = COALESCE(NULLIF(p_fields->>'last_name', ''), last_name),
    email = COALESCE(NULLIF(p_fields->>'email', ''), email),
    phone = COALESCE(NULLIF(p_fields->>'phone', ''), phone),
    address = COALESCE(NULLIF(p_fields->>'address', ''), address),
    postal_code = COALESCE(NULLIF(p_fields->>'postal_code', ''), postal_code),
    city = COALESCE(NULLIF(p_fields->>'city', ''), city),
    updated_at = NOW()
  WHERE id = p_lead_id AND org_id = p_org_id
    -- Une valeur vide côté Pennylane n'est jamais un changement (même règle que le SET).
    AND (
         NULLIF(p_fields->>'first_name', '')  <> COALESCE(first_name, '')
      OR NULLIF(p_fields->>'last_name', '')   <> COALESCE(last_name, '')
      OR NULLIF(p_fields->>'email', '')       <> COALESCE(email, '')
      OR NULLIF(p_fields->>'phone', '')       <> COALESCE(phone, '')
      OR NULLIF(p_fields->>'address', '')     <> COALESCE(address, '')
      OR NULLIF(p_fields->>'postal_code', '') <> COALESCE(postal_code, '')
      OR NULLIF(p_fields->>'city', '')        <> COALESCE(city, '')
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.pennylane_sync_overwrite_lead_fields(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pennylane_sync_overwrite_lead_fields(uuid, uuid, jsonb) TO service_role;

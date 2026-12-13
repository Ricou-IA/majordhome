-- essai-20261219-verrou-facture.sql
-- ============================================================================
-- Essai de la migration 20261219_1_verrou_facture.sql. À jouer APRÈS le texte de
-- la migration, dans la même transaction, puis tout est annulé : le bloc finit
-- par une exception « ESSAI_OK » (ou par le nom de l'assertion qui échoue).
-- Rien n'est donc écrit. Lignes d'essai : les deux chantiers de MOROY (Mayer),
-- l'un facturé (deux jours de pose), l'autre non.
-- ============================================================================
DO $essai$
DECLARE
  c_membre       constant uuid := '8a4907a3-f382-4707-bc38-2ff4832f873a'; -- administrateur Mayer
  c_ch_facture   constant uuid := '04109ef1-92b8-46c1-870a-cbf23e54c939';
  c_ch_libre     constant uuid := '68532828-2aee-47ca-86ee-ace1e44fe991';
  c_rdv_facture  constant uuid := 'bab62e71-7b69-4633-9101-2e603edfe276';
  c_rdv_libre    constant uuid := '0718e6e5-8a44-4fc1-9992-7ba6f698ef7f';
  v_n  int;
  v_ok boolean;
BEGIN
  -- (0) La copie de « RDV facturé » dit la même chose que la vue, sur tous les RDV.
  SELECT count(*) INTO v_n
    FROM public.majordhome_appointments a
   WHERE a.target_invoiced IS DISTINCT FROM
         majordhome.appointment_est_facture(a.intervention_id, a.appointment_type, a.chantier_id);
  IF v_n <> 0 THEN RAISE EXCEPTION 'ECHEC (0) : % RDV où la copie diverge de la vue', v_n; END IF;

  -- Prémisses des lignes d'essai.
  IF NOT EXISTS (SELECT 1 FROM public.majordhome_chantiers WHERE id = c_ch_facture AND is_invoiced AND chantier_status = 'planification')
     OR NOT EXISTS (SELECT 1 FROM public.majordhome_chantiers WHERE id = c_ch_libre AND NOT is_invoiced AND chantier_status = 'commande_recue')
     OR NOT EXISTS (SELECT 1 FROM public.majordhome_appointments WHERE id = c_rdv_facture AND target_invoiced)
     OR NOT EXISTS (SELECT 1 FROM public.majordhome_appointments WHERE id = c_rdv_libre AND NOT target_invoiced) THEN
    RAISE EXCEPTION 'ECHEC : les lignes d''essai ont changé';
  END IF;

  -- Comme un membre connecté, par les vues publiques.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', c_membre, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- (1) Chantier facturé : recul refusé.
  v_ok := false;
  BEGIN
    UPDATE public.majordhome_chantiers_write SET chantier_status = 'commande_recue' WHERE id = c_ch_facture;
  EXCEPTION WHEN raise_exception THEN v_ok := (SQLERRM = 'chantier_facture');
  END;
  IF NOT v_ok THEN RAISE EXCEPTION 'ECHEC (1) : recul d''un chantier facturé accepté'; END IF;

  -- (2) Chantier facturé : avancer reste permis.
  UPDATE public.majordhome_chantiers_write SET chantier_status = 'realise' WHERE id = c_ch_facture;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN RAISE EXCEPTION 'ECHEC (2) : avance d''un chantier facturé refusée'; END IF;

  -- (3) Chantier non facturé : recul permis.
  UPDATE public.majordhome_chantiers_write SET chantier_status = 'commande_a_faire' WHERE id = c_ch_libre;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN RAISE EXCEPTION 'ECHEC (3) : recul d''un chantier non facturé refusé'; END IF;

  -- (4) RDV facturé : date, heure, durée, annulation, suppression refusées.
  v_ok := false;
  BEGIN
    UPDATE public.majordhome_appointments SET scheduled_date = scheduled_date + 1 WHERE id = c_rdv_facture;
  EXCEPTION WHEN raise_exception THEN v_ok := (SQLERRM = 'rdv_facture');
  END;
  IF NOT v_ok THEN RAISE EXCEPTION 'ECHEC (4a) : date d''un RDV facturé changée'; END IF;

  v_ok := false;
  BEGIN
    UPDATE public.majordhome_appointments SET scheduled_start = '09:00' WHERE id = c_rdv_facture;
  EXCEPTION WHEN raise_exception THEN v_ok := (SQLERRM = 'rdv_facture');
  END;
  IF NOT v_ok THEN RAISE EXCEPTION 'ECHEC (4b) : heure d''un RDV facturé changée'; END IF;

  v_ok := false;
  BEGIN
    UPDATE public.majordhome_appointments SET duration_minutes = duration_minutes + 30 WHERE id = c_rdv_facture;
  EXCEPTION WHEN raise_exception THEN v_ok := (SQLERRM = 'rdv_facture');
  END;
  IF NOT v_ok THEN RAISE EXCEPTION 'ECHEC (4c) : durée d''un RDV facturé changée'; END IF;

  v_ok := false;
  BEGIN
    UPDATE public.majordhome_appointments SET status = 'cancelled' WHERE id = c_rdv_facture;
  EXCEPTION WHEN raise_exception THEN v_ok := (SQLERRM = 'rdv_facture');
  END;
  IF NOT v_ok THEN RAISE EXCEPTION 'ECHEC (4d) : RDV facturé annulé'; END IF;

  v_ok := false;
  BEGIN
    DELETE FROM public.majordhome_appointments WHERE id = c_rdv_facture;
  EXCEPTION WHEN raise_exception THEN v_ok := (SQLERRM = 'rdv_facture');
  END;
  IF NOT v_ok THEN RAISE EXCEPTION 'ECHEC (4e) : RDV facturé supprimé'; END IF;

  -- (5) RDV facturé : ce qui ne le déplace pas passe (note, mêmes valeurs renvoyées).
  UPDATE public.majordhome_appointments
     SET internal_notes = 'essai', scheduled_date = scheduled_date, scheduled_start = scheduled_start,
         scheduled_end = scheduled_end, duration_minutes = duration_minutes, status = status
   WHERE id = c_rdv_facture;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN RAISE EXCEPTION 'ECHEC (5) : note d''un RDV facturé refusée'; END IF;

  -- (6) RDV non facturé : il se déplace et s'annule.
  UPDATE public.majordhome_appointments SET scheduled_date = scheduled_date + 1, status = 'cancelled' WHERE id = c_rdv_libre;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN RAISE EXCEPTION 'ECHEC (6) : RDV non facturé retenu'; END IF;

  -- (7) Le serveur n'est pas retenu.
  RESET ROLE;
  UPDATE majordhome.chantiers SET chantier_status = 'commande_recue' WHERE id = c_ch_facture;
  UPDATE majordhome.appointments SET scheduled_date = scheduled_date + 1 WHERE id = c_rdv_facture;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN RAISE EXCEPTION 'ECHEC (7) : écriture du serveur retenue'; END IF;

  RAISE EXCEPTION 'ESSAI_OK : 7 assertions passées, tout est annulé';
END;
$essai$;

// src/apps/artisan/pages/settings/entretiens/MensualisationTab.jsx
// ============================================================================
// Settings → Entretiens → Mensualisation (/settings/mensualisation) : connexion GoCardless,
// offre, texte d'engagement. Défauts et sémantique : source unique `src/lib/mensualisation.js`
// (reglagesMensualisation, validerReglagesMensualisation).
// ATTENTION : org_update_settings merge au niveau 1 : on renvoie les objets `mensualisation` et
// `gocardless` COMPLETS (clés existantes + formulaire), jamais un sous-ensemble.
// Aucun secret dans `settings` : clé d'accès et secret du webhook sont écrits dans le Vault.
// ============================================================================
import { useState, useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { reglagesMensualisation, validerReglagesMensualisation, enCentimes } from '@/lib/mensualisation.js';
import { BarreEnregistrement } from '../BarreEnregistrement';
import ConnexionGoCardless from './mensualisation/ConnexionGoCardless';
import OffreMensualisation from './mensualisation/OffreMensualisation';
import TexteEngagement from './mensualisation/TexteEngagement';

function depuisSettings(settings) {
  const r = reglagesMensualisation(settings);
  const gc = settings?.gocardless || {};
  return {
    gc_enabled: gc.enabled === true,
    gc_environment: gc.environment === 'live' ? 'live' : 'sandbox',
    enabled: r.enabled,
    annee: r.annee,
    jour_prelevement: r.jourPrelevement,
    delai_premier_prelevement_jours: r.delaiPremierPrelevementJours,
    montant_annuel_minimum: r.montantAnnuelMinimumCentimes / 100,
    date_limite_adhesion: r.dateLimiteAdhesion,
    texte_engagement: r.texteEngagement,
  };
}

export default function MensualisationTab() {
  const { settings, save, isSaving, isLoading } = useOrgSettings();
  const [form, setForm] = useState(() => depuisSettings({}));
  const [initial, setInitial] = useState(() => depuisSettings({}));

  useEffect(() => {
    const picked = depuisSettings(settings);
    setForm(picked);
    setInitial(picked);
  }, [settings]);

  const { ok: isValid, erreurs } = useMemo(() => validerReglagesMensualisation(form), [form]);
  const isDirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(initial), [form, initial]);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const handleSave = async () => {
    if (!isValid) {
      toast.error('Corrigez les erreurs avant d’enregistrer.');
      return;
    }
    try {
      const mensualisation = {
        ...(settings?.mensualisation || {}),
        enabled: form.enabled,
        annee: Number(form.annee),
        jour_prelevement: Number(form.jour_prelevement),
        delai_premier_prelevement_jours: Number(form.delai_premier_prelevement_jours),
        montant_annuel_minimum: enCentimes(form.montant_annuel_minimum) / 100,
        date_limite_adhesion: form.date_limite_adhesion,
        texte_engagement: form.texte_engagement,
      };
      const gocardless = { ...(settings?.gocardless || {}), enabled: form.gc_enabled, environment: form.gc_environment };
      await save({ mensualisation, gocardless });
      toast.success('Réglages de la mensualisation enregistrés');
      setInitial(form);
    } catch (err) {
      toast.error(err.message || 'Erreur lors de l’enregistrement');
    }
  };

  if (isLoading) return <div className="card text-sm text-secondary-500">Chargement…</div>;

  return (
    <div className="card space-y-8">
      <ConnexionGoCardless form={form} set={set} />
      <OffreMensualisation form={form} set={set} erreurs={erreurs} />
      <TexteEngagement form={form} set={set} erreurs={erreurs} />
      <BarreEnregistrement
        modifie={isDirty} enCours={isSaving} onEnregistrer={handleSave}
        raison={isDirty ? (isValid ? null : 'Corrigez les champs signalés en rouge') : null}
        onAnnuler={() => setForm(initial)}
      />
    </div>
  );
}

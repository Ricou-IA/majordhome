// src/apps/artisan/pages/settings/entretiens/MensualisationTab.jsx
// ============================================================================
// Settings → Entretiens → Mensualisation (/settings/mensualisation) : connexion Stripe,
// offre, texte d'engagement. Défauts et sémantique : source unique `src/lib/mensualisation.js`
// (reglagesMensualisation, validerReglagesMensualisation, validerConnexionStripe).
// ATTENTION : org_update_settings merge au niveau 1 : on renvoie les objets `mensualisation` et
// `stripe` COMPLETS (clés existantes + formulaire), jamais un sous-ensemble.
// Aucun secret dans `settings` : clé restreinte et secret du webhook sont écrits dans le coffre.
// ============================================================================
import { useState, useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { useStripeSecrets } from '@hooks/useStripeSecrets';
import { reglagesMensualisation, validerReglagesMensualisation, validerConnexionStripe, enCentimes } from '@/lib/mensualisation.js';
import { BarreEnregistrement } from '../BarreEnregistrement';
import ConnexionStripe from './mensualisation/ConnexionStripe';
import OffreMensualisation from './mensualisation/OffreMensualisation';
import TexteEngagement from './mensualisation/TexteEngagement';

function depuisSettings(settings) {
  const r = reglagesMensualisation(settings);
  const stripe = settings?.stripe || {};
  return {
    stripe_enabled: stripe.enabled === true,
    stripe_mode: stripe.mode === 'live' ? 'live' : 'test',
    stripe_pmc: typeof stripe.payment_method_configuration === 'string' ? stripe.payment_method_configuration : '',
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
  const secrets = useStripeSecrets();
  const secretsPresents = secrets.etat?.restrictedKey?.exists === true && secrets.etat?.webhookSecret?.exists === true;
  const [form, setForm] = useState(() => depuisSettings({}));
  const [initial, setInitial] = useState(() => depuisSettings({}));

  useEffect(() => {
    const picked = depuisSettings(settings);
    setForm(picked);
    setInitial(picked);
  }, [settings]);

  const offre = useMemo(() => validerReglagesMensualisation(form), [form]);
  const connexion = useMemo(() => validerConnexionStripe({
    mode: form.stripe_mode, payment_method_configuration: form.stripe_pmc, enabled: form.stripe_enabled, secretsPresents,
  }), [form, secretsPresents]);
  const isValid = offre.ok && connexion.ok;
  const erreurs = offre.erreurs;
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
      const stripe = {
        ...(settings?.stripe || {}),
        enabled: form.stripe_enabled,
        mode: form.stripe_mode,
        payment_method_configuration: form.stripe_pmc,
      };
      await save({ mensualisation, stripe });
      toast.success('Réglages de la mensualisation enregistrés');
      setInitial(form);
    } catch (err) {
      toast.error(err.message || 'Erreur lors de l’enregistrement');
    }
  };

  if (isLoading) return <div className="card text-sm text-secondary-500">Chargement…</div>;

  return (
    <div className="card space-y-8">
      <ConnexionStripe form={form} set={set} erreurs={connexion.erreurs} secrets={secrets} />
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

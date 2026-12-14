// src/apps/artisan/pages/settings/entretiens/MensualisationTab.jsx
// ============================================================================
// Settings → Entretiens → Mensualisation (/settings/mensualisation) : connexion Stripe,
// offre, texte d'engagement. Défauts et sémantique : source unique `src/lib/mensualisation.js`
// (reglagesMensualisation, validerReglagesMensualisation, validerConnexionStripe).
// ATTENTION : org_update_settings merge au niveau 1 : on renvoie les objets `mensualisation` et
// `stripe` COMPLETS (clés existantes + formulaire), jamais un sous-ensemble.
// Aucun secret dans `settings` : clé restreinte et secret du webhook sont écrits dans le coffre ; seuls leurs modes
// (non secrets) sont notés à leur enregistrement : `stripe.secrets_mode` (préfixe de la clé restreinte) et
// `stripe.webhook_secret_mode` (mode enregistré à cet instant).
// Passage en réel : changer de mode coupe les prélèvements et efface la configuration (pmc) dans le formulaire ;
// l'activation exige clé, secret du webhook et mode concordants, et, en réel, aucune adhésion d'essai en cours ;
// enregistrer « Réel » + activés demande une confirmation explicite.
// ============================================================================
import { useState, useEffect, useMemo, useRef } from 'react';
import { toast } from 'sonner';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { useStripeSecrets } from '@hooks/useStripeSecrets';
import { useAdhesionsEssai } from '@hooks/useMensualisation';
import {
  reglagesMensualisation, validerReglagesMensualisation, validerConnexionStripe, changerModeStripe, enCentimes,
} from '@/lib/mensualisation.js';
import { CLES_STRIPE } from '@services/stripeSecrets.service';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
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
    // Texte saisi : une ligne par prestation, vide tant que l'entreprise n'a pas écrit la sienne (liste proposée).
    prestations: lignesDePrestations(settings?.mensualisation?.prestations).join('\n'),
  };
}

/** Lignes d'une liste de prestations (texte rogné, vides écartées) ; tableau ou texte, le reste donne []. */
function lignesDePrestations(valeur) {
  const brut = Array.isArray(valeur) ? valeur : typeof valeur === 'string' ? valeur.split(/\r?\n/) : [];
  return brut.filter((l) => typeof l === 'string').map((l) => l.trim()).filter(Boolean);
}

export default function MensualisationTab() {
  const { settings, save, isSaving, isLoading, relire } = useOrgSettings();
  const secrets = useStripeSecrets();
  const adhesionsEssai = useAdhesionsEssai(secrets.orgId);
  // Calculé ici seulement, passé à l'écran de connexion. Inconnu tant que l'état est en chargement ou illisible.
  const etatConnu = !secrets.isLoadingEtat && !secrets.etatError && !!secrets.etat;
  const secretsPresents = secrets.etat?.restrictedKey?.exists === true && secrets.etat?.webhookSecret?.exists === true;
  const [form, setForm] = useState(() => depuisSettings({}));
  const [initial, setInitial] = useState(() => depuisSettings({}));
  const initialRef = useRef(initial);
  const [confirmerReel, setConfirmerReel] = useState(false);
  // Enregistrement d'une clé (coffre puis `secrets_mode`) : le formulaire ne s'enregistre pas pendant ce temps, et
  // inversement, pour qu'aucune des deux écritures ne renvoie un `stripe` périmé.
  const [cleEnCours, setCleEnCours] = useState(false);
  const occupe = isSaving || cleEnCours || secrets.isDefinissant;

  // Réglages relus (après un enregistrement, y compris celui de `secrets_mode`) : le formulaire suit, sauf s'il porte
  // des modifications non enregistrées, qu'on ne perd pas.
  useEffect(() => {
    const picked = depuisSettings(settings);
    const avant = initialRef.current;
    setForm((f) => (JSON.stringify(f) === JSON.stringify(avant) ? picked : f));
    initialRef.current = picked;
    setInitial(picked);
  }, [settings]);

  const secretsMode = settings?.stripe?.secrets_mode;
  const webhookSecretMode = settings?.stripe?.webhook_secret_mode;
  const offre = useMemo(
    () => validerReglagesMensualisation({ ...form, prestations: lignesDePrestations(form.prestations) }),
    [form],
  );
  const connexion = useMemo(() => validerConnexionStripe({
    mode: form.stripe_mode, payment_method_configuration: form.stripe_pmc, enabled: form.stripe_enabled,
    secretsPresents, secrets_mode: secretsMode, webhook_secret_mode: webhookSecretMode, adhesionsEssai: adhesionsEssai.nombre,
  }), [form, secretsPresents, secretsMode, webhookSecretMode, adhesionsEssai.nombre]);
  const isValid = offre.ok && connexion.ok;
  const erreurs = offre.erreurs;
  const isDirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(initial), [form, initial]);
  const set = (k) => (v) => setForm((f) => {
    // Changer de mode coupe les prélèvements et efface la configuration : à rallumer et ressaisir pour le nouveau mode.
    if (k === 'stripe_mode') return changerModeStripe(f, v);
    return { ...f, [k]: v };
  });

  const enregistrer = async () => {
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
        // Vide : liste vide, la liste proposée s'applique (reglagesMensualisation).
        prestations: lignesDePrestations(form.prestations),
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

  const handleSave = async () => {
    if (cleEnCours || secrets.isDefinissant) return;
    if (!isValid) {
      toast.error('Corrigez les erreurs avant d’enregistrer.');
      return;
    }
    const reelActive = form.stripe_mode === 'live' && form.stripe_enabled;
    const dejaReelActive = initial.stripe_mode === 'live' && initial.stripe_enabled;
    if (reelActive && !dejaReelActive) {
      setConfirmerReel(true);
      return;
    }
    await enregistrer();
  };

  // Secret rangé au coffre, puis son mode noté, jamais la valeur, à partir des réglages relus en base à cet instant
  // (jamais ceux du clic, qui peuvent être périmés) : clé restreinte ⇒ secrets_mode (préfixe de la clé) ; secret du
  // webhook ⇒ webhook_secret_mode (mode enregistré à cet instant, le seul pour lequel un secret s'enregistre).
  const enregistrerSecret = async (cle, valeur, modeCle) => {
    if (isSaving) throw new Error('Enregistrement des réglages en cours : réessayez dans un instant.');
    setCleEnCours(true);
    try {
      await secrets.definir(cle, valeur);
      try {
        const frais = await relire();
        const stripe = frais?.stripe || {};
        if (cle === CLES_STRIPE.webhookSecret) {
          await save({ stripe: { ...stripe, webhook_secret_mode: stripe.mode === 'live' ? 'live' : 'test' } });
        } else if (modeCle) {
          await save({ stripe: { ...stripe, secrets_mode: modeCle } });
        }
      } catch (err) {
        toast.error(`Clé enregistrée, mais son mode n’a pas pu être noté : ${err?.message || 'erreur'}. Réessayez.`);
      }
    } finally {
      setCleEnCours(false);
    }
  };

  if (isLoading) return <div className="card text-sm text-secondary-500">Chargement…</div>;

  return (
    <div className="card space-y-8">
      <ConnexionStripe
        form={form} set={set} erreurs={connexion.erreurs} secrets={secrets}
        secretsPresents={secretsPresents} etatConnu={etatConnu}
        modeEnregistre={initial.stripe_mode} onEnregistrerSecret={enregistrerSecret} occupe={occupe}
      />
      <OffreMensualisation form={form} set={set} erreurs={erreurs} />
      <TexteEngagement form={form} set={set} erreurs={erreurs} />
      <BarreEnregistrement
        modifie={isDirty} enCours={isSaving} onEnregistrer={handleSave}
        raison={!isDirty ? null
          : cleEnCours || secrets.isDefinissant ? 'Enregistrement d’une clé en cours…'
            : isValid ? null : 'Corrigez les champs signalés en rouge'}
        onAnnuler={() => setForm(initial)}
      />
      <ConfirmDialog
        open={confirmerReel}
        onOpenChange={setConfirmerReel}
        title="Activer les prélèvements réels ?"
        description="En mode réel, chaque client qui signe un mandat sera réellement prélevé sur son compte bancaire, à chaque échéance de son échéancier. Vérifiez que la clé et le secret du webhook enregistrés sont ceux du compte réel."
        confirmLabel="Activer les prélèvements réels"
        variant="default"
        loading={isSaving}
        onConfirm={async () => { await enregistrer(); setConfirmerReel(false); }}
      />
    </div>
  );
}

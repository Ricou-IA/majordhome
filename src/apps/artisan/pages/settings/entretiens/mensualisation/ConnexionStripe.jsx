// src/apps/artisan/pages/settings/entretiens/mensualisation/ConnexionStripe.jsx
// Bloc 1 : connexion à Stripe. `settings.stripe` = { enabled, mode, payment_method_configuration } et les modes (non
// secrets) des deux secrets : secrets_mode, webhook_secret_mode ;
// la clé restreinte et le secret du webhook vivent dans le coffre (ChampSecret), le formulaire n'en porte aucun
// et ne les réaffiche jamais, même en partie. Règles : cleRestreinteAdmise, secretWebhookAdmis,
// validerConnexionStripe, modeDeLaCle (src/lib/mensualisation.js). Les secrets ne s'enregistrent que pour le mode
// déjà enregistré ; l'appelant range le secret et note son mode (`secrets_mode`, `webhook_secret_mode`).
import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { CLES_STRIPE } from '@services/stripeSecrets.service';
import { cleRestreinteAdmise, secretWebhookAdmis, modeDeLaCle } from '@/lib/mensualisation.js';
import ChampSecret from './ChampSecret';
import { SECTION_TITLE, INPUT_CLASS, LABEL_CLASS, HINT_CLASS, ERROR_CLASS } from './styles';

const MODES = [{ value: 'test', label: 'Essai' }, { value: 'live', label: 'Réel' }];

/** Événements à cocher sur le point de réception, dans Stripe. */
const EVENEMENTS = [
  'checkout.session.completed',
  'checkout.session.expired',
  'payment_intent.processing',
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
  'payment_intent.canceled',
  'charge.dispute.created',
  'mandate.updated',
];

/**
 * @param {object} p
 * @param {object} p.form  stripe_enabled, stripe_mode, stripe_pmc
 * @param {(k: string) => (v: unknown) => void} p.set
 * @param {Record<string, string>} p.erreurs  de validerConnexionStripe
 * @param {ReturnType<import('@hooks/useStripeSecrets').useStripeSecrets>} p.secrets
 * @param {boolean} p.secretsPresents  les deux secrets sont au coffre (calculé par l'appelant)
 * @param {boolean} p.etatConnu  l'état des secrets est lu (ni en chargement, ni illisible)
 * @param {'test'|'live'} p.modeEnregistre  mode actuellement enregistré dans les réglages
 * @param {(cle: string, valeur: string, modeCle: 'test'|'live'|null) => Promise<void>} p.onEnregistrerSecret
 * @param {boolean} p.occupe  un enregistrement (réglages ou secret) est en cours : aucun secret ne part
 */
export default function ConnexionStripe({ form, set, erreurs, secrets, secretsPresents, etatConnu, modeEnregistre, onEnregistrerSecret, occupe }) {
  const { orgId, etat, isLoadingEtat, etatError } = secrets;
  // On peut toujours couper ; on ne peut allumer qu'avec les deux secrets.
  const interrupteurFerme = !form.stripe_enabled && !secretsPresents;
  const raison = etatError
    ? 'État des clés illisible : réessayez plus tard.'
    : isLoadingEtat ? 'Vérification des clés…' : 'Enregistrez d’abord la clé restreinte et le secret du webhook.';
  // Tant que l'état des clés n'est pas lu, on ne conclut pas à leur absence.
  const erreurActivation = etatConnu ? erreurs.enabled : null;
  // Une clé se contrôle contre le mode enregistré : changer de mode s'enregistre d'abord.
  const secretsFermes = form.stripe_mode !== modeEnregistre ? 'Enregistrez d’abord le mode choisi.' : null;

  const urlWebhook = orgId ? `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/stripe-mensualisation-webhook?org=${orgId}` : '';
  const copier = async () => {
    try { await navigator.clipboard.writeText(urlWebhook); toast.success('Adresse copiée'); }
    catch { toast.error('Copie impossible : sélectionnez le texte à la main'); }
  };

  return (
    <section>
      <h3 className={SECTION_TITLE}>Connexion Stripe</h3>
      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <span className={LABEL_CLASS}>Mode</span>
          <SegmentedControl value={form.stripe_mode} onChange={set('stripe_mode')} options={MODES} label="Mode Stripe" />
          {erreurs.mode
            ? <p className={ERROR_CLASS}>{erreurs.mode}</p>
            : <p className={HINT_CLASS}>Essai ne prélève personne. Changer de mode demande de ressaisir la clé et le secret du webhook.</p>}
          {form.stripe_mode === 'live' && (
            <p className="mt-1 text-xs font-medium text-amber-700" role="note">Mode réel : les clients seront réellement prélevés.</p>
          )}
        </div>
        <div>
          <label className="flex items-start gap-3 text-sm text-secondary-700">
            <input
              type="checkbox" checked={!!form.stripe_enabled} disabled={interrupteurFerme}
              onChange={(e) => set('stripe_enabled')(e.target.checked)} className="mt-0.5"
            />
            <span><span className="font-medium">Prélèvements activés</span></span>
          </label>
          {interrupteurFerme
            ? <p className={HINT_CLASS} role="status">{raison}</p>
            : !etatConnu && form.stripe_enabled
              ? <p className={HINT_CLASS} role="status">{raison}</p>
              : erreurActivation && <p className={ERROR_CLASS}>{erreurActivation}</p>}
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="stripe-pmc" className={LABEL_CLASS}>Identifiant de la configuration de moyens de paiement</label>
          <input
            id="stripe-pmc" type="text" value={form.stripe_pmc ?? ''} onChange={(e) => set('stripe_pmc')(e.target.value.trim())}
            placeholder="pmc_…" spellCheck={false} autoComplete="off" className={`${INPUT_CLASS} font-mono`}
            aria-invalid={erreurs.payment_method_configuration ? true : undefined}
          />
          {erreurs.payment_method_configuration && <p className={ERROR_CLASS}>{erreurs.payment_method_configuration}</p>}
          <p className={HINT_CLASS}>
            Dans Stripe : Réglages, Moyens de paiement, configuration « Mensualisation », où seul le prélèvement SEPA est activé.
            Chaque mode a la sienne : changer de mode efface cet identifiant, à ressaisir pour le nouveau mode.
          </p>
        </div>
        <div>
          <ChampSecret
            label="Clé restreinte" etat={etat?.restrictedKey} chargement={isLoadingEtat} occupe={occupe}
            valider={(v) => cleRestreinteAdmise(v, form.stripe_mode)} ferme={secretsFermes}
            onEnregistrer={(v) => onEnregistrerSecret(CLES_STRIPE.restrictedKey, v, modeDeLaCle(v))}
          />
          <p className={HINT_CLASS}>
            Droits de la clé : Clients (écriture), Sessions Checkout (écriture), SetupIntents (lecture), PaymentIntents (écriture),
            Moyens de paiement (lecture), Mandats (lecture).
          </p>
        </div>
        <ChampSecret
          label="Secret du webhook" etat={etat?.webhookSecret} chargement={isLoadingEtat} occupe={occupe}
          valider={secretWebhookAdmis} ferme={secretsFermes}
          onEnregistrer={(v) => onEnregistrerSecret(CLES_STRIPE.webhookSecret, v, null)}
        />
        <div className="sm:col-span-2">
          <label htmlFor="stripe-webhook-url" className={LABEL_CLASS}>Adresse du webhook à recopier dans Stripe</label>
          <div className="flex items-center gap-2">
            <input
              id="stripe-webhook-url" type="text" readOnly value={urlWebhook} onFocus={(e) => e.target.select()}
              className={`${INPUT_CLASS} font-mono`}
            />
            <button type="button" onClick={copier} disabled={!urlWebhook} className="btn-secondary btn-sm shrink-0 inline-flex items-center gap-1">
              <Copy className="w-4 h-4" aria-hidden="true" /> Copier
            </button>
          </div>
          <p className={HINT_CLASS}>
            Dans Stripe : Développeurs, Webhooks, ajouter une destination avec cette adresse et ces événements, puis coller
            son secret de signature ci-dessus.
          </p>
          <ul className="mt-2 grid sm:grid-cols-2 gap-x-4 gap-y-0.5 text-xs font-mono text-secondary-700">
            {EVENEMENTS.map((e) => <li key={e}>{e}</li>)}
          </ul>
        </div>
      </div>
    </section>
  );
}

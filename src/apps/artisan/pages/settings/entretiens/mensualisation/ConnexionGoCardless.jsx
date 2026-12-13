// src/apps/artisan/pages/settings/entretiens/mensualisation/ConnexionGoCardless.jsx
// Bloc 1 : connexion à GoCardless. `settings.gocardless` = { enabled, environment } seulement ;
// les secrets vivent dans le Vault (ChampSecret), le formulaire n'en porte aucun.
import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useGocardlessSecrets } from '@hooks/useGocardlessSecrets';
import { CLES_GOCARDLESS } from '@services/gocardlessSecrets.service';
import ChampSecret from './ChampSecret';
import { SECTION_TITLE, INPUT_CLASS, LABEL_CLASS, HINT_CLASS } from './styles';

const ENVIRONNEMENTS = [{ value: 'sandbox', label: 'Essai' }, { value: 'live', label: 'Réel' }];

export default function ConnexionGoCardless({ form, set }) {
  const { orgId, etat, isLoadingEtat, etatError, definir, isDefinissant } = useGocardlessSecrets();
  const secretsPresents = etat?.accessToken?.exists === true && etat?.webhookSecret?.exists === true;
  // On peut toujours couper ; on ne peut allumer qu'avec les deux secrets.
  const interrupteurFerme = !form.gc_enabled && !secretsPresents;
  const raison = etatError
    ? 'L’état des secrets est illisible : réessayez plus tard.'
    : isLoadingEtat ? 'Vérification des secrets…' : 'Enregistrez d’abord la clé d’accès et le secret du webhook.';

  const urlWebhook = orgId ? `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/gocardless-webhook?org=${orgId}` : '';
  const copier = async () => {
    try { await navigator.clipboard.writeText(urlWebhook); toast.success('Adresse copiée'); }
    catch { toast.error('Copie impossible : sélectionnez le texte à la main'); }
  };

  return (
    <section>
      <h3 className={SECTION_TITLE}>Connexion GoCardless</h3>
      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <span className={LABEL_CLASS}>Environnement</span>
          <SegmentedControl value={form.gc_environment} onChange={set('gc_environment')} options={ENVIRONNEMENTS} label="Environnement GoCardless" />
          <p className={HINT_CLASS}>« Essai » ne prélève personne. Passez en « Réel » avec les clés du compte réel.</p>
        </div>
        <div>
          <label className="flex items-start gap-3 text-sm text-secondary-700">
            <input
              type="checkbox" checked={!!form.gc_enabled} disabled={interrupteurFerme}
              onChange={(e) => set('gc_enabled')(e.target.checked)} className="mt-0.5"
            />
            <span><span className="font-medium">Prélèvements activés</span></span>
          </label>
          {interrupteurFerme && <p className={HINT_CLASS} role="status">{raison}</p>}
        </div>
        <ChampSecret
          label="Clé d’accès" etat={etat?.accessToken} chargement={isLoadingEtat} occupe={isDefinissant}
          onEnregistrer={(v) => definir(CLES_GOCARDLESS.accessToken, v)}
        />
        <ChampSecret
          label="Secret du webhook" etat={etat?.webhookSecret} chargement={isLoadingEtat} occupe={isDefinissant}
          onEnregistrer={(v) => definir(CLES_GOCARDLESS.webhookSecret, v)}
        />
        <div className="sm:col-span-2">
          <label className={LABEL_CLASS}>Adresse du webhook à recopier dans GoCardless</label>
          <div className="flex items-center gap-2">
            <input type="text" readOnly value={urlWebhook} onFocus={(e) => e.target.select()} className={`${INPUT_CLASS} font-mono`} />
            <button type="button" onClick={copier} disabled={!urlWebhook} className="btn-secondary btn-sm shrink-0 inline-flex items-center gap-1">
              <Copy className="w-4 h-4" aria-hidden="true" /> Copier
            </button>
          </div>
          <p className={HINT_CLASS}>Dans GoCardless : Développeurs, Webhooks, puis coller cette adresse et le secret choisi ci-dessus.</p>
        </div>
      </div>
    </section>
  );
}

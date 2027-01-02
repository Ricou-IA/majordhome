/**
 * MensualisationLienBouton.jsx
 * ============================================================================
 * Bouton « Copier le lien d'adhésion » de la fiche du contrat (paiement de l'entretien
 * en plusieurs fois). Visible si les prélèvements Stripe et la mensualisation sont activés, pour qui a
 * le droit « Facturation : mensualiser ». Ce qui est ouvert, la raison d'une fermeture
 * et l'état en une ligne viennent de `etatLienAdhesion` (src/lib/mensualisationLien.js).
 * Le suivi complet de la mensualisation est la tranche 2.
 * ============================================================================
 */

import { useState } from 'react';
import { Link2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@contexts/AuthContext';
import { useCanAccess } from '@hooks/usePermissions';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { useMensualisationContrat, useSignerLienMensualisation } from '@hooks/useMensualisation';
import { reglagesMensualisation } from '@/lib/mensualisation';
import { copierLien, etatLienAdhesion } from '@/lib/mensualisationLien';
import { Button } from '@/components/ui/button';

export function MensualisationLienBouton({ contract, client }) {
  const { organization } = useAuth();
  const { can } = useCanAccess();
  const orgId = organization?.id;
  const { settings } = useOrgSettings();
  const visible = can('facturation', 'mensualiser') && !!settings?.stripe?.enabled && !!settings?.mensualisation?.enabled;
  const annee = reglagesMensualisation(settings).annee;

  const { mensualisation, echeances, isLoading, error } = useMensualisationContrat({
    orgId, contractId: contract?.id, annee, enabled: visible,
  });
  const signer = useSignerLienMensualisation(orgId);
  const [copie, setCopie] = useState(false);
  // Lien obtenu mais non copié (presse-papiers refusé) : montré pour être sélectionné, jamais perdu.
  const [lienAffiche, setLienAffiche] = useState(null);

  if (!visible || !contract?.id) return null;

  const etat = etatLienAdhesion({ contrat: contract, clientEmail: client?.email, mensualisation, echeances });
  // Tant que l'état n'est pas lu, ou s'il n'a pas pu l'être, on ne propose pas un lien à l'aveugle.
  const lectureEnCours = isLoading;
  const lectureEchec = !!error;
  const occupe = signer.isPending || copie;

  const copier = async () => {
    if (occupe) return;
    setCopie(true);
    setLienAffiche(null);
    let url;
    try {
      ({ url } = await signer.mutateAsync(contract.id));
    } catch (err) {
      toast.error(`Lien non obtenu : ${err?.message || 'erreur'}`);
      setCopie(false);
      return;
    }
    const r = await copierLien(url, typeof navigator !== 'undefined' ? navigator.clipboard : undefined);
    if (r.copie) toast.success('Lien copié');
    else setLienAffiche(r.url);
    setCopie(false);
  };

  const raison = lectureEchec
    ? 'L’état de la mensualisation n’a pas pu être lu. Rechargez la page.'
    : etat.raison;
  const ferme = lectureEchec || !etat.ouvert;

  return (
    <div className="pt-4 space-y-1.5">
      <div className="flex items-center gap-3 flex-wrap">
        <Button
          type="button"
          variant="secondary"
          onClick={copier}
          disabled={ferme || lectureEnCours || occupe}
          title={ferme ? raison : 'Copier le lien à envoyer au client pour payer en plusieurs fois'}
        >
          {occupe || lectureEnCours ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
          Copier le lien d’adhésion
        </Button>
        {etat.resume && !lectureEchec && (
          <span className="text-sm text-secondary-700">{etat.resume}</span>
        )}
      </div>
      {ferme && raison && <p className="text-xs text-secondary-500">{raison}</p>}
      {lienAffiche && (
        <div className="space-y-1 max-w-xl">
          <label htmlFor={`lien-mensualisation-${contract.id}`} className="block text-xs text-secondary-600">
            Copie automatique impossible : sélectionnez le lien
          </label>
          <input
            id={`lien-mensualisation-${contract.id}`} type="text" readOnly value={lienAffiche}
            onFocus={(e) => e.target.select()}
            className="w-full rounded-md border border-secondary-300 bg-white px-3 py-1.5 text-sm text-secondary-900"
          />
        </div>
      )}
    </div>
  );
}

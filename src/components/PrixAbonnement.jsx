import { usePrixAbonnement } from '@hooks/useAbonnement';
import { Squelette } from '@/components/ui/squelette';
import { euros } from '@/lib/abonnement';

/** Prix mensuel lu dans Stripe : hors taxes, puis ce qui sera réellement prélevé. */
export default function PrixAbonnement({ className }) {
  const { data: prix, isLoading, error } = usePrixAbonnement();
  if (isLoading) return <Squelette className="h-7 w-40" />;
  if (error || !prix) return <p className="text-body-sm text-secondary-600">{error?.message}</p>;
  return (
    <div className={className}>
      <p className="font-display text-section text-secondary-900">{euros(prix.ht_centimes)} HT par mois</p>
      <p className="text-body-sm text-secondary-500">Soit {euros(prix.ttc_centimes)} TTC, par prélèvement ou carte.</p>
    </div>
  );
}

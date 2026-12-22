/**
 * ResultatAides.jsx — ce que le moteur a répondu : prime CEE modifiable, fiche, barème et conditions en entier, ou le
 * motif quand il n'y a pas de montant. MaPrimeRénov' est dite, jamais déduite.
 */

import { useEffect, useRef } from 'react';
import { Combobox } from '@/components/ui/combobox';
import { FormField, TextInput } from '../../../components/FormFields';

const dateFr = (iso) => String(iso).slice(0, 10).split('-').reverse().join('/');

/**
 * @param {{ resultat: any, montant: string, onMontant: (saisie: string) => void, depasse: boolean,
 *   delegataires: Array<{ nom: string }>, rangDelegataire: number, onDelegataire: (rang: number) => void }} p
 */
export default function ResultatAides({ resultat, montant, onMontant, depasse, delegataires, rangDelegataire, onDelegataire }) {
  const { cee, maprimerenov } = resultat;
  const cadre = useRef(null);
  // le résultat arrive sous le formulaire : on l'amène à l'écran, ses conditions se lisent avant « Ajouter au devis »
  useEffect(() => { cadre.current?.scrollIntoView({ block: 'nearest' }); }, []);

  return (
    <section ref={cadre} aria-label="Résultat du calcul" className="space-y-4 rounded-xl border border-secondary-200 bg-secondary-50 p-4">
      {cee.montant === null ? (
        <div role="status">
          <p className="text-sm font-semibold text-secondary-900">Pas de prime CEE calculée</p>
          <p className="mt-1 text-sm text-secondary-700">{cee.motif}</p>
        </div>
      ) : (
        <>
          <div role="status" className="text-sm text-secondary-700">
            <p className="font-semibold text-secondary-900">Prime CEE{cee.coup_de_pouce ? ', Coup de pouce compris' : ''}</p>
            <p>{[cee.fiche && `Fiche ${cee.fiche}`, cee.date_bareme && `barème du ${dateFr(cee.date_bareme)}`].filter(Boolean).join(', ')}</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Montant à déduire (€)">
              <TextInput value={montant} onChange={onMontant} inputMode="decimal" aria-label="Montant à déduire (€)" />
            </FormField>
            {delegataires.length > 0 && (
              <FormField label="Délégataire">
                <Combobox value={rangDelegataire} onChange={(v) => onDelegataire(Number(v))} libelle="Délégataire" options={delegataires.map((d, i) => ({ value: i, label: d.nom }))} />
              </FormField>
            )}
          </div>
          {depasse && <p role="alert" className="text-sm text-st-attente">La prime dépasse le coût des travaux du devis.</p>}
          {cee.conditions && <p className="whitespace-pre-line text-sm text-secondary-700">{cee.conditions}</p>}
        </>
      )}
      <div className="border-t border-secondary-200 pt-3 text-sm text-secondary-700">
        <p className="font-semibold text-secondary-900">MaPrimeRénov’</p>
        <p>{maprimerenov.motif ?? 'Une aide paraît possible : au client de la demander, hors du devis.'}</p>
      </div>
    </section>
  );
}

/**
 * ApercuFusion.jsx - Majord'home Artisan
 * ============================================================================
 * Second temps de la fusion : ce que la base fera, lu dans `client_merge_preview`.
 * Refus, champs des deux fiches côte à côte avec leur sort en toutes lettres, ce qui
 * suit la fiche absorbée, avertissements. Rien n'est recalculé ici.
 * ============================================================================
 */

import { AlertCircle, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LignesSquelette } from '@/components/ui/squelette';
import { casseTitre } from '@/lib/clientsAffichage';
import {
  avertissements, estPanne, libelleSort, lignesChamps, lignesTransfert, messageErreurFusion, messageRefus,
} from '@/lib/clientMerge';

function Cellule({ valeur }) {
  return <td className="px-3 py-2 align-top text-sm text-secondary-900 break-words">{valeur || <span className="text-secondary-400">Vide</span>}</td>;
}

/**
 * @param {object} props
 * @param {object | undefined} props.apercu
 * @param {boolean} props.isLoading
 * @param {Error | null} props.error
 * @param {() => void} [props.onReessayer] relit l'aperçu (après une panne)
 */
export function ApercuFusion({ apercu, isLoading, error, onReessayer }) {
  if (isLoading) return <LignesSquelette nombre={6} libelle="Lecture de l’aperçu" />;
  if (error) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-st-alerte-bg px-3 py-2">
        <p className="flex items-center gap-2 text-sm text-st-alerte">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {messageErreurFusion(error)}
        </p>
        {estPanne(error) && onReessayer && (
          <Button type="button" variant="secondary" size="sm" onClick={() => onReessayer()}>Réessayer</Button>
        )}
      </div>
    );
  }
  if (!apercu) return null;

  const refus = apercu.refus ?? [];
  const champs = lignesChamps(apercu);
  const transferts = lignesTransfert(apercu.comptes_absorbee);
  const alertes = avertissements(apercu);
  const nomReste = casseTitre(apercu.survivor?.display_name || 'Fiche qui reste');
  const nomAbsorbee = casseTitre(apercu.absorbed?.display_name || 'Fiche absorbée');

  return (
    <div className="space-y-5">
      {refus.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-st-alerte bg-st-alerte-bg px-3 py-2">
          {refus.map((code) => (
            <li key={code} className="flex items-start gap-2 text-sm text-st-alerte">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {messageRefus(code)}
            </li>
          ))}
        </ul>
      )}

      <div className="overflow-x-auto rounded-lg border border-secondary-200">
        <table className="w-full table-fixed text-left">
          <thead className="bg-secondary-50 text-xs text-secondary-600">
            <tr>
              <th scope="col" className="w-32 px-3 py-2 font-medium">Champ</th>
              <th scope="col" className="px-3 py-2 font-medium">
                Reste <span className="font-normal text-secondary-500">· {nomReste} {apercu.survivor?.client_number}</span>
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Absorbée <span className="font-normal text-secondary-500">· {nomAbsorbee} {apercu.absorbed?.client_number}</span>
              </th>
              <th scope="col" className="w-40 px-3 py-2 font-medium">Sort</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-secondary-100">
            {champs.map((l) => (
              <tr key={l.champ}>
                <th scope="row" className="px-3 py-2 align-top text-xs font-medium text-secondary-600">{l.libelle}</th>
                <Cellule valeur={l.survivant} />
                <Cellule valeur={l.absorbee} />
                <td className={`px-3 py-2 align-top text-xs ${l.sort === 'non_repris' ? 'text-st-attente' : 'text-secondary-600'}`}>
                  {libelleSort(l.sort)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="space-y-1">
        <h4 className="text-sm font-semibold text-secondary-900">Suit la fiche qui reste</h4>
        {transferts.length === 0 ? (
          <p className="text-sm text-secondary-500">La fiche absorbée ne porte rien.</p>
        ) : (
          <ul className="list-inside list-disc text-sm text-secondary-700">
            {transferts.map((t) => <li key={t.cle}>{t.libelle}</li>)}
          </ul>
        )}
      </section>

      {alertes.length > 0 && (
        <ul className="space-y-1 rounded-lg bg-st-attente-bg px-3 py-2">
          {alertes.map((a) => (
            <li key={a.code} className="flex items-start gap-2 text-sm text-st-attente">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {a.texte}
            </li>
          ))}
        </ul>
      )}

      <p className="text-sm text-secondary-600">
        La fiche absorbée sera archivée et marquée « fusionnée ». La fusion ne s’annule pas d’un clic.
      </p>
    </div>
  );
}

export default ApercuFusion;

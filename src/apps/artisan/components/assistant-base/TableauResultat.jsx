/**
 * TableauResultat.jsx — lignes rendues par une question à la base.
 * Présentation seule : colonnes par `colonnesAffichees`, cellules par `valeurAffichee`, lien de la ligne par
 * `lienDeLigne` (la page d'arrivée applique ses propres droits).
 */
import { Link } from 'react-router-dom';
import { colonnesAffichees, lienDeLigne } from '@/lib/assistant/liens';
import { valeurAffichee } from '@/lib/assistant/resultat';

/**
 * @param {Object} props
 * @param {string[]} props.colonnes
 * @param {Array<Record<string, unknown>>} props.lignes
 * @param {string} props.libelle  nom du tableau pour un lecteur d'écran (la question)
 */
export function TableauResultat({ colonnes, lignes, libelle }) {
  const visibles = colonnesAffichees(colonnes);
  if (visibles.length === 0 || !lignes?.length) return null;

  return (
    <div className="overflow-x-auto rounded-lg border border-secondary-200">
      <table className="w-full min-w-max border-collapse text-left text-body-sm" aria-label={libelle}>
        <thead>
          <tr className="border-b border-secondary-200 bg-secondary-50">
            {visibles.map((colonne) => (
              <th key={colonne} scope="col" className="whitespace-nowrap px-3 py-2 text-label text-secondary-600">
                {colonne}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lignes.map((ligne, index) => {
            const lien = lienDeLigne(ligne);
            return (
              <tr key={index} className="border-b border-secondary-100 last:border-b-0">
                {visibles.map((colonne, rang) => {
                  const valeur = valeurAffichee(ligne[colonne]);
                  return (
                    <td key={colonne} className="max-w-[28rem] truncate px-3 py-2 text-secondary-900" title={valeur}>
                      {rang === 0 && lien ? (
                        <Link to={lien} className="font-medium text-primary-600 hover:text-primary-700 hover:underline">
                          {valeur}
                        </Link>
                      ) : valeur}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default TableauResultat;

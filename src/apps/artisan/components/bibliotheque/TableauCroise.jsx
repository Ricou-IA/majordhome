/**
 * TableauCroise.jsx — tableau croisé de la bibliothèque : marques (dépliables en modèles) × types de document
 * ============================================================================
 * Présentationnel : reçoit le tableau bâti par `construireTableau` (documents DISTINCTS dans chaque case). Une case
 * à zéro affiche « — » ; une case non nulle est un bouton qui ouvre ses documents (`onCase`). `idDeCase` donne
 * l'attribut `data-case` du bouton, pour lui rendre le focus à la fermeture du panneau.
 * ============================================================================
 */

import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Tag } from '@/components/ui/tag';
import { LIBELLES_TYPE, idDeCase } from '@/lib/documents/bibliotheque';
import { modelePourQuestion } from '@/lib/documents/questionEcran';

const pluriel = (n) => `${n} document${n > 1 ? 's' : ''}`;

function Case({ nombre, cellule, description, onCase, gras = false }) {
  if (!nombre) return <td className="px-3 py-2 text-right text-secondary-300" aria-label={`Aucun document, ${description}`}>—</td>;
  return (
    <td className="px-1 py-1 text-right">
      <button
        type="button"
        data-case={idDeCase(cellule)}
        onClick={() => onCase(cellule)}
        aria-label={`${pluriel(nombre)}, ${description}`}
        className={`min-h-[36px] min-w-[36px] rounded-lg px-2 text-sm tabular-nums text-primary-700 hover:bg-primary-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${gras ? 'font-semibold' : ''}`}
      >
        {nombre}
      </button>
    </td>
  );
}

/**
 * @param {Object} props
 * @param {ReturnType<typeof import('@/lib/documents/bibliotheque').construireTableau>} props.tableau
 * @param {(cellule: { marque: string, ligne?: string, type?: string }) => void} props.onCase
 * @param {boolean} [props.toutOuvert] - toutes les marques dépliées (recherche d'un modèle, une seule marque)
 * @param {(modele: { id: string, libelle: string }) => void} [props.onDemanderSurModele] - « Demander sur ce modèle »
 *   (seulement sur une ligne qui a une fiche de modèle) ; absent : pas de bouton
 */
export function TableauCroise({ tableau, onCase, toutOuvert = false, onDemanderSurModele = null }) {
  const [ouvertes, setOuvertes] = useState(() => new Set());
  const basculer = (cle) => setOuvertes((s) => { const n = new Set(s); if (n.has(cle)) n.delete(cle); else n.add(cle); return n; });
  const { colonnes } = tableau;

  return (
    <div className="overflow-x-auto rounded-xl border border-secondary-200 bg-white">
      <table className="w-full min-w-[720px] text-sm">
        <thead>
          <tr className="border-b border-secondary-200 bg-secondary-50 text-xs font-medium text-secondary-600">
            <th scope="col" className="px-3 py-2.5 text-left">Marque et modèle</th>
            {colonnes.map((t) => <th key={t} scope="col" className="px-3 py-2.5 text-right whitespace-nowrap">{LIBELLES_TYPE[t]}</th>)}
            <th scope="col" className="px-3 py-2.5 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {tableau.marques.map((m) => {
            const ouverte = toutOuvert || ouvertes.has(m.cle);
            return [
              <tr key={m.cle || '@sans'} className="border-b border-secondary-100">
                <th scope="row" className="px-1 py-1 text-left font-medium text-secondary-900">
                  <button
                    type="button"
                    onClick={() => basculer(m.cle)}
                    aria-expanded={ouverte}
                    disabled={toutOuvert}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2 hover:bg-secondary-50 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                  >
                    {ouverte ? <ChevronDown className="h-4 w-4 text-secondary-400" aria-hidden="true" /> : <ChevronRight className="h-4 w-4 text-secondary-400" aria-hidden="true" />}
                    {m.marque}
                  </button>
                </th>
                {colonnes.map((t) => (
                  <Case key={t} nombre={m.parType[t]} cellule={{ marque: m.cle, type: t }} description={`${LIBELLES_TYPE[t]}, ${m.marque}`} onCase={onCase} gras />
                ))}
                <Case nombre={m.total} cellule={{ marque: m.cle }} description={`tous les types, ${m.marque}`} onCase={onCase} gras />
              </tr>,
              ...(ouverte ? m.lignes.map((l) => {
                const modele = onDemanderSurModele ? modelePourQuestion(m, l) : null;
                return (
                <tr key={`${m.cle}|${l.cle}`} className="border-b border-secondary-100 bg-secondary-50/40">
                  <th scope="row" className="py-2 pl-9 pr-3 text-left font-normal text-secondary-700">
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <span className={l.genre === 'modele' ? '' : 'italic text-secondary-600'}>{l.nom}</span>
                      {l.installe && <Tag>Installé</Tag>}
                      {modele && (
                        <button
                          type="button"
                          onClick={() => onDemanderSurModele(modele)}
                          className="rounded-md px-1.5 py-0.5 text-xs font-medium text-primary-700 hover:bg-primary-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                        >
                          Demander sur ce modèle
                        </button>
                      )}
                    </span>
                  </th>
                  {colonnes.map((t) => (
                    <Case key={t} nombre={l.parType[t]} cellule={{ marque: m.cle, ligne: l.cle, type: t }} description={`${LIBELLES_TYPE[t]}, ${m.marque} ${l.nom}`} onCase={onCase} />
                  ))}
                  <Case nombre={l.total} cellule={{ marque: m.cle, ligne: l.cle }} description={`tous les types, ${m.marque} ${l.nom}`} onCase={onCase} />
                </tr>
                );
              }) : []),
            ];
          })}
        </tbody>
        <tfoot>
          <tr className="bg-secondary-50 font-semibold text-secondary-900">
            <th scope="row" className="px-3 py-2.5 text-left">Total</th>
            {colonnes.map((t) => <td key={t} className="px-3 py-2.5 text-right tabular-nums">{tableau.parType[t] || '—'}</td>)}
            <td className="px-3 py-2.5 text-right tabular-nums">{tableau.total}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export default TableauCroise;

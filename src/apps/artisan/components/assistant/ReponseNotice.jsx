/**
 * ReponseNotice.jsx — Réponse de « Demander à la notice » (fenêtre « Trouver la pièce ou la panne »)
 * ============================================================================
 * Réponse vérifiée par l'edge `ia-notice` (rangée dans notice_questions) : texte, étapes, pièces, pages citées.
 * Une pièce « dans la nomenclature » se pose d'un clic (geste décidé par `gestePiece`) ; une pièce « à vérifier,
 * absente de la nomenclature » n'a aucun bouton. Une citation dont le document est retrouvé ouvre la notice à la
 * page. Réponse illisible : le texte reçu est montré tel quel, jamais avalé. Aucun calcul ici
 * (src/lib/ia/fenetrePieces.js). À ne pas confondre avec ReponsePieces.jsx (réponse de la recherche web).
 * ============================================================================
 */

import { BookOpen, Check, ClipboardList, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/ui/status-pill';
import { designationPiece, documentCite, libelleCitation, lireReponse } from '@/lib/ia/fenetrePieces';

/**
 * Geste d'une pièce : « Mettre sur la carte SAV », « Mettre sur la demande SAV », ou « Sur la carte SAV ».
 * @param {{ geste: 'carte'|'deja'|'demande'|null, onPoser: () => void, onRanger: () => void }} p
 */
export function GestePiece({ geste, onPoser, onRanger }) {
  if (geste === 'carte') {
    return <Button type="button" variant="secondary" size="sm" onClick={onPoser}><Plus />Mettre sur la carte SAV</Button>;
  }
  if (geste === 'demande') {
    return <Button type="button" variant="secondary" size="sm" onClick={onRanger}><ClipboardList />Mettre sur la demande SAV</Button>;
  }
  if (geste === 'deja') {
    return <span className="inline-flex items-center gap-1 text-xs font-medium text-st-ok"><Check className="w-4 h-4" />Sur la carte SAV</span>;
  }
  return null;
}

function Piece({ piece, geste, onPoser, onRanger }) {
  const trouvee = piece.statut === 'trouvee';
  const reference = trouvee ? (piece.ligne?.piece_reference || piece.reference) : piece.reference;
  return (
    <li className="px-3 py-2 flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-secondary-900 break-words">{designationPiece(piece) || '—'}</p>
        <p className="text-xs text-secondary-600 break-words">
          <span className="font-mono">réf. {reference || '—'}</span>
          {trouvee && piece.ligne?.repere != null && piece.ligne.repere !== '' && <> · repère {piece.ligne.repere}</>}
        </p>
        {piece.pourquoi && <p className="text-xs text-secondary-700 mt-0.5 break-words">{piece.pourquoi}</p>}
        <div className="mt-1">
          {trouvee
            ? <StatusPill tone="ok" taille="compacte">Dans la nomenclature</StatusPill>
            : <StatusPill tone="attente" taille="compacte">À vérifier, absente de la nomenclature</StatusPill>}
        </div>
      </div>
      <GestePiece geste={geste} onPoser={() => onPoser(piece.ligne)} onRanger={() => onRanger(piece.ligne)} />
    </li>
  );
}

/**
 * @param {object} p
 * @param {{ demande: string, reponse?: object|null, brut?: string|null, auteur?: string|null, date?: string|null }} p.courante
 * @param {object[]|undefined} p.documents documents de l'appareil (vue majordhome_equipment_model_documents)
 * @param {(piece: object) => ('carte'|'deja'|'demande'|null)} p.gesteDe geste offert par une pièce
 * @param {(ligne: object) => void} p.onPoser « Mettre sur la carte SAV »
 * @param {(ligne: object) => void} p.onRanger « Mettre sur la demande SAV »
 * @param {(doc: object, page: number) => void} p.onOuvrirPage ouvrir la notice à la page citée
 */
export default function ReponseNotice({ courante, documents, gesteDe, onPoser, onRanger, onOuvrirPage }) {
  const entete = (
    <p className="text-sm text-secondary-700 whitespace-pre-wrap break-words">
      <span className="font-medium text-secondary-900">Question : </span>{courante.demande || '—'}
      {courante.auteur && <span className="text-xs text-secondary-500"> · {courante.auteur}{courante.date ? `, ${courante.date}` : ''}</span>}
    </p>
  );

  if (!courante.reponse) {
    return (
      <div className="space-y-2">
        {entete}
        <p className="text-sm text-secondary-800">La réponse n&apos;a pas pu être lue. Texte reçu :</p>
        <pre className="text-xs text-secondary-800 bg-secondary-50 border border-secondary-200 rounded-lg p-3 whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
          {courante.brut || '(vide)'}
        </pre>
      </div>
    );
  }

  const r = lireReponse(courante.reponse);
  return (
    <div className="space-y-3">
      {entete}
      {r.rienTrouve && <StatusPill tone="neutre">Rien trouvé dans les documents</StatusPill>}
      {r.texte && <p className="text-sm text-secondary-900 whitespace-pre-wrap break-words">{r.texte}</p>}

      {r.etapes.length > 0 && (
        <div>
          <h5 className="text-sm font-semibold text-secondary-900 mb-1">Étapes</h5>
          <ol className="list-decimal pl-5 space-y-0.5 text-sm text-secondary-800">
            {r.etapes.map((e, i) => <li key={i} className="break-words">{e}</li>)}
          </ol>
        </div>
      )}

      {r.pieces.length > 0 && (
        <div>
          <h5 className="text-sm font-semibold text-secondary-900 mb-1">Pièces</h5>
          <ul className="border border-secondary-200 rounded-lg divide-y divide-secondary-100">
            {r.pieces.map((p, i) => (
              <Piece key={`${p.reference}-${i}`} piece={p} geste={gesteDe(p)} onPoser={onPoser} onRanger={onRanger} />
            ))}
          </ul>
        </div>
      )}

      {r.citations.length > 0 && (
        <div>
          <h5 className="text-sm font-semibold text-secondary-900 mb-1">Pages citées</h5>
          <ul className="flex flex-wrap gap-2">
            {r.citations.map((c) => {
              const doc = documentCite(c, courante.reponse, documents);
              const libelle = libelleCitation(c, courante.reponse);
              return (
                <li key={`${c.document}:${c.page}`}>
                  {doc ? (
                    <Button type="button" variant="link" size="sm" className="px-0" onClick={() => onOuvrirPage(doc, c.page)}>
                      <BookOpen />{libelle}
                    </Button>
                  ) : <span className="text-xs text-secondary-600">{libelle}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {r.tronque && <p className="text-xs text-secondary-600">Les documents sont longs : seule leur première partie a été lue.</p>}
    </div>
  );
}

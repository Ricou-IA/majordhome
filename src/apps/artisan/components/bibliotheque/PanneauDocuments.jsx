/**
 * PanneauDocuments.jsx — documents d'une case du tableau croisé de la bibliothèque
 * ============================================================================
 * Panneau latéral : pour chaque document, son titre, son état, son origine, s'il est partagé, et « Ouvrir ».
 * Un document partagé pas encore préparé, apporté par une autre entreprise, n'a aucun fichier à ouvrir : la ligne le
 * dit (« Pas encore disponible »). Présentationnel : `onOuvrir(doc)` résout avec l'adresse à ouvrir, ou nul.
 * ============================================================================
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { ExternalLink, Loader2 } from 'lucide-react';
import { SidePanel } from '@/components/ui/side-panel';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/ui/status-pill';
import { Tag } from '@/components/ui/tag';
import { toneFor } from '@/lib/tonsStatut';
import { LIBELLES_TYPE, LIBELLES_ETAT, LIBELLES_ORIGINE, sourceOuverture } from '@/lib/documents/bibliotheque';
import { logger } from '@lib/logger';

function LigneDocument({ doc, onOuvrir }) {
  const [enCours, setEnCours] = useState(false);
  const ouvrable = sourceOuverture(doc) !== null;

  const ouvrir = async () => {
    setEnCours(true);
    try {
      const url = await onOuvrir(doc);
      if (!url) throw new Error('adresse du document absente');
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      logger.error('[PanneauDocuments] ouverture :', err);
      toast.error('Le document n\'a pas pu être ouvert');
    } finally {
      setEnCours(false);
    }
  };

  return (
    <li className="flex items-start gap-3 py-3">
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-sm font-medium text-secondary-900 break-words">{doc.titre || 'Document'}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusPill tone={toneFor('document', doc.etat)} taille="compacte">{LIBELLES_ETAT[doc.etat] || 'État inconnu'}</StatusPill>
          <Tag>{LIBELLES_TYPE[doc.type] || LIBELLES_TYPE.autre}</Tag>
          {LIBELLES_ORIGINE[doc.origine] && <Tag>{LIBELLES_ORIGINE[doc.origine]}</Tag>}
          <Tag>{doc.partage ? 'Partagé' : 'Propre à l’entreprise'}</Tag>
        </div>
      </div>
      {ouvrable ? (
        <Button type="button" variant="secondary" size="sm" onClick={ouvrir} disabled={enCours} className="shrink-0">
          {enCours ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ExternalLink className="h-4 w-4" aria-hidden="true" />}
          Ouvrir
        </Button>
      ) : (
        <span className="shrink-0 pt-1 text-xs text-secondary-500">Pas encore disponible</span>
      )}
    </li>
  );
}

/**
 * @param {Object} props
 * @param {boolean} props.ouvert
 * @param {() => void} props.onFermer
 * @param {string} props.titre - marque, ligne et type de la case
 * @param {Array<object>} props.documents - documents de la case (`documentsDeCase`)
 * @param {(doc: object) => Promise<string|null>} props.onOuvrir
 * @param {string} [props.retourFocus] - sélecteur de la case qui reprend le focus
 */
export function PanneauDocuments({ ouvert, onFermer, titre, documents = [], onOuvrir, retourFocus }) {
  return (
    <SidePanel
      ouvert={ouvert}
      onFermer={onFermer}
      titre={titre}
      description={`${documents.length} document${documents.length > 1 ? 's' : ''}`}
      retourFocus={retourFocus}
    >
      {documents.length === 0 ? (
        <p className="text-sm text-secondary-600">Aucun document dans cette case.</p>
      ) : (
        <ul className="divide-y divide-secondary-100">
          {documents.map((doc) => <LigneDocument key={doc.id} doc={doc} onOuvrir={onOuvrir} />)}
        </ul>
      )}
    </SidePanel>
  );
}

export default PanneauDocuments;

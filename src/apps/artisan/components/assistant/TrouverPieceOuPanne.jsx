/**
 * TrouverPieceOuPanne.jsx — Bouton et fenêtre « Trouver la pièce ou la panne » d'un appareil (fiche client, fiche SAV)
 * ============================================================================
 * Remplace « Trouver une pièce » là où le module `ia_service` est ouvert (ailleurs, l'appelant garde
 * TrouverPieceButton). Trois étages dans l'ordre :
 *   1. nomenclature du modèle et catalogues relevés, filtrés par la saisie (sans IA, sans crédit) ;
 *   2. « Demander à la notice » (EtageNotice, crédits annoncés) ;
 *   3. « Chercher sur le web » (parcours existant TrouverPieceModal), seulement après la notice ou si elle est
 *      impossible.
 * Une pièce de la nomenclature se pose sur la carte SAV (useSavPieces, mêmes gardes que la sélection dans la
 * nomenclature) ou, sans carte, part sur la demande SAV du client (geste de l'appelant, PartsToSavDemand).
 * Spec : docs/superpowers/specs/2026-11-28-socle-ia-notice-sav-design.md § 6.3. Règles : src/lib/ia/fenetrePieces.js.
 * ============================================================================
 */

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { Globe, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CalqueModal } from '@/components/ui/calque-modal';
import { LignesSquelette } from '@/components/ui/squelette';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { useCanAccess } from '@hooks/usePermissions';
import { useEtatNotice, useHistoriqueNotice } from '@hooks/useIaNotice';
import { useEquipmentModelParts, useSetEquipmentModel } from '@hooks/useEquipmentModels';
import { useSavPieces } from '@hooks/useSavPieces';
import { DEMANDE_MAX } from '@/lib/assistantPieces';
import { photoPiece, selectionModifiable } from '@/lib/catalogue/piecesIdentifiees';
import {
  boutonRecherche, rechercheWebOuverte, etatDeLaNotice, etagesVisibles, noticeARepondu, lignesNomenclature, estSurLaCarte, gestePiece, prixWeb,
} from '@/lib/ia/fenetrePieces';
import PiecesCatalogueBloc from './PiecesCatalogueBloc';
import TrouverPieceModal from './TrouverPieceModal';
import EtageNotice from './EtageNotice';
import { GestePiece } from './ReponseNotice';
import EquipmentModelPicker from '../equipements/EquipmentModelPicker';

const TITRE_ID = 'trouver-piece-panne-titre';

function EtageNomenclature({ modelId, demande, chargement, resultat, gesteDe, onPoser, onRanger }) {
  if (!modelId || !demande.trim()) return null;
  if (chargement) return <LignesSquelette nombre={2} libelle="Lecture de la liste des pièces du modèle" />;
  if (!resultat.total) return <p className="text-sm text-secondary-600">Rien dans la liste des pièces du modèle pour cette saisie.</p>;
  return (
    <div>
      <h5 className="text-sm font-semibold text-secondary-900 mb-1">Dans la liste des pièces du modèle</h5>
      <ul className="border border-secondary-200 rounded-lg divide-y divide-secondary-100">
        {resultat.lignes.map((l) => (
          <li key={l.id} className="px-3 py-2 flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-secondary-900 break-words">{l.piece_name || '—'}</p>
              <p className="text-xs text-secondary-600"><span className="font-mono">réf. {l.piece_reference || '—'}</span>{l.repere ? ` · repère ${l.repere}` : ''}</p>
            </div>
            <GestePiece geste={gesteDe({ statut: 'trouvee', ligne: l })} onPoser={() => onPoser(l)} onRanger={() => onRanger(l)} />
          </li>
        ))}
      </ul>
      {resultat.total > resultat.lignes.length && (
        <p className="mt-1 text-xs text-secondary-600">{resultat.total} pièces correspondent : précisez la saisie pour en voir moins.</p>
      )}
    </div>
  );
}

function Fenetre({ equipment, interventionId, peutIdentifier, onRangerSurDemande, peutChoisirModele, onModelChanged, webOuvert, onClose }) {
  const [demande, setDemande] = useState('');
  const [courante, setCourante] = useState(null);
  const [sousCalque, setSousCalque] = useState(null); // 'web' | 'modele' | null
  const modelId = equipment.equipment_model_id || null;

  const { etat, isLoading, error: erreurEtat, refetch } = useEtatNotice(equipment.id);
  const historique = useHistoriqueNotice(equipment.id);
  const { parts, isLoading: chargementPieces } = useEquipmentModelParts(modelId);
  const { selections, isLoading: chargementSelections, error: erreurSelections, setQuantity } = useSavPieces(interventionId);
  const { setModel, isSaving } = useSetEquipmentModel();

  const etatNotice = etatDeLaNotice(etat, { isLoading, error: erreurEtat });
  const etages = etagesVisibles({
    etatNotice, aRepondu: noticeARepondu({ reponseCourante: courante, questions: historique.questions }), webOuvert,
  });
  const modifiable = selectionModifiable({ peutIdentifier, chargement: chargementSelections, erreur: erreurSelections });
  // `modeleDeLaReponse` : modèle pour lequel une réponse gardée a été rendue (undefined = nomenclature actuelle).
  const gesteDe = (piece, modeleDeLaReponse) => gestePiece({
    piece, interventionId, modifiable,
    dejaSurCarte: !!interventionId && estSurLaCarte(selections, equipment.id, piece.ligne),
    peutRanger: !!onRangerSurDemande,
    autreModele: modeleDeLaReponse !== undefined && modeleDeLaReponse !== modelId,
  });
  const poser = (ligne) => {
    setQuantity(photoPiece(ligne, { equipmentId: equipment.id, equipmentModelId: modelId }, 1)).catch(() => {}); // refus : toast du hook
  };
  const ranger = (ligne) => {
    onRangerSurDemande?.([{ ligne, quantite: 1 }]);
    onClose(); // la demande SAV (et sa fenêtre de création éventuelle) prend la suite ; la réponse reste gardée
  };
  const choisirModele = async (id) => {
    try {
      await setModel({ equipmentId: equipment.id, modelId: id });
      setSousCalque(null);
      onModelChanged?.(id);
      refetch();
      toast.success(id ? 'Modèle fabricant enregistré' : 'Modèle fabricant retiré');
    } catch {
      toast.error('Le modèle n\'a pas pu être enregistré');
    }
  };
  // Échap et fond : un sous-calque ouvert se ferme seul, la fenêtre reste.
  const fermer = () => (sousCalque ? setSousCalque(null) : onClose());

  return createPortal(
    <>
      <CalqueModal onClose={fermer} titreId={TITRE_ID} z="z-[60]">
        <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col">
          <div className="flex items-start justify-between gap-3 px-5 py-3 border-b border-secondary-200">
            <h3 id={TITRE_ID} className="text-base font-semibold text-secondary-900">Trouver la pièce ou la panne</h3>
            <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Fermer"><X /></Button>
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
            <div className="space-y-1">
              <label htmlFor="piece-panne-demande" className="block text-sm font-medium text-secondary-900">Pièce ou panne recherchée</label>
              <textarea
                id="piece-panne-demande" value={demande} onChange={(e) => setDemande(e.target.value)} maxLength={DEMANDE_MAX} rows={3} autoFocus
                placeholder="Ex. : résistance d’allumage, ou le poêle s’éteint après 10 minutes"
                className="w-full border border-secondary-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
              />
              <p className="text-xs text-secondary-500">Décrivez la pièce ou la panne, pas le client. ({demande.length}/{DEMANDE_MAX})</p>
            </div>

            <section className="space-y-3">
              <h4 className="text-sm font-semibold text-secondary-900">Dans la nomenclature et les catalogues</h4>
              <EtageNomenclature
                modelId={modelId} demande={demande} chargement={chargementPieces} resultat={lignesNomenclature(parts, demande)}
                gesteDe={gesteDe} onPoser={poser} onRanger={ranger}
              />
              <PiecesCatalogueBloc equipment={equipment} saisie={demande} />
            </section>

            <EtageNotice
              equipment={equipment} interventionId={interventionId} demande={demande} visible={etages.notice}
              etat={etat} etatNotice={etatNotice} erreurEtat={erreurEtat} onRelire={refetch} historique={historique}
              courante={courante} onCourante={setCourante} gesteDe={gesteDe} onPoser={poser} onRanger={ranger}
              onChoisirModele={peutChoisirModele ? () => setSousCalque('modele') : null}
            />

            {etages.web && (
              <section className="space-y-2">
                <h4 className="text-sm font-semibold text-secondary-900">Chercher sur le web</h4>
                <p className="text-sm text-secondary-700">Recherche chez les fabricants et les marchands, environ deux minutes.</p>
                <div className="flex flex-wrap items-center gap-3">
                  <Button type="button" variant="secondary" onClick={() => setSousCalque('web')}><Globe />Chercher sur le web</Button>
                  <span className="text-xs text-secondary-600">{prixWeb()}</span>
                </div>
              </section>
            )}
          </div>
        </div>
      </CalqueModal>
      {sousCalque === 'web' && <TrouverPieceModal equipment={equipment} interventionId={interventionId} onClose={() => setSousCalque(null)} />}
      {sousCalque === 'modele' && (
        <EquipmentModelPicker equipment={equipment} currentModelId={modelId} isSaving={isSaving} onSelect={choisirModele} onClose={() => setSousCalque(null)} />
      )}
    </>,
    document.body,
  );
}

/**
 * Ne rend rien hors du module `ia_service` ou sans le droit `assistant_pieces:use` (boutonRecherche).
 * @param {object} p
 * @param {object} p.equipment équipement client (id, brand, model, equipment_model_id…)
 * @param {string|null} [p.interventionId] carte SAV : les pièces s'y posent, la question y est rattachée
 * @param {boolean} [p.peutIdentifier] peut poser une pièce sur la carte (`peutIdentifierPieces`)
 * @param {((choix: Array<{ ligne: object, quantite: number }>) => void)|null} [p.onRangerSurDemande] sans carte SAV
 * @param {boolean} [p.peutChoisirModele] peut rattacher le modèle fabricant (clients.edit)
 * @param {(modelId: string|null) => void} [p.onModelChanged]
 * @param {string} [p.className]
 */
export default function TrouverPieceOuPanne({
  equipment, interventionId = null, peutIdentifier = false, onRangerSurDemande = null, peutChoisirModele = false,
  onModelChanged = null, className = '',
}) {
  const { settings } = useOrgSettings();
  const { can } = useCanAccess();
  const [ouvert, setOuvert] = useState(false);

  if (!equipment?.id || boutonRecherche(settings, can('assistant_pieces', 'use')) !== 'notice') return null;

  return (
    <div className={className}>
      <Button type="button" variant="secondary" size="sm" onClick={() => setOuvert(true)}><Search />Trouver la pièce ou la panne</Button>
      {ouvert && (
        <Fenetre
          equipment={equipment} interventionId={interventionId} peutIdentifier={peutIdentifier}
          onRangerSurDemande={onRangerSurDemande} peutChoisirModele={peutChoisirModele} onModelChanged={onModelChanged}
          webOuvert={rechercheWebOuverte(settings)} onClose={() => setOuvert(false)}
        />
      )}
    </div>
  );
}

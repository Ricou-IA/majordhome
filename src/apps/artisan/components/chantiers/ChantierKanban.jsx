/**
 * ChantierKanban.jsx - Arpet
 * ============================================================================
 * Board kanban pour le suivi des chantiers.
 * Utilise le composant générique KanbanBoard.
 *
 * @version 2.0.0 - Refactoring KanbanBoard
 * ============================================================================
 */

import { useState, useMemo, useCallback } from 'react';
import { Loader2, RefreshCw, HardHat, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useCanAccess } from '@hooks/usePermissions';
import { useDroits } from '@hooks/useDroits';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { moduleActif } from '@/lib/modules';
import { useChantiers, useChantiersApresVente, useDemanderAvisPose } from '@hooks/useChantiers';
import { CHANTIER_STATUSES, getChantierAmount } from '@services/chantiers.service';
import { comparerCartesChantier } from '@/lib/chantierCardDate';
import { ETAPES_POSEES, chantierEstLeMien, chantiersVisibles, phrasePortee } from '@/lib/perimetre';
import {
  enApresVente, reperesApresVente, blocageAvis, messageAvisEnvoye, messageAvisRefuse,
} from '@/lib/chantierApresVente';
import { KanbanBoard } from '@/apps/artisan/components/shared/KanbanBoard';
import { ChantierCard } from './ChantierCard';
import { ChantierModal } from './ChantierModal';
import { ConfirmerAvisPose } from './ConfirmerAvisPose';

// ============================================================================
// COMPOSANT PRINCIPAL
// ============================================================================

export function ChantierKanban() {
  const { organization } = useAuth();
  const { can } = useCanAccess();
  const orgId = organization?.id;
  // Ce que la personne voit et modifie : tous les chantiers, ou les siens (src/lib/perimetre.js).
  const { voir, peut, moi, enAttente: droitsEnAttente, inconnu: perimetreInconnu } = useDroits('chantiers');
  const phraseDroits = phrasePortee('chantiers', { portee: voir, moi, inconnu: perimetreInconnu });
  // Sans « Voir avant la pose » : seulement ce qui est posé au planning ou réceptionné.
  const poseesSeulement = !can('chantiers', 'avant_pose');
  const { settings } = useOrgSettings();
  const entretiens = moduleActif(settings, 'entretiens');

  const { chantiers, isLoading, error: chantiersError, refresh } = useChantiers(orgId);
  // Après-vente des chantiers réceptionnés : contrats et avis déjà demandés (undefined = pas encore connus).
  const listesApresVente = useChantiersApresVente(orgId);
  const { demanderAvis, envoiEnCoursPour } = useDemanderAvisPose();

  const [selectedChantier, setSelectedChantier] = useState(null);
  const [avisAConfirmer, setAvisAConfirmer] = useState(null); // confirmation avant le SMS d'avis
  // La modale lit le chantier dans la liste FRAÎCHE, pas dans l'instantané du clic :
  // une planification d'installation avance le statut en base (syncCardStateOnCreate)
  // sans fermer la modale, et le CTA « À planifier » restait affiché sur un chantier
  // déjà passé en Planification. Repli sur l'instantané si la carte sort de la liste.
  const modalChantier = useMemo(() => {
    if (!selectedChantier) return null;
    return chantiers.find((c) => c.id === selectedChantier.id) || selectedChantier;
  }, [chantiers, selectedChantier]);
  const estLeMien = chantierEstLeMien(modalChantier, moi);

  // Colonnes affichées
  const visibleColumns = useMemo(() => {
    const statuses = poseesSeulement
      ? CHANTIER_STATUSES.filter((s) => ETAPES_POSEES.includes(s.value))
      : CHANTIER_STATUSES.filter((s) => s.value !== 'facture');
    return statuses.map((s) => ({ id: s.value, label: s.label, color: s.color, hint: s.hint }));
  }, [poseesSeulement]);

  // Garder ce que la personne voit avant de passer au KanbanBoard, puis trier selon ce que la bande
  // de la carte affiche (règle unique : comparerCartesChantier) : à replanifier d'abord,
  // puis les cartes datées, la plus récente en haut, puis les cartes sans date.
  const mesChantiers = useMemo(
    () => [...chantiersVisibles(chantiers, { portee: voir, moi, poseesSeulement })].sort(comparerCartesChantier),
    [chantiers, voir, moi, poseesSeulement],
  );

  const searchFilter = useCallback((chantier, query) => {
    const term = query.toLowerCase();
    const fields = [
      chantier.first_name, chantier.last_name,
      chantier.address, chantier.postal_code, chantier.city,
      chantier.equipment_type_label, chantier.label,
    ];
    return fields.some((f) => f && f.toLowerCase().includes(term));
  }, []);

  const columnAmount = useCallback(
    (items) => items.reduce((sum, c) => sum + getChantierAmount(c), 0),
    [],
  );

  // Demande d'avis par SMS depuis la carte, comme sur les entretiens. Le technicien ne l'envoie pas.
  const peutDemanderAvis = !poseesSeulement;
  const handleDemanderAvis = useCallback(async (chantier) => {
    try {
      toast.success(messageAvisEnvoye(await demanderAvis(chantier)));
    } catch (err) {
      const { texte, info } = messageAvisRefuse(err);
      if (info) toast.info(texte); else toast.error(texte);
    }
  }, [demanderAvis]);

  const renderCard = useCallback((chantier) => {
    const apresVente = enApresVente(chantier);
    return (
      <ChantierCard
        chantier={chantier}
        onClick={setSelectedChantier}
        reperes={apresVente ? reperesApresVente(chantier, listesApresVente, { entretiens }) : null}
        avisBlocage={apresVente ? blocageAvis(chantier, listesApresVente.avis) : null}
        onDemanderAvis={apresVente && peutDemanderAvis ? setAvisAConfirmer : undefined}
        avisEnCours={envoiEnCoursPour === chantier.id}
      />
    );
  }, [listesApresVente, entretiens, peutDemanderAvis, envoiEnCoursPour]);

  // Sous le titre de chaque colonne : ce que l'étape veut dire.
  const headerExtra = useCallback(
    (column) => (column.hint ? <p className="text-xs leading-4 text-secondary-500">{column.hint}</p> : null),
    [],
  );

  if (isLoading || droitsEnAttente) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-8 w-8 animate-spin text-blue-500" />
      </div>
    );
  }

  return (
    <KanbanBoard
      items={mesChantiers}
      columns={visibleColumns}
      groupBy="chantier_status"
      renderCard={renderCard}
      onCardClick={setSelectedChantier}
      searchPlaceholder="Rechercher un chantier..."
      searchFilter={searchFilter}
      columnAmount={columnAmount}
      headerExtra={headerExtra}
      emptyMessage="Aucun chantier"
      vide={
        chantiersError
          ? { icon: AlertTriangle, message: 'Les chantiers n’ont pas pu être chargés.', action: { label: 'Réessayer', icon: RefreshCw, onClick: refresh } }
          : (chantiers?.length || 0) > 0
            ? { icon: HardHat, message: 'Aucun chantier à afficher avec vos droits.', detail: phraseDroits || undefined }
            : { icon: HardHat, message: 'Aucun chantier en cours.', detail: 'Un chantier naît d’un devis signé dans le pipeline.' }
      }
      precision={phraseDroits}
      headerRight={
        <button
          onClick={refresh}
          className="p-2 text-secondary-500 hover:text-secondary-700 hover:bg-secondary-100 rounded-lg transition-colors"
          title="Rafraîchir"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      }
    >
      <ConfirmerAvisPose chantier={avisAConfirmer} onClose={() => setAvisAConfirmer(null)} onConfirm={handleDemanderAvis} />
      {modalChantier && (
        <ChantierModal
          chantier={modalChantier}
          onClose={() => setSelectedChantier(null)}
          onUpdated={refresh}
          vueTechnicien={poseesSeulement}
          canEditChantier={peut('edit', estLeMien)}
          peutReceptionner={peut('receptionner', estLeMien)}
        />
      )}
    </KanbanBoard>
  );
}

export default ChantierKanban;

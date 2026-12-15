/**
 * DevisSectionBlock.jsx — Chapitre du devis (titre, lignes enfants, boutons d’ajout) et liste de lignes déplaçables
 * ============================================================================
 * Extrait de DevisStepLines (taille). Présentationnel : aucune logique métier, tout vient du parent.
 * Une ligne reliée à un article porte le crayon « Éditer l’article » quand le parent fournit `onEditerArticle(itemId)`.
 * ============================================================================
 */

import { computeLineTotals } from '@services/devis.service';
import { Droppable, Draggable } from '@hello-pangea/dnd';
import DevisLineRow from './DevisLineRow';
import { formatEuro } from '@/lib/utils';
import { styleGlisse } from '@/lib/echelleEcran';
import { libelleKitConduit } from '@/lib/devisKit.js';
import { Ruler, PenLine, BookOpen, GripVertical, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MenuActions } from '@/components/ui/menu-actions';

const TYPE_LABELS = {
  equipement: 'Équipement', option: 'Options', stock: 'Matériel stocké', main_oeuvre: 'Main d’œuvre', libre: 'Libre', fumisterie: 'Fumisterie',
};

// =============================================================================
// BLOC CHAPITRE (titre + lignes enfants + boutons d'ajout)
// =============================================================================

// `actif` : la bibliothèque du panneau de droite ajoute dans ce chapitre (liseré cuivre).
// `actionsMetre` : { onReprendre, onRetirer } quand le devis porte un métré (« Reprendre le relevé », « Retirer le métré »).
// Chapitre Fumisterie : coche « Afficher sous forme de kit » — `section.kit_label` (chaîne, même vide) = cochée ; le libellé
// est proposé depuis les lignes et le Ø du métré (`diametreMetre`), puis reste modifiable.
export function SectionBlock({ blocIndex, sectionIndex, section, type, childLines, actif = false, poigneeChapitre, onUpdate, onRemove, onAddProducts, onAddLabor, onAddFreeform, onMetre, actionsMetre = null, diametreMetre = null, marquesParItem, nbParItem, onMarque, onCreerArticle, creationIndex, onEditerArticle }) {
  const productCount = childLines.length;
  const sectionTotalTtc = childLines.reduce((sum, { line }) => sum + (computeLineTotals(line).total_ttc || 0), 0);
  // un chapitre renommé garde son kit : la coche reste visible tant qu'il en porte un, pour pouvoir le retirer
  const enKit = section.kit_label != null;
  const btn = 'flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-full border transition-colors';

  return (
    <div className={`border rounded-xl overflow-hidden bg-white ${actif ? 'border-primary-400 ring-2 ring-primary-200' : 'border-secondary-200'}`}>
      {/* En-tête du chapitre : la poignée déplace le chapitre avec ses lignes */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 bg-secondary-50 border-b border-secondary-200">
        <div className="flex flex-1 items-center gap-2 min-w-0">
          {poigneeChapitre && (
            <span {...poigneeChapitre} className="flex-shrink-0 cursor-grab active:cursor-grabbing text-secondary-300 hover:text-secondary-500" title="Glisser pour déplacer le chapitre">
              <GripVertical className="w-4 h-4" />
            </span>
          )}
          {/* Titre lisible en entier : casse telle que saisie, retour à la ligne plutôt qu'une ellipse (brief UX P1-19) */}
          <textarea
            rows={1}
            value={section.designation}
            onChange={(e) => onUpdate(sectionIndex, { ...section, designation: e.target.value.replace(/\n/g, ' ') })}
            aria-label="Titre du chapitre"
            className="min-w-0 flex-1 resize-none bg-transparent border-none outline-none text-sm font-semibold text-secondary-700 [field-sizing:content]"
            placeholder="Titre du chapitre"
          />
          <span className="text-xs px-1.5 py-0.5 rounded bg-white border border-secondary-200 text-secondary-500 whitespace-nowrap" title="Ce que propose le catalogue de ce chapitre">{TYPE_LABELS[type] || type}</span>
          <label className={`flex items-center gap-1.5 text-xs whitespace-nowrap ${enKit ? 'text-secondary-400' : 'text-secondary-600 cursor-pointer'}`}
            title={enKit ? 'Sans objet : le kit s’affiche en une ligne, à un seul prix' : 'Décochée : le document liste les lignes sans prix unitaire ni total, le sous-total du chapitre reste'}>
            <input
              type="checkbox"
              checked={section.hide_prices !== true}
              disabled={enKit}
              onChange={(e) => onUpdate(sectionIndex, { ...section, hide_prices: !e.target.checked })}
              className="rounded border-secondary-300"
            />
            Afficher le détail des prix
          </label>
          {(type === 'fumisterie' || enKit) && (
            <label className="flex items-center gap-1.5 text-xs text-secondary-600 whitespace-nowrap cursor-pointer" title="Cochée : le client voit une seule ligne, au total du chapitre. Les articles restent ici.">
              <input
                type="checkbox"
                checked={enKit}
                onChange={(e) => onUpdate(sectionIndex, { ...section, kit_label: e.target.checked ? libelleKitConduit(childLines.map((c) => c.line), diametreMetre) : null })}
                className="rounded border-secondary-300"
              />
              Afficher sous forme de kit
            </label>
          )}
        </div>
        <div className="flex items-center gap-3">
          {productCount > 0 && (
            <span className="text-xs text-secondary-500">
              {productCount} ligne{productCount > 1 ? 's' : ''} · {formatEuro(sectionTotalTtc)} TTC
            </span>
          )}
          {type === 'fumisterie' && onMetre && (
            <Button type="button" variant="secondary" size="sm" onClick={() => onMetre(sectionIndex)} title="Métré assisté sur coupe cotée"><Ruler className="w-4 h-4" />Métré assisté</Button>
          )}
          {type === 'fumisterie' && actionsMetre && (
            <MenuActions libelle="Actions du métré" actions={[
              actionsMetre.onReprendre && { label: 'Reprendre le relevé', icon: RotateCcw, onClick: () => actionsMetre.onReprendre(sectionIndex) },
              actionsMetre.onRetirer && { separateur: true },
              actionsMetre.onRetirer && { label: 'Retirer le métré', icon: Trash2, danger: true, onClick: () => actionsMetre.onRetirer(sectionIndex) },
            ]} />
          )}
        </div>
      </div>

      {enKit && (
        <div className="flex items-center gap-2 px-4 py-2 bg-secondary-50/60 border-b border-secondary-200 text-xs text-secondary-600">
          <label htmlFor={`kit-${sectionIndex}`} className="whitespace-nowrap font-medium">Ligne vue par le client</label>
          <input
            id={`kit-${sectionIndex}`}
            type="text"
            value={section.kit_label}
            onChange={(e) => onUpdate(sectionIndex, { ...section, kit_label: e.target.value })}
            placeholder="Kit Conduit Isolé PTR / Ø 150"
            className="min-w-0 flex-1 px-2 py-1 border border-secondary-300 rounded-md text-sm text-secondary-800 bg-white focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
          />
          <span className="whitespace-nowrap tabular-nums">1 × {formatEuro(sectionTotalTtc)} TTC</span>
        </div>
      )}

      {/* Lignes : zone de dépôt toujours présente (on peut glisser une ligne dans un chapitre vide) */}
      <div className="p-2 space-y-1">
        {childLines.length > 0 && <EnTeteLignes />}
        <ListeLignes droppableId={`bloc-${blocIndex}`} childLines={childLines} type={type} onUpdate={onUpdate} onRemove={onRemove}
          marquesParItem={marquesParItem} nbParItem={nbParItem} onMarque={onMarque} onCreerArticle={onCreerArticle} creationIndex={creationIndex} onEditerArticle={onEditerArticle} />
      </div>

      {/* Ajouts */}
      <div className="flex flex-wrap gap-2 px-4 py-1.5 bg-secondary-50/50 border-t border-secondary-100">
        <button type="button" onClick={() => onAddProducts(sectionIndex, section.designation, type)} className={`${btn} ${actif ? 'text-white bg-primary-600 border-primary-700' : 'text-primary-700 bg-primary-50 hover:bg-primary-100 border-primary-200'}`} title="Ajouter des articles du catalogue" aria-pressed={actif}>
          <BookOpen className="w-3.5 h-3.5" /> Catalogue
        </button>
        <button
          type="button"
          onClick={() => (type === 'main_oeuvre' ? onAddLabor(sectionIndex) : onAddFreeform(sectionIndex))}
          className={`${btn} text-amber-700 bg-amber-50 hover:bg-amber-100 border-amber-200`}
          title={type === 'main_oeuvre' ? 'Ajouter une ligne de main d’œuvre saisie à la main' : 'Ajouter une ligne saisie à la main (forfait, petite fourniture)'}
        >
          <PenLine className="w-3.5 h-3.5" /> Ligne libre
        </button>
      </div>
    </div>
  );
}

function EnTeteLignes() {
  return (
    <div className="flex items-center gap-1.5 px-3 ml-4 text-xs font-medium text-secondary-500">
      <span className="w-3.5 flex-shrink-0" />
      <span className="flex-1">Désignation</span>
      <span className="w-10 text-center flex-shrink-0">Qté</span>
      <span className="w-16 text-right flex-shrink-0">P.U. HT</span>
      <span className="w-12 text-right flex-shrink-0">Rem. %</span>
      <span className="w-14 text-center flex-shrink-0">TVA</span>
      <span className="w-[4.5rem] text-right flex-shrink-0">Total TTC</span>
      <span className="w-7 flex-shrink-0" />
    </div>
  );
}

/** Lignes d'un bloc, déplaçables à la poignée (dans le bloc ou vers un autre bloc). */
export function ListeLignes({ droppableId, childLines, type, onUpdate, onRemove, marquesParItem, nbParItem, onMarque, onCreerArticle, creationIndex, onEditerArticle }) {
  return (
    <Droppable droppableId={droppableId} type="LIGNE">
      {(drop, etat) => (
        <div ref={drop.innerRef} {...drop.droppableProps} className={`space-y-1 rounded-lg ${childLines.length === 0 ? 'min-h-[8px]' : ''} ${etat.isDraggingOver ? 'bg-primary-50/60' : ''}`}>
          {childLines.map(({ line, globalIndex }, i) => (
            <Draggable key={`ligne-${globalIndex}`} draggableId={`ligne-${globalIndex}`} index={i}>
              {(drag) => (
                <div ref={drag.innerRef} {...drag.draggableProps} style={styleGlisse(drag.draggableProps.style)}>
                  <DevisLineRow
                    line={line}
                    index={globalIndex}
                    poignee={drag.dragHandleProps}
                    onUpdate={onUpdate}
                    onRemove={onRemove}
                    marques={line.catalog_item_id ? (marquesParItem.get(line.catalog_item_id) || []) : []}
                    onMarque={(marque) => onMarque(globalIndex, marque)}
                    onCreerArticle={onCreerArticle && (line.is_freeform || line.line_type === 'labor') && !line.catalog_item_id && String(line.designation || '').trim()
                      ? () => onCreerArticle(globalIndex, type) : undefined}
                    creationEnCours={creationIndex === globalIndex}
                    nbCaracteristiques={line.catalog_item_id ? (nbParItem.get(line.catalog_item_id) || 0) : 0}
                    onEditerArticle={line.catalog_item_id && onEditerArticle ? () => onEditerArticle(line.catalog_item_id) : undefined}
                  />
                </div>
              )}
            </Draggable>
          ))}
          {drop.placeholder}
        </div>
      )}
    </Droppable>
  );
}

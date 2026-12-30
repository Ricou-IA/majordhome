/**
 * KanbanBoard.jsx - Arpet
 * ============================================================================
 * Generic Kanban board component with optional drag & drop.
 *
 * Extracts the common patterns from LeadKanban, ChantierKanban, and
 * EntretienSAVKanban into a single reusable component.
 *
 * Features:
 * - Configurable columns (array of { id, label, color })
 * - Items grouped by a configurable field (groupBy)
 * - Optional drag & drop via @hello-pangea/dnd (pass onDragEnd to enable)
 * - Client-side search filtering via searchFilter callback
 * - Custom card rendering via renderCard
 * - Column header with count, optional amount sum, color dot
 * - Optional headerExtra render prop per column
 * - Scrollable columns with consistent sizing
 * - Optional collapsible columns (colonnesRepliables) : a collapsed column is a
 *   72 px strip that stays a drop zone (same droppableId), cards not rendered
 *
 * @version 1.0.0
 * ============================================================================
 */

import { useState, useMemo } from 'react';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import { Search, X, ChevronsRightLeft } from 'lucide-react';
import { formatEuroCeil, cn } from '@/lib/utils';
import { styleGlisse } from '@/lib/echelleEcran';
import { Tag } from '@/components/ui/tag';
import { useColonnesRepliees } from '@/shared/hooks/useColonnesRepliees';
import { KanbanColonneRepliee } from './KanbanColonneRepliee';
import { EmptyState } from '@/components/ui/empty-state';

// ============================================================================
// COLUMN (INTERNAL)
// ============================================================================

/**
 * Single kanban column — renders either as a Droppable (DnD mode) or a plain
 * div (static mode). The caller decides which wrapper to use.
 */
function ColumnContent({
  column,
  items,
  onCardClick,
  renderCard,
  emptyMessage,
  columnAmount,
  headerExtra,
  onReplier, // présent si la colonne est repliable
  // DnD props — only present when DnD is enabled
  droppableProvided,
  isDraggingOver,
}) {
  const count = items.length;
  const amount = columnAmount ? columnAmount(items) : null;

  return (
    <div
      className={cn(
        'mdh-kanban-col flex flex-col rounded-2xl min-w-0 flex-1 basis-0 border transition-colors',
        // Zone de dépôt survolée : teinte cuivre claire (sélection), jamais un statut
        isDraggingOver ? 'border-primary-300 bg-primary-50' : 'border-transparent bg-secondary-100',
      )}
    >
      {/* Header */}
      <div className="px-3 py-3 border-b border-secondary-200">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {/* Pastille : la couleur de l'étape, pas un statut */}
            <span
              className="w-3 h-3 rounded-full shrink-0"
              style={{ backgroundColor: column.color }}
            />
            <h3 className="text-label font-semibold text-secondary-800 truncate">
              {column.label}
            </h3>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Tag className="bg-white tabular-nums">{count}</Tag>
            {onReplier && (
              <button
                type="button"
                onClick={onReplier}
                aria-expanded
                aria-label={`Replier ${column.label}`}
                title={`Replier ${column.label}`}
                className="p-1 rounded-lg text-secondary-500 hover:bg-white hover:text-secondary-800 focus-visible:shadow-ring outline-none transition-colors"
              >
                <ChevronsRightLeft className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
        {amount !== null && (
          <p className={`text-xs mt-1 tabular-nums ${amount > 0 ? 'text-secondary-500' : 'text-secondary-300'}`}>
            {formatEuroCeil(amount)}
          </p>
        )}
        {headerExtra && (
          <div className="mt-1">
            {headerExtra(column, items)}
          </div>
        )}
      </div>

      {/* Cards area */}
      <div
        ref={droppableProvided?.innerRef}
        {...(droppableProvided?.droppableProps || {})}
        className="flex-1 overflow-y-auto p-2 space-y-2 min-h-[100px] max-h-[calc(100vh-280px)]"
      >
        {droppableProvided
          ? /* DnD mode — wrap each card in a Draggable */
            items.map((item, index) => (
              <Draggable key={item.id} draggableId={item.id} index={index}>
                {(dragProvided, snapshot) => (
                  <div
                    ref={dragProvided.innerRef}
                    {...dragProvided.draggableProps}
                    {...dragProvided.dragHandleProps}
                    style={styleGlisse(dragProvided.draggableProps.style)}
                    onClick={() => onCardClick?.(item)}
                    className={snapshot.isDragging ? 'opacity-90 rotate-1 shadow-md' : ''}
                  >
                    {renderCard(item)}
                  </div>
                )}
              </Draggable>
            ))
          : /* Static mode — plain cards */
            items.map((item) => (
              <div key={item.id} onClick={() => onCardClick?.(item)}>
                {renderCard(item)}
              </div>
            ))
        }

        {droppableProvided?.placeholder}

        {count === 0 && (
          <p className="text-xs text-secondary-400 text-center py-6 italic">
            {emptyMessage}
          </p>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

/**
 * @param {Object} props
 * @param {Array}    props.items           - All items to display
 * @param {Array}    props.columns         - Column definitions: [{ id, label, color }]
 * @param {string}   props.groupBy         - Field name to group items into columns
 * @param {Function} props.renderCard      - (item) => JSX for the card
 * @param {Function} [props.onCardClick]   - (item) => void when a card is clicked
 * @param {Function} [props.onDragEnd]     - (result) => void — pass to enable DnD, null/undefined to disable
 * @param {string}   [props.searchPlaceholder] - Placeholder for the search input
 * @param {Function} [props.searchFilter]  - (item, query) => boolean — client-side filter
 * @param {Function} [props.columnAmount]  - (items) => number — optional amount to display per column
 * @param {Function} [props.headerExtra]   - (column, items) => JSX — extra content in column header
 * @param {string}   [props.emptyMessage]  - Message when a column is empty
 * @param {React.ReactNode} [props.children] - Extra content rendered after the board (modals, etc.)
 * @param {React.ReactNode} [props.headerLeft] - Content on the left of the header bar
 * @param {string|null} [props.precision] - Phrase sous le compte (ex. « Vous voyez les leads qui vous sont attribués »)
 * @param {React.ReactNode} [props.headerRight] - Extra buttons on the right of the header bar (before search)
 * @param {string[]} [props.colonnesRepliables] - Column ids collapsed by default (still drop zones)
 * @param {{ icon?: React.ComponentType, message: string, detail?: string, action?: { label: string, onClick: Function } }} [props.vide]
 *   - Tableau entièrement vide (aucun élément, recherche à part) : un état vide avec son action au lieu de colonnes vides.
 *     L'appelant ne le passe qu'une fois le chargement fini.
 */
export function KanbanBoard({
  items,
  columns,
  groupBy,
  renderCard,
  onCardClick,
  onDragEnd,
  searchPlaceholder = 'Rechercher...',
  searchFilter,
  columnAmount,
  headerExtra,
  emptyMessage = 'Aucun élément',
  children,
  headerLeft,
  precision = null,
  headerRight,
  colonnesRepliables,
  vide,
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const dndEnabled = typeof onDragEnd === 'function';
  const repliage = useColonnesRepliees(colonnesRepliables);
  const recherche = Boolean(searchFilter && searchTerm.trim());

  // --- Client-side search filtering ---
  const filteredItems = useMemo(() => {
    if (!searchFilter || !searchTerm.trim()) return items;
    const query = searchTerm.trim();
    return items.filter((item) => searchFilter(item, query));
  }, [items, searchTerm, searchFilter]);

  // --- Group items by the groupBy field ---
  const columnData = useMemo(() => {
    const map = {};
    for (const col of columns) {
      map[col.id] = [];
    }
    for (const item of filteredItems) {
      const key = item[groupBy];
      if (map[key]) {
        map[key].push(item);
      }
    }
    return map;
  }, [columns, filteredItems, groupBy]);

  // --- Render a single column ---
  const renderColumn = (column) => {
    const colItems = columnData[column.id] || [];
    const replier = repliage.estRepliable(column.id) ? () => repliage.basculer(column.id) : undefined;

    // Colonne repliée : bande de dépôt, mêmes droppableId et onDragEnd que dépliée.
    if (repliage.estRepliee(column.id)) {
      const repliee = (provided, snapshot) => (
        <KanbanColonneRepliee
          key={column.id}
          column={column}
          count={colItems.length}
          amount={columnAmount ? columnAmount(colItems) : null}
          recherche={recherche}
          onDeplier={() => repliage.basculer(column.id)}
          droppableProvided={provided}
          isDraggingOver={snapshot?.isDraggingOver ?? false}
        />
      );
      return dndEnabled ? (
        <Droppable key={column.id} droppableId={column.id}>
          {repliee}
        </Droppable>
      ) : repliee();
    }

    if (dndEnabled) {
      return (
        <Droppable key={column.id} droppableId={column.id}>
          {(provided, snapshot) => (
            <ColumnContent
              column={column}
              items={colItems}
              onCardClick={onCardClick}
              renderCard={renderCard}
              emptyMessage={emptyMessage}
              columnAmount={columnAmount}
              headerExtra={headerExtra}
              onReplier={replier}
              droppableProvided={provided}
              isDraggingOver={snapshot.isDraggingOver}
            />
          )}
        </Droppable>
      );
    }

    return (
      <ColumnContent
        key={column.id}
        column={column}
        items={colItems}
        onCardClick={onCardClick}
        renderCard={renderCard}
        emptyMessage={emptyMessage}
        columnAmount={columnAmount}
        headerExtra={headerExtra}
        onReplier={replier}
        isDraggingOver={false}
      />
    );
  };

  // --- Board content (columns) ---
  // Sur ordinateur les colonnes se partagent la largeur. Sur téléphone et tablette elles
  // prennent une largeur fixe et le tableau défile (règles `.mdh-kanban` de index.css) :
  // partagées à parts égales, sept colonnes font 50 px chacune sur un téléphone.
  const boardContent = (
    <div className="mdh-kanban flex gap-3 pb-4 overflow-x-auto">
      {columns.map(renderColumn)}
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Header bar */}
      {(searchFilter || headerLeft || headerRight) && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div>
            {headerLeft ?? (
              <p className="text-sm text-secondary-500">
                {searchTerm.trim()
                  ? `${filteredItems.length} / ${items.length} élément${items.length > 1 ? 's' : ''}`
                  : `${items.length} élément${items.length > 1 ? 's' : ''}`}
              </p>
            )}
            {precision && <p className="text-xs text-secondary-500">{precision}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {headerRight}
            {searchFilter && (
              <div className="relative min-w-0 max-w-full">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-secondary-400" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  // Largeur d'après le texte d'aide : à 220 px fixes, « Rechercher un chantier... » était coupé.
                  size={Math.max(18, searchPlaceholder.length)}
                  className="min-w-[220px] max-w-full pl-9 pr-8 py-2 border border-secondary-300 rounded-lg text-sm focus:shadow-ring focus:border-primary-600 focus:ring-0 outline-none transition-colors min-h-[40px]"
                  placeholder={searchPlaceholder}
                />
                {searchTerm && (
                  <button
                    onClick={() => setSearchTerm('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-secondary-400 hover:text-secondary-600 transition-colors"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Board */}
      {vide && items.length === 0 ? (
        <EmptyState icon={vide.icon} message={vide.message} detail={vide.detail} action={vide.action} />
      ) : dndEnabled ? (
        <DragDropContext onDragEnd={onDragEnd}>
          {boardContent}
        </DragDropContext>
      ) : (
        boardContent
      )}

      {/* Extra content (modals, prompts, etc.) */}
      {children}
    </div>
  );
}

export default KanbanBoard;

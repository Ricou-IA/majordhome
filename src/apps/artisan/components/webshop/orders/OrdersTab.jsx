/** OrdersTab — kanban des commandes boutique (5 colonnes glissables + 2 repliées). */
import { ListeChoix } from '@/components/ui/liste-choix';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, RefreshCw } from 'lucide-react';
import { KanbanBoard } from '@apps/artisan/components/shared/KanbanBoard';
import { useWebshopOrders, useWebshopOrderActions } from '@hooks/useWebshop';
import { useCanAccess } from '@hooks/usePermissions';
import {
  ORDER_BOARD_COLUMNS, ORDER_SIDE_STATUSES, canMoveTo, matchesOrderSearch, orderTotalCents,
  resumeTransition,
} from '@/lib/webshop/orders';
import OrderCard from './OrderCard';
import OrderDrawer from './OrderDrawer';
import SideColumn from './SideColumn';

export default function OrdersTab() {
  const { orders, isLoading, error, refetch, updateOrder, deleteOrder, transitionOrder } = useWebshopOrders();
  const { can } = useCanAccess();
  const peutTraiter = can('boutique', 'traiter');
  const [channel, setChannel] = useState('');
  const [orderType, setOrderType] = useState('');
  const [openId, setOpenId] = useState(null);

  const visible = useMemo(
    () => orders.filter((o) => (!channel || o.channel === channel) && (!orderType || o.order_type === orderType)),
    [orders, channel, orderType],
  );
  const boardOrders = useMemo(() => visible.filter((o) => !ORDER_SIDE_STATUSES.includes(o.status)), [visible]);
  const openOrder = orders.find((o) => o.id === openId) ?? null;
  const visibleIds = useMemo(() => visible.map((o) => o.id), [visible]);
  const actionsState = useWebshopOrderActions(visibleIds);
  const actionsOf = (id) => actionsState.actionsByOrder.get(id) ?? [];

  // Toast d'une transition : jamais « succès » si un envoi a échoué (cf. resumeTransition).
  const transition = async (order, to) => {
    try {
      const res = await transitionOrder({ id: order.id, to });
      const { tone, message } = resumeTransition(to, res?.actions);
      (tone === 'success' ? toast.success : toast.warning)(`${order.order_number} · ${message}`);
      return true;
    } catch (err) {
      toast.error(`Changement refusé : ${err.message}`);
      return false;
    }
  };

  const handleDragEnd = async (result) => {
    const order = orders.find((o) => o.id === result.draggableId);
    const to = result.destination?.droppableId;
    if (!order || !canMoveTo(order.status, to)) return;
    if (!peutTraiter) { toast.error('Vos droits ne permettent pas de traiter les commandes'); return; }
    await transition(order, to);
  };

  if (isLoading) return <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-secondary-400" /></div>;
  if (error) return <div className="text-center py-12 text-red-600 text-sm">Chargement des commandes impossible : {error.message}</div>;

  return (
    <div className="space-y-4">
      <KanbanBoard
        items={boardOrders}
        columns={ORDER_BOARD_COLUMNS}
        groupBy="status"
        renderCard={(o) => <OrderCard order={o} actions={actionsOf(o.id)} />}
        onCardClick={(o) => setOpenId(o.id)}
        onDragEnd={handleDragEnd}
        searchFilter={matchesOrderSearch}
        searchPlaceholder="N°, client, ville, email"
        columnAmount={(items) => items.reduce((s, o) => s + orderTotalCents(o), 0) / 100}
        emptyMessage="Aucune commande"
        headerLeft={(
          <div className="flex items-center gap-2">
            <div className="w-44">
              <ListeChoix
                libelle="Canal"
                value={channel}
                onChange={setChannel}
                options={[
                  { value: '', label: 'Tous les canaux' },
                  { value: 'particulier', label: 'Particulier' },
                  { value: 'pro', label: 'Pro / concessionnaire' },
                ]}
              />
            </div>
            <div className="w-48">
              <ListeChoix
                libelle="Type de commande"
                value={orderType}
                onChange={setOrderType}
                options={[
                  { value: '', label: 'Tous les types' },
                  { value: 'vente_directe', label: 'Vente directe' },
                  { value: 'vente_installation', label: 'Vente + installation' },
                ]}
              />
            </div>
          </div>
        )}
        headerRight={(
          <button type="button" onClick={() => refetch()} className="p-2 text-secondary-400 hover:text-secondary-700" title="Actualiser">
            <RefreshCw className="w-4 h-4" />
          </button>
        )}
      />
      {ORDER_SIDE_STATUSES.map((s) => (
        <SideColumn key={s} status={s} orders={visible.filter((o) => o.status === s)} actionsOf={actionsOf} onOpen={(o) => setOpenId(o.id)} />
      ))}
      {openOrder && (
        <OrderDrawer
          key={openOrder.id}
          order={openOrder}
          onClose={() => setOpenId(null)}
          lectureSeule={!peutTraiter}
          updateOrder={updateOrder}
          deleteOrder={deleteOrder}
          onTransition={(to) => transition(openOrder, to)}
          actions={actionsOf(openOrder.id)}
          actionsLoading={actionsState.isLoading}
          actionsError={actionsState.error}
          onRetry={actionsState.retryAction}
          retryingId={actionsState.retryingId}
        />
      )}
    </div>
  );
}

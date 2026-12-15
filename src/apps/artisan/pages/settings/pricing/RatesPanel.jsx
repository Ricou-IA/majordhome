/**
 * RatesPanel.jsx — tarifs par zone et type d'équipement.
 */

import { useState } from 'react';
import { FormField, TextInput } from '../../../components/FormFields';
import { formatEuro } from '@/lib/utils';
import { Loader2, Grid3x3 } from 'lucide-react';
import { toast } from 'sonner';
import { ModalShell } from './ui';

// =============================================================================
// ONGLET TARIFS (matrice zone × type)
// =============================================================================

export function RatesPanel({ admin }) {
  // Map (zone_id, equipment_type_id) → rate row
  const rateMap = {};
  for (const r of admin.rates) {
    rateMap[`${r.zone_id}_${r.equipment_type_id}`] = r;
  }

  const activeZones = admin.zones.filter((z) => z.is_active);
  const activeTypes = admin.equipmentTypes.filter((t) => t.is_active);

  const [editing, setEditing] = useState(null);

  if (activeZones.length === 0 || activeTypes.length === 0) {
    return (
      <div className="text-center py-12 text-secondary-500">
        <Grid3x3 className="w-10 h-10 mx-auto mb-2 opacity-40" />
        <p>Créez d&apos;abord au moins une zone et un type d&apos;équipement pour saisir des tarifs.</p>
      </div>
    );
  }

  return (
    <div>
      <p className="text-sm text-secondary-500 mb-4">
        Cliquez sur une cellule pour saisir ou modifier le tarif (zone × type d&apos;équipement).
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-secondary-200 text-left text-secondary-500">
              <th className="py-2 pr-3 font-medium sticky left-0 bg-white">Type</th>
              {activeZones.map((z) => (
                <th key={z.id} className="py-2 pr-3 font-medium text-right whitespace-nowrap">
                  {z.label}
                  <span className="block text-xs text-secondary-400 font-normal">{z.code}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {activeTypes.map((type) => (
              <tr key={type.id} className="border-b border-secondary-100">
                <td className="py-2 pr-3 sticky left-0 bg-white">
                  <div className="font-medium text-secondary-900">{type.label}</div>
                  <div className="text-xs text-secondary-400 font-mono">{type.code}</div>
                </td>
                {activeZones.map((zone) => {
                  const rate = rateMap[`${zone.id}_${type.id}`];
                  return (
                    <td key={zone.id} className="py-2 pr-3 text-right">
                      <button
                        onClick={() => setEditing({ zone, type, rate })}
                        className="px-3 py-1 rounded hover:bg-secondary-100 min-w-[80px]"
                      >
                        {rate ? (
                          <span className="font-medium text-secondary-900">{formatEuro(rate.price)}</span>
                        ) : (
                          <span className="text-secondary-300">—</span>
                        )}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <RateModal
          editing={editing}
          onClose={() => setEditing(null)}
          onSave={async (payload) => {
            try {
              await admin.upsertRate.mutateAsync({
                zone_id: editing.zone.id,
                equipment_type_id: editing.type.id,
                ...payload,
              });
              toast.success('Tarif enregistré');
              setEditing(null);
            } catch (err) {
              toast.error(err?.message || 'Erreur');
            }
          }}
          onDelete={editing.rate ? async () => {
            if (!window.confirm('Supprimer ce tarif ?')) return;
            try {
              await admin.deleteRate.mutateAsync(editing.rate.id);
              toast.success('Tarif supprimé');
              setEditing(null);
            } catch (err) {
              toast.error(err?.message || 'Erreur');
            }
          } : null}
          isSaving={admin.upsertRate.isPending || admin.deleteRate.isPending}
        />
      )}
    </div>
  );
}

function RateModal({ editing, onClose, onSave, onDelete, isSaving }) {
  const [price, setPrice] = useState(editing.rate?.price?.toString() || '');
  const [unitPrice, setUnitPrice] = useState(editing.rate?.unit_price?.toString() || '0');

  const handleSubmit = (e) => {
    e.preventDefault();
    const p = parseFloat(price);
    if (isNaN(p) || p < 0) {
      toast.error('Prix invalide');
      return;
    }
    onSave({ price: p, unit_price: parseFloat(unitPrice) || 0 });
  };

  return (
    <ModalShell title="Tarif" onClose={onClose}>
      <p className="text-sm text-secondary-500 mb-4">
        <span className="font-medium">{editing.zone.label}</span> × <span className="font-medium">{editing.type.label}</span>
      </p>
      <form onSubmit={handleSubmit} className="space-y-4">
        <FormField label="Prix de base HT (€)" required>
          <TextInput value={price} onChange={setPrice} type="number" step="0.01" min="0" placeholder="0,00" />
        </FormField>
        {editing.type.has_unit_pricing && (
          <FormField label={`Prix par ${editing.type.unit_label || 'unité'} supplémentaire (€)`}>
            <TextInput value={unitPrice} onChange={setUnitPrice} type="number" step="0.01" min="0" />
          </FormField>
        )}
        <div className="flex justify-between gap-3 pt-4 border-t">
          {onDelete ? (
            <button type="button" onClick={onDelete} disabled={isSaving} className="btn-secondary text-red-600 hover:bg-red-50">
              Supprimer
            </button>
          ) : <span />}
          <div className="flex gap-3">
            <button type="button" onClick={onClose} className="btn-secondary">Annuler</button>
            <button type="submit" disabled={isSaving} className="btn-primary">
              {isSaving && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
              Enregistrer
            </button>
          </div>
        </div>
      </form>
    </ModalShell>
  );
}

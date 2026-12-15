/**
 * DiscountsPanel.jsx — remises de volume.
 */

import { useState } from 'react';
import { FormField, TextInput } from '../../../components/FormFields';
import { Loader2, Percent } from 'lucide-react';
import { toast } from 'sonner';
import { ToolbarHeader, ActionButtons, ModalShell } from './ui';

// =============================================================================
// ONGLET REMISES VOLUME
// =============================================================================

export function DiscountsPanel({ admin }) {
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);

  const handleDelete = async (discount) => {
    try {
      await admin.deleteDiscount.mutateAsync(discount.id);
      toast.success('Remise supprimée');
    } catch (err) {
      toast.error(err?.message || 'Erreur');
    }
  };

  return (
    <div>
      <ToolbarHeader
        title="Remises"
        count={admin.discounts.length}
        addLabel="Remise"
        onAdd={() => { setEditing(null); setShowModal(true); }}
      />
      <p className="text-xs text-secondary-400 mb-4">La remise applicable est celle dont le seuil &quot;min équipements&quot; est le plus élevé (et atteint).</p>

      {admin.discounts.length === 0 ? (
        <div className="text-center py-12 text-secondary-500">
          <Percent className="w-10 h-10 mx-auto mb-2 opacity-40" />
          <p>Aucune remise volume</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-secondary-200 text-left text-secondary-500">
                <th className="py-2 pr-3 font-medium">Libellé</th>
                <th className="py-2 pr-3 font-medium text-right">Seuil équipements</th>
                <th className="py-2 pr-3 font-medium text-right">Remise %</th>
                <th className="py-2 pr-3 font-medium text-center">Actif</th>
                <th className="py-2 w-20"></th>
              </tr>
            </thead>
            <tbody>
              {admin.discounts.map((discount) => (
                <tr key={discount.id} className="border-b border-secondary-100">
                  <td className="py-2 pr-3 font-medium text-secondary-900">{discount.label}</td>
                  <td className="py-2 pr-3 text-right">≥ {discount.min_equipments}</td>
                  <td className="py-2 pr-3 text-right font-medium">{discount.discount_percent}%</td>
                  <td className="py-2 pr-3 text-center">{discount.is_active ? '✓' : '—'}</td>
                  <td className="py-2 pr-3">
                    <ActionButtons
                      onEdit={() => { setEditing(discount); setShowModal(true); }}
                      onDelete={() => handleDelete(discount)}
                      nom={discount.label}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showModal && (
        <DiscountModal
          discount={editing}
          onClose={() => { setShowModal(false); setEditing(null); }}
          onSave={async (payload) => {
            try {
              if (editing) await admin.updateDiscount.mutateAsync({ id: editing.id, payload });
              else await admin.createDiscount.mutateAsync(payload);
              toast.success('Remise enregistrée');
              setShowModal(false);
              setEditing(null);
            } catch (err) {
              toast.error(err?.message || 'Erreur');
            }
          }}
          isSaving={admin.createDiscount.isPending || admin.updateDiscount.isPending}
        />
      )}
    </div>
  );
}

function DiscountModal({ discount, onClose, onSave, isSaving }) {
  const [form, setForm] = useState({
    label: discount?.label || '',
    min_equipments: discount?.min_equipments ?? 2,
    discount_percent: discount?.discount_percent ?? 5,
    is_active: discount?.is_active ?? true,
  });

  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!form.label.trim()) {
      toast.error('Libellé requis');
      return;
    }
    onSave({
      label: form.label.trim(),
      min_equipments: parseInt(form.min_equipments, 10),
      discount_percent: parseFloat(form.discount_percent),
      is_active: form.is_active,
    });
  };

  return (
    <ModalShell title={discount ? 'Modifier la remise' : 'Nouvelle remise'} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <FormField label="Libellé" required>
          <TextInput value={form.label} onChange={(v) => set('label', v)} placeholder="Pack multi-équipements" />
        </FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField label="Seuil équipements" required>
            <TextInput value={form.min_equipments} onChange={(v) => set('min_equipments', v)} type="number" min="1" />
          </FormField>
          <FormField label="Remise (%)" required>
            <TextInput value={form.discount_percent} onChange={(v) => set('discount_percent', v)} type="number" step="0.5" min="0" max="100" />
          </FormField>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} />
          Active
        </label>
        <div className="flex justify-end gap-3 pt-4 border-t">
          <button type="button" onClick={onClose} className="btn-secondary">Annuler</button>
          <button type="submit" disabled={isSaving} className="btn-primary">
            {isSaving && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
            {discount ? 'Enregistrer' : 'Créer'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

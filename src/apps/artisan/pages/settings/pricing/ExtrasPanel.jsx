/**
 * ExtrasPanel.jsx — options payantes.
 */

import { useState } from 'react';
import { FormField, TextInput } from '../../../components/FormFields';
import { formatEuro } from '@/lib/utils';
import { Loader2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { ToolbarHeader, ActionButtons, ModalShell } from './ui';
import { prochainOrdre } from './ordre';

// =============================================================================
// ONGLET EXTRAS
// =============================================================================

export function ExtrasPanel({ admin }) {
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);

  const handleDelete = async (extra) => {
    try {
      await admin.deleteExtra.mutateAsync(extra.id);
      toast.success('Option supprimée');
    } catch (err) {
      toast.error(err?.message || 'Erreur');
    }
  };

  return (
    <div>
      <ToolbarHeader
        title="Options"
        count={admin.extras.length}
        addLabel="Option"
        onAdd={() => { setEditing(null); setShowModal(true); }}
      />

      {admin.extras.length === 0 ? (
        <div className="text-center py-12 text-secondary-500">
          <Sparkles className="w-10 h-10 mx-auto mb-2 opacity-40" />
          <p>Aucune option supplémentaire</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-secondary-200 text-left text-secondary-500">
                <th className="py-2 pr-3 font-medium">Code</th>
                <th className="py-2 pr-3 font-medium">Libellé</th>
                <th className="py-2 pr-3 font-medium text-right">Prix unitaire</th>
                <th className="py-2 pr-3 font-medium">Unité</th>
                <th className="py-2 pr-3 font-medium text-center">Actif</th>
                <th className="py-2 w-20"></th>
              </tr>
            </thead>
            <tbody>
              {admin.extras.map((extra) => (
                <tr key={extra.id} className="border-b border-secondary-100">
                  <td className="py-2 pr-3 font-mono text-xs">{extra.code}</td>
                  <td className="py-2 pr-3 font-medium text-secondary-900">{extra.label}</td>
                  <td className="py-2 pr-3 text-right">{formatEuro(extra.price_per_unit)}</td>
                  <td className="py-2 pr-3 text-secondary-500 text-xs">{extra.unit_label || '—'}</td>
                  <td className="py-2 pr-3 text-center">{extra.is_active ? '✓' : '—'}</td>
                  <td className="py-2 pr-3">
                    <ActionButtons
                      onEdit={() => { setEditing(extra); setShowModal(true); }}
                      onDelete={() => handleDelete(extra)}
                      nom={extra.label}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showModal && (
        <ExtraModal
          extra={editing}
          nextSortOrder={prochainOrdre(admin.extras)}
          onClose={() => { setShowModal(false); setEditing(null); }}
          onSave={async (payload) => {
            try {
              if (editing) await admin.updateExtra.mutateAsync({ id: editing.id, payload });
              else await admin.createExtra.mutateAsync(payload);
              toast.success('Option enregistrée');
              setShowModal(false);
              setEditing(null);
            } catch (err) {
              toast.error(err?.message || 'Erreur');
            }
          }}
          isSaving={admin.createExtra.isPending || admin.updateExtra.isPending}
        />
      )}
    </div>
  );
}

function ExtraModal({ extra, nextSortOrder, onClose, onSave, isSaving }) {
  const [form, setForm] = useState({
    code: extra?.code || '',
    label: extra?.label || '',
    price_per_unit: extra?.price_per_unit?.toString() || '0',
    unit_label: extra?.unit_label || '',
    is_active: extra?.is_active ?? true,
  });

  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!form.code.trim() || !form.label.trim()) {
      toast.error('Code et libellé requis');
      return;
    }
    onSave({
      code: form.code.trim().toUpperCase(),
      label: form.label.trim(),
      price_per_unit: parseFloat(form.price_per_unit) || 0,
      unit_label: form.unit_label.trim() || null,
      sort_order: extra ? (extra.sort_order ?? 0) : nextSortOrder,
      is_active: form.is_active,
    });
  };

  return (
    <ModalShell title={extra ? 'Modifier l\'option' : 'Nouvelle option'} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <FormField label="Code" required>
            <TextInput value={form.code} onChange={(v) => set('code', v)} placeholder="GAINE, ..." />
          </FormField>
          <FormField label="Libellé" required>
            <TextInput value={form.label} onChange={(v) => set('label', v)} />
          </FormField>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <FormField label="Prix unitaire HT (€)" required>
            <TextInput value={form.price_per_unit} onChange={(v) => set('price_per_unit', v)} type="number" step="0.01" min="0" />
          </FormField>
          <FormField label="Libellé unité">
            <TextInput value={form.unit_label} onChange={(v) => set('unit_label', v)} placeholder="mètre, pièce, ..." />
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
            {extra ? 'Enregistrer' : 'Créer'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

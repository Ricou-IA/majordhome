/**
 * ZonesPanel.jsx — zones tarifaires.
 */

import { useState } from 'react';
import { FormField, TextInput, TextArea } from '../../../components/FormFields';
import { formatEuro } from '@/lib/utils';
import { Loader2, MapPin } from 'lucide-react';
import { toast } from 'sonner';
import { ToolbarHeader, ActionButtons, ModalShell } from './ui';
import { prochainOrdre } from './ordre';

// Helpers UI (ToolbarHeader, ActionButtons, ModalShell) : ./pricing/ui.jsx

// =============================================================================
// ONGLET ZONES
// =============================================================================

export function ZonesPanel({ admin }) {
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);

  const handleDelete = async (zone) => {
    try {
      await admin.deleteZone.mutateAsync(zone.id);
      toast.success('Zone supprimée');
    } catch (err) {
      toast.error(err?.message || 'Erreur');
    }
  };

  return (
    <div>
      <ToolbarHeader
        title="Zones"
        count={admin.zones.length}
        addLabel="Zone"
        onAdd={() => { setEditing(null); setShowModal(true); }}
      />

      {admin.zones.length === 0 ? (
        <div className="text-center py-12 text-secondary-500">
          <MapPin className="w-10 h-10 mx-auto mb-2 opacity-40" />
          <p>Aucune zone tarifaire — créez-en une pour démarrer</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-secondary-200 text-left text-secondary-500">
                <th className="py-2 pr-3 font-medium">Code</th>
                <th className="py-2 pr-3 font-medium">Libellé</th>
                <th className="py-2 pr-3 font-medium">Départements</th>
                <th className="py-2 pr-3 font-medium text-right">Supplément</th>
                <th className="py-2 pr-3 font-medium text-center">Défaut</th>
                <th className="py-2 pr-3 font-medium text-center">Actif</th>
                <th className="py-2 w-20"></th>
              </tr>
            </thead>
            <tbody>
              {admin.zones.map((zone) => (
                <tr key={zone.id} className="border-b border-secondary-100">
                  <td className="py-2 pr-3 font-mono text-xs">{zone.code}</td>
                  <td className="py-2 pr-3 font-medium text-secondary-900">{zone.label}</td>
                  <td className="py-2 pr-3 text-secondary-500 text-xs">{(zone.departments || []).join(', ') || '—'}</td>
                  <td className="py-2 pr-3 text-right">{formatEuro(zone.supplement || 0)}</td>
                  <td className="py-2 pr-3 text-center">{zone.is_default ? '✓' : ''}</td>
                  <td className="py-2 pr-3 text-center">{zone.is_active ? '✓' : '—'}</td>
                  <td className="py-2 pr-3">
                    <ActionButtons
                      onEdit={() => { setEditing(zone); setShowModal(true); }}
                      onDelete={() => handleDelete(zone)}
                      nom={zone.label}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showModal && (
        <ZoneModal
          zone={editing}
          nextSortOrder={prochainOrdre(admin.zones)}
          onClose={() => { setShowModal(false); setEditing(null); }}
          onSave={async (payload) => {
            try {
              if (editing) await admin.updateZone.mutateAsync({ id: editing.id, payload });
              else await admin.createZone.mutateAsync(payload);
              toast.success('Zone enregistrée');
              setShowModal(false);
              setEditing(null);
            } catch (err) {
              toast.error(err?.message || 'Erreur');
            }
          }}
          isSaving={admin.createZone.isPending || admin.updateZone.isPending}
        />
      )}
    </div>
  );
}

function ZoneModal({ zone, nextSortOrder, onClose, onSave, isSaving }) {
  const [form, setForm] = useState({
    code: zone?.code || '',
    label: zone?.label || '',
    description: zone?.description || '',
    departments: (zone?.departments || []).join(', '),
    supplement: zone?.supplement?.toString() || '0',
    is_default: zone?.is_default || false,
    is_active: zone?.is_active ?? true,
    min_driving_minutes: zone?.min_driving_minutes ?? '',
    max_driving_minutes: zone?.max_driving_minutes ?? '',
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
      description: form.description.trim() || null,
      departments: form.departments.split(',').map((d) => d.trim()).filter(Boolean),
      supplement: parseFloat(form.supplement) || 0,
      is_default: form.is_default,
      is_active: form.is_active,
      sort_order: zone ? (zone.sort_order ?? 0) : nextSortOrder,
      min_driving_minutes: form.min_driving_minutes === '' ? null : parseInt(form.min_driving_minutes, 10),
      max_driving_minutes: form.max_driving_minutes === '' ? null : parseInt(form.max_driving_minutes, 10),
    });
  };

  return (
    <ModalShell title={zone ? 'Modifier la zone' : 'Nouvelle zone'} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <FormField label="Code" required>
            <TextInput value={form.code} onChange={(v) => set('code', v)} placeholder="HZ, Z1, ..." />
          </FormField>
          <FormField label="Libellé" required>
            <TextInput value={form.label} onChange={(v) => set('label', v)} placeholder="Hors zone" />
          </FormField>
        </div>
        <FormField label="Description">
          <TextArea value={form.description} onChange={(v) => set('description', v)} rows={2} />
        </FormField>
        <FormField label="Départements (codes 2 chiffres, séparés par virgules)">
          <TextInput value={form.departments} onChange={(v) => set('departments', v)} placeholder="81, 82, 31" />
        </FormField>
        <div className="grid grid-cols-3 gap-3">
          <FormField label="Supplément (€)">
            <TextInput value={form.supplement} onChange={(v) => set('supplement', v)} type="number" step="0.01" min="0" />
          </FormField>
          <FormField label="Trajet minimum (min)">
            <TextInput value={form.min_driving_minutes} onChange={(v) => set('min_driving_minutes', v)} type="number" min="0" />
          </FormField>
          <FormField label="Trajet maximum (min)">
            <TextInput value={form.max_driving_minutes} onChange={(v) => set('max_driving_minutes', v)} type="number" min="0" />
          </FormField>
        </div>
        <div className="flex gap-4 pt-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.is_default} onChange={(e) => set('is_default', e.target.checked)} />
            Zone par défaut
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} />
            Active
          </label>
        </div>
        <div className="flex justify-end gap-3 pt-4 border-t">
          <button type="button" onClick={onClose} className="btn-secondary">Annuler</button>
          <button type="submit" disabled={isSaving} className="btn-primary">
            {isSaving && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
            {zone ? 'Enregistrer' : 'Créer'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

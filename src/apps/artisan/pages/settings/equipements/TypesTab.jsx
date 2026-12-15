/**
 * equipements/TypesTab.jsx — Settings → Équipements → onglet « Types »
 * ============================================================================
 * Le RÉFÉRENTIEL des types d'équipement (socle) : code, libellé, catégorie,
 * actif. Ce qui VALORISE un type pour l'entretien (durée, unités, mois
 * déconseillés) vit dans Settings → Tarification → « Durées d'entretien »
 * (pricing/DureesTab.jsx) — même table `pricing_equipment_types`, deux natures,
 * séparées à l'écran pour le découpage par module (Eric, 2026-09-13).
 * Le code n'est jamais saisi : calculé du libellé à la création (codeDepuisLibelle),
 * puis immuable — le site vitrine et les icônes désignent les types par code, un
 * renommage à l'édition les casserait en silence. Une catégorie absente se crée
 * depuis la liste (« Créer « … » »), sans quitter la fenêtre.
 * ============================================================================
 */
import { Combobox } from '@/components/ui/combobox';
import { useState } from 'react';
import { Loader2, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { FormField, TextInput } from '@apps/artisan/components/FormFields';
import { ToolbarHeader, ActionButtons, ModalShell } from '../pricing/ui';
import { prochainOrdre } from '../pricing/ordre';
import { GABARITS_RECEPTION, LIBELLES_GABARIT, GABARIT_GENERIQUE, normaliserGabarit } from '@/lib/pvPoints';
import { CATEGORIE_LIBRE, codeDepuisLibelle } from '@/lib/activite/metiers';

export function TypesPanel({ admin }) {
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);

  const handleDelete = async (type) => {
    try {
      await admin.deleteEquipmentType.mutateAsync(type.id);
      toast.success('Type supprimé');
    } catch (err) {
      toast.error(err?.message || 'Erreur');
    }
  };

  /** Catégorie créée d'un nom depuis la fenêtre du type. Rend son id, ou null (refus déjà annoncé). */
  const creerCategorie = async (nom) => {
    const code = codeDepuisLibelle(nom, admin.categories.map((c) => c.code));
    if (!code) { toast.error('Donnez un nom à la catégorie'); return null; }
    try {
      const cat = await admin.createCategory.mutateAsync({
        code, label: nom, sort_order: prochainOrdre(admin.categories), is_active: true, ...CATEGORIE_LIBRE,
      });
      toast.success(`Catégorie « ${nom} » créée`);
      return cat;
    } catch (err) {
      toast.error(err?.message || 'Erreur');
      return null;
    }
  };

  const libelleCategorie = (id) => admin.categories.find((c) => c.id === id)?.label || '—';

  return (
    <div>
      <ToolbarHeader
        title="Types"
        count={admin.equipmentTypes.length}
        addLabel="Type"
        onAdd={() => { setEditing(null); setShowModal(true); }}
      />

      {admin.equipmentTypes.length === 0 ? (
        <div className="text-center py-12 text-secondary-500">
          <Wrench className="w-10 h-10 mx-auto mb-2 opacity-40" />
          <p>Aucun type d&apos;équipement — chaque type appartient à une catégorie</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-secondary-200 text-left text-secondary-500">
                <th className="py-2 pr-3 font-medium">Libellé</th>
                <th className="py-2 pr-3 font-medium">Catégorie</th>
                <th className="py-2 pr-3 font-medium">PV de réception</th>
                <th className="py-2 pr-3 font-medium text-center">Actif</th>
                <th className="py-2 w-20"></th>
              </tr>
            </thead>
            <tbody>
              {admin.equipmentTypes.map((type) => (
                <tr key={type.id} className="border-b border-secondary-100">
                  <td className="py-2 pr-3 font-medium text-secondary-900">{type.label}</td>
                  <td className="py-2 pr-3 text-secondary-500 text-xs">{libelleCategorie(type.category_id)}</td>
                  <td className="py-2 pr-3 text-secondary-500 text-xs">{LIBELLES_GABARIT[normaliserGabarit(type.reception_profile)]}</td>
                  <td className="py-2 pr-3 text-center">{type.is_active ? '✓' : '—'}</td>
                  <td className="py-2 pr-3">
                    <ActionButtons
                      onEdit={() => { setEditing(type); setShowModal(true); }}
                      onDelete={() => handleDelete(type)}
                      nom={type.label}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showModal && (
        <TypeModal
          type={editing}
          nextSortOrder={prochainOrdre(admin.equipmentTypes)}
          codesPris={admin.equipmentTypes.map((t) => t.code)}
          onCreerCategorie={creerCategorie}
          categories={admin.categories.filter((c) => c.is_active || c.id === editing?.category_id)}
          onClose={() => { setShowModal(false); setEditing(null); }}
          onSave={async (payload) => {
            try {
              if (editing) await admin.updateEquipmentType.mutateAsync({ id: editing.id, payload });
              else await admin.createEquipmentType.mutateAsync(payload);
              toast.success('Type enregistré');
              setShowModal(false);
              setEditing(null);
            } catch (err) {
              toast.error(err?.message || 'Erreur');
            }
          }}
          isSaving={admin.createEquipmentType.isPending || admin.updateEquipmentType.isPending}
        />
      )}
    </div>
  );
}

function TypeModal({ type, categories = [], nextSortOrder, codesPris = [], onCreerCategorie, onClose, onSave, isSaving }) {
  const isEdit = !!type;
  // Catégorie créée dans cette fenêtre : proposée tout de suite, sans attendre la relecture du référentiel.
  const [creee, setCreee] = useState(null);
  const [form, setForm] = useState({
    label: type?.label || '',
    category_id: type?.category_id || '',
    reception_profile: type ? normaliserGabarit(type.reception_profile) : GABARIT_GENERIQUE,
    is_active: type?.is_active ?? true,
  });
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  const liste = creee && !categories.some((c) => c.id === creee.id) ? [...categories, creee] : categories;

  const creerCategorie = async (nom) => {
    const cat = await onCreerCategorie(nom);
    if (cat) { setCreee(cat); set('category_id', cat.id); }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const code = isEdit ? null : codeDepuisLibelle(form.label, codesPris);
    if (!form.label.trim() || (!isEdit && !code)) {
      toast.error('Libellé requis');
      return;
    }
    if (!form.category_id) {
      toast.error('Choisissez une catégorie, ou tapez son nom pour la créer');
      return;
    }
    // Mise à jour PARTIELLE : les champs d'entretien (durée, unités, mois) ne
    // sont pas envoyés, donc jamais écrasés (cf. pricingService.updateEquipmentType).
    onSave({
      ...(isEdit ? {} : { code, sort_order: nextSortOrder }),
      label: form.label.trim(),
      category_id: form.category_id,
      reception_profile: form.reception_profile,
      is_active: form.is_active,
    });
  };

  return (
    <ModalShell title={isEdit ? 'Modifier le type' : 'Nouveau type'} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <FormField label="Libellé" required>
          <TextInput value={form.label} onChange={(v) => set('label', v)} placeholder="Cheminée ouverte" />
        </FormField>
        <FormField label="Catégorie" required>
          <Combobox
            value={form.category_id}
            onChange={(v) => set('category_id', v)}
            libelle="Catégorie"
            onCreer={creerCategorie}
            options={[
              { value: '', label: '— Choisir —' },
              ...liste.map((c) => ({ value: c.id, label: `${c.label}${c.is_active ? '' : ' (inactive)'}` })),
            ]}
          />
          <p className="text-xs text-secondary-400 mt-1">Porte le gabarit du certificat et la TVA. Absente de la liste : tapez son nom pour la créer.</p>
        </FormField>
        <FormField label="Gabarit du PV de réception">
          <Combobox
            value={form.reception_profile}
            onChange={(v) => set('reception_profile', v)}
            libelle="Gabarit du PV de réception"
            options={GABARITS_RECEPTION.map((code) => ({ value: code, label: LIBELLES_GABARIT[code] }))}
          />
          <p className="text-xs text-secondary-400 mt-1">Points que l&apos;entreprise déclare et que le client confirme sur le PV de réception de ce type d&apos;équipement.</p>
        </FormField>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} />
          Actif
        </label>
        <p className="text-xs text-secondary-400">
          Durée d&apos;entretien, tarif unitaire et mois déconseillés se règlent dans Tarification → « Durées d&apos;entretien ».
        </p>
        <div className="flex justify-end gap-3 pt-4 border-t">
          <button type="button" onClick={onClose} className="btn-secondary">Annuler</button>
          <button type="submit" disabled={isSaving} className="btn-primary">
            {isSaving && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
            {isEdit ? 'Enregistrer' : 'Créer'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/**
 * SupplierManagement.jsx — Gestion fournisseurs et catalogue produits
 * ============================================================================
 * Page paramètres : CRUD fournisseurs + catalogue produits par fournisseur.
 * Accessible au rôle qui a `articles.edit` (team_leader par défaut, org_admin compris — Eric 2026-10-27) ; le connecteur
 * (identifiants Vault, correspondance des rayons) et l'harmonisation restent réservés à l'org_admin.
 * ============================================================================
 */

import { useState } from 'react';
import { useAuth } from '@contexts/AuthContext';
import { useSuppliers, useSupplierMutations } from '@hooks/useSuppliers';
import { messageErreurFournisseur } from '@/lib/catalogue/reglagesCataloguePublic';
import { Plus, Pencil, Trash2, ChevronRight, Building2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { MenuActions } from '@/components/ui/menu-actions';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { normaliser } from '@/lib/catalogue/recherchePieces';
import { SupplierFormModal } from './suppliers/SupplierFormModal';
import { ProductCatalog } from './suppliers/ProductCatalog';

// =============================================================================
// PAGE PRINCIPALE
// =============================================================================

export default function SupplierManagement() {
  const { organization } = useAuth();
  const orgId = organization?.id;

  const { suppliers, isLoading } = useSuppliers(orgId);
  const { createSupplier, updateSupplier, deactivateSupplier, isCreating, isUpdating } = useSupplierMutations(orgId);
  // Recherche par nom (brief UX P2-06), sans accents ni casse.
  const [rechercheFournisseur, setRechercheFournisseur] = useState('');
  const terme = normaliser(rechercheFournisseur).trim();
  const fournisseursAffiches = terme
    ? suppliers.filter((f) => normaliser(f.name).includes(terme))
    : suppliers;

  const [showModal, setShowModal] = useState(false);
  const [editSupplier, setEditSupplier] = useState(null);
  const [selectedSupplier, setSelectedSupplier] = useState(null);

  const handleSave = async (form) => {
    try {
      if (editSupplier) {
        await updateSupplier(editSupplier.id, form);
        toast.success('Fournisseur mis à jour');
      } else {
        await createSupplier(form);
        toast.success('Fournisseur créé');
      }
      setShowModal(false);
      setEditSupplier(null);
    } catch (err) {
      toast.error(messageErreurFournisseur(err, 'Erreur lors de la sauvegarde'));
    }
  };

  const [fournisseurARetirer, setFournisseurARetirer] = useState(null);
  const handleDelete = (supplier) => setFournisseurARetirer(supplier);
  const confirmerRetraitFournisseur = async () => {
    const supplier = fournisseurARetirer;
    setFournisseurARetirer(null);
    if (!supplier) return;
    try {
      await deactivateSupplier(supplier.id);
      toast.success('Fournisseur supprimé');
    } catch (err) {
      toast.error(err?.message || 'Erreur lors de la suppression');
    }
  };

  const modal = showModal && (
    <SupplierFormModal
      supplier={editSupplier}
      onClose={() => { setShowModal(false); setEditSupplier(null); }}
      onSave={handleSave}
      isSaving={isCreating || isUpdating}
    />
  );

  // Si un fournisseur est sélectionné → afficher son catalogue. La fiche se relit dans la liste (cache React Query)
  // pour refléter une modification faite depuis le bouton « Fiche fournisseur » sans quitter le catalogue.
  if (selectedSupplier) {
    const supplierCourant = suppliers.find((s) => s.id === selectedSupplier.id) || selectedSupplier;
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-2 text-sm text-secondary-500">
          <Link to="/settings" className="hover:text-secondary-700">Paramètres</Link>
          <span>/</span>
          <button onClick={() => setSelectedSupplier(null)} className="hover:text-secondary-700">Fournisseurs</button>
          <span>/</span>
          <span className="text-secondary-900">{supplierCourant.name}</span>
        </div>
        <div className="card">
          <ProductCatalog
            supplier={supplierCourant}
            orgId={orgId}
            onBack={() => setSelectedSupplier(null)}
            onEditSupplier={() => { setEditSupplier(supplierCourant); setShowModal(true); }}
          />
        </div>
        {modal}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-secondary-500">
        <Link to="/settings" className="hover:text-secondary-700">Paramètres</Link>
        <span>/</span>
        <span className="text-secondary-900">Fournisseurs</span>
      </div>

      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-secondary-900">Fournisseurs</h1>
          <p className="text-secondary-600">Gérez vos fournisseurs et leurs catalogues produits</p>
        </div>
        <button onClick={() => { setEditSupplier(null); setShowModal(true); }} className="btn-primary">
          <Plus className="w-4 h-4 mr-2" /> Fournisseur
        </button>
      </div>

      {/* La base du devis : articles Majord'home (un par ligne fournisseur, fusionnés quand communs) */}
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Link to="/settings/suppliers/articles" className="text-primary-700 hover:underline">Voir les articles</Link>
        <Link to="/settings/suppliers/harmoniser" className="text-primary-700 hover:underline">Associer les catalogues</Link>
        {suppliers.length > 5 && (
          <input
            type="search"
            value={rechercheFournisseur}
            onChange={(e) => setRechercheFournisseur(e.target.value)}
            placeholder="Rechercher un fournisseur"
            aria-label="Rechercher un fournisseur"
            className="ml-auto w-full sm:w-64 px-3 py-1.5 border border-secondary-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        )}
      </div>

      {/* Liste */}
      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="w-6 h-6 text-primary-600 animate-spin" />
        </div>
      ) : suppliers.length === 0 ? (
        <div className="card text-center py-12">
          <Building2 className="w-12 h-12 mx-auto text-secondary-300 mb-3" />
          <p className="text-secondary-500 mb-4">Aucun fournisseur</p>
          <button onClick={() => setShowModal(true)} className="btn-primary btn-sm mx-auto">
            <Plus className="w-4 h-4 mr-1" /> Ajouter un fournisseur
          </button>
        </div>
      ) : (
        <div className="grid gap-3">
          {fournisseursAffiches.length === 0 && (
            <p className="text-sm text-secondary-500">Aucun fournisseur ne correspond à « {rechercheFournisseur} ».</p>
          )}
          {fournisseursAffiches.map((supplier) => (
            <div
              key={supplier.id}
              className="card-hover flex items-center gap-4 cursor-pointer"
              onClick={() => setSelectedSupplier(supplier)}
            >
              <div className="w-10 h-10 rounded-lg bg-secondary-100 flex items-center justify-center flex-shrink-0">
                <Building2 className="w-5 h-5 text-secondary-500" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="font-medium text-secondary-900">{supplier.name}</h3>
                {(supplier.contact_name || supplier.city) && (
                  <p className="text-sm text-secondary-500 truncate">{[supplier.contact_name, supplier.city].filter(Boolean).join(' · ')}</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={(e) => { e.stopPropagation(); setEditSupplier(supplier); setShowModal(true); }}
                  className="p-2 hover:bg-secondary-100 rounded-lg"
                  title="Modifier"
                >
                  <Pencil className="w-4 h-4 text-secondary-500" />
                </button>
                {/* La ligne s'ouvre au clic : le menu ne doit pas l'ouvrir aussi. */}
                <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                  <MenuActions
                    libelle={`Autres actions sur ${supplier.name}`}
                    actions={[{ label: 'Supprimer le fournisseur', icon: Trash2, danger: true, onClick: () => handleDelete(supplier) }]}
                  />
                </span>
                <ChevronRight className="w-5 h-5 text-secondary-400" />
              </div>
            </div>
          ))}
        </div>
      )}

      {modal}
      <ConfirmDialog
        open={!!fournisseurARetirer}
        onOpenChange={(o) => { if (!o) setFournisseurARetirer(null); }}
        title={`Supprimer « ${fournisseurARetirer?.name || ''} » ?`}
        description="Le fournisseur et tout son catalogue disparaissent de la liste."
        confirmLabel="Supprimer"
        onConfirm={confirmerRetraitFournisseur}
      />
    </div>
  );
}

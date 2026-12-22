/**
 * ProductCatalog.jsx — catalogue des produits d'un fournisseur.
 */

import { Combobox } from '@/components/ui/combobox';
import { useState, useRef } from 'react';
import { useSupplierProducts, useProductMutations, useSupplierBrands, useSupplierGammes } from '@hooks/useSuppliers';
import { PRODUCT_CATEGORIES } from '@services/suppliers.service';
import { suppliersService } from '@services/suppliers.service';
import { formatEuro } from '@/lib/utils';
import ExcelJS from 'exceljs';
import {
  ArrowLeft, Plus, Pencil, Trash2, Package, Search, X, Loader2,
  Upload, FileSpreadsheet, FileUp,
} from 'lucide-react';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { MenuActions } from '@/components/ui/menu-actions';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ProductDocumentsPanel } from '../ProductDocumentsPanel';
import ProductDetailDrawer from '../ProductDetailDrawer';
import CatalogConnectorPanel from './CatalogConnectorPanel';
import ImportOffreCatalogueModal from './ImportOffreCatalogueModal';
import AspirateurFournisseur from './AspirateurFournisseur';
import { useCatalogItemsResume } from '@hooks/useCatalogItems';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { moduleActif } from '@/lib/modules';
import { photoDeLigne, autresFournisseurs } from '@/lib/catalogue/articleLigne.js';
import { logger } from '@lib/logger';
import { useQueryClient } from '@tanstack/react-query';
import { supplierKeys, catalogItemKeys } from '@hooks/cacheKeys';
import { preparerTarif, importerTarif, messageErreurTarif, bilanTarif } from '@/lib/catalogue/tarifFichier';
import { parseWorksheetRows, parseCsvText, downloadTemplate } from './importProduits';
import { ProductFormModal } from './ProductFormModal';

// =============================================================================
// CATALOGUE PRODUITS D'UN FOURNISSEUR
// =============================================================================

export function ProductCatalog({ supplier, orgId, onBack, onEditSupplier }) {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [kindFilter, setKindFilter] = useState('main');  // 'main' | 'accessory' | 'consumable'
  const [brandFilter, setBrandFilter] = useState('');
  const [gammeFilter, setGammeFilter] = useState('');
  const [page, setPage] = useState(0);
  const pageSize = 50;

  const { products, totalCount, isLoading, refetch } = useSupplierProducts(supplier.id, { search: debouncedSearch, kind: kindFilter, brand: brandFilter || null, gamme: gammeFilter || null, page, pageSize });
  // l'enrichissement vit sur l'ARTICLE (photo, autres fournisseurs) : la fiche le lit (retour d'Eric 2026-10-25)
  const { articles } = useCatalogItemsResume(orgId, products.map((p) => p.catalog_item_id));
  const { brands } = useSupplierBrands(orgId, supplier.id);
  const { gammes } = useSupplierGammes(orgId, supplier.id);
  // Compteurs par type (rapide : COUNT séparé)
  const { totalCount: mainCount } = useSupplierProducts(supplier.id, { kind: 'main', pageSize: 1 });
  const { totalCount: accessoryCount } = useSupplierProducts(supplier.id, { kind: 'accessory', pageSize: 1 });
  const { totalCount: consumableCount } = useSupplierProducts(supplier.id, { kind: 'consumable', pageSize: 1 });
  const { createProduct, updateProduct, deactivateProduct, isCreating, isUpdating } = useProductMutations(orgId, supplier.id);
  const [showModal, setShowModal] = useState(false);
  const [editProduct, setEditProduct] = useState(null);
  const [detailProductId, setDetailProductId] = useState(null);
  const [importing, setImporting] = useState(false);
  const [progressionImport, setProgressionImport] = useState(null);
  const queryClient = useQueryClient();
  const [importOffre, setImportOffre] = useState(false);
  // Lecture d'un PDF fournisseur et aspiration d'un site par l'IA : module Intelligence artificielle, pas l'offre de base.
  const { settings } = useOrgSettings();
  const moduleIa = moduleActif(settings, 'ia_service');
  const [docsProduct, setDocsProduct] = useState(null);
  const fileInputRef = useRef(null);
  const searchTimerRef = useRef(null);

  const handleSearch = (value) => {
    setSearch(value);
    clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => {
      setDebouncedSearch(value);
      setPage(0);
    }, 400);
  };

  const totalPages = Math.ceil(totalCount / pageSize);

  const handleSave = async (form) => {
    try {
      if (editProduct) {
        await updateProduct(editProduct.id, form);
        toast.success('Produit mis à jour');
      } else {
        // À la création, kind = onglet actif (Équipement/Accessoires/Consommables)
        await createProduct({ ...form, productKind: kindFilter });
        toast.success(kindFilter === 'accessory' ? 'Accessoire créé' : 'Produit créé');
      }
      setShowModal(false);
      setEditProduct(null);
    } catch (err) {
      toast.error(err?.message || 'Erreur lors de la sauvegarde');
    }
  };

  // Retrait confirmé dans l'application, jamais par window.confirm (brief UX, règle 2).
  const [produitARetirer, setProduitARetirer] = useState(null);
  const handleDelete = (product) => setProduitARetirer(product);
  const confirmerRetraitProduit = async () => {
    const product = produitARetirer;
    setProduitARetirer(null);
    if (!product) return;
    try {
      await deactivateProduct(product.id);
      toast.success('Produit supprimé');
    } catch (err) {
      toast.error(err?.message || 'Erreur lors de la suppression');
    }
  };

  const handleImportExcel = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // Reset input
    if (fileInputRef.current) fileInputRef.current.value = '';

    setImporting(true);
    try {
      const ext = file.name.toLowerCase().split('.').pop();
      let rows;
      if (ext === 'csv') {
        const text = await file.text();
        rows = parseCsvText(text);
      } else {
        const buffer = await file.arrayBuffer();
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(buffer);
        rows = parseWorksheetRows(wb.worksheets[0]);
      }

      if (rows.length === 0) {
        toast.error('Aucune ligne valide trouvée. Vérifiez que le fichier contient une colonne "Libellé Article". Utilisez le template pour le bon format.');
        return;
      }

      // Écrivain unique (supplier_tarif_import_lot → supplier_catalog_upsert) : les articles Arpet sont créés,
      // seule voie qui rend le tarif visible dans les devis. Rien n'est désactivé tant que tous les lots ne sont pas passés.
      const prep = preparerTarif(rows);
      if (prep.lignes.length === 0) {
        toast.error(bilanTarif(prep, { ok: false, envoyees: 0 }) || 'Aucune ligne avec une référence.');
        return;
      }
      const importId = `tarif-fichier_${crypto.randomUUID()}`;
      setProgressionImport({ faites: 0, total: prep.lignes.length });
      const resultat = await importerTarif({
        lignes: prep.lignes,
        envoyerLot: async (lot) => {
          const { data, error } = await suppliersService.importTarifLot(supplier.id, importId, lot);
          if (error) throw error;
          return data;
        },
        terminer: async (n) => {
          const { data, error } = await suppliersService.importTarifTerminer(supplier.id, importId, n);
          if (error) throw error;
          return data;
        },
        onProgression: (faites, total) => setProgressionImport({ faites, total }),
      });
      const bilan = bilanTarif(prep, resultat);
      if (resultat.ok) toast.success(bilan, { duration: 12000 });
      else toast.error(`${messageErreurTarif(resultat.erreur)} ${bilan}`, { duration: 20000 });
      if (prep.categoriesInconnues.length) {
        toast.warning(`Catégorie non reconnue, laissée vide : ${prep.categoriesInconnues.slice(0, 5).join(', ')}${prep.categoriesInconnues.length > 5 ? '…' : ''}`, { duration: 15000 });
      }
      queryClient.invalidateQueries({ queryKey: supplierKeys.all(orgId) });
      queryClient.invalidateQueries({ queryKey: catalogItemKeys.all(orgId) });
      refetch();
    } catch (err) {
      logger.error('[Import Excel]', err);
      toast.error(messageErreurTarif(err));
    } finally {
      setImporting(false);
      setProgressionImport(null);
    }
  };

  const categoryLabel = (code) => PRODUCT_CATEGORIES.find((c) => c.value === code)?.label || code || '—';

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button onClick={onBack} className="p-2 hover:bg-secondary-100 rounded-lg">
          <ArrowLeft className="w-5 h-5 text-secondary-600" />
        </button>
        <div className="flex-1 min-w-0">
          <h2 className="text-lg font-semibold text-secondary-900">{supplier.name}</h2>
          <p className="text-sm text-secondary-500 truncate">
            {[
              `${totalCount} produit${totalCount !== 1 ? 's' : ''}`,
              supplier.customer_account ? `compte client ${supplier.customer_account}` : null,
              supplier.contact_name,
              supplier.contact_phone,
              supplier.contact_email,
              supplier.city,
            ].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={onEditSupplier} className="btn-secondary btn-sm" title="Nom, contact, adresse, compte client, accès au compte en ligne, connexion catalogue">
            <Pencil className="w-4 h-4 mr-1" />
            Fiche fournisseur
          </button>
          {/* Import Excel */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.csv"
            onChange={handleImportExcel}
            className="hidden"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
            className="btn-secondary btn-sm"
          >
            {importing ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Upload className="w-4 h-4 mr-1" />}
            {progressionImport ? `Import ${progressionImport.faites.toLocaleString('fr-FR')} / ${progressionImport.total.toLocaleString('fr-FR')}` : 'Import Excel'}
          </button>
          {moduleIa && (
            <button onClick={() => setImportOffre(true)} className="btn-secondary btn-sm" title="Créer les références et mettre à jour les prix d'achat depuis le PDF d'une offre, d'un devis ou d'une facture du fournisseur">
              <FileUp className="w-4 h-4 mr-1" />
              Importer un devis ou une facture
            </button>
          )}
          <button onClick={() => { setEditProduct(null); setShowModal(true); }} className="btn-primary btn-sm">
            <Plus className="w-4 h-4 mr-1" />
            {kindFilter === 'accessory' ? 'Accessoire' : kindFilter === 'consumable' ? 'Consommable' : 'Produit'}
          </button>
        </div>
      </div>

      {supplier.connector && <CatalogConnectorPanel supplier={supplier} orgId={orgId} />}
      {moduleIa && supplier.site_url && <AspirateurFournisseur supplier={supplier} orgId={orgId} />}
      {importOffre && <ImportOffreCatalogueModal supplier={supplier} orgId={orgId} onClose={() => { setImportOffre(false); refetch(); }} />}

      {/* Import info + template download */}
      <div className="flex items-center justify-between bg-secondary-50 rounded px-3 py-2">
        <p className="text-xs text-secondary-400">
          <FileSpreadsheet className="w-3.5 h-3.5 inline mr-1" />
          Colonnes : Catégorie, Code Famille, Gamme, Marque, Libellé Article, Référence Fournisseurs, Code EAN, Tarif Public, Taux de Remise, Diamètre
        </p>
        <button onClick={downloadTemplate} className="text-xs text-primary-600 hover:text-primary-700 font-medium whitespace-nowrap ml-3">
          Télécharger template
        </button>
      </div>

      {/* Filtres par type */}
      <div className="flex items-center gap-1 border-b border-secondary-200">
        {[
          { value: 'main', label: 'Équipement', count: mainCount },
          { value: 'accessory', label: 'Accessoires', count: accessoryCount },
          ...(consumableCount > 0 ? [{ value: 'consumable', label: 'Consommables', count: consumableCount }] : []),
        ].map((tab) => (
          <button
            key={tab.value}
            type="button"
            onClick={() => { setKindFilter(tab.value); setPage(0); }}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              kindFilter === tab.value
                ? 'border-primary-500 text-primary-700'
                : 'border-transparent text-secondary-500 hover:text-secondary-700'
            }`}
          >
            {tab.label}
            <span className="ml-1.5 inline-flex items-center justify-center min-w-[1.5rem] px-1.5 py-0.5 text-xs bg-secondary-100 text-secondary-600 rounded">
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-secondary-400" />
        <input
          type="text"
          value={search}
          onChange={(e) => handleSearch(e.target.value)}
          placeholder="Rechercher un produit..."
          className="w-full pl-10 pr-8 py-2 border border-secondary-300 rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
        />
        {search && (
          <button onClick={() => { setSearch(''); setDebouncedSearch(''); setPage(0); }} className="absolute right-3 top-1/2 -translate-y-1/2">
            <X className="w-4 h-4 text-secondary-400" />
          </button>
        )}
      </div>

      {/* Filtres Marque / Gamme (900 articles BayWa : indispensables) */}
      {(brands.length > 1 || gammes.length > 1) && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {brands.length > 1 && (
            <Combobox value={brandFilter} onChange={(v) => { setBrandFilter(v); setPage(0); }} libelle="Marque" className="w-auto min-w-[11rem]"
              options={[{ value: '', label: `Toutes les marques (${brands.length})` }, ...brands.map((b) => ({ value: b, label: b }))]} />
          )}
          {gammes.length > 1 && (
            <Combobox value={gammeFilter} onChange={(v) => { setGammeFilter(v); setPage(0); }} libelle="Gamme" className="w-auto min-w-[11rem]"
              options={[{ value: '', label: `Toutes les gammes (${gammes.length})` }, ...gammes.map((g) => ({ value: g, label: g }))]} />
          )}
          {(brandFilter || gammeFilter) && (
            <button type="button" onClick={() => { setBrandFilter(''); setGammeFilter(''); setPage(0); }} className="text-xs text-secondary-500 hover:text-secondary-800 underline">Effacer les filtres</button>
          )}
          <span className="ml-auto text-xs text-secondary-400">Tri : marque puis libellé</span>
        </div>
      )}

      {/* Table */}
      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="w-6 h-6 text-primary-600 animate-spin" />
        </div>
      ) : products.length === 0 ? (
        <div className="text-center py-12 text-secondary-500">
          <Package className="w-10 h-10 mx-auto mb-2 opacity-40" />
          <p>{search ? 'Aucun produit trouvé' : 'Aucun produit — ajoutez-en un ou importez un fichier Excel'}</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-secondary-200 text-left text-secondary-500">
                <th className="py-2 pr-3 font-medium">Catégorie</th>
                <th className="py-2 pr-3 font-medium">Famille</th>
                <th className="py-2 pr-3 font-medium">Libellé</th>
                <th className="py-2 pr-3 font-medium">Réf.</th>
                <th className="py-2 pr-3 font-medium text-right">Tarif Public</th>
                <th className="py-2 pr-3 font-medium text-right">Remise</th>
                <th className="py-2 pr-3 font-medium text-right">Achat HT</th>
                <th className="py-2 pr-3 font-medium text-right">Vente HT</th>
                <th className="py-2 font-medium w-16"></th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <tr
                  key={product.id}
                  className="border-b border-secondary-100 hover:bg-secondary-50 cursor-pointer"
                  onClick={(e) => {
                    // Ne pas déclencher si clic sur un bouton d'action
                    if (e.target.closest('button')) return;
                    setDetailProductId(product.id);
                  }}
                >
                  <td className="py-2 pr-3 text-secondary-500 text-xs">{categoryLabel(product.category)}</td>
                  <td className="py-2 pr-3 text-secondary-500 text-xs">{product.code_famille || '—'}</td>
                  <td className="py-2 pr-3">
                    <div className="flex items-center gap-2">
                      {photoDeLigne(product, articles.get(product.catalog_item_id)) ? (
                        <img src={photoDeLigne(product, articles.get(product.catalog_item_id))} alt="" className="w-8 h-8 rounded object-cover flex-shrink-0 bg-secondary-100" />
                      ) : (
                        <div className="w-8 h-8 rounded bg-secondary-100 flex-shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="font-medium text-secondary-900 flex items-center gap-1.5 flex-wrap">
                          <span>{product.name}</span>
                          {product.brand && (
                            <span className="inline-flex items-center px-1 py-0.5 text-[11px] font-medium bg-secondary-100 text-secondary-600 rounded">
                              {product.brand}
                            </span>
                          )}
                          {product.fuel_type && (
                            <span className="inline-flex items-center px-1 py-0.5 text-[11px] font-medium bg-amber-50 text-amber-700 rounded">
                              {product.fuel_type}
                            </span>
                          )}
                        </div>
                        {product.gamme && <div className="text-xs text-secondary-400">{product.gamme}</div>}
                        {(() => {
                          const autres = autresFournisseurs(articles.get(product.catalog_item_id)?.fournisseurs, supplier.name);
                          return autres.length > 0 ? (
                            <Link to={`/catalogue?item=${product.catalog_item_id}`} onClick={(e) => e.stopPropagation()}
                              className="text-[11px] text-primary-700 hover:underline" title="Même article chez d'autres fournisseurs : ouvrir l'article">
                              aussi chez {autres.join(', ')}
                            </Link>
                          ) : null;
                        })()}
                      </div>
                    </div>
                  </td>
                  <td className="py-2 pr-3 text-secondary-500 text-xs">{product.reference || '—'}</td>
                  <td className="py-2 pr-3 text-right text-secondary-500">{product.tarif_public ? formatEuro(product.tarif_public) : '—'}</td>
                  <td className="py-2 pr-3 text-right text-secondary-500">{product.taux_remise ? `${product.taux_remise}%` : '—'}</td>
                  <td className="py-2 pr-3 text-right text-secondary-600">{formatEuro(product.purchase_price_ht)}</td>
                  <td className="py-2 pr-3 text-right font-medium text-secondary-900">{formatEuro(product.selling_price_ht)}</td>
                  <td className="py-2 text-right">
                    <div className="flex gap-1 justify-end">
                      <button
                        onClick={() => setDetailProductId(product.id)}
                        className="p-1.5 hover:bg-primary-50 rounded"
                        title="Fiche produit"
                      >
                        <Pencil className="w-3.5 h-3.5 text-primary-500" />
                      </button>
                      <MenuActions
                        libelle={`Autres actions sur ${product.name}`}
                        actions={[{ label: 'Supprimer le produit', icon: Trash2, danger: true, onClick: () => handleDelete(product) }]}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-2">
          <p className="text-xs text-secondary-400">
            {page * pageSize + 1}–{Math.min((page + 1) * pageSize, totalCount)} sur {totalCount}
          </p>
          <div className="flex gap-1">
            <button
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0}
              className="px-3 py-1 text-sm border rounded hover:bg-secondary-50 disabled:opacity-30"
            >
              Préc.
            </button>
            <button
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              disabled={page >= totalPages - 1}
              className="px-3 py-1 text-sm border rounded hover:bg-secondary-50 disabled:opacity-30"
            >
              Suiv.
            </button>
          </div>
        </div>
      )}

      {showModal && (
        <ProductFormModal
          product={editProduct}
          onClose={() => { setShowModal(false); setEditProduct(null); }}
          onSave={handleSave}
          isSaving={isCreating || isUpdating}
        />
      )}

      <ProductDocumentsPanel
        isOpen={!!docsProduct}
        onClose={() => setDocsProduct(null)}
        productId={docsProduct?.id}
        productName={docsProduct?.name}
        orgId={orgId}
      />

      {detailProductId && (
        <ProductDetailDrawer
          productId={detailProductId}
          supplierId={supplier.id}
          orgId={orgId}
          onClose={() => setDetailProductId(null)}
        />
      )}

      <ConfirmDialog
        open={!!produitARetirer}
        onOpenChange={(o) => { if (!o) setProduitARetirer(null); }}
        title={`Supprimer « ${produitARetirer?.name || ''} » ?`}
        description="Le produit disparaît du catalogue de ce fournisseur."
        confirmLabel="Supprimer"
        onConfirm={confirmerRetraitProduit}
      />
    </div>
  );
}

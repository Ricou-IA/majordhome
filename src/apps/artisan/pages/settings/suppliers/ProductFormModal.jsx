/**
 * ProductFormModal.jsx — création et modification d'un produit de fournisseur.
 */

import { useState, useCallback } from 'react';
import { PRODUCT_CATEGORIES } from '@services/suppliers.service';
import { TVA_RATES } from '@services/devis.service';
import { FormField, TextInput, SelectInput, TextArea, SectionTitle } from '../../../components/FormFields';
import { formatEuro } from '@/lib/utils';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';

// =============================================================================
// MODAL PRODUIT
// =============================================================================

export function ProductFormModal({ product, onClose, onSave, isSaving }) {
  const [form, setForm] = useState({
    category: product?.category || '',
    codeFamille: product?.code_famille || '',
    gamme: product?.gamme || '',
    name: product?.name || '',
    reference: product?.reference || '',
    codeEan: product?.code_ean || '',
    tarifPublic: product?.tarif_public?.toString() || '',
    tauxRemise: product?.taux_remise?.toString() || '',
    sellingPriceHt: product?.selling_price_ht?.toString() || '',
    diametre: product?.diametre || '',
    defaultTvaRate: product?.default_tva_rate?.toString() || '20',
    description: product?.description || '',
  });

  const setField = useCallback((field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  }, []);
  // Libellé, catégorie, gamme, prix de vente : portés par l'article Majord'home dès que la ligne y est rattachée
  const verrouArticle = !!product?.catalog_item_id;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.error('Le libellé article est requis');
      return;
    }
    onSave(form);
  };

  // Calcul prix achat = tarif public × (1 - remise%)
  const computedPurchase = form.tarifPublic
    ? Math.round(parseFloat(form.tarifPublic) * (1 - (parseFloat(form.tauxRemise) || 0) / 100) * 100) / 100
    : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto m-4">
        <div className="p-6">
          <h2 className="text-lg font-semibold text-secondary-900 mb-4">
            {product ? 'Modifier le produit' : 'Nouveau produit'}
          </h2>

          <form onSubmit={handleSubmit} className="space-y-4">
            {verrouArticle && (
              <p className="text-xs text-secondary-600 bg-st-info-bg border border-st-info/20 rounded px-3 py-2">
                Libellé, catégorie, gamme et prix de vente se corrigent sur l&apos;article (ce que voit le client), pas sur la ligne fournisseur.{' '}
                <Link to={`/settings/suppliers/articles?item=${product.catalog_item_id}`} className="text-primary-700 hover:underline">Ouvrir l&apos;article →</Link>
              </p>
            )}
            {/* Identification */}
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Catégorie">
                <SelectInput
                  value={form.category}
                  onChange={(v) => setField('category', v)}
                  options={PRODUCT_CATEGORIES}
                  placeholder="— Choisir —"
                  disabled={verrouArticle}
                />
              </FormField>
              <FormField label="Code Famille">
                <TextInput value={form.codeFamille} onChange={(v) => setField('codeFamille', v)} />
              </FormField>
            </div>

            <FormField label="Gamme">
              <TextInput value={form.gamme} onChange={(v) => setField('gamme', v)} disabled={verrouArticle} />
            </FormField>

            <FormField label="Libellé Article" required>
              <TextInput value={form.name} onChange={(v) => setField('name', v)} placeholder="Désignation du produit" disabled={verrouArticle} />
            </FormField>

            <div className="grid grid-cols-2 gap-3">
              <FormField label="Référence Fournisseur">
                <TextInput value={form.reference} onChange={(v) => setField('reference', v)} />
              </FormField>
              <FormField label="Code EAN">
                <TextInput value={form.codeEan} onChange={(v) => setField('codeEan', v)} placeholder="Code-barres" />
              </FormField>
            </div>

            <SectionTitle>Tarification</SectionTitle>

            <div className="grid grid-cols-2 gap-3">
              <FormField label="Tarif Public HT">
                <TextInput
                  value={form.tarifPublic}
                  onChange={(v) => setField('tarifPublic', v)}
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0,00"
                />
              </FormField>
              <FormField label="Taux de Remise (%)">
                <TextInput
                  value={form.tauxRemise}
                  onChange={(v) => setField('tauxRemise', v)}
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  placeholder="0"
                />
              </FormField>
            </div>

            {computedPurchase !== null && (
              <p className="text-xs text-secondary-500">
                Prix d&apos;achat HT calculé : <span className="font-medium text-secondary-700">{formatEuro(computedPurchase)}</span>
              </p>
            )}

            <FormField label="Prix de vente HT">
              <TextInput
                value={form.sellingPriceHt}
                onChange={(v) => setField('sellingPriceHt', v)}
                type="number"
                step="0.01"
                min="0"
                placeholder="0,00"
                disabled={verrouArticle}
              />
            </FormField>

            <div className="grid grid-cols-2 gap-3">
              <FormField label="Diamètre">
                <TextInput value={form.diametre} onChange={(v) => setField('diametre', v)} placeholder="Ex: 80mm" />
              </FormField>
              <FormField label="TVA par défaut">
                <SelectInput
                  value={form.defaultTvaRate}
                  onChange={(v) => setField('defaultTvaRate', v)}
                  options={TVA_RATES.map((t) => ({ value: t.value.toString(), label: t.label }))}
                />
              </FormField>
            </div>

            <FormField label="Description">
              <TextArea value={form.description} onChange={(v) => setField('description', v)} rows={2} />
            </FormField>

            <div className="flex justify-end gap-3 pt-4 border-t">
              <button type="button" onClick={onClose} className="btn-secondary">
                Annuler
              </button>
              <button type="submit" disabled={isSaving} className="btn-primary">
                {isSaving && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
                {product ? 'Enregistrer' : 'Créer'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

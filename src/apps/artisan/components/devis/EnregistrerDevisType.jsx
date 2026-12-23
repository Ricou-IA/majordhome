/**
 * EnregistrerDevisType.jsx — formulaire « Enregistrer en devis type », seule définition de ce qu'un devis type garde
 * d'un devis (lignes sans identifiants ni prime CEE, remise globale). Monté par la fiche d'un devis (menu « … ») et par la fenêtre
 * « Nouveau devis » (Eric 2026-12-04 : ouvert aux commerciaux, sans avoir à créer le devis d'abord). En base, tout
 * membre de l'organisation écrit `quote_templates`.
 */

import { useState } from 'react';
import { BookmarkPlus, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { ListeChoix } from '@/components/ui/liste-choix';
import { devisService } from '@services/devis.service';
import { retirerLignesAide } from '@/lib/devisAides.js';
import { proprietesChapitre } from '@/lib/devisMiseEnPage.js';
import { logger } from '@lib/logger';

/** Lignes d'un devis telles qu'un devis type les garde : sans identifiant de ligne ni de devis, sans la prime du client. */
function lignesDuDevisType(lines) {
  return retirerLignesAide(lines).map((l) => ({
    line_type: l.line_type,
    // l'article Arpet et la marque suivent le devis type (sans eux, un devis né du modèle n'est plus relié)
    catalog_item_id: l.catalog_item_id || null,
    brand: l.brand || null,
    supplier_product_id: l.supplier_product_id || null,
    supplier_id: l.supplier_id || null,
    supplier_name: l.supplier_name || null,
    designation: l.designation,
    description: l.description || '',
    show_specs: l.show_specs === true,
    ...proprietesChapitre(l),
    reference: l.reference || '',
    quantity: l.quantity,
    unit: l.unit || 'pièce',
    purchase_price_ht: l.purchase_price_ht,
    unit_price_ht: l.unit_price_ht,
    tva_rate: l.tva_rate,
  }));
}

/**
 * @param {object} props
 * @param {string} props.orgId
 * @param {string} [props.userId]
 * @param {Array} props.lines
 * @param {number|string} [props.globalDiscountPercent]
 * @param {string[]} props.familles libellés des familles actives
 * @param {string} [props.familleParDefaut]
 * @param {() => void} props.onFermer
 * @param {(template: object) => void} [props.onEnregistre]
 */
export default function EnregistrerDevisType({ orgId, userId, lines, globalDiscountPercent, familles, familleParDefaut = '', onFermer, onEnregistre }) {
  const [nom, setNom] = useState('');
  const [description, setDescription] = useState('');
  const [famille, setFamille] = useState(familleParDefaut || '');
  const [enCours, setEnCours] = useState(false);

  const enregistrer = async () => {
    if (!nom.trim()) { toast.error('Donnez un nom au devis type'); return; }
    setEnCours(true);
    try {
      const { data, error } = await devisService.createTemplate({
        orgId,
        userId,
        name: nom.trim(),
        description: description.trim() || null,
        family: famille || null,
        lines: lignesDuDevisType(lines),
        globalDiscountPercent: parseFloat(globalDiscountPercent) || 0,
      });
      if (error) throw error;
      toast.success('Devis type enregistré');
      onEnregistre?.(data);
      onFermer();
    } catch (err) {
      logger.error('[EnregistrerDevisType]', err);
      toast.error(err?.message || 'Erreur lors de l\'enregistrement du devis type');
    } finally {
      setEnCours(false);
    }
  };

  return (
    <div className="px-6 py-3 border-t bg-amber-50 space-y-2">
      <p className="text-sm font-medium text-secondary-700">Enregistrer en devis type</p>
      <input
        type="text"
        value={nom}
        onChange={(e) => setNom(e.target.value)}
        placeholder="Nom du devis type *"
        aria-label="Nom du devis type"
        className="w-full px-3 py-2 border border-secondary-300 rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
        autoFocus
      />
      <ListeChoix
        libelle="Famille de produit"
        value={famille}
        onChange={setFamille}
        options={[
          { value: '', label: '— Famille de produit —' },
          ...(familles || []).map((f) => ({ value: f, label: f })),
        ]}
      />
      <input
        type="text"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Description (optionnel)"
        aria-label="Description du devis type"
        className="w-full px-3 py-2 border border-secondary-300 rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
      />
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onFermer} className="btn-secondary btn-sm">Annuler</button>
        <button type="button" onClick={enregistrer} disabled={enCours} className="btn-primary btn-sm">
          {enCours ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <BookmarkPlus className="w-4 h-4 mr-1" />}
          Enregistrer
        </button>
      </div>
    </div>
  );
}

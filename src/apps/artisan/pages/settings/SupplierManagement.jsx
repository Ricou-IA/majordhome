/**
 * SupplierManagement.jsx — Gestion fournisseurs et catalogue produits
 * ============================================================================
 * Page paramètres : CRUD fournisseurs + catalogue produits par fournisseur.
 * Accessible au rôle qui a `articles.edit` (team_leader par défaut, org_admin compris — Eric 2026-10-27) ; le connecteur
 * (identifiants Vault, correspondance des rayons) et l'harmonisation restent réservés à l'org_admin.
 * ============================================================================
 */

import { Combobox } from '@/components/ui/combobox';
import { useState, useCallback, useRef } from 'react';
import { useAuth } from '@contexts/AuthContext';
import { useSuppliers, useSupplierMutations, useSupplierProducts, useProductMutations, useSupplierBrands, useSupplierGammes } from '@hooks/useSuppliers';
import { PRODUCT_CATEGORIES } from '@services/suppliers.service';
import { suppliersService } from '@services/suppliers.service';
import { TVA_RATES } from '@services/devis.service';
import { FormField, TextInput, PhoneInput, SelectInput, TextArea, SectionTitle } from '../../components/FormFields';
import { remisePiecesValide } from '@/lib/catalogue/piecesDetachees';
import { configCataloguePieces } from '@/lib/catalogue/cataloguePieces';
import { connectorConfigFusionne, accordAConfirmer, adresseBoutiquePubliqueValide, RAISON_ADRESSE_HTTPS, messageErreurFournisseur } from '@/lib/catalogue/reglagesCataloguePublic';
import { formatEuro } from '@/lib/utils';
import ExcelJS from 'exceljs';
import {
  ArrowLeft,
  Plus,
  Pencil,
  Trash2,
  Package,
  ChevronRight,
  Building2,
  Search,
  X,
  Loader2,
  Upload,
  FileSpreadsheet,
  FileUp,
} from 'lucide-react';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { MenuActions } from '@/components/ui/menu-actions';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ProductDocumentsPanel } from './ProductDocumentsPanel';
import ProductDetailDrawer from './ProductDetailDrawer';
import CatalogConnectorPanel from './suppliers/CatalogConnectorPanel';
import CataloguePiecesPublicFields from './suppliers/CataloguePiecesPublicFields';
import ImportOffreCatalogueModal from './suppliers/ImportOffreCatalogueModal';
import AccesCompteFournisseur from './suppliers/AccesCompteFournisseur';
import AspirateurFournisseur from './suppliers/AspirateurFournisseur';
import { useCatalogItemsResume } from '@hooks/useCatalogItems';
import { photoDeLigne, autresFournisseurs } from '@/lib/catalogue/articleLigne.js';
import { logger } from '@lib/logger';
import { normaliser } from '@/lib/catalogue/recherchePieces';
import { useQueryClient } from '@tanstack/react-query';
import { supplierKeys, catalogItemKeys } from '@hooks/cacheKeys';
import { preparerTarif, importerTarif, messageErreurTarif, bilanTarif } from '@/lib/catalogue/tarifFichier';

// =============================================================================
// MODAL FOURNISSEUR
// =============================================================================

// Connexion catalogue (suppliers.connector = plateforme de la boutique) : le relevé se fait avec les identifiants
// Vault de l'org et l'adresse du site (site_url). SuiteCommerce demande deux réglages de site (sca_path, site_id,
// pré-remplis BayWa). Panneau dans le catalogue : CatalogConnectorPanel.
const CONNECTOR_OPTIONS = [
  { value: 'suitecommerce', label: 'NetSuite SuiteCommerce (compatible BayWa)' },
  { value: 'woocommerce', label: 'WooCommerce (Domos…)' },
];
const SUITECOMMERCE_DEFAUTS = { sca_path: '/sca-lux-2019-2', site_id: '6376560' };

function SupplierFormModal({ supplier, onClose, onSave, isSaving }) {
  const { profile, user, organization, isOrgAdmin } = useAuth();
  const configPublique = configCataloguePieces(supplier?.connector_config);
  const [form, setForm] = useState({
    name: supplier?.name || '',
    contactName: supplier?.contact_name || '',
    contactEmail: supplier?.contact_email || '',
    contactPhone: supplier?.contact_phone || '',
    address: supplier?.address || '',
    postalCode: supplier?.postal_code || '',
    city: supplier?.city || '',
    siret: supplier?.siret || '',
    customerAccount: supplier?.customer_account || '',
    notes: supplier?.notes || '',
    connector: supplier?.connector || '',
    siteUrl: supplier?.site_url || '',
    scaPath: supplier?.connector_config?.sca_path || SUITECOMMERCE_DEFAUTS.sca_path,
    siteId: supplier?.connector_config?.site_id || SUITECOMMERCE_DEFAUTS.site_id,
    remisePieces: supplier?.connector_config?.pieces ? String(supplier.connector_config.pieces.remise_pct ?? 0) : '',
    public: configPublique.public,
    cataloguePieces: configPublique.pieces,
  });
  // Réglage du relevé de pièces détachées (posé par le premier import) : conservé à l'enregistrement, remise modifiable.
  const piecesConfig = supplier?.connector_config?.pieces || null;
  const estWoo = form.connector === 'woocommerce';
  // Boutique publique : le relevé refuse une adresse qui ne commence pas par https://.
  const erreurAdresseHttps = estWoo && form.public && form.siteUrl.trim() !== '' && !adresseBoutiquePubliqueValide(form.siteUrl);
  const afficheRemise = !!piecesConfig || (estWoo && form.public && form.cataloguePieces);

  const setField = useCallback((field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  }, []);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.error('Le nom du fournisseur est requis');
      return;
    }
    if (form.connector && !/^https?:\/\/\S+$/.test(form.siteUrl.trim())) {
      toast.error('Une boutique connectée demande l\'adresse de son site (https://…)');
      return;
    }
    if (erreurAdresseHttps) {
      toast.error(RAISON_ADRESSE_HTTPS);
      return;
    }
    const remiseSaisie = form.remisePieces.trim() !== '';
    if ((piecesConfig || (remiseSaisie && afficheRemise)) && remisePiecesValide(form.remisePieces) == null) {
      toast.error('La remise sur les pièces détachées doit être un pourcentage entre 0 et 99');
      return;
    }
    const { scaPath, siteId, remisePieces, public: boutiquePublique, cataloguePieces, ...reste } = form;
    const boutique = form.connector === 'suitecommerce' ? { sca_path: scaPath.trim(), site_id: siteId.trim() } : {};
    // Fusion sur la configuration EXISTANTE : aucune clé (connue ou non) n'est perdue à l'enregistrement.
    const changements = { boutique, remisePieces: afficheRemise ? remisePieces : undefined };
    if (estWoo) {
      // Un drapeau n'est écrit que s'il change : un WooCommerce classique n'acquiert aucune clé nouvelle.
      if (boutiquePublique !== configPublique.public) changements.public = boutiquePublique;
      if (cataloguePieces !== configPublique.pieces && (boutiquePublique || configPublique.pieces)) changements.cataloguePieces = cataloguePieces;
      // L'accord n'est plus saisi : enregistrer une boutique publique le confirme (nom de la personne connectée, date du
      // jour). Un accord déjà valable est gardé ; une boutique non publique garde le sien tel quel.
      if (boutiquePublique) {
        const accord = accordAConfirmer(configPublique.accord, profile?.full_name || user?.email);
        if (accord) changements.accord = accord;
      }
    }
    onSave({ ...reste, connectorConfig: connectorConfigFusionne(supplier?.connector_config, changements) });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto m-4">
        <div className="p-6">
          <h2 className="text-lg font-semibold text-secondary-900 mb-4">
            {supplier ? 'Modifier le fournisseur' : 'Nouveau fournisseur'}
          </h2>

          <form onSubmit={handleSubmit} className="space-y-4">
            <FormField label="Nom" required>
              <TextInput value={form.name} onChange={(v) => setField('name', v)} placeholder="Nom du fournisseur" />
            </FormField>

            <SectionTitle>Contact</SectionTitle>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Nom contact">
                <TextInput value={form.contactName} onChange={(v) => setField('contactName', v)} />
              </FormField>
              <FormField label="Email">
                <TextInput value={form.contactEmail} onChange={(v) => setField('contactEmail', v)} type="email" />
              </FormField>
            </div>
            <FormField label="Téléphone">
              <PhoneInput value={form.contactPhone} onChange={(v) => setField('contactPhone', v)} />
            </FormField>

            <SectionTitle>Adresse</SectionTitle>
            <FormField label="Adresse">
              <TextInput value={form.address} onChange={(v) => setField('address', v)} />
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Code postal">
                <TextInput value={form.postalCode} onChange={(v) => setField('postalCode', v)} />
              </FormField>
              <FormField label="Ville">
                <TextInput value={form.city} onChange={(v) => setField('city', v)} />
              </FormField>
            </div>

            <FormField label="SIRET">
              <TextInput value={form.siret} onChange={(v) => setField('siret', v)} placeholder="123 456 789 00012" />
            </FormField>

            <SectionTitle>Notre compte chez ce fournisseur</SectionTitle>
            <FormField label="N° de compte client">
              <TextInput value={form.customerAccount} onChange={(v) => setField('customerAccount', v)} placeholder="Numéro de l'entreprise chez ce fournisseur" maxLength={60} />
            </FormField>
            {isOrgAdmin && (supplier
              ? <AccesCompteFournisseur orgId={organization?.id} supplier={supplier} />
              : <p className="text-xs text-secondary-400">Identifiant et mot de passe du compte en ligne : à renseigner une fois le fournisseur créé.</p>)}

            <FormField label="Notes">
              <TextArea value={form.notes} onChange={(v) => setField('notes', v)} rows={2} />
            </FormField>

            <SectionTitle>Connexion catalogue</SectionTitle>
            <FormField label="Site du fournisseur (boutique en ligne)">
              <TextInput value={form.siteUrl} onChange={(v) => setField('siteUrl', v)} placeholder="https://…" />
              {erreurAdresseHttps && <p className="text-xs text-amber-700 mt-1" role="alert">{RAISON_ADRESSE_HTTPS}</p>}
            </FormField>
            <FormField label="Type de boutique">
              <SelectInput
                value={form.connector}
                onChange={(v) => setField('connector', v || '')}
                placeholder="Aucun (saisie ou import Excel)"
                options={CONNECTOR_OPTIONS}
              />
            </FormField>
            {form.connector === 'suitecommerce' && (
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Chemin SCA du site">
                  <TextInput value={form.scaPath} onChange={(v) => setField('scaPath', v)} placeholder="/sca-lux-2019-2" />
                </FormField>
                <FormField label="Identifiant de site (c=)">
                  <TextInput value={form.siteId} onChange={(v) => setField('siteId', v)} placeholder="6376560" />
                </FormField>
              </div>
            )}
            {form.connector && (
              <p className="text-xs text-secondary-400">Le relevé utilise les accès au compte en ligne ci-dessus ; relevé et correspondance des rayons se règlent dans le catalogue du fournisseur (panneau « Connexion catalogue »).</p>
            )}

            {estWoo && <CataloguePiecesPublicFields form={form} setField={setField} accord={configPublique.accord} />}

            {afficheRemise && (
              <>
                <SectionTitle>Pièces détachées</SectionTitle>
                <FormField label="Remise sur les pièces détachées (%)">
                  <TextInput value={form.remisePieces} onChange={(v) => setField('remisePieces', v)} placeholder="30" />
                </FormField>
                <p className="text-xs text-secondary-400">
                  Le prix relevé sur le site du fabricant est le prix public ; le prix d&apos;achat est ce prix moins la remise. Appliquée au prochain relevé de pièces.
                </p>
              </>
            )}

            <div className="flex justify-end gap-3 pt-4 border-t">
              <button type="button" onClick={onClose} className="btn-secondary">
                Annuler
              </button>
              <button type="submit" disabled={isSaving} className="btn-primary">
                {isSaving && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
                {supplier ? 'Enregistrer' : 'Créer'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

// =============================================================================
// MODAL PRODUIT
// =============================================================================

function ProductFormModal({ product, onClose, onSave, isSaving }) {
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
                Libellé, catégorie, gamme et prix de vente se corrigent sur l&apos;article Majord&apos;home (ce que voit le client), pas sur la ligne fournisseur.{' '}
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

// =============================================================================
// CATALOGUE PRODUITS D'UN FOURNISSEUR
// =============================================================================

// =============================================================================
// IMPORT / EXPORT EXCEL
// =============================================================================

/** Colonnes du template — ordre d'affichage */
const TEMPLATE_COLUMNS = [
  'Catégorie',
  'Code Famille',
  'Gamme',
  'Marque',
  'Libellé Article',
  'Référence Fournisseurs',
  'Code EAN',
  'Tarif Public',
  'Taux de Remise',
  'Diamètre',
];

/** Supprime accents + lowercase + trim + espaces multiples → un seul */
function normalizeHeader(str) {
  return str
    .toString()
    .normalize('NFD')                      // décompose é → e + ́
    .replace(/[\u0300-\u036f]/g, '')       // supprime les diacritiques
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ' ')            // remplace tout non-alphanum par espace
    .replace(/\s+/g, ' ')                  // espaces multiples → un seul
    .trim();
}

/** Mapping normalisé → champ app */
const EXCEL_COLUMN_MAP = {
  'categorie': 'category',
  'code famille': 'codeFamille',
  'gamme': 'gamme',
  'marque': 'brand',
  'libelle article': 'name',
  'libelle': 'name',
  'designation': 'name',
  'reference fournisseurs': 'reference',
  'reference fournisseur': 'reference',
  'reference': 'reference',
  'ref': 'reference',
  'code ean': 'codeEan',
  'ean': 'codeEan',
  'tarif public': 'tarifPublic',
  'prix public': 'tarifPublic',
  'taux de remise': 'tauxRemise',
  'taux remise': 'tauxRemise',
  'remise': 'tauxRemise',
  'diametre': 'diametre',
  'prix de vente': 'sellingPriceHt',
  'prix vente ht': 'sellingPriceHt',
  'pv ht': 'sellingPriceHt',
  'tva': 'defaultTvaRate',
};

/** Convertit une valeur de cellule ExcelJS (string|number|Date|object) en string nettoyée */
function cellToString(value) {
  if (value == null) return '';
  if (typeof value === 'object') {
    if (value.text) return value.text.toString();           // hyperlink { hyperlink, text }
    if (value.result != null) return value.result.toString(); // formula { formula, result }
    if (value.richText) return value.richText.map((rt) => rt.text || '').join('');
    return '';
  }
  return value.toString();
}

/** Mapping commun rows[][] (array of arrays) → produits — utilisé par xlsx + csv */
function rowsToMappedProducts(allRows) {
  if (allRows.length < 1) return [];

  const headers = allRows[0].map((v) => (v ?? '').toString());
  const headerMap = {};
  for (let i = 0; i < headers.length; i++) {
    const normalized = normalizeHeader(headers[i]);
    if (EXCEL_COLUMN_MAP[normalized]) {
      headerMap[i] = EXCEL_COLUMN_MAP[normalized];
    }
  }
  if (Object.keys(headerMap).length === 0) {
    logger.error('[Import Excel] Aucune colonne reconnue. Colonnes trouvées:', headers);
    return [];
  }

  return allRows.slice(1).map((row) => {
    const mapped = {};
    for (const [idx, appKey] of Object.entries(headerMap)) {
      mapped[appKey] = (row[idx] ?? '').toString().trim();
    }
    return mapped;
  }).filter((r) => r.name);
}

function parseWorksheetRows(worksheet) {
  if (!worksheet) return [];
  const allRows = [];
  worksheet.eachRow({ includeEmpty: false }, (row) => {
    // row.values est 1-indexé : index 0 toujours undefined
    const values = (row.values || []).slice(1).map(cellToString);
    allRows.push(values);
  });
  return rowsToMappedProducts(allRows);
}

/** Parser CSV minimal — gère le séparateur , ou ; + champs entre guillemets + escape "" */
function parseCsvText(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];

  // Détection séparateur : préfère ; si plus fréquent dans la 1ère ligne (export Excel FR)
  const semi = (lines[0].match(/;/g) || []).length;
  const comma = (lines[0].match(/,/g) || []).length;
  const sep = semi > comma ? ';' : ',';

  const parseLine = (line) => {
    const out = [];
    let cur = '';
    let inQuote = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuote && line[i + 1] === '"') { cur += '"'; i++; }
        else inQuote = !inQuote;
      } else if (ch === sep && !inQuote) {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  };

  return rowsToMappedProducts(lines.map(parseLine));
}

async function downloadTemplate() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Produits');
  ws.addRow(TEMPLATE_COLUMNS);
  ws.columns = TEMPLATE_COLUMNS.map(() => ({ width: 20 }));

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'template_produits_fournisseur.xlsx';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// =============================================================================
// CATALOGUE PRODUITS D'UN FOURNISSEUR
// =============================================================================

function ProductCatalog({ supplier, orgId, onBack, onEditSupplier }) {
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

      // Écrivain unique (supplier_tarif_import_lot → supplier_catalog_upsert) : les articles Majord'home sont créés,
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
          <button onClick={() => setImportOffre(true)} className="btn-secondary btn-sm" title="Créer les références et mettre à jour les prix d'achat depuis le PDF d'une offre, d'un devis ou d'une facture du fournisseur">
            <FileUp className="w-4 h-4 mr-1" />
            Importer un devis ou une facture
          </button>
          <button onClick={() => { setEditProduct(null); setShowModal(true); }} className="btn-primary btn-sm">
            <Plus className="w-4 h-4 mr-1" />
            {kindFilter === 'accessory' ? 'Accessoire' : kindFilter === 'consumable' ? 'Consommable' : 'Produit'}
          </button>
        </div>
      </div>

      {supplier.connector && <CatalogConnectorPanel supplier={supplier} orgId={orgId} />}
      {supplier.site_url && <AspirateurFournisseur supplier={supplier} orgId={orgId} />}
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
                            <Link to={`/settings/suppliers/articles?item=${product.catalog_item_id}`} onClick={(e) => e.stopPropagation()}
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

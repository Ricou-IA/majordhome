/**
 * DevisProductPicker.jsx — Ajouter des articles Majord'home à un chapitre de devis
 * ============================================================================
 * Le type du chapitre décide de ce qui est proposé (décisions d'Eric, 2026-10-25) :
 *   Équipement / Option : articles « équipement » ou « accessoire » des catégories de la famille (filtre modifiable) ;
 *   Matériel stocké     : articles de stock « par type » (marque choisie ensuite dans le devis), toutes familles ;
 *   Main d'œuvre        : articles internes de main d'œuvre ;
 *   Libre / Fumisterie  : tout le catalogue (des catégories de la famille / de la fumisterie).
 * Recherche par mots séparés, sans accents, y compris les références fournisseur ; filtres marque, gamme et diamètre
 * (la marque resserre les gammes, marque et gamme resserrent les diamètres). La sélection survit à un changement de
 * recherche ou de filtre : chaque article choisi est gardé avec sa quantité, visible ou non dans la liste.
 * Deux présentations : fenêtre (quantités puis « Ajouter au devis ») ou panneau à côté du devis (`enPanneau` : un clic
 * sur « + » pose l'article dans le chapitre actif, le panneau reste ouvert ; cliquer encore augmente la quantité).
 * La ligne reprend libellé, unité et prix de vente de l'article, la TVA du devis ; prix d'achat (marge) = le plus bas
 * des offres. Un admin crée un article manquant sans quitter le devis. Spec articles § 9 + plan 2026-10-25.
 * ============================================================================
 */

import { Combobox } from '@/components/ui/combobox';
import { CalqueModal } from '@/components/ui/calque-modal';
import { useAfficherMarges } from '@hooks/useAfficherMarges';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Package, X, Loader2, Search, Minus, Plus, ShoppingCart } from 'lucide-react';
import { useCanAccess } from '@hooks/usePermissions';
import { useDebounce } from '@hooks/useDebounce';
import { useCatalogItems, useCatalogBrands, useCatalogGammes, useCatalogDiametres } from '@hooks/useCatalogItems';
import { formatEuro } from '@/lib/utils';
import { catalogItemsService } from '@services/catalogItems.service';
import { CATEGORIE_PIECE_DETACHEE, exclurePiecesDetachees, referenceLigneArticle } from '@/lib/catalogue/piecesDetachees';
import DevisCreateArticleForm from './DevisCreateArticleForm';
import { LignesSquelette } from '@/components/ui/squelette';

const LIMITE = 100;

/** Filtres de nature proposés par type de chapitre ; le premier est le défaut. `categories: false` = ignorer celles de la famille. */
const FILTRES = {
  equipement: [
    { key: 'equipement', label: 'Équipements', natures: ['main'] },
    { key: 'option', label: 'Options', natures: ['accessory', 'consumable'] },
    { key: 'tout', label: 'Tout', natures: [] },
  ],
  option: [
    { key: 'option', label: 'Options', natures: ['accessory', 'consumable'] },
    { key: 'equipement', label: 'Équipements', natures: ['main'] },
    { key: 'tout', label: 'Tout', natures: [] },
  ],
  stock: [
    { key: 'stock', label: 'Matériel stocké', natures: ['stock'], categories: false },
    { key: 'catalogue', label: 'Tout le catalogue', natures: [], categories: false },
  ],
  main_oeuvre: [{ key: 'main_oeuvre', label: 'Main d’œuvre', natures: ['main_oeuvre'], categories: false }],
  libre: [{ key: 'tout', label: 'Tout', natures: [] }],
  fumisterie: [{ key: 'tout', label: 'Tout', natures: [] }],
};
const NATURE_PAR_TYPE = { equipement: 'main', option: 'accessory', stock: 'stock', main_oeuvre: 'main_oeuvre' };

/**
 * @param {{ orgId: string, categories?: string[], typeChapitre?: string, tvaDevis?: number,
 *   onAddLines: (lines: object[]) => void, onClose: () => void, enPanneau?: boolean, titreChapitre?: string }} p
 */
export default function DevisProductPicker({ orgId, categories = [], typeChapitre = 'libre', tvaDevis = 20, onAddLines, onClose, enPanneau = false, titreChapitre = '' }) {
  const { visibles: margesVisibles } = useAfficherMarges(); // prix d'achat masqués par défaut (devant le client)
  const { can } = useCanAccess();
  const filtres = FILTRES[typeChapitre] || FILTRES.libre;
  const [filtreKey, setFiltreKey] = useState(filtres[0].key);
  const filtre = filtres.find((f) => f.key === filtreKey) || filtres[0];
  const ignorerCategories = filtre.categories === false;
  const cats = useMemo(() => (ignorerCategories ? [] : categories), [ignorerCategories, categories]);

  const [search, setSearch] = useState('');
  const debounced = useDebounce(search, 250);
  const [brand, setBrand] = useState('');
  const [gamme, setGamme] = useState('');
  const [diametre, setDiametre] = useState('');
  // { itemId: { item, qty } } : l'article est gardé avec sa quantité, pour qu'un choix ne se perde pas quand la liste change
  const [selection, setSelection] = useState({});
  const [creation, setCreation] = useState(false);
  // Lecture par paquets de LIMITE : « Afficher les suivants » en ajoute un (plus de plafond silencieux).
  // Tout changement de critère repart du premier paquet.
  const [plafond, setPlafond] = useState(LIMITE);
  useEffect(() => { setPlafond(LIMITE); }, [debounced, cats, filtreKey, brand, gamme, diametre]);

  const criteres = useMemo(() => ({
    search: debounced, categories: cats, natures: filtre.natures, brand: brand || null, gamme: gamme || null, diametre: diametre || null, proposable: true, pageSize: plafond,
    // les pièces détachées (des milliers d'« accessoires ») n'ont pas leur place dans le choix d'un équipement / d'une option
    sansPiecesDetachees: exclurePiecesDetachees(typeChapitre),
  }), [debounced, cats, filtre.natures, brand, gamme, diametre, typeChapitre, plafond]);
  const { items, count, isLoading, isFetching } = useCatalogItems(orgId, criteres);
  const { brands } = useCatalogBrands(orgId, cats);
  const { gammes } = useCatalogGammes(orgId, cats, brand || null);
  const { diametres } = useCatalogDiametres(orgId, cats, brand || null, gamme || null);
  // un filtre plus large qui change vide les filtres plus fins : ils ne désignent plus forcément quelque chose
  const changerMarque = (b) => { setBrand(b); setGamme(''); setDiametre(''); };
  const changerGamme = (g) => { setGamme(g); setDiametre(''); };

  const setQty = (item, qty) => setSelection((prev) => {
    const next = { ...prev };
    if (qty <= 0) delete next[item.id]; else next[item.id] = { item, qty };
    return next;
  });
  const choisis = Object.values(selection);
  const totalSelected = choisis.reduce((s, c) => s + c.qty, 0);
  const horsListe = choisis.filter((c) => !items.some((it) => it.id === c.item.id));

  const versLigne = (it, quantity, references = {}) => ({
    line_type: it.product_kind === 'main_oeuvre' ? 'labor' : 'product',
    catalog_item_id: it.id,
    brand: null,
    supplier_product_id: null,
    supplier_id: null,
    supplier_name: null,
    designation: it.name,
    description: it.description || '',
    reference: referenceLigneArticle(it, references),
    quantity,
    unit: it.unit || 'pièce',
    // marge estimée : le prix d'achat le plus bas connu chez les fournisseurs de l'article (null sans offre)
    purchase_price_ht: it.meilleur_prix_achat != null ? Number(it.meilleur_prix_achat) : null,
    unit_price_ht: Number(it.selling_price_ht) || 0,
    tva_rate: Number(tvaDevis),
    // caractéristiques imprimées par défaut pour un équipement ; le texte est figé à l'enregistrement du devis
    show_specs: typeChapitre === 'equipement',
    caracteristiques: [],
  });

  const [ajout, setAjout] = useState(false);
  /** Pose des articles dans le devis. @param {Array<{ item: object, qty: number }>} choisis */
  const poser = async (choisis, fermer) => {
    if (ajout) return;
    // Une pièce détachée sans référence interne porte la référence du fournisseur (celle qu'on commande). La lecture
    // est secondaire : en cas d'échec la ligne est posée sans référence, avec un avertissement — jamais un refus.
    const lignesSource = choisis.map((c) => c.item).filter((it) => it.category === CATEGORIE_PIECE_DETACHEE && !it.code && it.source_product_id).map((it) => it.source_product_id);
    let references = {};
    if (lignesSource.length > 0) {
      setAjout(true);
      const { data, error } = await catalogItemsService.getReferencesFournisseur(orgId, lignesSource);
      setAjout(false);
      if (error) toast.warning('Référence des pièces non récupérée : les lignes sont ajoutées sans référence.');
      else references = data;
    }
    const lines = choisis.map((c) => versLigne(c.item, c.qty, references));
    if (lines.length > 0) onAddLines(lines);
    if (fermer) onClose();
  };

  const stockVide = filtre.key === 'stock' && !isLoading && count === 0 && !debounced && !brand && !gamme && !diametre;

  const contenu = (
      <div className={enPanneau ? 'flex h-full min-h-0 flex-col bg-white' : 'bg-white rounded-xl shadow-xl w-full max-w-3xl max-h-[88vh] flex flex-col m-4'}>
        {/* En-tête */}
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <div className="min-w-0">
            <h3 id="catalogue-devis-titre" className="text-base font-semibold text-secondary-900 break-words">{enPanneau ? `Ajouter à « ${titreChapitre || 'chapitre sans titre'} »` : 'Ajouter des articles'}</h3>
            {cats.length > 0 && <p className="text-xs text-secondary-400">Catégorie{cats.length > 1 ? 's' : ''} : {cats.join(', ')}</p>}
          </div>
          {!enPanneau && <button type="button" onClick={onClose} className="p-1 hover:bg-secondary-100 rounded" aria-label="Retour au devis" title="Retour au devis"><X className="w-5 h-5 text-secondary-500" /></button>}
        </div>

        {/* Filtres */}
        <div className="px-5 py-3 border-b space-y-2">
          {filtres.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {filtres.map((f) => (
                <button key={f.key} type="button" onClick={() => { setFiltreKey(f.key); changerMarque(''); }}
                  className={`px-2.5 py-1 text-xs rounded-full border ${f.key === filtre.key ? 'bg-primary-600 text-white border-primary-700' : 'bg-white text-secondary-600 border-secondary-300 hover:bg-secondary-50'}`}>
                  {f.label}
                </button>
              ))}
            </div>
          )}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-secondary-400" />
            <input type="text" autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Mots du libellé, marque, modèle, référence fournisseur…"
              className="w-full pl-10 pr-4 py-2 border border-secondary-300 rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500" />
          </div>
          <div className="flex flex-wrap gap-2">
            {brands.length > 0 && (
              <div className="min-w-[10rem]">
                <Combobox libelle="Marque" value={brand} onChange={changerMarque}
                  options={[{ value: '', label: `Toutes les marques (${brands.length})` }, ...brands.map((b) => ({ value: b, label: b }))]} />
              </div>
            )}
            {gammes.length > 0 && (
              <div className="min-w-[10rem]">
                <Combobox libelle="Gamme" value={gamme} onChange={changerGamme}
                  options={[{ value: '', label: `Toutes les gammes (${gammes.length})` }, ...gammes.map((g) => ({ value: g, label: g }))]} />
              </div>
            )}
            {diametres.length > 0 && (
              <div className="min-w-[9rem]">
                <Combobox libelle="Diamètre" value={diametre} onChange={setDiametre}
                  options={[{ value: '', label: 'Tous les diamètres' }, ...diametres.map((v) => ({ value: v, label: `Ø ${v}` }))]} />
              </div>
            )}
            <span className="ml-auto self-center text-xs text-secondary-400">
              {count} article{count > 1 ? 's' : ''}{count > items.length ? ` · ${items.length} affichés` : ''}
            </span>
          </div>
        </div>

        {/* Liste */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {creation && (
            <DevisCreateArticleForm
              orgId={orgId}
              defaultKind={NATURE_PAR_TYPE[typeChapitre] || 'main'}
              defaultCategory={['equipement', 'option'].includes(typeChapitre) ? (categories[0] || null) : null}
              defaultName={search}
              onCreated={(item) => { onAddLines([versLigne(item, 1)]); if (enPanneau) setCreation(false); else onClose(); }}
              onCancel={() => setCreation(false)}
            />
          )}
          {isLoading ? (
            <LignesSquelette nombre={6} libelle="Chargement du catalogue" className="py-2" />
          ) : items.length === 0 ? (
            <div className="text-center py-8 text-secondary-400 space-y-2">
              <Package className="w-8 h-8 mx-auto opacity-40" />
              {stockVide ? (
                <>
                  <p className="text-sm text-secondary-600">Aucun article de matériel stocké pour l&apos;instant.</p>
                  <p className="text-xs">Regroupez vos achats par type dans Paramètres → Fournisseurs → Articles (« Article de stock depuis mes achats »).</p>
                  <button type="button" onClick={() => setFiltreKey('catalogue')} className="btn-secondary btn-sm">Chercher dans tout le catalogue</button>
                </>
              ) : (
                <p className="text-sm">Aucun article pour ces critères</p>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              {items.map((it) => {
                const qty = selection[it.id]?.qty || 0;
                return (
                  <div key={it.id} className={`flex items-center gap-3 px-3 py-2.5 rounded-lg border transition-colors ${qty > 0 && !enPanneau ? 'border-primary-300 bg-primary-50/50' : 'border-secondary-100 hover:border-secondary-200'}`}>
                    {it.image_url ? <img src={it.image_url} alt="" className="w-9 h-9 object-contain rounded border border-secondary-100 bg-white flex-shrink-0" />
                      : <div className="w-9 h-9 rounded bg-secondary-100 flex-shrink-0" />}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-secondary-900 break-words">{it.code && <span className="font-mono text-xs text-secondary-500 mr-1">{it.code}</span>}{it.name}</p>
                      <p className="text-xs text-secondary-400 break-words">
                        {it.brand && <span className="font-semibold text-secondary-700">{it.brand}</span>}
                        {[it.gamme, it.diametre ? `Ø ${it.diametre}` : null].filter(Boolean).map((v, i) => `${i > 0 || it.brand ? ' · ' : ''}${v}`).join('')}
                        {!it.brand && it.fournisseurs?.length ? ` · ${it.fournisseurs.join(', ')}` : ''}
                        {margesVisibles && it.meilleur_prix_achat != null ? ` · achat ${formatEuro(it.meilleur_prix_achat)}` : ''}
                        {it.product_kind === 'stock' && it.offres_actives > 1 ? ' · marque au choix dans le devis' : ''}
                      </p>
                    </div>
                    <span className={`text-sm font-medium w-24 text-right flex-shrink-0 ${Number(it.selling_price_ht) > 0 ? 'text-secondary-700' : 'text-amber-600'}`} title={Number(it.selling_price_ht) > 0 ? 'Prix de vente HT' : 'Prix de vente à saisir sur la ligne'}>
                      {Number(it.selling_price_ht) > 0 ? formatEuro(it.selling_price_ht) : 'à chiffrer'}
                    </span>
                    {enPanneau ? (
                      <button type="button" onClick={() => poser([{ item: it, qty: 1 }], false)} disabled={ajout} aria-label={`Ajouter ${it.name} au chapitre`} title="Ajouter au chapitre"
                        className="w-8 h-8 flex-shrink-0 rounded-full bg-primary-600 text-white flex items-center justify-center hover:bg-primary-700 disabled:opacity-50">
                        <Plus className="w-4 h-4" />
                      </button>
                    ) : (
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button type="button" onClick={() => setQty(it, qty - 1)} disabled={qty === 0} className="w-7 h-7 rounded-full border border-secondary-300 flex items-center justify-center hover:bg-secondary-100 disabled:opacity-30">
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input type="number" min="0" value={qty || ''} onChange={(e) => setQty(it, parseInt(e.target.value, 10) || 0)} placeholder="0"
                        className="w-12 text-center text-sm border border-secondary-300 rounded py-1 focus:ring-2 focus:ring-primary-500 focus:border-primary-500" />
                      <button type="button" onClick={() => setQty(it, qty + 1)} className="w-7 h-7 rounded-full border border-secondary-300 flex items-center justify-center hover:bg-secondary-100">
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    )}
                  </div>
                );
              })}
              {count > items.length && (
                <div className="flex justify-center pt-2">
                  <button type="button" onClick={() => setPlafond((p) => p + LIMITE)} disabled={isFetching} className="btn-secondary btn-sm inline-flex items-center gap-1.5">
                    {isFetching && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                    Afficher les suivants ({count - items.length} restant{count - items.length > 1 ? 's' : ''})
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {!enPanneau && horsListe.length > 0 && (
          <div className="px-5 py-2 border-t bg-primary-50/50 flex flex-wrap items-center gap-1.5 text-xs text-secondary-700">
            <span className="text-secondary-500">Aussi dans la sélection :</span>
            {horsListe.map(({ item, qty }) => (
              <span key={item.id} className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-white border border-primary-200">
                {qty} × {item.name}
                <button type="button" onClick={() => setQty(item, 0)} className="p-0.5 rounded-full hover:bg-secondary-100" aria-label={`Retirer ${item.name} de la sélection`}><X className="w-3 h-3" /></button>
              </span>
            ))}
          </div>
        )}

        {/* Pied */}
        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t bg-secondary-50 rounded-b-xl">
          <div className="flex items-center gap-3">
            {enPanneau && <span className="text-xs text-secondary-500">Un clic sur « + » ajoute au chapitre.</span>}
            {!enPanneau && <span className="text-sm text-secondary-600">{totalSelected > 0 ? `${totalSelected} article${totalSelected > 1 ? 's' : ''} sélectionné${totalSelected > 1 ? 's' : ''}` : 'Aucune sélection'}</span>}
            {can('articles', 'create') && !creation && (
              <button type="button" onClick={() => setCreation(true)} className="text-xs text-primary-700 hover:underline flex items-center gap-1"><Plus className="w-3 h-3" /> Créer un article</button>
            )}
          </div>
          {!enPanneau && (
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="btn-secondary btn-sm">Retour au devis</button>
            <button type="button" onClick={() => poser(choisis, true)} disabled={totalSelected === 0 || ajout} className="btn-primary btn-sm">
              <ShoppingCart className="w-4 h-4 mr-1" /> Ajouter au devis
            </button>
          </div>
          )}
        </div>
      </div>
  );
  if (enPanneau) return contenu;
  return (
    <CalqueModal onClose={onClose} z="z-[60]" titreId="catalogue-devis-titre" className="flex items-center justify-center bg-black/40">
      {contenu}
    </CalqueModal>
  );
}

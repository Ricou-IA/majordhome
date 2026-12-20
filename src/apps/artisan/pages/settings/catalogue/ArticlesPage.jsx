// src/apps/artisan/pages/settings/catalogue/ArticlesPage.jsx
// Catalogue (`/catalogue`, entrée du menu depuis le 2026-12-20 ; avant : Paramètres → Fournisseurs → Articles) : la base du devis de l'org (un article par ligne fournisseur,
// fusionnés quand ils sont communs). Liste filtrée (recherche classée, nature, catégorie → marque → gamme → diamètre,
// articles à compléter), paginée ; les pièces détachées (un tiers de la base) sont masquées tant qu'on ne les demande pas ; `?item=<id>` ouvre la fiche (ArticleDrawer). Page ouverte au rôle qui a `articles.edit` (team_leader par
// défaut, org_admin compris — Eric 2026-10-27) via `SettingsPage acces` ; l'harmonisation reste réservée à l'org_admin.
// Spec docs/superpowers/specs/2026-10-24-articles-majordhome-matrice-fournisseurs-design.md § 5.6.
import { Combobox } from '@/components/ui/combobox';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Search, ChevronLeft, ChevronRight, Package, Boxes, Plus, Layers, Upload, Truck } from 'lucide-react';
import { LignesSquelette } from '@/components/ui/squelette';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { useAuth } from '@contexts/AuthContext';
import { useCanAccess } from '@hooks/usePermissions';
import { useDebounce } from '@hooks/useDebounce';
import { useCatalogItems, useCatalogBrands, useCatalogGammes, useCatalogDiametres } from '@hooks/useCatalogItems';
import { CATEGORIE_PIECE_DETACHEE } from '@/lib/catalogue/piecesDetachees';
import { PRODUCT_CATEGORIES } from '@services/suppliers.service';
import { formatEuro } from '@/lib/utils';
import { estFrais } from '@/lib/catalogue/ageDePrix.js';
import SettingsPage from '../SettingsPage';
import ArticleDrawer from './ArticleDrawer';
import ArticleStockModal from './ArticleStockModal';
import DevisCreateArticleForm from '../../../components/devis/DevisCreateArticleForm';
import { NATURES_ARTICLE } from '@/lib/catalogue/natures.js';

const PAGE_SIZE = 50;
const SANS_CATEGORIE = '__sans__';
const CATEGORIE_LABELS = Object.fromEntries(PRODUCT_CATEGORIES.map((c) => [c.value, c.label]));
// Articles à compléter : ce qu'il manque pour qu'un article soit proposable proprement au devis
const A_COMPLETER = [
  { value: '', label: 'Tous les articles' },
  { value: 'prix', label: 'Sans prix de vente' },
  { value: 'marque', label: 'Sans marque' },
  { value: 'offre', label: 'Sans offre fraîche' },
];
const NATURE_LABELS = { main: 'équipement', accessory: 'option', consumable: 'consommable', stock: 'matériel stocké', main_oeuvre: 'main d’œuvre' };

export default function ArticlesPage() {
  const { organization, isOrgAdmin } = useAuth();
  const { can } = useCanAccess();
  const peutCreer = can('articles', 'create');
  const peutCorriger = can('articles', 'edit');
  const orgId = organization?.id;
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const itemOuvert = searchParams.get('item');

  const [search, setSearch] = useState('');
  const debounced = useDebounce(search, 300);
  const [category, setCategory] = useState('');
  const [brand, setBrand] = useState('');
  const [gamme, setGamme] = useState('');
  const [diametre, setDiametre] = useState('');
  const [aCompleter, setACompleter] = useState('');
  const [avecPieces, setAvecPieces] = useState(false);
  const [nature, setNature] = useState('');
  const [page, setPage] = useState(0);
  const [creation, setCreation] = useState(null); // null | 'article' | 'stock'

  useEffect(() => { setPage(0); }, [debounced, category, brand, gamme, diametre, aCompleter, avecPieces, nature]);

  // un filtre plus large qui change vide les filtres plus fins : ils ne désignent plus forcément quelque chose
  const changerCategorie = (c) => { setCategory(c); setBrand(''); setGamme(''); setDiametre(''); };
  const changerMarque = (b) => { setBrand(b); setGamme(''); setDiametre(''); };
  const changerGamme = (g) => { setGamme(g); setDiametre(''); };
  const changerACompleter = (v) => { setACompleter(v); if (v === 'marque') changerMarque(''); };
  const cats = useMemo(() => (category && category !== SANS_CATEGORIE ? [category] : []), [category]);

  const filtres = useMemo(() => ({
    search: debounced,
    categories: cats,
    sansCategorie: category === SANS_CATEGORIE,
    natures: nature ? [nature] : [],
    brand: brand || null,
    gamme: gamme || null,
    diametre: diametre || null,
    sansPrixVente: aCompleter === 'prix',
    sansMarque: aCompleter === 'marque',
    sansOffreFraiche: aCompleter === 'offre',
    sansPiecesDetachees: !avecPieces,
    page,
    pageSize: PAGE_SIZE,
  }), [debounced, cats, category, brand, gamme, diametre, aCompleter, avecPieces, nature, page]);

  const { items, count, isLoading, isFetching } = useCatalogItems(orgId, filtres);
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const { brands } = useCatalogBrands(orgId, cats);
  const { gammes } = useCatalogGammes(orgId, cats, brand || null);
  const { diametres } = useCatalogDiametres(orgId, cats, brand || null, gamme || null);
  const pagination = (
    <div className="flex items-center gap-1">
      <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)} aria-label="Page précédente" className="p-1 rounded hover:bg-secondary-100 disabled:opacity-40"><ChevronLeft className="w-4 h-4" /></button>
      <span>page {page + 1} / {pages}</span>
      <button type="button" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Page suivante" className="p-1 rounded hover:bg-secondary-100 disabled:opacity-40"><ChevronRight className="w-4 h-4" /></button>
    </div>
  );

  const ouvrir = (id) => setSearchParams(id ? { item: id } : {});
  // Catalogue vide (aucun filtre posé) : on propose d'importer ou de créer, au lieu de « pour ces filtres »
  const sansFiltre = !debounced && !category && !brand && !gamme && !diametre && !aCompleter && !nature;

  return (
    <SettingsPage title="Catalogue" parent={null} acces={{ resource: 'articles', action: 'edit' }} description="La base du devis : un article par ligne fournisseur, fusionnés quand ils sont communs. Au devis, la marge est estimée sur le prix d'achat le plus bas en base ; l'âge du prix est indicatif.">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {/* fournisseurs et leurs catalogues : même droit que cette page (articles.edit) */}
        <Button asChild variant="secondary" size="sm"><Link to="/settings/suppliers"><Truck aria-hidden="true" /> Fournisseurs</Link></Button>
        {/* créer un article = articles.create (la base refuse aussi) ; le stock rattache aussi des lignes = articles.edit */}
        {/* importer un fichier d'articles = org_admin seul (écran et RPC) */}
        {(peutCreer || isOrgAdmin) && <span className="ml-auto flex flex-wrap gap-2">
          {isOrgAdmin && <Button asChild variant="secondary" size="sm"><Link to="/catalogue/import"><Upload aria-hidden="true" /> Importer</Link></Button>}
          {peutCreer && peutCorriger && <button type="button" onClick={() => setCreation('stock')} className="btn-secondary btn-sm"><Layers className="w-3.5 h-3.5 mr-1" /> Article de stock depuis mes achats</button>}
          {peutCreer && <button type="button" onClick={() => setCreation(creation === 'article' ? null : 'article')} className="btn-primary btn-sm"><Plus className="w-3.5 h-3.5 mr-1" /> Nouvel article</button>}
        </span>}
      </div>

      {peutCreer && creation === 'article' && (
        <DevisCreateArticleForm orgId={orgId} defaultKind="main_oeuvre" submitLabel="Créer l'article"
          onCreated={(item) => { setCreation(null); ouvrir(item.id); }} onCancel={() => setCreation(null)} />
      )}

      <div className="card space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-secondary-400" />
            <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Mots du libellé, marque, modèle, EAN, référence fournisseur…"
              className="w-full pl-10 pr-4 py-2 border border-secondary-300 rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500" />
          </div>
          <Combobox value={nature} onChange={(v) => setNature(v)} libelle="Nature" className="w-auto min-w-[11rem]"
            options={[{ value: '', label: 'Toutes les natures' }, ...NATURES_ARTICLE.map((n) => ({ value: n.value, label: n.label }))]} />
          <Combobox value={category} onChange={changerCategorie} libelle="Catégorie" className="w-auto min-w-[11rem]"
            options={[{ value: '', label: 'Toutes les catégories' }, ...PRODUCT_CATEGORIES.map((c) => ({ value: c.value, label: c.label })), { value: SANS_CATEGORIE, label: 'Sans catégorie' }]} />
          {brands.length > 0 && aCompleter !== 'marque' && (
            <Combobox value={brand} onChange={changerMarque} libelle="Marque" className="w-auto min-w-[11rem]"
              options={[{ value: '', label: `Toutes les marques (${brands.length})` }, ...brands.map((b) => ({ value: b, label: b }))]} />
          )}
          {gammes.length > 0 && (
            <Combobox value={gamme} onChange={changerGamme} libelle="Gamme" className="w-auto min-w-[11rem]"
              options={[{ value: '', label: `Toutes les gammes (${gammes.length})` }, ...gammes.map((g) => ({ value: g, label: g }))]} />
          )}
          {diametres.length > 0 && (
            <Combobox value={diametre} onChange={setDiametre} libelle="Diamètre" className="w-auto min-w-[9rem]"
              options={[{ value: '', label: 'Tous les diamètres' }, ...diametres.map((v) => ({ value: v, label: `Ø ${v}` }))]} />
          )}
          <Combobox value={aCompleter} onChange={changerACompleter} libelle="À compléter" className="w-auto min-w-[11rem]" options={A_COMPLETER} />
          {category !== CATEGORIE_PIECE_DETACHEE && (
            <label className="inline-flex items-center gap-1.5 text-sm text-secondary-700 cursor-pointer">
              <input type="checkbox" checked={avecPieces} onChange={(e) => setAvecPieces(e.target.checked)} className="w-4 h-4 rounded border-secondary-300 text-primary-600" />
              Avec les pièces détachées
            </label>
          )}
        </div>

        <div className="flex items-center justify-between text-xs text-secondary-500">
          <span>{count} article{count > 1 ? 's' : ''}{isFetching && !isLoading ? ' · actualisation…' : ''}</span>
          {pagination}
        </div>

        {isLoading ? (
          <LignesSquelette nombre={8} libelle="Chargement des articles" className="py-2" />
        ) : items.length === 0 && sansFiltre ? (
          <EmptyState icon={Boxes} message="Aucun article dans le catalogue"
            detail={isOrgAdmin || peutCreer ? 'Importez votre base d’articles ou créez votre premier article.' : undefined}
            secondaryAction={isOrgAdmin ? { label: 'Importer', icon: Upload, onClick: () => navigate('/catalogue/import') } : undefined}
            action={peutCreer ? { label: 'Nouvel article', icon: Plus, onClick: () => setCreation('article') } : undefined} />
        ) : items.length === 0 ? (
          <div className="text-center py-12 text-secondary-400">
            <Boxes className="w-10 h-10 mx-auto mb-2 opacity-40" />
            <p className="text-sm">Aucun article pour ces filtres</p>
          </div>
        ) : (
          <div className="divide-y divide-secondary-100">
            {items.map((it) => {
              const frais = estFrais(it.prix_le_plus_recent);
              return (
                <button key={it.id} type="button" onClick={() => ouvrir(it.id)} className="w-full flex items-center gap-3 py-2.5 text-left hover:bg-secondary-50 px-2 rounded">
                  {it.image_url ? <img src={it.image_url} alt="" className="w-10 h-10 object-contain rounded border border-secondary-100 bg-white flex-shrink-0" />
                    : <div className="w-10 h-10 rounded bg-secondary-100 flex items-center justify-center flex-shrink-0"><Package className="w-4 h-4 text-secondary-400" /></div>}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-medium text-secondary-900 truncate">{it.code && <span className="font-mono text-[11px] text-secondary-500 mr-1">{it.code}</span>}{it.name}</span>
                      {it.brand && <span className="px-1 py-0.5 text-[11px] bg-secondary-100 text-secondary-600 rounded">{it.brand}</span>}
                      {it.category ? <span className="px-1 py-0.5 text-[11px] bg-secondary-100 text-secondary-600 rounded">{CATEGORIE_LABELS[it.category] || it.category}</span>
                        : <span className="px-1 py-0.5 text-[11px] bg-amber-50 text-amber-700 rounded">sans catégorie</span>}
                      {['stock', 'main_oeuvre'].includes(it.product_kind) && <span className="px-1 py-0.5 text-[11px] bg-secondary-100 text-secondary-700 rounded">{NATURE_LABELS[it.product_kind]}</span>}
                      {it.offres_actives === 0 && it.offres_total > 0 && <span className="px-1 py-0.5 text-[11px] bg-secondary-200 text-secondary-600 rounded">plus au catalogue</span>}
                    </div>
                    <p className="text-xs text-secondary-400 truncate">
                      {it.gamme ? `${it.gamme} · ` : ''}{it.diametre ? `Ø ${it.diametre} · ` : ''}
                      {it.offres_actives} offre{it.offres_actives > 1 ? 's' : ''}{it.fournisseurs?.length ? ` (${it.fournisseurs.join(', ')})` : ''}
                      {it.meilleur_prix_achat != null ? ` · achat ${formatEuro(it.meilleur_prix_achat)}` : ''}
                      {it.offres_actives > 0 && !frais ? ' · aucun prix frais' : ''}
                    </p>
                  </div>
                  <span className={`text-sm w-24 text-right flex-shrink-0 ${Number(it.selling_price_ht) > 0 ? 'text-secondary-900' : 'text-amber-600'}`}>
                    {Number(it.selling_price_ht) > 0 ? formatEuro(it.selling_price_ht) : 'vente à saisir'}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {!isLoading && pages > 1 && <div className="flex justify-end text-xs text-secondary-500">{pagination}</div>}
      </div>

      {itemOuvert && <ArticleDrawer orgId={orgId} itemId={itemOuvert} onClose={() => ouvrir(null)} />}
      {creation === 'stock' && <ArticleStockModal orgId={orgId} onClose={() => setCreation(null)} onCreated={(id) => ouvrir(id)} />}
    </SettingsPage>
  );
}

/**
 * DevisStepLines.jsx — Étape 2 du wizard : éditeur de lignes
 * ============================================================================
 * - Chapitres prédéfinis par la famille, chacun typé (équipement, option, stock, main d'œuvre, libre, fumisterie) :
 *   le « Catalogue » du chapitre propose les articles de cette nature (décisions d'Eric, 2026-10-25)
 * - « Ligne libre » dans tout chapitre (petite fourniture au forfait, prestation, main d'œuvre ponctuelle)
 * - TVA du devis : celle de la famille par défaut, changeable d'un geste pour toutes les lignes
 * - Marque d'une ligne de stock choisie dans le devis (prix d'achat de la marque)
 * - Remise par ligne (%) ; glisser-déposer des lignes (poignée, entre chapitres) et des chapitres (devisOrdre.js)
 * - Lignes libres sans article : création de l'article à la ligne ou en lot (org_admin, natures.js)
 * - « Importer une offre fournisseur » : lignes d'une offre PDF rangées dans les chapitres par nature (ImportOffreDevisModal)
 * - Coche « Caractéristiques » par ligne d'article (compteur calculé ici, une fois pour tout l'écran) et description libre
 * - Crayon « Éditer l'article » par ligne d'article : tiroir ArticleDrawer par-dessus le devis, lignes réalignées à la fermeture
 * - Chapitre et liste de lignes : DevisSectionBlock.jsx
 * - Totaux en temps réel
 * ============================================================================
 */

import { ListeChoix } from '@/components/ui/liste-choix';
import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { productCategoriesForSection } from '@services/devis.service';
import { typeChapitre, tvaDuDevis, TAUX_TVA } from '@/lib/devisConfig.js';
import { marquesDesOffres, appliquerMarque } from '@/lib/catalogue/marqueLigne.js';
import { lignesCaracteristiques } from '@/lib/devisCaracteristiques.js';
import { realignerLigne } from '@/lib/devisLigneArticle.js';
import { styleGlisse } from '@/lib/echelleEcran';
import { canonicalFieldsForCategory } from '@/shared/specs';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { logger } from '@lib/logger';
import { useCanAccess } from '@hooks/usePermissions';
import { useCatalogItemOffers, useCatalogItemMutations } from '@hooks/useCatalogItems';
import { catalogItemKeys } from '@hooks/cacheKeys';
import { catalogItemsService } from '@services/catalogItems.service';
import { deplacerLigne, deplacerChapitre, ajouterAuChapitre, rangDuChapitre, indexDuChapitre } from '@/lib/devisOrdre.js';
import { appliquerTva } from '@/lib/devisAides.js';
import { lignesApercu } from '@/lib/devisApercu.js';
import { chapitres } from '@/lib/devisDocumentModel.js';
import { sousTotauxHt } from '@/lib/devisMiseEnPage.js';
import { VUE_APERCU, VUE_BIBLIOTHEQUE } from './usePanneauBibliotheque';
import { articleDepuisLigne, lignesSansArticle } from '@/lib/catalogue/natures.js';
import { insererLignesOffre } from '@/lib/catalogue/offreRapprochement.js';
import DevisProductPicker from './DevisProductPicker';
import { SectionBlock, ListeLignes } from './DevisSectionBlock';
import EntreChapitres from './EntreChapitres';
import ArticleDrawer from '../../pages/settings/catalogue/ArticleDrawer';
import MetreFumisterie from './metre/MetreFumisterie';
import { finDuChapitre, remplacerLignesMetre } from './metre/metreModel';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { moduleActif } from '@/lib/modules';
import ImportOffreDevisModal from './ImportOffreDevisModal';
import { Plus, Package, BookmarkPlus } from 'lucide-react';

// Références stables : une valeur par défaut recréée à chaque rendu relancerait les useMemo qui en dépendent
const AUCUN_ARTICLE = new Map();
const AUCUN_COMPTE = new Map();


// =============================================================================
// COMPOSANT PRINCIPAL
// =============================================================================

/**
 * @param {Array<object>|null|undefined} [props.metrePrecedent] lignes du moteur du métré déjà posé sur ce devis (session ou
 *   enregistré) ; null = aucun ; undefined = pas encore lu (la réinjection est alors refusée)
 * @param {string|null} [props.dossierMetre] clé du brouillon de métré (lead, carte SAV ou devis) ; null = pas de brouillon
 * @param {{ cible: HTMLElement|null, vue: string, setVue: (v: string) => void }|null} [props.panneau] panneau de droite de la
 *   saisie (usePanneauBibliotheque) : la bibliothèque du chapitre actif s'y rend quand il est affiché, sinon en fenêtre
 */
export default function DevisStepLines({ orgId, lines, setLines, leadId, family, onMetreValidated, metrePrecedent = null, metreActuel = null, onRetirerMetre, dossierMetre = null, devisConfig, importOffreOuvert = false, onFermerImportOffre, articles = AUCUN_ARTICLE, panneau = null }) {
  // Bibliothèque ouverte sur un chapitre, désigné par son RANG (il survit aux ajouts et retraits de lignes) ;
  // `enPanneau` : rendue dans le panneau de droite, le devis reste modifiable à côté.
  const [pickerForSection, setPickerForSection] = useState(null); // { rang, enPanneau }
  const dernierRang = useRef(0);
  const ciblePanneau = panneau?.cible || null;
  const panneauVue = panneau?.vue;
  const setVuePanneau = panneau?.setVue;
  const [metreForSection, setMetreForSection] = useState(null); // index global de la section FUMISTERIE
  const [metreDepart, setMetreDepart] = useState(null); // relevé du métré du devis, rouvert par « Reprendre le relevé »
  const [retraitMetre, setRetraitMetre] = useState(null); // { index, retirees } : confirmation de « Retirer le métré »
  // Métré assisté = module Fumisterie : sans lui le chapitre reste un chapitre ordinaire (saisie et catalogue).
  const { settings: orgSettings } = useOrgSettings();
  const metreOuvert = moduleActif(orgSettings, 'fumisterie');
  // TVA du devis DÉRIVÉE à chaque rendu (tvaDuDevis) : les lignes chiffrées font foi (devis repris, devis type chargé) ;
  // le choix mémorisé ne sert que tant que le devis n'a aucune ligne chiffrée ; changer de famille l'oublie.
  const [tvaChoisie, setTvaChoisie] = useState(null);
  useEffect(() => { setTvaChoisie(null); }, [family]);
  const tvaDevis = tvaDuDevis({ forcee: tvaChoisie, lines, config: devisConfig, famille: family });

  const changerTvaDevis = useCallback((valeur) => {
    const t = Number(valeur);
    setTvaChoisie(t);
    setLines((prev) => appliquerTva(prev, t));
  }, [setLines]);

  // Offres des articles posés (marques des articles de stock)
  const itemIdsKey = useMemo(() => [...new Set(lines.map((l) => l.catalog_item_id).filter(Boolean))].sort().join(','), [lines]);
  const { offers } = useCatalogItemOffers(orgId, itemIdsKey ? itemIdsKey.split(',') : []);
  const offresParItem = useMemo(() => {
    const m = new Map();
    for (const o of offers) { if (!m.has(o.item_id)) m.set(o.item_id, []); m.get(o.item_id).push(o); }
    return m;
  }, [offers]);
  const marquesParItem = useMemo(() => {
    const m = new Map();
    for (const [id, os] of offresParItem) m.set(id, marquesDesOffres(os));
    return m;
  }, [offresParItem]);

  // Nombre de caractéristiques imprimables par article (le schéma est celui de la catégorie de l'article)
  const nbParItem = useMemo(() => {
    if (articles.size === 0) return AUCUN_COMPTE;
    const m = new Map();
    for (const [id, article] of articles) m.set(id, lignesCaracteristiques(article, canonicalFieldsForCategory(article.category)).length);
    return m;
  }, [articles]);

  const updateLine = useCallback((index, updatedLine) => {
    setLines((prev) => prev.map((l, i) => (i === index ? updatedLine : l)));
  }, [setLines]);

  const changerMarque = useCallback((index, marque) => {
    setLines((prev) => prev.map((l, i) => (i === index ? appliquerMarque(l, marque, offresParItem.get(l.catalog_item_id) || []) : l)));
  }, [setLines, offresParItem]);

  const removeLine = useCallback((index) => {
    setLines((prev) => prev.filter((_, i) => i !== index));
  }, [setLines]);

  // Glisser-déposer : une ligne (dans son chapitre ou vers un autre) ou un chapitre entier avec ses lignes
  const onDragEnd = useCallback(({ source, destination, type }) => {
    if (!destination) return;
    if (type === 'CHAPITRE') {
      if (source.index !== destination.index) {
        setLines((prev) => deplacerChapitre(prev, source.index, destination.index));
        // les rangs ont changé : la bibliothèque ne désigne plus le même chapitre, on la referme
        setPickerForSection(null);
        if (panneauVue === VUE_BIBLIOTHEQUE) setVuePanneau?.(VUE_APERCU);
      }
      return;
    }
    const deBloc = Number(source.droppableId.replace('bloc-', ''));
    const versBloc = Number(destination.droppableId.replace('bloc-', ''));
    if (deBloc === versBloc && source.index === destination.index) return;
    setLines((prev) => deplacerLigne(prev, { deBloc, deRang: source.index, versBloc, versRang: destination.index }));
  }, [setLines, panneauVue, setVuePanneau]);

  // Créer l'article de la base depuis une ligne libre (articles.create) : la ligne reste telle quelle et pointe vers l'article
  const { can } = useCanAccess();
  const peutCreerArticles = can('articles', 'create');
  const { createItem } = useCatalogItemMutations(orgId);
  const [creationIndex, setCreationIndex] = useState(null);
  const typeDeLigne = useCallback((index) => {
    for (let i = index; i >= 0; i--) if (lines[i]?.line_type === 'section_title') return typeChapitre(devisConfig, family, lines[i].designation);
    return 'libre';
  }, [lines, devisConfig, family]);
  const creerUnArticle = useCallback(async (index, type) => {
    const ligne = lines[index];
    const titre = [...lines.slice(0, index + 1)].reverse().find((l) => l.line_type === 'section_title')?.designation;
    const article = articleDepuisLigne(ligne, type, productCategoriesForSection(titre, family, devisConfig)[0] || null);
    if (!article) return false;
    const item = await createItem(article);
    setLines((prev) => prev.map((l) => (l === ligne ? { ...l, catalog_item_id: item.id } : l)));
    return true;
  }, [lines, family, devisConfig, createItem, setLines]);
  const creerArticle = useCallback(async (index, type) => {
    setCreationIndex(index);
    try { if (await creerUnArticle(index, type)) toast.success('Article créé dans la base'); }
    catch (err) { toast.error(err?.message || 'Création refusée'); }
    finally { setCreationIndex(null); }
  }, [creerUnArticle]);
  const aCreer = useMemo(() => (peutCreerArticles ? lignesSansArticle(lines) : []), [peutCreerArticles, lines]);
  const creerTousLesArticles = useCallback(async () => {
    let faits = 0;
    const echecs = [];
    for (const i of aCreer) {
      setCreationIndex(i);
      try { if (await creerUnArticle(i, typeDeLigne(i))) faits += 1; }
      catch (err) { echecs.push(`${lines[i].designation} : ${err?.message || 'refusé'}`); }
    }
    setCreationIndex(null);
    if (faits) toast.success(`${faits} article${faits > 1 ? 's' : ''} créé${faits > 1 ? 's' : ''} dans la base`);
    echecs.forEach((e) => toast.error(e));
  }, [aCreer, creerUnArticle, typeDeLigne, lines]);

  // « Éditer l'article » depuis une ligne : la fiche d'avant est capturée à l'OUVERTURE du tiroir, les lignes de cet
  // article sont réalignées à la fermeture (module pur devisLigneArticle.js ; le prix d'achat n'est pas touché).
  const queryClient = useQueryClient();
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const [articleOuvert, setArticleOuvert] = useState(null); // { itemId, avant }
  const ouvrirArticle = useCallback((itemId) => {
    const avant = articles.get(itemId);
    if (!avant) { toast.error('Fiche de l’article indisponible, réessayez dans un instant'); return; }
    setArticleOuvert({ itemId, avant });
  }, [articles]);
  const fermerArticle = useCallback(async () => {
    const ouvert = articleOuvert;
    setArticleOuvert(null);
    if (!ouvert) return;
    const { itemId, avant } = ouvert;
    try {
      await queryClient.invalidateQueries({ queryKey: catalogItemKeys.all(orgId) });
      const { data, error } = await catalogItemsService.getItemsSpecs(orgId, [itemId]);
      const apres = data?.[0];
      if (error || !apres) throw error || new Error('article introuvable');
      const champs = canonicalFieldsForCategory(apres.category);
      const avantLignes = linesRef.current;
      const apresLignes = avantLignes.map((l) => (l.catalog_item_id === itemId ? realignerLigne(l, avant, apres, champs) : l));
      if (apresLignes.some((l, i) => l !== avantLignes[i])) {
        setLines(apresLignes);
        toast.success('Ligne mise à jour depuis l’article');
      }
    } catch (err) {
      logger.error("[DevisStepLines] réalignement après édition d'article", err);
      toast.error('Relecture de l’article impossible : les lignes n’ont pas été mises à jour');
    }
  }, [articleOuvert, queryClient, orgId, setLines]);

  // Structurer les lignes en chapitres
  const sections = useMemo(() => {
    const result = [];
    let currentSection = null;
    lines.forEach((line, globalIndex) => {
      if (line.line_type === 'section_title') {
        currentSection = { sectionIndex: globalIndex, section: line, children: [] };
        result.push(currentSection);
      } else if (currentSection) {
        currentSection.children.push({ line, globalIndex });
      } else if (result.length === 0 || result[result.length - 1].section) {
        currentSection = { sectionIndex: -1, section: null, children: [{ line, globalIndex }] };
        result.push(currentSection);
      } else {
        result[result.length - 1].children.push({ line, globalIndex });
      }
    });
    return result;
  }, [lines]);
  // un montant par bloc de `sections` (même découpage que le document)
  const sousTotaux = useMemo(() => sousTotauxHt(chapitres(lignesApercu(lines))), [lines]);

  /** Ouvre la bibliothèque sur le chapitre de ce rang : dans le panneau de droite s'il est à l'écran, sinon en fenêtre. */
  const ouvrirBibliotheque = useCallback((rang) => {
    if (indexDuChapitre(lines, rang) < 0) return false;
    const enPanneau = !!ciblePanneau && ciblePanneau.offsetParent !== null; // panneau masqué sous l'écran large
    dernierRang.current = rang;
    setPickerForSection({ rang, enPanneau });
    if (enPanneau) setVuePanneau?.(VUE_BIBLIOTHEQUE);
    return true;
  }, [lines, ciblePanneau, setVuePanneau]);

  const handleAddProductsToSection = useCallback((sectionGlobalIndex) => {
    ouvrirBibliotheque(rangDuChapitre(lines, sectionGlobalIndex));
  }, [lines, ouvrirBibliotheque]);

  // Le panneau commande aussi : « Aperçu » referme la bibliothèque, « Bibliothèque » l'ouvre sur le dernier chapitre
  // servi (à défaut le premier). Sans chapitre il n'y a rien à ouvrir : on le dit et le panneau revient à l'aperçu.
  useEffect(() => {
    if (panneauVue === VUE_APERCU && pickerForSection?.enPanneau) setPickerForSection(null);
    if (panneauVue === VUE_BIBLIOTHEQUE && !pickerForSection && !ouvrirBibliotheque(dernierRang.current) && !ouvrirBibliotheque(0)) {
      setVuePanneau?.(VUE_APERCU);
      toast.info('Choisissez d’abord une famille : le catalogue ajoute dans un chapitre.');
    }
  }, [panneauVue]); // eslint-disable-line react-hooks/exhaustive-deps

  // Chapitre de la bibliothèque : relu à chaque rendu (titre et type suivent une retouche du chapitre)
  const indexActif = pickerForSection ? indexDuChapitre(lines, pickerForSection.rang) : -1;
  const titreActif = indexActif >= 0 ? lines[indexActif].designation : '';
  const typeActif = indexActif >= 0 ? typeChapitre(devisConfig, family, titreActif) : 'libre';
  const categoriesActives = useMemo(() => (indexActif >= 0 ? productCategoriesForSection(titreActif, family, devisConfig) : []), [indexActif, titreActif, family, devisConfig]);
  // chapitre supprimé pendant que la bibliothèque était ouverte : elle se referme
  const chapitrePerdu = !!pickerForSection && indexActif < 0;
  useEffect(() => {
    if (!chapitrePerdu) return;
    setPickerForSection(null);
    if (panneauVue === VUE_BIBLIOTHEQUE) setVuePanneau?.(VUE_APERCU);
  }, [chapitrePerdu, panneauVue, setVuePanneau]);

  const rangActif = pickerForSection?.rang;
  const handlePickerAddLines = useCallback((newLines) => {
    if (rangActif == null) return;
    setLines((prev) => ajouterAuChapitre(prev, indexDuChapitre(prev, rangActif), newLines));
  }, [rangActif, setLines]);

  // Métré assisté validé → les lignes du métré précédent (session ou déjà enregistré) sont REMPLACÉES,
  // les nouvelles posées en fin de section FUMISTERIE. Métré précédent inconnu (lecture en cours ou en
  // échec) ⇒ rien n'est injecté : on doublerait le chiffrage. Le relevé reste en brouillon.
  const handleMetreValidate = useCallback(({ lignesDevis, metre }) => {
    if (metreForSection == null) return;
    if (metrePrecedent === undefined) {
      toast.error('Le métré déjà enregistré sur ce devis n\'est pas encore lu : réessayez dans un instant');
      return;
    }
    const { lines: suivantes, retirees } = remplacerLignesMetre(lines, metreForSection, metrePrecedent, lignesDevis);
    setLines(suivantes);
    if (retirees > 0) toast.success(`Métré remplacé : ${retirees} ligne${retirees > 1 ? 's' : ''} retirée${retirees > 1 ? 's' : ''}, ${lignesDevis.length} posée${lignesDevis.length > 1 ? 's' : ''}`);
    onMetreValidated?.(metre);
    setMetreForSection(null);
  }, [metreForSection, metrePrecedent, lines, setLines, onMetreValidated]);

  // « Retirer le métré » : retire exactement les lignes produites par le métré (même règle que la réinjection) ;
  // les lignes posées ou retouchées à la main restent. Métré enregistré pas encore lu ⇒ on ne devine pas.
  const demanderRetraitMetre = (index) => {
    if (metrePrecedent === undefined) { toast.error('Le métré enregistré sur ce devis n\'est pas encore lu : réessayez dans un instant'); return; }
    setRetraitMetre({ index, retirees: remplacerLignesMetre(lines, index, metrePrecedent, []).retirees });
  };
  const retirerMetre = () => {
    const { lines: suivantes, retirees } = remplacerLignesMetre(lines, retraitMetre.index, metrePrecedent, []);
    setLines(suivantes);
    onRetirerMetre?.();
    setRetraitMetre(null);
    toast.success(`Métré retiré : ${retirees} ligne${retirees > 1 ? 's' : ''} en moins. Il sera supprimé à l'enregistrement du devis.`);
  };

  const ligneVide = (extra) => ({
    catalog_item_id: null, brand: null, supplier_product_id: null, supplier_id: null, supplier_name: null,
    designation: '', description: '', reference: '', quantity: 1, purchase_price_ht: null, unit_price_ht: 0, tva_rate: tvaDevis,
    show_specs: false, caracteristiques: [], ...extra,
  });

  // Ligne de main d'œuvre saisie à la main
  const addLaborToSection = useCallback((sectionGlobalIndex) => {
    setLines((prev) => {
      const result = [...prev];
      result.splice(finDuChapitre(prev, sectionGlobalIndex), 0, ligneVide({ line_type: 'labor', unit: 'forfait' }));
      return result;
    });
  }, [setLines, tvaDevis]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ligne libre (forfait, petite fourniture, prestation)
  const addFreeformToSection = useCallback((sectionGlobalIndex) => {
    setLines((prev) => {
      const result = [...prev];
      result.splice(finDuChapitre(prev, sectionGlobalIndex), 0, ligneVide({ line_type: 'product', is_freeform: true, unit: 'u' }));
      return result;
    });
  }, [setLines, tvaDevis]); // eslint-disable-line react-hooks/exhaustive-deps

  const addSection = useCallback(() => {
    setLines((prev) => [...prev, { line_type: 'section_title', designation: '', hide_prices: false, quantity: 0, unit_price_ht: 0, tva_rate: 0 }]);
  }, [setLines]);

  // Offre fournisseur importée : chaque ligne part dans le premier chapitre du type de sa nature (secours : nouveau chapitre)
  const insererOffre = useCallback((nouvelles, titreSecours) => {
    setLines((prev) => insererLignesOffre(prev, nouvelles, { typeDe: (titre) => typeChapitre(devisConfig, family, titre), titreSecours }));
  }, [setLines, devisConfig, family]);

  const hasSections = lines.some((l) => l.line_type === 'section_title');

  return (
    <div className="space-y-4">
      {/* TVA du devis */}
      {hasSections && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-secondary-700">
          <label htmlFor="tva-devis" className="font-medium">TVA du devis</label>
          <div className="w-28">
            <ListeChoix
              id="tva-devis"
              value={tvaDevis}
              onChange={changerTvaDevis}
              options={TAUX_TVA.map((t) => ({ value: t, label: `${String(t).replace('.', ',')} %` }))}
            />
          </div>
          <span className="text-xs text-secondary-400">Taux de la famille par défaut ; le changer l&apos;applique à toutes les lignes (chaque ligne reste modifiable).</span>
        </div>
      )}

      {aCreer.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-secondary-600 bg-primary-50/60 border border-primary-100 rounded-lg px-3 py-2">
          <BookmarkPlus className="w-4 h-4 text-primary-600 flex-shrink-0" />
          <span className="flex-1 min-w-0">
            {aCreer.length} ligne{aCreer.length > 1 ? 's' : ''} saisie{aCreer.length > 1 ? 's' : ''} à la main {aCreer.length > 1 ? 'ne sont' : 'n’est'} pas dans la base d’articles.
          </span>
          <button type="button" onClick={creerTousLesArticles} disabled={creationIndex != null} className="btn-secondary btn-sm">
            Créer {aCreer.length > 1 ? `les ${aCreer.length} articles` : 'l’article'}
          </button>
        </div>
      )}

      {hasSections ? (
        <DragDropContext onDragEnd={onDragEnd}>
          <div className="space-y-3">
            {/* lignes avant le premier chapitre (bloc sans titre, toujours en tête) */}
            {sections[0] && !sections[0].section && (
              <ListeLignes droppableId="bloc-0" childLines={sections[0].children} type="libre" onUpdate={updateLine} onRemove={removeLine}
                marquesParItem={marquesParItem} nbParItem={nbParItem} onMarque={changerMarque} onCreerArticle={peutCreerArticles ? creerArticle : undefined} creationIndex={creationIndex} onEditerArticle={ouvrirArticle} />
            )}
            <Droppable droppableId="chapitres" type="CHAPITRE">
              {(drop) => (
                <div ref={drop.innerRef} {...drop.droppableProps} className="space-y-3">
                  {sections.filter((sec) => sec.section).map((sec, rang) => {
                    const blocIndex = sections.indexOf(sec);
                    return (
                      <Draggable key={`chap-${sec.sectionIndex}`} draggableId={`chap-${sec.sectionIndex}`} index={rang}>
                        {(drag) => (
                          <div ref={drag.innerRef} {...drag.draggableProps} style={styleGlisse(drag.draggableProps.style)}>
                            <SectionBlock
                              blocIndex={blocIndex}
                              sectionIndex={sec.sectionIndex}
                              section={sec.section}
                              type={typeChapitre(devisConfig, family, sec.section.designation)}
                              childLines={sec.children}
                              actif={!!pickerForSection?.enPanneau && pickerForSection.rang === rang}
                              poigneeChapitre={drag.dragHandleProps}
                              onUpdate={updateLine}
                              onRemove={removeLine}
                              onAddProducts={handleAddProductsToSection}
                              onAddLabor={addLaborToSection}
                              onAddFreeform={addFreeformToSection}
                              onMetre={metreOuvert ? (i) => { setMetreDepart(null); setMetreForSection(i); } : undefined}
                              diametreMetre={metreActuel?.releve?.diametre ?? null}
                              actionsMetre={metreOuvert && (metreActuel || metrePrecedent?.length) ? {
                                onReprendre: metreActuel ? (i) => { setMetreDepart(metreActuel); setMetreForSection(i); } : null,
                                onRetirer: metrePrecedent?.length ? demanderRetraitMetre : null,
                              } : null}
                              marquesParItem={marquesParItem}
                              nbParItem={nbParItem}
                              onMarque={changerMarque}
                              onCreerArticle={peutCreerArticles ? creerArticle : undefined}
                              creationIndex={creationIndex}
                              onEditerArticle={ouvrirArticle}
                            />
                            <EntreChapitres section={sec.section} montant={sousTotaux[blocIndex] ?? null} dernier={blocIndex === sections.length - 1} onChange={(titre) => updateLine(sec.sectionIndex, titre)} />
                          </div>
                        )}
                      </Draggable>
                    );
                  })}
                  {drop.placeholder}
                </div>
              )}
            </Droppable>
          </div>
        </DragDropContext>
      ) : (
        <div className="text-center py-8 text-secondary-500 text-sm">
          <Package className="w-8 h-8 mx-auto mb-2 opacity-30" />
          Choisissez une famille ci-dessus pour créer les chapitres du devis
        </div>
      )}

      <button type="button" onClick={addSection} className="btn-secondary btn-sm w-full">
        <Plus className="w-3.5 h-3.5 mr-1" /> Ajouter un chapitre
      </button>

      {/* ouverte depuis l'en-tête du devis (DevisEntete), gérée ici : TVA du devis et chapitres sont connus ici */}
      {importOffreOuvert && <ImportOffreDevisModal orgId={orgId} tva={tvaDevis} onInsert={insererOffre} onClose={() => onFermerImportOffre?.()} />}

      {articleOuvert && <ArticleDrawer orgId={orgId} itemId={articleOuvert.itemId} onClose={fermerArticle} />}

      {pickerForSection && indexActif >= 0 && (() => {
        const bibliotheque = (
          <DevisProductPicker
            key={`${typeActif}:${categoriesActives.join(',')}`}
            orgId={orgId}
            categories={categoriesActives}
            typeChapitre={typeActif}
            tvaDevis={tvaDevis}
            onAddLines={handlePickerAddLines}
            onClose={() => setPickerForSection(null)}
            enPanneau={pickerForSection.enPanneau}
            titreChapitre={titreActif}
          />
        );
        return pickerForSection.enPanneau && ciblePanneau ? createPortal(bibliotheque, ciblePanneau) : bibliotheque;
      })()}

      {metreForSection != null && (
        <MetreFumisterie
          orgId={orgId}
          leadId={leadId}
          dossier={dossierMetre}
          family={family}
          tvaDevis={tvaDevis}
          depart={metreDepart}
          onClose={() => { setMetreForSection(null); setMetreDepart(null); }}
          onValidate={handleMetreValidate}
        />
      )}
      <ConfirmDialog open={!!retraitMetre} onOpenChange={(o) => { if (!o) setRetraitMetre(null); }} variant="destructive"
        title="Retirer le métré ?"
        description={`${retraitMetre?.retirees ?? 0} ligne${(retraitMetre?.retirees ?? 0) > 1 ? 's' : ''} issue${(retraitMetre?.retirees ?? 0) > 1 ? 's' : ''} du métré ${(retraitMetre?.retirees ?? 0) > 1 ? 'seront retirées' : 'sera retirée'} du devis ; les lignes retouchées à la main restent. Le relevé sera supprimé à l’enregistrement du devis.`}
        confirmLabel="Retirer le métré" onConfirm={retirerMetre} />
    </div>
  );
}

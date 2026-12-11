// src/apps/artisan/components/devis/metre/MetreFumisterie.jsx
// Métré assisté (plein écran, au-dessus de CreateDevisModal) : qualification → relevé → validation.
// Les lignes validées sont injectées dans la section FUMISTERIE du devis ; le métré (relevé +
// résultat FIGÉ + engine_version) est rendu à l'appelant, qui l'enregistre après création du devis.
import { useEffect, useMemo, useState } from 'react';
import { X, ArrowLeft, Check, AlertTriangle, RotateCcw, Trash2 } from 'lucide-react';
import { CalqueModal } from '@/components/ui/calque-modal';
import { toast } from 'sonner';
import { useAuth } from '@contexts/AuthContext';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { useFumConfigurations, useFumBundle, useFumFabricantsDuMetre } from '@hooks/useFumisterie';
import { buildFumisterieConfig } from '@/lib/fumisterie/config.js';
import { comparerFabricants, choisirColonne, champsAcorriger, parametreVisible, gabaritPourConfiguration } from '@/lib/fumisterie/index.js';
import { LignesSquelette } from '@/components/ui/squelette';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@components/ui/confirm-dialog';
import { logger } from '@lib/logger';
import QualificationStep from './QualificationStep';
import ReleveStep from './ReleveStep';
import { useMetreDraft } from './useMetreDraft';
import { releveInitial, versLignesDevis, resultatDeColonne, criteresDepuisFamille, LIBELLES_COURTS, aConfirmerAvantAjout, resumeMetre } from './metreModel';
import RecapMetre from './RecapMetre';
import EtapesMetre from './EtapesMetre';
import { releveSaisi } from '@/lib/fumisterie/planModel.js';
import { formatEuro } from '@/lib/utils';
import { nouveauBrouillon, clesModifiees, ajouterModifies, resumeBrouillon, titreReprise, contradictionFamille } from '@/lib/fumisterie/brouillon.js';
import { MenuActions } from '@/components/ui/menu-actions';
import { useFabricantPrefere } from './useFabricantPrefere';

const EMPTY = [];
/** « 2 pièces seront ajoutées à 0 € », sinon « Des contrôles sont en alerte ». */
const titreConfirmationAjout = ({ sansPrix }) => (!sansPrix.length ? 'Des contrôles sont en alerte'
  : sansPrix.length > 1 ? `${sansPrix.length} pièces seront ajoutées à 0 €` : '1 pièce sera ajoutée à 0 €');
const Chargement = ({ libelle }) => <LignesSquelette nombre={4} libelle={libelle} className="max-w-2xl" />;

/** Blocage explicite (erreur de requête, fournisseur absent) : jamais un écran vide, jamais le texte technique. */
function Blocage({ titre, message, action }) {
  return (
    <div role="alert" className="flex items-start gap-3 max-w-2xl p-4 rounded-xl border border-st-alerte/30 bg-st-alerte-bg text-secondary-800">
      <AlertTriangle className="w-5 h-5 mt-0.5 shrink-0 text-st-alerte" />
      <div>
        <p className="font-semibold">{titre}</p>{message && <p className="text-sm text-secondary-700 mt-1">{message}</p>}
        {action && <div className="mt-3">{action}</div>}
      </div>
    </div>
  );
}

// Étapes : 0 = solution, 1 = relevé, 2 = récapitulatif (seule étape qui écrit dans le devis). `tvaDevis` : taux du devis,
// posé sur les lignes ajoutées. `depart` : { configurationId, releve } du métré du devis (« Reprendre le relevé ») — ouvre son
// relevé, recalculé avec les règles actuelles ; rien n'est écrit avant « Ajouter au devis ».
export default function MetreFumisterie({ orgId, leadId, dossier = null, family, tvaDevis = null, depart = null, onClose, onValidate }) {
  const { user } = useAuth();
  const { settings } = useOrgSettings();
  const reglages = useMemo(() => buildFumisterieConfig(settings), [settings]);
  const { draft, setDraft, clear } = useMetreDraft(user?.id, dossier);
  const [init] = useState(() => (depart ? { etape: 1, criteres: criteresDepuisFamille(family), configurationId: depart.configurationId, releve: depart.releve } : draft));
  const [etape, setEtape] = useState(init?.etape ?? 0);
  // Brouillon en cours ⇒ ses critères ; sinon appareil + combustible viennent de la famille du devis.
  const [criteres, setCriteres] = useState(init?.criteres ?? criteresDepuisFamille(family));
  const [configurationId, setConfigurationId] = useState(init?.configurationId ?? null);
  const [releve, setReleveState] = useState(init?.releve ?? null);
  // Champs touchés par l'utilisateur : le brouillon n'existe qu'après une première saisie (cliquer une carte ne
  // l'écrit plus). Un brouillon d'avant ce format n'a pas la liste : il compte comme saisi.
  const [modifies, setModifies] = useState(() => (depart ? [] : draft?.modifies ?? (draft ? ['*'] : [])));
  const familleCriteres = criteresDepuisFamille(family);
  // Un brouillon trouvé à l'ouverture se reprend sur demande (date, solution en clair, contradiction avec le devis).
  const [brouillonInitial] = useState(draft);
  const [reprise, setReprise] = useState(!depart && !!draft);
  const [confirmationFermeture, setConfirmationFermeture] = useState(false);
  const repartirDeZero = () => {
    clear(); setModifies([]); setEtape(0); setCriteres(familleCriteres); setConfigurationId(null); setReleveState(null);
  };

  const confsQ = useFumConfigurations(orgId);
  const bundleQ = useFumBundle(orgId, configurationId);
  const configurations = confsQ.data ?? EMPTY;
  // Gabarit ajusté à la configuration et à la qualification (diamètres proposés, raccordement concentrique) :
  // formulaire, validation, calcul et coupe lisent tous celui-ci.
  const bundle = useMemo(() => (bundleQ.data
    ? { ...bundleQ.data, gabarit: gabaritPourConfiguration(bundleQ.data.gabarit, { configuration: bundleQ.data.configuration, composants: bundleQ.data.composants, criteres }) }
    : bundleQ.data), [bundleQ.data, criteres]);
  // Chaque fabricant de fumisterie de l'org : mapping, équivalences, articles au Ø du relevé.
  const fab = useFumFabricantsDuMetre(orgId, bundle, releve?.diametre);
  const configLibelle = LIBELLES_COURTS[bundle?.configuration?.code] || bundle?.configuration?.titre || null;
  const ecrireBrouillon = (etat) => setDraft(nouveauBrouillon({ etape, criteres, configurationId, configLibelle, releve, modifies, ...etat }));
  const setReleve = (r) => {
    const m = ajouterModifies(modifies, clesModifiees(releve, r));
    setModifies(m); setReleveState(r);
    if (m.length) ecrireBrouillon({ releve: r, modifies: m });
  };

  // Une requête en erreur n'est JAMAIS présentée comme un catalogue vide.
  const erreurRequete = [confsQ, bundleQ].find((q) => q.isError)?.error || fab.error;
  const sansFournisseur = !fab.isLoading && !fab.error && fab.fabricants.length === 0 && !!orgId;
  useEffect(() => { if (erreurRequete) logger.error('[MetreFumisterie] chargement du catalogue', erreurRequete); }, [erreurRequete]);
  const reessayer = () => { [confsQ, bundleQ].filter((q) => q.isError).forEach((q) => q.refetch()); fab.reessayer(); };

  // Calcul UNIQUE, chez chaque fabricant : ce qui s'affiche (colonne choisie) est ce qui sera injecté.
  const comparaison = useMemo(
    () => (etape >= 1 && bundle && releve && !fab.isLoading ? comparerFabricants({ ...bundle, reglages, releve }, fab.fabricants) : null),
    [etape, bundle, reglages, releve, fab.isLoading, fab.fabricants],
  );
  const [fabricantChoisi, setFabricantChoisi] = useFabricantPrefere(orgId);
  const colonne = choisirColonne(comparaison, fabricantChoisi, fab.fabricants);
  // Aucun fabricant de l'organisation n'a cette solution (pas de correspondance ni d'équivalence de gamme) : on le dit,
  // au lieu d'un « Calcul du métré » sans fin (Cimaj, DINAK seul : CFG-37, 39, 40).
  const solutionSansFabricant = !!comparaison && comparaison.colonnes.length === 0;
  const resultat = useMemo(() => (colonne ? resultatDeColonne(colonne) : null), [colonne]);
  // Articles d'un autre Ø affichés le temps du fetch (placeholder) : on n'injecte pas ça.
  const injectable = !!resultat && !resultat.erreur && !fab.isPlaceholder && !sansFournisseur && !erreurRequete;
  // Refus du relevé, un par champ : écrits sous le champ, comptés dans un seul bandeau (jamais répétés ailleurs).
  const aCorriger = useMemo(() => (etape === 1 && bundle?.gabarit && releve ? champsAcorriger(bundle.gabarit, releve) : EMPTY), [etape, bundle, releve]);
  const erreursParCle = useMemo(() => Object.fromEntries(aCorriger.map((e) => [e.cle, e])), [aCorriger]);
  // Valeurs du gabarit jamais touchées (défaut du gabarit) : dites « Par défaut » sous le champ et listées au récapitulatif.
  const parDefaut = useMemo(() => {
    if (!bundle?.gabarit || !releve || modifies.includes('*')) return EMPTY;
    return bundle.gabarit.troncons.flatMap((t) => t.parametres || [])
      .filter((p) => p.defaut != null && parametreVisible(p, releve) && !modifies.includes(p.cle) && releve[p.cle] === p.defaut);
  }, [bundle, releve, modifies]);
  const raisonBouton = aCorriger.length ? `Corrigez ${aCorriger.length > 1 ? `les ${aCorriger.length} champs signalés` : 'le champ signalé'}` : undefined;

  const allerAuReleve = () => {
    if (!bundle?.gabarit) { toast.error('Cette configuration n\'a pas encore de gabarit de métré'); return; }
    const r = releve || releveInitial(bundle.gabarit, reglages, criteres);
    setReleveState(r);
    setEtape(1);
    if (modifies.length) ecrireBrouillon({ etape: 1, releve: r });
  };
  const changerDeSolution = () => { setEtape(0); if (modifies.length) ecrireBrouillon({ etape: 0 }); };
  // Cliquer une carte de configuration = la choisir ET ouvrir son relevé dès que son gabarit est chargé.
  const [versReleve, setVersReleve] = useState(false);
  // Une autre solution = un autre relevé : la saisie de la précédente n'est plus un brouillon.
  const choisirEtContinuer = (id) => { if (id !== configurationId) { setReleveState(null); setModifies([]); clear(); } setConfigurationId(id); setVersReleve(true); };
  useEffect(() => {
    if (!versReleve || etape !== 0 || !bundle || bundle.configuration?.id !== configurationId) return;
    setVersReleve(false);
    allerAuReleve();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versReleve, bundle, configurationId, etape]);
  // Fermer sans rien avoir saisi : fermeture directe, rien n'est annoncé. Avec une saisie pas encore ajoutée au devis : on demande.
  const fermer = () => { if (modifies.length) setConfirmationFermeture(true); else onClose(); };
  const supprimerBrouillon = () => { repartirDeZero(); toast.success('Brouillon supprimé.'); };
  // Pièces sans prix et alertes de contrôle : acceptées en UNE confirmation, dans une modale de l'app. Elles ne
  // bloquent pas l'ajout (la pièce part à 0 €, l'envoi Pennylane reste fermé tant qu'elle n'a pas de prix).
  const [confirmationAjout, setConfirmationAjout] = useState(false);
  const aConfirmer = useMemo(() => aConfirmerAvantAjout(resultat), [resultat]);
  const injecter = () => {
    setConfirmationAjout(false);
    onValidate({
      lignesDevis: versLignesDevis(resultat.lignes, colonne.supplierId, colonne.nom, tvaDevis),
      // supplier_id n'existe en base qu'après la migration 20261128_1 (vue des fabricants présente).
      metre: { configurationId, gabaritCode: bundle.gabarit.code, diametre: releve.diametre, finition: releve.finition, releve, resultat, engineVersion: resultat.engine_version, leadId,
        supplierId: fab.avecVue ? colonne.supplierId : null },
    });
    // Le brouillon n'est PAS effacé ici : le devis n'est pas encore enregistré (CreateDevisModal l'efface
    // après saveMetre). Abandonner le devis laisse donc le relevé à reprendre.
  };
  const valider = () => {
    if (!injectable) return;
    if (!aConfirmer.vide) { setConfirmationAjout(true); return; }
    injecter();
  };

  return (
    // Fenêtre centrée sur ordinateur et tablette (rendue en 1024 px), plein écran au-dessous. Pas de fermeture au
    // clic sur le fond : on ne perd pas un relevé d'un geste.
    <CalqueModal onClose={fermer} titreId="metre-titre" fermerAuFond={false} className="flex items-stretch justify-center lg:items-center lg:bg-black/40 lg:p-4">
      <div className="flex flex-col w-full h-full bg-secondary-50 overflow-hidden lg:w-[min(1280px,96vw)] lg:h-[92vh] lg:rounded-xl lg:shadow-modal">
      <header className="flex items-center justify-between gap-3 px-4 py-3 bg-white border-b border-secondary-200">
        <div className="min-w-0"><p className="text-caption text-secondary-600">Métré assisté{family ? ` · ${family}` : ''}</p><h2 id="metre-titre" className="font-display text-section text-secondary-900 truncate">{etape === 0 ? 'Qualifier le projet' : etape === 2 ? 'Récapitulatif' : bundle?.configuration?.titre}</h2></div>
        <div className="flex items-center gap-1">
          {dossier && (draft || modifies.length > 0) && (
            <MenuActions actions={[{ label: 'Supprimer le brouillon', icon: Trash2, onClick: supprimerBrouillon, danger: true }]} />
          )}
          <Button variant="ghost" size="icon" onClick={fermer} aria-label="Fermer"><X className="w-5 h-5" /></Button>
        </div>
      </header>
      <EtapesMetre etape={etape} onAller={(i) => (i === 0 ? changerDeSolution() : setEtape(i))} />
      <main className="flex-1 overflow-y-auto p-4">
        {erreurRequete ? <Blocage titre="Le catalogue n’a pas pu être chargé." message="Vérifiez la connexion puis réessayez."
              action={<Button variant="secondary" size="sm" onClick={reessayer}><RotateCcw className="w-4 h-4" />Réessayer</Button>} />
          : sansFournisseur ? <Blocage titre="Aucun fabricant n’est configuré." message="Le tarif d’un fabricant de conduits n’est pas encore préparé pour le métré. Prévenez l’administrateur." />
          : etape === 0 ? (confsQ.isLoading ? <Chargement libelle="Chargement des configurations" /> : <QualificationStep configurations={configurations} criteres={criteres} setCriteres={setCriteres} selectedId={configurationId} onContinue={choisirEtContinuer} />)
          : solutionSansFabricant ? <Blocage titre="Aucun fabricant n’a de tarif pour cette solution." message="Changez de solution, ou prévenez l’administrateur." />
          : (!bundle || !releve || fab.isLoading || !resultat) ? <Chargement libelle="Calcul du métré" />
          : etape === 2 ? (
            <RecapMetre configLibelle={configLibelle} releve={releve} fabricant={colonne?.nom} resultat={resultat} tvaDevis={tvaDevis} aConfirmer={aConfirmer}
              releveLignes={releveSaisi(bundle.gabarit, releve, bundle.gabarit?.code)} onModifierReleve={() => setEtape(1)}
              parDefaut={parDefaut.map((p) => p.libelle)} />
          ) : (
            <div className="space-y-4">
              {/* Relevé incomplet / hors plage : dit sous chaque champ et compté dans le bandeau de ReleveStep. Une autre
                  erreur du calcul (gabarit non pris en charge) reste dite ici, sans le texte technique. */}
              {resultat.erreur && !aCorriger.length && <Blocage titre="Le métré n’a pas pu être calculé pour cette solution." message="Choisissez une autre solution ou prévenez l’administrateur." />}
              <ReleveStep bundle={bundle} reglages={reglages} releve={releve} setReleve={setReleve} resultat={resultat} erreurs={erreursParCle} aCorriger={aCorriger} parDefaut={parDefaut}
                comparaison={comparaison} fabricantChoisi={colonne?.supplierId} onChoisirFabricant={setFabricantChoisi} />
            </div>
          )}
      </main>
      {/* À la qualification, la carte cliquée est l'action : pas de pied, une seule sortie (la croix). */}
      {/* Résumé toujours visible (sans défiler) : fabricant, pièces, total, pièces sans prix, alertes. */}
      {etape >= 1 && resultat && !resultat.erreur && (
        <p aria-live="polite" className="px-4 py-2 bg-secondary-25 border-t border-secondary-200 text-sm text-secondary-800 tabular-nums">
          {resumeMetre({ diametre: releve?.diametre, fabricant: colonne?.nom, resultat, alertes: aConfirmer.alertes.length, formatEuro }).join(' · ')}
        </p>
      )}
      {/* Relevé : « Continuer » mène au récapitulatif, qui n'écrit rien. Seul le récapitulatif ajoute au devis. */}
      {etape === 1 && (
        <footer className="flex items-center justify-between px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-white border-t border-secondary-200">
          <Button variant="secondary" onClick={changerDeSolution}><ArrowLeft className="w-4 h-4" />Changer de solution</Button>
          <Button variant="primary" disabled={!injectable} title={raisonBouton} onClick={() => setEtape(2)}>Continuer</Button>
        </footer>
      )}
      {etape === 2 && (
        <footer className="flex items-center justify-between px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-white border-t border-secondary-200">
          <Button variant="secondary" onClick={() => setEtape(1)}><ArrowLeft className="w-4 h-4" />Retour au relevé</Button>
          <Button variant="primary" disabled={!injectable} onClick={valider}><Check className="w-4 h-4" />Ajouter au devis</Button>
        </footer>
      )}
      <ConfirmDialog open={confirmationAjout} onOpenChange={setConfirmationAjout} variant="default" title={titreConfirmationAjout(aConfirmer)}
        description="Les alertes restent dans le métré enregistré ; le prix d’une pièce se saisit dans le devis." confirmLabel="Ajouter quand même" cancelLabel="Revenir" onConfirm={injecter}>
        <ul className="mt-3 space-y-1.5 text-sm text-secondary-800">
          {aConfirmer.sansPrix.map((t, i) => <li key={`p-${i}`}>{t}</li>)}
          {aConfirmer.alertes.map((a, i) => <li key={`${a.code}-${i}`} className="flex gap-2"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-st-attente" /><span>{a.message}</span></li>)}
        </ul>
      </ConfirmDialog>
      </div>
      {/* Brouillon trouvé à l'ouverture : on le reprend sur demande. Échap = reprendre (rien n'est perdu). */}
      <ConfirmDialog open={reprise} onOpenChange={setReprise} variant="default" title={titreReprise(brouillonInitial)}
        description={[resumeBrouillon(brouillonInitial), contradictionFamille(brouillonInitial, familleCriteres)].filter(Boolean).join('. ')}
        confirmLabel="Reprendre" cancelLabel="Recommencer" onConfirm={() => setReprise(false)} onCancel={repartirDeZero} />
      {/* Fermer avec une saisie pas encore ajoutée au devis : garder, supprimer ou continuer. Sans dossier, pas de brouillon possible. */}
      <ConfirmDialog open={confirmationFermeture} onOpenChange={setConfirmationFermeture} variant="default"
        title="Fermer le métré ?"
        description={dossier ? 'La saisie n’est pas encore dans le devis.' : 'La saisie n’est pas encore dans le devis : elle sera perdue.'}
        confirmLabel={dossier ? 'Garder en brouillon' : 'Fermer sans ajouter'} cancelLabel="Continuer le relevé"
        onConfirm={() => { setConfirmationFermeture(false); onClose(); }}
        actionSupplementaire={dossier ? { label: 'Supprimer le brouillon', onClick: () => { clear(); onClose(); } } : null} />
    </CalqueModal>
  );
}

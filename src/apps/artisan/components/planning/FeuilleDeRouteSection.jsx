/**
 * FeuilleDeRouteSection.jsx — Interventions du jour + itinéraire d'une personne
 * ============================================================================
 * Affichage seul : tout vient de `useFeuilleDeRoute` (modèle partagé avec le
 * PDF). SEUL affichage d'un itinéraire de journée : panneau de remplissage
 * (techniciens en tournée), `FeuilleDeRoutePanel` (planifiés à la main) et, en
 * variante `compact` avec le RDV en cours de pose (`ajout`), la fenêtre « Nouveau RDV »
 * (`ParcoursJournee`). Partout : carte, heures de départ / retour, décalages
 * (« arrivée au plus tôt », `retardsDeLaJournee`).
 *
 * Départ / Arrivée : qui organise les journées (droit planning.journees) peut imposer l'agence pour CE jour quand le
 * technicien part / rentre d'ailleurs (exception enregistrée, lue aussi par le
 * moteur de tournées).
 * Simulation : tout le monde peut essayer un autre départ / arrivée (une ville
 * suffit) pour voir les trajets en direct — local, jamais enregistré.
 * ============================================================================
 */

import { useState, useMemo, useEffect } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, Car, Crosshair, Loader2, Lock, MapPin, MoveHorizontal, Navigation, Printer, Home, X } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { useFeuilleDeRoute } from '@hooks/useFeuilleDeRoute';
import { formatDureeRoute, formatKm } from '@/lib/feuilleDeRoute';
import { resoudreExtremites } from '@/lib/tournee/extremites.js';
import AddressSearch from '@apps/artisan/pages/settings/organization/components/AddressSearch';
import { telechargerFeuilleDeRoute } from './feuilleDeRouteExport';

const LIBELLE_COTE = { depart: 'Départ', retour: 'Arrivée' };

/** Résultat AddressSearch → point simulé (« Bouloc, Haute-Garonne, France » → « Bouloc »). */
function pointSimule(res) {
  const premier = String(res.label || '').split(',')[0].trim();
  return { lat: res.lat, lng: res.lng, label: premier || 'Point simulé', address: res.label, source: 'simulation' };
}

/** « Simuler » : recherche ville / adresse en ligne, ou le point simulé avec sa croix. */
function Simulation({ cote, simule, onSimuler }) {
  const [ouvert, setOuvert] = useState(false);
  if (simule) {
    return (
      <span className="inline-flex items-center gap-1">
        <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-amber-900">{simule.label}</span>
        <span className="font-normal text-amber-700">simulation</span>
        <button
          type="button"
          onClick={() => onSimuler(cote, null)}
          className="text-secondary-400 hover:text-secondary-700"
          aria-label={`Annuler la simulation (${LIBELLE_COTE[cote]})`}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </span>
    );
  }
  if (!ouvert) {
    return (
      <button
        type="button"
        onClick={() => setOuvert(true)}
        className="inline-flex items-center gap-0.5 font-normal text-secondary-400 hover:text-primary-700"
      >
        <Crosshair className="h-3.5 w-3.5" /> Simuler
      </button>
    );
  }
  return (
    <span className="flex w-full items-center gap-1.5 pl-5">
      <span className="flex-1">
        <AddressSearch
          onSelect={(res) => { setOuvert(false); onSimuler(cote, pointSimule(res)); }}
          placeholder="Ville ou adresse…"
          types="place,locality,postcode,address"
          autoFocus
        />
      </span>
      <button type="button" onClick={() => setOuvert(false)} className="text-secondary-400 hover:text-secondary-700" aria-label="Fermer">
        <X className="h-4 w-4" />
      </button>
    </span>
  );
}

/**
 * Ligne « Départ · … » / « Arrivée · … ». Avec un point personnel et le droit de
 * choisir : deux boutons Agence / Domicile ; sinon le libellé seul.
 */
function ExtremiteChoix({ cote, point, membre, exception, peutChoisir, onChange, disabled, simule, onSimuler, heure, sansReglage = false }) {
  // Libellé du point personnel seul (sans siège) — null s'il n'y en a pas.
  const perso = resoudreExtremites({ siege: null, membre })[cote];
  const libelle = point?.label || 'Agence';
  const simulation = sansReglage ? null : <Simulation cote={cote} simule={simule} onSimuler={onSimuler} />;
  const heureEl = heure ? <span className="tabular-nums font-semibold text-secondary-800">{heure}</span> : null;
  if (sansReglage || simule || !peutChoisir || !perso) {
    return (
      <li className="flex items-center gap-1.5 text-xs font-medium text-secondary-600 flex-wrap">
        <Home className="h-3.5 w-3.5" /> {heureEl} {LIBELLE_COTE[cote]} · {!simule && <>{libelle} </>}{simulation}
      </li>
    );
  }
  const actif = point?.source === 'agence' ? 'agence' : 'perso';
  const choisir = (choix) => {
    if (choix === actif) return;
    // 'perso' = le réglage du technicien : on retire l'exception plutôt que de la stocker.
    onChange({
      depart: exception?.depart === 'agence' ? 'agence' : null,
      retour: exception?.retour === 'agence' ? 'agence' : null,
      [cote]: choix === 'agence' ? 'agence' : null,
    });
  };
  const bouton = (choix, texte) => (
    <button
      type="button"
      onClick={() => choisir(choix)}
      disabled={disabled}
      aria-pressed={actif === choix}
      className={`px-2 py-0.5 rounded-md border text-xs disabled:opacity-50 ${actif === choix
        ? 'bg-white border-secondary-300 text-secondary-900 font-medium shadow-sm'
        : 'border-transparent text-secondary-500 hover:text-secondary-800'}`}
    >
      {texte}
    </button>
  );
  return (
    <li className="flex items-center gap-1.5 text-xs font-medium text-secondary-600 flex-wrap">
      <Home className="h-3.5 w-3.5" /> {heureEl} {LIBELLE_COTE[cote]}
      <span className="inline-flex items-center gap-0.5 rounded-lg bg-secondary-100 p-0.5">
        {bouton('perso', perso.label)}
        {bouton('agence', 'Agence')}
      </span>
      {disabled && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {simulation}
    </li>
  );
}

function Troncon({ troncon, label, estime, compact = false }) {
  if (!troncon) return null;
  return (
    <div className={`flex items-center gap-1.5 pl-3 text-secondary-500 ${compact ? 'py-0.5 text-[11px] leading-tight' : 'py-1 text-xs'}`}>
      <Car className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
      {label} {formatDureeRoute(troncon.minutes)} · {formatKm(troncon.km)}
      {estime && <span className="text-amber-700">(estimé)</span>}
    </div>
  );
}

/** minutes depuis minuit → 'HH:MM' */
const hhmmDe = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * @param {object} props
 * @param {string} props.date
 * @param {string[]} props.memberIds
 * @param {{ displayName: string, color?: string }} props.person
 * @param {object|null} [props.ajout]  RDV en cours de pose, inséré à son heure (fenêtre « Nouveau RDV »)
 * @param {'tout'|'liste'|'carte'} [props.partie]  n'afficher que la carte, ou tout sauf la carte
 * @param {Function} [props.onDecalage]  (decalage|null) => void : ce que la pose de `ajout` implique pour les RDV suivants
 * @param {boolean} [props.carteACote]  itinéraire à gauche, carte à droite (fenêtre « Nouveau RDV », sous la grille)
 * @param {boolean} [props.compact]    variante étroite : sans impression, sans choix ni simulation du
 *   départ, arrêts sur une ligne (la fenêtre RDV) ; impossibilités dues à `ajout` en tête
 */
export function FeuilleDeRouteSection({ date, memberIds, person, ajout = null, compact = false, carteACote = false, partie = 'tout', onDecalage = null }) {
  const { organization } = useAuth();
  const { settings } = useOrgSettings();
  // Simulation propre à CETTE journée de CETTE personne : changer de jour l'efface.
  const cleJour = `${date}|${memberIds.join(',')}`;
  const [simu, setSimu] = useState({ cle: cleJour, depart: null, retour: null });
  const simulation = simu.cle === cleJour && (simu.depart || simu.retour) ? simu : null;
  const simuler = (cote, point) => {
    setSimu((prev) => {
      const base = prev.cle === cleJour ? prev : { depart: null, retour: null };
      const next = { cle: cleJour, depart: base.depart, retour: base.retour, [cote]: point };
      // Simuler le départ entraîne l'arrivée tant qu'elle n'a pas sa propre simulation.
      if (cote === 'depart' && (!base.retour || base.retour === base.depart)) next.retour = point;
      return next;
    });
  };
  const {
    feuille, lienMaps, carteUrl, carteUrlSansTrace, sansDepot, isLoading, error,
    depart, retour, membre, exception, setException, isSavingException, peutChoisir,
  } = useFeuilleDeRoute({
    orgId: organization?.id, date, memberIds, person, simulation, ajout,
  });

  const changerExtremites = async (next) => {
    try {
      await setException(next);
    } catch (err) {
      toast.error(`Point de départ / retour non enregistré : ${err?.message || 'erreur inconnue'}`);
    }
  };
  const choixProps = {
    membre, exception, peutChoisir, onChange: changerExtremites, disabled: isSavingException, onSimuler: simuler,
    sansReglage: compact,
  };
  // Ce que la pose du RDV implique (Eric 2026-11-11 : tenir compte de la souplesse) :
  // bloquants (le RDV posé en retard, un suivant figé ou hors souplesse) et décalages qui
  // tiennent dans la souplesse — ceux-là seront écrits à la création.
  const decalage = ajout ? feuille?.decalage || null : null;
  useEffect(() => { onDecalage?.(decalage); }, [decalage, onDecalage]);
  useEffect(() => () => onDecalage?.(null), [onDecalage]);
  const impossibles = useMemo(() => {
    if (!feuille || !ajout) return [];
    const nouveau = feuille.items.find((it) => it.nouveau);
    if (!nouveau) return [];
    const debut = (it) => it.time.split(' – ')[0];
    const parId = new Map(feuille.items.map((it) => [it.id, it]));
    return [
      nouveau.retard && `Arrivée au plus tôt à ${nouveau.retard.arriveeAuPlusTot} pour un début à ${debut(nouveau)} (${formatDureeRoute(nouveau.retard.retardMinutes)} de retard).`,
      ...(feuille.decalage?.bloquants || []).map((b) => {
        const it = parId.get(b.id);
        const quand = it ? `${debut(it)}, arrivée au plus tôt ${it.retard?.arriveeAuPlusTot}` : '';
        return b.statut === 'fige'
          ? `${b.label} (${quand}) : heure figée, il ne peut pas être décalé.`
          : `${b.label} (${quand}) : au-delà de sa souplesse.`;
      }),
    ].filter(Boolean);
  }, [feuille, ajout]);
  const aDecaler = decalage?.liste || [];
  const [isPrinting, setIsPrinting] = useState(false);
  // Carte : avec tracé, puis sans tracé si l'image échoue ; un nouvel itinéraire repart du début
  // (avant : un seul échec masquait la carte pour toute la vie du composant).
  const [echecCarte, setEchecCarte] = useState({ url: null, sansTrace: false, ko: false });
  const carteActuelle = echecCarte.url === carteUrl ? echecCarte : { url: carteUrl, sansTrace: false, ko: false };
  const carteSrc = carteActuelle.sansTrace ? carteUrlSansTrace : carteUrl;
  const carteEnErreur = () => setEchecCarte((carteActuelle.sansTrace || carteUrlSansTrace === carteUrl)
    ? { url: carteUrl, sansTrace: true, ko: true }
    : { url: carteUrl, sansTrace: true, ko: false });

  const imprimer = async () => {
    if (!feuille) return;
    setIsPrinting(true);
    try {
      await telechargerFeuilleDeRoute({ feuille, carteUrl, settings });
    } catch (err) {
      toast.error(`Impression impossible : ${err?.message || 'erreur inconnue'}`);
    } finally {
      setIsPrinting(false);
    }
  };

  if (error) {
    return (
      <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
        Feuille de route indisponible : {error.message || 'échec inconnu'}
      </div>
    );
  }
  if (isLoading || !feuille) {
    return (
      <div className="flex items-center gap-2 text-sm text-secondary-500 py-3">
        <Loader2 className="h-4 w-4 animate-spin" /> Calcul de l&apos;itinéraire…
      </div>
    );
  }

  const n = feuille.items.length;
  const imageCarte = carteSrc && !carteActuelle.ko ? (
    <img
      src={carteSrc}
      alt={`Itinéraire de ${feuille.personName}`}
      onError={carteEnErreur}
      className={`w-full rounded-lg border border-secondary-200 ${carteACote ? 'md:order-2 md:sticky md:top-0' : ''}`}
    />
  ) : null;
  // Carte seule (fenêtre « Nouveau RDV » : la liste est dans sa propre colonne)
  if (partie === 'carte') {
    return imageCarte || <p className="text-xs text-secondary-500">Carte indisponible pour cette journée.</p>;
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs font-medium text-secondary-600">
          Feuille de route · {n === 0 ? 'aucune intervention' : `${n} intervention${n > 1 ? 's' : ''}`}
          {feuille.totaux && (
            <span className="text-secondary-400 font-normal">
              {' '}· route {formatDureeRoute(feuille.totaux.minutes)} · {formatKm(feuille.totaux.km)}
            </span>
          )}
        </p>
        {n > 0 && !compact && (
          <div className="flex items-center gap-2">
            {lienMaps && (
              <a
                href={lienMaps}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-primary-700 hover:text-primary-900"
              >
                <Navigation className="h-3.5 w-3.5" /> Google Maps
              </a>
            )}
            <button
              type="button"
              onClick={imprimer}
              disabled={isPrinting}
              className="inline-flex items-center gap-1 text-xs font-medium text-secondary-600 hover:text-secondary-900 disabled:opacity-50"
            >
              {isPrinting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Printer className="h-3.5 w-3.5" />}
              Imprimer
            </button>
          </div>
        )}
      </div>

      {impossibles.length > 0 && (
        <div className="rounded-lg bg-red-50 border border-red-300 px-2 py-1.5 text-xs text-red-800 space-y-0.5">
          <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />Impossible à cette heure</p>
          {impossibles.map((m) => <p key={m}>{m}</p>)}
          {aDecaler.length > 0 && <p className="text-red-700/80">Aucun RDV ne sera décalé tant que ce n&apos;est pas réglé.</p>}
        </div>
      )}
      {decalage?.applicable && (
        <div className="rounded-lg bg-amber-50 border border-amber-300 px-2 py-1.5 text-xs text-amber-900 space-y-0.5">
          <p className="flex items-center gap-1.5 font-semibold">
            <MoveHorizontal className="h-3.5 w-3.5 shrink-0" />
            {aDecaler.length === 1 ? '1 RDV sera décalé' : `${aDecaler.length} RDV seront décalés`} à la création, dans leur souplesse
          </p>
          {aDecaler.map((d) => (
            <p key={d.id}>{d.label} : {hhmmDe(d.debutMinutesAvant)} → {hhmmDe(d.debutMinutesApres)}</p>
          ))}
        </div>
      )}
      {ajout && feuille.retourRetardMinutes > 0 && feuille.heureRetour && (
        <p className="text-xs text-secondary-600">
          Retour à {feuille.retourLabel} à {feuille.heureRetour} au lieu de {feuille.heureRetourPrevue} (+{formatDureeRoute(feuille.retourRetardMinutes)}).
        </p>
      )}
      {sansDepot && n > 0 && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
          Configurez le siège dans <strong>Réglages → Organisation → Territoire</strong> pour calculer l&apos;itinéraire.
        </p>
      )}
      {simulation && n > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
          <Crosshair className="h-3.5 w-3.5 flex-shrink-0 mt-0.5" />
          <span className="flex-1">
            Simulation : trajets recalculés depuis le point choisi. Rien n&apos;est enregistré — la vraie journée
            et les tournées gardent le réglage du technicien.
          </span>
          <button
            type="button"
            onClick={() => setSimu({ cle: cleJour, depart: null, retour: null })}
            className="font-medium underline hover:text-amber-950"
          >
            Annuler
          </button>
        </p>
      )}
      {feuille.estime && (
        <p className="flex items-start gap-1.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
          <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0 mt-0.5" />
          Temps de trajet estimés à vol d&apos;oiseau (calcul routier indisponible).
        </p>
      )}
      {feuille.nbNonLocalises > 0 && (
        <p className="text-xs text-amber-800">
          {feuille.nbNonLocalises === 1 ? '1 adresse non localisée' : `${feuille.nbNonLocalises} adresses non localisées`} :
          hors itinéraire et hors totaux.
        </p>
      )}

      <div className={carteACote ? 'grid gap-3 md:grid-cols-2 md:items-start' : 'space-y-2'}>
      {partie !== 'liste' && imageCarte}

      {n > 0 && (
        <ol className="text-sm">
          <ExtremiteChoix cote="depart" point={depart} simule={simulation?.depart} heure={feuille.heureDepart} {...choixProps} />
          {feuille.items.map((it) => (
            <li key={it.id}>
              {it.localise
                ? <Troncon troncon={it.trajetAvant} label="" estime={feuille.estime} compact={compact} />
                : (
                  <div className="flex items-center gap-1.5 pl-3 py-1 text-xs text-amber-700">
                    <MapPin className="h-3.5 w-3.5" /> Adresse non localisée — hors itinéraire
                  </div>
                )}
              <div className={`flex gap-2 rounded-lg border ${compact ? 'px-1.5 py-1 items-center' : 'p-2'} ${it.nouveau ? 'border-primary-300 bg-primary-50 ring-1 ring-primary-200' : 'border-secondary-200 bg-secondary-50'}`}>
                <span
                  className={`flex ${compact ? 'h-5 w-5 text-[11px]' : 'h-6 w-6 text-xs'} flex-shrink-0 items-center justify-center rounded-full font-semibold text-white ${it.localise ? 'bg-primary-600' : 'bg-secondary-400'}`}
                >
                  {it.rang}
                </span>
                <div className="min-w-0 flex-1">
                  {/* Compact : une ligne (heure + client), le type en infobulle */}
                  <p className={`font-medium text-secondary-900 ${compact ? 'text-xs truncate' : ''}`} title={compact ? `${it.time} · ${it.typeLabel}${it.clientName ? ` · ${it.clientName}` : ''}` : undefined}>
                    <span className="tabular-nums">{it.time}</span>
                    {it.nouveau ? <span className="text-primary-800"> · Ce RDV</span> : !compact && <> · {it.typeLabel}</>}
                    {it.clientName && <span> · {it.clientName}</span>}
                  </p>
                  {!compact && it.address && <p className="text-xs text-secondary-600">{it.address}</p>}
                  {!compact && (
                    <p className="text-xs text-secondary-500">
                      {[it.phone, it.sector && `Secteur ${it.sector}`].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  {!compact && it.equipments.length > 0 && (
                    <p className="text-xs text-secondary-500">Équipements : {it.equipments.join(' · ')}</p>
                  )}
                  {it.retard && (
                    <p className={`flex items-center gap-1 ${it.retard.statut === 'souple' ? 'text-amber-700' : 'text-red-700'} ${compact ? 'text-[11px] leading-tight' : 'text-xs'}`}>
                      {it.retard.statut === 'fige' ? <Lock className="h-3 w-3 shrink-0" />
                        : it.retard.statut === 'souple' ? <MoveHorizontal className="h-3 w-3 shrink-0" />
                          : <AlertTriangle className="h-3 w-3 shrink-0" />}
                      {it.retard.statut === 'souple' && decalage?.applicable ? `Décalé à ${it.retard.arriveeAuPlusTot}` : `Arrivée au plus tôt ${it.retard.arriveeAuPlusTot}`}
                      {' '}(+{formatDureeRoute(it.retard.retardMinutes)})
                      {it.retard.statut === 'souple' && ' · dans sa souplesse'}
                      {it.retard.statut === 'hors' && ' · hors souplesse'}
                      {it.retard.statut === 'fige' && ' · heure figée'}
                    </p>
                  )}
                </div>
              </div>
            </li>
          ))}
          {feuille.retour && (
            <li><Troncon troncon={feuille.retour} label="Retour" estime={feuille.estime} compact={compact} /></li>
          )}
          <ExtremiteChoix cote="retour" point={retour} simule={simulation?.retour} heure={feuille.heureRetour} {...choixProps} />
          {feuille.retourRetardMinutes > 0 && (
            <li className="flex items-center gap-1 pl-5 text-xs text-red-700">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              Prévu {feuille.heureRetourPrevue} (+{formatDureeRoute(feuille.retourRetardMinutes)})
            </li>
          )}
        </ol>
      )}
      </div>
    </div>
  );
}

/**
 * ProfilDroits.jsx — les droits d'UN profil : résumé en phrases, puis une ligne par droit.
 * Un droit dont l'objet a un propriétaire se règle sur Aucun / Les siens / Tous, les autres sur
 * Non / Oui ; un droit réservé à l'administrateur porte un cadenas, jamais une case sans effet.
 */
import { AlertTriangle, EyeOff, Lock, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/card';
import { MenuActions } from '@/components/ui/menu-actions';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { ACTIONS } from '@lib/permissions';
import { PRECISIONS, droitsPlusLargesQueLaVue, resumeProfil } from '@/lib/grilleDroits';
import { REGISTRY } from '@/lib/permissionsRegistry';

const LIBELLE_ACTION = Object.fromEntries(ACTIONS.map((a) => [a.key, a.label]));
const TROIS = [{ value: 'aucun', label: 'Aucun' }, { value: 'siens', label: 'Les siens' }, { value: 'tous', label: 'Tous' }];
const DEUX = [{ value: 'aucun', label: 'Non' }, { value: 'tous', label: 'Oui' }];

function LigneDroit({ ressource, action, valeur, regle, onChoisir, disabled }) {
  const libelle = LIBELLE_ACTION[action.cle] || action.cle;
  const precision = PRECISIONS[`${ressource.cle}.${action.cle}`];
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-2.5">
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-sm text-secondary-800">
          {libelle}
          {regle && <span className="ml-2 text-xs text-secondary-500">réglé par vous</span>}
        </p>
        {precision && <p className="text-xs text-secondary-500">{precision}</p>}
      </div>
      {action.verrou ? (
        <span className="inline-flex items-center gap-1.5 text-xs text-secondary-500" title="Ce droit reste à l’administrateur">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" /> Administrateur
        </span>
      ) : (
        <SegmentedControl
          label={`${ressource.label} : ${libelle}`}
          value={valeur}
          options={action.portees ? TROIS : DEUX}
          onChange={(choix) => { if (!disabled && choix !== valeur) onChoisir(choix); }}
          className={disabled ? 'opacity-60' : undefined}
        />
      )}
    </div>
  );
}

/**
 * @param {Object} p
 * @param {{ key: string, label: string, orgRole: Object|null, modele: string|null }} p.profil
 * @param {Array} p.rubriques           cf. rubriquesDroits (grilleDroits.js)
 * @param {(resource: string, action: string) => string} p.portee
 * @param {(resource: string, action: string) => boolean} p.estRegle  un réglage de l'entreprise existe sur ce profil
 * @param {object} p.settings
 * @param {(resource: string, action: string, choix: string) => void} p.onRegler
 */
export function ProfilDroits({ profil, rubriques, portee, estRegle, settings, onRegler, onOrigine, onRenommer, onDesactiver, onSupprimer, disabled }) {
  const phrases = resumeProfil(portee, settings);
  const visibles = new Set(rubriques.flatMap((r) => r.ressources.map((x) => x.cle)));
  const tropLarges = droitsPlusLargesQueLaVue(portee).filter((d) => visibles.has(d.resource));
  const nbRegles = rubriques.flatMap((r) => r.ressources).flatMap((x) => x.actions.filter((a) => estRegle(x.cle, a.cle))).length;

  const actions = [
    { label: 'Revenir aux droits d’origine', icon: RotateCcw, disabled: nbRegles === 0, onClick: onOrigine },
    ...(profil.orgRole ? [
      { label: 'Renommer', icon: Pencil, onClick: onRenommer },
      { label: 'Désactiver', icon: EyeOff, onClick: onDesactiver },
      { separateur: true },
      { label: 'Supprimer ce profil', icon: Trash2, danger: true, onClick: onSupprimer },
    ] : []),
  ];

  return (
    <div className="min-w-0 space-y-4">
      <Card as="section">
        <CardHeader
          title={profil.label}
          subtitle={profil.modele ? `Créé à partir de « ${profil.modele} »` : undefined}
          actions={<MenuActions libelle={`Options du profil ${profil.label}`} actions={actions} />}
        />
        <div className="space-y-1 px-5 pb-4 text-sm text-secondary-700">
          {phrases.map((p) => <p key={p}>{p}</p>)}
          {profil.modele && (
            <p className="text-xs text-secondary-500">
              Pour le planning, les factures, les certificats et la boutique, l’application le traite comme « {profil.modele} ».
            </p>
          )}
        </div>
        {tropLarges.map((d) => (
          <div key={`${d.resource}.${d.action}`} className="mx-5 mb-4 flex items-start gap-2 rounded-lg bg-st-attente-bg px-3 py-2 text-sm text-st-attente">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>
              {REGISTRY[d.resource].label} : ce profil peut modifier plus que ce qu’il voit.{' '}
              <button type="button" disabled={disabled} onClick={() => onRegler(d.resource, 'view', portee(d.resource, d.action))} className="font-medium underline">
                Lui montrer {portee(d.resource, d.action) === 'tous' ? 'tout' : 'les siens'}
              </button>
            </p>
          </div>
        ))}
      </Card>

      {rubriques.map((rubrique) => (
        <Card as="section" key={rubrique.cle}>
          <CardHeader title={rubrique.titre} />
          <div className="divide-y divide-secondary-200 px-5 pb-2">
            {rubrique.ressources.map((ressource) => (
              <div key={ressource.cle} className="py-3 lg:grid lg:grid-cols-[10rem_1fr] lg:gap-6">
                <h3 className="py-2.5 text-sm font-semibold text-secondary-900">{ressource.label}</h3>
                <div className="divide-y divide-secondary-100">
                  {ressource.actions.map((action) => (
                    <LigneDroit
                      key={action.cle}
                      ressource={ressource}
                      action={action}
                      valeur={portee(ressource.cle, action.cle)}
                      regle={estRegle(ressource.cle, action.cle)}
                      onChoisir={(choix) => onRegler(ressource.cle, action.cle, choix)}
                      disabled={disabled}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}

/**
 * DroitsMembre.jsx — « Voir comme » : ce qu'un membre voit et peut faire, et pourquoi.
 * Onglet « Ses droits » de sa fiche (MemberModal), lecture seule. Tout le raisonnement est dans
 * src/lib/voirComme.js ; les droits se règlent sur le profil, jamais sur une personne.
 */
import { AlertTriangle, Info, SlidersHorizontal } from 'lucide-react';
import { useLeadsAttribues } from '@hooks/useDroits';
import { usePermissions } from '@hooks/usePermissions';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { computeEffectiveRole } from '@lib/permissions';
import { voirComme } from '@/lib/voirComme';
import { Button } from '@/components/ui/button';
import { LignesSquelette } from '@/components/ui/squelette';

/** Un guillemet ne reste jamais seul en début ou en fin de ligne. */
const guillemetsColles = (texte) => texte.replace(/« /g, '«\u00a0').replace(/ »/g, '\u00a0»');

function Alerte({ ton, texte }) {
  const Icone = ton === 'info' ? Info : AlertTriangle;
  return (
    <p className={`flex items-start gap-2 rounded-lg px-3 py-2 text-sm ${ton === 'info' ? 'bg-secondary-100 text-secondary-700' : 'bg-st-attente-bg text-st-attente'}`}>
      <Icone className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{guillemetsColles(texte)}</span>
    </p>
  );
}

function Droit({ droit }) {
  return (
    <li className="flex items-start justify-between gap-4 py-1.5">
      <span className="min-w-0 text-sm text-secondary-800" title={droit.precision || undefined}>{droit.libelle}</span>
      <span className="shrink-0 text-right">
        <span className={`block text-sm ${droit.ouvert ? 'font-medium text-secondary-900' : 'text-secondary-500'}`}>{droit.valeur}</span>
        {droit.raison && <span className="block text-xs text-secondary-500">{droit.raison}</span>}
      </span>
    </li>
  );
}

/**
 * @param {Object} p
 * @param {string} p.orgId
 * @param {Object} p.member               core.organization_members + profile
 * @param {Object|null} p.orgRole         profil maison porté (libellé, code, actif)
 * @param {boolean} p.suitDesLeads        coché « Suit des leads »
 * @param {(cle: string) => void} p.onRegler  ouvrir la grille du profil
 */
export function DroitsMembre({ orgId, member, orgRole, suitDesLeads, onRegler }) {
  const { permissionMap, isLoading, error } = usePermissions(orgId);
  const { settings } = useOrgSettings();
  const { nbLeads } = useLeadsAttribues(orgId, member.user_id);

  if (isLoading) return <LignesSquelette nombre={6} libelle="Chargement de ses droits" />;
  // Sans les réglages de l'entreprise, on montrerait les droits d'origine pour les vrais.
  if (error) return <Alerte ton="attente" texte="Ses droits n’ont pas pu être lus. Rouvrez la fiche dans un instant." />;

  const vu = voirComme({
    role: computeEffectiveRole(member.profile, { role: member.role }),
    profilMaison: orgRole, permissionMap, settings, suitDesLeads, nbLeads,
  });

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="text-sm text-secondary-700">{vu.phrases.map((p) => <p key={p}>{p}</p>)}</div>
        {vu.alertes.map((a) => <Alerte key={a.texte} {...a} />)}
        {vu.cleProfil && (
          <Button variant="secondary" size="sm" onClick={() => onRegler(vu.cleProfil)}>
            <SlidersHorizontal aria-hidden="true" /> Régler le profil « {vu.nom} »
          </Button>
        )}
      </div>

      {vu.origine && <p className="text-xs text-secondary-500">{vu.origine}</p>}

      {vu.rubriques.map((rubrique) => (
        <section key={rubrique.cle}>
          <h3 className="text-sm font-semibold text-secondary-900">{rubrique.titre}</h3>
          <div className="mt-1 divide-y divide-secondary-200">
            {rubrique.ressources.map((r) => (
              <div key={r.cle} className="py-2 sm:grid sm:grid-cols-[9rem_1fr] sm:gap-4">
                <h4 className="py-1.5 text-sm font-medium text-secondary-700">{r.label}</h4>
                <ul className="divide-y divide-secondary-100">{r.droits.map((d) => <Droit key={d.cle} droit={d} />)}</ul>
              </div>
            ))}
          </div>
        </section>
      ))}

      {vu.fermes.length > 0 && (
        <section>
          <h3 className="text-sm font-semibold text-secondary-900">Fermé pour toute l’entreprise</h3>
          <p className="mt-1 text-sm text-secondary-600">{vu.fermes.join(', ')}.</p>
        </section>
      )}
    </div>
  );
}

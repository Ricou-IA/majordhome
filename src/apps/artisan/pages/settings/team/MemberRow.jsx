/**
 * MemberRow.jsx — ligne d'un membre de l'équipe.
 */

import { memberRoleDisplay } from '@/lib/orgRoles';
import { ROLE_LABELS, computeEffectiveRole } from '@lib/permissions';
import { Shield, Loader2, AlertTriangle, Pencil } from 'lucide-react';
import { resumeHoraires } from '@/lib/workingHours';
import { MemberAvatar } from './MemberModal';
import {
  getRoleColor, PLANIFICATION_OPTIONS, PLANIFICATION_HELP, planificationDe,
  formatBudget, DAILY_WORK_MINUTES_HELP,
} from './memberPresentation';

// =============================================================================
// COMPOSANT — MemberRow (synthèse, lecture seule, cliquable)
// =============================================================================

export function MemberRow({ member, teamMember, orgRole, isCurrentUser, isCommercial, skillsSummary, onOpen }) {
  const effectiveRole = computeEffectiveRole(member.profile, { role: member.role });
  // Profil maison : libellé propre, sous-ligne « d'après <modèle> » ; le badge garde la couleur du modèle.
  const roleDisplay = memberRoleDisplay(effectiveRole, orgRole, ROLE_LABELS);
  const name = member.profile?.full_name || member.profile?.email || 'Utilisateur';
  const planification = teamMember ? planificationDe(teamMember.include_in_routing) : null;
  const jamaisPropose = skillsSummary && skillsSummary.entretien === 0;

  const open = () => onOpen(member.user_id);

  return (
    <tr
      className="group border-b border-secondary-100 last:border-0 hover:bg-secondary-50/70 cursor-pointer transition-colors"
      onClick={open}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }}
      tabIndex={0}
      role="button"
      aria-label={`Ouvrir la fiche de ${name}`}
    >
      {/* Membre : avatar de SA couleur planning */}
      <td className="py-3.5 px-4">
        <div className="flex items-center gap-3">
          <MemberAvatar name={member.profile?.full_name} color={teamMember?.calendar_color} />
          <div className="min-w-0">
            <p className="text-sm font-medium text-secondary-900 truncate">
              {name}
              {isCurrentUser && <span className="ml-2 text-xs font-normal text-secondary-400">(vous)</span>}
            </p>
            <p className="text-xs text-secondary-500 truncate">{member.profile?.email || ''}</p>
          </div>
        </div>
      </td>

      {/* Rôle + tag commercial */}
      <td className="py-3.5 px-4">
        <div className="flex flex-col items-start gap-1">
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full ${getRoleColor(effectiveRole)}`}>
            <Shield className="w-3 h-3" />
            {roleDisplay.label}
          </span>
          {roleDisplay.sub && <span className="text-[11px] text-secondary-400">{roleDisplay.sub}</span>}
          {isCommercial && (
            <span className="inline-flex px-2 py-0.5 text-[11px] font-medium rounded-full bg-secondary-100 text-secondary-700" title="Figure dans la liste « Commercial assigné » des leads">
              Assignable aux leads
            </span>
          )}
        </div>
      </td>

      {/* Planification + budget */}
      <td className="py-3.5 px-4">
        {!teamMember ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-secondary-400"><Loader2 className="w-3.5 h-3.5 animate-spin" /> ressource planning…</span>
        ) : (
          <div className="text-sm text-secondary-800">
            <p title={PLANIFICATION_HELP[planification]}>
              {PLANIFICATION_OPTIONS.find((o) => o.value === planification).label}
            </p>
            <p className="text-xs text-secondary-500" title={DAILY_WORK_MINUTES_HELP}>
              Budget {formatBudget(teamMember.daily_work_minutes)} / jour
            </p>
          </div>
        )}
      </td>

      {/* Horaires */}
      <td className="py-3.5 px-4">
        {teamMember ? (
          <span className="text-sm text-secondary-700">{resumeHoraires(teamMember.default_availability)}</span>
        ) : (
          <span className="text-xs text-secondary-400">—</span>
        )}
      </td>

      {/* Compétences (techniciens) */}
      <td className="py-3.5 px-4">
        {!teamMember || teamMember.role !== 'technician' ? (
          <span className="text-xs text-secondary-400" title="Seuls les techniciens ont une grille de compétences">—</span>
        ) : jamaisPropose ? (
          <span
            className="inline-flex items-center gap-1 text-xs font-medium text-red-600"
            title="Aucune compétence Entretien cochée : jamais proposé en tournée"
          >
            <AlertTriangle className="w-3.5 h-3.5" /> Jamais proposé en tournée
          </span>
        ) : skillsSummary ? (
          <span className="text-sm text-secondary-700 whitespace-nowrap">
            Entretien {skillsSummary.entretien}/{skillsSummary.total}
            <span className="text-secondary-400"> · </span>
            Pose {skillsSummary.pose}/{skillsSummary.total}
          </span>
        ) : (
          <span className="text-xs text-secondary-400">…</span>
        )}
      </td>

      {/* Action */}
      <td className="py-3.5 px-4 text-right">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-secondary-200 text-secondary-600 group-hover:border-primary-400 group-hover:text-primary-700 transition-colors">
          <Pencil className="w-3.5 h-3.5" /> Modifier
        </span>
      </td>
    </tr>
  );
}

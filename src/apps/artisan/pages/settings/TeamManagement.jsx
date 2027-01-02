/**
 * TeamManagement.jsx - Arpet
 * ============================================================================
 * Page « Administration utilisateurs » (org_admin uniquement) : onglet Membres
 * + onglet Droits d'accès et profils (`PermissionsEditor`, ?tab=droits&profil=)
 * + onglet Historique des changements de droits (?tab=historique).
 *
 * Source unique : core.organization_members + profiles
 * Synthèse en lecture seule (une ligne par membre, cliquable) ; toute l'édition
 * vit dans la modale `team/MemberModal.jsx` (rôle, commercial, couleur,
 * planification, budget, horaires, compétences). Les handlers (RPC + toasts)
 * restent ici, la modale ne fait que les appeler.
 * Changement de rôle avec confirmation (ConfirmDialog).
 * Invitation de nouveaux membres via Edge Function create-user.
 *
 * @version 4.0.0 — synthèse + modale par membre (2026-10-10)
 * ============================================================================
 */

import { useState, useMemo, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import PermissionsEditor from './PermissionsEditor';
import { HistoriqueDroits } from './permissions/HistoriqueDroits';
import { useAuth } from '@contexts/AuthContext';
import { useOrgMembers, usePermissions } from '@hooks/usePermissions';
import { useLeadCommercials, useSetLeadCommercial } from '@hooks/useLeads';
import { useOrgRoles } from '@hooks/useOrgRoles';
import { buildRoleOptions, parseRoleChoice } from '@/lib/orgRoles';
import { useTeamMembers, useSetTeamMemberColor, useSetTeamMemberRouting, useEnsureTeamMember } from '@hooks/useAppointments';
import { logger } from '@lib/logger';
import { EFFECTIVE_ROLES, ROLE_LABELS, ROLE_DB_MAPPING, computeEffectiveRole } from '@lib/permissions';
import { resoudrePortee } from '@lib/permissionsRegistry';
import { Users, Shield, History, Loader2, AlertCircle, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@components/ui/confirm-dialog';
import { pickFreeColor, normalizeHex } from '@/lib/planningPalette';
import { useTeamSkills } from '@hooks/useTeamSkills';
import { useEquipmentReferential } from '@hooks/useEquipmentReferential';
import { MemberModal } from './team/MemberModal';
import { InviteModal } from './team/InviteModal';
import { MemberRow } from './team/MemberRow';
import { libellePlace } from './team/memberPresentation';
import { useSetPlaceAuPlanning } from '@hooks/useTeamAvailability';

// =============================================================================
// HELPERS
// =============================================================================

// Erreurs RPC `team_member_set_routing_settings` traduites en français — jamais le
// message Postgres brut à l'écran. 22023 = confirmé (p_daily_work_minutes hors
// [60, 1440]) ; 42501 = garde org_admin, même convention que team_member_set_calendar_color
// (filet défensif, pas explicitement confirmé pour cette RPC).
const ROUTING_SETTINGS_ERROR_MESSAGES = {
  '22023': 'Le budget journalier doit être compris entre 60 et 1440 minutes (1h à 24h).',
  '42501': 'Seul un administrateur peut modifier ces réglages.',
};

const routingSettingsErrorMessage = (error, fallback) =>
  ROUTING_SETTINGS_ERROR_MESSAGES[error?.code] || fallback;

// =============================================================================
// PAGE
// =============================================================================

export default function TeamManagement() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = ['droits', 'historique'].includes(searchParams.get('tab')) ? searchParams.get('tab') : 'membres';
  const { organization, user, isOrgAdmin } = useAuth();
  const orgId = organization?.id;

  const {
    members, isLoading, error,
    updateRole, isUpdatingRole,
    inviteMember, isInviting,
    resetMemberPassword, isResettingPassword,
  } = useOrgMembers(orgId);

  // Couleurs planning : team_members reliés aux membres par user_id.
  const { members: teamMembers, isLoading: isLoadingTeam } = useTeamMembers(orgId);
  const { setColor } = useSetTeamMemberColor(orgId);
  const { setRoutingSettings } = useSetTeamMemberRouting(orgId);
  const { ensureTeamMember } = useEnsureTeamMember(orgId);
  // Profils maison : options des menus (standards + profils actifs), profil porté par membre.
  const { activeOrgRoles, memberOrgRoleByUser, setMemberOrgRole } = useOrgRoles(orgId);
  const roleOptions = useMemo(
    () => buildRoleOptions(EFFECTIVE_ROLES, ROLE_LABELS, activeOrgRoles),
    [activeOrgRoles],
  );
  const roleOptionLabel = (value) => roleOptions.find((o) => o.value === value)?.label || value;
  // Liste « Commercial assigné » des leads : un membre y figure s'il a une ligne
  // active dans majordhome.commercials (reliée par profile_id).
  const { commercials } = useLeadCommercials(orgId);
  const { setCommercial } = useSetLeadCommercial(orgId);
  const commercialUserIds = useMemo(
    () => new Set(commercials.map((c) => c.profile_id).filter(Boolean)),
    [commercials],
  );
  const [savingCommercialId, setSavingCommercialId] = useState(null);
  // Modèle (rôle standard) d'un choix de menu : « Suit des leads » se propose d'après lui.
  const modeleDuChoix = (value) => {
    const choice = parseRoleChoice(value);
    if (choice?.kind === 'org') return activeOrgRoles.find((r) => r.id === choice.orgRoleId)?.base_role || null;
    return choice?.role || null;
  };
  // Un membre qui ne voit que « ses » leads et n'en suit aucun a un écran vide : sa fiche le signale.
  const { permissionMap } = usePermissions(orgId);
  const neVoitQueSesLeads = (member) => {
    const maison = memberOrgRoleByUser.get(member.user_id);
    return resoudrePortee(
      permissionMap, computeEffectiveRole(member.profile, { role: member.role }),
      'pipeline', 'view', maison?.is_active ? maison.code : null,
    ) === 'siens';
  };
  // Compétences (type × rôle) des techniciens : compteurs sur la ligne, grille dans la modale.
  const technicianIds = useMemo(
    () => (teamMembers || []).filter((t) => t.role === 'technician').map((t) => t.id),
    [teamMembers],
  );
  const { skillsByMember } = useTeamSkills(orgId, technicianIds);
  const { equipmentTypes: activeTypes } = useEquipmentReferential();
  // Membre ouvert dans la modale : on garde l'id et on relit les données vivantes
  // à chaque rendu, pour que la modale reflète ce qu'elle vient d'enregistrer.
  const [editingUserId, setEditingUserId] = useState(null);
  const tmByUser = useMemo(() => {
    const map = new Map();
    (teamMembers || []).forEach((t) => { if (t.user_id) map.set(t.user_id, t); });
    return map;
  }, [teamMembers]);
  const [savingColorId, setSavingColorId] = useState(null);
  // Scopé par membre (même modèle que savingColorId ci-dessus) : un flag global
  // aurait désactivé les champs de TOUS les techniciens pendant l'enregistrement
  // d'une seule ligne, et `disabled` sur un input focalisé force un blur — un
  // admin en train de saisir le budget d'un autre membre aurait vu son brouillon
  // validé prématurément (fix round 1, 2026-08-29).
  const [savingRoutingId, setSavingRoutingId] = useState(null);

  // ---------------------------------------------------------------------------
  // Ressource planning auto : un membre invité n'a pas de ligne team_members
  // (create-user ne crée que profile + membership) → pas de couleur, absent du
  // planning. On la crée ici (RPC idempotente, org_admin only) avec une couleur
  // libre de la palette. Couvre les invitations ET les comptes créés hors app.
  // ---------------------------------------------------------------------------
  const ensuredRef = useRef(new Set());
  useEffect(() => {
    if (!isOrgAdmin || !orgId || isLoading || isLoadingTeam) return;

    const missing = members.filter(
      (m) => m.user_id && !tmByUser.has(m.user_id) && !ensuredRef.current.has(m.user_id)
    );
    if (missing.length === 0) return;

    const used = new Set(
      (teamMembers || []).map((t) => normalizeHex(t.calendar_color)).filter(Boolean)
    );

    (async () => {
      for (const m of missing) {
        ensuredRef.current.add(m.user_id);
        const color = pickFreeColor(used);
        used.add(color);

        try {
          await ensureTeamMember({ userId: m.user_id, color });
        } catch (error) {
          logger.error('[TeamManagement] ensureTeamMember failed', m.user_id, error);
          toast.error(
            `Ressource planning non créée pour ${m.profile?.full_name || 'ce membre'}`
          );
        }
      }
    })();
  }, [
    isOrgAdmin, orgId, isLoading, isLoadingTeam,
    members, teamMembers, tmByUser, ensureTeamMember,
  ]);

  const [updatingUserId, setUpdatingUserId] = useState(null);

  // Invite modal state
  const [showInviteModal, setShowInviteModal] = useState(false);

  // Confirm dialog state for role change
  const [roleChangeConfirm, setRoleChangeConfirm] = useState(null);
  // { member, oldRole, newRole }

  // ===========================================================================
  // HANDLERS
  // ===========================================================================

  /**
   * Ouvre le dialog de confirmation quand le select change
   */
  const handleRoleChangeRequest = (member, oldRole, newRole) => {
    if (oldRole === newRole) return;
    setRoleChangeConfirm({ member, oldRole, newRole });
  };

  /**
   * Exécute le changement de rôle après confirmation
   */
  // Le rôle ne déplace plus la personne au planning : la confirmation le rappelle.
  const placeApresChangement = (member) => {
    const place = libellePlace(tmByUser.get(member.user_id)?.role);
    return place ? ` Sa place au planning ne change pas (${place}).` : '';
  };

  // Devenir commercial sans fiche commerciale, c'est ne voir aucun lead (Cimaj, 2026-12-29) : elle suit le rôle.
  const suivraDesLeads = (member, newRole) =>
    modeleDuChoix(newRole) === 'commercial' && !commercialUserIds.has(member.user_id);

  const handleRoleChangeConfirm = async () => {
    if (!roleChangeConfirm) return;

    const { member, newRole } = roleChangeConfirm;
    const choice = parseRoleChoice(newRole);
    if (!choice) return;
    const name = member.profile?.full_name || "l'utilisateur";

    setUpdatingUserId(member.user_id);

    try {
      if (choice.kind === 'org') {
        // Profil maison : la RPC pose le profil et garde dans core le rôle standard dont il part
        const code = await setMemberOrgRole({ userId: member.user_id, orgRoleId: choice.orgRoleId });
        const picked = activeOrgRoles.find((r) => r.id === choice.orgRoleId);
        toast.success(`${name} est maintenant ${picked?.label || code}`);
      } else {
        const mapping = ROLE_DB_MAPPING[choice.role];
        if (!mapping) return;
        if (memberOrgRoleByUser.has(member.user_id)) {
          // Quitte le profil maison avant de poser le standard
          await setMemberOrgRole({ userId: member.user_id, orgRoleId: null });
        }
        const result = await updateRole({
          userId: member.user_id,
          appRole: mapping.app_role,
          businessRole: mapping.business_role,
          membershipRole: mapping.membership_role,
        });

        if (result?.error) {
          toast.error(result.error.message || 'Erreur lors du changement de rôle');
        } else {
          toast.success(`Rôle de ${name} changé en ${ROLE_LABELS[choice.role]}`);
        }
      }
      if (suivraDesLeads(member, newRole)) {
        try {
          await setCommercial({ userId: member.user_id, active: true });
        } catch (err) {
          logger.error('[TeamManagement] fiche commerciale non créée', err);
          toast.error(`${name} ne suit pas encore de leads : cochez « Suit des leads » dans sa fiche`);
        }
      }
    } catch (err) {
      toast.error(err?.code === '42501' ? 'Réservé à l’administrateur' : (err.message || 'Erreur inattendue'));
    } finally {
      setUpdatingUserId(null);
      setRoleChangeConfirm(null);
    }
  };

  /**
   * Invite un nouveau membre
   */
  const handleInvite = async (form) => {
    // Profil maison choisi : le compte est créé avec le MODÈLE, puis le profil est posé.
    const choice = parseRoleChoice(form.effectiveRole);
    const orgRole = choice?.kind === 'org' ? activeOrgRoles.find((r) => r.id === choice.orgRoleId) : null;
    const effectiveRole = orgRole ? orgRole.base_role : (choice?.role || 'technicien');
    const result = await inviteMember({
      email: form.email,
      password: form.password,
      fullName: form.fullName,
      effectiveRole,
    });
    if (result?.error || (!orgRole && !form.suitDesLeads)) return result;

    const userId = result?.data?.user?.id;
    if (!userId) {
      return { error: new Error('Compte créé, mais profil non posé (identifiant manquant) — réglez-le dans la liste') };
    }
    try {
      if (orgRole) await setMemberOrgRole({ userId, orgRoleId: orgRole.id });
    } catch (err) {
      return { error: new Error(`Compte créé, mais profil non posé : ${err?.message || 'erreur'} — réglez-le dans la liste`) };
    }
    try {
      if (form.suitDesLeads) await setCommercial({ userId, active: true });
    } catch (err) {
      return { error: new Error(`Compte créé, mais il ne suit pas encore de leads : ${err?.message || 'erreur'} — cochez « Suit des leads » dans sa fiche`) };
    }
    return result;
  };

  /**
   * Inscrit / retire un membre de la liste « Commercial assigné » des leads.
   * Retirer ne désassigne rien : les leads déjà attribués gardent leur commercial.
   */
  const handleCommercialChange = async (member, active) => {
    setSavingCommercialId(member.user_id);
    const name = member.profile?.full_name || 'Ce membre';
    try {
      await setCommercial({ userId: member.user_id, active });
      toast.success(
        active
          ? `${name} suit des leads : on peut lui en attribuer`
          : `${name} n'est plus proposé pour suivre un lead`
      );
    } catch (err) {
      logger.error('[TeamManagement] setCommercial failed', err);
      toast.error('Erreur lors de la mise à jour de la liste des commerciaux');
    } finally {
      setSavingCommercialId(null);
    }
  };

  /**
   * Change la couleur planning d'un membre (team_member.calendar_color).
   */
  const handleColorChange = async (teamMemberId, color) => {
    setSavingColorId(teamMemberId);
    try {
      await setColor({ teamMemberId, color });
      toast.success('Couleur mise à jour');
    } catch (err) {
      logger.error('[TeamManagement] setColor failed', err);
      toast.error('Erreur lors du changement de couleur');
    } finally {
      setSavingColorId(null);
    }
  };

  /**
   * Change le budget de travail journalier d'un membre (team_member.daily_work_minutes).
   * RPC `team_member_set_routing_settings` — patch partiel, n'envoie que ce champ
   * (l'autre reste inchangé côté DB via COALESCE). Hors [60, 1440] → erreur Postgres
   * 22023, traduite en français par `routingSettingsErrorMessage` (jamais affichée brute).
   */
  const handleDailyBudgetChange = async (teamMemberId, minutes) => {
    setSavingRoutingId(teamMemberId);
    try {
      await setRoutingSettings({ teamMemberId, dailyWorkMinutes: minutes });
      toast.success('Budget journalier mis à jour');
    } catch (err) {
      toast.error(routingSettingsErrorMessage(err, "Erreur lors de l'enregistrement du budget journalier"));
    } finally {
      setSavingRoutingId(null);
    }
  };

  /**
   * Point de départ / retour d'un membre (team_member.depart_point / retour_point) —
   * même RPC combinée, patch partiel. `patch` : `{ departPoint }`, `{ resetDepart: true }`,
   * `{ retourPoint }` ou `{ resetRetour: true }` (reset = retour à l'agence).
   */
  const handleEndpointsChange = async (teamMemberId, patch) => {
    setSavingRoutingId(teamMemberId);
    try {
      await setRoutingSettings({ teamMemberId, ...patch });
      toast.success('Départ / retour mis à jour');
    } catch (err) {
      toast.error(err?.code === '42501'
        ? ROUTING_SETTINGS_ERROR_MESSAGES['42501']
        : "Erreur lors de l'enregistrement du point de départ / retour");
    } finally {
      setSavingRoutingId(null);
    }
  };

  /**
   * Inclut/exclut un membre de l'optimisation des tournées (team_member.include_in_routing).
   * Même RPC combinée, patch partiel (seul ce champ est envoyé).
   */
  const handleIncludeInRoutingChange = async (teamMemberId, include) => {
    setSavingRoutingId(teamMemberId);
    try {
      await setRoutingSettings({ teamMemberId, includeInRouting: include });
      toast.success(include ? 'Planifié par la machine' : 'Planifié à la main (sous-traitant ponctuel)');
    } catch (err) {
      toast.error(routingSettingsErrorMessage(err, 'Erreur lors de la mise à jour de la planification'));
    } finally {
      setSavingRoutingId(null);
    }
  };

  /** Place au planning : quels RDV on peut lui poser. Sans effet sur ses droits. */
  const { setPlace, isSaving: isPlaceSaving } = useSetPlaceAuPlanning(orgId);
  const handlePlaceChange = async (teamMemberId, place) => {
    try {
      await setPlace({ teamMemberId, place });
      toast.success(`Au planning : ${libellePlace(place)}`);
    } catch (err) {
      toast.error(err?.code === '42501' ? 'Réservé à l’administrateur' : 'La place au planning n’a pas pu être changée');
    }
  };

  // ===========================================================================
  // DÉRIVÉS POUR LA MODALE
  // ===========================================================================

  const skillsSummaryFor = (tm) => (tm && tm.role === 'technician' && skillsByMember.has(tm.id)
    ? {
      entretien: skillsByMember.get(tm.id).entretien.size,
      pose: skillsByMember.get(tm.id).pose.size,
      total: activeTypes.length,
    }
    : null);

  // Données vivantes du membre ouvert (null si la liste a changé sous nos pieds).
  const editingMember = editingUserId ? members.find((m) => m.user_id === editingUserId) : null;
  const editingTeamMember = editingMember ? tmByUser.get(editingMember.user_id) : undefined;
  // Couleurs déjà portées par les AUTRES membres (hex normalisé → nom).
  const colorOwners = useMemo(() => {
    const map = new Map();
    (teamMembers || []).forEach((t) => {
      if (t.user_id === editingUserId) return;
      const hex = normalizeHex(t.calendar_color);
      if (hex && !map.has(hex)) map.set(hex, t.display_name);
    });
    return map;
  }, [teamMembers, editingUserId]);

  // ===========================================================================
  // RENDER
  // ===========================================================================

  return (
    <div className="space-y-6">
      {/* Fil d'Ariane, comme toutes les pages de réglages (brief UX P2-01 : plus de flèche isolée) */}
      <div className="flex items-center gap-2 text-sm text-secondary-500">
        <Link to="/settings" className="hover:text-secondary-700">Paramètres</Link>
        <span>/</span>
        <span className="text-secondary-900">Administration utilisateurs</span>
      </div>

      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <div>
            <h1 className="text-2xl font-bold text-secondary-900 flex items-center gap-3">
              <Users className="w-7 h-7 text-secondary-400" />
              Administration utilisateurs
            </h1>
            <p className="text-sm text-secondary-600 mt-1">
              Membres, rôles, profils et droits d&apos;accès de l&apos;organisation.
            </p>
          </div>
        </div>
        {tab === 'membres' && (
          <button
            onClick={() => setShowInviteModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-primary-600 rounded-lg hover:bg-primary-700 transition-colors shadow-sm"
          >
            <UserPlus className="w-4 h-4" />
            Inviter un membre
          </button>
        )}
      </div>

      {/* Onglets */}
      <div className="flex overflow-x-auto overflow-y-hidden border-b border-secondary-200">
        {[
          { key: 'membres', label: 'Membres', icon: Users },
          { key: 'droits', label: 'Droits d’accès et profils', icon: Shield },
          { key: 'historique', label: 'Historique', icon: History },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setSearchParams(t.key === 'membres' ? {} : { tab: t.key }, { replace: true })}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors flex items-center gap-2 whitespace-nowrap ${
              tab === t.key
                ? 'border-primary-500 text-primary-700'
                : 'border-transparent text-secondary-500 hover:text-secondary-700'
            }`}
          >
            <t.icon className="w-4 h-4" />
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'droits' && <PermissionsEditor />}
      {tab === 'historique' && <HistoriqueDroits orgId={orgId} />}

      {/* Loading */}
      {tab === 'membres' && isLoading && (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-8 h-8 text-primary-600 animate-spin" />
        </div>
      )}

      {/* Error */}
      {tab === 'membres' && error && (
        <div className="card bg-red-50 border-red-200">
          <div className="flex items-center gap-3 text-red-700">
            <AlertCircle className="w-5 h-5 flex-shrink-0" />
            <p>Erreur lors du chargement des membres : {error.message}</p>
          </div>
        </div>
      )}

      {/* Membres */}
      {tab === 'membres' && !isLoading && !error && (
        /* relative : sans lui, le libellé masqué de la dernière colonne élargit la page sur téléphone */
        <div className="card relative overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="border-b border-secondary-200">
                <th className="text-left py-3 px-4 text-sm font-medium text-secondary-600">
                  Membre
                  <span className="block text-xs font-normal text-secondary-400">La pastille porte sa couleur planning</span>
                </th>
                <th className="text-left py-3 px-4 text-sm font-medium text-secondary-600">Rôle</th>
                <th className="text-left py-3 px-4 text-sm font-medium text-secondary-600">
                  Planification
                  <span className="block text-xs font-normal text-secondary-400">Qui pose ses rendez-vous · budget</span>
                </th>
                <th className="text-left py-3 px-4 text-sm font-medium text-secondary-600">
                  Horaires
                  <span className="block text-xs font-normal text-secondary-400">Jours et heures travaillés</span>
                </th>
                <th className="text-left py-3 px-4 text-sm font-medium text-secondary-600">
                  Compétences
                  <span className="block text-xs font-normal text-secondary-400">Entretien · Pose, sur les types actifs</span>
                </th>
                <th className="py-3 px-4"><span className="sr-only">Action</span></th>
              </tr>
            </thead>
            <tbody>
              {members.map((member) => {
                const tm = tmByUser.get(member.user_id);
                return (
                  <MemberRow
                    key={member.user_id}
                    member={member}
                    teamMember={tm}
                    orgRole={memberOrgRoleByUser.get(member.user_id) || null}
                    isCurrentUser={member.user_id === user?.id}
                    isCommercial={commercialUserIds.has(member.user_id)}
                    skillsSummary={skillsSummaryFor(tm)}
                    onOpen={setEditingUserId}
                  />
                );
              })}
            </tbody>
          </table>

          {members.length === 0 && (
            <div className="py-8 text-center text-secondary-500 text-sm">
              Aucun membre trouvé
            </div>
          )}
        </div>
      )}

      {/* Info rôles */}
      {tab === 'membres' && (
      <div className="card bg-blue-50 border-blue-200">
        <div className="flex items-start gap-3">
          <Shield className="w-5 h-5 text-blue-600 flex-shrink-0 mt-0.5" />
          <div className="text-sm text-blue-800">
            <p className="font-medium">À propos des rôles</p>
            <ul className="mt-1 space-y-1 text-blue-700">
              <li><strong>Administrateur</strong> : a tous les droits, règle l&apos;entreprise et l&apos;équipe</li>
              <li><strong>Responsable</strong> : voit et modifie tout, sauf les réglages</li>
              <li><strong>Commercial</strong> : ses leads et ses chantiers, les devis, le planning</li>
              <li><strong>Technicien</strong> : clients, chantiers planifiés, entretiens, planning</li>
              <li>Ce que chacun voit et fait se règle, et de nouveaux profils se créent, dans l&apos;onglet Droits d&apos;accès.</li>
            </ul>
          </div>
        </div>
      </div>
      )}

      {/* ================================================================= */}
      {/* MODALS                                                            */}
      {/* ================================================================= */}

      {/* Invite Modal */}
      <InviteModal
        open={showInviteModal}
        onClose={() => setShowInviteModal(false)}
        onInvite={handleInvite}
        isInviting={isInviting}
        roleOptions={roleOptions}
        suitDesLeadsParDefaut={(value) => modeleDuChoix(value) === 'commercial'}
      />

      {/* Fiche membre (édition) */}
      {editingMember && (
        <MemberModal
          orgId={orgId}
          onReglerProfil={(profil) => { setEditingUserId(null); setSearchParams({ tab: 'droits', profil }, { replace: true }); }}
          member={editingMember}
          teamMember={editingTeamMember}
          orgRole={memberOrgRoleByUser.get(editingMember.user_id) || null}
          roleOptions={roleOptions}
          canEdit={isOrgAdmin}
          isCurrentUser={editingMember.user_id === user?.id}
          isUpdatingRole={isUpdatingRole || updatingUserId === editingMember.user_id}
          onRoleChangeRequest={handleRoleChangeRequest}
          isCommercial={commercialUserIds.has(editingMember.user_id)}
          onCommercialChange={handleCommercialChange}
          isCommercialSaving={savingCommercialId === editingMember.user_id}
          neVoitQueSesLeads={neVoitQueSesLeads(editingMember)}
          onColorChange={handleColorChange}
          isColorSaving={!!editingTeamMember && savingColorId === editingTeamMember.id}
          onDailyBudgetChange={handleDailyBudgetChange}
          onIncludeInRoutingChange={handleIncludeInRoutingChange}
          onEndpointsChange={handleEndpointsChange}
          isRoutingSaving={!!editingTeamMember && savingRoutingId === editingTeamMember.id}
          onPasswordReset={(member, password) => resetMemberPassword({ userId: member.user_id, password })}
          isResettingPassword={isResettingPassword}
          onPlaceChange={handlePlaceChange}
          isPlaceSaving={isPlaceSaving}
          colorOwners={colorOwners}
          onClose={() => setEditingUserId(null)}
        />
      )}

      {/* Confirm Role Change Dialog — s'affiche au-dessus de la fiche membre */}
      <ConfirmDialog
        open={!!roleChangeConfirm}
        onOpenChange={(open) => { if (!open) setRoleChangeConfirm(null); }}
        title="Changer le rôle"
        description={
          roleChangeConfirm
            ? `Voulez-vous changer le rôle de ${roleChangeConfirm.member.profile?.full_name || "l'utilisateur"} de "${roleOptionLabel(roleChangeConfirm.oldRole)}" en "${roleOptionLabel(roleChangeConfirm.newRole)}" ?${suivraDesLeads(roleChangeConfirm.member, roleChangeConfirm.newRole) ? ' On pourra lui attribuer des leads.' : ''}${placeApresChangement(roleChangeConfirm.member)}`
            : ''
        }
        confirmLabel="Confirmer le changement"
        variant="default"
        onConfirm={handleRoleChangeConfirm}
        loading={updatingUserId === roleChangeConfirm?.member?.user_id}
      />
    </div>
  );
}

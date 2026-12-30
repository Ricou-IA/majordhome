/**
 * PermissionsEditor.jsx — écran « Droits d'accès et profils » (administrateur, onglet d'Équipe).
 * ============================================================================
 * Un profil à la fois : la liste à gauche, ses droits à droite, enregistrés au clic.
 * Les droits viennent du registre (src/lib/permissionsRegistry.js), leur rangement et les règles
 * de l'écran de src/lib/grilleDroits.js. La base contrôle tout réglage.
 *
 * Un profil maison démarre avec les droits de son modèle ; chaque droit peut s'en écarter.
 *
 * @version 3.0.0 - portée Aucun / Les siens / Tous (refonte des droits, 2026-12-30)
 * ============================================================================
 */

import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertCircle, Eye, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@contexts/AuthContext';
import { usePermissions, useOrgMembers, useReglerDroits } from '@hooks/usePermissions';
import { useOrgRoles } from '@hooks/useOrgRoles';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { EDITABLE_ROLES, ROLE_LABELS, ROLE_DB_MAPPING, computeEffectiveRole } from '@lib/permissions';
import { actionDuRegistre, resoudrePortee } from '@lib/permissionsRegistry';
import { permissionColumns, buildRoleOptions, parseRoleChoice } from '@/lib/orgRoles';
import { reglagesPour, rubriquesDroits } from '@/lib/grilleDroits';
import { messageRefusDroit } from '@/lib/refusDroit';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@components/ui/confirm-dialog';
import { OrgRoleModal } from './permissions/OrgRoleModal';
import { ReassignOrgRoleDialog } from './permissions/ReassignOrgRoleDialog';
import { ProfilListe } from './permissions/ProfilListe';
import { ProfilDroits } from './permissions/ProfilDroits';

const orgRoleErrorMessage = (err, fallback) =>
  (err?.code === '42501' ? 'Réservé à l’administrateur' : fallback);

export default function PermissionsEditor() {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const [searchParams, setSearchParams] = useSearchParams();

  const { permissionMap, permissionRows, isLoading, error } = usePermissions(orgId);
  const { regler, remettreOrigine, remiseEnCours } = useReglerDroits(orgId);
  const { settings } = useOrgSettings();
  const {
    orgRoles, activeOrgRoles, memberOrgRoleByUser,
    createOrgRole, updateOrgRole, deleteOrgRole, setMemberOrgRole, isMutating,
  } = useOrgRoles(orgId);
  const { members: orgMembers, updateRole: updateMemberRole } = useOrgMembers(orgId);

  // null | { mode: 'create' } | { mode: 'rename', orgRole }
  const [modal, setModal] = useState(null);
  const [deleteFor, setDeleteFor] = useState(null); // profil à supprimer (ConfirmDialog)
  const [origineFor, setOrigineFor] = useState(null); // profil à remettre aux droits d'origine
  const [reassigning, setReassigning] = useState(false);

  // --- Profils : les trois livrés, puis ceux de l'entreprise ---
  const colonnes = permissionColumns(EDITABLE_ROLES, ROLE_LABELS, activeOrgRoles);
  const inactiveOrgRoles = orgRoles.filter((r) => !r.is_active);
  const membersOf = (orgRole) =>
    [...memberOrgRoleByUser.values()].filter((m) => m.org_role_id === orgRole.id).length;
  const membresDuRole = (role) => orgMembers.filter((m) => {
    const maison = memberOrgRoleByUser.get(m.user_id);
    return !(maison?.is_active) && computeEffectiveRole(m.profile, { role: m.role }) === role;
  }).length;
  const profils = colonnes.map((c) => ({
    ...c,
    membres: c.orgRole ? membersOf(c.orgRole) : membresDuRole(c.role),
    modele: c.orgRole ? ROLE_LABELS[c.role] : null,
  }));
  const demande = searchParams.get('profil');
  const profil = profils.find((p) => p.key === demande) || profils[0];
  const choisirProfil = (cle) => setSearchParams((avant) => {
    const suivant = new URLSearchParams(avant);
    suivant.set('profil', cle);
    return suivant;
  }, { replace: true });

  // --- Droits du profil affiché ---
  const portee = (resource, action) => resoudrePortee(permissionMap, profil.role, resource, action, profil.code);
  const reglees = new Set((permissionRows || []).map((r) => `${r.role}:${r.resource}:${r.action}`));
  const estRegle = (resource, action) => reglees.has(`${profil.key}:${resource}:${action}`);

  const handleRegler = async (resource, action, choix) => {
    const reglages = reglagesPour(resource, action, choix, (a) => portee(resource, a))
      .map((r) => ({ ...r, resource, portees: actionDuRegistre(resource, r.action)?.portees === true }));
    try {
      await regler({ role: profil.key, reglages });
    } catch (err) {
      toast.error(messageRefusDroit(err, err?.code === '42501' ? 'Réservé à l’administrateur' : 'Le réglage n’a pas pu être enregistré'));
    }
  };

  const handleOrigine = async () => {
    if (!origineFor) return;
    try {
      await remettreOrigine(origineFor.key);
      toast.success(`« ${origineFor.label} » a retrouvé ses droits d’origine`);
      setOrigineFor(null);
    } catch (err) {
      toast.error(orgRoleErrorMessage(err, 'Les droits d’origine n’ont pas pu être remis'));
    }
  };

  // --- Profils maison ---
  const handleModalSubmit = async ({ label, baseRole }) => {
    try {
      if (modal?.mode === 'rename') {
        await updateOrgRole({ orgRoleId: modal.orgRole.id, label });
        toast.success('Profil renommé');
      } else {
        const cree = await createOrgRole({ label, baseRole });
        toast.success('Profil créé : réglez ses droits');
        if (cree?.code) choisirProfil(cree.code);
      }
      setModal(null);
    } catch (err) {
      toast.error(orgRoleErrorMessage(err, 'Erreur lors de l’enregistrement du profil'));
    }
  };

  const handleSetActive = async (orgRole, isActive) => {
    try {
      await updateOrgRole({ orgRoleId: orgRole.id, isActive });
      toast.success(isActive
        ? `Profil « ${orgRole.label} » réactivé`
        : `Profil « ${orgRole.label} » désactivé : ses membres ont les droits de « ${ROLE_LABELS[orgRole.base_role]} »`);
    } catch (err) {
      toast.error(orgRoleErrorMessage(err, 'Erreur lors de la mise à jour du profil'));
    }
  };

  // Membres du profil en cours de suppression, avec leur nom (liste inconnue ⇒ aucun nom inventé)
  const membersToReassign = deleteFor
    ? [...memberOrgRoleByUser.values()]
      .filter((m) => m.org_role_id === deleteFor.id)
      .map((m) => {
        const p = orgMembers.find((o) => o.user_id === m.user_id)?.profile;
        return { userId: m.user_id, name: p?.full_name || p?.email || 'Utilisateur' };
      })
    : [];
  const reassignOptions = buildRoleOptions(
    EDITABLE_ROLES, ROLE_LABELS, activeOrgRoles.filter((r) => r.id !== deleteFor?.id),
  );

  // Supprimer un profil qui a des membres : chacun est d'abord remis sur le profil choisi à la main
  // (sinon il retomberait sur le modèle du profil supprimé). Le profil n'est supprimé que si TOUS ont suivi.
  const handleReassignConfirm = async (choices) => {
    if (!deleteFor) return;
    setReassigning(true);
    try {
      for (const m of membersToReassign) {
        const choice = parseRoleChoice(choices[m.userId]);
        if (!choice) throw new Error(`Profil manquant pour ${m.name}`);
        if (choice.kind === 'org') {
          await setMemberOrgRole({ userId: m.userId, orgRoleId: choice.orgRoleId });
        } else {
          const mapping = ROLE_DB_MAPPING[choice.role];
          if (!mapping) throw new Error(`Rôle inconnu pour ${m.name}`);
          await setMemberOrgRole({ userId: m.userId, orgRoleId: null });
          const result = await updateMemberRole({
            userId: m.userId,
            appRole: mapping.app_role,
            businessRole: mapping.business_role,
            membershipRole: mapping.membership_role,
          });
          if (result?.error) throw result.error;
        }
      }
      const res = await deleteOrgRole(deleteFor.id);
      toast.success(`Profil « ${deleteFor.label} » supprimé (${res?.members_reset ?? 0} membre(s) restant sur le modèle)`);
      setDeleteFor(null);
    } catch (err) {
      toast.error(orgRoleErrorMessage(err, `Profils non tous changés : ${err?.message || 'erreur'} — le profil n’est pas supprimé`));
    } finally {
      setReassigning(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteFor) return;
    try {
      const res = await deleteOrgRole(deleteFor.id);
      toast.success(`Profil supprimé (${res?.members_reset ?? 0} membre(s) remis sur le modèle)`);
      setDeleteFor(null);
    } catch (err) {
      toast.error(orgRoleErrorMessage(err, 'Erreur lors de la suppression du profil'));
    }
  };

  // ===========================================================================
  // RENDER
  // ===========================================================================

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-primary-600" />
      </div>
    );
  }
  if (error) {
    return (
      <Card className="flex items-center gap-3 bg-st-alerte-bg p-4 text-st-alerte">
        <AlertCircle className="h-5 w-5 shrink-0" />
        <p>Les droits n’ont pas pu être chargés : {error.message}</p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-secondary-600">
        Choisissez un profil, puis ce qu’il voit et ce qu’il fait. Chaque réglage est enregistré tout de suite et vaut
        pour tous les membres du profil.
      </p>

      <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
        <ProfilListe
          profils={profils}
          choisi={profil.key}
          onChoisir={choisirProfil}
          onAjouter={() => setModal({ mode: 'create' })}
          administrateurs={membresDuRole('org_admin')}
        />
        <ProfilDroits
          profil={profil}
          rubriques={rubriquesDroits(settings)}
          portee={portee}
          estRegle={estRegle}
          settings={settings}
          onRegler={handleRegler}
          onOrigine={() => setOrigineFor(profil)}
          onRenommer={() => setModal({ mode: 'rename', orgRole: profil.orgRole })}
          onDesactiver={() => handleSetActive(profil.orgRole, false)}
          onSupprimer={() => setDeleteFor(profil.orgRole)}
          disabled={remiseEnCours}
        />
      </div>

      {/* Profils désactivés : hors menus et hors liste, réactivables */}
      {inactiveOrgRoles.length > 0 && (
        <Card className="p-5">
          <p className="mb-2 text-sm font-medium text-secondary-800">Profils désactivés</p>
          <ul className="space-y-2">
            {inactiveOrgRoles.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="text-secondary-700">
                  {r.label}
                  <span className="ml-2 text-xs text-secondary-500">{membersOf(r)} membre(s)</span>
                </span>
                <span className="flex items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={() => handleSetActive(r, true)} disabled={isMutating}>
                    <Eye aria-hidden="true" /> Réactiver
                  </Button>
                  <Button variant="danger" size="icon" onClick={() => setDeleteFor(r)} disabled={isMutating} aria-label={`Supprimer le profil ${r.label}`}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <OrgRoleModal
        open={!!modal}
        onClose={() => setModal(null)}
        onSubmit={handleModalSubmit}
        initial={modal?.mode === 'rename' ? modal.orgRole : null}
        isSaving={isMutating}
      />

      <ConfirmDialog
        open={!!origineFor}
        onOpenChange={(ouvert) => { if (!ouvert) setOrigineFor(null); }}
        title={`Revenir aux droits d’origine de « ${origineFor?.label || ''} » ?`}
        description="Vos réglages sur ce profil sont retirés. Ses membres retrouvent les droits d’origine tout de suite."
        confirmLabel="Revenir aux droits d’origine"
        variant="default"
        onConfirm={handleOrigine}
        loading={remiseEnCours}
      />

      <ReassignOrgRoleDialog
        open={!!deleteFor && membersToReassign.length > 0}
        orgRole={deleteFor}
        members={membersToReassign}
        options={reassignOptions}
        onConfirm={handleReassignConfirm}
        onClose={() => setDeleteFor(null)}
        loading={reassigning}
      />

      <ConfirmDialog
        open={!!deleteFor && membersToReassign.length === 0}
        onOpenChange={(open) => { if (!open) setDeleteFor(null); }}
        title="Supprimer ce profil ?"
        description={deleteFor
          ? `« ${deleteFor.label} » sera supprimé. Aucun membre ne le porte ; les droits réglés pour ce profil seront perdus.`
          : ''}
        confirmLabel="Supprimer"
        variant="destructive"
        onConfirm={handleDeleteConfirm}
        loading={isMutating}
      />
    </div>
  );
}

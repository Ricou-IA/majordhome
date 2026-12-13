import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@lib/supabaseClient';
import { authService } from '@services/auth.service';
import { computeEffectiveRole } from '@lib/permissions';
import { logger } from '@lib/logger';
import { getMajordhomeOrgId } from '@lib/serviceHelpers';
import { issueOrganisation, identiteChange, DELAIS_NOUVEL_ESSAI_MS } from '@lib/compteOrganisation';
import { doitFinaliser, codeRefus } from '@lib/inscription';

const attendre = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const SANS_INSCRIPTION = { etat: 'aucune', code: null };

// Lecture du profil et de l'adhésion ; en cas d'échec (organisation inconnue),
// quelques nouveaux essais rapprochés avant de conclure.
async function lireCompte(userId) {
  let profileResult;
  let orgResult;
  let issue;
  for (let essai = 0; essai <= DELAIS_NOUVEL_ESSAI_MS.length; essai += 1) {
    if (essai > 0) await attendre(DELAIS_NOUVEL_ESSAI_MS[essai - 1]);
    [profileResult, orgResult] = await Promise.all([
      authService.getProfile(userId),
      authService.getUserOrganization(userId),
    ]);
    issue = issueOrganisation({
      profil: profileResult.error ? null : profileResult.profile,
      adhesion: orgResult,
    });
    if (issue !== 'inconnue') break;
    logger.warn(`[AuthContext] organisation illisible, essai ${essai + 1}/${DELAIS_NOUVEL_ESSAI_MS.length + 1}`);
  }
  return { profileResult, orgResult, issue };
}

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [organization, setOrganization] = useState(null);
  const [membership, setMembership] = useState(null);
  const [orgRole, setOrgRole] = useState(null);         // Profil « maison » (20261006_1), null = rôle standard
  const [clientRecord, setClientRecord] = useState(null); // Portail client
  const [loading, setLoading] = useState(true);
  const [initialized, setInitialized] = useState(false);
  // Organisation illisible (panne réseau, requête interrompue) ≠ « aucune organisation » :
  // l'écran dit que le compte n'a pas pu être lu au lieu d'envoyer sur « Rejoindre ».
  const [chargementEchoue, setChargementEchoue] = useState(false);
  // Création de l'entreprise d'un gérant qui vient de confirmer son adresse (src/lib/inscription.js) :
  // 'preparation' pendant l'appel, 'refus' + code si la base refuse ou si l'appel échoue.
  const [inscription, setInscription] = useState(SANS_INSCRIPTION);

  // Refs de contrôle
  const signInActiveRef = useRef(false);       // Éviter que SIGNED_IN double-charge pendant signIn()
  const signOutTimerRef = useRef(null);        // Debounce SIGNED_OUT (protection alt-tab)
  const chargementsEnVolRef = useRef(new Map()); // userId → promesse du loadUserData en vol
  const echecUserIdRef = useRef(null);         // userId dont la dernière lecture a échoué (relue au retour du réseau)
  const finalisationsEnVolRef = useRef(new Map()); // userId → promesse de inscription_finaliser en vol
  const userIdRef = useRef(null);              // utilisateur dont le compte est à l'écran

  useEffect(() => { userIdRef.current = user?.id ?? null; }, [user]);

  // ===========================================================================
  // CHARGEMENT DES DONNÉES UTILISATEUR
  // ===========================================================================

  // Un seul appel de création en vol par compte : un second chargement (évènement d'authentification,
  // retour d'onglet) attend le même. Deux onglets : la base tient le verrou et répond `cree: false`.
  const finaliserUneFois = useCallback((userId) => {
    const enVol = finalisationsEnVolRef.current.get(userId);
    if (enVol) return enVol;
    const promesse = authService.finaliserInscription().finally(() => {
      finalisationsEnVolRef.current.delete(userId);
    });
    finalisationsEnVolRef.current.set(userId, promesse);
    return promesse;
  }, []);

  const chargerDonnees = useCallback(async (userId) => {
    try {
      let { profileResult, orgResult, issue } = await lireCompte(userId);
      let echoue = issue === 'inconnue';
      echecUserIdRef.current = echoue ? userId : null;
      setChargementEchoue(echoue);

      let userProfile = profileResult.error ? null : profileResult.profile;
      let userOrg = orgResult.error ? null : orgResult.organization;
      let userMembership = orgResult.error ? null : orgResult.membership;

      // Fallback : si org null mais profil a un org_id, retry une fois
      if (!userOrg && userProfile?.org_id) {
        const retry = await authService.getUserOrganization(userId);
        userOrg = retry.organization || { id: userProfile.org_id, name: null, slug: null };
        userMembership = retry.membership || userMembership;
      }

      // Client portal : si AUCUNE org (lue comme telle), vérifier si c'est un client
      let isClientUser = false;
      if (!userOrg && !echoue) {
        const clientResult = await authService.getClientRecord(userId);
        if (clientResult.clientRecord) {
          setClientRecord(clientResult.clientRecord);
          isClientUser = true;
        }
      }

      // Gérant qui vient de confirmer son adresse : compte confirmé, sans profil ni entreprise, pas client
      // du portail, nom d'entreprise en métadonnées → son entreprise est créée ici, d'un bloc, puis relue.
      // Tout autre compte sans entreprise garde le parcours « Rejoindre une organisation ».
      let etatInscription = SANS_INSCRIPTION;
      if (!userOrg && !echoue) {
        const { data: { session } } = await supabase.auth.getSession();
        const compte = session?.user?.id === userId ? session.user : null;
        if (doitFinaliser({ user: compte, profilAbsent: profileResult.absent === true, issue, estClient: isClientUser })) {
          setInscription({ etat: 'preparation', code: null });
          const creation = await finaliserUneFois(userId);
          if (creation.error || !creation.data?.org_id) {
            etatInscription = { etat: 'refus', code: codeRefus(creation.error) };
          } else {
            ({ profileResult, orgResult, issue } = await lireCompte(userId));
            echoue = issue === 'inconnue';
            echecUserIdRef.current = echoue ? userId : null;
            setChargementEchoue(echoue);
            userProfile = profileResult.error ? null : profileResult.profile;
            userOrg = orgResult.error ? null : orgResult.organization;
            userMembership = orgResult.error ? null : orgResult.membership;
            if (!userOrg && userProfile?.org_id) userOrg = { id: userProfile.org_id, name: null, slug: null };
          }
        }
      }
      setInscription(etatInscription);

      if (userProfile) setProfile(userProfile);
      if (userOrg) setOrganization(userOrg);
      if (userMembership) setMembership(userMembership);

      // Org majordhome résolue dès maintenant (en parallèle du profil maison) : le
      // premier écran n'attend plus cette requête avant de charger ses données.
      // Sans effet si elle échoue — le service qui en a besoin réessaiera et le dira.
      if (userOrg?.id) getMajordhomeOrgId(userOrg.id).catch(() => {});

      // Profil maison : chargé APRÈS l'org, null si aucun / inactif / erreur.
      // En cas d'erreur l'écran retombe sur le modèle (plus large) — la base, elle,
      // applique toujours le profil via role_can : un geste non permis échouera bruyamment.
      if (userOrg?.id) {
        const roleResult = await authService.getMemberOrgRole(userId, userOrg.id);
        setOrgRole(roleResult.orgRole);
      } else {
        setOrgRole(null);
      }

      return { isClient: isClientUser };
    } catch (error) {
      logger.error('[AuthContext] loadUserData error:', error);
      echecUserIdRef.current = userId;
      setChargementEchoue(true);
      setInscription(SANS_INSCRIPTION);
      return { isClient: false };
    }
  }, [finaliserUneFois]);

  // Chargement suivi : la promesse en vol est gardée par utilisateur, pour que
  // l'ouverture ne charge pas deux fois (initAuth et l'évènement SIGNED_IN
  // arrivent à quelques millisecondes d'écart, dans un ordre qui varie).
  const loadUserData = useCallback((userId) => {
    if (!userId) return Promise.resolve();
    const promesse = chargerDonnees(userId);
    chargementsEnVolRef.current.set(userId, promesse);
    promesse.finally(() => {
      if (chargementsEnVolRef.current.get(userId) === promesse) chargementsEnVolRef.current.delete(userId);
    });
    return promesse;
  }, [chargerDonnees]);

  const resetState = useCallback(() => {
    setUser(null);
    setProfile(null);
    setOrganization(null);
    setMembership(null);
    setOrgRole(null);
    setClientRecord(null);
    setChargementEchoue(false);
    setInscription(SANS_INSCRIPTION);
    echecUserIdRef.current = null;
    // Sécurité multi-tenant : vider tout le cache React Query au reset
    // (logout ou changement d'identité) pour éviter qu'un user voie les
    // données du précédent via des cache keys qui n'incluent pas org_id.
    queryClient.clear();
  }, [queryClient]);

  // ===========================================================================
  // INITIALISATION & ÉCOUTE AUTH
  // ===========================================================================

  useEffect(() => {
    let mounted = true;

    const initAuth = async () => {
      try {
        // getSession() : lecture localStorage, rapide
        const { data: { session } } = await supabase.auth.getSession();

        if (mounted && session?.user) {
          setUser(session.user);
          // SIGNED_IN a pu lancer le chargement juste avant : on attend le sien.
          await (chargementsEnVolRef.current.get(session.user.id) || loadUserData(session.user.id));
        } else if (mounted) {
          // Pas de session locale — tenter getUser (PKCE redirect, etc.)
          const { data: { user: verifiedUser } } = await supabase.auth.getUser();
          if (mounted && verifiedUser) {
            setUser(verifiedUser);
            await loadUserData(verifiedUser.id);
          }
        }
      } catch (error) {
        logger.error('[AuthContext] init error:', error);
      } finally {
        if (mounted) {
          setLoading(false);
          setInitialized(true);
        }
      }
    };

    initAuth();

    // Helper : annuler un SIGNED_OUT en attente
    const cancelPendingSignOut = () => {
      if (signOutTimerRef.current) {
        clearTimeout(signOutTimerRef.current);
        signOutTimerRef.current = null;
      }
    };

    // Helper : mettre à jour user SANS re-render si même utilisateur
    const updateUserIfChanged = (sessionUser) => {
      setUser(prev => {
        if (prev?.id === sessionUser.id) return prev; // Même user → pas de re-render
        return sessionUser;
      });
    };

    // Helper : recharger profile/org SEULEMENT si manquants — et si personne ne
    // les charge déjà : à l'ouverture, SIGNED_IN arrive pendant le chargement
    // d'initAuth et doublait chaque requête (profil, adhésion, profil maison).
    const reloadIfNeeded = (userId) => {
      if (chargementsEnVolRef.current.has(userId)) return;
      setProfile(prev => {
        setOrganization(prevOrg => {
          if (!prev || !prevOrg) {
            loadUserData(userId);
          }
          return prevOrg;
        });
        return prev;
      });
    };

    // Un AUTRE utilisateur prend la session (lien de confirmation ouvert dans un navigateur déjà
    // connecté, autre compte dans un second onglet) : la page est rechargée à l'accueil, pour que rien
    // du compte précédent ne reste à l'écran (recette du 2026-12-14, R4). `replace('/')` et non un
    // rechargement sur place : le jeton d'un lien de confirmation ne sert qu'une fois.
    const changerDIdentite = (sessionUser) => {
      if (!identiteChange(userIdRef.current, sessionUser?.id)) return false;
      window.location.replace('/');
      return true;
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        if (!mounted || event === 'INITIAL_SESSION') return;


        switch (event) {
          case 'SIGNED_IN':
            cancelPendingSignOut();
            if (session?.user) {
              // signIn() explicite gère déjà loadUserData — ne pas doubler
              if (signInActiveRef.current) {
                setUser(session.user);
              } else if (changerDIdentite(session.user)) {
                return;
              } else {
                // Alt-tab / refresh : ne PAS re-render si données déjà présentes
                updateUserIfChanged(session.user);
                reloadIfNeeded(session.user.id);
              }
            }
            break;

          case 'SIGNED_OUT':
            // Protection alt-tab : Supabase peut fire SIGNED_OUT puis SIGNED_IN
            // en rafale lors d'un refresh. On debounce 2s pour laisser le temps
            // au SIGNED_IN de suivre et annuler le reset.
            cancelPendingSignOut();
            signOutTimerRef.current = setTimeout(() => {
              if (mounted) {
                resetState();
              }
              signOutTimerRef.current = null;
            }, 2000);
            break;

          case 'TOKEN_REFRESHED':
            cancelPendingSignOut();
            if (changerDIdentite(session?.user)) return;
            if (session?.user) {
              updateUserIfChanged(session.user);
              reloadIfNeeded(session.user.id);
            }
            break;

          case 'USER_UPDATED':
            cancelPendingSignOut();
            if (session?.user) {
              setUser(session.user); // Force update — user data a changé
              await loadUserData(session.user.id);
            }
            break;
        }
      }
    );

    // =========================================================================
    // VISIBILITY CHANGE — filet de sécurité au retour d'alt-tab
    // =========================================================================
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible' || !mounted) return;

      // Annuler tout SIGNED_OUT en attente — on revient sur l'onglet
      cancelPendingSignOut();
      relireApresEchec();
    };

    // Compte resté illisible (réseau coupé) : relu dès que le réseau ou l'onglet revient.
    function relireApresEchec() {
      const userId = echecUserIdRef.current;
      if (!mounted || !userId || chargementsEnVolRef.current.has(userId)) return;
      loadUserData(userId);
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', relireApresEchec);

    return () => {
      mounted = false;
      cancelPendingSignOut();
      subscription.unsubscribe();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', relireApresEchec);
    };
  }, [loadUserData, resetState]);

  // ===========================================================================
  // ACTIONS
  // ===========================================================================

  const signIn = useCallback(async (email, password) => {
    setLoading(true);
    signInActiveRef.current = true;

    try {
      const result = await authService.signIn(email, password);

      if (!result.error && result.data?.user) {
        setUser(result.data.user);
        const loadResult = await loadUserData(result.data.user.id);
        result.isClient = loadResult?.isClient || false;
      }

      return result;
    } finally {
      signInActiveRef.current = false;
      setLoading(false);
    }
  }, [loadUserData]);

  const signUp = useCallback(async (email, password, metadata = {}) => {
    setLoading(true);
    const result = await authService.signUp(email, password, metadata);
    setLoading(false);
    return result;
  }, []);

  const signOut = useCallback(async () => {
    setLoading(true);
    const result = await authService.signOut();
    if (!result.error) resetState();
    setLoading(false);
    return result;
  }, [resetState]);

  const signInWithGoogle = () => authService.signInWithGoogle();
  const resetPassword = (email) => authService.resetPassword(email);
  const updatePassword = (newPassword) => authService.updatePassword(newPassword);

  const updateProfile = async (updates) => {
    if (!user) return { profile: null, error: new Error('Non connecté') };
    const result = await authService.updateProfile(user.id, updates);
    if (result.profile) setProfile(result.profile);
    return result;
  };

  const joinOrganization = async (inviteCode) => {
    const result = await authService.joinOrganization(inviteCode);
    if (!result.error && user) await loadUserData(user.id);
    return result;
  };

  const refreshUserData = async () => {
    if (!user) return;
    // Rafraîchir le user object depuis la session (metadata à jour)
    const { data: { user: freshUser } } = await supabase.auth.getUser();
    if (freshUser) setUser(freshUser);
    await loadUserData(freshUser?.id || user.id);
  };

  // ===========================================================================
  // COMPUTED VALUES
  // ===========================================================================

  const isAuthenticated = !!user;
  const hasOrganization = !!organization;

  const appRole = profile?.app_role || null;
  const businessRole = profile?.business_role || null;

  const isOrgAdminFromProfile = appRole === 'org_admin';
  const isCommercialBusiness =
    businessRole && typeof businessRole === 'string' && businessRole.toLowerCase() === 'commercial';

  const isOrgAdmin = isOrgAdminFromProfile || authService.isOrgAdmin(membership);
  const isTeamLeader = authService.hasRole(membership, 'team_leader');
  const isTeamLeaderOrAbove = authService.isTeamLeaderOrAbove(membership);
  const canAccessPipeline = isOrgAdminFromProfile || isCommercialBusiness;

  // Sprint 7 : rôle effectif unique (org_admin | team_leader | commercial | technicien).
  // Reste le rôle STANDARD même quand l'utilisateur porte un profil maison (= son modèle) ;
  // seule la grille Droits d'accès (can()) distingue le profil via orgRole.code.
  const effectiveRole = computeEffectiveRole(profile, membership);

  // Portail client
  const isClient = !!clientRecord;
  const clientId = clientRecord?.id || null;
  const clientProjectId = clientRecord?.project_id || null;

  // ===========================================================================
  // CONTEXT VALUE
  // ===========================================================================

  const value = {
    user, profile, organization, membership,
    loading, initialized, chargementEchoue, inscription,
    isAuthenticated, hasOrganization,
    isOrgAdmin, isTeamLeader, isTeamLeaderOrAbove,
    appRole, businessRole, isOrgAdminFromProfile, isCommercialBusiness, canAccessPipeline,
    effectiveRole, orgRole,
    isClient, clientId, clientProjectId, clientRecord,
    signIn, signUp, signOut, signInWithGoogle,
    resetPassword, updatePassword, updateProfile,
    joinOrganization, refreshUserData,
    reessayerInscription: refreshUserData,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

// =============================================================================
// HOOK
// =============================================================================

// eslint-disable-next-line react-refresh/only-export-components -- pattern contexte React standard : hook useAuth co-localisé avec son Provider
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth doit être utilisé dans un AuthProvider');
  return context;
}

export default AuthContext;

# Arpet — Lot 2 : la page « Créer mon compte » et l'encadré « Pour bien démarrer » — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un gérant crée seul son compte et son entreprise sur `/creer-mon-compte`, entre dans l'application dès son adresse confirmée, et lit sur l'accueil ce qu'il lui reste à régler.

**Architecture:** Aucune migration : le lot 1 a posé `inscription_finaliser()` et `org_demarrage_etat()`. Toutes les règles vivent dans deux modules purs testés (`src/lib/inscription.js`, nouveau ; `src/lib/organisation/demarrage.js`, étendu). `AuthContext` appelle `inscription_finaliser` au chargement d'un compte confirmé sans profil qui porte le nom d'entreprise ; `ProtectedRoute` montre l'attente ou le refus. Les écrans ne calculent rien.

**Tech Stack:** React 18, React Router 6, supabase-js (flux PKCE), TanStack Query v5, Tailwind, `node --test` pour les modules purs.

**Spec:** `docs/superpowers/specs/2026-12-13-arpet-creer-mon-compte-design.md`, §5 et §6 « Lot 2 ». Contrat des fonctions : `supabase/migrations/20261221_3_inscription_finaliser.sql`, `20261221_4_org_demarrage_etat.sql`.

**Lieu:** worktree `.claude/worktrees/creer-mon-compte-lot2-018296`, branche `claude/creer-mon-compte-lot2-018296`, reposée sur `origin/main` `413d08be` le 13/12. Ne rien modifier dans `C:\Dev\Frontend-Majordhome`.

## Global Constraints

- Dépôt public : aucun nom, e-mail ni identifiant réel dans un commit ; « Démonstration » est le seul nom d'entreprise citable. Exemples de test : `exemple.fr`.
- Aucun push, aucune PR, aucune mise en ligne, aucun compte réel créé sans le oui explicite d'Eric.
- Rien n'est créé en base avant la confirmation de l'adresse. Ne jamais écrire `settings.modules`.
- Textes : « Arpet », jamais « Majord'home » ; français, courts, au ton de l'application ; pas de jargon (« organisation » → « entreprise » dans les écrans de ce lot).
- Conventions du `CLAUDE.md` : services `{ data, error }`, clés de cache dans `cacheKeys.js` avec `orgId` en premier, `logger` et non `console`, clé `localStorage` suffixée `:${userId}`, bouton principal `bg-primary-600`, champs à 16 px sur téléphone, boîte `src/components/ui/`, chargement en blocs gris.
- Commits terminés par `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`, jamais `--no-verify`.
- Tests : tout nouveau fichier `scripts/*.test.mjs` s'ajoute à `scripts/tests-audit-quality.txt`. Le dépôt n'a pas de tests de composants : le câblage React se prouve dans le navigateur (tâche 7).

## Ce que le code dit, que le design ne disait pas

À faire valider par Eric avec le plan ; aucune de ces lignes ne rouvre une décision du design.

1. **Le lien de confirmation ouvert sur un autre appareil ne connecte pas.** Le client Supabase est en flux PKCE (`src/lib/supabaseClient.js`) : le lien ne rend une session que dans le navigateur qui a rempli le formulaire. Inscrit sur l'ordinateur, lien ouvert sur le téléphone : l'adresse EST confirmée, mais personne n'est connecté. Aujourd'hui `AuthCallback` renvoie alors sur la connexion sans rien dire. Le plan : l'écran dit « Votre adresse est confirmée, connectez-vous », et l'entreprise se crée à cette première connexion. La création n'est donc pas attachée à `/auth/callback` mais au chargement du compte, quel que soit le chemin.
2. **Un encadré « Pour démarrer » existe déjà**, dans Paramètres (`DemarrageCard`), avec deux étapes que le design ne liste pas (« Vos métiers », « Siège sur la carte »). Le plan les garde, ajoute les quatre faits de la base, renomme en « Pour bien démarrer », l'affiche sur l'accueil (design) ET le laisse dans Paramètres, avec le même composant et le même calcul.
3. **« Types d'équipement » et « Vos métiers » se règlent sur le même écran** (`/settings/activite`). Le plan garde deux lignes (le design demande les types d'équipement) : l'une se coche sur un type de projet actif, l'autre sur un type d'équipement actif.
4. **Un compte sans profil et sans nom d'entreprise** garde le comportement actuel (« Rejoindre une organisation »), comme le veut le design. Un compte refusé par la fonction n'y est jamais envoyé : il lit son message.
5. **Mot de passe : 8 caractères au moins sur cette page** (les écrans existants en demandent 6). Le minimum du projet Supabase est lu en tâche 0 ; s'il est plus haut, la page s'aligne.
6. **Vérification locale : le serveur de développement parle à la base réelle** (il n'y en a pas d'autre). Sans compte, on ne vérifie en local que le formulaire, ses erreurs et l'écran d'attente. Tout ce qui suit la confirmation (création, accueil, encadré, écrans d'une entreprise neuve) demande un compte réel, donc le oui d'Eric (tâche 7).

## Review Focus

- Lien de confirmation ouvert dans un autre navigateur, ou expiré, ou cliqué deux fois : un message et un bouton, jamais une redirection muette. (Tâches 1, 4)
- Double clic sur « Créer mon compte », deux onglets au retour du lien : un seul appel en vol par onglet, `cree: false` traité comme un succès. (Tâches 1, 3)
- Lecture du profil en échec (réseau) au moment de décider : on ne finalise pas, on ne conclut pas « pas de profil ». (Tâches 1, 3)
- Faits de démarrage inconnus (chargement, refus, panne) : l'encadré ne se dit jamais complet et ne coche rien à tort. (Tâches 2, 5)
- Adresse déjà inscrite : `signUp` répond sans erreur et sans identité ; la page le dit au lieu d'annoncer un e-mail qui ne viendra pas. (Tâche 1)

---

### Task 0 : Préalables, en lecture seule

**Files:** aucun fichier commité. Copie de `.env` et `.env.local` du checkout principal vers le worktree (fichiers ignorés par git).

- [ ] **Step 1:** Lire les réglages d'authentification du projet (`GET /v1/projects/<ref>/config/auth`, API de management, jeton de `.env.local`, lecture seule) : confirmation d'e-mail obligatoire, adresse du site, adresses de retour autorisées (`https://app.arpet.ai/auth/callback`, `http://localhost:5173/auth/callback`), longueur minimale du mot de passe, limite d'envois par heure, gabarit de l'e-mail de confirmation (au nom d'Arpet ?).
- [ ] **Step 2:** Noter le relevé dans le rapport final, sans valeur secrète. Tout réglage manquant est une demande à Eric, pas une écriture : ce plan ne modifie aucun réglage du projet.

Preuve : le relevé, cité dans le rapport.

### Task 1 : Règles de l'inscription (module pur)

**Files:**
- Create: `src/lib/inscription.js`, `scripts/inscription.test.mjs`
- Modify: `scripts/tests-audit-quality.txt`

**Interfaces — Produces** (module sans import React ni Supabase) :
- `MOT_DE_PASSE_MIN = 8`
- `validerInscription({ entreprise, nom, email, motDePasse }) → { [champ]: string }` (objet vide = valide)
- `metadonneesInscription({ entreprise, nom }) → { entreprise_nom: string, full_name: string }`
- `issueInscription({ data, error }) → { issue: 'a_confirmer' | 'connecte' | 'deja_inscrit' | 'erreur', message?: string }`
- `doitFinaliser({ user, profilAbsent, issue, estClient }) → boolean`
- `CODES_REFUS = ['non_authentifie','email_non_confirme','profil_existant','deja_membre','compte_client','nom_entreprise_manquant']`
- `codeRefus(error) → string` (un des six codes, sinon `'panne'`)
- `messageRefus(code) → { titre: string, texte: string, reessayer: boolean }`
- `retourDuLien({ search, hash, session }) → 'connecte' | 'confirme_ailleurs' | 'lien_expire' | 'lien_invalide'`

- [ ] **Step 1: Tests qui échouent.** Assertions :
  - `validerInscription` : entreprise d'un caractère, de 121 caractères, ou faite d'espaces → message sur `entreprise` ; « Démonstration » passe ; nom vide → message ; `a@b` et `sans-arobase` → message sur `email`, `gerant@exemple.fr` passe ; mot de passe de 7 caractères → « Au moins 8 caractères. » ; formulaire correct → `{}`.
  - `metadonneesInscription({ entreprise: '  Démonstration  ', nom: ' Camille Durand ' })` → `{ entreprise_nom: 'Démonstration', full_name: 'Camille Durand' }`.
  - `issueInscription` : `{ data: { user: { identities: [{}] }, session: null } }` → `a_confirmer` ; `{ data: { user: { identities: [] }, session: null } }` → `deja_inscrit` ; session présente → `connecte` ; `error.code` = `over_email_send_rate_limit`, `weak_password`, `email_address_invalid`, `signup_disabled`, et une erreur réseau (`TypeError: Failed to fetch`) → `erreur` avec un message français différent pour chacun, jamais le texte anglais brut.
  - `doitFinaliser` : vrai seulement si `user.email_confirmed_at`, `typeof user.user_metadata.entreprise_nom === 'string'` non vide, `profilAbsent === true`, `issue === 'aucune'`, `estClient === false`. Faux un par un : e-mail non confirmé, pas de nom d'entreprise, `entreprise_nom` non chaîne, `profilAbsent` faux (profil présent OU lecture en échec), `issue` = `'inconnue'` ou `'connue'`, client du portail.
  - `codeRefus` : `{ message: 'deja_membre', code: '42501' }` → `deja_membre` ; chacun des six codes ; `{ message: 'JWT expired' }`, `null`, `TypeError` → `panne`.
  - `messageRefus` : les six codes et `panne` ont un titre et un texte non vides, sans le code technique dedans ; `reessayer` vrai pour `panne`, `non_authentifie`, `email_non_confirme`, faux pour les quatre autres.
  - `retourDuLien` : session → `connecte` ; pas de session et `?code=…` → `confirme_ailleurs` ; `error_code=otp_expired` dans `search` ou `hash` → `lien_expire` ; autre `error=` → `lien_invalide` ; rien du tout → `lien_invalide`.
- [ ] **Step 2:** `node --test scripts/inscription.test.mjs`. Expected : échec (module absent).
- [ ] **Step 3: Écrire le module.** Textes fixés :

  | Code | Titre | Texte |
  |---|---|---|
  | `deja_membre` | Vous êtes déjà invité dans une entreprise | Cette adresse a été invitée par une entreprise qui utilise Arpet. Demandez-lui votre accès, ou créez votre entreprise avec une autre adresse. |
  | `compte_client` | Cette adresse est celle d'un espace client | Elle sert déjà à un espace client. Créez votre entreprise avec une autre adresse. |
  | `profil_existant` | Ce compte existe déjà | Il ne peut pas ouvrir une nouvelle entreprise. Écrivez-nous si c'est une erreur. |
  | `nom_entreprise_manquant` | Il manque le nom de votre entreprise | Écrivez-nous : nous ouvrirons votre espace. |
  | `email_non_confirme` | Votre adresse n'est pas encore confirmée | Ouvrez l'e-mail que nous vous avons envoyé et cliquez sur le lien. |
  | `non_authentifie` | Votre session a expiré | Reconnectez-vous pour ouvrir votre espace. |
  | `panne` | Votre espace n'a pas pu être préparé | La connexion au serveur a échoué. Vérifiez votre réseau puis réessayez. |

  `deja_inscrit` : « Cette adresse a déjà un compte. Connectez-vous, ou écrivez-nous. » « Écrivez-nous » sans adresse tant qu'Eric n'en donne pas une (question posée avec le plan).
- [ ] **Step 4:** Rejouer le test (vert), ajouter le fichier à `tests-audit-quality.txt`, `npm run lint:errors`.
- [ ] **Step 5:** Commit `feat(inscription) : règles de l'inscription d'un gérant`.

### Task 2 : Les quatre faits dans `etapesDeDemarrage`

**Files:**
- Modify: `src/lib/organisation/demarrage.js`, `scripts/organisation-demarrage.test.mjs`

**Interfaces — Produces :**
- `etapesDeDemarrage(settings, faits) → Array<{ cle, titre, detail, vers, fait: boolean | null }>` ; `faits` = `{ types_equipement, tarifs, equipe, clients }` (booléens) ou `null` / `undefined` (inconnus). `fait: null` = on ne sait pas.
- `demarrageTermine(etapes) → boolean` : vrai seulement si chaque `fait === true`.
- Ordre des clés : `identite`, `coordonnees`, `logo`, `activite`, `equipements`, `tarifs`, `siege`, `equipe`, `clients`, `expediteur`.

- [ ] **Step 1: Tests qui échouent** (les cinq tests existants restent, le premier passe `faits` tous faux) :
  - `faits` absents → `equipements`, `tarifs`, `equipe`, `clients` ont `fait === null`, les étapes lues dans les réglages gardent leur booléen, `demarrageTermine` faux même avec `COMPLETE` ;
  - chaque fait à vrai coche sa seule étape ; une valeur non booléenne (`'true'`, `1`) vaut `null` ;
  - `COMPLETE` + quatre faits vrais → `demarrageTermine` vrai ;
  - `settings.modules.entretiens === false` → pas d'étape `tarifs` ; `modules.crm === false` → pas d'étape `clients` ; réglages SANS clé `modules` → les deux présentes, `expediteur` absente ;
  - `vers` : `equipements` → `/settings/activite`, `tarifs` → `/settings/pricing`, `equipe` → `/settings/team`, `clients` → `/clients/import` ; chaque `vers` du module existe dans `src/apps/artisan/routes.jsx` (lecture du fichier dans le test, comme `modules.test.mjs`).
- [ ] **Step 2:** `node --test scripts/organisation-demarrage.test.mjs`. Expected : échec.
- [ ] **Step 3: Étendre le module.** Titres et détails :
  - `equipements` — « Équipements de vos clients » — « Les appareils que vous entretenez : ils se choisissent sur chaque fiche client. »
  - `tarifs` — « Tarifs d'entretien » — « Le prix de vos contrats, par zone et par appareil. »
  - `equipe` — « Votre équipe » — « Invitez vos collègues : chacun a son planning et ses accès. »
  - `clients` — « Vos clients » — « Importez le fichier de votre ancien logiciel, ou créez-les un par un. »
- [ ] **Step 4:** Rejouer (vert), `node --test scripts/modules.test.mjs`, `npm run lint:errors`.
- [ ] **Step 5:** Commit `feat(demarrage) : types d'équipement, tarifs, équipe et clients dans les étapes`.

### Task 3 : Créer l'entreprise à la première session confirmée

**Files:**
- Modify: `src/shared/services/auth.service.js`, `src/contexts/AuthContext.jsx`, `src/components/ProtectedRoute.jsx`
- Create: `src/components/PreparationEspace.jsx`, `src/components/InscriptionRefusee.jsx`

**Interfaces:**
- Consumes: `doitFinaliser`, `codeRefus`, `messageRefus` (tâche 1) ; `issueOrganisation` (`src/lib/compteOrganisation.js`).
- Produces:
  - `authService.finaliserInscription() → Promise<{ data: { org_id, cree } | null, error }>` (`supabase.rpc('inscription_finaliser')`) ;
  - `authService.renvoyerConfirmation(email) → Promise<{ error }>` (`supabase.auth.resend({ type: 'signup', email, options: { emailRedirectTo: <origine>/auth/callback } })`) ;
  - `authService.getProfile` rend en plus `absent: boolean` (vrai seulement pour `PGRST116`, « aucune ligne ») ;
  - `useAuth().inscription = { etat: 'aucune' | 'preparation' | 'refus', code: string | null }` et `useAuth().reessayerInscription()`.

- [ ] **Step 1:** Service : les deux méthodes et `absent`. `signUp` : retirer le `full_name: metadata.fullName || ''` qui écrase le `full_name` passé (le défaut passe après l'étalement), sans changer la signature.
- [ ] **Step 2:** `AuthContext.chargerDonnees` : après la recherche du client du portail, si `doitFinaliser({ user: <utilisateur de supabase.auth.getSession()>, profilAbsent: profileResult.absent === true, issue, estClient })` :
  1. `inscription` → `preparation` ;
  2. appel de `finaliserInscription`, gardé par une promesse en vol par utilisateur (`finalisationEnVolRef`) : un second chargement pendant l'appel attend le même ;
  3. succès (`cree` vrai ou faux) → relire profil et adhésion UNE fois (même boucle que l'ouverture), puis `inscription` → `aucune` ;
  4. erreur → `inscription` → `{ etat: 'refus', code: codeRefus(error) }`, rien d'autre ne change.
  `resetState` remet `inscription` à `aucune`. `reessayerInscription` = `refreshUserData`.
- [ ] **Step 3:** `ProtectedRoute` : avant le test `!initialized || loading`, `inscription.etat === 'preparation'` → `<PreparationEspace />` ; après le test `!user`, `inscription.etat === 'refus'` → `<InscriptionRefusee />` (avant la redirection vers `/join-organization`).
- [ ] **Step 4:** Les deux écrans, calqués sur `CompteIndisponible` (carte centrée, `Button` de `components/ui`). `PreparationEspace` : « Nous préparons votre espace » + « Quelques secondes. » + indicateur. `InscriptionRefusee` : titre et texte de `messageRefus(code)`, l'adresse du compte, « Réessayer » si `reessayer`, « Se déconnecter » toujours.
- [ ] **Step 5:** `npm run lint`, `npx vite build`, `npm run audit:dead-code`. Expected : aucun nouveau défaut. Commit `feat(inscription) : l'entreprise se crée à la première session confirmée`.

Preuve : tâche 1 pour les décisions ; le câblage se prouve en tâche 7 (compte réel).

### Task 4 : La page, l'attente, le retour du lien

**Files:**
- Create: `src/pages/CreerMonCompte.jsx`
- Modify: `src/App.jsx`, `src/pages/Login.jsx`, `src/pages/AuthCallback.jsx`

**Interfaces — Consumes:** `validerInscription`, `metadonneesInscription`, `issueInscription`, `retourDuLien`, `MOT_DE_PASSE_MIN` ; `useAuth().signUp` ; `authService.renvoyerConfirmation`.

- [ ] **Step 1:** Route publique `/creer-mon-compte` sous `PublicOnlyRoute` (un compte connecté retourne à l'accueil).
- [ ] **Step 2:** `CreerMonCompte.jsx`, même coque que `Login.jsx` (carte pleine page sur téléphone, champs `h-12 text-base md:text-sm`, `noValidate`). Titre « Créer mon compte », sous-titre « Votre entreprise sur Arpet, en deux minutes. ». Champs, dans l'ordre : « Nom de votre entreprise » (`autoComplete="organization"`), « Votre nom » (`name`), « Adresse e-mail » (`email`), « Mot de passe » (`new-password`, œil, aide « 8 caractères au moins »). Erreurs sous chaque champ (`aria-describedby`, `aria-invalid`), montrées à l'envoi puis corrigées à la frappe. Bouton « Créer mon compte », désactivé et « Création… » pendant l'envoi (un seul envoi à la fois). Pied : « Déjà un compte ? Se connecter ».
- [ ] **Step 3:** Après `signUp` : `a_confirmer` → la page devient « Vérifiez votre boîte e-mail » (« Nous avons envoyé un lien à <adresse>. Cliquez dessus pour ouvrir votre espace. », « Renvoyer l'e-mail » avec délai de 60 s entre deux envois et confirmation « E-mail renvoyé. », « Modifier l'adresse » qui revient au formulaire rempli) ; `deja_inscrit` → message + lien vers la connexion ; `connecte` → `navigate('/')` ; `erreur` → le message.
- [ ] **Step 4:** `Login.jsx` : pied « Pas encore de compte ? Créer mon compte » (lien), hors connexion du portail client. Sur l'erreur « Email not confirmed » : message existant + bouton « Renvoyer l'e-mail de confirmation » (même service, même délai).
- [ ] **Step 5:** `AuthCallback.jsx` selon `retourDuLien` : `connecte` → `/` ; `confirme_ailleurs` → « Votre adresse est confirmée » + « Connectez-vous pour ouvrir votre espace. » + bouton « Se connecter » ; `lien_expire` → « Ce lien n'est plus valable » + « Connectez-vous : nous vous proposerons d'en recevoir un nouveau. » ; `lien_invalide` → « Ce lien n'a pas fonctionné » + « Se connecter ». Plus de message d'erreur brut en anglais. L'attente dit « Un instant… ».
- [ ] **Step 6:** `npm run lint`, `npx vite build`, `node scripts/audit-ui.mjs` (aucun total en hausse). Commit `feat(inscription) : page Créer mon compte, attente de confirmation, retour du lien`.

### Task 5 : L'encadré « Pour bien démarrer »

**Files:**
- Create: `src/shared/services/demarrage.service.js`, `src/shared/hooks/useDemarrage.js`
- Modify: `src/shared/hooks/cacheKeys.js`, `src/apps/artisan/pages/settings/DemarrageCard.jsx`, `src/apps/artisan/pages/Settings.jsx`, `src/apps/artisan/pages/Dashboard.jsx`

**Interfaces:**
- Consumes: `etapesDeDemarrage(settings, faits)`, `demarrageTermine(etapes)` (tâche 2) ; `useOrgSettings()`.
- Produces: `demarrageService.getEtat() → { data: { types_equipement, tarifs, equipe, clients } | null, error }` (`supabase.rpc('org_demarrage_etat')`) ; `demarrageKeys = { all: (orgId) => ['demarrage', orgId], etat: (orgId) => [...all(orgId), 'etat'] }` ; `useDemarrage() → { etapes, termine, pret }` (requête `enabled: !!orgId && isOrgAdmin`, `staleTime: 0` ; erreur ou chargement ⇒ `faits = null`) ; `<DemarrageCard />` sans propriété.

- [ ] **Step 1:** Service, clés, hook.
- [ ] **Step 2:** `DemarrageCard` : titre « Pour bien démarrer », compteur « n sur m » sur les étapes connues ; étape `fait: null` = pastille neutre, texte normal, mention `sr-only` « État inconnu » ; rien n'est rendu tant que les réglages ne sont pas lus (`pret`) ni quand `termine`. Bouton « Replier » / « Afficher » (`aria-expanded`), préférence `mdh-demarrage-replie:${userId}` ; replié = la ligne de titre et le compteur seuls. Il ne disparaît seul que complet.
- [ ] **Step 3:** `Settings.jsx` et `Dashboard.jsx` : `{isOrgAdmin && <DemarrageCard />}` ; sur l'accueil, juste sous l'en-tête, au-dessus des chiffres.
- [ ] **Step 4:** `npm run lint`, `npx vite build`, `npm run audit:dead-code`, `node scripts/audit-ui.mjs`. Commit `feat(demarrage) : encadré Pour bien démarrer sur l'accueil`.

### Task 6 : Une entreprise neuve n'a pas de `settings.modules`

**Files:**
- Create: `scripts/entreprise-neuve.test.mjs`
- Modify: `scripts/tests-audit-quality.txt`

Constat de lecture (13/12) : aucun fichier de `src/` ne lit `settings.modules` hors de `src/lib/modules.js` ; tout passe par `moduleActif`, qui retombe sur `parDefaut`. Le test fige ce constat sur les réglages exacts d'une entreprise neuve.

- [ ] **Step 1: Test.** Avec `NEUVE = { statut_commercial: 'essai', essai_depuis: '2026-12-13' }` :
  - `moduleActif(NEUVE, clé)` = `parDefaut` pour chaque entrée de `CATALOGUE` ; ouverts : `crm`, `entretiens`, `solaire`, `thermique` ; fermés, nommément : `communication`, `telephonie`, `ia`, `ia_service`, `webshop` ;
  - `modulesVisibles(NEUVE, { isOrgAdmin: true, can: () => true })`, `tuilesParametrage()`, `accueilSansCrm(NEUVE)`, `peutOuvrirParametres(NEUVE, …)` ne lèvent pas ; `accueilSansCrm` ne détourne pas de l'accueil ;
  - ne lèvent pas et rendent du neutre, sans nom d'entreprise réelle : `buildCompanyInfo(NEUVE)`, `buildDevisConfig(NEUVE)` (« Autre » seul actif), `getOrgHeadquarters(NEUVE)` (`null`), `etapesDeDemarrage(NEUVE, { … tous faux })` (aucune étape faite, pas d'étape `expediteur`) ;
  - garde-fou : aucune occurrence de `settings.modules` / `settings?.modules` dans `src/` hors `src/lib/modules.js` (parcours des fichiers).
- [ ] **Step 2:** Le jouer. Un échec est un défaut réel : le corriger s'il tient en quelques lignes dans le module fautif, sinon le noter au rapport (pas de refonte dans ce lot). Commit `test(socle) : une entreprise neuve sans settings.modules`.

Le parcours écran par écran se fait en tâche 7 : le test ne voit que les modules purs.

### Task 7 : Vérification dans le navigateur, documentation, rapport

- [ ] **Step 1: Sans compte** (serveur de développement du worktree, ordinateur puis téléphone 375 × 812) : `/login` (lien), `/creer-mon-compte` (chaque erreur de champ, focus, clavier, lecteur d'écran par l'arbre d'accessibilité, aucun débordement), `/auth/callback` sans paramètre, avec `?error_code=otp_expired`, avec `?code=inconnu`. Aucun envoi du formulaire valide : il créerait un compte.
- [ ] **Step 2: ARRÊT — demander à Eric le oui pour UN compte d'essai** (une adresse à lui, entreprise nommée « Démonstration essai ») créé depuis le serveur local sur la base réelle. Il laisse une entreprise en essai, visible dans Baikal au lot 3 ; elle ne peut pas être marquée `est_test` par l'application (clé réservée).
- [ ] **Step 3: Avec ce compte :** formulaire → attente → lien (même navigateur) → « Nous préparons votre espace » → accueil ; contrôle en base par comptage (une entreprise, un profil, une adhésion, une ressource planning de plus ; `settings` sans clé `modules`). Rechargement et second onglet : rien de plus. Puis chaque écran atteint par ce nouvel administrateur : accueil, clients, planning (un rendez-vous posé), pipeline, chantiers, devis, contrats, entretiens, SAV, territoire, solaire, thermique, Paramètres et chacune de ses tuiles ; `/mailing`, `/assistant`, `/webshop` doivent ramener à l'accueil. Relever toute erreur de console et tout écran qui plante ou s'ouvre à tort. L'encadré : chaque ligne mène au bon écran, se coche après le réglage, se replie. Même parcours sur téléphone pour l'inscription, l'accueil et l'encadré.
- [ ] **Step 4:** Les deux cas qui ne se jouent pas sans second compte (lien ouvert dans un autre navigateur ; adresse déjà inscrite) se jouent avec le même compte : ouvrir un nouveau lien de confirmation n'est plus possible une fois confirmé, donc `confirme_ailleurs` se vérifie par l'URL (`?code=` sans session) et `deja_inscrit` en resoumettant l'adresse du compte d'essai.
- [ ] **Step 5:** `CLAUDE.md` : compléter la puce « Création d'entreprise » (page, flux PKCE et lien ouvert ailleurs, où se décide la finalisation, les deux modules purs, l'encadré à deux endroits et son seul calcul). Ce plan reste dans `docs/superpowers/plans/`.
- [ ] **Step 6:** `npm run lint`, `npm run audit:quality`, `npx vite build`. Commit.
- [ ] **Step 7: Rapport court** : fait et prouvé, non prouvé, décisions prises, réglages Supabase relevés en tâche 0 — puis la question du push et de la mise en ligne. Le parcours sur app.arpet.ai avec un vrai compte ne se joue qu'après le oui d'Eric (skill `recette-navigateur`).

## Ce que ce lot ne fait pas

- Aucun réglage du projet Supabase n'est modifié (gabarit de l'e-mail, limites) : relevés, puis demandés à Eric.
- Pas de contrôle anti-robot (design : pas en V1).
- Pas de chemin pour un compte déjà existant sans profil (design : aucun en V1).
- Baikal, blocage d'une entreprise, noms : lots 3 et 4.

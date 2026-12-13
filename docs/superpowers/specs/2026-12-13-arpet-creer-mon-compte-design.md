# Arpet — « Créer mon compte » : l'artisan ouvre lui-même son entreprise

Document de conception — 2026-12-13. Statut : à valider par Eric.
Rangé hors dépôt : les deux dépôts concernés (`Ricou-IA/majordhome`, `Ricou-IA/Frontend-Baikal`)
sont publics. À recopier dans `docs/superpowers/specs/` du dépôt de l'application une fois le
lot 0 en production (il décrit un défaut de sécurité encore ouvert).

Vocabulaire : « l'application » = Arpet, ex-Majord'home (`C:\Dev\Frontend-Majordhome`, base
`ejqqqwudmizqisdkxohw`, schémas `core` et `majordhome`, `app_id = 'majordhome'`).
« Baikal » = la console (`C:\Dev\Frontend-Baikal`, base partagée `odspcxgafcqxjzrarsqf`).

## 1. Intention

Aujourd'hui une entreprise n'entre dans Arpet que par du SQL. Trois sont arrivées ainsi, deux
sont restées vides, une n'a toujours pas de planning. Eric veut que ce soit viable : un artisan
arrive sur app.arpet.ai, crée son compte, et travaille. Sans Eric, sans SQL.

Décisions d'Eric (13/12/2026) :
- le client est l'entreprise ; les utilisateurs appartiennent à une entreprise ;
- c'est **l'artisan lui-même** qui crée son entreprise ;
- **essai immédiat** : il entre dès son adresse e-mail confirmée, sans accord préalable ni paiement ;
- la page et le bouton s'appellent **« Créer mon compte »**.

## 2. Buts, hors périmètre, à ne surtout pas faire

Buts
1. Un artisan passe de « je ne connais pas Arpet » à « je pose un rendez-vous au planning » seul.
2. L'entreprise créée est complète côté base : rien de ce qui fait planter un écran ne manque.
3. Il sait ce qui lui reste à régler, et où.
4. Eric voit chaque entreprise arriver dans Baikal et peut la bloquer.
5. Le défaut de sécurité de `create_organization` / `update_organization` est fermé avant
   qu'une page publique n'attire du monde.

Hors périmètre (V1)
- Paiement, prix, fin d'essai automatique. L'essai n'a pas de date de fin ; Eric ferme à la main.
- Un compte dans plusieurs entreprises.
- Suppression complète d'une entreprise (cascade). Bloquer suffit.
- Tuiles de mesures du chapitre Comptes (`baikal_mesures`) : la liste d'abord.
- Création d'entreprise par Eric depuis Baikal (formulaire). Si besoin, il passe par la page
  publique comme tout le monde.
- L'ancien écran `/admin/organizations` de Baikal : il sert l'ancien ARPET sur la base
  partagée, on n'y touche pas.

À ne surtout pas faire
- Recopier les réglages de Mayer (ou d'une autre entreprise) dans la nouvelle. Défauts neutres
  de l'application uniquement.
- Créer quoi que ce soit en base avant la confirmation de l'adresse e-mail.
- Poser un automatisme (trigger) sur `auth.users` : la base porte les comptes d'autres produits.
- Ouvrir pendant l'essai un module qui coûte (e-mails et SMS, agent téléphonique, IA).
- Deux écrans qui annoncent deux nombres : l'état « ce qui reste à faire » est calculé à un
  seul endroit, dans la base.

## 3. Contraintes

- Base de production partagée avec Mayer : migrations additives, vérifiables seules.
- Règles du `CLAUDE.md` de l'application : toute fonction `SECURITY DEFINER` reçoit
  `REVOKE EXECUTE … FROM PUBLIC, anon` ; gardes en autorisation positive
  (`IF (autorisé) IS NOT TRUE THEN refuser`), `auth.uid()` NULL traité en premier ; droits
  vérifiés par `has_function_privilege`, jamais en relisant la migration ; toute valeur de
  configuration d'entreprise est éditable dans `/settings/*`.
- Double identité d'entreprise : `core.organizations.id` (clients, leads, contrats) et
  `majordhome.organizations.id` (planning, équipe). Les deux lignes doivent exister.
- `core.profiles` : aucun trigger `auth.users` ne le crée. Le trigger
  `trg_sync_profile_org_membership` pose l'adhésion à partir de `org_id`.
- Le schéma `majordhome` n'est pas exposé à l'API : tout passe par des fonctions `public`.
- La base compte des comptes sans profil (15 au 13/12) : comptes d'autres produits ou essais
  ratés. Ils ne doivent pas devenir des entreprises par accident.
- Modules : les défauts du catalogue (`supabase/functions/_shared/modules.js`, `parDefaut`)
  ouvrent déjà CRM, Entretiens & Contrats, Solaire, Thermique et ferment ce qui coûte. Une
  entreprise sans drapeau explicite a donc déjà le bon périmètre d'essai : ne rien écrire dans
  `settings.modules` à la création.
- Dépôts publics : aucune donnée ni structure de production dans un commit.
- Le checkout principal de l'application porte des modifications non commitées d'autres
  sessions : travailler dans un worktree.

## 4. Approches

A. **Inscription standard, création à la première connexion confirmée (retenue).** La page
   appelle `supabase.auth.signUp` (déjà câblé dans `auth.service.js`, redirection
   `/auth/callback`) avec le nom de l'entreprise en métadonnées. Après le clic de confirmation,
   l'application constate « connecté, e-mail confirmé, ni profil ni entreprise » et appelle une
   fonction unique qui crée tout dans une transaction. Rien n'existe en base avant la
   confirmation ; un échec ne laisse rien à moitié ; relancer ne double rien.
B. Tout créer à l'envoi du formulaire par une Edge Function en service_role. Écartée : remplit
   la base de production d'entreprises jamais confirmées, et ajoute une fonction publique à
   protéger.
C. Trigger sur `auth.users` à la confirmation. Écartée : touche les comptes de tous les
   produits qui partagent cette base.

Choix : A, fait par Claude (Eric a laissé le « comment »).

## 5. Le parcours

Artisan
1. `app.arpet.ai/creer-mon-compte` (lien depuis la page de connexion) : nom de l'entreprise,
   son nom, e-mail, mot de passe. Bouton « Créer mon compte ».
2. Écran « Vérifiez votre boîte e-mail ». Il clique le lien reçu.
3. Retour sur `/auth/callback` : écran bref « Nous préparons votre espace », puis l'accueil.
   Il est administrateur de son entreprise ; le planning fonctionne ; il y figure.
4. Encadré « Pour bien démarrer » sur l'accueil, visible de l'administrateur tant que tout
   n'est pas coché : coordonnées et SIRET, logo, adresse d'envoi des e-mails, types
   d'équipement, tarifs, inviter l'équipe, importer ses clients. Chaque ligne mène à l'écran
   `/settings/*` (ou à l'import) qui la règle et se coche d'après l'état réel de la base.
   Il peut replier l'encadré ; il ne disparaît seul que complet.

Eric, dans Baikal
- Site renommé « Arpet ». Onglet Comptes : une ligne par entreprise (nom, e-mail de
  l'administrateur, date d'arrivée, en essai ou cliente, active ou bloquée, dernière activité).
- Sur la fiche d'une entreprise : « Bloquer » / « Débloquer ».
- Modules : inchangé (ouvrir ce qui coûte à la demande).

## 6. Les lots

### Lot 0 — Sécurité (application, puis Baikal). Bloquant.

Constat lu au catalogue le 13/12 dans la base de l'application : `public.create_organization`
et `public.update_organization` sont exécutables par `anon` ; `core.*` de même nom ont l'ACL
par défaut (PUBLIC) ; leur garde `IF v_caller_role != 'super_admin'` est sautée quand
l'appelant n'a pas de profil. `delete_organization` est correctement gardée mais ouverte à
`anon`. Même forme de garde, ouvertes à `anon`, non lues une par une :
`core.get_admin_stats`, `core.get_invitations`, `core.get_pending_users`,
`core.update_user_role`. La base de Baikal porte les mêmes fonctions avec le même défaut.

À faire
- Migration dans le dépôt de l'application : `REVOKE EXECUTE … FROM PUBLIC, anon` sur les
  trois couples `public`/`core` ; garde positive dans `core.create_organization` et
  `core.update_organization` ; un refus lève une exception, il ne rend plus `{success:false}`.
- Lire les quatre autres fonctions et leurs enveloppes `public` éventuelles ; corriger celles
  qui ont le défaut, dans la même migration.
- Vérifier avant de révoquer `authenticated` qu'aucun écran de l'application n'appelle ces
  fonctions (au 03/09 : aucun appel à `create_organization` dans `src/`).
- Même correction dans le dépôt Baikal pour sa base (migration isolée, appliquée par
  `db query --linked -f` puis `migration repair`, jamais `db push`). Attention : la page
  `/admin/organizations` de Baikal appelle `create_organization` en `authenticated`
  super admin — elle doit continuer de marcher.

Fini quand : `has_function_privilege('anon', …)` = false sur toutes ; un appel anonyme réel
à `create_organization` et `update_organization` est refusé, dans les deux bases.

### Lot 1 — Créer l'entreprise d'un bloc (application, base)

Trois fonctions `public`, `SECURITY DEFINER`, `search_path` fixé.

`org_provisionner(p_core_org_id uuid)` — `service_role` seulement, idempotente. Pose ce qui
manque à une entreprise existante : la ligne `majordhome.organizations` (nom, slug,
`core_org_id`), et tout ce qu'un écran de l'application suppose présent pour une entreprise
neuve. La liste exacte est à établir par le constructeur en ouvrant chaque écran du socle
sous l'entreprise « Démonstration » (créée à la main le 13/12, elle a ses deux lignes et zéro
membre) : ce qui plante ou reste inutilisable sans donnée initiale entre dans la fonction, ce
qui s'affiche vide proprement n'y entre pas. Jamais de copie d'une autre entreprise.

`inscription_finaliser()` — `authenticated` seulement. Dans une transaction :
1. refuse si `auth.uid()` est NULL, si l'e-mail n'est pas confirmé
   (`auth.users.email_confirmed_at`), ou si le nom d'entreprise manque dans
   `raw_user_meta_data` ;
2. si le compte a déjà un profil : rend l'entreprise de ce profil s'il en a une (relance
   sans effet), refuse sinon — on ne transforme jamais un profil existant ;
3. refuse si le compte est un client du portail (même test que `getClientRecord`) ;
4. crée `core.organizations` (`app_id = 'majordhome'`, slug unique dérivé du nom,
   `settings` avec le seul marqueur d'essai), appelle `org_provisionner`, crée le profil
   (`app_role = 'org_admin'`, `org_id`, `app_id = 'majordhome'`), aligne l'adhésion
   (`org_admin`, `active`), pose la ressource planning (même logique que
   `team_member_ensure_for_user`) ;
5. rend l'identifiant de l'entreprise.
Une entreprise par compte, à vie de ce compte.

Le marqueur en métadonnées est posé par la page ; un utilisateur peut écrire ses propres
métadonnées, ce n'est donc pas une barrière. La barrière réelle est : e-mail confirmé +
aucun profil + pas client du portail. Un compte déjà existant sans profil (autre produit de
la base) n'a AUCUN chemin prévu en V1 (choix de Claude) : `signUp` sur une adresse déjà
inscrite ne pose pas les métadonnées, la page répond « Cette adresse a déjà un compte :
connectez-vous, ou écrivez-nous », et aucun écran ne lui demande un nom d'entreprise.

`org_demarrage_etat()` — administrateur de l'entreprise appelante. Lecture seule. Rend la
liste des postes de « Pour bien démarrer », chacun `fait` ou `a_faire`, calculés sur les
données réelles (clés de `settings`, lignes présentes). C'est la seule source de l'encadré.
Postes : identité (nom légal, SIRET, adresse, téléphone), logo, types d'équipement, tarifs
(au moins une zone et un tarif), équipe (plus d'un membre), clients (au moins un).
Un poste dont l'écran appartient à un module fermé n'est pas rendu (choix de Claude) :
l'adresse d'envoi des e-mails vit dans `/settings/communication`, module fermé pendant
l'essai, donc elle n'apparaît dans la liste que lorsque Eric ouvre ce module. Sans cela
l'encadré ne pourrait jamais se compléter.

Marqueurs sur `core.organizations.settings` (choix de Claude) :
- `statut_commercial` : `essai` ou `client`, toujours écrit explicitement, jamais déduit de
  l'absence d'un autre champ (recette 4 bis du contrat Comptes) ;
- `essai_depuis` (date, posé à la création) ;
- `est_test` (booléen, vrai pour « Démonstration »).
Ces trois clés sont réservées comme l'est déjà `modules` dans `org_update_settings`
(migration `20261130_1`) : l'administrateur d'une entreprise ne peut pas les réécrire. Le
trigger `organizations_garde_modules` surveille `settings` : le lire avant d'écrire.

Rattrapage : passer `org_provisionner` sur l'entreprise qui n'a pas sa ligne
`majordhome.organizations` (H&E) ; poser `est_test` sur « Démonstration » ; poser
`statut_commercial = 'client'` sur les entreprises réelles déjà là.

Fini quand : sur un compte de test confirmé, `inscription_finaliser()` rend une entreprise ;
un second appel rend la même ; `core_orgs_sans_ligne_mdh` = 0 ; un appel `anon` ou d'un
compte non confirmé est refusé.

### Lot 2 — La page et l'encadré (application, écrans)

- Route publique `/creer-mon-compte`, liée depuis la connexion. Messages d'erreur en clair
  (adresse déjà utilisée, mot de passe trop court).
- Écran d'attente de confirmation, avec « renvoyer l'e-mail ».
- `AuthContext` : après le chargement, si l'utilisateur est connecté, sans profil, sans
  entreprise, pas client du portail, et porte le nom d'entreprise en métadonnées → appeler
  `inscription_finaliser()` puis recharger. Un compte sans profil et sans ce marqueur garde
  le comportement actuel.
- Encadré « Pour bien démarrer » sur l'accueil, alimenté par `org_demarrage_etat()`.
- Textes : « Arpet », jamais « Majord'home ».

Réglages hors code, à vérifier dans le tableau de bord Supabase du projet, et à demander à
Eric s'ils manquent : confirmation d'e-mail obligatoire, adresse du site = app.arpet.ai,
`/auth/callback` autorisée, e-mail de confirmation au nom d'Arpet, limite d'inscriptions par
heure. Un contrôle anti-robot (Turnstile) est le premier ajout si des inscriptions abusives
apparaissent ; pas en V1.

Fini quand : parcours complet joué sur app.arpet.ai avec une vraie adresse, jusqu'à un
rendez-vous posé au planning ; build et lint sans nouveau défaut.

### Lot 3 — Les entreprises visibles dans Baikal (application ; aucun code Baikal pour la liste)

- Vue `baikal_comptes_pro` selon `docs/contrats/comptes-pro-v1.sql` (dépôt Baikal), une ligne
  par `core.organizations` d'`app_id = 'majordhome'` : `compte_id`, `raison_sociale`, `email`
  (celui du premier administrateur), `cree_le`, `actif` (`is_active`), `est_test`,
  `supprime_le` (toujours NULL : on ne supprime pas), `categorie` (`essai` ou `client`),
  `derniere_activite_le` (dernière connexion d'un membre). Pas de bloc crédits, argent ni
  abonnement. Passer la recette du contrat (§3), dont grant et policy `baikal_read` pour
  `baikal_reader` sur chaque table source.
- Actions de compte publiées dans le manifeste de `baikal-admin` (mécanique commune
  `_shared/actions-site.ts` côté Baikal, clé `compte_id`) : « Bloquer », « Débloquer »,
  « Passer cliente » (écrit `statut_commercial = 'client'`). Le manifeste rend aujourd'hui
  `actions` en liste de chaînes, que `normaliserManifeste` écarte : quand `compte_id` est
  fourni il faut rendre des objets `{id, libelle, …}` (icônes admises : send, refresh, coins,
  trash, mail, download, check, alert).
- Journaliser l'auteur demande une petite modification côté Baikal : `admin-comptes-pro`
  relaie `{action, paramètres, compte_id}` sans auteur ; y ajouter l'e-mail du jeton, comme
  le font Modules et Membres. « Aucun code Baikal » ne vaut que pour la liste.
- Bloquer : rien dans l'application ne lit `core.organizations.is_active` aujourd'hui (aucune
  occurrence dans `src/` ni dans les migrations). La garde est entièrement à construire.
  Exigence minimale : les membres d'une entreprise bloquée ne lisent ni n'écrivent plus ses
  données (garde en base, pas seulement à l'écran) et voient « Votre espace est suspendu ».
- **Décision d'Eric (13/12) : bloquer arrête tout.** Au-delà des membres, une entreprise
  bloquée n'envoie plus rien et ne coûte plus rien : e-mails et SMS automatiques, rappels de
  rendez-vous, campagnes en cours, agent téléphonique, appels à l'IA, synchronisations
  (Pennylane, agenda Google), et le portail de ses propres clients (connexion refusée avec un
  message neutre). Les formulaires et pages publics de l'entreprise (prise de rendez-vous,
  signature de devis ou de contrat, boutique) cessent de répondre.
  Méthode imposée : une seule fonction en base dit si une entreprise est active
  (`org_est_active(p_core_org_id)`), et chaque porte d'entrée la consulte — RLS / fonctions
  pour les membres et le portail, tête de boucle pour chaque cron et Edge Function qui
  parcourt les entreprises. Le constructeur dresse d'abord l'inventaire des portes (crons
  `pg_cron`, Edge Functions à `verify_jwt` off, fonctions `public` ouvertes à `anon`) et le
  joint au plan ; une porte oubliée est un défaut. Rien n'est effacé : débloquer rend tout.
  Ce lot est le plus gros des cinq ; il peut être livré en deux temps (membres et portail,
  puis automatismes) à condition que le bouton Bloquer n'apparaisse dans Baikal qu'une fois
  le second temps en production.

Fini quand : l'onglet Comptes du site liste les entreprises réelles, « Démonstration »
disparaît avec « Exclure tests », et une entreprise de test bloquée depuis Baikal ne peut
plus rien lire.

### Lot 4 — Noms (Baikal)

Migration du registre `config.apps` : `majordhome` → nom « Arpet », domaine `app.arpet.ai` ;
`arpet` → « ARPET (ancien assistant) » ; `categories_client` de `majordhome` =
essai / client. Identifiants techniques inchangés. Même libellé dans `config.apps` de la base
de l'application. Aucune désactivation de l'ancien site dans ce lot (`arpet` est le site par
défaut dans le code de Baikal).

## 7. Ordre et lieu

0 → 1 → 2 → 3 → 4. Les lots 0 à 3 se font dans le dépôt de l'application, dans un worktree ;
la part Baikal du lot 0 et le lot 4 dans le dépôt Baikal. Rien ne part en production sans le
oui d'Eric, lot par lot ; le lot 2 n'est pas mis en ligne avant le lot 0.

## 8. Laissé au constructeur

Noms exacts des fonctions et des fichiers, forme du slug, liste précise de ce que pose
`org_provisionner`, emplacement de l'encadré sur l'accueil, forme JSON des états, tests
(fonctions pures côté écran, essais SQL annulés côté base).

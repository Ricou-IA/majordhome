# Recette — « Créer mon compte » (Arpet, lot 2)

- **Adresse testée** : https://app.arpet.ai — commit `bf7bb2c8` (fusion du lot 2), en ligne depuis le 2026-12-13.
- **Comptes** : un compte NEUF créé par Eric avec une adresse à lui (c'est l'objet de la recette) ; son compte
  administrateur de Mayer pour comparer. Aucun compte créé par l'agent.
- **Légende** : `[x]` validé · `[!]` anomalie · `[-]` non testable ou écarté, avec la raison · `[ ]` à faire.
- Plan : `docs/superpowers/plans/2026-12-13-arpet-lot2-creer-entreprise.md` · design :
  `docs/superpowers/specs/2026-12-13-arpet-creer-mon-compte-design.md`.

## Déjà fait, vérifié le 2026-12-13 (lecture seule)

- Page servie : `https://app.arpet.ai/creer-mon-compte` répond 200, la route est dans le script en ligne.
- Migrations au registre : `20261220_1_gardes_socle_organisation`, `20261221_1` à `_5`.
- `inscription_finaliser`, `org_demarrage_etat`, `org_provisionner`, `create_organization` : fermées à `anon`.
- Réglages d'authentification du projet : confirmation de l'adresse obligatoire, inscription ouverte, adresse du
  site `https://app.arpet.ai`, retour autorisé `https://app.arpet.ai/**`, lien valable 1 heure, mot de passe de
  6 caractères au moins côté serveur (8 côté page), pas de captcha.
- État de départ : 4 entreprises (Mayer Energie, Cimaj, H&E, Démonstration — essai, marquée test) ; **aucun compte
  créé depuis le 13/12** : le parcours réel n'a jamais été joué. 15 comptes sans profil, aucun ne porte de nom
  d'entreprise (aucun ne sera transformé en entreprise).

## Anomalies et remarques relevées avant le premier test

- **R1 — Les e-mails de confirmation partent du service d'envoi par défaut de Supabase.** Aucun service d'envoi
  propre n'est réglé (`smtp_host` vide). Conséquences lues dans les réglages : **2 e-mails par heure pour tout le
  projet** ; expéditeur Supabase, pas Arpet ; et, d'après la documentation de Supabase, ce service n'écrit qu'aux
  adresses des membres de l'organisation Supabase — un artisan inconnu ne recevrait rien. À confirmer par C4.
  Correctif proposé : brancher Resend comme service d'envoi du projet (réglage Supabase, geste d'Eric).
- **R2 — L'e-mail de confirmation est le modèle par défaut, en anglais** (sujet « Confirm your email address »).
  Correctif proposé : modèle en français au nom d'Arpet (réglage Supabase).
- **R3 — Un compte d'essai non confirmé reste en base** (`demonstration@demo.fr`, 2026-12-13 21:59 UTC) : son
  e-mail est parti vers un domaine qui n'est pas à nous. À supprimer (geste serveur, sur accord d'Eric).
- **A2 — Le lien de confirmation ne connecte que dans le navigateur du formulaire** (Eric, 2026-12-13). Correctif
  proposé : lien à jeton vérifié par la page (`verifyOtp` sur le `token_hash` du modèle d'e-mail), qui ouvre la
  session dans n'importe quel navigateur. Va avec R1 et R2 (même modèle d'e-mail).
- **A3 — Modules d'une entreprise neuve** (Eric, 2026-12-13). Sans clé `modules`, elle reçoit les défauts du
  catalogue : CRM, Entretiens & Contrats, Solaire et Thermique ouverts ; Communication fermée (donc ni Mailing ni
  réglage des e-mails), comme Webshop, Climatisation, Fumisterie, Cédants, Prospection, GeoGrid, Meta Ads,
  Maintenance, DPE, IA. **Décision d'Eric, 2026-12-13 : « CRM pour commencer »** — une entreprise qui s'inscrit
  n'a que le CRM ; Entretiens, Solaire et Thermique fermés, le reste s'ouvre depuis Baikal. À corriger à la
  création (drapeaux posés par `inscription_finaliser`), sans toucher aux défauts des entreprises existantes.
- **A4 — Le nom commercial n'est pas repris de l'inscription** : l'entreprise s'appelle « Test » mais Réglages →
  Entreprise → Identité affiche « Nom commercial (obligatoire) » vide. Correctif proposé : `brand_name` posé avec
  le nom saisi, à la création.
- **A5 — Une étape de « Pour bien démarrer » doit s'ouvrir dans une fenêtre, pas quitter l'accueil** (Eric,
  2026-12-13 : « le retour arrière n'est pas intuitif et surtout plusieurs actions pointent sur la même page »).
  Constat : Identité et Logo mènent tous deux à Réglages → Entreprise, Métiers et Équipements à « Mon activité »,
  sans retour vers l'encadré. Correctif proposé : chaque étape ouvre un panneau sur l'accueil avec le formulaire
  existant de son seul sujet ; à l'enregistrement le panneau se ferme et l'étape se coche. Équipe et import des
  clients restent des pages (trop grandes), avec un retour vers l'accueil.
- **A1 — Pas de captcha sur une page publique d'inscription** : un robot peut créer des comptes et consommer les
  envois. À décider.

## Tests

- [ ] **C1. Le lien depuis la page de connexion.**
  Où : `https://app.arpet.ai/login`, navigation privée (aucune session).
  Saisir : cliquer « Créer mon compte » sous le formulaire.
  Attendu : page « Créer mon compte », sous-titre « Votre entreprise sur Arpet, en deux minutes. », quatre champs,
  lien « Déjà un compte ? Se connecter ». Ni logo ni nom de Mayer.
  Vérification : rien (affichage seul).

- [ ] **C2. Les erreurs du formulaire.**
  Où : `/creer-mon-compte`.
  Saisir : cliquer « Créer mon compte » formulaire vide ; puis entreprise « A », nom « B », adresse « toto », mot de
  passe « 1234567 ».
  Attendu : sous chaque champ « Indiquez le nom de votre entreprise. », « Indiquez votre nom. », « Cette adresse
  e-mail n'est pas valide. », « Au moins 8 caractères. » ; le curseur va au premier champ en erreur ; l'erreur
  disparaît dès que le champ devient valide ; rien n'est envoyé.
  Vérification : aucun compte créé (`auth.users` depuis le 13/12 = 0).

  _2026-12-13, premier essai d'Eric_ : inscription faite avec `demonstration@demo.fr` (entreprise « Demonstration »),
  écran « Vérifiez votre boîte e-mail » affiché comme attendu. En base : compte créé à 21:59 UTC, non confirmé,
  e-mail de confirmation noté envoyé, métadonnées présentes, aucun profil, toujours 4 entreprises. **Cette adresse
  n'est pas à Eric** : le lien ne peut pas être cliqué, C4 et C5 sont à refaire avec une adresse à lui. Le compte
  non confirmé reste en base, à retirer sur son accord (R3).

- [ ] **C3. Création du compte.**
  Où : `/creer-mon-compte`.
  Saisir : entreprise « Démonstration essai », ton nom, une adresse à toi qui n'a pas de compte Arpet, un mot de
  passe de 8 caractères au moins ; « Créer mon compte ».
  Attendu : bouton « Création… », puis « Vérifiez votre boîte e-mail », ton adresse affichée, « Renvoyer l'e-mail »
  et « Modifier l'adresse ».
  Vérification : une ligne `auth.users` non confirmée, métadonnées `entreprise_nom` et `full_name` ; aucun profil,
  aucune entreprise créée.

- [ ] **C4. L'e-mail de confirmation (R1, R2).**
  Où : ta boîte e-mail.
  Saisir : rien, attendre deux minutes ; regarder les indésirables.
  Attendu : un e-mail avec un lien de confirmation. Me dire : arrivé ou non, délai, expéditeur, langue, boîte
  de réception ou indésirables.
  Vérification : `auth.users.confirmation_sent_at` renseigné.

  _2026-12-13, Eric_ : e-mail reçu à 23:01 sur une adresse Gmail à lui (adresse « +essai »), en boîte de réception.
  Expéditeur « Supabase Auth », sujet et texte en anglais (« Confirm your email address »), pied « Opt out of these
  emails ». Eric : « on ne peut pas envoyer depuis notre service pour faire plus pro ? ». **R1 et R2 confirmées**
  pour l'expéditeur et la langue ; l'envoi à un inconnu reste non prouvé (l'adresse d'Eric peut être autorisée
  comme membre de l'organisation Supabase). Reste `[ ]` : _Partiel_, à refaire une fois l'envoi passé par Resend.

- [ ] **C5. Le lien, dans le même navigateur.**
  Où : l'e-mail, ouvert dans le navigateur qui a rempli le formulaire.
  Saisir : cliquer le lien.
  Attendu : « Nous préparons votre espace » (quelques secondes), puis l'accueil d'Arpet, connecté.
  Vérification : `auth.users` confirmé ; une entreprise « Démonstration essai » dans `core.organizations`
  (`statut_commercial = essai`) et sa ligne `majordhome.organizations` ; un profil ; une adhésion `org_admin`
  active ; une ressource planning.

- [ ] **C6. L'accueil d'une entreprise neuve.**
  Où : accueil, puis chaque entrée du menu.
  Saisir : ouvrir Clients, Planning, Pipeline, Entretiens, Réglages.
  Attendu : encadré « Pour bien démarrer » sous l'en-tête avec son compteur « n sur m » ; partout des écrans vides,
  aucune donnée, aucun nom ni logo de Mayer, aucune erreur rouge.
  Vérification : étapes attendues recalculées depuis les réglages de l'entreprise créée ; journaux du navigateur
  si une erreur s'affiche.

  _2026-12-13, Eric (capture de l'accueil)_ : « Bonjour, Test », encadré « Pour bien démarrer » sous l'en-tête,
  « 0 sur 9 », neuf étapes non cochées, bouton « Replier », quatre chiffres à 0. Recalcul : sans clé `modules`,
  CRM et Entretiens ouverts et Communication fermée donnent identité, coordonnées, logo, métiers, équipements,
  tarifs d'entretien, siège, équipe, clients = 9, toutes à faire sur des réglages vides. Conforme. Après A3 (CRM
  seul) l'étape « Tarifs d'entretien » disparaîtra : 8 étapes. Reste `[ ]` : _Partiel_, le tour des autres écrans
  (Planning, Clients, Leads, Devis, Chantiers) n'a pas été rapporté.

- [x] 2026-12-13 **C7. L'encadré dans les Réglages, et une étape qui se coche.**
  Où : Réglages (même encadré), puis l'étape « Adresse et téléphone ».
  Saisir : cliquer l'étape, remplir adresse, code postal, ville, téléphone, enregistrer, revenir à l'accueil.
  Attendu : le même compteur aux deux endroits ; l'étape passe à « fait », le compteur avance de un.
  Vérification : `core.organizations.settings` de l'entreprise porte les coordonnées.

  _2026-12-13, Eric_ : a rempli l'identité par la recherche dans l'annuaire (au lieu des coordonnées), enregistré,
  puis capture de l'accueil : « 1 sur 9 », « Identité de l'entreprise » cochée et barrée, « Adresse et téléphone »
  à faire. Vérifié en base : réglages de « Test » = nom commercial, raison sociale, SIRET, forme juridique, TVA,
  RCS, capital, signataire, adresse et code postal ; pas de téléphone (d'où l'étape Adresse à faire), pas de
  centre sur la carte. L'encadré en haut de Paramètres n'a pas été rapporté. Eric : ouvrir une fenêtre plutôt
  que la page → A5 (décision : un panneau par étape, Équipe et import des clients en pages).

- [ ] **C8. Déconnexion et reconnexion.**
  Où : menu du compte.
  Saisir : se déconnecter, se reconnecter avec l'adresse et le mot de passe du compte neuf.
  Attendu : retour à l'accueil de « Démonstration essai », sans repasser par « Nous préparons votre espace ».
  Vérification : toujours une seule entreprise de ce nom, un seul profil.

- [ ] **C9. Adresse déjà inscrite.**
  Où : `/creer-mon-compte`, navigation privée.
  Saisir : refaire l'inscription avec la même adresse.
  Attendu : « Cette adresse a déjà un compte. Connectez-vous, ou écrivez-nous. » avec le lien « Se connecter » ;
  aucun e-mail ne part.
  Vérification : pas de second compte, pas de seconde entreprise.

- [x] 2026-12-13 **C10. Étanchéité vue du compte neuf.**
  Où : Clients, recherche globale (Ctrl K).
  Saisir : chercher un nom de client de Mayer que tu connais.
  Attendu : aucun résultat.
  Vérification : comptage par table, en se mettant à la place du compte neuf, des lignes hors de son entreprise (0).

  _2026-12-13_ : vérifié par les données, à la place du compte neuf (rôle `authenticated`, son identité) :
  clients 0, leads 0, RDV 0, contrats 0, équipements 0, devis 0, chantiers 0, fournisseurs 0, journal des e-mails 0 ;
  organisations 1, profils 1, adhésions 1 (les siens). La recherche à l'écran n'a pas été jouée par Eric.

- [ ] **C11. Sur téléphone.**
  Où : `/creer-mon-compte` et l'accueil, sur ton téléphone.
  Saisir : ouvrir la page, toucher chaque champ ; se connecter avec le compte neuf.
  Attendu : pas de zoom à la saisie, bouton atteignable au-dessus du clavier, encadré lisible, barre du bas.
  Vérification : rien (affichage seul).

### Demandent une seconde adresse (à décider après C1 à C11)

- [ ] **C12. Connexion avant confirmation.** S'inscrire avec une seconde adresse, ne pas cliquer le lien, tenter de
  se connecter. Attendu : message de l'adresse non confirmée et bouton « Renvoyer l'e-mail de confirmation ».
- [ ] **C13. Lien ouvert dans un autre navigateur.** Ouvrir le lien de cette seconde adresse ailleurs. Attendu :
  « Votre adresse est confirmée », bouton « Se connecter » ; à la connexion, l'entreprise se crée.
  _2026-12-13, Eric (compte « +essai », entreprise « Test »)_ : le lien, ouvert depuis Gmail dans une autre
  fenêtre que la navigation privée du formulaire, mène à la connexion au lieu d'ouvrir l'espace. Eric : « il faut
  se connecter, peut-être on peut ajouter un token pour commencer directement l'onboarding ». En base : adresse
  confirmée à 22:01:52 UTC, code émis mais jamais échangé (`last_sign_in_at` vide), aucun profil, 4 entreprises.
  Conforme au lot tel qu'écrit, mais c'est le cas courant (formulaire sur l'ordinateur, e-mail sur le téléphone) :
  **A2 — le lien doit connecter dans n'importe quel navigateur.** Reste à jouer : la connexion, qui doit créer
  l'entreprise.
  _2026-12-13, suite_ : Eric s'est connecté et arrive dans l'espace « Test », rôle Admin. Vérifié en base :
  entreprise « Test » créée à 22:03:08 UTC (`statut_commercial = essai`, `essai_depuis = 2026-12-13`, aucune clé
  `modules`), sa ligne `majordhome.organizations`, 1 profil, 1 adhésion `org_admin` active, 1 ressource planning ;
  5 entreprises au total. **La création à la connexion est validée** ; l'écran « Votre adresse est confirmée » et
  « Nous préparons votre espace » n'ont pas été décrits par Eric. Eric : « ça m'a mis tous les modules j'ai
  l'impression » → A3. Sur sa capture, « Nom commercial (obligatoire) » est vide → A4.
- [ ] **C14. Lien expiré** (plus d'une heure). Attendu : message de lien expiré, sans page blanche.

Ces trois tests laissent une seconde entreprise d'essai et comptent dans la limite de 2 e-mails par heure (R1).

## Après la recette

Les entreprises d'essai créées ici restent en base (`statut_commercial = essai`). Les marquer « test » ou les
retirer est un geste serveur, à faire sur accord d'Eric.

## Corrections codées le 2026-12-13 (pas encore en production)

| | Correction | Où |
|---|---|---|
| A2 | Le lien de l'e-mail porte un jeton que la page vérifie : l'espace s'ouvre dans n'importe quel navigateur. L'ancien lien marche toujours. | `src/lib/inscription.js` (`jetonDuLien`, `issueDuJeton`), `src/pages/AuthCallback.jsx` |
| R2 | E-mail de confirmation en français, au nom d'Arpet, bouton « Ouvrir mon espace ». | `supabase/templates/confirmation.html`, `scripts/auth/poser-modele-confirmation.mjs` |
| A3 | Une entreprise qui s'inscrit n'a que le CRM (Entretiens, Solaire, Thermique fermés à la création). | migration `20261222_1` |
| A4 | Nom commercial repris de l'inscription. L'étape « Identité » n'est faite qu'avec raison sociale, SIRET et forme juridique (sinon elle naîtrait cochée). | migration `20261222_1`, `src/lib/organisation/demarrage.js` |
| A5 | Identité, Adresse et téléphone, Logo, Métiers, Équipements, Siège s'ouvrent dans une fenêtre sur l'accueil ; Équipe, Clients et Tarifs restent des pages, avec « Retour à Pour bien démarrer ». | `settings/demarrage/FenetreEtape.jsx`, `DemarrageCard.jsx`, `navigation/RetourDemarrage.jsx` |

Vérifié : tests des règles (32), lint, build. **Jamais vu dans un navigateur.** Reste hors code : R1 (service d'envoi
Resend, geste d'Eric et choix de l'adresse), R3 (retrait du compte demo.fr), A1 (captcha, à décider).

## Retest des corrections (après mise en production)

- [x] **C15 (A2, R2, R1).** 2026-12-14. Nouvelle inscription, e-mail ouvert dans un AUTRE navigateur que le formulaire. Attendu :
  e-mail en français, bouton « Ouvrir mon espace », puis « Nous préparons votre espace » et l'accueil, sans passer
  par la connexion. Vérification : `auth.users.last_sign_in_at` renseigné, entreprise créée.
  _2026-12-13, 23:45 (heure de Paris), Eric_ : inscription « Test2 » refusée, « Trop de demandes en ce moment.
  Réessayez dans une heure. ». En base : aucun compte créé. Cause : **R1 vécue** — les deux e-mails de l'heure
  (22:59 et 23:01) ont épuisé la limite du service d'envoi par défaut. Le message affiché est le bon. À rejouer
  après 00:01, ou une fois Resend branché.
  _2026-12-14, 00:21, Eric_ : Resend branché (expéditeur `Arpet <noreply@arpet.ai>`, limite relue à 30 par heure).
  E-mail reçu de « Arpet », en français, bon objet ; après le clic : « c'est good ». En base : compte `+essai2` créé
  à 23:21:31 UTC, confirmé et connecté à 23:22:03 (même seconde : le lien ouvre la session), entreprise « Confer »
  créée à 23:22:50, un membre `org_admin` actif. **R1 et R2 réglées.** Remarque : dans la messagerie d'Eric (thème
  sombre), « Ouvrir mon espace » s'affiche comme un texte surligné, pas comme un bouton.
  **R4 (ouverte)** — Eric avait une session Mayer ouverte dans le navigateur où il a cliqué : « j'étais connecté avec
  Mayer donc ça n'a pas fonctionné, mais après une déco c'est ok ». Le jeton a bien ouvert la session du nouveau
  compte (23:22:03), mais l'écran a gardé le profil et l'entreprise déjà chargés : `reloadIfNeeded` de
  `AuthContext.jsx` ne recharge que s'ils manquent, pas quand l'utilisateur change. L'entreprise n'a été créée
  qu'après déconnexion et reconnexion (23:22:50). Les données restent protégées (le jeton est celui du nouveau
  compte), c'est l'affichage qui est faux. **Corrigé le 2026-12-14** : quand un autre utilisateur prend la session,
  la page est rechargée à l'accueil (`identiteChange`, `AuthContext.jsx`). Retest : C19.
- [x] **C20 (bouton de l'e-mail).** 2026-12-14, Eric : « le mail est pas mal, on valide pour l'instant, on changera
  plus tard avec la DA du site ». Capture : bouton cuivre plein, carte centrée, thème sombre. Modèle refait en tableaux le 2026-12-14 (bouton = cellule colorée), reposé dans
  Supabase et relu. À voir sur le prochain e-mail de confirmation (celui de C19) : « Ouvrir mon espace » est un
  vrai bouton cuivre, y compris dans la messagerie d'Eric en thème sombre.
- [x] **C19 (R4).** 2026-12-14, Eric : « ça ouvre bien une nouvelle page alors que j'étais connecté ». En base : compte
  `+essai3` confirmé et connecté à 08:55:57 UTC, entreprise « test3 » créée à 08:55:58 (une seconde après, contre
  47 s et une déconnexion à C15), `org_admin` actif. **R4 réglée.** Connecté à Mayer dans un navigateur, y ouvrir le lien de confirmation d'une NOUVELLE
  inscription. Attendu : la page se recharge et arrive sur l'espace de la nouvelle entreprise, sans déconnexion
  manuelle. Vérification : entreprise créée dans la minute qui suit `last_sign_in_at`.
- [x] **C16 (A3, A4).** 2026-12-14. Capture de la fenêtre « Identité de l'entreprise » : nom commercial « test3 »
  déjà rempli, le reste vide. _Capture de l'accueil de « test3 »_ : menu sans Contrats, Entretiens, SAV ni Études ;
  encadré « 0 sur 8 » sans « Tarifs d'entretien » ; `modules` et `brand_name` conformes en base. Reste : Paramètres →
  Entreprise, nom commercial déjà rempli. _Partiel, 2026-12-14_ : en base, `modules` ferme entretiens, solaire et thermique,
  `brand_name` = « Confer ». Reste à voir à l'écran. Sur ce compte neuf. Attendu : menu sans Contrats, Entretiens, SAV ni Études ; encadré
  « 0 sur 8 » sans « Tarifs d'entretien » ; Paramètres → Entreprise : nom commercial déjà rempli.
  Vérification : `settings.modules` et `settings.brand_name` de l'entreprise.
- **A6 (2026-12-14, Eric, sur la fenêtre « Identité de l'entreprise »)** : le bloc « Études solaires HésiaSun » (clé
  d'API à coller) n'a rien à faire là, « ça complique trop ». **Corrigé** : il devient l'onglet « HésiaSun » de
  Paramètres → Solaire, visible seulement si le module Solaire est ouvert. Retest : C21.
- [ ] **C21 (A6).** Sur « test3 » : la fenêtre « Identité de l'entreprise » s'arrête au signataire, plus de bloc
  HésiaSun. Sur Mayer : Paramètres → Solaire → onglet « HésiaSun » montre la liaison telle qu'elle était.
- [ ] **C17 (A5).** Cliquer « Logo », puis « Adresse et téléphone ». Attendu : une fenêtre sur l'accueil avec le
  seul formulaire ; à l'enregistrement elle se ferme et l'étape se coche ; fermer avec une saisie demande
  « Abandonner les modifications ? ». « Votre équipe » ouvre la page, avec le retour vers l'accueil.
- [ ] **C18 (A2).** Recliquer le lien déjà utilisé. Attendu : « Ce lien n'est plus valable », bouton « Se connecter ».

## Mise en production des corrections, 2026-12-13 (sur le oui d'Eric, enchaînée)

- **Migration `20261222_1`** : essai annulé réussi (`scripts/inscription/essai-en-prod.mjs` : entreprise créée avec le
  CRM seul et son nom commercial, second appel sans création, état d'avant retrouvé), puis appliquée et inscrite au
  registre. Vérifié : la fonction porte le nom commercial et les trois fermetures, fermée à `anon`, ouverte à
  `authenticated` ; les entreprises existantes n'ont pas bougé.
- **Site** : commits `27bc30e5` et `6963da04` poussés, nouveau script servi sur `app.arpet.ai`, il sait lire le jeton.
- **Modèle d'e-mail** : objet et modèle posés dans les réglages du projet, relus identiques.
- **R3** : compte `demonstration@demo.fr` supprimé (jamais confirmé, rien de rattaché). Reste un seul compte créé
  depuis le 13/12 : celui d'Eric (« +essai », entreprise « Test »).
- **Non fait** : R1 (envoi par Resend : choix de l'adresse et geste d'Eric dans Supabase), A1 (captcha), retrait de
  l'entreprise « Test » (créée avant la migration : elle garde Entretiens, Solaire et Thermique ouverts).

### Domaines d'envoi, nuit du 2026-12-13 au 14

- **`arpet.ai`** créé chez Resend (Irlande), quatre enregistrements posés chez Hostinger (`send`, `rsend`, clé DKIM,
  `_dmarc` à `p=none`), **vérifié**. Sert aux e-mails d'Arpet lui-même : confirmation de compte (R1), adresse prévue
  `bonjour@arpet.ai`. L'enregistrement de réception proposé par Resend n'est pas posé (la messagerie Google de
  `arpet.ai` reste seule à recevoir).
- **`mail.arpet.ai`** créé de même (trois enregistrements, le `_dmarc` du domaine le couvre), **vérifié**. C'est la
  nouvelle adresse commune de la plateforme : secret `MDH_PLATFORM_FROM_EMAIL` = `Arpet <envoi@mail.arpet.ai>`, posé
  le 2026-12-13 à 23:13 UTC. **Aucun envoi réel essayé depuis.**
- Forfait Resend : 10 domaines. Pour faire la place, Eric a supprimé `envoi.confer-sas.fr` (l'ancienne adresse
  commune : entre sa suppression et la pose du nouveau secret, un e-mail individuel d'une entreprise sans domaine
  était refusé) puis `cimaj.com` (en échec, à recréer le jour où Cimaj envoie depuis son domaine).
- **Reste, geste d'Eric** : clé Resend limitée à `arpet.ai`, collée dans le réglage SMTP de Supabase. Puis C15.

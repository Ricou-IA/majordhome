# Étape 4 — inventaire des « Majord'home » visibles (2026-12-13)

Relevé sur `origin/main` (commit `20400192`) et sur la base de production, en lecture seule. **Rien n'est modifié.**
À relire par Eric avant tout changement.

## A. Écrans de l'application (51 textes, 34 fichiers)

| # | Où | Avant | Après proposé |
|---|---|---|---|
| 1 | Onglet du navigateur (`index.html`) | Majord'home - Artisan | Arpet |
| 2 | Description de la page (`index.html`) | Majord'home - Gestion clients, planning et interventions pour artisans | Arpet — clients, planning, devis, entretiens et SAV pour les artisans du bâtiment |
| 3 | Connexion, grand titre (`Login.jsx:102`) | Majord'home | Arpet |
| 4 | Connexion, titre sur téléphone (`Login.jsx:117`) | Majord'home | Arpet |
| 5 | Menu latéral, nom en haut (`BarreLaterale.jsx:95`) | Majord'home | Arpet |
| 6 | Menu latéral replié, infobulle sans nom d'entreprise (`BarreLaterale.jsx:90`) | Majord'home | Arpet |
| 7 | Bandeau du téléphone sans nom d'entreprise (`AppLayout.jsx:295`) | Majord'home | Arpet |
| 8 | Réglages, tuile Plan comptable (`modules.js:33`) | Les comptes de vente Pennylane utilisables dans Majord'home | … utilisables dans Arpet |
| 9 | Réglages → Plan comptable, en-tête (`PlanComptableSettings.jsx:12`) | Les comptes de vente Pennylane que Majord'home a le droit d'utiliser… | … qu'Arpet a le droit d'utiliser… |
| 10 | Plan comptable, onglet (`PlanComptableTab.jsx:100`) | … les comptes de vente que Majord'home peut utiliser. | … qu'Arpet peut utiliser. |
| 11 | Réglages → Facturation, en-tête (`PennylaneSettings.jsx:24`) | Les factures émises par Majord'home (…) | Les factures émises par Arpet (…) |
| 12 | Facturation, choix du mode (`FacturationTab.jsx:311`) | Émise par Majord'home — numéro, PDF et avoir Majord'home, comptabilisée dans Pennylane | Émise par Arpet — numéro, PDF et avoir Arpet, comptabilisée dans Pennylane |
| 13 | Facturation, aide (`FacturationTab.jsx:315`) | … Émise par Majord'home : | … Émise par Arpet : |
| 14 | Facturation, aide (`FacturationTab.jsx:316`) | Majord'home numérote (…) | Arpet numérote (…) |
| 15 | Articles, titre de page (`ArticlesPage.jsx:71`) | Articles Majord'home | Articles |
| 16 | Harmonisation, en-tête (`HarmonisationPage.jsx:126`) | … les fusionner en un seul article Majord'home. | … en un seul article. |
| 17 | Harmonisation, lien (`HarmonisationPage.jsx:129`) | Articles Majord'home | Articles |
| 18 | Fiche article, surtitre (`ArticleDrawer.jsx:106`) | Article Majord'home | Article |
| 19 | Fiche article, confirmation (`ArticleDrawer.jsx:91`) | Détacher cette ligne fournisseur ? Elle recevra son propre article Majord'home. | … Elle recevra son propre article. |
| 20 | Ligne fournisseur (`ProductDetailDrawer.jsx:276`) | … sont portés par l'article Majord'home (ce que voit le client) | … portés par l'article (ce que voit le client) |
| 21 | Fournisseur (`SupplierManagement.jsx:303`) | … se corrigent sur l'article Majord'home (ce que voit le client)… | … se corrigent sur l'article (…) |
| 22 | Ligne fournisseur, bloc (`ProductArticleBlock.jsx:27`) | Article Majord'home | Article |
| 23 | Ligne fournisseur, bouton (`ProductArticleBlock.jsx:36`) | Créer l'article Majord'home | Créer l'article |
| 24 | Ligne fournisseur, message (`ProductArticleBlock.jsx:21`) | Article Majord'home créé : la ligne est proposable au devis | Article créé : la ligne est proposable au devis |
| 25 | Ligne fournisseur, photo (`ProductImageSection.jsx:88`) | Photo de l'article Majord'home, partagée par tous ses fournisseurs… | Photo de l'article, partagée par tous ses fournisseurs… |
| 26 | Import d'une offre, message (`ImportOffreCatalogueModal.jsx:106`) | Articles Majord'home : N créé(s), N rattaché(s)… | Articles : N créé(s), N rattaché(s)… |
| 27 | Devis, nouvel article (`DevisCreateArticleForm.jsx:43`) | Nouvel article Majord'home | Nouvel article |
| 28 | Import d'articles, colonne (`ApercuSections.jsx:81`) | Dans Majord'home | Dans Arpet |
| 29 | Fiche client → Devis et factures, titre (`TabDevisFactures.jsx:88`) | Devis Majord'home | Devis Arpet |
| 30 | Fiche client, liste vide (`TabDevisFactures.jsx:45`) | Aucun devis fait dans Majord'home pour ce client. | Aucun devis fait dans Arpet pour ce client. |
| 31 | Page Devis, liste vide (`Devis.jsx:142`) | Aucun devis fait dans Majord'home pour l'instant | Aucun devis fait dans Arpet pour l'instant |
| 32 | Doublons de clients Pennylane (`PennylaneDoublonsClients.jsx:41`) | … liée à Majord'home ; la ligne disparaît… | … liée à Arpet ; … |
| 33 | Rattacher un devis, infobulle (`AttachQuoteToLeadModal.jsx:171`) | Lead du client Majord'home déjà ponté à ce client Pennylane | Lead du client Arpet déjà ponté à ce client Pennylane |
| 34 | Fiche lead, recherche de client (`LeadFormSections.jsx:215`) | Aucun client trouvé (Majord'home + Pennylane) | Aucun client trouvé (Arpet + Pennylane) |
| 35 | Métré de fumisterie (`BoutonFicheChantier.jsx:52`) | Le plan du conduit est joint au PDF Majord'home (…) | … joint au PDF Arpet (…) |
| 36 | Facturer un entretien (`FacturerEntretienDialog.jsx:333`) | … — Majord'home attribue le numéro (…) | … — Arpet attribue le numéro (…) |
| 37 | Facturer un SAV (`FacturerSavDialog.jsx:142`) | Aucun devis Majord'home sur cette demande : renseignez les lignes. | Aucun devis Arpet sur cette demande : … |
| 38 | Profil, Google Agenda (`Profile.jsx:147`) | … pour voir vos RDV Majord'home directement dans Google Calendar. | … pour voir vos RDV directement dans Google Calendar. |
| 39 | Journal de planification (`PlanificationJournal.jsx:21`) | Organisation sans module Majord'home | Organisation inconnue d'Arpet |
| 40 | Borne d'atelier (`BorneTab.jsx:83`) | … contactez le support Majord'home. | … contactez le support Arpet. |
| 41 | E-mail du soir (`DigestTab.jsx:70`) | … si l'expéditeur de la plateforme Majord'home est configuré | … de la plateforme Arpet … |
| 42 | Logo de l'entreprise (`LogoUpload.jsx:87`) | Téléversez-le ici pour le tenir dans Majord'home. | … pour le tenir dans Arpet. |
| 43 | Liaison HésiaSun, erreur (`LiaisonHesiasun.jsx:71`) | … n'a pas pu être enregistrée dans Majord'home. | … dans Arpet. |
| 44 | Liaison HésiaSun, message (`LiaisonHesiasun.jsx:74`) | Identité de HésiaSun reprise ; Majord'home en est maintenant la source | … ; Arpet en est maintenant la source |
| 45 | Liaison HésiaSun, colonne (`LiaisonHesiasun.jsx:159`) | Majord'home | Arpet |
| 46 | Liaison HésiaSun, message (`LiaisonHesiasun.jsx:182`) | Identité envoyée à HésiaSun ; Majord'home en est maintenant la source | … ; Arpet … |
| 47 | Liaison HésiaSun, bouton (`LiaisonHesiasun.jsx:186`) | Garder celle de Majord'home | Garder celle d'Arpet |
| 48 | Liaison HésiaSun, avertissement (`useLiaisonHesiasun.js:41`) | Enregistré dans Majord'home ; HésiaSun n'a pas reçu la mise à jour. | Enregistré dans Arpet ; … |
| 49 | Liaison HésiaSun, erreur de logo (`liaisonHesiasun.js:37`) | Le logo n'a pas pu être relu dans Majord'home. | … dans Arpet. |

Choix de rédaction : pour les **articles** (lignes 15 à 27), je propose de retirer le nom plutôt que d'écrire « article Arpet » :
il n'existe qu'une sorte d'article face à la « ligne fournisseur », le nom n'apportait rien. Dis-moi si tu préfères « article Arpet ».

## B. Textes produits côté serveur

| # | Où | Avant | Après proposé | Suite |
|---|---|---|---|---|
| 50 | E-mail de campagne sans nom d'expéditeur (`mailing-send/index.ts:235`) | Majord'home | Arpet | redéployer `mailing-send` |
| 51 | Nom transmis à MonsieurDPE quand l'entreprise n'a pas de nom (`dpe-lien/index.ts:216`) | Organisation Majord'home | Organisation Arpet | redéployer `dpe-lien` |
| 52 | Fiche client envoyée au modèle (« Demander à la documentation », `contexteClient.js:146`) | Devis Majord'home | Devis Arpet | sync + redéployer `documents-repondre` |
| 53 | Note de l'assistant IA (`notesBase.js:20`) | Les devis de toutes origines (Majord'home et Pennylane)… ceux de Majord'home | … (Arpet et Pennylane)… ceux d'Arpet | sync + redéployer `assistant-base` |
| 54 | Carte de la base lue par l'assistant (`carteBase.js:2372`) | un devis Majord'home envoyé à Pennylane compte une fois | un devis Arpet envoyé… | le texte vient du commentaire de la vue en base : une migration, puis carte régénérée |
| 55 | Copie de la tuile Plan comptable (`_shared/modules.js`) | (copie de la ligne 8) | suit la ligne 8 | sync + redéployer `baikal-admin` |

Les textes 52 à 54 ne sont lus que par le modèle, mais il peut les répéter dans une réponse.

## C. À décider avant de toucher

| # | Sujet | Constat | Proposition |
|---|---|---|---|
| C1 | Icônes | `index.html` appelle `/favicon.svg`, qui n'existe pas dans le dépôt. Aucune icône d'application. | Tu fournis `favicon.svg`, `apple-touch-icon.png` (180 px), icônes 192 et 512 px. Sans elles, je change les textes et je laisse l'icône pour plus tard. |
| C2 | `noindex` dans la page | Aujourd'hui posé par en-tête sur `app.arpet.ai` seulement. | Ajouter aussi la balise dans `index.html` (vaut pour les deux adresses). |
| C3 | Portail client | `ClientDashboard.jsx`, `ClientChangePassword.jsx`, `ClientContrat.jsx` : logo Mayer embarqué et « Mayer Energie » en dur (4 textes). Le logo de Mayer est bien renseigné dans ses réglages (adresse sur son site). | Passer par les réglages de l'entreprise. CLAUDE.md dit pourtant « portail en attente, laissé au logo Mayer » : je le fais maintenant, ou on le laisse ? |
| C4 | Application vocale | `public/voice/manifest.webmanifest` : « Mayer — Compte-rendu vocal », « Mayer Voice ». | Ne rien changer sans ton accord. Variante neutre possible : « Compte-rendu vocal ». |
| C5 | Signature des robots de relevé | Les relevés de catalogues se présentent aux sites des marchands sous « Majordhome-catalogue/1.0 (+Majord'home; releve de pieces detachees avec l'accord du marchand) » (4 endroits). | Laisser : c'est le nom sous lequel les marchands ont donné leur accord et nous reconnaissent dans leurs journaux. À changer seulement en les prévenant. |

## D. En base de production

Recherche dans les réglages des entreprises, les campagnes et segments d'e-mail, les sources, statuts, profils et modèles de devis.

| Où | Constat | Suite |
|---|---|---|
| Campagnes, segments, sources, statuts, profils, modèles de devis | Aucune mention. | Rien à faire. |
| Mayer, réglage `portal_url` | Vaut `https://majordhome.vercel.app` ; lu par l'invitation au portail client. | Étape 5 (bascule d'adresse), pas maintenant. |
| Cimaj, réglages Devis | Un fichier joint s'appelle « CGV majord'home.pdf » : c'est le nom du fichier que Cimaj a déposé. | Donnée de l'entreprise : on n'y touche pas. |

## E. Ce qui ne bouge pas

Schéma `majordhome`, vues `majordhome_*`, RPC, `getMajordhomeOrgId`, composant `DevisMajordhome`, `app_id`, `MDH_*`,
`majordhome-auth-v2`, `x-app-name`, classes `mdh-*`, `source: 'majordhome'`, migrations, scripts, commentaires de code,
et un message de journal technique (`suppliers.service.js:667`) que personne ne lit à l'écran.
Les adresses `https://majordhome.vercel.app` de repli dans le code (6 endroits) relèvent de l'étape 5.

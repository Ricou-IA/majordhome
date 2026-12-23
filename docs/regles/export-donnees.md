# Export des données d'une entreprise

Promesse des conditions de vente (articles 12 et 13, annexe 2) : à tout moment, et pendant six mois après la fermeture de l'accès, l'entreprise demande une copie de ses données à contact@arpet.ai. Remise sans frais, sous 30 jours.

## Règles
- **Outil lancé par nous, sans bouton dans Arpet** : la promesse porte sur une demande, elle couvre aussi un accès fermé, et un bouton laisserait un compte administrateur volé emporter toute la base en un clic.
- **Chaque table de `core` et `majordhome` est classée** dans `scripts/export-entreprise/classement.mjs` : exportée, ou exclue avec son motif. Une table nouvelle et non classée arrête l'export. **Toute migration qui crée une table l'y ajoute.**
- **Lecture seule** : le SQL passe par le compte Postgres en lecture seule de l'API d'administration, par pages, une requête par seconde environ.
- **Toute table est filtrée sur l'entreprise** (`porteeSql`), directement ou par sa table parente. Deux exceptions, des listes de libellés : `statuses` et les origines communes de `sources`.
- Une colonne ou un réglage dont le nom désigne une clé ne sort jamais (`estSecret`) : jeton, secret, mot de passe, empreinte.
- Un fichier du stockage n'est pris que sous le dossier de l'entreprise. `documents-communs` ne sort jamais.
- **Code 1 ou « COPIE INCOMPLÈTE » : ne pas remettre.** Relancer la même commande : les fichiers déjà copiés sont gardés, les données relues.
- Jamais de sortie dans le dépôt : ce sont des données personnelles.

## Répondre à une demande
1. Vérifier que la demande vient d'un administrateur de l'entreprise, à l'adresse de son compte.
2. Lancer la copie, avec l'identifiant `core.organizations.id` :
```bash
node scripts/export-entreprise/exporter.mjs --org <identifiant>
```
3. Le ZIP arrive dans `Documents/Exports Arpet`. Ouvrir `LISEZ-MOI.txt` et un classeur.
4. Remettre par un lien privé et temporaire, à l'administrateur seulement. Supprimer ensuite notre copie.

`--sans-fichiers` : données seules. `--sans-zip` : laisse le dossier ouvert. `--sortie <dossier>` : autre emplacement. `--controle` : vérifie seulement que toutes les tables sont classées.

## Contenu
Un dossier par rubrique de l'annexe 2, avec un classeur Excel et un CSV par type de donnée (UTF-8, virgule), les signatures en images, les photos et documents d'origine, `contenu.csv` (nombre de lignes), `structure.csv` (colonnes et types), `fichiers.csv` (correspondance avec les chemins des données). Le journal est en CSV seulement.

Non compris : clés d'accès, règles de calcul (fumisterie), traces techniques, catalogues et documents communs, abonnement à Arpet.

## Essais
`scripts/export-entreprise/regles.test.mjs` (règles pures). Le classement se compare à la vraie base par `--controle` : à lancer après une migration qui crée une table.

## Limites connues
- Une base en cours d'usage : une ligne saisie pendant la copie peut y être ou non. Une ligne supprimée pendant la copie peut la faire déclarer incomplète : relancer.
- Les textes de la documentation déposée par l'entreprise sont remis comme fichiers d'origine, sans leur découpage.
- Les noms de colonnes sont ceux de la base, en anglais.
- Une mise en veille de l’ordinateur suspend la copie, qui reprend au réveil.
- 17 demandes d’aides (2026-03-31 → 2026-12-03) portent un identifiant d’entreprise inexistant (`975c5a7a-0000-…`), valeur par défaut de `aide_requests.org_id` que `create_aide_request` ne remplace pas. Elles ne sortent dans aucune copie ; la demande créée en même temps dans le pipeline, elle, sort.

## État
Essayé en production le 2026-12-23, en lecture seule : Démonstration (397 lignes, 4 fichiers), Mayer sans les fichiers (200 486 lignes, moins de 4 min), Cimaj complet (173 307 lignes, 1 006 fichiers, ZIP de 738 Mo, moins de 5 min). Nombre de lignes conforme, archive relue, aucune donnée d’une autre entreprise. Aucune remise réelle à un client.

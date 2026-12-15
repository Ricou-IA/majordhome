# Cadre pour l'interface et la commercialisation

État mesuré le 2026-12-16, sur le code et la base de production. À mettre à jour quand une ligne tombe.

## Ce qui est sain
- `npm run audit:quality` et le build passent : zéro avertissement ESLint, aucun fichier orphelin.
- Duplication : 34 blocs, 0,27 % du code (jscpd, 12 lignes au moins) avant la passe du 2026-12-16, qui a retiré les plus gros.
- Les règles métier sont dans `src/lib/`, testées ; l'interface a sa boîte commune (`src/components/ui/`).

## Avant d'améliorer un écran
1. Lire la fiche du module et `docs/regles/conventions-qualite.md`.
2. Si l'écran est dans la liste ci-dessous, le découper **d'abord**, dans un commit à part et sans changer son comportement. L'amélioration vient ensuite.
3. Prendre les pièces de la boîte commune ; une pièce qui manque s'y ajoute une fois.
4. Après une baisse de `scripts/audit-ui.mjs`, figer le nouveau total (`--update`).

## Écrans encore trop gros
Ce sont des composants d'un seul tenant : les découper demande d'extraire leur état dans des hooks, donc de les essayer à l'écran. À faire quand on reprend l'écran, pas à l'aveugle. Chemins sous `src/apps/artisan/`.

| Écran | Fichier | Lignes |
|---|---|---|
| Fiche SAV / entretien | `components/entretiens/EntretienSAVModal.jsx` | 1205 |
| Rendez-vous | `components/planning/EventModal.jsx` | 910 |
| Fiche lead | `components/pipeline/LeadModal.jsx` | 776 |
| Certificat | `components/certificat/CertificatWizard.jsx` | 749 |
| Intervention | `pages/InterventionDetail.jsx` | 720 |
| Assistant de créneaux | `components/planning/scheduling/SchedulingAssistant.jsx` | 700 |
| Kanban des leads | `components/pipeline/LeadKanban.jsx` | 690 |
| Fiche client | `pages/ClientDetail.jsx` | 604 |

Quinze autres fichiers ont entre 500 et 645 lignes (`routes.jsx`, 756, n'est qu'une liste). Services au-delà de 700 lignes : `pennylane` (1854), `sav` (1374), `appointments`, `leads`, `suppliers`, `entretiens`, `clients`, `devis`, `geocoding` ; ils ne gênent pas l'interface.

Compteurs d'interface : 97 textes trop petits, 649 couleurs en dur, 65 emojis (ceux des équipements sont voulus).

## Avant de vendre à une entreprise inconnue
1. **Démarrage d'une entreprise** : identité, logo, siège, adresse d'expédition, types d'équipement, commerciaux et types de projet se règlent écran par écran ; pas d'écran pour créer ses sources de lead (`docs/regles/ouverture-cimaj.md`).
2. **Restes propres à Mayer en base** : `recevoir_lead_conseil_solaire` porte l'organisation de Mayer en dur ; `assign_commercial_by_postal_code` répartit selon les zones Gaillac et Pechbonnieu.
3. **Fonctions ouvertes sans connexion** : 57 fonctions `SECURITY DEFINER` de `public`, dont une part sert le site vitrine et les autres applications de l'instance. Les écritures sur les membres, invitations et projets refusent un appel sans session (lu le 2026-12-16). À examiner une à une, et à fermer si rien ne les appelle : `meta_ads_backfill_campaign_budgets`, `mailing_apply_unsubscribe`, `mailing_logs_increment_open` et `_click`, `assign_commercial_by_postal_code`, `match_documents_v5`, `get_projects`, `get_project_members`. Vérifier d'abord leurs appelants, site vitrine compris.
4. **Parcours d'une entreprise autre que Mayer** : pas de parcours complet à l'écran noté à ce jour.
5. **Portail client** (`src/apps/client`) : pas développé, encore au logo de Mayer.
6. **Réponses de la documentation** : une notice passe encore parfois avant la règle du métier (R805). Présenter la règle en premier au modèle a été mesuré le 2026-12-16 et écarté ; la piste suivante est la recherche, qui ne remonte pas toujours le bon texte (`docs/regles/interroger-documentation.md`).

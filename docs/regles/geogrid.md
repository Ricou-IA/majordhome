> Règles de CLAUDE.md, déplacées ici mot pour mot le 2026-12-13. À lire avant de toucher à : GeoGrid (suivi SEO local).

## Module GeoGrid Rank Tracker

Suivi SEO local Google Maps via 2 modes de scan complémentaires :
- **Mode `grid`** : grille géographique régulière N×N (5×5/7×7/9×9) autour d'un centre — pour le maillage local fin (Gaillac et environs)
- **Mode `cities`** : 1 requête par commune du Tarn (filtrable par seuil population) — pour la visibilité départementale

### Stack
- **Edge function** : `supabase/functions/geogrid-scan/`. **Réservée à l'administrateur d'une entreprise dont le module GeoGrid est ouvert** (`requireOrgMembership`, `verify_jwt: true`), comme l'écran. ⚠️ Écrit le 2026-12-22, **pas encore déployé** : d'ici là, la version en ligne (v41) répond sans connexion, alors que chaque point est une requête Google facturée. Bornes vérifiées avant le premier appel (`regles.js`) : grille de 9 × 9 au plus, 400 communes au plus. Accepte `mode: 'grid' | 'cities'` ; en mode cities reçoit un array `points: [{name, code, lat, lng}]`. Matching business utilise normalisation Unicode (lowercase + strip diacritiques)
- **API Google** : Places API (New) — `places.googleapis.com/v1/places:searchText`
- **Projet GCP** : `Towercontrol` (compte Google : `eric.pudebat@gmail.com`) — secret `GOOGLE_PLACES_API_KEY` côté Supabase Edge Functions
- **API communes Tarn** : `https://geo.api.gouv.fr/departements/81/communes` (gratuit, sans auth, INSEE) — cache LocalStorage 7 jours dans `communesService.js`
- **Free tier Google Places** : 5000 requêtes/mois UTC (reset 1er du mois 00:00 UTC). Au-delà : 27,75 €/1000 req (tranche 5k-100k)

### DB
- `majordhome.geogrid_scans` (colonnes : `scan_mode`, `keyword`, `business_name`, `place_id`, `center_lat/lng`, `radius_km`/`grid_size` nullables si mode='cities', `search_radius_m`, `stats` jsonb, **`benchmark_id`** FK nullable vers geogrid_benchmarks)
- `majordhome.geogrid_results` (1 ligne/point ; en mode cities : `point_label`=nom commune, `point_code`=code INSEE)
- `majordhome.geogrid_keyword_lists` (id, org_id, name, description, keywords JSONB array, keyword_count generated, is_active, created_at, updated_at)
- `majordhome.geogrid_benchmarks` (id, org_id, list_id FK, scan_mode, business_name, place_id, center_lat/lng, radius_km/grid_size nullables, search_radius_m, city_min_population nullable, total_keywords, completed_keywords, status enum, error_message, started_at, completed_at)
- Vues publiques : `majordhome_geogrid_scans` (calcule `total_points` via COUNT results), `majordhome_geogrid_keyword_lists`, `majordhome_geogrid_benchmarks` (+ JOIN list_name)
- `core.organizations.settings.google_place_id` — stocke le Place ID Google du business par org, pré-rempli dans `ScanConfigPanel` via `useAuth().organization.settings.google_place_id`

### UI — Profils de recherche (mode cities)
`ScanConfigPanel.jsx` expose un sélecteur `searchRadiusM` avec 5 profils métier : 500m (piéton), 1km (quartier), **2km (ville, default)**, 3km (ville étendue), 5km (zone large). Pilote le `locationBias` Google Places — définit à quel point Google privilégie la proximité géographique stricte. Default 2000m adapté aux installateurs/pros itinérants.

### UI — Architecture 3 onglets (GeoGrid.jsx)
- **Scan unique** (`ScanTab.jsx`) : scan ad-hoc 1 keyword, config + map + historique (filtré `benchmark_id IS NULL`)
- **Listes de keywords** (`KeywordListsPanel.jsx`) : CRUD listes réutilisables (name, description, keywords array). Seed "Mayer SEO 2026" : 25 keywords prioritaires (8 Poêle + 5 Ramonage + 4 Clim + 2 PAC + 3 Chauffage + 3 Entretien)
- **Benchmarks** (`BenchmarksPanel.jsx`) : historique des runs d'une liste (N scans liés). `BenchmarkLauncher` : loop frontend séquentiel (1 scan/keyword), progress bar, estimation coût/durée. `BenchmarkResultTable` : tableau consolidé groupé par famille (auto-tag par regex sur keyword)

### Services & Hooks
- `geogrid.service.js` : méthodes CRUD `getKeywordLists`, `createKeywordList`, `updateKeywordList`, `deleteKeywordList`, `getBenchmarks`, `createBenchmark`, `updateBenchmarkProgress`, `getBenchmarkScans`, `deleteBenchmark`
- `useGeoGrid.js` : hooks `useKeywordLists`, `useCreateKeywordList`, `useUpdateKeywordList`, `useDeleteKeywordList`, `useBenchmarks`, `useBenchmarkScans`, `useDeleteBenchmark`
- Cache keys : `geogridKeys.keywordLists(orgId)`, `geogridKeys.benchmarks(orgId)`, `geogridKeys.benchmarkScans(benchmarkId)`

### Auto-tag famille keywords
Regex dans `BenchmarkResultTable.jsx` : `detectFamily(keyword)` retourne Poêle / Ramonage / Climatisation / PAC / Chauffage / Entretien / Autre. Synthèse cards % visibilité par famille. Regex PAC : `\bpac\b|pompe.{0,8}chaleur` (matche "pompe a chaleur", "pompe à chaleur", "pompe de chaleur" avec jusqu'à 8 chars entre les mots).

### Garde-fou app
`useGeoGridQuota(orgId)` calcule `SUM(total_points)` du mois courant en bornes UTC strictes (`Date.UTC(year, month, 1)`). Bouton "Lancer le scan" désactivé si projection > 5000 sauf override explicite via checkbox (partagé entre scan unique et benchmarks).

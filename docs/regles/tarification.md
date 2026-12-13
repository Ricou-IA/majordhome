> Règles de CLAUDE.md, déplacées ici mot pour mot le 2026-12-13. À lire avant de toucher à : Tarification (zones, tarifs, remises).

## Module Tarification (Settings → /settings/pricing)

Valorisation per-org (P0.0.6 pricing per-org, 2026-05-21). Accès `org_admin` only. Depuis le 2026-09-13, les types d'équipement (référentiel) se gèrent dans Settings → Équipements ; cette page ne garde que la valorisation.

- **Page** : `src/apps/artisan/pages/settings/PricingSettings.jsx` — onglets : Zones / Tarifs (matrice zone × type) / Remises volume / Options / Durées d'entretien (`pricing/DureesTab.jsx`)
- **Hook admin** : `usePricingAdmin()` dans `src/shared/hooks/usePricing.js` — expose `{zones, equipmentTypes, rates, discounts, extras}` (incluant inactifs) + mutations CRUD scopées automatiquement sur `useAuth().organization.id`
- **Hook prod** : `usePricingData()` (existant) — filtre `is_active=true` pour les formulaires contrat
- **Service** : `pricing.service.js` — lectures via vues publiques `majordhome_pricing_*` (RLS via `security_invoker`), écritures via **vues publiques writable** : zones/types/remises/options sur leurs vues `majordhome_pricing_*` (miroirs updatable), tarifs sur `majordhome_pricing_rates_write` (la vue `_rates` est JOINée donc non-updatable). **Ne JAMAIS écrire via `.schema('majordhome')`** (schema non exposé par PostgREST → `PGRST106 Invalid schema: majordhome`, bug grille tarifaire corrigé 2026-06-23 : tout le CRUD écrivait en `.schema('majordhome')`, silencieusement cassé depuis le durcissement Sem 0)
- **Tables `majordhome.pricing_*`** : `pricing_zones`, `pricing_equipment_types`, `pricing_rates`, `pricing_discounts`, `pricing_extras` — toutes avec `org_id NOT NULL` + FK `core.organizations` + UNIQUE composites `(org_id, …)`. **RLS (durcissement 2026-06-23)** : `SELECT` = niveau membre (`org_id IN (org_members)`, les formulaires contrat lisent les tarifs) ; `INSERT/UPDATE/DELETE` = **`org_admin` only** (`… AND om.role='org_admin'`)
- **`upsertRate`** utilise `onConflict: 'org_id,zone_id,equipment_type_id'` (composite UNIQUE)

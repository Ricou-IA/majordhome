> Règles de CLAUDE.md, déplacées ici mot pour mot le 2026-12-13. À lire avant de toucher à : Search Console.

## Module Search Console (Google Search Console)

2ème thermomètre SEO complémentaire à GeoGrid Maps : positions/impressions/clics du site mayer-energie.fr dans Google Search. Intégré comme 4ème onglet de GeoGrid.

### Stack
- OAuth Google : `refresh_token` dans `core.organizations.settings.gsc_refresh_token` + `gsc_site_url` (`sc-domain:mayer-energie.fr`)
- API GSC : `searchconsole.googleapis.com/webmasters/v3/sites/{siteUrl}/searchAnalytics/query` (rowLimit 25k, paginé jusqu'à 200k)
- Edge functions : `gsc-oauth-init` (verify_jwt:true), `gsc-oauth-callback` (verify_jwt:false), `gsc-sync` (verify_jwt:true)
- DB : `majordhome.gsc_keyword_metrics` (UNIQUE org_id+site_url+date+query+page) + RPC `public.gsc_upsert_metrics(p_rows jsonb)` (SECURITY DEFINER)
- Frontend : `gsc.service.js` + `useGsc.js` (`gscKeys` dans `cacheKeys.js`) + `GscPanel.jsx` (4ème onglet `GeoGrid.jsx`)

### Sync
Au retour OAuth (`?gsc=connected`), `useEffect` déclenche auto `triggerSync({ monthsBack: 16 })`. Bouton "Sync 16 mois" disponible aussi pour re-import manuel.

### UI
GscPanel : non-connecté (CTA OAuth) ou connecté (sélecteur période 7j/30j/3m/12m + filtre famille + toggle "Liste Mayer SEO 2026 uniquement" + 5 KPIs + tableau agrégé par requête avec étoile pour keywords curés).

> Détails complets (edge functions, RLS, secrets GCP, etc.) : `docs/MODULE_SEARCH_CONSOLE.md`. Master prompt évolution : `docs/GSC_INTEGRATION_MASTER_PROMPT.md`.

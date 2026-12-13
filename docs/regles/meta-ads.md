> Règles de CLAUDE.md, déplacées ici mot pour mot le 2026-12-13. À lire avant de toucher à : Meta Ads.

## Module Meta Ads (dashboard ROI)

Dashboard de suivi ROI des campagnes Meta (publicité). Gotchas Meta API (double-comptage leads, System User Token, CBO/ABO, budget +25%) détaillés en mémoire `project_meta_ads_initiative.md`.

- **Vue `public.majordhome_meta_ads_leads_attribution`** (lue par le dashboard) : funnel par org_id / campaign_id / adset_id / commercial_id / date (total/contacted/planified/quoted/won/lost). `leads_won` est **Pennylane-aware** : `is_won=true` OU devis PL non-éjecté (`is_winning_quote OR quote_status IN ('accepted','invoiced')`) ; `leads_lost` exclut ces gagnés-via-PL.
- **RPC `public.meta_ads_backfill_lead_attribution(...)`** (service_role only, merge-only `jsonb_strip_nulls`) — rétro-peuple `external_data` (campaign_id/adset_id/ad_id) via un workflow N8N de re-fetch Meta par lead. Colonnes générées `leads.meta_campaign_id/adset_id/ad_id` dérivées de `external_data->>` (NULL tant que pas backfillé — les leads live N8N n'embarquent pas les fields campagne par défaut).
- **Règle d'agrégation (à généraliser)** : toute vue/RPC qui compte les « leads gagnés » doit être **Pennylane-aware** (statut `is_won` OU devis PL gagnant), sinon sous-comptage au moment où le cron tourne. À appliquer à tout futur KPI/dashboard pipeline.

> Règles de CLAUDE.md, déplacées ici mot pour mot le 2026-12-13. À lire avant de toucher à : Mémos vocaux (PWA terrain).

## Module Voice (PWA terrain)

PWA dédiée pour les mémos vocaux structurés (RDV terrain / réunion / note libre) — Phase 1 MAKE. Routes `/voice/*` dans `src/apps/voice/`.

- **Accès** : permission DB `voice_recorder.use` dans `majordhome.role_permissions` (P0.10, 2026-05-21). Configurable via Settings → Permissions par tout org_admin. Mayer seed : team_leader=true, commercial=false, technicien=false. `org_admin` bypass automatique.
- **Module IA obligatoire** (Eric 2026-12-22) : `VoiceAccessGate` et l'edge `voice-extract-fieldreport` (dès que N8N transmet `org_id`) refusent une entreprise sans `ia_service`, administrateur compris.
- **Pattern usage** : `const { can } = useCanAccess(); if (!can('voice_recorder', 'use')) <AccessDenied />` — guard dans `VoiceAccessGate.jsx`.
- **Edge function `voice-extract-fieldreport`** (`verify_jwt:false`, P0.6 — 2026-05-21) : extraction structurée d'un mémo vocal CVC via Claude Sonnet 4.6 (fallback GPT-4o). Auth via `requireSharedSecret(MDH_CRON_SECRET)` du helper `_shared/auth.ts`. Body : `{ transcript, memo_type, duration_seconds, user_id?, org_id? }`.
- **Quota daily user × org** (P0.6 follow-up, 2026-05-21) : table `majordhome.voice_quotas(user_id, org_id, date, count, last_at)` + RPC `public.increment_voice_quota(p_user_id, p_org_id, p_daily_limit DEFAULT 20)` SECURITY DEFINER service_role only. UPSERT atomique avec RAISE EXCEPTION P0001 `voice_quota_exceeded` si count > limit. Env var `VOICE_DAILY_LIMIT` override possible. Si `user_id`/`org_id` absents du body → warn + skip quota check (transition douce le temps d'updater le workflow N8n).
- **RPC `public.record_voice_memo_extraction`** : insert dans `majordhome.voice_memos` + crée éventuellement des leads (le module Tâches n'existe plus, 20261116_4). SECURITY DEFINER **service_role only** (P0.5, 2026-05-21) — `REVOKE FROM PUBLIC, anon, authenticated` car prend `org_id` dans le payload sans le dériver d'`auth.uid()`.
- **Workflow N8n `mayer-voice-field-report`** : pipeline complet (transcription Whisper → voice-extract-fieldreport → record_voice_memo_extraction). Doit passer `Authorization: Bearer <MDH_CRON_SECRET>` sur le node Voice Extract + `user_id`/`org_id` dans le body pour activer le quota.

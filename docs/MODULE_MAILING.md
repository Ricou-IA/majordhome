# Module Mailing

> Déporté de CLAUDE.md (restructuration 2026-06-18). Pointeur + règles qui mordent : CLAUDE.md § Modules.

### Architecture
- **Page** : `src/apps/artisan/pages/Mailing.jsx` — 3 onglets : **Campagnes** (par défaut) + **Stats** + **Segments** (administrateur ; un autre rôle n'a que les Campagnes). Anciens liens : `?tab=send` et `?tab=editor` mènent aux Campagnes, `?tab=editor&edit=<clé>` (Réglages → E-mails & SMS, « Modifier le texte ») ouvre le mail. `?mail=<id>` / `?mail=nouveau` = la page d'un mail, à la place des onglets.
- **Onglet Campagnes** : `src/apps/artisan/components/mailing/EditorTab.jsx` — cartes rangées Automatiques / Transactionnelles / Manuelles, « Éditer » (« Ouvrir » pour un autre rôle, qui ne voit que les manuelles), « Dupliquer », « Archiver », « Nouvelle campagne ».
- **Page du mail** : `src/apps/artisan/components/mailing/page/` (cf. § Page du mail ci-dessous).
- **Onglet Segments** : `src/apps/artisan/components/mailing/SegmentsTab.jsx` — catalogue de segments réutilisables (presets + perso) avec CRUD via `SegmentBuilderDrawer.jsx` (aussi ouvert depuis la page du mail, « Nouveau segment »)
- **Retirés le 2026-11-21/22** : l'assistant en trois étapes `CampaignWizard.jsx` et sa consigne à copier, l'onglet Envoi `SendTab.jsx`, la carte d'identité `CampaignIdentityPanel.jsx`, `resources.js` (catalogue d'adresses : `settings.mailing_resources`). Les colonnes `purpose`, `audience`, `tone`, `trigger_description`, `notes` restent mais ne sont plus affichées ni écrites.
- **Onglet client** : `src/apps/artisan/pages/client-detail/TabMailings.jsx` — Historique des mails + badges status + timeline events + compteurs opens/clics (polling 30s)
- **Tables** :
  - `majordhome.mail_campaigns` (key, label, subject, preheader, html_body, purpose, audience, tone, trigger_description, notes, blocks JSONB, tracking_type_value, **is_automated**, **auto_segment_id** FK, **auto_cadence_days**, **auto_cadence_minutes**, **auto_time_of_day**, **last_run_at**, **next_run_at**). Colonnes legacy `default_segment` / `allowed_segments` conservées (nullables) mais non utilisées par l'UI.
  - `majordhome.mail_segments` (catalogue de ciblages : name, description, audience='clients'|'leads', filters JSONB DSL, is_preset, is_archived). 7 presets seed : Tous / Contrat / Contrat actif / Contrat clos / Devis relance / Contacté relance / Nouveau bienvenue.
  - `majordhome.mailing_logs` (client_id, lead_id, org_id, campaign_name, subject, email_to, sent_at, status, provider_id, error_message, delivered_at, opened_at, clicked_at, bounced_at, complained_at, last_event_at, open_count, click_count)
  - `majordhome.mailing_events` (audit log complet, 1 ligne par event webhook reçu, dédupliqué par `svix_id` UNIQUE)
- **Colonne leads** : `status_changed_at` (timestamptz) — horodatage du passage dans le statut courant, mis à jour par trigger `WHEN (OLD.status_id IS DISTINCT FROM NEW.status_id)`. Reset à chaque changement de statut ; immuable sur correction de fiche (nom, email, etc.)
- **Vues** : `public.majordhome_mail_campaigns`, `public.majordhome_mail_segments`, `public.majordhome_mailing_logs`, `public.majordhome_mailing_events`
- **Services** : `mailCampaigns.service.js`, `mailSegments.service.js` (CRUD + compile/count/preview)
- **Hooks** : `useMailCampaigns`, `useMailSegments` (+ `useSegmentCount`, `useSegmentPreview`) via React Query
- **Cache keys** : `mailCampaignKeys`, `mailSegmentKeys`, `mailingKeys.byClient(clientId)`, `mailingKeys.byLead(leadId)`
- **RPCs** :
  - `public.mail_segment_compile(filters jsonb, campaign_name text, org_id uuid) RETURNS text` — compose le SELECT SQL depuis le DSL jsonb. SECURITY DEFINER, format() + quote_literal pour la safety.
    - **⚠️ Filtre statut lead = placement Pennylane** : pour les statuts pilotés par les devis PL (Devis envoyé / Gagné / Perdu), `mail_segment_compile` dérive l'appartenance d'un segment leads de `public.majordhome_kanban_cards` (`column_key`, MT-LT inclus) et NON de `leads.status_id` (figé, ne suit pas la bascule accepted→Gagné / refused→Perdu). Statuts amont (Nouveau / Contacté / RDV planifié) restent sur `status_id`. Branche PL active seulement si `p_org_id` non NULL (sinon fallback `status_id` brut). Mapping label→column_key : Devis envoyé→`devis_envoye`, Gagné→`gagne`, Perdu→`perdu`. À étendre si un nouveau statut PL-driven est ajouté. Question ouverte : vérifier que `mail_segment_count`/`mail_segment_preview` héritent bien de cette RPC.
  - `public.mail_segment_compile_safe(segment_id uuid, campaign_name text) RETURNS text` (P0.8, 2026-05-21) — recharge filters depuis `mail_segments` côté serveur + check `auth.uid() ∈ org_members` + délègue à `mail_segment_compile`. Utilisée par `mailing-send` edge function.
  - `public.mail_single_client_sql(client_id uuid, campaign_name text) RETURNS text` (P0.8) — SQL pour 1 destinataire transactionnel, membership-checked.
  - `public.mail_fetch_recipients(segment_id?, client_id?, campaign_name?)` (P0.8 V2) — wrapper appelé par `mailing-send`, compile + exécute en 1 aller-retour, retourne directement les rows destinataires.
  - `public.mail_segment_count(filters, campaign_name, org_id) RETURNS integer` — COUNT(*) sur le SQL compilé
  - `public.mail_segment_preview(filters, campaign_name, org_id, limit) RETURNS TABLE(...)` — N premiers destinataires
  - `public.mail_campaigns_due() RETURNS TABLE(...)` — campagnes `is_automated=true AND next_run_at <= NOW()`, consommée par le scheduler N8n
  - `public.mail_campaign_mark_run(campaign_id) RETURNS timestamptz` — update `last_run_at=NOW()` + calcule `next_run_at` selon cadence
- **Constantes shared** :
  - `src/apps/artisan/components/mailing/segmentBuilder.constants.js` — audiences/housing/DPE/order_by + `buildEmptyFilters()` + `updateFilters()` (immutable path update)
  - Catalogue d'adresses de l'entreprise (liens proposés à la rédaction assistée) : `core.organizations.settings.mailing_resources`, lu par l'edge `mailing-rediger`
- **Provider email** : Resend (API `https://api.resend.com/emails`) — bascule depuis Gmail le 2026-04-11
- **Edge function `mailing-send`** (P0.8 V2, 2026-05-21) : moteur d'envoi mailing pilote par le frontend / scheduler. Accepte `{ segment_id, campaign_id }` (broadcast) OU `{ client_id, campaign_id }` (transactionnel) — JAMAIS de SQL brut. RPC `mail_fetch_recipients(segment_id?, client_id?, campaign_name?)` membership-checked compile et exécute côté DB. Squelette HTML commun (`core.organizations.settings.email_skeleton_html`) appliqué automatiquement aux templates body-only.
- **Edge function `contract-signed-notify`** (P0.14 transactionnel, 2026-05-21) : envoi transactionnel "contrat signé" multi-tenant. Charge contract + org settings + template `contrat_signature_confirm` depuis DB, télécharge PDF, envoie via Resend avec PDF en attachement, log dans `mailing_logs`. Remplace l'ancien workflow N8N "Mayer - Entretien Contrat".
- **Edge function webhook Resend** : `supabase/functions/resend-webhook/` (verify_jwt: false, Svix HMAC SHA256 via Web Crypto API, RPC atomique)
- **Edge function unsubscribe** : `supabase/functions/mailing-unsubscribe/` (verify_jwt: false, token HMAC SHA256 signé avec `RESEND_WEBHOOK_SECRET`, GET = page HTML confirmation + POST = one-click RFC 8058)
- **Edge function avis-redirect** : `https://odspcxgafcqxjzrarsqf.supabase.co/functions/v1/avis-redirect` — redirige vers fiche Google Reviews Mayer + tracke le clic via `?log_id=` (utilisée dans SMS et accessible aux mails)
- **Ancien webhook N8n `mayer-mailing` (id `1COgLUuiMtSq2sUq`)** : **ARCHIVÉ depuis P0.8 V2** (2026-05-21). Acceptait `segment_sql` brut — vulnérabilité cross-org si URL fuite. Ne plus appeler.

### Segment Builder (onglet Segments)
Builder à facettes 4 blocs : **Population** (audience + base filters) / **Attributs** (géo, logement, équipement, source, Meta, tags, dates) / **Historique mailing** (exclure campagnes reçues, cooldown, engagement ouvert/cliqué) / **Preview** (count live + table 20 destinataires + tri/limite). Sauvegarde dans `mail_segments` avec jsonb filters. Voir DSL dans `docs/MAILING_SEGMENT_BUILDER.md` §3.

### Scheduler Campagnes Auto (edge `mailing-scheduler` — pg_cron, depuis 2026-06-02)
> ⚠️ Remplace l'ancien workflow N8n « Mayer - Scheduler Campagnes Auto ». **Régression vécue 21/05→02/06** : après l'archivage du webhook `mayer-mailing` (P0.8 V2), le scheduler N8n continuait d'appeler `mail_campaigns_due` + `mail_campaign_mark_run` (donc `last_run_at` avançait, masquant la panne) sans plus jamais envoyer → ~12 jours sans bienvenue ni relances.

- **Edge `mailing-scheduler`** (`verify_jwt:false`, protégée par `MDH_CRON_SECRET`), planifiée par `pg_cron` toutes les 10 min (migration `20260602_mailing_scheduler_cron.sql`, secret lu depuis `vault.decrypted_secrets`). App-level cross-org : 1 cron pour toutes les orgs, chaque campagne porte son `org_id`.
- Pour chaque campagne due (`mail_campaigns_due()`) : POST `mailing-send` mode bulk → `mail_campaign_mark_run` **UNIQUEMENT si HTTP 2xx** (self-healing : un échec gateway laisse la campagne due, pas de fenêtre consommée à vide). Body `{ dry_run: true }` supporté pour pré-vérif.
- **Règle** : une edge cron qui orchestre une autre edge doit conditionner son `mark_run`/`commit` à la réussite HTTP de l'edge appelée (sinon une panne gateway consomme la fenêtre sans effet).
- Workflow N8n scheduler **à archiver** côté N8n ; `docs/n8n/MAILING_SCHEDULER_SETUP.md` obsolète.

### Onboarding domaine Resend (multi-tenant, 2026-06-02)
Pour qu'une org envoie depuis `@<son-domaine>`, l'admin passe par **Settings → Organization → Coordonnées → « Domaine d'envoi (Resend) »** (`ResendDomainSection.jsx`, visible une fois `from_email` enregistré). Edge `resend-domain-onboard` (`verify_jwt:true`, `requireOrgMembership(requiredRole:'org_admin')`) = proxy mince vers l'API Domains Resend (région `eu-west-1` RGPD), actions `setup`/`status`/`verify`. **Archi app-level vs org-level** : le moteur Resend (clé API) est app-level (1 compte partagé entre orgs cohabitantes) ; le domaine est org-level, **strictement dérivé de `settings.from_email`** (pas d'input libre — un admin ne peut pas enregistrer un domaine arbitraire dans le compte partagé). Statut persisté dans `settings.resend` (cache d'affichage). Pattern à reprendre pour toute intégration tierce app-level : dériver la ressource org d'un setting déjà validé par l'UI.

### Page du mail (2026-11-22) — spec `docs/superpowers/specs/2026-11-21-createur-mail-une-page-habillage-design.md`
Une page par mail, trois cartes lues de haut en bas, l'aperçu fidèle à droite. **Toutes les règles sont dans `src/lib/mailPage.js`** (pur, testé `scripts/mail-page.test.mjs`) ; l'état est un réducteur (`page/etatPageMail.js`) ; les composants ne calculent rien.

| Fichier (`components/mailing/page/`) | Rôle |
|---|---|
| `PageMail.jsx` | assemble : en-tête, cartes, aperçu, confirmations (quitter, lancer, mise en route) |
| `EnTetePage.jsx` | nom (figé au premier envoi, `etatDuNom`), état d'enregistrement, « Enregistrer » |
| `CarteDestinataires.jsx` | **À qui ?** segment (Clients / Prospects), nombre compté avec le nom de la campagne, « Voir des exemples » (20, `useSegmentPreview`), « Nouveau segment » (`SegmentBuilderDrawer`, le segment créé est choisi) |
| `CarteMessage.jsx`, `BlocAssistant.jsx`, `AncienFormat.jsx`, `../editeur/` | **Quoi ?** intention et rédaction assistée, objet, éditeur de texte, ancien format |
| `CarteEnvoi.jsx`, `DialoguesEnvoi.jsx` | **Quand ?** « Une fois » (essai à une adresse, « Lancer » confirmé, vagues) ou « Automatiquement » (tous les N jours à une heure) ; essai seul pour un e-mail du registre ; lecture pour une séquence |
| `useEnvoiDeLaPage.js` | relie les cartes à `useEnvoiCampagne`, aux segments et aux règles |
| `ApercuMail.jsx` | aperçu (`src/lib/mailApercu.js` : `habillerMail` + variables d'exemple) |

**Cartes selon la nature** (`cartesDuMail`) : manuelle et automatique = les trois cartes ; séquence = Destinataires et Envoi en lecture (réglés dans Réglages → E-mails & SMS) ; e-mail du registre = pas de Destinataires, Envoi « M'envoyer un essai » (edge `email-essai`) ; boutique = Message seul.

**Format du texte** : `src/lib/mailCorps.js`, seule définition de ce qui est enregistré dans `html_body` (assainisseur : paragraphes, gras, italique, listes, liens, titre, bouton `data-bouton`, encadré, variables ; styles en ligne posés), copié pour Deno. Un texte non éditable (ancienne page HTML complète) = « ancien format », il part tel quel ; « Refaire avec le nouvel éditeur » le garde dans `blocks.ancien_html`. **L'habillage est rendu à l'envoi** par `habillerMail` (`src/lib/mailHabillage.js`, copié pour Deno) : aperçu = envoi ; douze edges l'embarquent (`mailing-send`, `contract-signed-notify`, et via `_shared/mail.ts` `auto-rdv`, `auto-rdv-cron`, `chantier-pv`, `dpe-lien`, `email-essai`, `invoice-send`, `lead-welcome-email`, `maintenance-digest`, `sav-report-send`, `webshop-process`) — toute modif ⇒ `sync:tournee-engine` + redéploiement.

**Variables** : `src/lib/mailVariables.js` (nature du mail, variables proposées, inconnues). Les deux e-mails habillés par le site (`webshop_confirmation`, `webshop_feuille_route`) n'ont que `{{BRAND_NAME}}`, `{{ORG_EMAIL}}`, `{{ORG_PHONE}}`.

**Rédaction assistée** : edge `mailing-rediger` (org_admin, module Communication, 50 demandes par utilisateur et par jour), règles `src/lib/mailRedaction.js` ; rien d'un client n'est envoyé au modèle, la réponse est normalisée et ses liens bornés au catalogue de l'entreprise et à son site.

**Envoi** :
- **`useEnvoiCampagne` (`src/shared/hooks/`) est la seule voie d'envoi depuis l'écran** : corps de l'ancien `sendCampaign` déplacé tel quel (requête `{ mode: 'bulk', segment_id, subject, html_body, campaign_name, test_email? }`, vagues d'environ 300 tant que `complete` est faux, 40 vagues au plus, sortie si une vague ne traite rien, reprise sans doublon par l'exclusion `mailing_logs.campaign_name`). Un envoi par campagne à la fois, tenu au niveau du module par `src/lib/envoiEnCours.js` (clé organisation + nom, `cleEnvoi`) : page quittée = la vague déjà demandée finit côté serveur (jusqu'à ~150 s), la suivante n'est pas demandée ; rouverte avant, la page garde Tester et Lancer fermés (« Un envoi de cette campagne est en cours »), puis propose « Reprendre l'envoi ». Sans ce registre, relancer pendant la vague écrivait deux fois aux destinataires qu'elle n'avait pas encore journalisés (`mailing-send` n'a pas de verrou). Limite : un seul onglet — deux onglets ou deux personnes peuvent encore lancer la même campagne au même moment (verrou serveur à faire). L'écran prévient avant de quitter (bouton de retour, fermeture de l'onglet ; pas le menu latéral). Un refus de l'edge (adresse d'envoi) est dit en clair (`messageErreurEnvoi`).
- **Ce qui part est ce qui est enregistré** : un mail modifié est enregistré avant « Tester », « Lancer » ou l'essai ; objet, texte et nom envoyés sont ceux de la ligne rendue par la base. Un enregistrement refusé = rien ne part.
- « Lancer » : confirmation avec le segment, le nombre (même compte que la carte, avec le nom qui partira) et le nom ; fermée tant que le nombre est inconnu ou nul. Le refus d'adresse d'envoi (`resoudreExpediteur`, `usage: 'nombre'`) s'affiche dès l'ouverture de la carte et ferme « Lancer » et l'automatisation ; l'essai reste possible quand un e-mail individuel l'est.
- L'essai (`test_email`) part au nom de « Test Destinataire » et n'est pas écrit au journal : il n'écarte personne. Il exige un segment (l'edge en mode liste le demande).
- **Automatiquement** : interrupteur `is_automated` enregistré comme un autre champ. L'allumer (confirmé à l'enregistrement) pose `next_run_at` = maintenant : premier passage du planificateur dans les 10 minutes, puis `mail_campaign_mark_run` selon la cadence. L'éteindre suffit : `mail_campaigns_due` ne prend que `is_automated = true`, campagne et segment non archivés, objet et texte non vides, `next_run_at` nul ou passé (définition lue en base le 2026-11-22). Une cadence en minutes existante (`lead_bienvenue`) est affichée, jamais convertie ni écrite. L'allumage exige une cadence (sans elle, `mark_run` remet `next_run_at` à NULL et la campagne repasse à chaque passage). Une campagne automatique en base ne se lance pas « une fois » (cela doublerait le planificateur) ; Tester et Lancer n'enregistrent jamais un changement de son segment, de sa cadence, de son heure ou de son interrupteur : « Enregistrer » seul, après confirmation. **Heure de Paris** : `mail_campaign_mark_run` calcule le jour de Paris + N à l'heure réglée lue à Paris (migration `20261122_5`, harnais `assert-mail-campaign-heure-de-paris.sql`) ; avant, elle lisait l'heure en UTC. Un seul fuseau : une entreprise hors de France aura besoin du sien dans ses réglages.
- **Autre rôle que l'administrateur** : campagnes manuelles non archivées seulement (`peutOuvrirMail`), message en lecture, segment choisi pour son envoi et jamais enregistré, « Une fois » seulement. Garde d'écran : la RLS de `mail_campaigns` (SELECT / INSERT / UPDATE / DELETE pour tout membre de l'organisation, lue le 2026-11-22) et `mailing-send` (appartenance seule, via `mail_fetch_recipients`) ne le distinguent pas. L'accès à `/mailing` reste sous `RouteGuard resource="settings"`.

### Habillage des e-mails (Réglages → E-mails & SMS → E-mails, 2026-11-22)
La « forme » de tous les e-mails, réglée une fois par l'administrateur (section `pages/settings/communication/HabillageSection.jsx`, affichée avec le module Communication ; lien « Modifier l'habillage » sous l'aperçu de la page d'un mail, vers `/settings/communication#habillage`). Choix à gauche, aperçu à droite (`ApercuMail` réutilisé, mail d'exemple `TEXTE_EXEMPLE` passé par `normaliser`), sur les réglages tels qu'ils seront enregistrés (`reglagesApresEnregistrement`) : c'est donc ce que `habillerMail` produira à l'envoi.

| Réglage | Clé | Remarque |
|---|---|---|
| En-tête | `email_habillage.entete` (`logo` \| `logo_bandeau`) | le bandeau n'est dessiné qu'avec une phrase |
| Phrase du bandeau | `email_tagline` | |
| Couleur du bandeau | `secondary_color` | lecture seule, réglée dans Organisation → Identité ; vide = `null` = `#334155` |
| Couleur des boutons et des liens | `accent_color` | lecture seule, réglée dans Organisation → Identité ; vide = `null` = `#64748b` ; aussi la couleur des pages publiques et du devis ; avertissement sous 4,5:1, teinte plus foncée proposée dans Identité |
| Pied de page | `email_habillage.pied` | chaque choix fermé (avec sa raison et le lien vers Organisation) quand il n'y a rien à montrer ; désabonnement toujours présent |
| Logo | `logo_url` | lecture seule ; seul un `https` est utilisé, sinon le nom est écrit |

- L'écran enregistre **exactement** `email_habillage` (entier) et `email_tagline`. **`email_skeleton_html` (ancien habillage) n'est jamais écrit ni effacé.** Saisie refusée : jamais envoyée (`patchAEnregistrer` lève), le bouton est fermé avec sa raison.
- Entreprise avec un ancien habillage et aucun choix (Mayer au 2026-11-22) : écran prérempli (`choixDepuisReglages`), bandeau « habillage précédent » avec « Voir l'habillage actuel » (aperçu des réglages en base). Son **premier enregistrement remplace l'habillage de tous ses e-mails** : confirmation demandée. Ensuite, « Revenir à l'ancien habillage » = `save({ email_habillage: null })` ; les couleurs et la phrase restent (l'ancien habillage peut les lire), les choix d'en-tête et de pied sont perdus.
- Un ancien habillage ne compte que s'il porte `{{EMAIL_BODY}}` (même test que `habillerMail`), pour la situation ET le préremplissage (`formulaireInitial`) ; sans lui, l'écran part du défaut.
- Tant que l'ancien habillage est en place sans choix, le bouton s'appelle « Adopter cet habillage » et s'ouvre même sans changement (`peutEnregistrer`) ; ensuite « Enregistrer », fermé sans changement.
- Le formulaire ne repart de la base que si l'habillage enregistré change (`empreinteHabillage` : les deux clés, l'ancien habillage, le logo) ; si la saisie est en cours, elle est gardée et une ligne propose « Recharger ».
- Couleurs (saisies dans Organisation → Identité depuis le 2026-12-22, `CouleursEntreprise`) : pastilles proposées au-dessus de chacune (`PASTILLES_BOUTONS`, toutes lisibles en blanc, testé ; `PASTILLES_BANDEAU`, même famille plus foncée). Écrites en minuscules (`couleurEcrite`), une saisie mal formée ferme l'enregistrement (`erreurCouleur`).
- Règles : `src/lib/mailHabillageEcran.js` (pur, testé `scripts/mail-habillage-ecran.test.mjs`, **non** copié pour Deno — `mailHabillage.js`, lui, est déployé dans les edges et n'est pas touché par l'écran).

### Edge function `mailing-send` (P0.8 V2 — remplace ancien workflow N8n)
Moteur d'envoi mailing centralisé. Le frontend appelle `supabase.functions.invoke('mailing-send', { body: {...} })`. Le scheduler N8n auto-campagnes appelle l'edge avec `service_role` au lieu d'un webhook public.

**Modes** :
- **Broadcast** : `{ campaign_id, segment_id, test_email? }` — RPC `mail_fetch_recipients(p_segment_id, ...)` compile + exécute le SQL membership-checked
- **Transactionnel** : `{ campaign_id, client_id }` (ou `lead_id`) — RPC `mail_fetch_recipients(p_client_id=...)` pour 1 destinataire

**Sécurité** :
- `verify_jwt:false` — auth interne via `requireSharedSecret(MDH_CRON_SECRET)` (appel du scheduler `mailing-scheduler`) OU validation JWT user en début de handler (frontend). ⚠️ **Gotcha clé `sb_secret`** : le projet utilise une clé service_role au format `sb_secret` (non-JWT, récent) → une edge `verify_jwt:true` ne peut PAS être appelée avec cette clé via le gateway. Conséquence : tout appel inter-edges doit être `verify_jwt:false` + secret partagé. ⚠️ **Drift repo/prod** : la v11+ prod (badge cron + INSERT via vue publique `majordhome_mailing_logs`) n'est pas resynchronisée dans le repo → faire `get_edge_function` avant toute modif de `mailing-send`.
- Le SQL n'est JAMAIS accepté du client — toujours compilé côté DB après check `auth.uid() ∈ org_members`
- `mail_campaigns.is_transactional=true` → e-mail du registre ou de la boutique sur la page du mail : jamais de carte d'envoi en nombre (sécurité UX)

**Templates** :
- Squelette HTML commun dans `core.organizations.settings.email_skeleton_html` (+ `secondary_color`, `email_tagline`) appliqué automatiquement aux templates body-only.
- Templates legacy `mail_a..g`, `lead_bienvenue`, etc. : détectés via heuristique `<!DOCTYPE>` et laissés intacts (migration progressive).
- Placeholder `{{SALUTATION}}` remplacé par "Bonjour Prénom Nom," dans le squelette.

### Webhook Resend — tracking delivered / opened / clicked / bounced

Pipeline de tracking post-envoi alimenté par les events webhook Resend.

**Prérequis Resend Dashboard** :
- Domain `mayer-energie.fr` → Configuration → **Click Tracking** ON + **Open Tracking** ON
- Webhooks → Add Endpoint :
  - URL : `https://odspcxgafcqxjzrarsqf.supabase.co/functions/v1/resend-webhook`
  - Events : `email.sent`, `email.delivered`, `email.opened`, `email.clicked`, `email.bounced`, `email.complained`, `email.failed`, `email.delivery_delayed`
- Signing Secret `whsec_...` → Supabase → Edge Functions → Secrets → `RESEND_WEBHOOK_SECRET`

**Edge function `resend-webhook`** (`supabase/functions/resend-webhook/index.ts`) :
- `verify_jwt: false` — Resend ne passe pas de JWT, on valide par signature Svix
- **Vérification signature Svix** : HMAC SHA256 via Web Crypto API, format `{svix_id}.{svix_timestamp}.{body}`, tolérance timestamp 5 min (anti-replay), support rotation de secret (multiple v1 signatures)
- **Extraction timestamp event** : privilégie `data.open.timestamp` / `data.click.timestamp` / `data.bounce.timestamp` (date réelle de l'event) avant de fallback sur `data.created_at` (date d'envoi)
- Appelle la RPC `public.resend_apply_webhook_event(provider_id, event_type, event_at, svix_id, payload)` qui fait tout en 1 aller-retour DB

**RPC `public.resend_apply_webhook_event`** (PL/pgSQL, SECURITY DEFINER) :
- INSERT dans `mailing_events` (idempotent via `svix_id` UNIQUE → retries Resend sans effet de bord)
- UPDATE `mailing_logs` avec règles de priorité statut :
  - `sent` (1) < `delivered` (2) < `opened` (3) < `clicked` (4)
  - `bounced` / `complained` / `failed` = 100 (terminal, override tout)
  - Un event ne rétrograde jamais un statut supérieur
- `opened_at` / `clicked_at` via COALESCE (premier event seulement)
- `open_count` / `click_count` incrémentés à chaque event reçu
- `error_message` extrait de `payload->bounce->reason` / `payload->failed->reason`

**Flow complet** :
```
N8n (envoi) → INSERT mailing_logs (status='sent', provider_id)
              ↓
Resend      → email.sent, email.delivered (~1s)
              → webhook POST /functions/v1/resend-webhook
                → verify Svix signature
                → RPC resend_apply_webhook_event
                  → INSERT mailing_events (audit)
                  → UPDATE mailing_logs (status, delivered_at, last_event_at)
              ↓
User ouvre  → email.opened → opened_at, open_count++
User clique → email.clicked → clicked_at, click_count++
(ou Safe Links prefetch → counters peuvent être > 1 pour un seul vrai clic)
```

**Important — counters et Outlook/Hotmail** :
- Outlook/Hotmail Safe Links pré-fetch chaque lien pour scan de sécurité → chaque scan génère un `email.clicked`
- `click_count` peut atteindre 10-20+ pour un seul vrai clic utilisateur
- Afficher le compteur tel quel ou calculer un "unique click" via `mailing_events` (GROUP BY user agent / ip) selon le besoin
- Open Tracking marqué "Not Recommended" par Resend : faux négatifs (clients bloquant les images) + faux positifs (prefetching Apple Mail Privacy Protection)

**Idempotence** : chaque webhook Resend a un header `svix-id` UNIQUE stocké dans `mailing_events`. Les retries Resend (jusqu'à 5 tentatives sur 3 jours) sont dédupliqués naturellement.

### Désabonnement (opt-out RGPD)

Pipeline de désinscription conforme RFC 8058 avec plusieurs canaux.

**Colonnes DB** (sur `majordhome.clients` et `majordhome.leads`) :
- `email_unsubscribed_at TIMESTAMPTZ` — timestamp du désabonnement
- `email_unsubscribe_reason TEXT` — `user_request` | `list_unsubscribe_header` | `spam_complaint` | `manual`

**Edge function `mailing-unsubscribe`** (`supabase/functions/mailing-unsubscribe/index.ts`) :
- URL : `https://odspcxgafcqxjzrarsqf.supabase.co/functions/v1/mailing-unsubscribe`
- `verify_jwt: false`
- **GET `?token=xxx`** : page HTML de confirmation (design Mayer Énergie, responsive)
- **POST `?token=xxx`** : one-click RFC 8058 silencieux (body form-urlencoded supporté aussi)
- **Token signé HMAC SHA256** avec `RESEND_WEBHOOK_SECRET` (même secret que webhook, économie de config)
  - Format : `{rt}.{rid}.{exp}.{base64url_sig}` où `rt=c|l`, `rid=UUID`, `exp=epoch`
  - Expiration : 90 jours
  - Validation timestamp stricte pour éviter replay

**RPC `public.mailing_apply_unsubscribe(rt, rid, reason, ts)`** (PL/pgSQL, SECURITY DEFINER) :
- Update `clients.email_unsubscribed_at` (ou `leads.email_unsubscribed_at`)
- Idempotent : si déjà désabonné, retourne `already_unsubscribed=true` sans toucher au timestamp
- Retour JSON : `{ already_unsubscribed, rows_updated, recipient_type, recipient_id }`

**Workflow N8n** — génération du token dans le noeud `5. Personnaliser HTML` :
- Utilise `crypto.createHmac('sha256', keyBytes)` avec `$env.RESEND_WEBHOOK_SECRET` décodé depuis `whsec_<base64>`
- Remplace automatiquement le lien `mailto:?subject=Désabonnement` du footer HTML par l'URL edge function (regex sur les templates, aucune modif des templates)
- Expose `unsubscribeUrl` dans l'output pour le noeud 6

**Headers dans le noeud `6. Resend Send`** :
```json
"headers": {
  "List-Unsubscribe": "<https://.../mailing-unsubscribe?token=xxx>, <mailto:contact@mayer-energie.fr?subject=Désabonnement>",
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"
}
```
→ Gmail / Outlook / Yahoo / Apple Mail affichent automatiquement le bouton natif "Se désabonner" en haut de l'email. Click = POST one-click vers l'edge function.

**Variable d'environnement N8n requise** : `RESEND_WEBHOOK_SECRET` (même valeur que le secret Supabase Edge Functions).

**Auto-unsubscribe sur spam complaint** : quand qqn clique "Signaler comme spam" dans Gmail/Outlook, Resend envoie `email.complained` → RPC `resend_apply_webhook_event` marque automatiquement `email_unsubscribed_at = NOW()` + `reason='spam_complaint'`. Respect immédiat du souhait utilisateur.

**Exclusion dans les segments** : les 7 segments de `Mailing.jsx` ont tous `AND email_unsubscribed_at IS NULL` (en plus du `mail_optin=true` manuel et du `email IS NOT NULL`). Triple filtre : opt-out manuel CRM + opt-out automatique webhook + email valide.

**UI fiche client** : bandeau orange "Client désabonné" en haut de `TabMailings.jsx` si `email_unsubscribed_at` est set. Affiche la date + la raison (lien, bouton natif, spam, manuel). Le client reste dans la base, juste exclu des campagnes.

### Templates campagnes broadcast (7)
| Template | Cible | Objet |
|----------|-------|-------|
| `mail_a` | Clients contrat actif | Information — Mayer Energie reprend le suivi |
| `mail_b` | Clients sans contrat | Offre Exclusive — reprise Econhome |
| `mail_c` | Clients contrat clos | Reconquête Info — ancien contrat |
| `mail_d` | Clients contrat clos | Offre Reconquête — retour client |
| `mail_e` | Leads Contacté | Relance Contacté — rappel à bon souvenir |
| `mail_f` | Leads Devis envoyé | Relance Devis — suivi devis + aides + prix |
| `mail_g` | Leads Perdu | Remerciement — ressources site web |

### Templates transactionnels (`mail_campaigns.is_transactional=true`)
Déclenchés 1-à-1 sur événement (pas envoyés en broadcast) : la page du mail ne leur donne pas de carte d'envoi en nombre.

| Template | Trigger | Placeholders custom | Lieu de remplacement |
|----------|---------|---------------------|---------------------|
| `contrat_signature_confirm` | Signature contrat | `{{CLIENT_NAME}}`, `{{BRAND_NAME}}`, `{{ORG_EMAIL}}`, `{{ORG_PHONE}}`, `{{ORG_ADDRESS}}`, `{{ORG_POSTAL_CODE}}`, `{{ORG_CITY}}`, `{{ACCENT_COLOR}}` | Edge function `contract-signed-notify` (charge `core.organizations.settings`) |
| `proposition_contrat` | Envoi devis depuis fiche client | `{{EQUIP_RECAP}}`, `{{TOTAL_AMOUNT}}`, `{{PDF_URL}}` | Frontend `ContractPdfSection.jsx:handleSendProposal` (replaceAll côté client) |

**Convention** : éditables via Mailing → Campagnes (page du mail). La colonne `mail_campaigns.is_transactional BOOLEAN` distingue les transactionnels des broadcast. Pour ajouter une 3ᵉ campagne transactionnelle, considérer centraliser le `replaceAll` dans `mailCampaignsService.renderTemplate(orgId, key, vars)` plutôt qu'inline.

### Segments de ciblage (catalogue `mail_segments`, 8 presets seed)
| Segment preset | Audience | Description |
|----------------|----------|-------------|
| Tous les clients | clients | Tous actifs avec email + opt-in |
| Clients avec contrat (actif ou clos) | clients | ≥1 contrat `active` ou `cancelled` |
| Clients contrat actif | clients | ≥1 contrat `status='active'` |
| Clients contrat en attente | clients | ≥1 contrat `status='pending'` |
| Clients contrat clos | clients | `status='cancelled'` et aucun actif |
| Leads Devis envoyé — Relance | leads | Statut Devis envoyé, `quote_sent_date` entre 7-14j |
| Leads Contacté — Relance | leads | Statut Contacté, `status_changed_at` entre 7-14j |
| Leads Nouveau — Bienvenue | leads | Statut Nouveau (branché sur campagne `lead_bienvenue`) |

**Enum DB `contract_status`** : `active` / `pending` / `cancelled` (PAS d'`archived`).

Filtres par défaut sur tous les segments : `email_unsubscribed_at IS NULL`, `email IS NOT NULL`, `c.mail_optin=true` (clients), `c.is_archived=false` (clients), `l.is_deleted=false` (leads), `NOT IN mailing_logs WHERE campaign_name = <current>` (exclusion campagne courante).

L'utilisateur crée des segments personnalisés via **Mailing → Segments → Nouveau segment** (builder 4 blocs). Chaque segment est un jsonb DSL compilé en SQL par la RPC `mail_segment_compile`.

### Campagne automatique — Workflow générique
Toute campagne avec `is_automated = true` + `auto_segment_id` + cadence est déclenchée par l'edge `mailing-scheduler` (pg_cron 10 min, cf. sous-section dédiée ci-dessus). `lead_bienvenue` est la 1ʳᵉ campagne (cadence `auto_cadence_minutes=10`).

### Tags mailing dans fiche lead
- Statut **Contacté** (display_order 2) : tag indigo "Mailing Relance" si campagne Contacté envoyée
- Statut **Devis envoyé** (display_order 4) : tag ambre "Mailing Relance Devis" si campagne Devis envoyée
- Tags en lecture seule, chargés depuis `mailing_logs` via `lead_id`
- La checkbox "Mail envoyé" reste manuelle (usage commercial)

### Compteur destinataires
Utilise la RPC `public.mail_segment_count(filters, campaign_name, org_id)` qui compile puis COUNT(*) en un seul aller-retour. Le résultat s'affiche en badge à côté du sélecteur de segment. Le toast et la confirmation utilisent le nombre réel de destinataires.

### SMS rappel entretien
2ème campagne SMS, distincte de l'avis post-entretien (`avis_j1`). Objectif : prévenir un client sous contrat que son entretien annuel est à programmer.
- **Déclenchement** : bulle SMS (`MessageSquare`→`Loader2`→`Check` vert) sur chaque ligne de l'onglet **Programmation** (`SectorGroupView`), **uniquement** sur les contrats « à planifier » (mêmes conditions que le bouton « Planifier » — jamais sur une ligne grisée). Permission = `can('entretiens','create')`.
- **Envoi** : `savService.sendEntretienReminder({contractId, clientId, clientFirstName, clientName, clientPhone, orgId})` → edge `sms-send` (campagne `rappel_entretien`, depuis le 2026-08-11 — l'ancien webhook N8N `VITE_N8N_WEBHOOK_SMS_RAPPEL` n'est plus appelé). Mono-mobile, validation `isMobileFR` (`src/lib/phoneUtils.js`, partagé avec `sendAvisRequest`).
- **État « déjà relancé cet an »** = **option A** : dérivé de `majordhome_sms_logs` (`campaign_name='rappel_entretien'`, `sent_at ≥ 1er janvier`), **pas de colonne dédiée**. Reset implicite au 01/01. Cache key `smsKeys.remindedClients(orgId, year)`, invalidée après chaque envoi. Le log `sms_logs` (créé par N8N) est la **clé de voûte** : sans lui la bulle ne se fige pas et autorise les doublons.
- **Composition** : le gabarit (SMS seul chez Mayer, `deburr: true` → GSM-7) vit dans `settings.sms.templates.rappel_entretien`, éditable dans Settings → Organisation → SMS (voir ci-dessous) ; `full_name` = nom+prénom MAJUSCULES construit côté service. Log `sms_logs` posé par l'edge (`campaign_name='rappel_entretien'`). Pas de writeback intervention (contrairement à `avis_j1` qui pose `sms_avis_sent`). *(Historique : workflow N8N `mayer-sms-rappel-entretien`, remplacé.)*
- **Gotcha** : `sms_logs` n'a pas de `contract_id` → l'état est indexé par `client_id` ; un client multi-contrats voit ses lignes marquées « rappelé » après un seul envoi (acceptable V1, contrats < clients).

### Gabarits SMS / WhatsApp — Settings → Organisation → SMS (2026-09-12)
Onglet `SmsTab.jsx` (org_admin), 4ᵉ onglet de `/settings/organization`. Édite `core.organizations.settings.sms.templates` via `useOrgSettings()` ; l'**identité d'expéditeur** (`enabled`, `sms_from`, `whatsapp_from`, `short_link_base`) y est affichée en **lecture seule** — posée par la plateforme à l'onboarding (nom d'expéditeur SMS à déclarer auprès de l'opérateur), comme la clé Twilio.
- **Registre `src/lib/smsCampaigns.js`** (pur, testé `node --test scripts/sms-campaigns.test.mjs`) = source unique « campagnes envoyées par le code × variables » : `avis_j1` (`first_name`, `short_link`), `rappel_entretien` (`first_name`, `name`, `full_name`), `rappel_rdv` (`prenom`, `date`, `heure`, `technicien`). L'onglet liste les variables, propose un texte suggéré (bouton) quand le gabarit est vide, et **bloque l'enregistrement sur variable inconnue** (`{{prénom}}` avec accent partirait tel quel chez le client : l'edge ne substitue que `[a-z0-9_]`).
- **« Coût de ce message : N SMS »** sous chaque gabarit SMS, calculé sur un **exemple rendu** (`sampleVarsFor` : prénom, date longue « mercredi 16 septembre », lien court sur le domaine de l'org) — jamais sur le gabarit brut (les `{{ }}` comptent double en GSM-7 et les variables changent la longueur ; le texte suggéré affichait « 2 » pour un vrai coût de 1). Règle : 160 caractères par SMS (153 en concaténé) en alphabet GSM-7, **70** dès un caractère hors alphabet (`ê â î ô û ë`, apostrophe typographique `’`, guillemets). Case « Retirer les accents à l'envoi » (= `deburr`, appliqué au SMS **et** au WhatsApp). L'aperçu affiché EST le rendu de l'edge : `renderSmsTemplate` / `deburrSms` vivent dans le registre et `_shared/sms.ts` les importe (copie synchronisée) — plus de copie du rendu côté Deno.
- Sauvegarde = objet `sms` **complet** (merge JSONB niveau 1), gabarits vides retirés (→ `campaign_template_missing` à l'envoi), clés inconnues du code préservées et signalées. Sans `whatsapp_from`, un gabarit WhatsApp est conservé mais ignoré : seul le SMS part.
- L'onglet porte aussi le **réglage du rappel automatique** `settings.sms.rappel_rdv = { mode: off|veille|hebdo, jour: 1-7, heure: 7-20 }` (défaut `off`) — voir section suivante.
- **Ajouter une campagne** = une entrée dans le registre + le gabarit saisi dans l'onglet. Un appelant doit traiter `campaign_template_missing` comme une information (toast / compteur), jamais comme une erreur bloquante.
- Le registre et `phoneUtils.js` sont **copiés vers `supabase/functions/_shared/`** par `npm run sync:tournee-engine` (test d'égalité `scripts/tournee/sync-engine.test.mjs`) : l'edge formate date / heure / technicien avec exactement le code du front. Ne jamais éditer les copies.

### Rappel automatique des RDV d'entretien — cron `sms-rappel-rdv` (2026-09-12)
Le planning sert de pré-planification (l'humain valide par téléphone) : **pas de SMS à la pose**. À la place, un cron rappelle au client son entretien, campagne `rappel_rdv`, selon un **réglage par org** éditable dans Settings → Organisation → SMS :
- `veille` : chaque jour à `heure`, les RDV du lendemain · `hebdo` : le `jour` choisi à `heure`, les RDV des 7 jours suivants · `off` (défaut) : rien. Changer de « lundi » à « la veille » = un clic, sans redéploiement.
- **Mécanique** : pg_cron `sms-rappel-rdv` **horaire** (`0 5-19 * * *` UTC = 7h-20h Paris) → edge `sms-rappel-rdv` (`verify_jwt:false`, `requireSharedSecret(MDH_CRON_SECRET)`) → pour chaque org `settings.sms.enabled` : `planifierRappelRdv(config, maintenantParis)` décide s'il y a une fenêtre **maintenant** (heure H ou H+1 : la 2ᵉ passe retente les échecs) → RPC `sms_rappel_rdv_candidates(org_core, from, to)` (RDV `maintenance` + `scheduled`, `client_notified_at IS NULL`, téléphone/prénom de la fiche client sinon photo du RDV, techniciens en jsonb, fenêtre ≤ 31 j) → `isMobileFR` → `sendCampaignSms` (`_shared/sms.ts`, même cœur que `sms-send`) → RPC `sms_rappel_rdv_mark_notified`.
- **Anti-doublon = `appointments.client_notified_at`** (colonne préexistante, jamais utilisée avant) : posée après un envoi réussi, remise à NULL par le trigger `reset_client_notified_on_reschedule` (`BEFORE UPDATE OF scheduled_date, scheduled_start`) → un RDV déplacé est rappelé de nouveau, jamais deux fois pour le même créneau.
- **Appels manuels** (secret partagé, ex. via `net.http_post` depuis SQL) : body `{ dry_run: true }` liste ce qui partirait sans envoyer ni marquer (numéros masqués) ; `{ org_id }` limite à une org ; `{ force: true }` ignore jour/heure ; `{ from, to }` fenêtre explicite. Réponse : rapport par org (`candidates`, `sent`, `no_mobile`, `failed`, `mark_failed`, `skipped`).
- **Limites assumées** : un RDV créé après la passe de la fenêtre n'est rappelé qu'à la passe suivante (veille : le lendemain ; hebdo : jamais s'il tombe dans la semaine en cours — c'est l'appel humain qui couvre) ; un changement de technicien seul ne redéclenche pas ; SAV (`service`) et installations exclus ; fuseau Europe/Paris pour toutes les orgs (`majordhome.organizations.timezone` non lu).
- `sms-send` a été refactorée le même jour : le cœur (rendu `{{}}`, lien court, Twilio WhatsApp→SMS, pré-log/clôture `sms_logs`) vit dans `_shared/sms.ts` ; l'edge ne garde que validation + membership + mise en forme HTTP (réponses inchangées).

### Évolutions prévues
- ~~Migration Gmail → Resend~~ ✅ FAIT (2026-04-11)
- ~~Gestion erreurs/bounces dans mailing_logs~~ ✅ FAIT (colonnes `provider_id` + `error_message` + `status='failed'`)
- ~~Webhook Resend (ouvertures, clics, bounces, complaints)~~ ✅ FAIT (2026-04-11) — edge function `resend-webhook` + RPC atomique + table `mailing_events` + vérification Svix HMAC SHA256
- ~~TabMailings enrichi (badges, timeline, compteurs)~~ ✅ FAIT (2026-04-11) — 7 statuts avec icônes Lucide, timeline chronologique des events, stats header, polling 30s
- ~~Auto-cleanup email sur bounce Permanent~~ ✅ FAIT (2026-04-11) — RPC webhook vide `clients.email` sur hard bounce, ré-envois bloqués
- ~~Auto-archive clients injoignables~~ ✅ FAIT (2026-04-11) — si bounce Permanent + pas de phone + pas de contrat actif + pas d'intervention en cours
- ~~Désabonnement opt-out complet (List-Unsubscribe RFC 8058)~~ ✅ FAIT (2026-04-11) — edge function `mailing-unsubscribe`, bouton natif Gmail/Outlook, auto-unsubscribe sur spam complaint, bandeau UI fiche client
- Dashboard stats mailing (taux d'ouverture/clic/bounce par campagne) — nécessite requêtes d'agrégation sur `mailing_logs`
- "Unique click" : déduplication des clics via `mailing_events` (GROUP BY user_agent/ip) pour filtrer Safe Links Outlook
- Bouton "Désabonner manuellement" sur fiche client (UI-driven) — actuel : il faut passer par un UPDATE SQL ou attendre un event automatique
- Bouton "Réabonner" (undo) sur fiche client désabonnée — pour les cas où un client se désinscrit par erreur et veut revenir


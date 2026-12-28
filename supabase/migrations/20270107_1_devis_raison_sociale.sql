-- 20270107_1_devis_raison_sociale.sql
-- Devis : la société du client passe devant le nom de son contact (demande de Kevin, 2026-12-28 : un devis fait à
-- une SCI ne montrait que le nom de la gérante, alors que la fiche client porte bien la SCI).
--   client_company_name (NOUVELLE, en fin de liste) : société nommée par le devis, NULL pour un particulier.
--   client_display_name : cette société si elle existe, sinon prénom et nom comme avant.
-- Même règle que la fiche client (src/lib/clientDisplayName.js) : la société ne prime que sur une fiche
-- « entreprise » ou « public » ; sur une fiche de particulier ce champ est souvent un nom recopié. La fiche est celle du
-- devis, sinon celle du lead. Sans fiche, la société saisie sur le lead compte (elle crée une fiche entreprise).
-- client_first_name / client_last_name restent le contact ; adresse, téléphone et e-mail : inchangés.
-- Reprise de 20261109_2, droits conservés par CREATE OR REPLACE. Peut passer avant ou après le site.
-- Retour arrière : la colonne ajoutée empêche un simple CREATE OR REPLACE ; remettre l'ancienne expression de
-- client_display_name et laisser la colonne.

CREATE OR REPLACE VIEW public.majordhome_quotes WITH (security_invoker = true) AS
SELECT q.id,
    q.org_id,
    q.quote_number,
    q.lead_id,
    q.client_id,
    q.status,
    q.subject,
    q.validity_days,
    q.validity_date,
    q.total_ht,
    q.total_tva,
    q.total_ttc,
    q.global_discount_percent,
    q.conditions,
    q.notes_internes,
    q.sent_at,
    q.accepted_at,
    q.refused_at,
    q.quote_pdf_path,
    q.pennylane_quote_id,
    q.pennylane_synced_at,
    q.created_by,
    q.created_at,
    q.updated_at,
    COALESCE(c.first_name, l.first_name) AS client_first_name,
    COALESCE(c.last_name, l.last_name) AS client_last_name,
    COALESCE(s.societe, NULLIF(concat_ws(' '::text, c.first_name, c.last_name), ''::text), NULLIF(concat_ws(' '::text, l.first_name, l.last_name), ''::text), ''::text) AS client_display_name,
    COALESCE(c.address, l.address) AS client_address,
    COALESCE(c.postal_code, l.postal_code) AS client_postal_code,
    COALESCE(c.city, l.city) AS client_city,
    COALESCE(c.phone, l.phone) AS client_phone,
    COALESCE(c.email, l.email) AS client_email,
    l.first_name AS lead_first_name,
    l.last_name AS lead_last_name,
    l.status_id AS lead_status_id,
    q.commentaire,
    q.intervention_id,
    s.societe AS client_company_name
   FROM majordhome.quotes q
     LEFT JOIN majordhome.clients c ON c.id = q.client_id
     LEFT JOIN majordhome.leads l ON l.id = q.lead_id
     LEFT JOIN majordhome.clients f ON f.id = COALESCE(q.client_id, l.client_id)
     CROSS JOIN LATERAL (
       SELECT CASE WHEN f.id IS NULL OR f.client_category::text IN ('entreprise', 'public')
                   THEN COALESCE(NULLIF(btrim(f.company_name), ''), NULLIF(btrim(l.company_name), ''))
              END AS societe
     ) s;

-- Contrôle : droits et sécurité de la vue inchangés.
DO $$
BEGIN
  IF (SELECT reloptions::text FROM pg_class WHERE oid = 'public.majordhome_quotes'::regclass) NOT LIKE '%security_invoker=true%' THEN
    RAISE EXCEPTION 'majordhome_quotes a perdu security_invoker';
  END IF;
  IF has_table_privilege('anon', 'public.majordhome_quotes', 'SELECT') THEN
    RAISE EXCEPTION 'majordhome_quotes ouverte à anon';
  END IF;
END;
$$;

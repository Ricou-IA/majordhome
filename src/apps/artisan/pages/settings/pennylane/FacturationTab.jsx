// src/apps/artisan/pages/settings/pennylane/FacturationTab.jsx
// ============================================================================
// Réglages `settings.pennylane` : { enabled, devis_sans_expiration, invoice: { deadline_days, mode,
// ledger_accounts: { by_category: { [categoryId]: ledgerAccountId }, parts, aide },
// templates: { by_category } } }.
// `org_update_settings` merge le JSONB au niveau 1 → on renvoie TOUJOURS l'objet
// `pennylane` complet (jamais un sous-objet partiel), cf. Module Solaire.
// Lecture côté métier : `usePennylaneEnabled()` et `pennylaneInvoiceSettings()`
// (src/shared/hooks/useOrgSettings.js).
//
// Comptes comptables (Eric, 2026-09-21) : la « famille » d'une ligne de facture
// pour les stats = son compte de vente Pennylane (706xxx), choisi PAR CATÉGORIE
// d'équipement + un compte pour les pièces. Les comptes viennent de Pennylane
// (`useLedgerAccounts`, GET /ledger_accounts 706*) : rien n'est créé côté PL.
//
// Gabarits (Eric, 2026-09-23, section « Entretien — gabarits par famille d'équipement » —
// retour suivant : la ligne offerte est TARIFÉE, prix HT + TVA (ou celle de la famille)
// + remise % réglable, 100 % = offerte) : libellé de ligne, objet de facture et ligne
// offerte, PAR CATÉGORIE d'équipement. Forme stockée `offered: { label, price_ht,
// vat_rate, discount_percent }`. Présentationnel dans `TemplatesSection`, état ici
// (`form.templates_by_category`), consommés par `buildEntretienInvoice`.
// ============================================================================
import { Combobox } from '@/components/ui/combobox';
import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { useOrgSettings, pennylaneInvoiceSettings, pennylaneChart, pennylanePipelineMinAmountHt, pennylaneDevisSansExpiration } from '@hooks/useOrgSettings';
import { useLedgerAccounts } from '@hooks/usePennylane';
import { useEquipmentReferential } from '@hooks/useEquipmentReferential';
import { grouperTypesParCategorie } from '@/lib/equipmentReferential';
import { moduleActif } from '@/lib/modules';
import TemplatesSection, { EMPTY_TEMPLATE } from './TemplatesSection';
import EcheanceDevisSection from './EcheanceDevisSection';

const SECTION_TITLE = 'text-xs font-semibold uppercase tracking-wide text-secondary-500 mb-3';
const INPUT_CLASS = 'w-full px-3 py-2 border border-secondary-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary-500';
const LABEL_CLASS = 'block text-xs font-medium text-secondary-600 mb-1';
const HINT_CLASS = 'mt-1 text-xs text-secondary-500';
const ERROR_CLASS = 'mt-1 text-xs text-red-600';

/**
 * Numéro de compte stocké → valeur de formulaire. Un ancien enregistrement a pu
 * sérialiser la chaîne "undefined" (option sans `value`) : on la traite comme vide,
 * sinon elle repartirait telle quelle à la sauvegarde.
 */
function ledgerValue(v) {
  if (v === undefined || v === null) return '';
  const s = String(v);
  return s === 'undefined' || s === 'null' ? '' : s;
}

function pickForm(settings) {
  const inv = pennylaneInvoiceSettings(settings);
  const byCategory = {};
  for (const [catId, id] of Object.entries(inv.ledgerAccounts.byCategory)) {
    const num = ledgerValue(id);
    if (num) byCategory[catId] = num;
  }
  const templatesByCategory = {};
  const raw = settings?.pennylane?.invoice?.templates?.by_category;
  if (raw && typeof raw === 'object') {
    for (const [catId, t] of Object.entries(raw)) {
      if (!t || typeof t !== 'object') continue;
      templatesByCategory[catId] = {
        label: ledgerValue(t.label),
        subject: ledgerValue(t.subject),
        offered_label: ledgerValue(t.offered?.label),
        offered_price_ht: ledgerValue(t.offered?.price_ht),
        offered_vat: ledgerValue(t.offered?.vat_rate),
        offered_discount: t.offered?.discount_percent == null ? '100' : ledgerValue(t.offered.discount_percent),
      };
    }
  }
  return {
    enabled: Boolean(settings?.pennylane?.enabled),
    pipeline_min_amount_ht: String(pennylanePipelineMinAmountHt(settings)),
    devis_sans_expiration: pennylaneDevisSansExpiration(settings),
    deadline_days: String(inv.deadlineDays),
    mode: inv.mode,
    ledger_by_category: byCategory,
    ledger_parts: ledgerValue(inv.ledgerAccounts.parts),
    ledger_aide: ledgerValue(inv.ledgerAccounts.aide),
    templates_by_category: templatesByCategory,
  };
}

/**
 * Comptes proposés : le plan comptable de gestion du contexte, sinon toute la classe 7 de Pennylane, un numéro une fois.
 * Libellés = Pennylane.
 */
function optionsDeComptes(accounts, chart) {
  const byNumber = new Map();
  for (const a of accounts || []) {
    if (!byNumber.has(a.number)) byNumber.set(a.number, { number: a.number, label: a.label });
  }
  if (chart.length > 0) return chart.map((c) => ({ number: c.number, label: byNumber.get(c.number)?.label || '' }));
  return [...byNumber.values()].sort((a, b) => a.number.localeCompare(b.number));
}

/** Forme stockée : NUMÉROS de compte (chaînes), sans les vides. */
function ledgerAccountsForSave(form) {
  const by_category = {};
  for (const [catId, num] of Object.entries(form.ledger_by_category || {})) {
    if (num) by_category[catId] = String(num);
  }
  return { by_category, parts: form.ledger_parts ? String(form.ledger_parts) : null, aide: form.ledger_aide ? String(form.ledger_aide) : null };
}

/** Forme stockée des gabarits : seules les catégories renseignées, jamais de "undefined". */
function templatesForSave(form) {
  const by_category = {};
  for (const [catId, t] of Object.entries(form.templates_by_category || {})) {
    const label = (t.label || '').trim();
    const subject = (t.subject || '').trim();
    const oLabel = (t.offered_label || '').trim();
    const entry = {};
    if (label) entry.label = label;
    if (subject) entry.subject = subject;
    if (oLabel) {
      entry.offered = {
        label: oLabel,
        price_ht: Number(t.offered_price_ht) || 0,
        vat_rate: t.offered_vat === '' ? null : Number(t.offered_vat),
        discount_percent: t.offered_discount === '' ? 100 : Number(t.offered_discount),
      };
    }
    if (Object.keys(entry).length > 0) by_category[catId] = entry;
  }
  return { by_category };
}

function validate(form) {
  const errors = {};
  const n = Number(form.deadline_days);
  if (!Number.isInteger(n) || n < 0 || n > 120) errors.deadline_days = 'Entre 0 et 120 jours';
  const seuil = Number(String(form.pipeline_min_amount_ht ?? '').replace(',', '.'));
  if (form.pipeline_min_amount_ht === '' || !Number.isFinite(seuil) || seuil < 0) {
    errors.pipeline_min_amount_ht = 'Montant HT positif ou 0 (aucun filtre)';
  }
  const templateErrors = {};
  for (const [catId, t] of Object.entries(form.templates_by_category || {})) {
    const label = (t.offered_label || '').trim();
    const priceRaw = t.offered_price_ht ?? '';
    const priceNum = priceRaw === '' ? 0 : Number(priceRaw);
    const priceInvalid = priceRaw !== '' && !Number.isFinite(priceNum);
    const discRaw = t.offered_discount ?? '';
    const discNum = discRaw === '' ? 100 : Number(discRaw);
    if (label) {
      if (priceInvalid || priceNum < 0) {
        templateErrors[catId] = 'Prix HT invalide';
      } else if (!Number.isFinite(discNum) || discNum < 0 || discNum > 100) {
        templateErrors[catId] = 'Remise entre 0 et 100 %';
      }
    } else if (priceNum > 0) {
      templateErrors[catId] = 'Indiquez le libellé de la ligne offerte';
    }
  }
  if (Object.keys(templateErrors).length > 0) errors.templates = templateErrors;
  return errors;
}

export default function FacturationTab() {
  const { settings, save, isSaving, isLoading } = useOrgSettings();
  const [form, setForm] = useState(() => pickForm({}));
  const [initial, setInitial] = useState(() => pickForm({}));
  const { categories, index } = useEquipmentReferential();
  // Map(catId → types) pour le libellé d'exemple de l'aperçu (TemplatesSection) —
  // regroupement centralisé du référentiel équipements, pas une copie locale.
  const typesByCategory = useMemo(() => {
    const map = new Map();
    for (const g of grouperTypesParCategorie(index)) {
      if (g.category) map.set(g.category.id, g.types);
    }
    return map;
  }, [index]);
  const { accounts, isLoading: loadingAccounts, error: accountsError } = useLedgerAccounts();
  // Pennylane décline chaque compte par taux de TVA (70601 × any / 10 % / 5,5 % / 20 %) :
  // on paramètre le NUMÉRO, une fois ; la facture choisit la déclinaison du taux de la ligne.
  // Options = plan comptable de GESTION, contexte « contrat » (Settings → Plan comptable) ;
  // s'il est vide, toute la classe 7 de Pennylane, un numéro une fois. Libellés = Pennylane.
  const chart = useMemo(() => pennylaneChart(settings, 'contrat'), [settings]);
  const accountOptions = useMemo(() => optionsDeComptes(accounts, chart), [accounts, chart]);
  // La prime CEE vit dans un devis : contexte « devis » du plan comptable
  const comptesDevis = useMemo(() => optionsDeComptes(accounts, pennylaneChart(settings, 'devis')), [accounts, settings]);
  // Anciens réglages stockés par id → convertis en numéro dès que le catalogue est là
  useEffect(() => {
    if (!accounts?.length) return;
    const toNumber = (v) => {
      if (!v) return v;
      if (accounts.some((a) => a.number === String(v))) return String(v);
      const hit = accounts.find((a) => String(a.id) === String(v));
      return hit ? hit.number : v;
    };
    setForm((f) => {
      const by = Object.fromEntries(Object.entries(f.ledger_by_category || {}).map(([k, v]) => [k, toNumber(v)]));
      const parts = toNumber(f.ledger_parts);
      const same = parts === f.ledger_parts && JSON.stringify(by) === JSON.stringify(f.ledger_by_category);
      return same ? f : { ...f, ledger_by_category: by, ledger_parts: parts };
    });
  }, [accounts]);
  const setLedgerForCategory = (catId, value) =>
    setForm((f) => ({ ...f, ledger_by_category: { ...f.ledger_by_category, [catId]: value } }));
  const setTemplate = (catId, patch) =>
    setForm((f) => ({
      ...f,
      templates_by_category: {
        ...f.templates_by_category,
        [catId]: { ...(f.templates_by_category?.[catId] || EMPTY_TEMPLATE), ...patch },
      },
    }));

  useEffect(() => {
    const picked = pickForm(settings);
    setForm(picked);
    setInitial(picked);
  }, [settings]);

  const errors = useMemo(() => validate(form), [form]);
  const isDirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(initial), [form, initial]);
  const isValid = Object.keys(errors).length === 0;

  const handleSave = async () => {
    if (!isValid) return;
    try {
      // Objet `pennylane` COMPLET : on préserve les clés qu'on n'édite pas ici.
      // `journal_id` / `journal_code` (réglage retiré, l'API PL ne sait pas déplacer
      // une facture de journal) sont purgés au passage.
      // eslint-disable-next-line no-unused-vars
      const { journal_id, journal_code, ...invoiceRest } = settings?.pennylane?.invoice || {};
      const pennylane = {
        ...(settings?.pennylane || {}),
        enabled: form.enabled,
        // Seuil pipeline (€ HT) : lu par pennylanePipelineMinAmountHt() côté front et
        // par majordhome.pl_pipeline_min_amount_ht() côté base (cron 15 min).
        pipeline_min_amount_ht: Number(String(form.pipeline_min_amount_ht).replace(',', '.')),
        // Lu par la base seule (pennylane_devis_prolonger_reserver) : un vrai booléen, jamais un texte.
        devis_sans_expiration: form.devis_sans_expiration === true,
        invoice: {
          ...invoiceRest,
          deadline_days: Number(form.deadline_days),
          mode: form.mode,
          ledger_accounts: ledgerAccountsForSave(form),
          templates: templatesForSave(form),
        },
      };
      await save({ pennylane });
      toast.success('Facturation Pennylane enregistrée');
      setInitial(form);
    } catch (err) {
      toast.error(err.message || "Erreur lors de l'enregistrement");
    }
  };

  if (isLoading) {
    return <div className="card text-sm text-secondary-500">Chargement…</div>;
  }

  return (
    <div className="card space-y-8">
      <section>
        <h3 className={SECTION_TITLE}>Intégration</h3>
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
            className="mt-0.5 h-4 w-4 rounded border-secondary-300 text-primary-600 focus:ring-primary-500"
          />
          <span>
            <span className="block text-sm font-medium text-secondary-900">Pennylane est activé pour cette organisation</span>
            <span className="block text-xs text-secondary-500">
              Pilote le pipeline par les devis Pennylane, l&apos;explorateur de devis et le bouton « Facturer » des cartes entretien.
            </span>
          </span>
        </label>
        <div className={`grid sm:grid-cols-2 gap-4 mt-4 ${form.enabled ? '' : 'opacity-50 pointer-events-none'}`}>
          <div>
            <label className={LABEL_CLASS}>Seuil pipeline (€ HT)</label>
            <input
              type="number"
              min="0"
              step="1"
              value={form.pipeline_min_amount_ht}
              onChange={(e) => setForm({ ...form, pipeline_min_amount_ht: e.target.value })}
              className={INPUT_CLASS}
            />
            {errors.pipeline_min_amount_ht && <p className={ERROR_CLASS}>{errors.pipeline_min_amount_ht}</p>}
            <p className={HINT_CLASS}>
              À partir de ce montant, un devis Pennylane est rattaché tout seul à la carte active du client
              (pipeline, puis chantier s&apos;il est accepté). En dessous, rien n&apos;est fait : le devis reste
              « Non rattaché » dans l&apos;explorateur, à rattacher ou écarter à la main. 0 = tout est rattaché.
            </p>
          </div>
        </div>
      </section>

      <EcheanceDevisSection
        coche={form.devis_sans_expiration}
        enregistre={initial.devis_sans_expiration}
        actif={form.enabled}
        onChange={(coche) => setForm((f) => ({ ...f, devis_sans_expiration: coche }))}
      />

      <section className={form.enabled ? '' : 'opacity-50 pointer-events-none'}>
        <h3 className={SECTION_TITLE}>Factures d&apos;entretien créées depuis les cartes</h3>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className={LABEL_CLASS}>Échéance de paiement (jours)</label>
            <input
              type="number"
              min="0"
              max="120"
              value={form.deadline_days}
              onChange={(e) => setForm({ ...form, deadline_days: e.target.value })}
              className={INPUT_CLASS}
            />
            {errors.deadline_days && <p className={ERROR_CLASS}>{errors.deadline_days}</p>}
            <p className={HINT_CLASS}>Date d&apos;échéance = date de la facture + ce délai.</p>
          </div>
          <div>
            <label className={LABEL_CLASS}>Mode de création</label>
            <Combobox
              value={form.mode}
              onChange={(v) => setForm({ ...form, mode: v })}
              libelle="Mode de création"
              options={[
                { value: 'draft', label: 'Brouillon — à finaliser dans Pennylane' },
                { value: 'final', label: 'Finalisée — numérotée immédiatement' },
                { value: 'hub', label: "Émise par Arpet — numéro, PDF et avoir Arpet, comptabilisée dans Pennylane" },
              ]}
            />
            <p className={HINT_CLASS}>
              Brouillon : vous relisez et envoyez depuis Pennylane. Finalisée : document légal immédiat. Émise par Arpet :
              Arpet numérote (série continue par année, préfixe de l&apos;onglet Émission), produit le PDF, l&apos;archive, puis
              importe la facture terminée dans Pennylane pour la comptabiliser ; l&apos;avoir se fait depuis la carte. Le premier numéro
              de l&apos;année fige le préfixe.
            </p>
          </div>
        </div>
      </section>

      {/* Eric, 2026-09-23 : « traiter chaque famille dans sa globalité » — le compte de vente
          vit dans le bloc de sa famille (avec libellés et ligne offerte) ; seules les pièces
          de rechange, qui ne sont pas une famille, gardent un compte à part. */}
      <section className={form.enabled ? '' : 'opacity-50 pointer-events-none'}>
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
          <h3 className={`${SECTION_TITLE} mb-0`}>Entretien — par famille d&apos;équipement : compte de vente, libellés, ligne offerte</h3>
          <Link to="/settings/equipements" className="inline-flex items-center gap-1 text-xs text-primary-600 hover:underline">
            <Wrench className="w-3.5 h-3.5" />
            Familles et types d&apos;équipement
          </Link>
        </div>
        <p className="text-xs text-secondary-500 mb-3">
          Contexte « contrat » : chaque ligne d&apos;une facture d&apos;entretien est comptabilisée sur le compte de vente de sa famille,
          celle que votre comptable retrouvera dans les statistiques Pennylane. Sans compte, Pennylane applique son compte par défaut.
          Les devis (articles du catalogue) et les travaux auront leur propre affectation.
          {chart.length === 0 && (
            <> Aucun compte coché en colonne « Contrat » du plan comptable : toute la classe 7 est proposée (Paramètres → Plan comptable pour la réduire).</>
          )}
        </p>
        {accountsError && (
          <p className={`${ERROR_CLASS} mb-3`}>Comptes Pennylane indisponibles : {accountsError.message || 'erreur'}</p>
        )}
        <TemplatesSection
          categories={categories}
          typesByCategory={typesByCategory}
          value={form.templates_by_category}
          onChange={setTemplate}
          errors={errors.templates}
          ledger={{
            value: form.ledger_by_category,
            options: accountOptions,
            onChange: setLedgerForCategory,
            disabled: loadingAccounts,
          }}
        />
        <div className="mt-6 grid sm:grid-cols-2 gap-4">
          <div>
            <label className={LABEL_CLASS}>Pièces de rechange — compte de vente</label>
            <Combobox
              value={form.ledger_parts || ''}
              onChange={(v) => setForm({ ...form, ledger_parts: v })}
              disabled={loadingAccounts}
              libelle="Pièces de rechange — compte de vente"
              options={[
                { value: '', label: '— Compte par défaut Pennylane —' },
                ...accountOptions.map((a) => ({ value: a.number, label: `${a.number} · ${a.label}` })),
              ]}
            />
            <p className={HINT_CLASS}>Pièces facturées avec l&apos;entretien (certificat), quelle que soit la famille.</p>
          </div>
        </div>
      </section>

      {moduleActif(settings, 'aides') && (
        <section className={form.enabled ? '' : 'opacity-50 pointer-events-none'}>
          <h3 className={SECTION_TITLE}>Devis — prime CEE</h3>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Prime CEE — compte de vente</label>
              <Combobox
                value={form.ledger_aide || ''}
                onChange={(v) => setForm({ ...form, ledger_aide: v })}
                disabled={loadingAccounts}
                libelle="Prime CEE — compte de vente"
                options={[
                  { value: '', label: '— Compte par défaut Pennylane —' },
                  ...comptesDevis.map((a) => ({ value: a.number, label: `${a.number} · ${a.label}` })),
                ]}
              />
              <p className={HINT_CLASS}>Appliqué à la ligne de prime des devis envoyés dans Pennylane et des factures SAV.</p>
            </div>
          </div>
        </section>
      )}

      <div className="flex justify-end gap-2 pt-4 border-t border-secondary-200">
        <button
          type="button"
          onClick={() => setForm(initial)}
          disabled={!isDirty || isSaving}
          className="px-4 py-2 text-sm text-secondary-600 hover:bg-secondary-50 rounded-md disabled:opacity-50"
        >
          Annuler
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={!isDirty || !isValid || isSaving}
          className="px-4 py-2 text-sm bg-primary-600 text-white rounded-md hover:bg-primary-700 disabled:opacity-50"
        >
          {isSaving ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </div>
    </div>
  );
}

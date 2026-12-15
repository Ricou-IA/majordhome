/**
 * SegmentFields.jsx — critères d'un segment de destinataires.
 */

import { ListeChoix } from '@/components/ui/liste-choix';
import { DateInput } from '@/components/ui/date-input';
import { useMemo } from 'react';
import { Loader2, Eye } from 'lucide-react';
import { Button } from '@components/ui/button';
import {
  CLIENT_BASE_KINDS, CONTRACT_STATUSES, HOUSING_TYPES, DPE_RATINGS,
  LEAD_SOURCES, ORDER_BY_OPTIONS, parseCsvList, arrayToCsv,
} from './segmentBuilder.constants';
import { RadioGroup, CheckboxList, EquipmentTypePicker, NumberInput, TextInputRow } from './SegmentInputs';

// ----------------------------------------------------------------------------
// BLOC 1 — Population
// ----------------------------------------------------------------------------
export function ClientsBaseFields({ filters, set }) {
  const base = filters.base || {};
  return (
    <div className="space-y-3">
      <RadioGroup
        label="Population"
        options={CLIENT_BASE_KINDS}
        value={base.kind || 'all'}
        onChange={(v) => {
          // reset contract_statuses if changing kind
          if (v === 'has_contract') {
            set(['base'], { kind: 'has_contract', contract_statuses: base.contract_statuses || ['active'] });
          } else {
            set(['base'], { kind: v });
          }
        }}
      />
      {base.kind === 'has_contract' && (
        <>
          <CheckboxList
            label="Statuts de contrat"
            options={CONTRACT_STATUSES}
            values={base.contract_statuses || []}
            onChange={(v) => set(['base', 'contract_statuses'], v)}
          />
          <label className="flex items-center gap-2 text-sm text-secondary-700">
            <input
              type="checkbox"
              checked={!!base.exclude_with_active}
              onChange={(e) => set(['base', 'exclude_with_active'], e.target.checked || null)}
              className="rounded border-secondary-300"
            />
            Exclure les clients ayant aussi un contrat actif
          </label>
        </>
      )}
    </div>
  );
}

export function LeadsBaseFields({ filters, set, leadStatuses }) {
  const base = filters.base || {};
  const statusIds = base.status_ids || [];
  const selectedStatuses = leadStatuses.filter((s) => statusIds.includes(s.id));
  const hasDevis = selectedStatuses.some((s) => s.label === 'Devis envoyé');
  const hasRdv = selectedStatuses.some((s) => s.label === 'RDV planifié');
  return (
    <div className="space-y-3">
      <CheckboxList
        label="Statuts leads"
        options={leadStatuses.map((s) => ({ value: s.id, label: s.label }))}
        values={statusIds}
        onChange={(v) => set(['base', 'status_ids'], v)}
      />
      <div>
        <p className="text-xs text-secondary-500 mb-1">
          Depuis combien de jours le lead est-il <em>actuellement</em> à ce statut (reset à chaque changement de statut)
        </p>
        <div className="grid grid-cols-2 gap-2">
          <NumberInput
            label="Depuis au moins (jours)"
            value={base.days_in_status_min}
            onChange={(v) => set(['base', 'days_in_status_min'], v)}
            placeholder="Ex: 7"
          />
          <NumberInput
            label="Depuis au plus (jours)"
            value={base.days_in_status_max}
            onChange={(v) => set(['base', 'days_in_status_max'], v)}
            placeholder="Ex: 14"
          />
        </div>
      </div>
      {hasDevis && (
        <div>
          <p className="text-xs text-secondary-500 mb-1">Filtre basé sur la date d&apos;envoi du devis (colonne dédiée)</p>
          <div className="grid grid-cols-2 gap-2">
            <NumberInput
              label="Devis envoyé il y a au moins (jours)"
              value={base.days_since_quote_min}
              onChange={(v) => set(['base', 'days_since_quote_min'], v)}
            />
            <NumberInput
              label="Devis envoyé il y a au plus (jours)"
              value={base.days_since_quote_max}
              onChange={(v) => set(['base', 'days_since_quote_max'], v)}
            />
          </div>
        </div>
      )}
      {hasRdv && (
        <div>
          <p className="text-xs text-secondary-500 mb-1">Filtre basé sur la date du RDV</p>
          <div className="grid grid-cols-2 gap-2">
            <NumberInput
              label="RDV il y a au moins (jours)"
              value={base.days_since_appointment_min}
              onChange={(v) => set(['base', 'days_since_appointment_min'], v)}
            />
            <NumberInput
              label="RDV il y a au plus (jours)"
              value={base.days_since_appointment_max}
              onChange={(v) => set(['base', 'days_since_appointment_max'], v)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------
// BLOC 2 — Attributes
// ----------------------------------------------------------------------------
export function AttributesFields({ filters, set, audience, leadSources, leadCommercials, groupedEquipmentTypes }) {
  const a = filters.attributes || {};
  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <TextInputRow
          label="Villes (séparées par virgule)"
          value={arrayToCsv(a.cities)}
          onChange={(v) => set(['attributes', 'cities'], parseCsvList(v))}
          placeholder="Gaillac, Albi, Castres"
        />
        <TextInputRow
          label="Codes postaux (séparés par virgule)"
          value={arrayToCsv(a.postal_codes)}
          onChange={(v) => set(['attributes', 'postal_codes'], parseCsvList(v))}
          placeholder="81000, 81100"
        />
      </div>
      <EquipmentTypePicker
        groupedTypes={groupedEquipmentTypes}
        values={a.equipment_type_ids}
        onChange={(v) => set(['attributes', 'equipment_type_ids'], v)}
        audience={audience}
      />
      {audience === 'leads' && (
        <TextInputRow
          label="Zones (séparées par virgule)"
          value={arrayToCsv(a.zones)}
          onChange={(v) => set(['attributes', 'zones'], parseCsvList(v))}
          placeholder="zone_1, zone_2"
        />
      )}
      {audience === 'clients' && (
        <>
          <CheckboxList
            label="Types de logement"
            options={HOUSING_TYPES}
            values={a.housing_types || []}
            onChange={(v) => set(['attributes', 'housing_types'], v)}
          />
          <CheckboxList
            label="Classe DPE"
            options={DPE_RATINGS}
            values={a.dpe_ratings || []}
            onChange={(v) => set(['attributes', 'dpe_ratings'], v)}
          />
          <div className="grid sm:grid-cols-2 gap-3">
            <NumberInput label="Surface min (m²)" value={a.surface_min} onChange={(v) => set(['attributes', 'surface_min'], v)} />
            <NumberInput label="Année de construction ≤" value={a.construction_year_max} onChange={(v) => set(['attributes', 'construction_year_max'], v)} />
          </div>
          <CheckboxList
            label="Source de lead"
            options={LEAD_SOURCES}
            values={a.lead_sources || []}
            onChange={(v) => set(['attributes', 'lead_sources'], v)}
          />
          <div className="grid sm:grid-cols-2 gap-3">
            <TextInputRow
              label="Tags — au moins un"
              value={arrayToCsv(a.tags_any)}
              onChange={(v) => set(['attributes', 'tags_any'], parseCsvList(v))}
              placeholder="vip, senior"
            />
            <TextInputRow
              label="Tags — tous requis"
              value={arrayToCsv(a.tags_all)}
              onChange={(v) => set(['attributes', 'tags_all'], parseCsvList(v))}
              placeholder="a_relancer"
            />
          </div>
        </>
      )}
      {audience === 'leads' && (
        <>
          {leadSources?.length > 0 && (
            <CheckboxList
              label="Source (leads)"
              options={leadSources.map((s) => ({ value: s.id, label: s.label || s.name || s.id }))}
              values={a.source_ids || []}
              onChange={(v) => set(['attributes', 'source_ids'], v)}
            />
          )}
          <div className="grid sm:grid-cols-3 gap-3">
            <TextInputRow
              label="Meta campaign_id"
              value={arrayToCsv(a.meta_campaign_ids)}
              onChange={(v) => set(['attributes', 'meta_campaign_ids'], parseCsvList(v))}
            />
            <TextInputRow
              label="Meta adset_id"
              value={arrayToCsv(a.meta_adset_ids)}
              onChange={(v) => set(['attributes', 'meta_adset_ids'], parseCsvList(v))}
            />
            <TextInputRow
              label="Meta ad_id"
              value={arrayToCsv(a.meta_ad_ids)}
              onChange={(v) => set(['attributes', 'meta_ad_ids'], parseCsvList(v))}
            />
          </div>
          {leadCommercials?.length > 0 && (
            <CheckboxList
              label="Commercial assigné"
              options={leadCommercials.map((c) => ({ value: c.id, label: c.full_name || c.email || c.id }))}
              values={a.assigned_user_ids || []}
              onChange={(v) => set(['attributes', 'assigned_user_ids'], v)}
            />
          )}
          <NumberInput
            label="Revenue estimé minimum (€)"
            value={a.estimated_revenue_min}
            onChange={(v) => set(['attributes', 'estimated_revenue_min'], v)}
          />
        </>
      )}
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-secondary-600 mb-1">Créé depuis</label>
          <DateInput
            libelle="Créé depuis"
            value={a.created_between?.from || ''}
            onChange={(v) => set(['attributes', 'created_between', 'from'], v || null)}
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-secondary-600 mb-1">Créé jusqu&apos;au</label>
          <DateInput
            libelle="Créé jusqu'au"
            value={a.created_between?.to || ''}
            onChange={(v) => set(['attributes', 'created_between', 'to'], v || null)}
          />
        </div>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------
// BLOC 3 — Mailing history
// ----------------------------------------------------------------------------
export function MailingHistoryFields({ filters, set, campaigns }) {
  const h = filters.mailing_history || {};
  const campaignOptions = useMemo(
    () => (campaigns || []).map((c) => ({ value: c.label, label: c.label })),
    [campaigns]
  );
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm text-secondary-700">
        <input
          type="checkbox"
          checked={h.exclude_current_campaign !== false}
          onChange={(e) => set(['mailing_history', 'exclude_current_campaign'], e.target.checked)}
          className="rounded border-secondary-300"
        />
        Exclure les destinataires ayant déjà reçu la <strong>campagne courante</strong>
      </label>
      <CheckboxList
        label="Exclure ceux ayant reçu une de ces campagnes"
        options={campaignOptions}
        values={h.exclude_campaigns || []}
        onChange={(v) => set(['mailing_history', 'exclude_campaigns'], v)}
      />
      {(h.exclude_campaigns?.length || 0) > 0 && (
        <NumberInput
          label="…dans les N derniers jours (optionnel, sinon exclusion totale)"
          value={h.exclude_within_days}
          onChange={(v) => set(['mailing_history', 'exclude_within_days'], v)}
          placeholder="Ex: 30"
        />
      )}
      <NumberInput
        label="Cooldown toute campagne confondue (N jours sans aucun mail)"
        value={h.cooldown_any_campaign_days}
        onChange={(v) => set(['mailing_history', 'cooldown_any_campaign_days'], v)}
      />
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-secondary-600 mb-1">A ouvert la campagne</label>
          <ListeChoix
            libelle="A ouvert la campagne"
            value={h.include_opened_campaign || ''}
            onChange={(v) => set(['mailing_history', 'include_opened_campaign'], v || null)}
            options={[{ value: '', label: '—' }, ...campaignOptions.map((c) => ({ value: c.value, label: c.label }))]}
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-secondary-600 mb-1">A cliqué sur la campagne</label>
          <ListeChoix
            libelle="A cliqué sur la campagne"
            value={h.include_clicked_campaign || ''}
            onChange={(v) => set(['mailing_history', 'include_clicked_campaign'], v || null)}
            options={[{ value: '', label: '—' }, ...campaignOptions.map((c) => ({ value: c.value, label: c.label }))]}
          />
        </div>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------
// BLOC 4 — Preview
// ----------------------------------------------------------------------------
export function PreviewFields({ filters, set, count, countLoading, previewRows, previewLoading, showPreview, setShowPreview }) {
  const limits = filters.limits || {};
  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-secondary-600 mb-1">Trier par</label>
          <ListeChoix
            libelle="Trier par"
            value={limits.order_by || 'recency_desc'}
            onChange={(v) => set(['limits', 'order_by'], v)}
            options={ORDER_BY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          />
        </div>
        <NumberInput
          label="Limite destinataires (vide = tous)"
          value={limits.max}
          onChange={(v) => set(['limits', 'max'], v)}
          placeholder="Ex: 500"
        />
      </div>

      <div className="flex items-center justify-between border-t pt-3">
        <div className="text-sm text-secondary-700">
          {countLoading ? (
            <span className="inline-flex items-center gap-1"><Loader2 className="w-4 h-4 animate-spin" /> Calcul…</span>
          ) : (
            <span>
              <strong>{count ?? '—'}</strong> destinataire{(count ?? 0) > 1 ? 's' : ''} correspondant
            </span>
          )}
        </div>
        <Button size="sm" variant="secondary" onClick={() => setShowPreview(!showPreview)}>
          <Eye className="w-4 h-4 mr-1" />
          {showPreview ? 'Masquer' : 'Aperçu'}
        </Button>
      </div>

      {showPreview && (
        <div className="border rounded-lg overflow-hidden">
          {previewLoading ? (
            <div className="p-4 text-center text-sm text-secondary-500">
              <Loader2 className="w-4 h-4 inline mr-2 animate-spin" /> Chargement preview…
            </div>
          ) : previewRows.length === 0 ? (
            <div className="p-4 text-center text-sm text-secondary-500">Aucun destinataire</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-secondary-50 text-xs text-secondary-600 uppercase">
                <tr>
                  <th className="text-left px-3 py-2">Nom</th>
                  <th className="text-left px-3 py-2">Email</th>
                </tr>
              </thead>
              <tbody>
                {previewRows.slice(0, 20).map((r) => (
                  <tr key={r.recipient_id} className="border-t">
                    <td className="px-3 py-1.5">{r.display_name || `${r.first_name || ''} ${r.last_name || ''}`.trim() || '—'}</td>
                    <td className="px-3 py-1.5 text-secondary-600">{r.email}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

import { useState, useMemo, useCallback } from 'react';
import { toast } from 'sonner';
import { X, Loader2, Users, Filter, History, Eye } from 'lucide-react';
import { Button } from '@components/ui/button';
import { useAuth } from '@contexts/AuthContext';
import { useMailSegments, useSegmentCount, useSegmentPreview } from '@hooks/useMailSegments';
import { useMailCampaigns } from '@hooks/useMailCampaigns';
import { useLeadStatuses, useLeadSources, useLeadCommercials } from '@hooks/useLeads';
import { useEquipmentReferential } from '@hooks/useEquipmentReferential';
import { grouperTypesParCategorie } from '@/lib/equipmentReferential';
import { useDebounce } from '@hooks/useDebounce';
import { AUDIENCES, buildEmptyFilters, updateFilters } from './segmentBuilder.constants';
import { Section, RadioGroup } from './SegmentInputs';
import { ClientsBaseFields, LeadsBaseFields, AttributesFields, MailingHistoryFields, PreviewFields } from './SegmentFields';

/**
 * SegmentBuilderDrawer — builder à facettes (4 blocs) pour composer un segment
 * de ciblage mailing et le sauvegarder dans majordhome.mail_segments.
 */
export default function SegmentBuilderDrawer({ initial = null, onClose, onSaved }) {
  const { organization } = useAuth();
  const orgId = organization?.id;

  const { createSegment, updateSegment, isMutating } = useMailSegments(orgId);

  // ------------------------------------------------------------------
  // État du formulaire
  // ------------------------------------------------------------------
  const [name, setName] = useState(initial?.name || '');
  const [description, setDescription] = useState(initial?.description || '');
  const [filters, setFilters] = useState(() => initial?.filters || buildEmptyFilters('clients'));

  const audience = filters.audience || 'clients';

  const setAudience = useCallback((aud) => {
    setFilters(buildEmptyFilters(aud));
  }, []);

  const set = useCallback((path, value) => {
    setFilters((f) => updateFilters(f, path, value));
  }, []);

  // ------------------------------------------------------------------
  // Données de référence
  // ------------------------------------------------------------------
  const { statuses: leadStatuses } = useLeadStatuses();
  const { sources: leadSources } = useLeadSources();
  const { commercials: leadCommercials } = useLeadCommercials(orgId);
  const { campaigns } = useMailCampaigns(orgId);
  const { equipmentTypes, index: referentiel } = useEquipmentReferential();

  // Types d'équipement groupés par catégorie (même source/grouping que la fiche lead)
  const groupedEquipmentTypes = useMemo(
    () => grouperTypesParCategorie(referentiel, equipmentTypes),
    [referentiel, equipmentTypes],
  );

  // ------------------------------------------------------------------
  // Compteur + preview (debounced)
  // ------------------------------------------------------------------
  const debouncedFilters = useDebounce(filters, 400);

  const { data: recipientCount, isLoading: countLoading } = useSegmentCount({
    filters: debouncedFilters,
    orgId,
    enabled: !!orgId,
  });

  const [showPreview, setShowPreview] = useState(false);
  const { data: previewRows, isLoading: previewLoading } = useSegmentPreview({
    filters: debouncedFilters,
    orgId,
    limit: 20,
    enabled: !!orgId && showPreview,
  });

  // ------------------------------------------------------------------
  // Sauvegarde
  // ------------------------------------------------------------------
  const handleSave = async () => {
    if (!name.trim()) {
      toast.error('Donne un nom au segment');
      return;
    }
    const payload = {
      name: name.trim(),
      description: description.trim() || null,
      audience,
      filters,
    };
    try {
      // `onSaved(ligne)` : la page du mail choisit le segment qu'elle vient de faire créer.
      const ligne = initial?.id
        ? await updateSegment({ id: initial.id, patch: payload })
        : await createSegment(payload);
      onSaved?.(ligne);
      onClose();
    } catch {
      // toast déjà affiché par le hook
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-stretch justify-end">
      <div className="bg-white shadow-xl w-full max-w-3xl flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b bg-gradient-to-r from-primary-50 to-white">
          <div className="min-w-0">
            <h2 className="text-xl font-bold text-secondary-900 flex items-center gap-2">
              <Filter className="w-5 h-5 text-primary-600" />
              {initial ? 'Éditer le segment' : 'Nouveau segment'}
            </h2>
            <p className="text-xs text-secondary-500 mt-1">
              Builder de ciblage — le segment sera enregistré dans le catalogue et réutilisable en envoi manuel ou campagne automatique.
            </p>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-secondary-100 rounded" aria-label="Fermer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body scrollable */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Identité du segment */}
          <Section title="Identité" icon={<Users className="w-4 h-4" />} defaultOpen>
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-secondary-700 mb-1">Nom du segment *</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex: Clients DPE E/F chauffage gaz"
                  className="w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm focus:border-primary-500 focus:ring-1 focus:ring-primary-500"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-secondary-700 mb-1">Description</label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Note libre pour retrouver ce segment plus tard…"
                  rows={2}
                  className="w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm focus:border-primary-500 focus:ring-1 focus:ring-primary-500"
                />
              </div>
              <RadioGroup
                label="Audience"
                options={AUDIENCES}
                value={audience}
                onChange={setAudience}
                disabled={!!initial?.is_preset}
              />
            </div>
          </Section>

          {/* BLOC 1 — Population */}
          <Section title="1. Population" icon={<Users className="w-4 h-4" />} defaultOpen>
            {audience === 'clients' ? (
              <ClientsBaseFields filters={filters} set={set} />
            ) : (
              <LeadsBaseFields filters={filters} set={set} leadStatuses={leadStatuses} />
            )}
          </Section>

          {/* BLOC 2 — Attributs */}
          <Section title="2. Attributs (filtres additionnels, tous optionnels)" icon={<Filter className="w-4 h-4" />}>
            <AttributesFields
              filters={filters}
              set={set}
              audience={audience}
              leadSources={leadSources}
              leadCommercials={leadCommercials}
              groupedEquipmentTypes={groupedEquipmentTypes}
            />
          </Section>

          {/* BLOC 3 — Historique mailing */}
          <Section title="3. Historique mailing" icon={<History className="w-4 h-4" />}>
            <MailingHistoryFields filters={filters} set={set} campaigns={campaigns} />
          </Section>

          {/* BLOC 4 — Preview + tri/limite */}
          <Section title="4. Preview" icon={<Eye className="w-4 h-4" />} defaultOpen>
            <PreviewFields
              filters={filters}
              set={set}
              count={recipientCount}
              countLoading={countLoading}
              previewRows={previewRows || []}
              previewLoading={previewLoading}
              showPreview={showPreview}
              setShowPreview={setShowPreview}
            />
          </Section>
        </div>

        {/* Footer actions */}
        <div className="p-4 border-t bg-secondary-50 flex items-center justify-between gap-3">
          <div className="text-sm text-secondary-600">
            {countLoading ? (
              <span className="inline-flex items-center gap-1">
                <Loader2 className="w-4 h-4 animate-spin" />
                Calcul…
              </span>
            ) : recipientCount !== undefined && recipientCount !== null ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-primary-100 text-primary-700 font-semibold">
                {recipientCount} destinataire{recipientCount > 1 ? 's' : ''}
              </span>
            ) : null}
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose} disabled={isMutating}>Annuler</Button>
            <Button onClick={handleSave} disabled={isMutating || !name.trim()}>
              {isMutating ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              {initial ? 'Enregistrer' : 'Créer le segment'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}


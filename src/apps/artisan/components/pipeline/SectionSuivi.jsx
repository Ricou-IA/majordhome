/**
 * SectionSuivi.jsx — suivi du lead : appels, rendez-vous, devis.
 */

import { DateInput } from '@/components/ui/date-input';
import { Phone, PhoneOutgoing, PhoneForwarded, Mail, MailCheck, Plus } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { FormField, SectionTitle } from '@/apps/artisan/components/FormFields';

// ============================================================================
// SUIVI PIPELINE (dates)
// ============================================================================

export const SectionSuivi = ({ form, setField, currentStatus, isWon, lead, onLogCall, onLogFollowup, callActivities = [], followupActivities = [], mailingCampaigns = [] }) => (
  <>
    <SectionTitle>Suivi pipeline</SectionTitle>

    {/* Contacté uniquement : liste appels + bouton ajouter + checkbox mail */}
    {currentStatus.display_order === 2 && (
      <div className="space-y-2">
        {/* Header appels + bouton */}
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium text-secondary-700 flex items-center gap-1.5">
            <Phone className="h-4 w-4 text-amber-500" />
            Appels ({lead?.call_count || 0})
          </span>
          {onLogCall && (
            <button
              type="button"
              onClick={onLogCall}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-700 bg-amber-100 hover:bg-amber-200 rounded-lg transition-colors"
            >
              <Plus className="h-3 w-3" />
              Appel
            </button>
          )}
        </div>

        {/* Liste des appels */}
        {callActivities.length > 0 ? (
          <div className="space-y-1">
            {callActivities.map((act) => {
              const isNoAnswer = act.description?.includes('Pas de réponse');
              const isCallback = act.description?.includes('rappeler');
              return (
                <div key={act.id} className="flex items-center gap-2 py-1.5 px-3 bg-secondary-50 rounded-lg text-sm">
                  <PhoneOutgoing className={`h-3.5 w-3.5 shrink-0 ${isNoAnswer ? 'text-red-400' : isCallback ? 'text-amber-500' : 'text-secondary-400'}`} />
                  <span className="text-secondary-500 tabular-nums">
                    {new Date(act.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}
                  </span>
                  <span className={`font-medium ${isNoAnswer ? 'text-red-600' : isCallback ? 'text-amber-600' : 'text-secondary-600'}`}>
                    {isNoAnswer ? 'Pas de réponse' : isCallback ? 'À rappeler' : (act.description || 'Appel')}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-secondary-400 italic px-3">Aucun appel enregistré</p>
        )}

        {/* Checkbox mail envoyé (manuel par le commercial) */}
        <div className="flex items-center gap-2 py-2 px-3 bg-secondary-50 rounded-lg">
          <Checkbox
            id="email_sent"
            checked={form.email_sent || false}
            onCheckedChange={(checked) => setField('email_sent', !!checked)}
          />
          <Label htmlFor="email_sent" className="flex items-center gap-2 text-sm cursor-pointer">
            <MailCheck className="h-4 w-4 text-blue-500" />
            Mail envoyé
          </Label>
        </div>

      </div>
    )}

    {/* Tag mailing relance contacté (statut Contacté uniquement) */}
    {currentStatus.display_order === 2 && mailingCampaigns.filter(mc => mc.campaign_name?.includes('Contacté')).length > 0 && (
      <div className="space-y-1 mt-2">
        {mailingCampaigns.filter(mc => mc.campaign_name?.includes('Contacté')).map((mc, i) => (
          <div key={i} className="flex items-center gap-2 py-2 px-3 bg-indigo-50 rounded-lg">
            <Mail className="h-4 w-4 text-indigo-500" />
            <span className="text-sm text-indigo-700 font-medium">Mailing Relance</span>
            <span className="text-xs text-indigo-400">{new Date(mc.sent_at).toLocaleDateString('fr-FR')}</span>
          </div>
        ))}
      </div>
    )}

    {/* RDV planifié : date du RDV */}
    {currentStatus.display_order >= 3 && (
      <FormField label="Date du RDV" className="mt-3">
        <DateInput
          libelle="Date du RDV"
          value={form.appointment_date}
          onChange={(v) => setField('appointment_date', v)}
        />
      </FormField>
    )}

    {/* Date d'envoi devis : retiree de l'UI (2026-05-27).
        PL est canonical ; chaque date est lisible dans LinkedQuotesPanel.
        Colonne leads.quote_sent_date preservee en DB pour historique. */}

    {/* Devis envoyé : suivi relances */}
    {currentStatus.display_order >= 4 && !isWon && (
      <div className="space-y-2 mt-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium text-secondary-700 flex items-center gap-1.5">
            <PhoneForwarded className="h-4 w-4 text-purple-500" />
            Relances ({lead?.followup_count || 0})
          </span>
          {onLogFollowup && (
            <button
              type="button"
              onClick={onLogFollowup}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-purple-700 bg-purple-100 hover:bg-purple-200 rounded-lg transition-colors"
            >
              <Plus className="h-3 w-3" />
              Relance
            </button>
          )}
        </div>

        {followupActivities.length > 0 ? (
          <div className="space-y-1">
            {followupActivities.map((act) => (
              <div key={act.id} className="flex items-center gap-2 py-1.5 px-3 bg-secondary-50 rounded-lg text-sm">
                <PhoneForwarded className="h-3.5 w-3.5 shrink-0 text-purple-400" />
                <span className="text-secondary-500 tabular-nums">
                  {new Date(act.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}
                </span>
                <span className="font-medium text-secondary-600 truncate">
                  {act.description || 'Relance'}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-secondary-400 italic px-3">Aucune relance enregistrée</p>
        )}
      </div>
    )}

    {/* Tag mailing relance devis (après relances tel, statut Devis envoyé) */}
    {currentStatus.display_order === 4 && mailingCampaigns.filter(mc => mc.campaign_name?.includes('Devis')).length > 0 && (
      <div className="space-y-1 mt-2">
        {mailingCampaigns.filter(mc => mc.campaign_name?.includes('Devis')).map((mc, i) => (
          <div key={i} className="flex items-center gap-2 py-2 px-3 bg-amber-50 rounded-lg">
            <Mail className="h-4 w-4 text-amber-500" />
            <span className="text-sm text-amber-700 font-medium">Mailing Relance Devis</span>
            <span className="text-xs text-amber-400">{new Date(mc.sent_at).toLocaleDateString('fr-FR')}</span>
          </div>
        ))}
      </div>
    )}

    {/* Date de signature : retiree de l'UI (2026-05-27).
        PL ne fournit pas de timestamp de signature fiable ; le moment
        signature = quand le devis PL passe en "accepted" (visible dans
        LinkedQuotesPanel). Colonne leads.won_date preservee en DB. */}
  </>
);

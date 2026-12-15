/**
 * PricingSettings.jsx — Gestion de la grille tarifaire (per-org)
 * ============================================================================
 * Module Entretiens & Contrats. Onglets : Zones / Grille tarifaire / Remises /
 * Options / Durées d'entretien. Toutes les écritures passent par `pricingService`
 * + RLS policies org_id.
 * Le référentiel des types (catégories, types : code, libellé) est un réglage du
 * SOCLE, dans Settings → Mon activité (ActiviteSettings.jsx) — regroupement par
 * module du 2026-09-13. Ici on ne fait que VALORISER ces types : prix par zone,
 * remises, options, et durées/saisonnalité d'entretien (pricing/DureesTab.jsx).
 * ============================================================================
 */

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { usePricingAdmin } from '@hooks/usePricing';
import { Loader2, MapPin, Grid3x3, Percent, Sparkles, Timer } from 'lucide-react';
import { DureesPanel } from './pricing/DureesTab';
import { ZonesPanel } from './pricing/ZonesPanel';
import { RatesPanel } from './pricing/RatesPanel';
import { DiscountsPanel } from './pricing/DiscountsPanel';
import { ExtrasPanel } from './pricing/ExtrasPanel';

const TABS = [
  { key: 'zones', label: 'Zones', icon: MapPin },
  { key: 'rates', label: 'Grille tarifaire', icon: Grid3x3 },
  { key: 'discounts', label: 'Remises volume', icon: Percent },
  { key: 'extras', label: 'Options', icon: Sparkles },
  { key: 'durees', label: 'Durées d\'entretien', icon: Timer },
];

// =============================================================================
// Page principale
// =============================================================================

export default function PricingSettings() {
  const [tab, setTab] = useState('zones');
  const admin = usePricingAdmin();

  if (!admin.orgId) {
    return (
      <div className="card text-center py-12 text-secondary-500">
        Chargement de l&apos;organisation...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-secondary-500">
        <Link to="/settings" className="hover:text-secondary-700">Paramètres</Link>
        <span>/</span>
        <span className="text-secondary-900">Tarification</span>
      </div>

      <div>
        <h1 className="text-2xl font-bold text-secondary-900">Tarification</h1>
        <p className="text-secondary-600">Ce que vaut l&apos;entretien de chaque type d&apos;équipement : zones, grille de prix, remises, options, durées. Les types eux-mêmes s&apos;ajoutent dans Paramètres → Mon activité.</p>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-secondary-200 overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors flex items-center gap-2 whitespace-nowrap ${
              tab === t.key
                ? 'border-primary-500 text-primary-700'
                : 'border-transparent text-secondary-500 hover:text-secondary-700'
            }`}
          >
            <t.icon className="w-4 h-4" />
            {t.label}
          </button>
        ))}
      </div>

      {/* Contenu */}
      {admin.isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="w-6 h-6 text-primary-600 animate-spin" />
        </div>
      ) : (
        <div className="card">
          {tab === 'zones' && <ZonesPanel admin={admin} />}
          {tab === 'rates' && <RatesPanel admin={admin} />}
          {tab === 'discounts' && <DiscountsPanel admin={admin} />}
          {tab === 'extras' && <ExtrasPanel admin={admin} />}
          {tab === 'durees' && <DureesPanel admin={admin} />}
        </div>
      )}
    </div>
  );
}


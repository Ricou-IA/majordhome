import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '@contexts/AuthContext';
import { ROLE_LABELS } from '@lib/permissions';
import { modulesVisibles } from '@/lib/modules';
import { filtrerReglages } from '@/lib/rechercheReglages';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { useCanAccess } from '@hooks/usePermissions';
import { useAbonnement } from '@hooks/useAbonnement';
import { abonnementConcerne } from '@/lib/abonnement';
import DemarrageCard from './settings/DemarrageCard';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardHeader } from '@/components/ui/card';
import {
  Building2,
  ChevronRight,
  Search,
  Users,
  Shield,
  Wrench,
  Truck,
  Calculator,
  CreditCard,
  Route,
  CalendarClock,
  Mail,
  MessageSquare,
  Sun,
  Thermometer,
  Receipt,
  BookOpen,
  ClipboardCheck,
  Flame,
  Phone,
  Snowflake,
  Sparkles,
  FileSignature,
  ShoppingCart,
  Layers,
  HelpCircle,
} from 'lucide-react';

// =============================================================================
// PAGE SETTINGS — un groupe par module de l'offre (registre src/lib/modules.js)
// =============================================================================

// Le registre est un module pur : il nomme ses icônes, la page les résout.
// ⚠️ Toute icône citée dans modules.js doit être listée ici, sinon la tuile
// affiche un « ? » (HelpCircle) — vécu sur Facturation Pennylane, 2026-09-21.
const ICONS = { Building2, Users, Shield, Wrench, Truck, Calculator, Route, CalendarClock, Mail, MessageSquare, Sun, Thermometer, Receipt, BookOpen, ClipboardCheck, Flame, Phone, Snowflake, FileSignature, ShoppingCart, Layers, Sparkles, CreditCard };

export default function Settings() {
  const { organization, effectiveRole, orgRole, isOrgAdmin } = useAuth();
  const { settings } = useOrgSettings();
  const { can } = useCanAccess();
  const { etat } = useAbonnement();

  // Socle en tête, puis les modules ; un module sans tuile visible pour ce rôle
  // n'affiche pas son en-tête. Modules opt-in (Maintenance) seulement s'ils sont
  // activés ; une org sans CRM ne voit que les tuiles `horsCrm`. Une tuile `acces`
  // (champ `acces` de modules.js) s'ouvre au rôle qui a ce droit.
  const tousLesGroupes = modulesVisibles(settings, { isOrgAdmin, can, abonnement: etat?.en_service === true && abonnementConcerne(etat) });
  // Retrouver un réglage par son nom (brief UX P2-01) : filtre titres, descriptions et modules.
  const [recherche, setRecherche] = useState('');
  const groupes = filtrerReglages(tousLesGroupes, recherche);

  return (
    <div className="space-y-6">
      {/* Header */}
      <PageHeader title="Paramètres" />

      {/* Organisation info */}
      {organization && (
        <div className="card">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-xl bg-secondary-100 flex items-center justify-center">
              <Building2 className="w-7 h-7 text-secondary-500" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-secondary-900">
                {organization.name}
              </h2>
              <p className="text-sm text-secondary-600">
                Votre rôle : {orgRole
                  ? orgRole.label
                  : (ROLE_LABELS[effectiveRole] || effectiveRole)}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Ce qu'il reste à renseigner pour démarrer (administrateur) */}
      {isOrgAdmin && <DemarrageCard />}

      {/* Recherche de réglages */}
      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-secondary-400" aria-hidden="true" />
        <input
          type="search"
          value={recherche}
          onChange={(e) => setRecherche(e.target.value)}
          placeholder="Rechercher un réglage (ex. Pennylane, SMS, tournées)"
          aria-label="Rechercher un réglage"
          className="w-full rounded-lg border border-secondary-300 py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
        />
      </div>
      {recherche.trim() && groupes.length === 0 && (
        <p className="text-sm text-secondary-500">Aucun réglage ne correspond à « {recherche.trim()} ».</p>
      )}

      {/* Un groupe par module */}
      {groupes.map((m) => (
        <Card key={m.key} as="section" className="overflow-hidden">
          <CardHeader title={m.label} subtitle={m.description || undefined} />
          <ul className="grid border-t border-secondary-100 sm:grid-cols-2">
            {m.tiles.map((t) => {
              const Icon = ICONS[t.icon] || HelpCircle;
              return (
                <li key={t.key} className="border-b border-secondary-100 sm:odd:border-r">
                  <NavLink
                    to={t.href}
                    className="flex min-h-[56px] items-center gap-3 px-5 py-3 hover:bg-secondary-50 focus-visible:bg-secondary-50 focus-visible:outline-none"
                  >
                    <Icon className="h-[18px] w-[18px] shrink-0 text-secondary-400" strokeWidth={1.75} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-cell font-semibold text-secondary-900">{t.title}</span>
                      <span className="block text-body-sm text-secondary-500">{t.description}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-secondary-300" aria-hidden="true" />
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </Card>
      ))}

      {/* Aide — emplacement RÉSERVÉ à l'agent d'onboarding (décision Eric,
          2026-09-13) : chantier à part, non commencé. Les deux boutons sont
          volontairement inactifs en attendant ; ne pas retirer le bloc. */}
      <div className="card bg-secondary-50">
        <div className="flex items-start gap-4">
          <div className="w-10 h-10 rounded-lg bg-secondary-100 flex items-center justify-center flex-shrink-0">
            <HelpCircle className="w-5 h-5 text-secondary-500" />
          </div>
          <div>
            <h3 className="font-medium text-secondary-900">
              Besoin d&apos;aide ?
            </h3>
            <p className="text-sm text-secondary-600 mt-1">
              Consultez notre documentation ou contactez le support.
            </p>
            <div className="flex gap-3 mt-3">
              <button className="btn-secondary btn-sm">
                Documentation
              </button>
              <button className="btn-secondary btn-sm">
                Contacter le support
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

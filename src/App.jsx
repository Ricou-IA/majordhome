import { lazy, Suspense } from 'react';
import { Routes, Route } from 'react-router-dom';
import { Loader2 } from 'lucide-react';

// Layouts
import AppLayout from '@layouts/AppLayout';

// Pages publiques
import Login from '@pages/Login';
import ResetPassword from '@pages/ResetPassword';
import CreerMonCompte from '@pages/CreerMonCompte';

// Components
import ProtectedRoute, { PublicOnlyRoute, ClientRoute } from '@components/ProtectedRoute';

// Routes module Artisan
import { artisanRoutes } from '@apps/artisan/routes';

// Routes module Client (portail)
import { clientRoutes } from '@apps/client/routes';
const ClientLayout = lazy(() => import('@apps/client/layouts/ClientLayout'));

// Routes module Voice (PWA compte-rendu vocal)
import { voiceRoutes } from '@apps/voice/routes';
const VoiceLayout = lazy(() => import('@apps/voice/layouts/VoiceLayout'));

// Borne d'atelier du module Maintenance (plein écran, hors AppLayout)
import ModuleGate from '@components/ModuleGate';
import { fonctionIaDeRoute, moduleDeRoute } from '@/lib/modules';
const MaintenanceBorne = lazy(() => import('@apps/maintenance/pages/Borne'));

// Pages utilitaires
import NotFound from '@pages/NotFound';
const PriseRdv = lazy(() => import('@pages/PriseRdv'));
const PvReception = lazy(() => import('@pages/PvReception'));
const AccordDevis = lazy(() => import('@pages/AccordDevis'));
const Mensualisation = lazy(() => import('@pages/Mensualisation'));
// Chantier Gaillac — module PROVISOIRE : lien externe en lecture seule
import { CHANTIER_GAILLAC_ACTIF } from '@apps/chantier-gaillac/config';
const ChantierGaillacPartage = lazy(() => import('@apps/chantier-gaillac/pages/ChantierGaillacPartage'));
import Unauthorized from '@pages/Unauthorized';
import JoinOrganization from '@pages/JoinOrganization';
import AuthCallback from '@pages/AuthCallback';
import { ChargementApp } from '@/components/ui/chargement-app';

// =============================================================================
// APP
// =============================================================================

export default function App() {
  return (
    <Routes>
      {/* ===================================================================
          ROUTES PUBLIQUES
          =================================================================== */}
      
      {/* Login - redirige vers dashboard si déjà connecté */}
      <Route
        path="/login"
        element={
          <PublicOnlyRoute>
            <Login />
          </PublicOnlyRoute>
        }
      />

      {/* Un gérant crée son compte et son entreprise (rien en base avant la confirmation de l'adresse) */}
      <Route
        path="/creer-mon-compte"
        element={
          <PublicOnlyRoute>
            <CreerMonCompte />
          </PublicOnlyRoute>
        }
      />

      {/* Mot de passe oublié */}
      <Route
        path="/forgot-password"
        element={
          <PublicOnlyRoute>
            <ResetPassword />
          </PublicOnlyRoute>
        }
      />

      {/* Reset password (depuis lien email) */}
      <Route
        path="/reset-password"
        element={<ResetPassword />}
      />

      {/* Callback OAuth */}
      <Route
        path="/auth/callback"
        element={<AuthCallback />}
      />

      {/* Chantier Gaillac (provisoire) : suivi en lecture seule pour un tiers (lien secret, sans compte) */}
      {CHANTIER_GAILLAC_ACTIF && (
        <Route
          path="/gaillac/:token"
          element={(
            <Suspense fallback={<ChargementApp sansMenu />}>
              <ChantierGaillacPartage />
            </Suspense>
          )}
        />
      )}

      {/* PV de réception des travaux signé par le client (lien signé, sans compte) */}
      <Route
        path="/pv/:token"
        element={(
          <Suspense fallback={<ChargementApp sansMenu />}>
            <PvReception />
          </Suspense>
        )}
      />

      {/* Devis à accepter ou refuser par le client (lien signé, sans compte) */}
      <Route
        path="/accord/:token"
        element={(
          <Suspense fallback={<ChargementApp sansMenu />}>
            <AccordDevis />
          </Suspense>
        )}
      />

      {/* Paiement de l'entretien en plusieurs fois, mandat SEPA par Stripe (lien signé, sans compte) */}
      <Route
        path="/mensualisation/:token"
        element={(
          <Suspense fallback={<ChargementApp sansMenu />}>
            <Mensualisation />
          </Suspense>
        )}
      />

      {/* Prise de rendez-vous d'entretien par le client (lien signé, sans compte) */}
      <Route
        path="/rdv/:token"
        element={(
          <Suspense fallback={<ChargementApp sansMenu />}>
            <PriseRdv />
          </Suspense>
        )}
      />

      {/* ===================================================================
          ROUTES SEMI-PROTÉGÉES (auth requise, pas d'organisation)
          =================================================================== */}

      {/* Rejoindre une organisation */}
      <Route
        path="/join-organization"
        element={
          <ProtectedRoute requireOrganization={false}>
            <JoinOrganization />
          </ProtectedRoute>
        }
      />

      {/* Accès non autorisé */}
      <Route
        path="/unauthorized"
        element={
          <ProtectedRoute requireOrganization={false}>
            <Unauthorized />
          </ProtectedRoute>
        }
      />

      {/* ===================================================================
          PORTAIL CLIENT (auth + client record requis)
          =================================================================== */}

      <Route
        path="/client"
        element={
          <ClientRoute>
            <Suspense
              fallback={<ChargementApp sansMenu />}
            >
              <ClientLayout />
            </Suspense>
          </ClientRoute>
        }
      >
        {clientRoutes.map((route, index) => (
          <Route
            key={index}
            index={route.index}
            path={route.path}
            element={route.element}
          />
        ))}
      </Route>

      {/* ===================================================================
          PWA VOICE (auth requis, layout fullscreen, whitelist via VoiceAccessGate)
          =================================================================== */}

      <Route
        path="/voice"
        element={
          <ProtectedRoute>
            <Suspense
              fallback={
                <div className="min-h-screen flex items-center justify-center bg-secondary-900">
                  <Loader2 className="w-8 h-8 text-white animate-spin" />
                </div>
              }
            >
              <VoiceLayout />
            </Suspense>
          </ProtectedRoute>
        }
      >
        {voiceRoutes.map((route, index) => (
          <Route
            key={index}
            index={route.index}
            path={route.path}
            element={route.element}
          />
        ))}
      </Route>

      {/* ===================================================================
          BORNE D'ATELIER — module Maintenance (auth + org, plein écran)
          =================================================================== */}

      <Route
        path="/maintenance/borne"
        element={
          <ProtectedRoute>
            <Suspense
              fallback={
                <div className="min-h-screen flex items-center justify-center bg-secondary-900">
                  <Loader2 className="w-8 h-8 text-white animate-spin" />
                </div>
              }
            >
              <ModuleGate module="maintenance" resource="maintenance">
                <MaintenanceBorne />
              </ModuleGate>
            </Suspense>
          </ProtectedRoute>
        }
      />

      {/* ===================================================================
          ROUTES PROTÉGÉES (auth + organisation requises)
          =================================================================== */}

      <Route
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        {/* Routes du module Artisan */}
        {/* Chaque route appartient à un module (src/lib/modules.js) : fermé pour l'org ⇒
            retour à l'accueil. L'index gère lui-même l'accueil (AccueilSelonOrg). */}
        {artisanRoutes.map((route, index) => {
          const module = route.index ? 'socle' : moduleDeRoute(route.path);
          return (
            <Route
              key={index}
              index={route.index}
              path={route.path}
              element={module === 'socle' ? route.element : <ModuleGate module={module} fonctionIa={fonctionIaDeRoute(route.path)}>{route.element}</ModuleGate>}
            />
          );
        })}
      </Route>

      {/* ===================================================================
          404 - PAGE NON TROUVÉE
          =================================================================== */}
      
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

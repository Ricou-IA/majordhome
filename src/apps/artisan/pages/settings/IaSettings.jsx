// src/apps/artisan/pages/settings/IaSettings.jsx
// Paramètres → Fonctions IA → Utilisation de l'IA (/settings/ia) : crédits du mois, consommation par usage et par
// personne, derniers appels. Aucun calcul ici : le solde est celui du serveur (public.ia_solde, action `solde` de
// l'edge ia-notice, useSoldeIa — seule définition) ; les regroupements sont dans src/lib/ia/consommation.js (journal lu
// par useConsommationIa). Page réservée à l'administrateur : non-admin renvoyé à /settings avant toute lecture.
import { Navigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import SettingsPage from './SettingsPage';
import { Card, CardHeader } from '@components/ui/card';
import { KpiCard } from '@components/ui/kpi-card';
import { LignesSquelette } from '@components/ui/squelette';
import { useConsommationIa, useSoldeIa } from '@hooks/useIaNotice';
import { USAGES } from '@/lib/ia/credits';
import { regrouper, derniersAppels, NOM_ANCIEN_MEMBRE } from '@/lib/ia/consommation';
import { formatDateTimeFR } from '@/lib/utils';

const nombre = (n) => new Intl.NumberFormat('fr-FR').format(n);
const STATUTS = { reglee: 'Réglée', annulee: 'Annulée', reservee: 'En cours' };

function Tableau({ colonnes, lignes, vide }) {
  if (lignes.length === 0) return <p className="px-5 pb-5 text-sm text-secondary-500">{vide}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-secondary-200 text-left text-xs text-secondary-500">
            {colonnes.map((c) => (
              <th key={c.cle} className={`px-5 py-2 font-medium ${c.droite ? 'text-right' : ''}`}>{c.titre}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lignes.map((l) => (
            <tr key={l.cle} className="border-b border-secondary-100 last:border-0">
              {colonnes.map((c) => (
                <td key={c.cle} className={`px-5 py-2 text-secondary-800 ${c.droite ? 'text-right tabular-nums' : ''}`}>{l[c.cle]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function IaSettings() {
  const { isOrgAdmin } = useAuth();
  // Garde de page : un autre rôle ne lit ni le journal ni le solde (la RLS lui rendrait un journal vide).
  if (!isOrgAdmin) return <Navigate to="/settings" replace />;
  return <UtilisationIa />;
}

function UtilisationIa() {
  const { solde: lu } = useSoldeIa();
  const { usages, isLoading, error } = useConsommationIa();

  // Chiffres inconnus tant que le journal n'est pas lu, ou si la lecture a échoué ; solde inconnu = « — ».
  const synthese = !isLoading && !error ? regrouper(usages) : null;

  return (
    <SettingsPage title="Utilisation de l'IA" description="Crédits IA du mois en cours (heure de Paris), consommation par usage et par personne.">
      {error && (
        <div role="alert" className="rounded-lg border border-st-alerte/30 bg-st-alerte-bg px-4 py-3 text-sm text-st-alerte">
          Le journal d&apos;utilisation n&apos;a pas pu être lu. Rechargez la page ; si le problème persiste, contactez le support.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <KpiCard
          icon={Sparkles}
          label="Crédits restants ce mois"
          value={lu ? nombre(lu.solde) : null}
          context={lu ? `sur ${nombre(lu.dotation)} · palier ${lu.palier === 'ia' ? 'Version IA' : 'simple'}` : undefined}
          info="Solde tenu par le serveur : les demandes en cours y sont déjà déduites."
        />
        <KpiCard label="Crédits utilisés" value={synthese ? nombre(synthese.total) : null} context={synthese ? `${nombre(synthese.appels)} appel${synthese.appels > 1 ? 's' : ''}` : undefined} />
        <KpiCard label="Appels annulés" value={synthese ? nombre(synthese.annulees) : null} context="rien n'est débité" />
      </div>
      <p className="text-sm text-secondary-500">Les demandes en cours sont déduites du solde, pas encore des crédits utilisés ni des tableaux.</p>

      {isLoading ? (
        <Card className="p-5"><LignesSquelette nombre={4} libelle="Chargement de la consommation" /></Card>
      ) : error ? null : (
        <>
          <Card>
            <CardHeader title="Par usage" />
            <Tableau
              colonnes={[{ cle: 'libelle', titre: 'Usage' }, { cle: 'appels', titre: 'Appels', droite: true }, { cle: 'credits', titre: 'Crédits', droite: true }]}
              lignes={synthese.parUsage.map((u) => ({ cle: u.usage, libelle: u.libelle, appels: nombre(u.appels), credits: nombre(u.credits) }))}
              vide="Aucune utilisation ce mois-ci."
            />
          </Card>

          <Card>
            <CardHeader title="Par personne" />
            <Tableau
              colonnes={[{ cle: 'nom', titre: 'Personne' }, { cle: 'appels', titre: 'Appels', droite: true }, { cle: 'credits', titre: 'Crédits', droite: true }]}
              lignes={synthese.parPersonne.map((p) => ({ cle: p.userId || 'inconnu', nom: p.nom || NOM_ANCIEN_MEMBRE, appels: nombre(p.appels), credits: nombre(p.credits) }))}
              vide="Aucune utilisation ce mois-ci."
            />
          </Card>

          <Card>
            <CardHeader title="50 derniers appels" />
            <Tableau
              colonnes={[
                { cle: 'quand', titre: 'Date' }, { cle: 'usage', titre: 'Usage' }, { cle: 'qui', titre: 'Personne' },
                { cle: 'statut', titre: 'Statut' }, { cle: 'credits', titre: 'Crédits', droite: true },
              ]}
              lignes={derniersAppels(usages).map((u) => ({
                cle: u.id,
                quand: formatDateTimeFR(u.created_at),
                usage: Object.hasOwn(USAGES, u.usage) ? USAGES[u.usage].libelle : u.usage,
                qui: u.user_name || NOM_ANCIEN_MEMBRE,
                statut: STATUTS[u.statut] || u.statut,
                credits: u.statut === 'reglee' ? nombre(u.credits_reels ?? 0) : '—',
              }))}
              vide="Aucun appel ce mois-ci."
            />
          </Card>
        </>
      )}
    </SettingsPage>
  );
}

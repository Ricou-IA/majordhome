// src/apps/artisan/pages/settings/IaSettings.jsx
// Paramètres → Fonctions IA → Utilisation de l'IA (/settings/ia) : crédits du mois, consommation par usage et par
// personne, derniers appels. Aucun calcul ici : tout est dans src/lib/ia/consommation.js (journal lu par
// useConsommationIa, org_admin).
import { Sparkles } from 'lucide-react';
import SettingsPage from './SettingsPage';
import { Card, CardHeader } from '@components/ui/card';
import { KpiCard } from '@components/ui/kpi-card';
import { LignesSquelette } from '@components/ui/squelette';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { useConsommationIa } from '@hooks/useIaNotice';
import { palierDe, USAGES } from '@/lib/ia/credits';
import { regrouper, bilanDuMois, derniersAppels, NOM_ANCIEN_MEMBRE } from '@/lib/ia/consommation';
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
  const { settings, isLoading: reglagesEnChargement } = useOrgSettings();
  const { usages, isLoading, error } = useConsommationIa();

  const palier = palierDe(settings);
  // Solde et chiffres inconnus tant que les réglages ou le journal ne sont pas lus, ou si la lecture a échoué.
  const connu = !reglagesEnChargement && !isLoading && !error;
  const bilan = connu ? bilanDuMois(usages, palier) : null;
  const synthese = connu ? regrouper(usages) : null;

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
          value={bilan ? nombre(bilan.restant) : null}
          context={bilan ? `sur ${nombre(bilan.dotation)} · palier ${palier === 'ia' ? 'Version IA' : 'simple'}` : undefined}
          info="Les demandes en cours ne sont pas encore décomptées : le solde exact est vérifié par le serveur à chaque demande."
        />
        <KpiCard label="Crédits utilisés" value={synthese ? nombre(synthese.total) : null} context={synthese ? `${nombre(synthese.appels)} appel${synthese.appels > 1 ? 's' : ''}` : undefined} />
        <KpiCard label="Appels annulés" value={synthese ? nombre(synthese.annulees) : null} context="rien n'est débité" />
      </div>
      <p className="text-sm text-secondary-500">Les demandes en cours ne sont pas comptées ici.</p>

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

/**
 * ChoixFicheAAbsorber.jsx - Majord'home Artisan
 * ============================================================================
 * Premier temps de la fusion : choisir la fiche à absorber dans la fiche ouverte.
 * Deux blocs : les doublons probables (téléphones, e-mail, nom), avec ce que chacun
 * porte lu dans l'aperçu de la base, puis une recherche libre.
 * Une lecture en échec se dit : jamais « aucun doublon » sur une erreur.
 * ============================================================================
 */

import { Search, AlertCircle } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import { Input } from '@/components/ui/input';
import { Squelette, LignesSquelette } from '@/components/ui/squelette';
import { useClientSearch } from '@hooks/useClients';
import { useCandidatsFusion, useClientMergePreviews } from '@hooks/useClientMerge';
import { casseTitre } from '@/lib/clientsAffichage';
import { messageRefus, messageErreurFusion, raisonsDoublon, resumeComptes } from '@/lib/clientMerge';

function LigneFiche({ fiche, detail, resume, onChoisir }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onChoisir(fiche)}
        className="flex w-full items-start justify-between gap-3 rounded-lg border border-secondary-200 px-3 py-2 text-left hover:border-primary-300 hover:bg-primary-50 focus-visible:outline-none focus-visible:shadow-ring"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-secondary-900">
            {casseTitre(fiche.display_name || 'Sans nom')}
          </span>
          <span className="block text-xs text-secondary-500">
            {[fiche.client_number, fiche.city].filter(Boolean).join(' · ')}
            {detail ? ` · ${detail}` : ''}
          </span>
        </span>
        {resume}
      </button>
    </li>
  );
}

function ResumeApercu({ etat }) {
  if (!etat || etat.isLoading) return <Squelette className="h-4 w-24 shrink-0" />;
  if (etat.error) return <span className="shrink-0 text-xs text-st-alerte">{messageErreurFusion(etat.error)}</span>;
  const refus = etat.apercu?.refus ?? [];
  if (refus.length > 0) return <span className="max-w-[14rem] shrink-0 text-right text-xs text-st-alerte">{messageRefus(refus[0])}</span>;
  return <span className="shrink-0 text-xs text-secondary-600">{resumeComptes(etat.apercu?.comptes_absorbee)}</span>;
}

/**
 * @param {object} props
 * @param {object} props.client fiche ouverte (celle qui reste)
 * @param {(fiche: object) => void} props.onChoisir
 */
export function ChoixFicheAAbsorber({ client, onChoisir }) {
  const { organization } = useAuth();
  const { candidats, isLoading, error } = useCandidatsFusion(client);
  const apercus = useClientMergePreviews(client.id, (candidats ?? []).map((c) => c.id));
  const recherche = useClientSearch(organization?.id);
  const resultats = (recherche.results ?? []).filter((r) => r.id !== client.id);

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h4 className="text-sm font-semibold text-secondary-900">Doublons probables</h4>
        {isLoading && <LignesSquelette nombre={2} libelle="Recherche des doublons" />}
        {!isLoading && error && (
          <p className="flex items-center gap-2 rounded-lg bg-st-alerte-bg px-3 py-2 text-sm text-st-alerte">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            Doublons indisponibles. Cherchez la fiche ci-dessous.
          </p>
        )}
        {!isLoading && !error && candidats?.length === 0 && (
          <p className="text-sm text-secondary-500">Aucune autre fiche ne partage le téléphone, l’e-mail ou le nom de celle-ci.</p>
        )}
        {!isLoading && !error && candidats?.length > 0 && (
          <ul className="space-y-2">
            {candidats.map((c) => (
              <LigneFiche
                key={c.id}
                fiche={c}
                detail={raisonsDoublon(c.matchReasons)}
                resume={<ResumeApercu etat={apercus.get(c.id)} />}
                onChoisir={onChoisir}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h4 className="text-sm font-semibold text-secondary-900">Chercher une autre fiche</h4>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-secondary-400" aria-hidden="true" />
          <Input
            value={recherche.query}
            onChange={(e) => recherche.search(e.target.value)}
            placeholder="Nom, téléphone, e-mail, ville"
            aria-label="Chercher une fiche à absorber"
            className="pl-9"
          />
        </div>
        {recherche.searching && <LignesSquelette nombre={2} libelle="Recherche en cours" />}
        {!recherche.searching && recherche.error && (
          <p className="text-sm text-st-alerte">Recherche indisponible. Réessayez.</p>
        )}
        {!recherche.searching && !recherche.error && recherche.query.trim().length >= 2 && resultats.length === 0 && (
          <p className="text-sm text-secondary-500">Aucune fiche trouvée.</p>
        )}
        {resultats.length > 0 && (
          <ul className="space-y-2">
            {resultats.map((r) => <LigneFiche key={r.id} fiche={r} onChoisir={onChoisir} />)}
          </ul>
        )}
      </section>
    </div>
  );
}

export default ChoixFicheAAbsorber;

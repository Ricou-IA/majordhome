/**
 * HistoriqueDroits.jsx — qui a changé quel droit, quand, avant et après (onglet « Historique » d'Équipe).
 * Lecture seule : les lignes sont écrites par la base avec le changement (20270112_1), mises en phrases par
 * src/lib/historiqueDroits.js.
 */
import { useState } from 'react';
import { ArrowRight, History } from 'lucide-react';
import { useHistoriqueDroits } from '@hooks/usePermissions';
import { historiqueParJour } from '@/lib/historiqueDroits';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { LignesSquelette } from '@/components/ui/squelette';

const PAR_PAGE = 50;

function Changement({ c }) {
  return (
    <li className="grid gap-x-4 gap-y-0.5 py-3 sm:grid-cols-[3.5rem_1fr_auto]">
      <span className="text-sm tabular-nums text-secondary-500">{c.heure}</span>
      <div className="min-w-0 text-sm">
        <p className="text-secondary-900">
          <span className="font-medium">{c.sujet}</span>
          <span className="text-secondary-700"> · {c.quoi}</span>
        </p>
        {c.avant !== undefined && (
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-secondary-700">
            <span className="text-secondary-500">{c.avant}</span>
            <ArrowRight className="h-3.5 w-3.5 text-secondary-400" aria-label="devient" />
            <span className="font-medium">{c.apres}</span>
          </p>
        )}
        {c.precisions.map((p) => <p key={p} className="mt-0.5 text-xs text-secondary-500">{p}</p>)}
      </div>
      <span className="text-sm text-secondary-500">{c.auteur}</span>
    </li>
  );
}

/** @param {{ orgId: string }} p  entreprise affichée */
export function HistoriqueDroits({ orgId }) {
  const [limite, setLimite] = useState(PAR_PAGE);
  const { lignes, encore, isLoading, isFetching, error } = useHistoriqueDroits(orgId, limite);

  if (isLoading) return <LignesSquelette nombre={8} libelle="Chargement de l’historique" />;
  if (error) {
    return <Card className="bg-st-alerte-bg p-4 text-sm text-st-alerte">L’historique n’a pas pu être lu : {error.message}</Card>;
  }
  if (lignes.length === 0) {
    return (
      <EmptyState
        icon={History}
        message="Aucun changement pour l’instant"
        detail="Chaque droit réglé, chaque profil créé et chaque rôle changé s’inscrira ici, avec son auteur."
      />
    );
  }

  return (
    <div className="space-y-4">
      {historiqueParJour(lignes).map(({ jour, changements }) => (
        <Card as="section" key={jour} className="px-5 py-3">
          <h3 className="text-sm font-semibold text-secondary-900 first-letter:uppercase">{jour}</h3>
          <ul className="divide-y divide-secondary-100">{changements.map((c) => <Changement key={c.id} c={c} />)}</ul>
        </Card>
      ))}
      {encore && (
        <Button variant="secondary" onClick={() => setLimite((n) => n + PAR_PAGE)} disabled={isFetching}>
          Voir les changements plus anciens
        </Button>
      )}
    </div>
  );
}

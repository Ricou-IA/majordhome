/**
 * ProfilListe.jsx — les profils de l'entreprise, à gauche de l'écran des droits.
 * L'administrateur y figure pour mémoire : il a tout, rien ne s'y règle.
 */
import { Lock, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

const compte = (n) => (n === 0 ? 'Personne' : `${n} membre${n > 1 ? 's' : ''}`);

/**
 * @param {Object} p
 * @param {Array<{ key: string, label: string, membres: number }>} p.profils
 * @param {string} p.choisi
 * @param {(cle: string) => void} p.onChoisir
 * @param {() => void} p.onAjouter
 * @param {number} p.administrateurs
 */
export function ProfilListe({ profils, choisi, onChoisir, onAjouter, administrateurs }) {
  return (
    <Card as="nav" aria-label="Profils" className="self-start p-2">
      <div className="flex items-center gap-3 px-3 py-2 text-secondary-500">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Administrateur</p>
          <p className="text-xs">{compte(administrateurs)} · a tous les droits</p>
        </div>
        <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
      </div>
      <ul className="space-y-0.5 border-t border-secondary-100 pt-1">
        {profils.map((p) => (
          <li key={p.key}>
            <button
              type="button"
              onClick={() => onChoisir(p.key)}
              aria-current={p.key === choisi ? 'true' : undefined}
              className={cn(
                'w-full rounded-lg px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:shadow-ring',
                p.key === choisi ? 'bg-primary-50 text-primary-800' : 'text-secondary-800 hover:bg-secondary-50',
              )}
            >
              <span className="block truncate text-sm font-medium">{p.label}</span>
              <span className="block text-xs text-secondary-500">{compte(p.membres)}</span>
            </button>
          </li>
        ))}
      </ul>
      <Button variant="ghost" size="sm" onClick={onAjouter} className="mt-1 w-full justify-start">
        <Plus aria-hidden="true" /> Ajouter un profil
      </Button>
    </Card>
  );
}

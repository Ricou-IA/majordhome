/**
 * LeadModalAcces.jsx — ce que la fiche lead dit quand elle n'est pas (ou pas entièrement) ouverte à la
 * personne : lead suivi par un autre commercial. La base refuserait l'écriture ; l'écran le dit avant.
 */
import { Eye, Lock, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Bandeau d'une fiche en lecture seule. */
export function BandeauLectureSeule({ suiviPar }) {
  return (
    <div className="mb-3 flex items-start gap-2 rounded-lg border border-secondary-200 bg-secondary-50 px-3 py-2 text-sm text-secondary-700">
      <Eye className="mt-0.5 h-4 w-4 shrink-0 text-secondary-500" aria-hidden="true" />
      <p>{suiviPar ? `Lead suivi par ${suiviPar}` : 'Lead sans commercial'} : vous pouvez le consulter, pas le modifier.</p>
    </div>
  );
}

/** Fiche fermée : on dit qui suit le lead, rien de son contenu. */
export function LeadNonVisible({ suiviPar, onClose }) {
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />
      <div className="fixed inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col bg-white shadow-xl" role="dialog" aria-modal="true" aria-label="Lead non accessible">
        <div className="flex justify-end px-4 py-3">
          <button type="button" onClick={onClose} aria-label="Fermer" className="rounded-lg p-2 text-secondary-500 hover:bg-secondary-100 hover:text-secondary-700">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 pb-24 text-center">
          <Lock className="h-8 w-8 text-secondary-300" aria-hidden="true" />
          <p className="text-base font-semibold text-secondary-900">
            {suiviPar ? `Ce lead est suivi par ${suiviPar}` : 'Ce lead n’a pas de commercial'}
          </p>
          <p className="text-sm text-secondary-500">Vos droits ne montrent que les leads qui vous sont attribués.</p>
          <Button type="button" variant="secondary" onClick={onClose}>Fermer</Button>
        </div>
      </div>
    </>
  );
}

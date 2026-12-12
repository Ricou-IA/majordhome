/**
 * AccordConfirmation — la réponse enregistrée, que le lien rouvert montre telle quelle.
 */
import { Download, XCircle } from 'lucide-react';
import { dateLongue, jourDeParis } from '@/lib/pvReception';
import { PageBoutonSecondaire, PageCoche } from '../public/pageUi';

/**
 * `pdfSigne` : le PDF proposé est le devis signé (devis envoyé + page d'accord avec la signature).
 * @param {{ pdfSigne?: boolean, reponse: { reponse: 'accepte'|'refuse', repondu_at?: string, signataire_nom?: string | null }, numero?: string, pdfUrl?: string | null }} props
 */
export default function AccordConfirmation({ reponse, numero, pdfUrl, pdfSigne = false }) {
  const accepte = reponse.reponse === 'accepte';
  const jour = reponse.repondu_at ? dateLongue(jourDeParis(reponse.repondu_at)) : '';
  return (
    <section className="max-w-2xl rounded-2xl border border-secondary-200 bg-white p-6 shadow-sm sm:p-8">
      {accepte
        ? <PageCoche />
        : (
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary-100 text-secondary-700">
            <XCircle className="h-6 w-6" aria-hidden="true" />
          </span>
        )}
      <h1 className="mt-5 text-xl font-semibold leading-snug">
        {accepte ? 'Votre accord est enregistré.' : 'Votre refus est enregistré.'}
      </h1>
      <p className="mt-2 text-base leading-relaxed text-secondary-700">
        {[
          numero ? `Devis ${numero}` : null,
          jour ? `${accepte ? 'accepté' : 'refusé'} le ${jour}` : null,
          accepte && reponse.signataire_nom ? `par ${reponse.signataire_nom}` : null,
        ].filter(Boolean).join(', ')}
        {'. '}
        {accepte ? 'Nous revenons vers vous pour la suite.' : 'Merci de nous l’avoir indiqué.'}
      </p>
      {pdfUrl && (
        <div className="mt-6">
          <PageBoutonSecondaire icone={Download} onClick={() => window.open(pdfUrl, '_blank', 'noopener')}>
            {pdfSigne ? 'Télécharger le devis signé (PDF)' : 'Télécharger le devis (PDF)'}
          </PageBoutonSecondaire>
        </div>
      )}
    </section>
  );
}

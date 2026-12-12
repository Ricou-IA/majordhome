/**
 * AccordReponse — la réponse du client : accepter (nom, « Bon pour accord », signature) ou
 * refuser (motif facultatif). Aucun choix n'est présélectionné. La validation est celle de
 * l'edge (`validerReponseAccord`, src/lib/devisAccord.js) : ce qui passe ici passe là-bas.
 */
import { Check, PenLine, X } from 'lucide-react';
import { ACCORD_MOTIF_MAX } from '@/lib/devisAccord';
import Signature from '../public/Signature';
import { PageAlerte, PageBouton, PageEtape } from '../public/pageUi';

const CHOIX = 'flex min-h-[56px] w-full items-center gap-3 rounded-xl border px-4 py-3 text-left text-base font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary-900';
const ZONE = 'w-full rounded-xl border border-secondary-300 bg-white px-4 py-3 text-base text-secondary-900 placeholder:text-secondary-400 focus:border-secondary-900 focus:outline-none focus:ring-1 focus:ring-secondary-900 disabled:opacity-60';

/**
 * @param {object} props
 * @param {{ reponse: 'accepte'|'refuse'|null, signataire_nom: string, bon_pour_accord: boolean, signature_png: string|null, motif: string }} props.reponse
 * @param {(patch: object) => void} props.maj
 * @param {() => void} props.onEnvoyer
 * @param {boolean} props.envoi
 * @param {string | null} props.refus message à afficher
 * @param {string} props.libelleAccord mention du document (« Bon pour accord »)
 */
export default function AccordReponse({ reponse, maj, onEnvoyer, envoi, refus, libelleAccord }) {
  const choix = reponse.reponse;
  return (
    <PageEtape numero={1} titre="Votre réponse">
      <div className="space-y-3" role="radiogroup" aria-label="Acceptez-vous ce devis ?">
        {[
          { valeur: 'accepte', libelle: 'J’accepte ce devis', Icone: Check },
          { valeur: 'refuse', libelle: 'Je refuse ce devis', Icone: X },
        ].map(({ valeur, libelle, Icone }) => (
          <button
            key={valeur} type="button" role="radio" aria-checked={choix === valeur} disabled={envoi}
            onClick={() => maj({ reponse: valeur })}
            className={`${CHOIX} ${choix === valeur ? 'border-secondary-900 bg-secondary-900 text-white' : 'border-secondary-300 bg-white text-secondary-900 hover:bg-secondary-100'}`}
          >
            <Icone className="h-5 w-5 shrink-0" aria-hidden="true" />
            {libelle}
          </button>
        ))}
      </div>

      {choix === 'accepte' && (
        <div className="space-y-5">
          <Signature
            nom={reponse.signataire_nom} onNom={(nom) => maj({ signataire_nom: nom })}
            onSignature={(image) => maj({ signature_png: image })}
            disabled={envoi}
          />
          <label className="flex items-start gap-3 text-base">
            <input
              type="checkbox" checked={reponse.bon_pour_accord} disabled={envoi}
              onChange={(e) => maj({ bon_pour_accord: e.target.checked })}
              className="mt-1 h-5 w-5 shrink-0 rounded border-secondary-400"
            />
            <span><span className="font-medium">{libelleAccord || 'Bon pour accord'}</span> : j’accepte ce devis et ses conditions.</span>
          </label>
        </div>
      )}

      {choix === 'refuse' && (
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-secondary-700">
            Pourquoi ? <span className="font-normal text-secondary-600">(facultatif)</span>
          </span>
          <textarea
            rows={3} maxLength={ACCORD_MOTIF_MAX} value={reponse.motif} disabled={envoi}
            onChange={(e) => maj({ motif: e.target.value })} className={ZONE}
          />
        </label>
      )}

      {refus && <PageAlerte>{refus}</PageAlerte>}
      {choix && (
        <PageBouton onClick={onEnvoyer} attente={envoi} icone={choix === 'accepte' ? PenLine : undefined}>
          {choix === 'accepte' ? 'Valider mon accord' : 'Envoyer mon refus'}
        </PageBouton>
      )}
    </PageEtape>
  );
}

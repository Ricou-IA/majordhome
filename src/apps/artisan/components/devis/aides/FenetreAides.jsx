/**
 * FenetreAides.jsx — calcul de la prime CEE du devis : la demande, puis le résultat du moteur et « Ajouter au devis ».
 * La saisie, revenu compris, est rendue à la fermeture : useSaisieAides la reprend et la garde avec le devis.
 */

import { useReducer, useState } from 'react';
import { X, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CalqueModal } from '@/components/ui/calque-modal';
import { LignesSquelette } from '@/components/ui/squelette';
import { MODAL_PANEL_PHONE, MODAL_FOOTER_PHONE } from '@/lib/modalClasses';
import { useCalculAides, useCommunes, useGestesAides } from '@hooks/useAides';
import {
  communeConnue, corpsDeDemande, demandeInitiale, etatInitialAides, gestesDeFamille, lireMontant, manqueDemande, messageAides, reduireAides, reprendreSaisie,
} from '@/lib/aides/demande.js';
import { construireLigneAide, poserLigneAide } from '@/lib/devisAides.js';
import FormulaireAides from './FormulaireAides';
import ResultatAides from './ResultatAides';

/**
 * @param {{ client?: object|null, lead?: object, famille?: string, coutTtc: number, delegataires: Array<{ nom: string, texte: string }>,
 *   setLines: (maj: (prev: object[]) => object[]) => void, saisie: object|null, onAjoutee: (form: object) => void,
 *   onClose: (form: object) => void }} p
 */
export default function FenetreAides({ client, lead, famille, coutTtc, delegataires, setLines, saisie, onAjoutee, onClose }) {
  const [etat, dispatch] = useReducer(reduireAides, null, () => etatInitialAides(reprendreSaisie(saisie, demandeInitiale({ client, lead, famille }))));
  const [rangDelegataire, setRangDelegataire] = useState(0);
  const { gestes, isLoading, error, refetch } = useGestesAides();
  const { communes, isLoading: communesEnCours, error: erreurCommunes } = useCommunes(etat.form.code_postal);
  const { calculer, isCalculating } = useCalculAides();

  // la commune connue d'Arpet est proposée d'office, le choix fait à l'écran passe avant
  const form = { ...etat.form, code_insee: etat.form.code_insee || communeConnue(communes, etat.form.ville) };
  const cles = gestesDeFamille(famille);
  const travaux = gestes.filter((g) => cles.includes(g.cle));
  const questions = gestes.find((g) => g.cle === form.geste)?.questions ?? [];
  const cee = etat.resultat?.cee;
  const montant = lireMontant(etat.montant);
  const pret = !!cee?.fiche && montant !== null;
  const fermer = () => onClose(form);

  const lancer = async (e) => {
    e.preventDefault();
    if (isCalculating) return;
    const manque = manqueDemande(form, questions);
    if (manque) { dispatch({ type: 'erreur', erreur: manque }); return; }
    try {
      dispatch({ type: 'resultat', resultat: await calculer(corpsDeDemande(form, questions, coutTtc)) });
    } catch (err) {
      dispatch({ type: 'erreur', erreur: messageAides(err) });
    }
  };

  const ajouter = () => {
    const ligne = construireLigneAide({ montant, fiche: cee.fiche, date: cee.date_bareme, texte: delegataires[rangDelegataire]?.texte ?? '' });
    setLines((prev) => poserLigneAide(prev, ligne));
    onAjoutee(form);
    fermer();
  };

  return (
    <CalqueModal onClose={fermer} titreId="aides-titre" z="z-[60]" fermerAuFond={false}>
      <div className={`flex max-h-[92vh] w-full min-w-0 max-w-2xl flex-col rounded-xl bg-white shadow-xl ${MODAL_PANEL_PHONE}`}>
        <div className="flex items-center justify-between gap-3 border-b px-5 py-3">
          <h3 id="aides-titre" className="text-base font-semibold text-secondary-900">Calculer les aides</h3>
          <Button variant="ghost" size="icon" onClick={fermer} aria-label="Fermer"><X /></Button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {isLoading && <LignesSquelette nombre={5} libelle="Chargement des travaux" />}
          {error && (
            <div role="alert" className="space-y-2 text-sm text-st-alerte">
              <p>{messageAides(error)}</p>
              <Button variant="secondary" size="sm" onClick={() => refetch()}>Réessayer</Button>
            </div>
          )}
          {!isLoading && !error && (
            <form id="aides-formulaire" onSubmit={lancer} noValidate>
              <fieldset disabled={isCalculating} className="min-w-0">
                <FormulaireAides form={form} travaux={travaux} questions={questions} communes={communes} communesEnCours={communesEnCours}
                  erreurCommunes={erreurCommunes} onChange={(patch) => dispatch({ type: 'champ', patch })} />
              </fieldset>
            </form>
          )}
          {etat.resultat && (
            <ResultatAides resultat={etat.resultat} montant={etat.montant} onMontant={(m) => dispatch({ type: 'montant', montant: m })}
              depasse={montant !== null && montant > coutTtc} delegataires={delegataires} rangDelegataire={rangDelegataire} onDelegataire={setRangDelegataire} />
          )}
        </div>

        <div className={`flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3 ${MODAL_FOOTER_PHONE}`}>
          {etat.erreur && <p role="alert" className="mr-auto min-w-0 flex-1 basis-60 text-sm text-st-alerte">{etat.erreur}</p>}
          <Button variant="secondary" onClick={fermer}>Annuler</Button>
          {etat.resultat
            ? <Button onClick={ajouter} disabled={!pret}>Ajouter au devis</Button>
            : <Button type="submit" form="aides-formulaire" disabled={isCalculating || isLoading || !!error}>{isCalculating && <Loader2 className="animate-spin" />}Calculer</Button>}
        </div>
      </div>
    </CalqueModal>
  );
}

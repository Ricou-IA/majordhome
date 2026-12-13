/**
 * Mensualisation.jsx — page publique /mensualisation/:token
 * ============================================================================
 * Le client voit l'offre de régler son entretien annuel par prélèvements mensuels, lit
 * l'échéancier, donne son nom et son accord, puis est envoyé sur la session sécurisée de
 * Stripe (Checkout) pour signer le mandat SEPA. À son retour (?retour=1), la page relit l'état
 * et montre l'échéancier définitif — ou, tant que Stripe n'a pas validé le mandat, un écran
 * « mise en place » (jamais « C'est noté »). Pas de compte : le jeton du lien désigne le contrat
 * (edge `mensualisation`, HMAC). Pensée pour un téléphone.
 *
 * Ce que chaque écran montre est décidé par `vueDeLaPage` (src/lib/mensualisation.js, testé) ;
 * la page n'ajoute que l'état de saisie (nom, case) et les appels à l'edge.
 * Spec : cahier d'origine du 2026-12-12 (docs/superpowers/specs/2026-12-12-mensualisation-entretien-*-design.md, § 4)
 * Passage à Stripe : docs/superpowers/specs/2026-12-13-mensualisation-passage-stripe-design.md
 * ============================================================================
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { FileWarning, Hourglass, Landmark } from 'lucide-react';
import { MESSAGE_MISE_EN_PLACE, MESSAGES_MENSUALISATION, urlParcoursSure, vueDeLaPage } from '@/lib/mensualisation';
import { prenomLisible } from '@/lib/pagePublique';
import { appelerEdge } from './public/appelEdge';
import {
  PageAlerte, PageAttente, PageBouton, PageBoutonSecondaire, PageCoche, PageCoque, PageEtape, PageFiche, PageMessage, PageTitre,
} from './public/pageUi';

const EDGE = 'mensualisation';
const NOM_MAX = 120;
const AIDE_COORDONNEES = 'Vos coordonnées bancaires sont saisies sur la page sécurisée de notre partenaire de paiement. Nous ne les voyons pas et ne les conservons pas.';
const PHRASE_PIECES = "Les pièces éventuelles restent réglées lors de l'entretien.";
const PHRASE_OFFRE_MODIFIEE = "Le montant de votre contrat a changé, voici l'offre à jour";
const PHRASE_SIGNATURE_INCOMPLETE = "La signature n'est pas terminée";
const MESSAGE_RESILIEE = "Votre autorisation de prélèvement a pris fin. Contactez-nous pour en parler.";
const MESSAGE_INDISPONIBLE = 'Cette page est momentanément indisponible. Réessayez dans quelques instants ou contactez-nous.';
const SANS_REESSAI = ['invalid_token', 'token_expired', 'secret_non_configure'];

const ZONE = 'w-full rounded-xl border border-secondary-300 bg-white px-4 py-3 text-base text-secondary-900 placeholder:text-secondary-400 focus:border-secondary-900 focus:outline-none focus:ring-1 focus:ring-secondary-900 disabled:opacity-60';

const formatEuros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const euros = (centimes) => formatEuros.format((Number(centimes) || 0) / 100);

/** Message en clair d'un code de l'edge ; `reseau` quand l'edge n'a pas répondu. */
function messageDeCode(code, status) {
  if (MESSAGES_MENSUALISATION[code]) return MESSAGES_MENSUALISATION[code];
  return status === 0 ? 'Le réseau ne répond pas. Vérifiez votre connexion puis réessayez.' : MESSAGES_MENSUALISATION.erreur_interne;
}

export default function Mensualisation() {
  const { token } = useParams();
  // chargement · erreur · pret · envoi (appel accept en cours) · redirection (on quitte la page)
  const [etat, setEtat] = useState('chargement');
  const [donnees, setDonnees] = useState(null);
  const [erreur, setErreur] = useState(null); // { code, message }
  const [nom, setNom] = useState('');
  const [accord, setAccord] = useState(false);
  const [refus, setRefus] = useState(null); // message sous le bouton (accept refusé)
  const [info, setInfo] = useState(null); // phrase d'information en tête de l'écran
  const [retourFait, setRetourFait] = useState(false); // la page vient de relire l'état après la signature
  const enVol = useRef(false); // double envoi : un seul `accept` à la fois
  const retourDemande = useRef(new URLSearchParams(window.location.search).get('retour') === '1');
  const retourDu = useRef(retourDemande.current); // le POST retour n'a pas encore réussi : « Réessayer » le rejoue

  /** Relit l'état : `retour` (POST) au retour de Stripe, sinon GET. Rend la réponse, ou null. */
  const charger = useCallback(async ({ retour = false } = {}) => {
    setEtat('chargement');
    let reponse = retour
      ? await appelerEdge(EDGE, { method: 'POST', body: { action: 'retour', token } })
      : await appelerEdge(EDGE, { token });
    let note = null;
    if (retour && reponse.ok) retourDu.current = false;
    if (retour && !reponse.ok && reponse.json?.error === 'mandat_incomplet') {
      retourDu.current = false;
      // Mandat non terminé : on montre où en est le dossier, avec la raison.
      note = MESSAGES_MENSUALISATION.mandat_incomplet;
      reponse = await appelerEdge(EDGE, { token });
    }
    if (!reponse.ok || !reponse.json?.data) {
      const code = reponse.json?.error || 'indisponible';
      setErreur({ code, message: code === 'indisponible' ? MESSAGE_INDISPONIBLE : messageDeCode(code, reponse.status) });
      setEtat('erreur');
      return null;
    }
    setErreur(null);
    setDonnees(reponse.json.data);
    setRetourFait(retour && !note);
    setInfo(note);
    setEtat('pret');
    return reponse.json.data;
  }, [token]);

  useEffect(() => {
    const retour = retourDemande.current;
    if (retour) {
      // Le paramètre a fait son office : un rechargement ou une copie du lien ne rejoue pas le retour.
      const url = new URL(window.location.href);
      url.searchParams.delete('retour');
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    }
    charger({ retour });
  }, [charger]);

  // Retour arrière depuis la session Stripe : la page revient telle qu'elle était, on relit l'état.
  useEffect(() => {
    const auRetour = (e) => {
      if (!e.persisted) return;
      enVol.current = false;
      charger();
    };
    window.addEventListener('pageshow', auRetour);
    return () => window.removeEventListener('pageshow', auRetour);
  }, [charger]);

  const marque = donnees?.marque;
  useEffect(() => {
    if (marque?.nom) document.title = `Paiement en plusieurs fois - ${marque.nom}`;
  }, [marque?.nom]);

  const vue = donnees ? vueDeLaPage(donnees) : null;
  const nomOk = nom.trim().length > 0;
  const raisonFermee = !nomOk && !accord
    ? 'Indiquez votre nom et cochez la case pour continuer.'
    : !nomOk ? 'Indiquez votre nom pour continuer.'
      : !accord ? 'Cochez la case pour continuer.' : null;
  const occupe = etat === 'envoi' || etat === 'redirection';

  const continuer = async () => {
    if (enVol.current || !vue?.boutonOuvert || raisonFermee) return;
    enVol.current = true;
    setRefus(null);
    setEtat('envoi');
    const { ok, status, json } = await appelerEdge(EDGE, {
      method: 'POST',
      body: { action: 'accept', token, nom: nom.trim(), accord: true, empreinte: donnees.offre.empreinte },
    });
    const adresse = json?.data?.mandat_url;
    if (ok && adresse && !urlParcoursSure(adresse)) {
      // Une adresse qui n'est pas celle de Stripe n'est jamais suivie.
      enVol.current = false;
      setRefus(MESSAGES_MENSUALISATION.erreur_interne);
      setEtat('pret');
      return;
    }
    if (ok && adresse) {
      // On quitte la page : le bouton reste en attente, il ne se rouvre pas.
      setEtat('redirection');
      window.location.assign(adresse);
      return;
    }
    if (ok && !adresse && json?.data?.etat) {
      // Mandat déjà signé chez Stripe (session liée finalisée) : l'edge rend l'état, jamais une seconde session.
      enVol.current = false;
      setDonnees(json.data);
      setInfo(null);
      setEtat('pret');
      return;
    }
    if (status === 409 && json?.error === 'offre_modifiee') {
      // Le montant ou l'échéancier a changé : le client relit l'offre à jour et redonne son accord.
      const relue = await charger();
      enVol.current = false;
      if (relue) {
        setAccord(false);
        setInfo(PHRASE_OFFRE_MODIFIEE);
      }
      return;
    }
    enVol.current = false;
    setRefus(messageDeCode(json?.error, status));
    setEtat('pret');
  };

  const reprendre = () => {
    if (enVol.current || !donnees?.reprise_url) return;
    if (!urlParcoursSure(donnees.reprise_url)) {
      setInfo(MESSAGES_MENSUALISATION.erreur_interne);
      return;
    }
    enVol.current = true;
    setEtat('redirection');
    window.location.assign(donnees.reprise_url);
  };

  const prenom = prenomLisible(donnees?.prenom);
  const contrat = donnees?.contrat;
  const echeancier = vue?.lignesEcheancier.map((l) => ({
    libelle: l.libelleDate,
    valeur: l.libelleEtat ? `${l.libelleMontant}, ${l.libelleEtat}` : l.libelleMontant,
  })) || [];
  const fiche = [
    { libelle: 'Contrat', valeur: contrat?.numero },
    { libelle: 'Équipements', valeur: (contrat?.equipements || []).join(', ') },
  ];

  return (
    <PageCoque
      nom={marque?.nom || 'Votre installateur'} logo={marque?.logo}
      couleur={marque?.couleur} telephone={marque?.telephone}
      attente={etat === 'chargement' && !donnees}
    >
      {etat === 'chargement' && !donnees && <PageAttente libelle="Chargement de votre offre" />}

      {etat === 'erreur' && (
        <PageMessage
          icone={FileWarning} titre={erreur?.message || MESSAGE_INDISPONIBLE}
          action={!SANS_REESSAI.includes(erreur?.code) && (
            <PageBoutonSecondaire onClick={() => charger({ retour: retourDu.current })}>Réessayer</PageBoutonSecondaire>
          )}
        >
          Contactez-nous si le problème continue.
        </PageMessage>
      )}

      {donnees && etat !== 'erreur' && vue.ecran === 'offre' && (
        <div className="space-y-10">
          <PageTitre surtitre={prenom ? `Bonjour ${prenom}` : undefined} titre="Payer votre entretien en plusieurs fois">
            {`${euros(donnees.offre.montant_annuel_centimes)} par an, soit ${vue.lignesEcheancier.length} prélèvements.`}
          </PageTitre>
          <PageFiche lignes={fiche} />
          {info && <PageAlerte>{info}</PageAlerte>}

          <PageEtape numero={1} titre="Votre échéancier" aide={PHRASE_PIECES}>
            <PageFiche lignes={echeancier} />
          </PageEtape>

          <PageEtape numero={2} titre="Votre accord">
            <p className="max-w-prose text-base leading-relaxed text-secondary-800">
              {String(donnees.offre.texte_engagement || '').replaceAll('{{ANNEE}}', String(donnees.offre.annee))}
            </p>
            <div>
              <label htmlFor="mensualisation-nom" className="mb-1.5 block text-sm font-medium text-secondary-700">Votre nom</label>
              <input
                id="mensualisation-nom" type="text" autoComplete="name" maxLength={NOM_MAX}
                value={nom} disabled={occupe} onChange={(e) => { setRefus(null); setNom(e.target.value); }}
                className={`${ZONE} sm:max-w-md`}
              />
            </div>
            <label className="flex items-start gap-3 text-base">
              <input
                type="checkbox" checked={accord} disabled={occupe}
                onChange={(e) => { setRefus(null); setAccord(e.target.checked); }}
                className="mt-1 h-5 w-5 shrink-0 rounded border-secondary-400"
              />
              <span>{`J'accepte de régler mon entretien ${donnees.offre.annee} par prélèvements, selon l'échéancier ci-dessus.`}</span>
            </label>
            {refus && <PageAlerte>{refus}</PageAlerte>}
            <div className="space-y-3">
              <PageBouton
                icone={Landmark} onClick={continuer} attente={occupe} libelleAttente="Ouverture de la page sécurisée…"
                disabled={occupe || !vue.boutonOuvert || raisonFermee !== null}
                aria-describedby={raisonFermee ? 'mensualisation-raison' : undefined}
              >
                Continuer vers la signature du mandat
              </PageBouton>
              {raisonFermee && !occupe && (
                <p id="mensualisation-raison" className="text-sm text-secondary-700">{raisonFermee}</p>
              )}
            </div>
            <p className="max-w-prose text-sm leading-relaxed text-secondary-600">{AIDE_COORDONNEES}</p>
          </PageEtape>
        </div>
      )}

      {donnees && etat !== 'erreur' && vue.ecran === 'en_attente_mandat' && (
        <div className="space-y-6">
          {info && <PageAlerte>{info}</PageAlerte>}
          <PageMessage
            icone={Hourglass}
            titre={retourFait ? PHRASE_SIGNATURE_INCOMPLETE : 'Il reste à signer votre mandat'}
            action={donnees.reprise_url && (
              <PageBouton onClick={reprendre} attente={occupe} libelleAttente="Ouverture de la page sécurisée…">Reprendre</PageBouton>
            )}
          >
            {retourFait
              ? 'Vous pouvez reprendre la signature là où vous vous êtes arrêté. Rien n\'est prélevé tant que le mandat n\'est pas signé.'
              : 'Reprenez la signature de votre mandat de prélèvement là où vous vous êtes arrêté. Rien n\'est prélevé tant que le mandat n\'est pas signé.'}
          </PageMessage>
        </div>
      )}

      {donnees && etat !== 'erreur' && vue.ecran === 'mise_en_place' && (
        <PageMessage icone={Hourglass} titre={MESSAGE_MISE_EN_PLACE.titre}>
          {MESSAGE_MISE_EN_PLACE.texte}
        </PageMessage>
      )}

      {donnees && etat !== 'erreur' && vue.ecran === 'suivi' && (
        <div className="space-y-10">
          <div className="space-y-5">
            <PageCoche />
            <PageTitre titre="C'est noté">
              {retourFait
                ? 'Votre mandat de prélèvement est signé. Un e-mail de confirmation vous est envoyé avec cet échéancier.'
                : `${euros(donnees.mensualisation.montant_annuel_centimes)} par an, réglés par prélèvements. Voici où vous en êtes.`}
            </PageTitre>
          </div>
          <PageFiche lignes={fiche} />
          <PageEtape numero={1} titre="Votre échéancier" aide={PHRASE_PIECES}>
            <PageFiche lignes={echeancier} />
          </PageEtape>
        </div>
      )}

      {donnees && etat !== 'erreur' && vue.ecran === 'message' && (
        <PageMessage
          icone={FileWarning}
          titre={donnees.etat === 'resiliee'
            ? MESSAGE_RESILIEE
            : (MESSAGES_MENSUALISATION[donnees.code_fermeture] || MESSAGES_MENSUALISATION.non_ouvert)}
        >
          {marque?.telephone ? 'Pour toute question, appelez-nous : le bouton en haut de la page vous met en relation.' : 'Pour toute question, contactez-nous.'}
        </PageMessage>
      )}
    </PageCoque>
  );
}

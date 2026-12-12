/**
 * AccordDevis.jsx — page publique /accord/:token
 * ============================================================================
 * Le client lit le devis reçu par e-mail (ou par un lien transmis par le bureau) et y
 * répond : accord signé, ou refus. Pas de compte : le jeton du lien désigne le devis
 * (edge `devis-accord`, HMAC). Pensée pour un téléphone.
 *
 * Cette page assemble : état, appels à l'edge, section à montrer. Les sections sont dans
 * src/pages/accord/. Règles (validation, messages) : src/lib/devisAccord.js.
 * Ce qui s'affiche est la photo du devis prise à l'envoi : ni prix d'achat, ni note
 * interne, ni téléphone ou e-mail du client ne lui parviennent.
 * Spec : docs/superpowers/specs/2026-12-12-devis-envoi-acceptation-en-ligne-design.md
 * ============================================================================
 */

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Clock, FileWarning } from 'lucide-react';
import { validerReponseAccord, messageAccord } from '@/lib/devisAccord';
import { appelerEdge } from './public/appelEdge';
import AccordDevisLecture from './accord/AccordDevisLecture';
import AccordReponse from './accord/AccordReponse';
import AccordConfirmation from './accord/AccordConfirmation';
import { PageAttente, PageBoutonSecondaire, PageCoque, PageMessage, PageTitre } from './public/pageUi';

const EDGE = 'devis-accord';
const REPONSE_VIERGE = { reponse: null, signataire_nom: '', bon_pour_accord: false, signature_png: null, motif: '' };

export default function AccordDevis() {
  const { token } = useParams();
  // chargement · erreur · lecture · envoi
  const [etat, setEtat] = useState('chargement');
  const [devis, setDevis] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [refus, setRefus] = useState(null);
  const [reponse, setReponse] = useState(REPONSE_VIERGE);
  const maj = (patch) => { setRefus(null); setReponse((r) => ({ ...r, ...patch })); };

  /** Relit le devis. Rend ce que l'edge a rendu, ou null si la page n'a pas pu s'afficher. */
  const charger = useCallback(async () => {
    setEtat('chargement');
    const { ok, json } = await appelerEdge(EDGE, { token });
    if (!ok || !json?.data) {
      setErreur(json?.error || 'indisponible');
      setEtat('erreur');
      return null;
    }
    setDevis(json.data);
    setReponse((r) => ({ ...r, signataire_nom: r.signataire_nom || json.data.photo?.client?.nom || '' }));
    setEtat('lecture');
    return json.data;
  }, [token]);

  useEffect(() => { charger(); }, [charger]);

  const nomEntreprise = devis?.entreprise?.brand_name;
  useEffect(() => {
    if (nomEntreprise) document.title = `Devis — ${nomEntreprise}`;
  }, [nomEntreprise]);

  const envoyer = async () => {
    const saisie = validerReponseAccord({ ...reponse, envoi_id: devis.envoi_id });
    if (!saisie.ok) { setRefus(messageAccord(saisie.code)); return; }
    setEtat('envoi');
    const { ok, status, json } = await appelerEdge(EDGE, {
      method: 'POST',
      // `envoi_id` : la version lue, renvoyée telle quelle.
      body: { action: 'repondre', token, reponse: { ...reponse, envoi_id: devis.envoi_id } },
    });
    if (ok && json?.data) {
      // On montre ce que l'edge a enregistré ; à défaut de relecture, la confirmation tient avec la réponse rendue.
      setDevis((d) => ({ ...d, etat: json.data.reponse, pdf_url: json.data.pdf_url || d.pdf_url, pdf_signe: json.data.pdf_signe === true, reponse: { reponse: json.data.reponse, repondu_at: json.data.repondu_at, signataire_nom: reponse.signataire_nom.trim() || null } }));
      setEtat('lecture');
      return;
    }
    const code = json?.error;
    if (status === 409 && code === 'devis_modifie') {
      // Le devis a été renvoyé ou modifié : le client relit la version à jour, rien n'est renvoyé tout seul.
      const relu = await charger();
      if (relu) setReponse((r) => ({ ...REPONSE_VIERGE, signataire_nom: r.signataire_nom }));
      // Une nouvelle version a été envoyée : elle est affichée, à relire. Sinon (devis en cours de mise à jour),
      // la page le dit elle-même et ne propose plus de réponse.
      if (relu?.etat === 'a_repondre') setRefus('Ce devis a été mis à jour. Relisez-le avant de répondre.');
      return;
    }
    if (status === 409 && code === 'deja_repondu') { await charger(); return; } // répondu entre-temps : on réaffiche l'enregistré
    setRefus(messageAccord(code, 'Votre réponse n’a pas pu être enregistrée. Réessayez dans un instant.'));
    setEtat('lecture');
  };

  const entreprise = devis?.entreprise;
  const repondu = devis?.etat === 'accepte' || devis?.etat === 'refuse';
  const affiche = etat === 'lecture' || etat === 'envoi';

  return (
    <PageCoque
      nom={entreprise?.brand_name || 'Votre installateur'} logo={entreprise?.logo_url}
      couleur={entreprise?.accent_color} telephone={entreprise?.phone}
      attente={etat === 'chargement' && !devis}
    >
      {etat === 'chargement' && <PageAttente libelle="Chargement de votre devis" />}

      {etat === 'erreur' && (
        <PageMessage
          icone={FileWarning}
          titre={messageAccord(erreur, 'Ce devis est momentanément indisponible.')}
          action={<PageBoutonSecondaire onClick={charger}>Réessayer</PageBoutonSecondaire>}
        >
          Contactez votre installateur : il vous renverra un lien.
        </PageMessage>
      )}

      {affiche && repondu && devis.reponse && (
        <AccordConfirmation reponse={devis.reponse} numero={devis.numero} pdfUrl={devis.pdf_url} pdfSigne={devis.pdf_signe === true} />
      )}

      {affiche && devis.etat === 'expire' && (
        <PageMessage icone={Clock} titre="Ce devis n’est plus valable.">
          Contactez-nous : nous vous en adresserons un nouveau.
        </PageMessage>
      )}

      {affiche && devis.etat === 'en_revision' && (
        <PageMessage icone={Clock} titre="Ce devis est en cours de mise à jour.">
          Nous vous envoyons la nouvelle version. Il n’y a rien à faire pour l’instant.
        </PageMessage>
      )}

      {affiche && devis.etat === 'a_repondre' && devis.photo && (
        <div className="space-y-10">
          <PageTitre surtitre={devis.photo.entete?.titre || 'Devis'} titre="Votre devis">
            Relisez-le, puis donnez-nous votre réponse en bas de page.
          </PageTitre>
          <AccordDevisLecture photo={devis.photo} pdfUrl={devis.pdf_url} />
          <AccordReponse
            reponse={reponse} maj={maj} onEnvoyer={envoyer} envoi={etat === 'envoi'} refus={refus}
            libelleAccord={devis.photo.signature}
          />
        </div>
      )}
    </PageCoque>
  );
}

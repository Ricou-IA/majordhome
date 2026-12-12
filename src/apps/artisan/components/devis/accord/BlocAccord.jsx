/**
 * BlocAccord.jsx — où en est l'envoi d'un devis et, s'il y en a une, la réponse du client
 * (corps de la fenêtre du devis). Lecture seule : l'enregistrement est écrit par l'edge `devis-accord`.
 */
import { useState } from 'react';
import { CheckCircle, XCircle, Send, FileText, ChevronDown, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import { StatusPill } from '@/components/ui/status-pill';
import { Squelette } from '@/components/ui/squelette';
import { MOTIFS_ACCORD_BUREAU } from '@/lib/devisAccord';
import { formatDateTimeFR } from '@/lib/utils';
import { devisAccordService } from '@services/devisAccord.service';

const libelleMotif = (motif) => MOTIFS_ACCORD_BUREAU.find((m) => m.value === motif)?.label || '';

/**
 * @param {object} props
 * @param {'non_envoye'|'envoye'|'a_renvoyer'|'accepte'|'refuse'} props.etat
 * @param {object|null} props.accord ligne de `majordhome_quote_accord_detail`
 * @param {boolean} props.isLoading
 * @param {unknown} props.error
 * @param {boolean} [props.dansPennylane] le devis est aussi dans Pennylane (son statut n'y suit pas l'accord)
 */
export function BlocAccord({ etat, accord, isLoading, error, dansPennylane = false }) {
  const [details, setDetails] = useState(false);

  if (isLoading) return <Squelette className="h-16 w-full rounded-lg" />;
  // Une lecture en échec se dit : jamais « non envoyé » par défaut.
  if (error) {
    return <p className="rounded-lg border border-st-attente bg-st-attente-bg px-4 py-3 text-sm text-secondary-800">Suivi de l’envoi indisponible. Rechargez la fenêtre.</p>;
  }
  if (!accord || etat === 'non_envoye') return null;

  const ouvrirPdf = async () => {
    // Devis accepté en ligne : le devis signé (PDF envoyé + page d'accord), sinon le PDF tel qu'envoyé.
    const { data: url, error: err } = await devisAccordService.urlPdfEnvoi(accord.accord_pdf_path || accord.pdf_path);
    if (err || !url) { toast.error('Le PDF est introuvable'); return; }
    window.open(url, '_blank', 'noopener');
  };

  const repondu = etat === 'accepte' || etat === 'refuse';
  const parLeBureau = accord.origine === 'bureau';

  return (
    <section className="rounded-lg border border-secondary-200 p-4 space-y-3" aria-label="Envoi au client et réponse">
      <div className="flex flex-wrap items-center gap-2">
        {etat === 'accepte' && <StatusPill tone="ok" icone={<CheckCircle className="w-3.5 h-3.5" />}>Accepté</StatusPill>}
        {etat === 'refuse' && <StatusPill tone="alerte" icone={<XCircle className="w-3.5 h-3.5" />}>Refusé</StatusPill>}
        {etat === 'envoye' && <StatusPill tone="info" icone={<Send className="w-3.5 h-3.5" />}>Envoyé au client</StatusPill>}
        {etat === 'a_renvoyer' && <StatusPill tone="attente" icone={<Send className="w-3.5 h-3.5" />}>Modifié depuis l’envoi</StatusPill>}
        <span className="text-sm text-secondary-600">
          {repondu
            ? `le ${formatDateTimeFR(accord.repondu_at)}`
            : `le ${formatDateTimeFR(accord.envoi_at)}${accord.sent_to ? ` à ${accord.sent_to}` : ' (lien copié)'}`}
        </span>
      </div>

      {!repondu && (
        <p className="text-sm text-secondary-600">
          {etat === 'a_renvoyer'
            ? 'Le client lit encore l’ancienne version : renvoyez le devis.'
            : accord.opened_at ? `Ouvert par le client le ${formatDateTimeFR(accord.opened_at)}.` : 'Pas encore ouvert par le client.'}
        </p>
      )}

      {repondu && !parLeBureau && (
        <div className="flex flex-wrap items-end gap-4">
          {etat === 'accepte' && accord.signature_png && (
            <img src={accord.signature_png} alt={`Signature de ${accord.signataire_nom || 'du client'}`} className="h-16 max-w-[220px] rounded border border-secondary-200 bg-white object-contain" />
          )}
          <p className="text-sm text-secondary-700">
            {etat === 'accepte'
              ? <>Bon pour accord, signé en ligne par <span className="font-medium text-secondary-900">{accord.signataire_nom}</span>.</>
              : <>Refusé en ligne par le client{accord.motif_refus ? <> : « {accord.motif_refus} »</> : '.'}</>}
          </p>
        </div>
      )}

      {repondu && parLeBureau && (
        <p className="text-sm text-secondary-700">
          Noté par le bureau — {libelleMotif(accord.origine_motif)}{accord.origine_commentaire ? ` : ${accord.origine_commentaire}` : ''}.
          {' '}Ce n’est pas une signature du client.
        </p>
      )}

      {etat === 'accepte' && dansPennylane && (
        <p className="text-sm text-secondary-600">À accepter aussi dans Pennylane : son statut n’y suit pas l’accord donné ici.</p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {accord.pdf_path && (
          <button type="button" onClick={ouvrirPdf} className="inline-flex items-center gap-1 text-sm font-medium text-primary-600 hover:text-primary-700">
            <FileText className="w-4 h-4" /> {accord.accord_pdf_path ? 'Devis signé (PDF)' : 'Devis envoyé (PDF)'}
          </button>
        )}
        {repondu && !parLeBureau && (accord.ip || accord.user_agent || accord.pdf_sha256) && (
          <button type="button" onClick={() => setDetails((v) => !v)} aria-expanded={details} className="inline-flex items-center gap-1 text-sm text-secondary-600 hover:text-secondary-900">
            {details ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />} Détails techniques
          </button>
        )}
      </div>
      {details && (
        <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-xs text-secondary-600">
          {accord.sent_to && (<><dt>Lien envoyé à</dt><dd className="break-all">{accord.sent_to}</dd></>)}
          {accord.ip && (<><dt>Adresse IP</dt><dd>{accord.ip}</dd></>)}
          {accord.user_agent && (<><dt>Navigateur</dt><dd className="break-all">{accord.user_agent}</dd></>)}
          {accord.pdf_sha256 && (<><dt>Empreinte du PDF</dt><dd className="break-all font-mono">{accord.pdf_sha256}</dd></>)}
        </dl>
      )}
    </section>
  );
}

export default BlocAccord;

/**
 * EnvoiClient.jsx — « Envoyer au client » et « Copier le lien » d'un devis (pied de la fenêtre du devis).
 * Ne calcule rien : ce qui est ouvert et pourquoi vient de `disponibiliteEnvoi`, l'état de `etatAccord`
 * (src/lib/devisAccord.js). L'envoi lui-même est `useDevisAccord` (seule voie d'envoi).
 */
import { Loader2, Mail, Link2 } from 'lucide-react';
import { toast } from 'sonner';
import { disponibiliteEnvoi, messageAccord } from '@/lib/devisAccord';

/**
 * @param {object} props
 * @param {'non_envoye'|'envoye'|'a_renvoyer'|'accepte'|'refuse'} props.etat
 * @param {object} props.devis `{ quote, lines, totals, settings, devisConfig }` : ce que l'envoi génère
 * @param {object|null} props.client fiche client du devis (son e-mail)
 * @param {object|null} props.accord enregistrement de l'envoi
 * @param {boolean} props.moduleCommunication
 * @param {(devis: object) => Promise<object|null>} props.envoyerAuClient
 * @param {(devis: object) => Promise<object|null>} props.obtenirLien
 * @param {string|null} props.enCours 'email' | 'lien' | 'note' | null
 * @param {() => void} [props.onEnvoye]
 */
export function EnvoiClient({ etat, devis, client, accord, moduleCommunication, envoyerAuClient, obtenirLien, enCours, onEnvoye }) {
  if (etat === 'accepte' || etat === 'refuse') return null;
  const dispo = disponibiliteEnvoi({ quote: devis.quote, lines: devis.lines, client, moduleCommunication, accord });
  const dejaEnvoye = etat === 'envoye' || etat === 'a_renvoyer';

  const envoyer = async () => {
    try {
      const res = await envoyerAuClient(devis);
      if (!res) return;
      (res.avertissements || []).forEach((a) => toast.info(a));
      toast.success(`Devis envoyé à ${res.sent_to}`);
      onEnvoye?.();
    } catch (err) {
      toast.error(err?.message || messageAccord(null));
    }
  };

  const copier = async () => {
    try {
      const res = await obtenirLien(devis);
      if (!res) return;
      (res.avertissements || []).forEach((a) => toast.info(a));
      try {
        await navigator.clipboard.writeText(res.lien);
        toast.success('Lien copié');
      } catch {
        // Presse-papiers refusé par le navigateur : le lien reste lisible, à copier à la main.
        toast.info(res.lien, { duration: 30000 });
      }
      onEnvoye?.();
    } catch (err) {
      toast.error(err?.message || messageAccord(null));
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={copier}
        disabled={!dispo.lien.ouvert || !!enCours}
        className="btn-secondary btn-sm"
        title={dispo.lien.ouvert ? 'Copier le lien de réponse, à envoyer par SMS ou WhatsApp' : messageAccord(dispo.lien.raison)}
      >
        {enCours === 'lien' ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Link2 className="w-4 h-4 mr-1" />}
        Copier le lien
      </button>
      <button
        type="button"
        onClick={envoyer}
        disabled={!dispo.email.ouvert || !!enCours}
        className="btn-primary btn-sm"
        title={dispo.email.ouvert ? `Envoyer le devis par e-mail à ${client?.email || ''}` : messageAccord(dispo.email.raison)}
      >
        {enCours === 'email' ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Mail className="w-4 h-4 mr-1" />}
        {dejaEnvoye ? 'Renvoyer au client' : 'Envoyer au client'}
      </button>
    </>
  );
}

export default EnvoiClient;

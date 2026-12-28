/**
 * DevisLecture.jsx — le contenu d'un devis en lecture (fiche du devis) : client, lignes par chapitre, totaux,
 * dates, commentaire et conditions. Affichage seul, sorti de DevisModal (fichier de plus de 500 lignes).
 */
import { Fragment } from 'react';
import { User, MapPin, Phone, Mail } from 'lucide-react';
import { formatEuro, formatDateFR } from '@/lib/utils';
import { kitDe } from '@/lib/devisKit.js';
import { ligneAChiffrer } from '@/lib/devisAccord.js';
import { contactDuDevis } from '@/lib/devisClient.js';
import { chapitres } from '@/lib/devisDocumentModel.js';
import { finsImprimees } from '@/lib/devisMiseEnPage.js';
import DevisTvaSummary from './DevisTvaSummary';

/**
 * @param {{ quote: object, lines: object[], totals: object }} props
 */
export function DevisLecture({ quote, lines, totals }) {
  const contact = contactDuDevis(quote); // contact d'une société, vide pour un particulier
  // sous-total et saut de page imprimés après la dernière ligne d'un chapitre
  const groupes = chapitres(lines);
  const fins = finsImprimees(groupes);
  const finApres = new Map(groupes.flatMap((g, k) => (g.lignes.length ? [[g.lignes[g.lignes.length - 1], fins[k]]] : [])));
  return (
    <>
    {/* Client */}
    <div className="bg-secondary-50 rounded-lg p-4 space-y-2">
      <h3 className="text-xs font-semibold text-secondary-400 uppercase">Client</h3>
      <div className="grid gap-1.5 text-sm">
        <div className="flex items-center gap-2">
          <User className="w-4 h-4 text-secondary-400" />
          <span className="font-medium">{quote.client_display_name || '—'}</span>
          {contact && <span className="text-secondary-600">{contact}</span>}
        </div>
        {quote.client_address && (
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-secondary-400" />
            <span className="text-secondary-600">{[quote.client_address, quote.client_postal_code, quote.client_city].filter(Boolean).join(', ')}</span>
          </div>
        )}
        {quote.client_phone && (
          <div className="flex items-center gap-2">
            <Phone className="w-4 h-4 text-secondary-400" />
            <span className="text-secondary-600">{quote.client_phone}</span>
          </div>
        )}
        {quote.client_email && (
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-secondary-400" />
            <span className="text-secondary-600">{quote.client_email}</span>
          </div>
        )}
      </div>
    </div>

    {/* Lines table */}
    <div>
      <h3 className="text-xs font-semibold text-secondary-400 uppercase mb-2">Lignes</h3>
      <div className="space-y-1">
        {lines.map((line, i) => {
          if (line.line_type === 'section_title') {
            // chapitre sans ligne : masqué, comme dans le PDF et l'envoi Pennylane
            if (!lines[i + 1] || lines[i + 1].line_type === 'section_title') return null;
            // « prix masqués » : comme sur le document, les lignes s'affichent sans prix et le chapitre garde son sous-total
            const sousTotalHt = line.hide_prices === true && !kitDe(line)
              ? lines.slice(i + 1).reduce((acc, l) => (l.line_type === 'section_title' ? acc : acc + (Number(l.total_ht) || 0)), 0)
              : null;
            return (
              <div key={line.id} className="flex items-center justify-between py-1.5 px-2 bg-secondary-100 rounded text-xs font-semibold text-secondary-600 uppercase tracking-wider">
                <span>{line.designation}</span>
                {kitDe(line) ? (
                  <span className="normal-case tracking-normal text-secondary-500" title="Le client ne voit que cette ligne, au total du chapitre ; les articles ci-dessous restent dans Arpet">
                    Affiché au client : {kitDe(line)}
                  </span>
                ) : sousTotalHt !== null && (
                  <span className="normal-case tracking-normal text-secondary-500" title="Les prix de ce chapitre ne sont pas détaillés sur le document">
                    Prix masqués · sous-total {formatEuro(sousTotalHt)} HT
                  </span>
                )}
              </div>
            );
          }
          // la ligne appartient au dernier chapitre rencontré avant elle
          const chapitre = [...lines.slice(0, i)].reverse().find((l) => l.line_type === 'section_title');
          const prixMasques = chapitre?.hide_prices === true && !kitDe(chapitre);
          const aChiffrer = ligneAChiffrer(line);
          const fin = finApres.get(line);
          return (
            <Fragment key={line.id}>
            <div className="flex items-center justify-between py-1.5 px-2 text-sm border-b border-secondary-100">
              <div className="flex-1 min-w-0">
                <span className="text-secondary-900">{line.designation}</span>
                {line.supplier_name && (
                  <span className="text-secondary-400 text-xs ml-2">{line.supplier_name}</span>
                )}
                {aChiffrer && (
                  <span className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-medium" title="Ligne à 0 € : à chiffrer avant l'envoi dans Pennylane">À chiffrer</span>
                )}
              </div>
              <div className="flex items-center gap-4 flex-shrink-0 text-secondary-600">
                {prixMasques ? (
                  <span>{line.quantity} {line.unit || ''}</span>
                ) : (
                  <>
                    <span>{line.quantity} × {formatEuro(line.unit_price_ht)}{Number(line.discount_percent) > 0 ? ` − ${String(Number(line.discount_percent)).replace(".", ",")} %` : ""}</span>
                    <span className="font-medium text-secondary-900 w-24 text-right">{formatEuro(line.total_ht)}</span>
                  </>
                )}
              </div>
            </div>
            {fin && fin.sous_total_ht !== null && (
              <div className="flex justify-end gap-4 py-1.5 px-2 text-sm font-semibold text-secondary-900">
                <span>Sous-total HT</span><span className="w-24 text-right">{formatEuro(fin.sous_total_ht)}</span>
              </div>
            )}
            {fin?.saut && (
              <div className="flex items-center gap-2 py-1 text-xs text-secondary-500">
                <span className="flex-1 border-t border-dashed border-secondary-300" />Saut de page<span className="flex-1 border-t border-dashed border-secondary-300" />
              </div>
            )}
            </Fragment>
          );
        })}
      </div>
    </div>

    {/* Totals */}
    <DevisTvaSummary totals={totals} lines={lines} globalDiscountPercent={quote.global_discount_percent} />

    {/* Dates */}
    <div className="flex gap-6 text-sm text-secondary-500">
      <span>Créé le {formatDateFR(quote.created_at)}</span>
      {quote.validity_date && <span>Valable jusqu&apos;au {formatDateFR(quote.validity_date)}</span>}
      {quote.sent_at && <span>Envoyé le {formatDateFR(quote.sent_at)}</span>}
      {quote.accepted_at && <span>Accepté le {formatDateFR(quote.accepted_at)}</span>}
    </div>

    {/* Commentaire visible par le client */}
    {quote.commentaire && (
      <div>
        <h3 className="text-xs font-semibold text-secondary-400 uppercase mb-1">Commentaire (visible par le client)</h3>
        <p className="text-sm text-secondary-700 whitespace-pre-line">{quote.commentaire}</p>
      </div>
    )}

    {/* Conditions */}
    {quote.conditions && (
      <div>
        <h3 className="text-xs font-semibold text-secondary-400 uppercase mb-1">Conditions</h3>
        <p className="text-sm text-secondary-600 whitespace-pre-line">{quote.conditions}</p>
      </div>
    )}
    </>
  );
}

export default DevisLecture;

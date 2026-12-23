// src/apps/artisan/pages/settings/devis/ApercuDevis.jsx
// Aperçu HTML du devis : dessine le MÊME modèle que DevisPDF.jsx (buildDevisDocumentModel), zone par zone.
// Chaque zone est cliquable (→ le panneau ouvre le réglage) et s'encadre quand son réglage a le focus.
// Même direction artistique que le PDF (« papier à lettres », teintes du modèle) : l'une ne change pas sans l'autre.
// Rien n'est calculé ici : si un chiffre manque, c'est le modèle qu'il faut corriger.
import { PARTS_COLONNES as P, ZONES } from '@/lib/devisDocumentModel.js';

const LIBELLES = Object.fromEntries(ZONES.map((z) => [z.id, z]));

function Zone({ id, active, onClick, className = '', children, inline = false, lecture = false }) {
  const z = LIBELLES[id];
  const editable = !lecture && !!z?.accordeon;
  const Tag = inline ? 'span' : 'div';
  return (
    <Tag
      role={editable ? 'button' : undefined}
      tabIndex={editable ? 0 : undefined}
      onClick={editable ? () => onClick?.(id) : undefined}
      onKeyDown={editable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick?.(id); } } : undefined}
      title={z && !lecture ? (editable ? `Modifier : ${z.libelle}` : `${z.libelle} (porté par le devis)`) : undefined}
      className={`relative rounded-sm outline-offset-2 transition-shadow ${editable ? 'cursor-pointer hover:ring-2 hover:ring-primary-300/70' : ''} ${active ? 'ring-2 ring-primary-500 bg-primary-50/40' : ''} ${className}`}
    >
      {children}
    </Tag>
  );
}

/** Colonnes chiffrées et référence : mêmes parts que dans le PDF. */
const cellule = (part) => ({ flex: `${part} 1 0%` });

function Colonnes({ col, className = '', designation, reference, quantite, prix_unitaire, remise, tva, total, dessous = null }) {
  return (
    <div className={`flex ${className}`}>
      <div className="min-w-0 pr-2" style={cellule(P.designation + (col.reference ? P.reference : 0))}>
        <div className="flex">
          <div className="min-w-0 pr-2 font-bold" style={cellule(P.designation)}>{designation}</div>
          {col.reference && <div className="min-w-0 break-words" style={cellule(P.reference)}>{reference}</div>}
        </div>
        {dessous}
      </div>
      <div className="text-center" style={cellule(P.quantite)}>{quantite}</div>
      {col.prix_unitaire && <div className="text-right whitespace-nowrap" style={cellule(P.prix_unitaire)}>{prix_unitaire}</div>}
      {col.remise && <div className="text-right whitespace-nowrap" style={cellule(P.remise)}>{remise}</div>}
      {col.tva && <div className="text-right whitespace-nowrap" style={cellule(P.tva)}>{tva}</div>}
      <div className="text-right font-bold whitespace-nowrap" style={cellule(P.total)}>{total}</div>
    </div>
  );
}

// `lecture` : aperçu du devis en cours de saisie (éditeur) — aucune zone cliquable ni encadrée, et une zone vide
// n'apparaît pas, comme dans le PDF. Dans les réglages, une zone vide garde sa place pour rester cliquable.
export default function ApercuDevis({ model: m, zoneActive, onZoneClick, lecture = false }) {
  if (!m) return null;
  const t = m.teintes;
  const col = m.tableau.colonnes;
  const { commentaire_a_cote: comACote, conditions_a_cote: condACote } = m.mise_en_page;
  const props = (id, extra = '') => ({ id, active: !lecture && zoneActive === id, onClick: onZoneClick, className: extra, lecture });
  const vide = (texte) => <span className="font-normal italic text-secondary-500">{texte}</span>;
  const titre = (texte) => <div className="text-[11.5px] font-bold mb-1" style={{ color: t.titre }}>{texte}</div>;

  const commentaire = (m.commentaire.lignes.length > 0 || !lecture) && (
    <Zone {...props('commentaire', comACote ? 'mt-2' : 'mt-4')}>
      {m.commentaire.lignes.length ? <>{titre(m.commentaire.titre)}{m.commentaire.lignes.map((l, i) => <div key={i}>{l}</div>)}</> : vide('Commentaire du devis (saisi sur chaque devis, vide ici)')}
    </Zone>
  );

  const conditions = (
    <div className="flex-1 min-w-0 text-[10px] leading-normal" style={{ color: t.detail }}>
      {(m.conditions.lignes.length > 0 || !lecture) && (
        <Zone {...props('conditions')}>
          {titre(m.conditions.titre)}
          {m.conditions.lignes.length ? m.conditions.lignes.map((l, i) => <div key={i}>{l}</div>) : vide('Aucune condition')}
        </Zone>
      )}
      {(m.mention_speciale.lignes.length > 0 || !lecture) && (
        <Zone {...props('mention_speciale', 'mt-2 text-[11px] font-bold')}>
          <div style={{ color: t.encre }}>{m.mention_speciale.lignes.length ? m.mention_speciale.lignes.map((l, i) => <div key={i}>{l}</div>) : vide('Mention spéciale (vide)')}</div>
        </Zone>
      )}
      {(m.paiement.visible || !lecture) && (
        <Zone {...props('paiement', 'mt-3')}>
          {m.paiement.visible ? (
            <>
              {titre('Paiement')}
              {m.paiement.etablissement && <div>Établissement : {m.paiement.etablissement}</div>}
              <div>IBAN : {m.paiement.iban}</div>
              {m.paiement.bic && <div>BIC : {m.paiement.bic}</div>}
              {m.paiement.texte && <div>{m.paiement.texte}</div>}
            </>
          ) : vide(m.paiement.sans_iban ? 'Bloc demandé mais aucun IBAN dans Facturation' : 'Bloc paiement masqué')}
        </Zone>
      )}
    </div>
  );

  return (
    <div className="flex flex-col bg-white shadow-xl rounded-sm mx-auto w-full max-w-[720px] min-h-[1018px] px-12 pt-10 pb-7 text-[11px] leading-snug font-sans" style={{ color: t.encre }}>
      {/* En-tête : le logo, ou le nom de l'entreprise en grand quand il n'y en a pas */}
      <div className="flex justify-between items-center gap-6 pb-3">
        <Zone {...props('logo', 'min-w-0')}>
          {m.logo.url
            ? <img src={m.logo.url} alt="" className="h-[92px] w-[230px] object-contain object-left" />
            : <div className="text-2xl font-bold leading-tight">{m.emetteur.nom}</div>}
          {!m.logo.url && !lecture && <div className="text-[10px]">{vide(m.logo.visible ? 'logo (Organisation)' : 'logo masqué')}</div>}
        </Zone>
        <Zone {...props('emetteur', 'text-right text-[10px]')}>
          {m.logo.url && <div className="text-xs font-bold mb-0.5">{m.emetteur.nom}</div>}
          {m.emetteur.lignes.map((l, i) => <div key={i} style={{ color: t.second }}>{l}</div>)}
        </Zone>
      </div>
      <div className="h-1" style={{ backgroundColor: t.trait }} />
      <div className="h-px mt-0.5 mb-6" style={{ backgroundColor: t.titre }} />

      {/* Parties */}
      <div className="flex gap-7 mb-5">
        <Zone {...props('entete', 'flex-1 min-w-0')}>
          <div className="text-[28px] font-bold leading-tight mb-1" style={{ color: t.titre }}>{m.entete.titre}</div>
          {m.entete.numero && <div className="font-bold">{m.entete.numero}</div>}
          {m.entete.date && <div>{m.entete.date}</div>}
        </Zone>
        <Zone {...props('client', 'w-[260px] shrink-0')}>
          {m.client.lignes.length ? m.client.lignes.map((l, i) => <div key={i} className={i === 0 ? 'text-[13px] font-bold' : 'text-[11.5px]'}>{l}</div>) : <div>—</div>}
        </Zone>
      </div>

      {m.objet.texte && <Zone {...props('objet', 'mb-2 text-base font-bold leading-tight')}>{m.objet.texte}</Zone>}
      {(m.intro.lignes.length > 0 || !lecture) && (
        <Zone {...props('intro', 'mb-2')}>
          {m.intro.lignes.length ? m.intro.lignes.map((l, i) => <p key={i} className="mb-1">{l}</p>) : vide('Introduction (vide)')}
        </Zone>
      )}
      {(m.acompte.lignes.length > 0 || !lecture) && (
        <Zone {...props('acompte', 'mb-3')}>
          {m.acompte.lignes.length ? m.acompte.lignes.map((l, i) => <p key={i} className="mb-1">{l}</p>) : vide('Acompte et échéancier (vide)')}
        </Zone>
      )}

      {/* Tableau */}
      <Zone {...props('tableau')}>
        <div className="border-y py-1.5 text-[10.5px] font-bold" style={{ borderColor: t.encre }}>
          <Colonnes col={col} designation="Désignation" reference="Réf." quantite="Qté" prix_unitaire="P.U. HT" remise="Remise" tva="TVA" total="Total HT" />
        </div>
        {m.tableau.chapitres.map((c, ci) => (
          <div key={ci}>
            {c.saut_avant && (
              <div className="flex items-center gap-2 mt-3 text-[11px] text-secondary-500">
                <span className="flex-1 border-t border-dashed border-secondary-400" />Page suivante<span className="flex-1 border-t border-dashed border-secondary-400" />
              </div>
            )}
            {c.titre && (
              <div className={`flex justify-between gap-3 pt-3 pb-1 text-[13px] font-bold ${c.lignes.length ? '' : 'border-b'}`} style={{ color: t.titre, borderColor: t.filet }}>
                <span>{c.titre}</span>
                {(!col.detail || c.prix_masques) && <span className="whitespace-nowrap">{c.sous_total}</span>}
              </div>
            )}
            {c.lignes.map((l, i) => (
              <div key={i} className="py-1.5 border-b" style={{ borderColor: t.filet }}>
                <Colonnes
                  col={col}
                  {...l}
                  dessous={(l.description || l.caracteristiques.length > 0) && (
                    <div className="mt-0.5 text-[10px]" style={{ color: t.detail }}>
                      {l.description && <div className="whitespace-pre-line">{l.description}</div>}
                      {l.caracteristiques.map((x, k) => <div key={k} className="text-[9px]">{x}</div>)}
                    </div>
                  )}
                />
              </div>
            ))}
            {c.sous_total_groupe && (
              <div className="flex justify-end gap-6 py-2 text-xs font-bold"><span>Sous-total HT</span><span className="whitespace-nowrap">{c.sous_total_groupe}</span></div>
            )}
          </div>
        ))}
      </Zone>

      {/* Validité et commentaire à gauche, totaux à droite */}
      <div className="flex gap-7 mt-3">
        <div className="flex-1 min-w-0">
          <Zone {...props('validite', 'font-bold')}>{m.validite.texte}</Zone>
          {comACote && commentaire}
        </div>
        <Zone {...props('totaux', 'w-[260px] shrink-0')}>
          {m.totaux.lignes.map((l, i) => (l.libelle === 'Total TTC' ? (
            <div key={i} className="mt-1.5 border-t-4 border-b py-2 flex justify-between items-center font-bold" style={{ borderTopColor: t.trait, borderBottomColor: t.titre }}>
              <span className="text-[13px]">{l.libelle}</span><span className="text-xl leading-tight whitespace-nowrap">{l.valeur}</span>
            </div>
          ) : (
            <div key={i} className={`flex justify-between py-0.5 ${l.gras ? 'font-bold' : ''}`}><span>{l.libelle}</span><span>{l.valeur}</span></div>
          )))}
        </Zone>
      </div>
      {!comACote && commentaire}

      {/* Conditions à gauche de la signature ; longues, elles prennent toute la largeur au-dessus */}
      <div className={`mt-5 ${condACote ? 'flex gap-7' : 'space-y-5'}`}>
        {conditions}
        <Zone {...props('signature', 'w-[260px] shrink-0 self-start ml-auto border border-current p-3.5')}>
          <div className="font-bold mb-16">{m.signature.libelle}</div>
          <div className="border-t border-current pt-1 text-[10px]" style={{ color: t.second }}>{m.signature.sous_libelle}</div>
        </Zone>
      </div>

      <div className="mt-auto pt-8">
        <Zone {...props('pied_de_page', 'pt-1.5 border-t text-[9px] whitespace-pre-line')}>
          <span style={{ color: t.second }}>{m.pied_de_page.texte}</span>
        </Zone>
      </div>
    </div>
  );
}

/**
 * DevisPDF.jsx — Template PDF devis (@react-pdf/renderer)
 * ============================================================================
 * Ne calcule ni ne formate RIEN : il dessine le modèle produit par
 * `buildDevisDocumentModel` (src/lib/devisDocumentModel.js), la même source que
 * l'aperçu de Settings → Devis. Ajouter une zone = l'ajouter au modèle (et à
 * ZONES), puis ici ET dans ApercuDevis.jsx.
 *
 * Direction artistique « papier à lettres » (Eric 2026-12-22) : le devis est aussi
 * imprimé. Pas d'aplat, pas de tuile ; les couleurs de l'entreprise ne servent
 * qu'aux traits et aux titres (`m.teintes`, src/lib/devisTeintes.js).
 * ============================================================================
 */
/* eslint-disable react-refresh/only-export-components -- react-pdf : jamais monté dans le DOM, le fast refresh ne s'applique pas */

import { Document, Page, Text as TextPdf, View, Image, StyleSheet, pdf } from '@react-pdf/renderer';
import { PARTS_COLONNES as P, ligneInsecable } from '@/lib/devisDocumentModel.js';
import { morceauxDuTableau } from '@/lib/devisMiseEnPage.js';

// react-pdf coupe les mots avec les règles de l'anglais (« gran-ulés ») : ici, un mot ne se coupe jamais.
const motEntier = (mot) => [mot];
const Text = (props) => <TextPdf hyphenationCallback={motEntier} {...props} />;

// ============================================================================
// STYLES (les couleurs viennent du modèle, jamais d'ici)
// ============================================================================

const LARGEUR_DROITE = 215; // colonne de droite : client, totaux et signature sur la même verticale

const s = StyleSheet.create({
  page: { paddingHorizontal: 42, paddingTop: 32, fontSize: 9, fontFamily: 'Helvetica' },
  gras: { fontWeight: 'bold' },
  entete: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 20, paddingBottom: 9 },
  logo: { width: 190, height: 76, objectFit: 'contain', objectPosition: 'left' },
  nomSansLogo: { flex: 1, fontSize: 20, lineHeight: 1.15, fontWeight: 'bold' },
  coordonnees: { alignItems: 'flex-end', maxWidth: 290 },
  nom: { fontSize: 10, fontWeight: 'bold', marginBottom: 2 },
  coordonnee: { fontSize: 8, lineHeight: 1.4, textAlign: 'right' },
  traitFort: { height: 3 },
  traitFin: { height: 0.75, marginTop: 2, marginBottom: 20 },
  parties: { flexDirection: 'row', gap: 24, marginBottom: 18 },
  titre: { fontSize: 23, fontWeight: 'bold', marginBottom: 6 },
  numero: { fontSize: 9, lineHeight: 1.45, fontWeight: 'bold' },
  texte: { fontSize: 9, lineHeight: 1.45 },
  droite: { width: LARGEUR_DROITE },
  clientNom: { fontSize: 11, fontWeight: 'bold', marginBottom: 2 },
  clientLigne: { fontSize: 9.5, lineHeight: 1.45 },
  objet: { fontSize: 13, lineHeight: 1.2, fontWeight: 'bold', marginBottom: 6 },
  paragraphe: { fontSize: 9, lineHeight: 1.45, marginBottom: 8 },
  tableTete: { flexDirection: 'row', paddingVertical: 5, borderTopWidth: 0.75, borderBottomWidth: 0.75, fontSize: 8.5, fontWeight: 'bold' },
  chapitre: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingTop: 10, paddingBottom: 3, fontSize: 11, fontWeight: 'bold' },
  ligne: { flexDirection: 'row', paddingVertical: 5, borderBottomWidth: 0.5, fontSize: 9 },
  sousTotal: { flexDirection: 'row', justifyContent: 'flex-end', gap: 18, paddingTop: 7, paddingBottom: 8, fontSize: 10, fontWeight: 'bold' },
  description: { fontSize: 8, lineHeight: 1.35, marginTop: 2 },
  caracteristique: { fontSize: 7.5, marginTop: 0.5 },
  // « Désignation » et « Réf. » forment un bloc : la description court sous les deux.
  blocDesignation: { paddingRight: 6 },
  colDesignation: { flex: P.designation, paddingRight: 6 },
  colRef: { flex: P.reference },
  colQty: { flex: P.quantite, textAlign: 'center' },
  colPU: { flex: P.prix_unitaire, textAlign: 'right' },
  colRemise: { flex: P.remise, textAlign: 'right' },
  colTVA: { flex: P.tva, textAlign: 'right' },
  colTotal: { flex: P.total, textAlign: 'right', fontWeight: 'bold' },
  bas: { flexDirection: 'row', gap: 24 },
  blocTitre: { fontSize: 9.5, fontWeight: 'bold', marginBottom: 4 },
  validite: { fontSize: 9, fontWeight: 'bold', marginBottom: 8 },
  total: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2.5, fontSize: 9 },
  totalTtc: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 5, paddingVertical: 7, borderTopWidth: 3, borderBottomWidth: 0.75, fontWeight: 'bold' },
  conditions: { fontSize: 8, lineHeight: 1.5 },
  mention: { fontSize: 9, lineHeight: 1.4, fontWeight: 'bold', marginTop: 8 },
  signatureZone: { width: LARGEUR_DROITE, marginLeft: 'auto', alignSelf: 'flex-start', padding: 12, borderWidth: 0.75 },
  // 54 de haut sous le libellé : la place de la date, du nom et d'une signature lisible, posés là après un accord
  // en ligne (edge devis-accord, accordPdf.ts : la zone est mesurée dans le PDF, pas supposée).
  signatureLabel: { fontSize: 9, fontWeight: 'bold', marginBottom: 54 },
  signatureLine: { borderTopWidth: 0.75, paddingTop: 4, fontSize: 8 },
  footer: { position: 'absolute', bottom: 22, left: 42, right: 42, borderTopWidth: 0.5, paddingTop: 5, flexDirection: 'row', gap: 16, fontSize: 7 },
});

// ============================================================================
// MORCEAUX
// ============================================================================

const blocDesignation = (col) => [s.blocDesignation, { flex: P.designation + (col.reference ? P.reference : 0) }];

function TeteTableau({ col, t }) {
  return (
    <View fixed style={[s.tableTete, { borderColor: t.encre }]}>
      <View style={[blocDesignation(col), { flexDirection: 'row' }]}>
        <Text style={s.colDesignation}>Désignation</Text>
        {col.reference ? <Text style={s.colRef}>Réf.</Text> : null}
      </View>
      <Text style={s.colQty}>Qté</Text>
      {col.prix_unitaire ? <Text style={s.colPU}>P.U. HT</Text> : null}
      {col.remise ? <Text style={s.colRemise}>Remise</Text> : null}
      {col.tva ? <Text style={s.colTVA}>TVA</Text> : null}
      <Text style={s.colTotal}>Total HT</Text>
    </View>
  );
}

function Ligne({ l, col, t }) {
  return (
    <View wrap={!ligneInsecable(l)} style={[s.ligne, { borderBottomColor: t.filet }]}>
      <View style={blocDesignation(col)}>
        <View style={{ flexDirection: 'row' }}>
          <Text style={[s.colDesignation, s.gras]}>{l.designation}</Text>
          {col.reference ? <Text style={s.colRef}>{l.reference}</Text> : null}
        </View>
        {l.description ? <Text style={[s.description, { color: t.detail }]}>{l.description}</Text> : null}
        {l.caracteristiques.map((c, k) => <Text key={k} style={[s.caracteristique, { color: t.detail }]}>{c}</Text>)}
      </View>
      <Text style={s.colQty}>{l.quantite}</Text>
      {col.prix_unitaire ? <Text style={s.colPU}>{l.prix_unitaire}</Text> : null}
      {col.remise ? <Text style={s.colRemise}>{l.remise}</Text> : null}
      {col.tva ? <Text style={s.colTVA}>{l.tva}</Text> : null}
      <Text style={s.colTotal}>{l.total}</Text>
    </View>
  );
}

/**
 * Le titre du chapitre reste avec sa première ligne : jamais seul en bas de page. De même, le sous-total posé après le
 * chapitre reste avec sa dernière ligne.
 */
function Chapitre({ c, col, t }) {
  const [premiere, ...suite] = c.lignes;
  const derniere = suite.pop();
  const sousTotal = c.sous_total_groupe ? <View style={s.sousTotal}><Text>Sous-total HT</Text><Text>{c.sous_total_groupe}</Text></View> : null;
  return (
    <View>
      <View wrap={!!premiere && !ligneInsecable(premiere)}>
        {c.titre ? (
          <View style={[s.chapitre, { color: t.titre }, !premiere && { borderBottomWidth: 0.5, borderBottomColor: t.filet }]}>
            <Text style={{ flex: 1 }}>{c.titre}</Text>
            {(!col.detail || c.prix_masques) ? <Text>{c.sous_total}</Text> : null}
          </View>
        ) : null}
        {premiere ? <Ligne l={premiere} col={col} t={t} /> : null}
        {derniere ? null : sousTotal}
      </View>
      {suite.map((l, i) => <Ligne key={i} l={l} col={col} t={t} />)}
      {derniere ? (
        <View wrap={!ligneInsecable(derniere)}>
          <Ligne l={derniere} col={col} t={t} />
          {sousTotal}
        </View>
      ) : null}
    </View>
  );
}

function Commentaire({ m, style }) {
  if (!m.commentaire.lignes.length) return null;
  return (
    <View style={style}>
      <Text style={[s.blocTitre, { color: m.teintes.titre }]}>{m.commentaire.titre}</Text>
      {m.commentaire.lignes.map((l, i) => <Text key={i} style={s.texte}>{l}</Text>)}
    </View>
  );
}

/** Conditions de vente, mention spéciale et paiement : à gauche de la signature, ou au-dessus s'ils sont longs. */
function Conditions({ m }) {
  const t = m.teintes;
  return (
    <>
      {m.conditions.lignes.length ? (
        <View>
          <Text style={[s.blocTitre, { color: t.titre }]}>{m.conditions.titre}</Text>
          {m.conditions.lignes.map((l, i) => <Text key={i} style={[s.conditions, { color: t.detail }]}>{l}</Text>)}
        </View>
      ) : null}
      {m.mention_speciale.lignes.map((l, i) => <Text key={`m${i}`} style={s.mention}>{l}</Text>)}
      {m.paiement.visible ? (
        <View wrap={false} style={{ marginTop: 10 }}>
          <Text style={[s.blocTitre, { color: t.titre }]}>Paiement</Text>
          {m.paiement.etablissement ? <Text style={[s.conditions, { color: t.detail }]}>Établissement : {m.paiement.etablissement}</Text> : null}
          <Text style={[s.conditions, { color: t.detail }]}>IBAN : {m.paiement.iban}</Text>
          {m.paiement.bic ? <Text style={[s.conditions, { color: t.detail }]}>BIC : {m.paiement.bic}</Text> : null}
          {m.paiement.texte ? <Text style={[s.conditions, { color: t.detail }]}>{m.paiement.texte}</Text> : null}
        </View>
      ) : null}
    </>
  );
}

function Signature({ m, style }) {
  const t = m.teintes;
  return (
    <View wrap={false} style={[s.signatureZone, { borderColor: t.encre }, style]}>
      <Text style={s.signatureLabel}>{m.signature.libelle}</Text>
      <Text style={[s.signatureLine, { borderTopColor: t.second, color: t.second }]}>{m.signature.sous_libelle}</Text>
    </View>
  );
}

// ============================================================================
// DOCUMENT
// ============================================================================

/** @param {{ model: ReturnType<import('@/lib/devisDocumentModel').buildDevisDocumentModel> }} p */
function DevisDocument({ model: m }) {
  const t = m.teintes;
  const col = m.tableau.colonnes;
  const { commentaire_a_cote: comACote, conditions_a_cote: condACote, lignes_du_pied: lignesPied } = m.mise_en_page;
  return (
    <Document>
      <Page size="A4" style={[s.page, { color: t.encre, paddingBottom: 38 + 9 * lignesPied }]}>
        <View style={s.entete}>
          {m.logo.url ? <Image src={m.logo.url} style={s.logo} /> : <Text style={s.nomSansLogo}>{m.emetteur.nom}</Text>}
          <View style={s.coordonnees}>
            {m.logo.url ? <Text style={s.nom}>{m.emetteur.nom}</Text> : null}
            {m.emetteur.lignes.map((l, i) => <Text key={i} style={[s.coordonnee, { color: t.second }]}>{l}</Text>)}
          </View>
        </View>
        <View style={[s.traitFort, { backgroundColor: t.trait }]} />
        <View style={[s.traitFin, { backgroundColor: t.titre }]} />

        <View style={s.parties}>
          <View style={{ flex: 1 }}>
            <Text style={[s.titre, { color: t.titre }]}>{m.entete.titre}</Text>
            {m.entete.numero ? <Text style={s.numero}>{m.entete.numero}</Text> : null}
            {m.entete.date ? <Text style={s.texte}>{m.entete.date}</Text> : null}
          </View>
          <View style={s.droite}>
            {m.client.lignes.length
              ? m.client.lignes.map((l, i) => <Text key={i} style={i === 0 ? s.clientNom : s.clientLigne}>{l}</Text>)
              : <Text style={s.clientLigne}>—</Text>}
          </View>
        </View>

        {m.objet.texte ? <Text style={s.objet}>{m.objet.texte}</Text> : null}
        {m.intro.lignes.map((l, i) => <Text key={`i${i}`} style={s.paragraphe}>{l}</Text>)}
        {m.acompte.lignes.map((l, i) => <Text key={`a${i}`} style={s.paragraphe}>{l}</Text>)}

        {/* Un morceau de tableau par saut de page : react-pdf n'obéit à `break` que sur un enfant direct de la page. */}
        {morceauxDuTableau(m.tableau.chapitres).map((morceau, k) => (
          <View key={`t${k}`} break={k > 0}>
            <TeteTableau col={col} t={t} />
            {morceau.map((c, i) => <Chapitre key={i} c={c} col={col} t={t} />)}
          </View>
        ))}

        <View wrap={false} style={[s.bas, { marginTop: 10 }]}>
          <View style={{ flex: 1, paddingTop: 2 }}>
            <Text style={s.validite}>{m.validite.texte}</Text>
            {comACote ? <Commentaire m={m} /> : null}
          </View>
          <View style={s.droite}>
            {m.totaux.lignes.map((l, i) => (l.libelle === 'Total TTC' ? (
              <View key={i} style={[s.totalTtc, { borderTopColor: t.trait, borderBottomColor: t.titre }]}>
                <Text style={{ fontSize: 11 }}>{l.libelle}</Text>
                <Text style={{ fontSize: 17 }}>{l.valeur}</Text>
              </View>
            ) : (
              <View key={i} style={[s.total, l.gras && s.gras]}>
                <Text>{l.libelle}</Text>
                <Text>{l.valeur}</Text>
              </View>
            )))}
          </View>
        </View>
        {comACote ? null : <Commentaire m={m} style={{ marginTop: 14 }} />}

        {condACote ? (
          <View wrap={false} style={[s.bas, { marginTop: 16 }]}>
            <View style={{ flex: 1 }}><Conditions m={m} /></View>
            <Signature m={m} />
          </View>
        ) : (
          <>
            <View style={{ marginTop: 16 }}><Conditions m={m} /></View>
            <Signature m={m} style={{ marginTop: 16 }} />
          </>
        )}

        <View fixed style={[s.footer, { borderTopColor: t.filet, color: t.second }]}>
          <Text style={{ flex: 1 }}>{m.pied_de_page.texte}</Text>
          <Text render={({ pageNumber, totalPages }) => (totalPages > 1 ? `Page ${pageNumber} / ${totalPages}` : '')} />
        </View>
      </Page>
    </Document>
  );
}

// ============================================================================
// EXPORT
// ============================================================================

/** @param {object} model  buildDevisDocumentModel(...) */
export async function generateDevisPdfBlob(model) {
  return pdf(<DevisDocument model={model} />).toBlob();
}

export default DevisDocument;

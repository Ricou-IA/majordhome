/**
 * CertificatPDF.jsx - Certificat d'Entretien & Ramonage
 * ============================================================================
 * Template PDF A4 compact (1 page) avec @react-pdf/renderer.
 * Palette : bleu #1B4F72, orange #E67E22.
 * ============================================================================
 */
/* eslint-disable react-refresh/only-export-components -- react-pdf : jamais monté dans le DOM, le fast refresh ne s'applique pas */

import {
  Document,
  Page,
  Text,
  View,
  Image,
  StyleSheet,
  pdf,
} from '@react-pdf/renderer';
import {
  COMBUSTIBLES,
  CONTROLES_SECURITE_ITEMS,
  MESURES_PAR_TYPE,
  METHODES_RAMONAGE,
  TAUX_DEPOTS,
  sectionsPourProfil,
  getNettoyageItems,
} from './constants';
import { formatDateLettre } from '@/lib/attestationEntretienModel';
import { anomalieImprimee } from '@/lib/certificatAnomalies';
import { buildCompanyInfo } from '@/lib/orgBranding';
import { fetchAsDataUrl } from '@/lib/imageDataUrl';

// ============================================================================
// COULEURS
// ============================================================================

const C = {
  bleu: '#1B4F72',
  bleuClair: '#D6EAF8',
  orange: '#E67E22',
  vert: '#27AE60',
  rouge: '#E74C3C',
  gris: '#5D6D7E',
  grisClair: '#F2F3F4',
  blanc: '#FFFFFF',
  noir: '#2C3E50',
};

// ============================================================================
// STYLES — ultra compact pour tenir sur 1 page A4
// ============================================================================

const s = StyleSheet.create({
  page: { padding: 24, paddingBottom: 40, fontSize: 7, fontFamily: 'Helvetica', color: C.noir },
  // Header
  header: { flexDirection: 'column', alignItems: 'center', marginBottom: 10, borderBottom: `2px solid ${C.bleu}`, paddingBottom: 6 },
  headerTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', width: '100%' },
  headerCenter: { alignItems: 'center', marginTop: 4 },
  logo: { height: 50, maxWidth: 140, objectFit: 'contain' },
  logoVide: { width: 50, height: 50 },
  title: { fontSize: 14, fontFamily: 'Helvetica-Bold', color: C.bleu, textAlign: 'center' },
  subtitle: { fontSize: 8, color: C.gris, marginTop: 2, textAlign: 'center' },
  reference: { fontSize: 9, fontFamily: 'Helvetica-Bold', color: C.orange },
  // Section
  sectionTitle: { fontSize: 8, fontFamily: 'Helvetica-Bold', color: C.bleu, marginTop: 10, marginBottom: 3, borderBottom: `0.5px solid ${C.bleuClair}`, paddingBottom: 1 },
  // Layout
  row2: { flexDirection: 'row', gap: 8 },
  col: { flex: 1 },
  // Champs
  fieldRow: { flexDirection: 'row', marginBottom: 1 },
  fieldLabel: { width: 80, color: C.gris, fontSize: 6.5 },
  fieldValue: { flex: 1, fontFamily: 'Helvetica-Bold', fontSize: 6.5 },
  // Table compacte
  tableHeader: { flexDirection: 'row', backgroundColor: C.bleu, paddingVertical: 2, paddingHorizontal: 3, borderRadius: 1 },
  tableHeaderCell: { color: C.blanc, fontSize: 6, fontFamily: 'Helvetica-Bold' },
  tableRow: { flexDirection: 'row', paddingVertical: 1.5, paddingHorizontal: 3, borderBottom: `0.5px solid ${C.grisClair}` },
  tableCell: { fontSize: 6.5 },
  // Conformité
  conforme: { color: C.vert, fontFamily: 'Helvetica-Bold', fontSize: 6.5 },
  nonConforme: { color: C.rouge, fontFamily: 'Helvetica-Bold', fontSize: 6.5 },
  na: { color: C.gris, fontSize: 6.5 },
  // Bilan
  bilanBox: { padding: 5, borderRadius: 2, marginTop: 2 },
  bilanTitle: { fontSize: 8, fontFamily: 'Helvetica-Bold' },
  // Signature
  signatureZone: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, paddingTop: 4, borderTop: `0.5px solid ${C.grisClair}` },
  signatureBlock: { width: '45%' },
  signatureLabel: { fontSize: 6, color: C.gris, marginBottom: 2 },
  signatureImage: { maxHeight: 50, maxWidth: 150 },
  signatureName: { fontSize: 7, fontFamily: 'Helvetica-Bold', marginTop: 1 },
  signatureDate: { fontSize: 6, color: C.gris },
  // Footer
  footer: { position: 'absolute', bottom: 14, left: 24, right: 24, borderTop: `0.5px solid ${C.grisClair}`, paddingTop: 3 },
  footerText: { fontSize: 5.5, color: C.gris, textAlign: 'center' },
});

// ============================================================================
// HELPERS
// ============================================================================

/** Libellé d'une valeur enregistrée par son code (« mecanique » → « Mécanique »). */
const libelle = (options, code) => options.find(o => o.value === code)?.label || code;

function Conf({ value }) {
  if (value === 'conforme') return <Text style={s.conforme}>C</Text>;
  if (value === 'non_conforme') return <Text style={s.nonConforme}>NC</Text>;
  return <Text style={s.na}>-</Text>;
}

function Field({ label, value }) {
  return (
    <View style={s.fieldRow}>
      <Text style={s.fieldLabel}>{label}</Text>
      <Text style={s.fieldValue}>{value || '-'}</Text>
    </View>
  );
}

// ============================================================================
// DOCUMENT PDF
// ============================================================================

// Identité, logo et certifications = réglages de l'organisation (`buildCompanyInfo(settings)`),
// passés par l'appelant. Aucune entreprise en dur : une mention non renseignée n'est pas imprimée.
function CertificatDocument({ data, company, logoSrc }) {
  const org = company || buildCompanyInfo(null);
  const companyHeader = org.legalName || org.name;
  const rge = (org.rgeCertifications || []).filter(Boolean);
  const companyFooter = [
    org.name,
    [org.legalForm, org.siret ? `SIRET ${org.siret}` : ''].filter(Boolean).join(' '),
    org.city ? `${org.city}${org.postalCode ? ` (${org.postalCode})` : ''}` : '',
    rge.length ? `RGE ${rge.join(', ')}` : '',
  ].filter(Boolean).join(' - ');
  // `profil` et `equipement_type_label` sont posés par l'appelant (wizard) depuis
  // le référentiel de l'org : le PDF ne connaît ni l'enum ni les catégories.
  const config = sectionsPourProfil(data.profil);
  const controles = data.donnees_entretien?.controles_securite || {};
  const nettoyage = data.donnees_entretien?.nettoyage || {};
  const fgaz = data.donnees_entretien?.fgaz || {};
  const ramonage = data.donnees_ramonage || {};
  const mesures = data.mesures || {};
  // Helvetica n'a pas l'indice « ₂ » : « CO₂ » s'imprimait « CO‚ ».
  const mesuresItems = (MESURES_PAR_TYPE[config.mesuresLabel] || []).map(m => ({ ...m, label: m.label.replace('₂', '2') }));
  const pieces = data.pieces_remplacees || [];
  const nettoyageItems = getNettoyageItems(data.profil);
  const dateIntervention = formatDateLettre(data.date_intervention)?.long || '';
  const anomalie = anomalieImprimee(data);

  const bilanColor = data.bilan_conformite === 'conforme' ? C.vert :
    data.bilan_conformite === 'anomalie' ? C.orange : C.rouge;
  const bilanBg = data.bilan_conformite === 'conforme' ? '#EAFAF1' :
    data.bilan_conformite === 'anomalie' ? '#FDEBD0' : '#FADBD8';
  const bilanLabel = data.bilan_conformite === 'conforme' ? 'INSTALLATION CONFORME' :
    data.bilan_conformite === 'anomalie' ? 'ANOMALIE(S) DÉTECTÉE(S)' : "ARRÊT D'URGENCE";

  // Fusionner contrôles + nettoyage en une seule liste
  const allChecks = [
    ...CONTROLES_SECURITE_ITEMS.filter(item => !item.hasNumericField).map(item => ({ label: item.label, value: controles[item.key] })),
    ...nettoyageItems.map(item => ({ label: item.label, value: nettoyage[item.key] })),
  ];
  // Split en 2 colonnes
  const midIdx = Math.ceil(allChecks.length / 2);
  const checksLeft = allChecks.slice(0, midIdx);
  const checksRight = allChecks.slice(midIdx);

  return (
    <Document>
      <Page size="A4" style={s.page}>
        {/* EN-TÊTE */}
        <View style={s.header}>
          <View style={s.headerTop}>
            {logoSrc ? <Image src={logoSrc} style={s.logo} /> : <View style={s.logoVide} />}
            <View style={{ alignItems: 'flex-end' }}>
              {data.reference ? <Text style={s.reference}>{data.reference}</Text> : null}
              <Text style={s.subtitle}>{dateIntervention || ' '}</Text>
            </View>
          </View>
          <View style={s.headerCenter}>
            <Text style={s.title}>{companyHeader}</Text>
            <Text style={s.subtitle}>CERTIFICAT D&apos;ENTRETIEN{config.showRamonage ? ' & RAMONAGE' : ''}</Text>
          </View>
        </View>

        {/* CLIENT & TECHNICIEN */}
        <Text style={s.sectionTitle}>CLIENT & TECHNICIEN</Text>
        <View style={s.row2}>
          <View style={s.col}>
            <Field label="Client" value={data.client_name} />
            <Field label="Adresse" value={data.client_address} />
            <Field label="Téléphone" value={data.client_phone} />
          </View>
          <View style={s.col}>
            <Field label="Technicien" value={data.technicien_nom} />
            <Field label="Certifications" value={(data.technicien_certifications || []).join(', ')} />
          </View>
        </View>

        {/* ÉQUIPEMENT */}
        <Text style={s.sectionTitle}>ÉQUIPEMENT</Text>
        <View style={s.row2}>
          <View style={s.col}>
            <Field label="Type" value={data.equipement_type_label || data.equipement_type} />
            <Field label="Marque / Modèle" value={[data.equipement_marque, data.equipement_modele].filter(Boolean).join(' ')} />
            <Field label="N° de série" value={data.equipement_numero_serie} />
          </View>
          <View style={s.col}>
            <Field label="Puissance" value={data.equipement_puissance_kw ? `${data.equipement_puissance_kw} kW` : '-'} />
            {data.combustible && <Field label="Combustible" value={libelle(COMBUSTIBLES, data.combustible)} />}
            {data.equipement_fluide && <Field label="Fluide" value={`${data.equipement_fluide} ${data.equipement_charge_kg ? `(${data.equipement_charge_kg} kg)` : ''}`} />}
          </View>
        </View>

        {/* CONTRÔLES & NETTOYAGE — 2 colonnes compactes */}
        <Text style={s.sectionTitle}>CONTRÔLES & NETTOYAGE</Text>
        <View style={s.row2}>
          {/* Col gauche */}
          <View style={s.col}>
            {checksLeft.map((item, i) => (
              <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 1, borderBottom: `0.5px solid ${C.grisClair}` }}>
                <Text style={{ fontSize: 6, flex: 3 }}>{item.label}</Text>
                <Conf value={item.value} />
              </View>
            ))}
          </View>
          {/* Col droite */}
          <View style={s.col}>
            {checksRight.map((item, i) => (
              <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 1, borderBottom: `0.5px solid ${C.grisClair}` }}>
                <Text style={{ fontSize: 6, flex: 3 }}>{item.label}</Text>
                <Conf value={item.value} />
              </View>
            ))}
          </View>
        </View>

        {/* RAMONAGE (conditionnel) */}
        {config.showRamonage && ramonage.conduits && (
          <>
            <Text style={s.sectionTitle}>RAMONAGE</Text>
            <View style={s.row2}>
              <View style={s.col}>
                {(ramonage.conduits || []).map((conduit, i) => (
                  <Field key={i} label={conduit.label || `Conduit ${i + 1}`} value={conduit.resultat === 'ramone' ? 'Ramoné' : conduit.resultat === 'obstrue' ? 'Obstrué' : '-'} />
                ))}
                <Field label="Méthode" value={libelle(METHODES_RAMONAGE, ramonage.methode)} />
              </View>
              <View style={s.col}>
                <Field label="Taux de dépôts" value={libelle(TAUX_DEPOTS, ramonage.taux_depots)} />
                {ramonage.observations_conduit && <Field label="Observations" value={ramonage.observations_conduit} />}
              </View>
            </View>
          </>
        )}

        {/* F-GAZ (conditionnel) */}
        {config.showFGaz && fgaz.detection_fuites && (
          <>
            <Text style={s.sectionTitle}>CONTRÔLE F-GAZ</Text>
            <View style={s.row2}>
              <View style={s.col}>
                <Field label="Détection de fuites" value={fgaz.detection_fuites === 'conforme' ? 'Conforme' : 'Non conforme'} />
                <Field label="Certificat vérifié" value={fgaz.certificat_aptitude_verifie ? 'Oui' : 'Non'} />
              </View>
              <View style={s.col}>
                <Field label="Charge actuelle" value={fgaz.charge_actuelle_kg ? `${fgaz.charge_actuelle_kg} kg` : '-'} />
                <Field label="Fluide ajouté" value={`${fgaz.fluide_ajoute_kg || 0} kg`} />
              </View>
            </View>
          </>
        )}

        {/* MESURES */}
        {mesuresItems.length > 0 && (
          <>
            <Text style={s.sectionTitle}>MESURES & PERFORMANCES</Text>
            <View style={s.row2}>
              <View style={s.col}>
                {mesuresItems.slice(0, Math.ceil(mesuresItems.length / 2)).map(m => (
                  <Field key={m.key} label={m.label} value={mesures[m.key] != null ? `${mesures[m.key]} ${m.unit}` : '-'} />
                ))}
              </View>
              <View style={s.col}>
                {mesuresItems.slice(Math.ceil(mesuresItems.length / 2)).map(m => (
                  <Field key={m.key} label={m.label} value={mesures[m.key] != null ? `${mesures[m.key]} ${m.unit}` : '-'} />
                ))}
              </View>
            </View>
          </>
        )}

        {/* PIÈCES REMPLACÉES */}
        {pieces.length > 0 && (
          <>
            <Text style={s.sectionTitle}>PIÈCES REMPLACÉES</Text>
            <View style={s.tableHeader}>
              <Text style={[s.tableHeaderCell, { flex: 4 }]}>Désignation</Text>
              <Text style={[s.tableHeaderCell, { flex: 3 }]}>Référence</Text>
              <Text style={[s.tableHeaderCell, { flex: 1, textAlign: 'center' }]}>Qté</Text>
            </View>
            {pieces.map((p, i) => (
              <View key={i} style={s.tableRow}>
                <Text style={[s.tableCell, { flex: 4 }]}>{p.designation}</Text>
                <Text style={[s.tableCell, { flex: 3 }]}>{p.reference || '-'}</Text>
                <Text style={[s.tableCell, { flex: 1, textAlign: 'center' }]}>{p.quantite}</Text>
              </View>
            ))}
          </>
        )}

        {/* BILAN */}
        <Text style={s.sectionTitle}>BILAN RÉGLEMENTAIRE</Text>
        <View style={[s.bilanBox, { backgroundColor: bilanBg, border: `1px solid ${bilanColor}` }]}>
          <Text style={[s.bilanTitle, { color: bilanColor }]}>{bilanLabel}</Text>
          {anomalie.detail ? <Text style={{ fontSize: 6.5, marginTop: 2 }}>{anomalie.detail}</Text> : null}
          {anomalie.action ? <Text style={{ fontSize: 6, color: C.gris, marginTop: 1 }}>Action : {anomalie.action}</Text> : null}
        </View>
        {data.recommandations && (
          <View style={{ marginTop: 2 }}>
            <Field label="Recommandations" value={data.recommandations} />
          </View>
        )}
        {/* TVA retirée du certificat — information contractuelle, pas technique */}

        {/* SIGNATURE TECHNICIEN */}
        <View style={s.signatureZone}>
          <View style={s.signatureBlock}>
            <Text style={s.signatureLabel}>Technicien</Text>
            {data.signature_client_base64 ? (
              <Image style={s.signatureImage} src={data.signature_client_base64} />
            ) : null}
            <Text style={s.signatureName}>{data.technicien_nom || '-'}</Text>
            <Text style={s.signatureDate}>{dateIntervention}</Text>
          </View>
        </View>

        {/* PIED DE PAGE */}
        <View style={s.footer}>
          <Text style={s.footerText}>
            {companyFooter}
          </Text>
        </View>
      </Page>
    </Document>
  );
}

// ============================================================================
// EXPORT
// ============================================================================

export async function generatePdfBlob(data, company) {
  // Logo de l'organisation (réglage `logo_url`) ; absent ou injoignable ⇒ pas de logo.
  const logoSrc = await fetchAsDataUrl(company?.logoUrl);
  const blob = await pdf(<CertificatDocument data={data} company={company} logoSrc={logoSrc} />).toBlob();
  return blob;
}

export { CertificatDocument };

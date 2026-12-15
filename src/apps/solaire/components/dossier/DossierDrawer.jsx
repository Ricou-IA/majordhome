// src/apps/solaire/components/dossier/DossierDrawer.jsx
// Panneau Dossier PV d'une simulation (depuis l'Historique) : statut, checklist des blocs
// write-once (toiture, cadastre, ABF, matériel, déclarant), validation → génération
// CERFA 16702 pré-rempli + notice descriptive → Storage → documents → advance('dossier_valide').
// Fail-loud : tout échec d'étape stoppe la chaîne AVANT l'avancée de statut, avec toast précis.
import { useState } from 'react';
import { toast } from 'sonner';
import {
  X, FileCheck, FileSignature, Loader2, Check, Minus, AlertTriangle, ShieldAlert, ShieldCheck,
  FileDown, RefreshCw, FolderOpen,
} from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { usePvDossier, usePvDossierMutations } from '@hooks/usePvDossier';
import { pvService } from '@services/pv.service';
import { pvDossierService } from '@services/pvDossier.service';
import { storageService } from '@services/storage.service';
import { buildCompanyInfo } from '@lib/orgBranding';
import { formatDateFR, formatDateShortFR } from '@lib/utils';
import { logger } from '@lib/logger';
import { buildPvConfig } from '../../lib/pvConfig';
import { downloadBlob } from '../../lib/etudeExport';
import { buildConsentItems, CONSENT_FOOTNOTE } from '../../lib/consentItems';
import { buildMandatModel } from '../../lib/demarches/mandatModel';
import { buildCerfaFields } from '../../lib/cerfa16702';
import { fillCerfa16702 } from '../../lib/fillCerfa';
import { buildNoticeModel, parseAddressFR, healAddress } from '../../lib/dossierDocs';
import { docPath, docsGeneratedAt, DOSSIER_PIECES } from '../../lib/dossierDocuments';
import { assembleDossierBlob } from '../../lib/assembleDossier';
import { PV_DOSSIER_STATUS_LABELS } from '../../lib/pvDossierStatus';
import { generateNoticePdfBlob } from './NoticePDF';
import { generateMandatPdfBlob } from './MandatPDF';
import { generatePlanSituationBlob } from './PlanSituationPDF';
import { generatePlanMasseBlob } from './PlanMassePDF';
import ValidateDossierModal from './ValidateDossierModal';
import ConsentSignatureModal from './ConsentSignatureModal';
import { aujourdhuiIso } from '@/lib/datesFr';

const DOCS_BUCKET = 'product-documents';

/** data:image/png;base64,… → Blob (upload signature). */
function dataUrlToBlob(dataUrl) {
  const [head, b64] = dataUrl.split(',');
  const mime = (head.match(/:(.*?);/) || [])[1] || 'image/png';
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

function ChecklistRow({ ok, warn, label, detail }) {
  const Icon = ok ? Check : warn ? AlertTriangle : Minus;
  const color = ok ? 'text-[#1565C0]' : warn ? 'text-[#B45309]' : 'text-secondary-400';
  return (
    <div className="flex items-start gap-2.5 py-2 border-b border-secondary-100 last:border-0">
      <Icon className={`w-4 h-4 mt-0.5 flex-shrink-0 ${color}`} />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-secondary-900">{label}</p>
        {detail && <p className="text-xs text-secondary-500">{detail}</p>}
      </div>
    </div>
  );
}

export default function DossierDrawer({ open, onClose, simulation }) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { settings } = useOrgSettings();
  const { data: dossier, isLoading } = usePvDossier(open ? simulation?.id : null);
  const { patchBlock, advance } = usePvDossierMutations();
  const [showValidate, setShowValidate] = useState(false);
  const [showConsent, setShowConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [downloadBusy, setDownloadBusy] = useState(null);

  if (!open || !simulation) return null;

  const cadastreOk = (dossier?.cadastre?.parcelles?.length ?? 0) > 0;
  const roofOk = Boolean(dossier?.roof_geometry);
  const materialOk = Boolean(dossier?.material?.module_marque || dossier?.material?.module_modele);
  // Déclarant COMPLET (pas juste le nom) : le CERFA cadre 1 exige nom+prénom+date+commune de
  // naissance. Sinon la régénération réutiliserait un déclarant partiel (date vide → CERFA incomplet).
  const d = dossier?.declarant;
  const declarantOk = Boolean(d?.nom && d?.prenom && d?.date_naissance && d?.naissance_commune);
  const consent = dossier?.consent ?? null;
  const consentItems = buildConsentItems(buildCompanyInfo(settings).name);
  const consentOk = Boolean(
    consent?.signature_path
    && consentItems.filter((c) => c.required).every((c) => consent.items?.[c.key]?.accepted),
  );
  const docs = dossier?.documents ?? null;
  const abf = dossier?.abf ?? null;

  // Étape 1 — persiste l'état civil du déclarant (sans générer).
  const saveDeclarant = async (declarant) => {
    setBusy(true);
    try {
      await patchBlock.mutateAsync({ id: dossier.id, patch: { declarant } });
      setShowValidate(false);
      toast.success('État civil enregistré');
    } catch (err) {
      toast.error(`Échec : ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  // Étape 2 — upload de la signature (Storage org-scopé) + persistance du consentement.
  const saveConsent = async (block, dataUrl) => {
    setBusy(true);
    try {
      const path = `${orgId}/solaire/dossiers/${dossier.id}/signature.png`;
      const up = await storageService.uploadFile(DOCS_BUCKET, path, dataUrlToBlob(dataUrl), {
        upsert: true, contentType: 'image/png',
      });
      if (up.error) throw new Error(`Upload signature : ${up.error.message}`);
      await patchBlock.mutateAsync({ id: dossier.id, patch: { consent: { ...block, signature_path: path } } });
      setShowConsent(false);
      toast.success('Consentement & signature enregistrés');
    } catch (err) {
      toast.error(`Échec : ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  // Étape 3 — génère TOUTES les pièces du dossier depuis les blocs déjà persistés
  // (relit le dossier frais) : CERFA + notice + plans DPC1/DPC2 + assemblé. Chaque pièce
  // est indépendante (échec de l'une ⇒ les autres se génèrent, la manquante est signalée) ;
  // seuls CERFA et notice restent bloquants (cœur légal du dossier).
  const generate = async () => {
    setBusy(true);
    try {
      const { data: fresh, error: dErr } = await pvDossierService.getBySimulation(orgId, simulation.id);
      if (dErr || !fresh) throw dErr || new Error('Dossier introuvable');
      const { data: sim, error: simErr } = await pvService.getById(orgId, simulation.id);
      if (simErr || !sim) throw simErr || new Error('Simulation introuvable');

      const config = buildPvConfig(settings);
      const declarant = fresh.declarant;
      const cons = fresh.consent;
      const company = buildCompanyInfo(settings);
      const dateLabel = formatDateFR(new Date());
      const noticeModel = buildNoticeModel({ dossier: fresh, simulation: sim, config });
      // Adresse auto-cicatrisante (déclarant ET terrain) : l'adresse STRUCTURÉE confirmée
      // par l'utilisateur FAIT FOI, mais tout champ vide se complète depuis le libellé
      // re-parsé, et un n° resté dans la voie (dossier créé avant les correctifs du
      // parseur) est extrait — sinon le cadre 2 du CERFA sort avec une adresse trouée.
      const adresse = healAddress(declarant?.adresse, parseAddressFR(sim.client_address ?? ''));

      // Pièces graphiques D'ABORD : leur présence pilote le bordereau du CERFA.
      const missingPieces = [];
      const tryPiece = async (label, fn) => {
        try {
          return await fn();
        } catch (err) {
          missingPieces.push(label);
          logger.warn(`[dossier] pièce « ${label} » non générée`, err);
          return null;
        }
      };
      const planSituationBlob = await tryPiece('plan de situation', () => generatePlanSituationBlob({
        location: sim.inputs?.location, cadastre: fresh.cadastre, company,
        clientName: sim.client_name, dateLabel,
      }));
      const planMasseBlob = await tryPiece('plan de masse', () => generatePlanMasseBlob({
        location: sim.inputs?.location, cadastre: fresh.cadastre, roofGeometry: fresh.roof_geometry,
        panelsCount: noticeModel.projet.panels, company, clientName: sim.client_name, dateLabel,
      }));

      const fields = buildCerfaFields({
        declarant: { ...declarant, adresse },
        terrain: adresse,
        parcelles: fresh.cadastre?.parcelles ?? [],
        abf: fresh.abf,
        description: noticeModel.projet.description,
        todayIso: aujourdhuiIso(),
        signedAtIso: cons?.signed_at,
        signatureLieu: cons?.lieu,
        piecesPresentes: [
          ...(planSituationBlob ? ['dpc1'] : []),
          ...(planMasseBlob ? ['dpc2'] : []),
        ],
      });

      // Octets PNG de la signature (URL signée → fetch), apposés dans le cadre 7.
      // Fail-loud : une signature attendue mais illisible NE DOIT PAS produire un CERFA « validé »
      // sans le tracé manuscrit (document légal défectueux, échec silencieux interdit — Posture #6).
      let signaturePngBytes = null;
      if (cons?.signature_path) {
        const { url, error: sigErr } = await storageService.getSignedUrl(DOCS_BUCKET, cons.signature_path);
        if (sigErr || !url) throw new Error(`Signature illisible : ${sigErr?.message ?? 'URL signée introuvable'}`);
        const r = await fetch(url);
        if (!r.ok) throw new Error(`Signature illisible (HTTP ${r.status})`);
        signaturePngBytes = new Uint8Array(await r.arrayBuffer());
      }

      const { blob: cerfaBlob, missedFields } = await fillCerfa16702(fields, { signaturePngBytes });
      if (missedFields.length) {
        toast.warning(`${missedFields.length} champ(s) CERFA non remplis automatiquement — à vérifier sur le PDF.`);
        logger.warn('[dossier] champs CERFA manqués', missedFields);
      }
      if (fields.overflowParcelles) {
        toast.warning('Le CERFA ne porte que 3 références cadastrales — joindre la fiche complémentaire pour les parcelles restantes (toutes listées dans la notice).');
        logger.warn('[dossier] parcelles au-delà des 3 slots CERFA', fresh.cadastre?.parcelles?.length);
      }
      const noticeBlob = await generateNoticePdfBlob({ model: noticeModel, company, dateLabel });

      // Mandat de représentation (mairie + Enedis) : même signature client que le CERFA, signature
      // de l'org depuis Organisation → Identité (absente → mandat édité sans elle, signalé, jamais bloquant).
      const mandatBlob = await tryPiece('mandat de représentation', async () => {
        const demIn = fresh.demarches?.inputs ?? {};
        const puissance = demIn.puissance_kwc ?? sim.results?.selectedKwc ?? sim.inputs?.selectedKwc ?? null;
        const model = buildMandatModel({
          declarant, adresseDeclarant: adresse,
          site: { adresse: [adresse?.numero, adresse?.voie].filter(Boolean).join(' '), code_postal: adresse?.code_postal, commune: adresse?.localite },
          cadastre: fresh.cadastre,
          projet: { puissance_kwc: puissance, mode_valorisation: demIn.mode_valorisation ?? 'autoconso_surplus' },
          company, consent: cons, devis: demIn.devis ?? {}, dateLabel,
        });
        if (model.alertes.length) {
          toast.warning(`Mandat : ${model.alertes.map((a) => a.message).join(' ')}`);
        }
        let signatureOrgPng = null;
        if (company.signatorySignaturePath) {
          const { url, error: orgSigErr } = await storageService.getSignedUrl(DOCS_BUCKET, company.signatorySignaturePath);
          const r = url && !orgSigErr ? await fetch(url) : null;
          if (r?.ok) signatureOrgPng = new Uint8Array(await r.arrayBuffer());
          else toast.warning('Signature de l’entreprise illisible : mandat édité sans elle.');
        }
        return generateMandatPdfBlob({ model, company, signatureMandantPng: signaturePngBytes, signatureMandatairePng: signatureOrgPng });
      });

      // Assemblage final (ordre réglementaire) — une pièce illisible est ignorée mais surfacée.
      const assembled = await tryPiece('dossier assemblé', () => assembleDossierBlob([
        { label: 'CERFA', blob: cerfaBlob },
        { label: 'mandat', blob: mandatBlob },
        { label: 'notice', blob: noticeBlob },
        { label: 'plan de situation', blob: planSituationBlob },
        { label: 'plan de masse', blob: planMasseBlob },
      ]));

      // Upload + modèle `documents` orienté-pièces (les clés legacy sont re-normalisées ici).
      const base = `${orgId}/solaire/dossiers/${dossier.id}`;
      const stamp = new Date().toISOString();
      const documents = {};
      const uploadPiece = async (key, filename, blob, kind = 'generated') => {
        if (!blob) return;
        const path = `${base}/${filename}`;
        const up = await storageService.uploadFile(DOCS_BUCKET, path, blob, { upsert: true, contentType: 'application/pdf' });
        if (up.error) throw new Error(`Upload ${filename} : ${up.error.message}`);
        documents[key] = { path, generated_at: stamp, kind };
      };
      await uploadPiece('cerfa', 'cerfa-dp.pdf', cerfaBlob);
      await uploadPiece('mandat', 'mandat-representation.pdf', mandatBlob);
      await uploadPiece('notice', 'notice-descriptive.pdf', noticeBlob);
      await uploadPiece('plan_situation', 'plan-situation-dpc1.pdf', planSituationBlob);
      await uploadPiece('plan_masse', 'plan-masse-dpc2.pdf', planMasseBlob);
      await uploadPiece('assembled', 'dossier-dp-complet.pdf', assembled?.blob, 'assembled');

      await patchBlock.mutateAsync({ id: dossier.id, patch: { documents } });
      if (dossier.status === 'offre') {
        await advance.mutateAsync({ id: dossier.id, targetStatus: 'dossier_valide' });
      }
      if (missingPieces.length) {
        toast.warning(`Pièce(s) non générée(s) : ${missingPieces.join(', ')} — à produire ou joindre manuellement.`);
      }
      if (assembled?.skipped?.length) {
        toast.warning(`Pièce(s) absentes du dossier assemblé : ${assembled.skipped.join(', ')}.`);
      }
      toast.success('Dossier généré — CERFA, notice et pièces graphiques');
    } catch (err) {
      toast.error(`Génération interrompue : ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const download = async (path, label) => {
    setDownloadBusy(path);
    try {
      const { url, error } = await storageService.getSignedUrl(DOCS_BUCKET, path);
      if (error || !url) throw error || new Error('URL signée introuvable');
      // Pas de window.open post-await : popup bloquée = échec silencieux (iPad terrain).
      // downloadBlob (ancre programmatique) est fiable et tout échec fetch throw → toast.
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      downloadBlob(await res.blob(), path.split('/').pop());
    } catch (err) {
      toast.error(`Téléchargement ${label} impossible : ${err.message}`);
    } finally {
      setDownloadBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-40">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="absolute right-0 top-0 h-full w-full max-w-lg xl:max-w-2xl bg-white shadow-xl overflow-y-auto">
        <div className="sticky top-0 bg-white border-b border-secondary-200 px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <FolderOpen className="w-5 h-5 text-secondary-500 flex-shrink-0" />
            <div className="min-w-0">
              <h2 className="font-semibold text-secondary-900 truncate">
                Dossier PV — {simulation.client_name || 'Sans nom'}
              </h2>
              {dossier && (
                <span className="inline-flex items-center rounded-full bg-blue-50 text-[#1565C0] text-xs font-medium px-2 py-0.5">
                  {PV_DOSSIER_STATUS_LABELS[dossier.status] ?? dossier.status}
                </span>
              )}
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-md text-secondary-400 hover:bg-secondary-100">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {isLoading ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="w-5 h-5 text-primary-600 animate-spin" />
            </div>
          ) : !dossier ? (
            <div className="text-sm text-secondary-600 bg-secondary-50 rounded-lg px-4 py-6 text-center space-y-1">
              <p className="font-medium text-secondary-800">Aucun dossier pour cette simulation.</p>
              <p className="text-xs">
                Le dossier naît avec l&apos;offre : rechargez la simulation, capturez la parcelle
                cadastrale (étape Localisation) et ré-enregistrez.
              </p>
            </div>
          ) : (
            <>
              {/* Checklist des blocs write-once */}
              <div className="card">
                <h3 className="text-sm font-semibold text-secondary-900 mb-1">Pièces du dossier</h3>
                <ChecklistRow
                  ok={roofOk}
                  label="Géométrie de toiture"
                  detail={
                    dossier.roof_geometry?.pans?.length
                      ? `${dossier.roof_geometry.pans.length} pan(s) cartographié(s) (IGN)`
                      : roofOk ? 'Tracé enregistré' : 'Non capturée (étape Localisation)'
                  }
                />
                <ChecklistRow
                  ok={cadastreOk}
                  warn={!cadastreOk}
                  label="Références cadastrales"
                  detail={
                    cadastreOk
                      ? `${dossier.cadastre.parcelles.map((p) => `${p.section} ${p.numero}`).join(' · ')} — ${dossier.cadastre.nom_com ?? ''}`
                      : 'Requises pour le CERFA — à capturer à l\'étape Localisation'
                  }
                />
                <ChecklistRow
                  ok={Boolean(abf)}
                  warn={!abf}
                  label="Secteur protégé (ABF)"
                  detail={
                    abf
                      ? abf.secteur_protege
                        ? `Protégé : ${abf.protections.map((p) => p.nom).filter(Boolean).join(' · ')}`
                        : 'Aucune protection recensée au GPU'
                      : 'Non vérifié — à contrôler manuellement'
                  }
                />
                <ChecklistRow
                  ok={materialOk}
                  label="Matériel (marque/modèle)"
                  detail={
                    materialOk
                      ? [dossier.material.module_marque, dossier.material.module_modele].filter(Boolean).join(' ')
                      : 'Optionnel — enrichit la notice (étape Résultats)'
                  }
                />
                <ChecklistRow
                  ok={declarantOk}
                  label="État civil du déclarant"
                  detail={declarantOk ? `${dossier.declarant.prenom} ${dossier.declarant.nom}` : 'Complété à la validation'}
                />
                <ChecklistRow
                  ok={consentOk}
                  label="Consentement & signature"
                  detail={consentOk
                    ? `Signé par ${consent.signataire_nom} — ${formatDateShortFR(consent.signed_at)}`
                    : 'Recueilli sur la tablette avec le client'}
                />
              </div>

              {/* Bandeau ABF (rappel visuel) */}
              {abf?.secteur_protege && (
                <div className="flex items-start gap-2 text-sm text-[#B45309] bg-amber-50 border border-[#F5C542] rounded-lg px-3 py-2">
                  <ShieldAlert className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>Secteur protégé — avis ABF probable, délai d&apos;instruction porté à 2 mois.</span>
                </div>
              )}
              {abf && !abf.secteur_protege && (
                <div className="flex items-center gap-2 text-xs text-secondary-500">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  GPU consulté le {formatDateShortFR(abf.checked_at)} — aucune protection recensée.
                </div>
              )}

              {/* Documents générés — 1 bouton par pièce + dossier assemblé */}
              {docPath(docs, 'cerfa') && (
                <div className="card space-y-2">
                  <h3 className="text-sm font-semibold text-secondary-900">
                    Documents générés
                    {docsGeneratedAt(docs) && (
                      <span className="font-normal text-xs text-secondary-500"> — {formatDateShortFR(docsGeneratedAt(docs))}</span>
                    )}
                  </h3>
                  <div className="flex gap-2 flex-wrap">
                    {DOSSIER_PIECES.map(({ key, label }) => {
                      const path = docPath(docs, key);
                      if (!path) return null;
                      return (
                        <button
                          key={key}
                          onClick={() => download(path, label)}
                          disabled={downloadBusy !== null}
                          className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-secondary-200 text-sm font-medium text-secondary-700 hover:bg-secondary-50 disabled:opacity-50"
                        >
                          {downloadBusy === path ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  {docPath(docs, 'assembled') && (
                    <button
                      onClick={() => download(docPath(docs, 'assembled'), 'dossier complet')}
                      disabled={downloadBusy !== null}
                      className="w-full flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-primary-200 bg-primary-50 text-sm font-medium text-primary-800 hover:bg-primary-100 disabled:opacity-50"
                    >
                      {downloadBusy === docPath(docs, 'assembled') ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
                      Dossier DP complet (toutes pièces fusionnées)
                    </button>
                  )}
                </div>
              )}

              {/* Étapes séquentielles : état civil → consentement+signature → génération */}
              {!docPath(docs, 'cerfa') ? (
                <div className="space-y-2">
                  {!declarantOk && (
                    <button
                      onClick={() => setShowValidate(true)}
                      disabled={!cadastreOk || busy}
                      className="btn-primary w-full py-3 flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      <FileCheck className="w-4 h-4" /> Compléter l&apos;état civil du déclarant
                    </button>
                  )}
                  {declarantOk && !consentOk && (
                    <button
                      onClick={() => setShowConsent(true)}
                      disabled={busy}
                      className="btn-primary w-full py-3 flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      <FileSignature className="w-4 h-4" /> Recueillir le consentement & la signature
                    </button>
                  )}
                  {declarantOk && consentOk && (
                    <button
                      onClick={generate}
                      disabled={!cadastreOk || busy}
                      className="btn-primary w-full py-3 flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileCheck className="w-4 h-4" />}
                      Générer le dossier (CERFA, notice, plans)
                    </button>
                  )}
                  {!cadastreOk && (
                    <p className="text-xs text-secondary-500 text-center">
                      Les références cadastrales sont requises (étape Localisation).
                    </p>
                  )}
                </div>
              ) : (
                <button
                  onClick={() => {
                    // Route vers l'étape manquante (déclarant → consentement → génération), même
                    // quand des documents existent déjà (rows legacy ou nouvel item de consentement).
                    if (!declarantOk) setShowValidate(true);
                    else if (!consentOk) setShowConsent(true);
                    else generate();
                  }}
                  disabled={busy}
                  className="w-full py-2.5 flex items-center justify-center gap-2 rounded-lg border border-secondary-200 text-sm font-medium text-secondary-700 hover:bg-secondary-50 disabled:opacity-50"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                  Régénérer les documents
                </button>
              )}

              {/* Correction d'un état civil / d'une adresse déjà enregistrés (write-once ≠ figé
                  à jamais : une coquille sur un document légal doit rester corrigeable). */}
              {declarantOk && (
                <button
                  onClick={() => setShowValidate(true)}
                  disabled={busy}
                  className="w-full text-center text-xs text-secondary-500 hover:text-secondary-700 underline disabled:opacity-50"
                >
                  Modifier l&apos;état civil / l&apos;adresse du déclarant
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <ValidateDossierModal
        open={showValidate}
        onClose={() => setShowValidate(false)}
        isSubmitting={busy}
        initialDeclarant={dossier?.declarant ?? null}
        clientName={simulation.client_name}
        terrainAdresse={parseAddressFR(simulation.client_address ?? '')}
        onSubmit={saveDeclarant}
      />

      <ConsentSignatureModal
        open={showConsent}
        onClose={() => setShowConsent(false)}
        isSubmitting={busy}
        consentItems={consentItems}
        initialConsent={consent}
        signataireDefaut={dossier?.declarant ? `${dossier.declarant.prenom} ${dossier.declarant.nom}` : (simulation.client_name || '')}
        lieuDefaut={parseAddressFR(simulation.client_address ?? '').localite}
        footnote={CONSENT_FOOTNOTE}
        onSubmit={saveConsent}
      />
    </div>
  );
}

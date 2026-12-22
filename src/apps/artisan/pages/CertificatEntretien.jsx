/**
 * CertificatEntretien.jsx - Majord'home Artisan
 * ============================================================================
 * Page route : /certificat/:interventionId
 *
 * Charge l'intervention + client + équipement + contrat + certificat existant,
 * puis monte le CertificatWizard.
 *
 * Cas :
 * - Certificat signé → affiche PDF + lien téléchargement, et « Modifier le certificat »
 *   (`?modifier=1` y entre directement) : la saisie est rouverte, la signature gardée,
 *   le PDF refait à « Enregistrer les corrections »
 * - Certificat brouillon → reprend le wizard
 * - Aucun certificat → wizard vierge pré-rempli
 *
 * @version 1.0.0 - Module Certificat d'Entretien & Ramonage
 * ============================================================================
 */

import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Loader2, AlertCircle, FileText, Download, Pencil } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useIntervention } from '@hooks/useInterventions';
import { useCertificat } from '@hooks/useCertificats';
import { useCertificatEntretienMutations } from '@hooks/useCertificatEntretien';
import { useEquipmentReferential } from '@hooks/useEquipmentReferential';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { buildCompanyInfo } from '@/lib/orgBranding';
import { certificatsService } from '@services/certificats.service';
import { CertificatWizard } from '../components/certificat/CertificatWizard';
import { estAllege } from '@/lib/certificatConformeModel';
import { EquipmentModelDocuments } from '../components/interventions/EquipmentModelDocuments';
import { supabase } from '@/lib/supabaseClient';
import { logger } from '@/lib/logger';
import { useState, useEffect, useRef } from 'react';

// ============================================================================
// HOOK : Charger les équipements du client (pour StepEquipementType)
// ============================================================================

function useClientEquipments(clientId) {
  const [equipments, setEquipments] = useState([]);

  useEffect(() => {
    if (!clientId) return;

    async function load() {
      const { data } = await supabase
        .from('majordhome_equipments')
        .select('*')
        .eq('client_id', clientId)
        .order('created_at', { ascending: false });
      setEquipments(data || []);
    }

    load();
  }, [clientId]);

  return equipments;
}

// ============================================================================
// HOOK : Chercher le technicien assigné via le RDV planning
// ============================================================================

function useAssignedTechnician(clientId, scheduledDate) {
  const [technicianName, setTechnicianName] = useState('');

  useEffect(() => {
    if (!clientId) return;

    async function lookup() {
      // Chercher le RDV maintenance le plus récent pour ce client
      const { data: appointments } = await supabase
        .from('majordhome_appointments')
        .select('id')
        .eq('client_id', clientId)
        .eq('appointment_type', 'maintenance')
        .order('scheduled_date', { ascending: false })
        .limit(1);

      if (!appointments?.[0]) return;

      // Récupérer les techniciens assignés à ce RDV
      const { data: techs } = await supabase
        .from('majordhome_appointment_technicians')
        .select('technician_id')
        .eq('appointment_id', appointments[0].id);

      if (!techs?.length) return;

      // Résoudre le nom via team_members
      const { data: members } = await supabase
        .from('majordhome_team_members')
        .select('display_name')
        .in('id', techs.map(t => t.technician_id));

      if (members?.length) {
        setTechnicianName(members.map(m => m.display_name).filter(Boolean).join(', '));
      }
    }

    lookup();
  }, [clientId, scheduledDate]);

  return technicianName;
}

// ============================================================================
// PAGE
// ============================================================================

export default function CertificatEntretien() {
  const { interventionId } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Correction d'un certificat signé (« je suis allé trop vite ») : jamais un certificat allégé.
  const [correction, setCorrection] = useState(searchParams.get('modifier') === '1');
  const { organization, user } = useAuth();
  const orgId = organization?.id;

  // Charger intervention + client + equipment
  const { intervention, client, equipment, isLoading: loadingIntervention, error: errorIntervention } = useIntervention(interventionId);

  // Charger certificat existant
  const { certificat, isLoading: loadingCertificat, refetch: refetchCertificat } = useCertificat(interventionId);

  // Charger équipements du client (pour le sélecteur)
  const clientEquipments = useClientEquipments(client?.id);

  // Chercher le technicien assigné via le RDV planning
  const assignedTechnician = useAssignedTechnician(client?.id, intervention?.scheduled_date);

  // Charger contrat si lié
  const [contract, setContract] = useState(null);
  const [contractCharge, setContractCharge] = useState(false);
  useEffect(() => {
    if (!intervention?.contract_id) return;
    async function loadContract() {
      const { data } = await supabase
        .from('majordhome_contracts')
        .select('*')
        .eq('id', intervention.contract_id)
        .single();
      setContract(data);
      setContractCharge(true);
    }
    loadContract();
  }, [intervention?.contract_id]);

  // Une ligne d'équipement (parent_id posé) n'a pas de date : celle du rendez-vous est sur la carte.
  const parentId = intervention?.scheduled_date ? null : (intervention?.parent_id || null);
  const [parentDate, setParentDate] = useState({ id: null, date: null });
  useEffect(() => {
    if (!parentId) return;
    let actif = true;
    async function loadParentDate() {
      const { data, error } = await supabase
        .from('majordhome_interventions')
        .select('scheduled_date')
        .eq('id', parentId)
        .maybeSingle();
      if (error) logger.error('[CertificatEntretien] date du rendez-vous illisible:', error);
      if (actif) setParentDate({ id: parentId, date: data?.scheduled_date || null });
    }
    loadParentDate();
    return () => { actif = false; };
  }, [parentId]);
  // Le wizard ne lit la date qu'à son montage : un nouveau certificat attend qu'elle soit connue,
  // sinon il garderait la date du jour. En cas d'échec il s'ouvre quand même, à la date du jour.
  const dateEnAttente = !certificat && !!parentId && parentDate.id !== parentId;

  // Intervention enrichie avec la date du parent si nécessaire
  const enrichedIntervention = intervention
    ? { ...intervention, scheduled_date: intervention.scheduled_date || parentDate.date }
    : intervention;

  // Regénérer une URL signée fraîche quand le certificat a un pdf_storage_path
  const [freshPdfUrl, setFreshPdfUrl] = useState(null);
  const hasPdf = !!(certificat?.pdf_storage_path || certificat?.pdf_url);
  const isSigned = certificat?.statut === 'signe' || certificat?.signed_at;
  // Un certificat allégé ne rouvre jamais la saisie complète (elle l'écraserait), même par l'URL.
  const enCorrection = correction && !!isSigned && !estAllege(certificat);

  useEffect(() => {
    if (!certificat?.pdf_storage_path) return;
    certificatsService.getSignedUrl(certificat.pdf_storage_path).then(result => {
      if (result?.data) setFreshPdfUrl(result.data);
      else setFreshPdfUrl(certificat.pdf_url || null); // fallback
    });
  }, [certificat?.pdf_storage_path, certificat?.pdf_url]);

  // Certificat « Conforme » sans document (posé sans PDF, ou PDF retiré pour être refait) : il est
  // généré ici, une fois, avec le même contexte de lettre que la fiche d'entretien.
  const { regenererConforme } = useCertificatEntretienMutations();
  const { index: referentiel, isLoading: loadingReferentiel } = useEquipmentReferential();
  const { settings, isLoading: loadingSettings } = useOrgSettings();
  const conformeLanceRef = useRef(false);
  const [conformeEchec, setConformeEchec] = useState(null);
  const conformeAGenerer = estAllege(certificat) && !certificat?.pdf_storage_path;
  const contextePret = !!intervention && !!client && !loadingReferentiel && !loadingSettings && !!settings
    && (!intervention.contract_id || contractCharge);
  useEffect(() => {
    if (!conformeAGenerer || !contextePret || conformeLanceRef.current || conformeEchec) return;
    conformeLanceRef.current = true;
    const type = equipment?.equipment_type_id ? referentiel.typesById.get(equipment.equipment_type_id) : null;
    const categorie = equipment?.category_id ? referentiel.categoriesById.get(equipment.category_id) : null;
    regenererConforme({
      certificat,
      parentId: intervention.parent_id || intervention.id,
      lettreCtx: {
        appareil: type?.label || categorie?.label || null,
        contractNumber: contract?.contract_number || null,
        client: { name: client.display_name || '', address: client.address, postal_code: client.postal_code, city: client.city },
        company: buildCompanyInfo(settings),
        orgId,
      },
    })
      .then(() => refetchCertificat())
      .catch((err) => setConformeEchec(err?.message || 'erreur inconnue'));
  }, [conformeAGenerer, contextePret, conformeEchec]); // eslint-disable-line react-hooks/exhaustive-deps

  const isLoading = loadingIntervention || loadingCertificat || dateEnAttente;

  // ── Loading ──
  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[500px]">
        <div className="text-center">
          <Loader2 className="w-8 h-8 text-primary-600 animate-spin mx-auto" />
          <p className="mt-3 text-sm text-secondary-500">Chargement du certificat...</p>
        </div>
      </div>
    );
  }

  // ── Erreur ──
  if (errorIntervention || !intervention) {
    return (
      <div className="max-w-lg mx-auto mt-12 p-6 bg-red-50 border border-red-200 rounded-lg text-center space-y-3">
        <AlertCircle className="w-8 h-8 text-red-500 mx-auto" />
        <p className="text-sm text-red-700">
          {errorIntervention?.message || 'Intervention introuvable.'}
        </p>
        <button onClick={() => navigate(-1)} className="text-sm text-blue-600 hover:underline">
          Retour
        </button>
      </div>
    );
  }

  // ── Certificat allégé posé par le bureau : jamais la saisie complète, qui l'écraserait ──
  // (spec 2026-11-16). Sans document, il est généré ici (useEffect plus haut), comme depuis
  // « Voir certificat » de la fiche d'entretien — cette page s'ouvre aussi depuis la fiche client.
  if (estAllege(certificat) && !(hasPdf && freshPdfUrl)) {
    return (
      <div className="max-w-lg mx-auto mt-12 p-6 bg-sky-50 border border-sky-200 rounded-lg text-center space-y-3">
        {hasPdf || !conformeEchec ? (
          <>
            <Loader2 className="w-8 h-8 text-sky-700 animate-spin mx-auto" />
            {!hasPdf && <p className="text-sm text-sky-900">Génération du certificat {certificat.reference}…</p>}
          </>
        ) : (
          <>
            <AlertCircle className="w-8 h-8 text-red-600 mx-auto" />
            <p className="text-sm text-red-800">
              Le document du certificat {certificat.reference} n&apos;a pas pu être généré : {conformeEchec}
            </p>
            <button onClick={() => { conformeLanceRef.current = false; setConformeEchec(null); }} className="text-sm font-medium text-sky-800 hover:underline">
              Réessayer
            </button>
          </>
        )}
        <button onClick={() => navigate(-1)} className="text-sm text-blue-600 hover:underline">
          Retour
        </button>
      </div>
    );
  }

  // ── Certificat signé avec PDF → Afficher le résultat ──
  if (isSigned && hasPdf && freshPdfUrl && !enCorrection) {
    return (
      <div className="max-w-2xl mx-auto p-6 space-y-6">
        {/* Header */}
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="p-2 hover:bg-secondary-100 rounded-lg transition-colors">
            <ArrowLeft className="w-5 h-5 text-secondary-600" />
          </button>
          <div>
            <h1 className="text-xl font-bold text-secondary-900">Certificat d&apos;entretien</h1>
            <p className="text-sm text-secondary-500">{certificat.reference}</p>
          </div>
        </div>

        {/* PDF */}
        <div className="bg-green-50 border border-green-200 rounded-lg p-8 text-center space-y-4">
          <FileText className="w-16 h-16 text-green-600 mx-auto" />
          <p className="text-lg font-semibold text-green-800">
            {estAllege(certificat) ? 'Certificat conforme généré' : 'Certificat signé et généré'}
          </p>
          <p className="text-sm text-green-700">
            {estAllege(certificat)
              ? `Posé par le bureau, sans saisie détaillée — intervention du ${new Date(certificat.date_intervention).toLocaleDateString('fr-FR')}`
              : <>Signé par {certificat.signature_client_nom} le{' '}
                {certificat.signed_at ? new Date(certificat.signed_at).toLocaleDateString('fr-FR') : '—'}</>}
          </p>
          <a
            href={freshPdfUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-6 py-3 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors min-h-[48px] text-base"
          >
            <Download className="w-5 h-5" />
            Télécharger le PDF
          </a>
          {!estAllege(certificat) && (
            <div>
              <button
                onClick={() => setCorrection(true)}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-secondary-700 border border-secondary-300 bg-white rounded-lg hover:bg-secondary-50 transition-colors"
              >
                <Pencil className="w-4 h-4" />
                Modifier le certificat
              </button>
            </div>
          )}
        </div>

        <div className="text-center">
          <button onClick={() => navigate(-1)} className="text-sm text-blue-600 hover:underline">
            Retour
          </button>
        </div>
      </div>
    );
  }

  // ── Wizard (brouillon, nouveau, ou réalisé sans certificat signé) ──
  return (
    <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-4">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button onClick={() => navigate(-1)} className="p-2 hover:bg-secondary-100 rounded-lg transition-colors">
          <ArrowLeft className="w-5 h-5 text-secondary-600" />
        </button>
        <div>
          <h1 className="text-xl font-bold text-secondary-900">
            {enCorrection ? 'Correction du certificat' : <>Certificat d&apos;entretien</>}
          </h1>
          <p className="text-sm text-secondary-500">
            {client?.display_name || client?.last_name || 'Client'}
            {equipment ? ` — ${equipment.brand || ''} ${equipment.model || ''}`.trim() : ''}
          </p>
        </div>
      </div>

      {/* Notice / vue éclatée du modèle (lecture) : le technicien les a sous la main devant l'appareil */}
      <EquipmentModelDocuments equipment={equipment} />

      {/* Wizard */}
      <CertificatWizard
        intervention={enrichedIntervention}
        client={client}
        equipment={equipment}
        contract={contract}
        clientEquipments={clientEquipments}
        existingCertificat={certificat}
        correction={enCorrection}
        orgId={orgId}
        userId={user?.id}
        assignedTechnician={assignedTechnician}
      />
    </div>
  );
}

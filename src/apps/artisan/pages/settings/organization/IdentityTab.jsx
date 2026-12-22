// Settings → Organisation → Identité : nom, mentions légales, logo, couleurs, signataire.
// Les qualifications et les documents de l'entreprise ont leur onglet (DocumentsTab).
// Règles (champs, formats, contrôles) : src/lib/organisation/identite.js. Raison sociale, SIRET et forme
// juridique viennent de l'annuaire des entreprises, la TVA se calcule du SIRET (Eric 2026-11-21, comme
// HésiaSun) ; la saisie à la main ne s'ouvre que si l'entreprise est introuvable. RCS et capital social, que
// l'annuaire ne donne pas, sont lus dans les annonces légales de l'entreprise (BODACC, src/lib/organisation/bodacc.js).
import { Combobox } from '@/components/ui/combobox';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Building2, CheckCircle2 } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import { CLES_IDENTITE, LEGAL_FORMS, formatSiret, formatTva, tvaDepuisSiret, validerSaisie } from '@/lib/organisation/identite';
import { appliquerEntreprise, identiteEnregistree } from '@/lib/organisation/annuaire';
import { appliquerImmatriculation } from '@/lib/organisation/bodacc';
import { lireImmatriculationBodacc } from '@/lib/organisation/bodaccClient';
import { useLiaisonHesiasun } from '@hooks/useLiaisonHesiasun';
import { couleurEcrite, erreurCouleur } from '@/lib/mailHabillageEcran';
import CouleursEntreprise from './components/CouleursEntreprise';
import EntrepriseSearch from './components/EntrepriseSearch';
import LogoUpload from './components/LogoUpload';
import SignatureUpload from './components/SignatureUpload';
import { useSettingsForm } from './components/useSettingsForm';
import { Field, INPUT_CLASS, SaveBar, SettingsLoading, SettingsSection, SettingsSurface } from './components/layout';

// Signataire : mandats du dossier PV (mairie + Enedis) et attestations d'entretien
const FIELDS = [...CLES_IDENTITE, 'signatory_signature_path', 'accent_color', 'secondary_color'];
const VERROUILLE = 'bg-secondary-50 text-secondary-700 cursor-default';
const sirenDuSiret = (siret) => String(siret ?? '').replace(/\D/g, '').slice(0, 9);

function pickIdentityFields(settings) {
  const out = {};
  FIELDS.forEach((f) => {
    out[f] = settings[f] ?? '';
  });
  return out;
}

/**
 * @param {{ onEnregistre?: () => void, onModifie?: (modifie: boolean) => void }} [p]
 *   Pour l'hôte qui ouvre l'onglet dans une fenêtre (« Pour bien démarrer ») : `onEnregistre` après un
 *   enregistrement réussi, `onModifie` à chaque changement de l'état « saisie non enregistrée ».
 */
export default function IdentityTab({ onEnregistre, onModifie } = {}) {
  const { organization } = useAuth();
  const { form, setForm, initial, setInitial, isDirty, settings, save, isSaving, isLoading } = useSettingsForm(pickIdentityFields);

  // Fenêtre hôte : elle demande confirmation avant de fermer sur une saisie non enregistrée.
  useEffect(() => { onModifie?.(isDirty); }, [isDirty, onModifie]);

  // Entreprise choisie dans l'annuaire, pas encore enregistrée : message et adresse du siège à joindre.
  const [annuaire, setAnnuaire] = useState(null);
  const [changer, setChanger] = useState(false);
  const [saisieLibre, setSaisieLibre] = useState(false);
  const { envoyerApresEnregistrement } = useLiaisonHesiasun();
  // RCS et capital lus dans les annonces légales : { etat: 'chargement' | 'fait', detail }.
  const [immat, setImmat] = useState(null);
  const derniereLecture = useRef(0);

  // Enregistré ou annulé : le préremplissage est consommé.
  useEffect(() => {
    if (!isDirty) {
      setAnnuaire(null);
      setImmat(null);
      derniereLecture.current += 1; // une lecture encore en route ne réécrit pas un formulaire remis à zéro
    }
  }, [isDirty]);

  // La TVA suit le SIRET dès qu'il est complet ; sans SIRET complet elle reste ce qui est enregistré.
  const tvaCalculee = formatTva(tvaDepuisSiret(form.siret));
  const tva = tvaCalculee || form.tva_intra;
  const errors = useMemo(() => {
    const e = validerSaisie({ ...form, tva_intra: tva }, CLES_IDENTITE);
    for (const cle of ['accent_color', 'secondary_color']) {
      const refus = erreurCouleur(form[cle]);
      if (refus) e[cle] = refus;
    }
    return e;
  }, [form, tva]);
  const isValid = Object.keys(errors).length === 0;
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  const replie = identiteEnregistree(initial) && !changer;
  // La forme juridique vient de l'annuaire ; elle se choisit à la main quand il n'a pas su la traduire
  // (ou qu'aucune n'est enregistrée), et le reste tant que l'onglet n'est pas enregistré.
  const formeAChoisir = annuaire ? !annuaire.form.legal_form : !initial.legal_form;
  const formes = form.legal_form && !LEGAL_FORMS.includes(form.legal_form) ? [...LEGAL_FORMS, form.legal_form] : LEGAL_FORMS;

  const choisirEntreprise = (entreprise) => {
    const report = appliquerEntreprise(form, entreprise);
    // Autre entreprise que celle du formulaire : son RCS et son capital ne sont pas ceux de la précédente.
    const autre = sirenDuSiret(form.siret) !== entreprise.siren;
    const base = autre ? { ...report.form, rcs: '', capital: '' } : report.form;
    setForm(base);
    setAnnuaire(report);
    setSaisieLibre(false);

    const lecture = ++derniereLecture.current;
    setImmat({ etat: 'chargement', detail: 'Annonces légales : recherche du RCS et du capital social…' });
    lireImmatriculationBodacc(entreprise.siren)
      .then((immatriculation) => {
        if (lecture !== derniereLecture.current) return; // une autre entreprise a été choisie depuis
        setImmat({ etat: 'fait', detail: appliquerImmatriculation(base, immatriculation, { remplacer: autre }).detail });
        // Sur le formulaire tel qu'il est maintenant : ce qui a été saisi entre-temps est gardé.
        setForm((f) => (sirenDuSiret(f.siret) === entreprise.siren ? appliquerImmatriculation(f, immatriculation).form : f));
      })
      .catch(() => {
        if (lecture !== derniereLecture.current) return;
        setImmat({ etat: 'fait', detail: 'Annonces légales indisponibles : RCS et capital social à saisir.' });
      });
  };

  const handleSave = async () => {
    if (!isValid) {
      toast.error('Corrigez les erreurs avant d’enregistrer.');
      return;
    }
    const accent = couleurEcrite(form.accent_color);
    const seconde = couleurEcrite(form.secondary_color);
    const identite = { ...form, tva_intra: tva, accent_color: accent ?? '', secondary_color: seconde ?? '' };
    try {
      // L'adresse du siège trouvée dans l'annuaire part avec l'identité (onglet Coordonnées).
      // Une couleur vide s'enregistre `null` : la couleur par défaut.
      await save({ ...identite, accent_color: accent, secondary_color: seconde, ...(annuaire?.siege || {}) });
      toast.success(annuaire?.siege ? 'Identité et adresse du siège enregistrées' : 'Identité enregistrée');
      setInitial(identite);
      setForm(identite);
      setChanger(false);
      // Entreprise reliée à HésiaSun : l'identité enregistrée y part (un refus se dit, sans défaire l'enregistrement).
      envoyerApresEnregistrement();
      onEnregistre?.();
    } catch (err) {
      toast.error(err.message || 'Erreur lors de l’enregistrement');
    }
  };

  if (isLoading) return <SettingsLoading />;

  return (
    <>
      <SettingsSurface>
        <SettingsSection title="Entreprise">
          <div className="grid lg:grid-cols-3 gap-x-4 gap-y-3 items-start">
          {replie ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-secondary-200 bg-secondary-50 px-3 py-2 text-sm">
              <Building2 className="w-4 h-4 shrink-0 text-secondary-500" />
              <span className="min-w-0 text-secondary-900">
                <span className="font-medium">{initial.legal_name?.trim() || initial.brand_name?.trim()}</span>
                <span className="tabular-nums text-secondary-600"> · SIRET {formatSiret(initial.siret)}</span>
              </span>
              <button type="button" onClick={() => setChanger(true)} className="ml-auto text-sm font-medium text-primary-700 hover:underline">
                Changer d’entreprise
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <Field
                label="Retrouver votre entreprise"
                hint="Par son nom ou son SIRET. Remplit les mentions légales et l’adresse du siège."
              >
                <EntrepriseSearch onSelect={choisirEntreprise} autoFocus={changer} />
              </Field>
              {!saisieLibre && (
                <button type="button" onClick={() => setSaisieLibre(true)} className="text-xs text-secondary-600 hover:text-secondary-900 underline">
                  Entreprise introuvable dans l’annuaire ? Saisir à la main
                </button>
              )}
            </div>
          )}

          {annuaire && isDirty && (
            <div role="status" className="lg:col-span-3 lg:order-last rounded-lg border border-st-info/20 bg-st-info-bg px-3 py-2 text-sm text-secondary-900 space-y-1">
              <p className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-st-info" />
                <span>{annuaire.detail}</span>
              </p>
              {immat?.detail && <p className="pl-6">{immat.detail}</p>}
              {annuaire.avertissement && <p className="pl-6 font-medium">{annuaire.avertissement}</p>}
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-x-4 gap-y-3 lg:col-span-2">
            <Field label="Nom commercial" required error={errors.brand_name}>
              <input
                type="text"
                value={form.brand_name}
                onChange={(e) => set('brand_name', e.target.value)}
                maxLength={80}
                placeholder="Ex. Atelier du Chauffage"
                className={INPUT_CLASS}
              />
            </Field>
            <Field
              label="Raison sociale"
              hint={saisieLibre ? 'Reprend le nom commercial si vide.' : undefined}
              error={errors.legal_name}
            >
              <input
                type="text"
                value={form.legal_name}
                onChange={(e) => set('legal_name', e.target.value)}
                readOnly={!saisieLibre}
                maxLength={120}
                className={`${INPUT_CLASS} ${saisieLibre ? '' : VERROUILLE}`}
              />
            </Field>
          </div>
          </div>
        </SettingsSection>

        <SettingsSection title="Mentions légales" description="Imprimées en pied de page de vos documents.">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
            <Field label="SIRET" error={errors.siret}>
              <input
                type="text"
                inputMode="numeric"
                value={form.siret}
                onChange={(e) => set('siret', formatSiret(e.target.value))}
                readOnly={!saisieLibre}
                placeholder={saisieLibre ? '123 456 789 00012' : ''}
                className={`${INPUT_CLASS} tabular-nums ${saisieLibre ? '' : VERROUILLE}`}
              />
            </Field>
            <Field
              label="N° TVA intracommunautaire"
              hint={tvaCalculee ? 'Calculé à partir du SIRET.' : undefined}
              error={errors.tva_intra}
            >
              <input
                type="text"
                value={tva}
                onChange={(e) => set('tva_intra', formatTva(e.target.value))}
                readOnly={!!tvaCalculee || !saisieLibre}
                className={`${INPUT_CLASS} tabular-nums ${tvaCalculee || !saisieLibre ? VERROUILLE : ''}`}
              />
            </Field>
            <Field
              label="Forme juridique"
              hint={!saisieLibre && formeAChoisir && form.siret ? 'L’annuaire ne la précise pas : choisissez-la.' : undefined}
            >
              <Combobox
                value={form.legal_form}
                onChange={(v) => set('legal_form', v)}
                // Reprise de l'annuaire ; elle ne se choisit à la main que s'il n'a pas su la traduire.
                disabled={!saisieLibre && !formeAChoisir}
                libelle="Forme juridique"
                options={[{ value: '', label: 'Non renseignée' }, ...formes.map((f) => ({ value: f, label: f }))]}
              />
            </Field>
            <Field label="Capital social (€)">
              <input
                type="text"
                inputMode="numeric"
                value={form.capital}
                onChange={(e) => set('capital', e.target.value)}
                placeholder="Ex. 6 000"
                className={INPUT_CLASS}
              />
            </Field>
            <Field label="RCS" className="sm:col-span-2" hint="Tel qu’il figure sur votre Kbis.">
              <input
                type="text"
                value={form.rcs}
                onChange={(e) => set('rcs', e.target.value)}
                maxLength={80}
                placeholder="Ex. 123 456 789 R.C.S. Albi"
                className={INPUT_CLASS}
              />
            </Field>
          <Field label="Mention assurance" error={errors.insurance} className="sm:col-span-2">
            <textarea
              value={form.insurance}
              onChange={(e) => set('insurance', e.target.value)}
              maxLength={200}
              rows={1}
              placeholder="Ex. Couvert par une assurance responsabilité civile professionnelle"
              className={INPUT_CLASS}
            />
          </Field>
          </div>
        </SettingsSection>

        <SettingsSection title="Logo" description="En tête de vos devis, contrats, certificats et procès-verbaux, dans vos e-mails et sur les pages ouvertes à vos clients. Enregistré dès l’envoi.">
          <LogoUpload orgId={organization?.id} onChange={envoyerApresEnregistrement} />
        </SettingsSection>

        <SettingsSection title="Couleurs" description="Reprises sur vos devis, vos documents, vos e-mails et les pages ouvertes à vos clients." optional>
          <CouleursEntreprise form={form} erreurs={errors} settings={settings} onChange={set} />
        </SettingsSection>

        <SettingsSection
          title="Signataire"
          description="Signe au nom de l’entreprise les mandats et les attestations."
        >
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
            <Field label="Nom et prénom" error={errors.signatory_name}>
              <input
                type="text"
                value={form.signatory_name}
                onChange={(e) => set('signatory_name', e.target.value)}
                maxLength={80}
                placeholder="Ex. Jean Martin"
                className={INPUT_CLASS}
              />
            </Field>
            <Field label="Fonction" error={errors.signatory_role}>
              <input
                type="text"
                value={form.signatory_role}
                onChange={(e) => set('signatory_role', e.target.value)}
                maxLength={60}
                placeholder="Ex. Président"
                className={INPUT_CLASS}
              />
            </Field>
          <Field label="Signature" className="sm:col-span-2">
            <SignatureUpload
              orgId={organization?.id}
              path={form.signatory_signature_path}
              onChange={(path) => set('signatory_signature_path', path)}
            />
          </Field>
          </div>
        </SettingsSection>
      </SettingsSurface>

      <SaveBar
        isDirty={isDirty}
        isValid={isValid}
        isSaving={isSaving}
        errorCount={Object.keys(errors).length}
        onSave={handleSave}
        onReset={() => {
          setForm(initial);
          setChanger(false);
          setSaisieLibre(false);
        }}
      />
    </>
  );
}

/**
 * SupplierFormModal.jsx — création et modification d'un fournisseur.
 */

import { useState, useCallback } from 'react';
import { useAuth } from '@contexts/AuthContext';
import { FormField, TextInput, PhoneInput, SelectInput, TextArea, SectionTitle } from '../../../components/FormFields';
import { remisePiecesValide } from '@/lib/catalogue/piecesDetachees';
import { configCataloguePieces } from '@/lib/catalogue/cataloguePieces';
import {
  connectorConfigFusionne, accordAConfirmer, adresseBoutiquePubliqueValide,
  RAISON_ADRESSE_HTTPS,
} from '@/lib/catalogue/reglagesCataloguePublic';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import CataloguePiecesPublicFields from './CataloguePiecesPublicFields';
import AccesCompteFournisseur from './AccesCompteFournisseur';

// =============================================================================
// MODAL FOURNISSEUR
// =============================================================================

// Connexion catalogue (suppliers.connector = plateforme de la boutique) : le relevé se fait avec les identifiants
// Vault de l'org et l'adresse du site (site_url). SuiteCommerce demande deux réglages de site (sca_path, site_id,
// pré-remplis BayWa). Panneau dans le catalogue : CatalogConnectorPanel.
const CONNECTOR_OPTIONS = [
  { value: 'suitecommerce', label: 'NetSuite SuiteCommerce (compatible BayWa)' },
  { value: 'woocommerce', label: 'WooCommerce (Domos…)' },
];

const SUITECOMMERCE_DEFAUTS = { sca_path: '/sca-lux-2019-2', site_id: '6376560' };

export function SupplierFormModal({ supplier, onClose, onSave, isSaving }) {
  const { profile, user, organization, isOrgAdmin } = useAuth();
  const configPublique = configCataloguePieces(supplier?.connector_config);
  const [form, setForm] = useState({
    name: supplier?.name || '',
    contactName: supplier?.contact_name || '',
    contactEmail: supplier?.contact_email || '',
    contactPhone: supplier?.contact_phone || '',
    address: supplier?.address || '',
    postalCode: supplier?.postal_code || '',
    city: supplier?.city || '',
    siret: supplier?.siret || '',
    customerAccount: supplier?.customer_account || '',
    notes: supplier?.notes || '',
    connector: supplier?.connector || '',
    siteUrl: supplier?.site_url || '',
    scaPath: supplier?.connector_config?.sca_path || SUITECOMMERCE_DEFAUTS.sca_path,
    siteId: supplier?.connector_config?.site_id || SUITECOMMERCE_DEFAUTS.site_id,
    remisePieces: supplier?.connector_config?.pieces ? String(supplier.connector_config.pieces.remise_pct ?? 0) : '',
    public: configPublique.public,
    cataloguePieces: configPublique.pieces,
  });
  // Réglage du relevé de pièces détachées (posé par le premier import) : conservé à l'enregistrement, remise modifiable.
  const piecesConfig = supplier?.connector_config?.pieces || null;
  const estWoo = form.connector === 'woocommerce';
  // Boutique publique : le relevé refuse une adresse qui ne commence pas par https://.
  const erreurAdresseHttps = estWoo && form.public && form.siteUrl.trim() !== '' && !adresseBoutiquePubliqueValide(form.siteUrl);
  const afficheRemise = !!piecesConfig || (estWoo && form.public && form.cataloguePieces);

  const setField = useCallback((field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  }, []);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.error('Le nom du fournisseur est requis');
      return;
    }
    if (form.connector && !/^https?:\/\/\S+$/.test(form.siteUrl.trim())) {
      toast.error('Une boutique connectée demande l\'adresse de son site (https://…)');
      return;
    }
    if (erreurAdresseHttps) {
      toast.error(RAISON_ADRESSE_HTTPS);
      return;
    }
    const remiseSaisie = form.remisePieces.trim() !== '';
    if ((piecesConfig || (remiseSaisie && afficheRemise)) && remisePiecesValide(form.remisePieces) == null) {
      toast.error('La remise sur les pièces détachées doit être un pourcentage entre 0 et 99');
      return;
    }
    const { scaPath, siteId, remisePieces, public: boutiquePublique, cataloguePieces, ...reste } = form;
    const boutique = form.connector === 'suitecommerce' ? { sca_path: scaPath.trim(), site_id: siteId.trim() } : {};
    // Fusion sur la configuration EXISTANTE : aucune clé (connue ou non) n'est perdue à l'enregistrement.
    const changements = { boutique, remisePieces: afficheRemise ? remisePieces : undefined };
    if (estWoo) {
      // Un drapeau n'est écrit que s'il change : un WooCommerce classique n'acquiert aucune clé nouvelle.
      if (boutiquePublique !== configPublique.public) changements.public = boutiquePublique;
      if (cataloguePieces !== configPublique.pieces && (boutiquePublique || configPublique.pieces)) changements.cataloguePieces = cataloguePieces;
      // L'accord n'est plus saisi : enregistrer une boutique publique le confirme (nom de la personne connectée, date du
      // jour). Un accord déjà valable est gardé ; une boutique non publique garde le sien tel quel.
      if (boutiquePublique) {
        const accord = accordAConfirmer(configPublique.accord, profile?.full_name || user?.email);
        if (accord) changements.accord = accord;
      }
    }
    onSave({ ...reste, connectorConfig: connectorConfigFusionne(supplier?.connector_config, changements) });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto m-4">
        <div className="p-6">
          <h2 className="text-lg font-semibold text-secondary-900 mb-4">
            {supplier ? 'Modifier le fournisseur' : 'Nouveau fournisseur'}
          </h2>

          <form onSubmit={handleSubmit} className="space-y-4">
            <FormField label="Nom" required>
              <TextInput value={form.name} onChange={(v) => setField('name', v)} placeholder="Nom du fournisseur" />
            </FormField>

            <SectionTitle>Contact</SectionTitle>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Nom contact">
                <TextInput value={form.contactName} onChange={(v) => setField('contactName', v)} />
              </FormField>
              <FormField label="Email">
                <TextInput value={form.contactEmail} onChange={(v) => setField('contactEmail', v)} type="email" />
              </FormField>
            </div>
            <FormField label="Téléphone">
              <PhoneInput value={form.contactPhone} onChange={(v) => setField('contactPhone', v)} />
            </FormField>

            <SectionTitle>Adresse</SectionTitle>
            <FormField label="Adresse">
              <TextInput value={form.address} onChange={(v) => setField('address', v)} />
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Code postal">
                <TextInput value={form.postalCode} onChange={(v) => setField('postalCode', v)} />
              </FormField>
              <FormField label="Ville">
                <TextInput value={form.city} onChange={(v) => setField('city', v)} />
              </FormField>
            </div>

            <FormField label="SIRET">
              <TextInput value={form.siret} onChange={(v) => setField('siret', v)} placeholder="123 456 789 00012" />
            </FormField>

            <SectionTitle>Notre compte chez ce fournisseur</SectionTitle>
            <FormField label="N° de compte client">
              <TextInput value={form.customerAccount} onChange={(v) => setField('customerAccount', v)} placeholder="Numéro de l'entreprise chez ce fournisseur" maxLength={60} />
            </FormField>
            {isOrgAdmin && (supplier
              ? <AccesCompteFournisseur orgId={organization?.id} supplier={supplier} />
              : <p className="text-xs text-secondary-400">Identifiant et mot de passe du compte en ligne : à renseigner une fois le fournisseur créé.</p>)}

            <FormField label="Notes">
              <TextArea value={form.notes} onChange={(v) => setField('notes', v)} rows={2} />
            </FormField>

            <SectionTitle>Connexion catalogue</SectionTitle>
            <FormField label="Site du fournisseur (boutique en ligne)">
              <TextInput value={form.siteUrl} onChange={(v) => setField('siteUrl', v)} placeholder="https://…" />
              {erreurAdresseHttps && <p className="text-xs text-amber-700 mt-1" role="alert">{RAISON_ADRESSE_HTTPS}</p>}
            </FormField>
            <FormField label="Type de boutique">
              <SelectInput
                value={form.connector}
                onChange={(v) => setField('connector', v || '')}
                placeholder="Aucun (saisie ou import Excel)"
                options={CONNECTOR_OPTIONS}
              />
            </FormField>
            {form.connector === 'suitecommerce' && (
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Chemin SCA du site">
                  <TextInput value={form.scaPath} onChange={(v) => setField('scaPath', v)} placeholder="/sca-lux-2019-2" />
                </FormField>
                <FormField label="Identifiant de site (c=)">
                  <TextInput value={form.siteId} onChange={(v) => setField('siteId', v)} placeholder="6376560" />
                </FormField>
              </div>
            )}
            {form.connector && (
              <p className="text-xs text-secondary-400">Le relevé utilise les accès au compte en ligne ci-dessus ; relevé et correspondance des rayons se règlent dans le catalogue du fournisseur (panneau « Connexion catalogue »).</p>
            )}

            {estWoo && <CataloguePiecesPublicFields form={form} setField={setField} accord={configPublique.accord} />}

            {afficheRemise && (
              <>
                <SectionTitle>Pièces détachées</SectionTitle>
                <FormField label="Remise sur les pièces détachées (%)">
                  <TextInput value={form.remisePieces} onChange={(v) => setField('remisePieces', v)} placeholder="30" />
                </FormField>
                <p className="text-xs text-secondary-400">
                  Le prix relevé sur le site du fabricant est le prix public ; le prix d&apos;achat est ce prix moins la remise. Appliquée au prochain relevé de pièces.
                </p>
              </>
            )}

            <div className="flex justify-end gap-3 pt-4 border-t">
              <button type="button" onClick={onClose} className="btn-secondary">
                Annuler
              </button>
              <button type="submit" disabled={isSaving} className="btn-primary">
                {isSaving && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
                {supplier ? 'Enregistrer' : 'Créer'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

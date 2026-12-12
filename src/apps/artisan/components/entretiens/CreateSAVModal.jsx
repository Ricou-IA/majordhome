/**
 * CreateSAVModal.jsx - Majord'home Artisan
 * ============================================================================
 * Modale de création rapide d'un SAV.
 * Recherche client + description du problème.
 * Peut être pré-rempli (depuis une fiche intervention).
 *
 * @version 1.0.0 - Sprint 8 Entretien & SAV
 * ============================================================================
 */

import { useState, useEffect, useRef } from 'react';
import { X, Search, Loader2, Wrench, User, CalendarPlus, AlertTriangle, Check } from 'lucide-react';
import { CalqueModal } from '@/components/ui/calque-modal';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useEntretienSAVMutations } from '@hooks/useEntretienSAV';
import { supabase } from '@/lib/supabaseClient';
import { escapePostgrestSearchTerm } from '@/lib/postgrestUtils';
import { logger } from '@lib/logger';
import { SAV_URGENCE_DEFAUT } from '@/lib/savUrgency';
import { SAVUrgencySelect } from './SAVUrgency';
import { EntretienSAVModal } from './EntretienSAVModal';
import { savService } from '@services/sav.service';
import { equipmentsService } from '@services/equipments.service';
import { useEquipmentReferential } from '@hooks/useEquipmentReferential';
import { libelleEquipement } from '@/lib/equipmentReferential';
import { ORIGINES_SAV } from '@/lib/kanbanEntretienSav';

// Choix actif : le mot et la coche le disent, pas la couleur.
const CHOIX = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-sm font-medium transition-colors';
const CHOIX_ACTIF = 'bg-secondary-800 text-white border-secondary-800';
const CHOIX_INACTIF = 'bg-white text-secondary-700 border-secondary-300 hover:bg-secondary-50';

// ============================================================================
// HOOK : RECHERCHE CLIENT
// ============================================================================

function useClientSearch(orgId, searchTerm) {
  const [results, setResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);

  useEffect(() => {
    if (!orgId || !searchTerm || searchTerm.trim().length < 2) {
      setResults([]);
      return;
    }

    const timer = setTimeout(async () => {
      // P0.26 : escape pour eviter injection PostgREST.
      const safe = escapePostgrestSearchTerm(searchTerm);
      if (!safe || safe.length < 2) {
        setResults([]);
        return;
      }
      setIsSearching(true);
      try {
        const term = `%${safe}%`;
        const { data } = await supabase
          .from('majordhome_clients')
          .select('id, display_name, first_name, last_name, postal_code, city, phone, project_id, has_active_contract, client_number')
          .eq('org_id', orgId)
          .or(`display_name.ilike.${term},postal_code.ilike.${term},city.ilike.${term}`)
          .order('display_name')
          .limit(10);
        setResults(data || []);
      } catch (err) {
        logger.error('[CreateSAVModal] search error:', err);
        setResults([]);
      } finally {
        setIsSearching(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [orgId, searchTerm]);

  return { results, isSearching };
}

// ============================================================================
// COMPOSANT
// ============================================================================

export function CreateSAVModal({
  isOpen,
  onClose,
  onCreated,
  // Pré-remplissage optionnel (depuis fiche intervention)
  prefillClient = null,
  prefillContractId = null,
  savOrigin = 'appel_client',
  // « Créer et planifier » : la demande s'ouvre aussitôt sur l'assistant de planification.
  // Faux quand l'appelant pose déjà le RDV (Nouveau RDV du planning).
  allowSchedule = true,
  // Demande ouverte depuis des pièces choisies (fiche client) : appareil concerné, description de départ et
  // phrase qui annonce la suite (la fenêtre de devis).
  prefillEquipmentId = null,
  prefillDescription = '',
  // Demande ouverte depuis l'anomalie d'un certificat : la demande y reste reliée (une seule par certificat).
  prefillCertificatId = null,
  suite = '',
}) {
  const { organization, user } = useAuth();
  const orgId = organization?.id;
  const { createSAV, isCreatingSAV } = useEntretienSAVMutations();

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedClient, setSelectedClient] = useState(prefillClient);
  const [description, setDescription] = useState(prefillDescription);
  const [urgence, setUrgence] = useState(SAV_URGENCE_DEFAUT);
  const [origine, setOrigine] = useState(savOrigin);
  const [equipmentId, setEquipmentId] = useState(prefillEquipmentId);
  const [appareils, setAppareils] = useState(null); // null = pas encore lus
  const { index: referentiel } = useEquipmentReferential();
  const [planCard, setPlanCard] = useState(null); // carte créée, ouverte sur la planification
  // Demande SAV déjà ouverte pour ce client (recette 2026-12-12, C8) : id de la carte, null = aucune.
  const [demandeOuverte, setDemandeOuverte] = useState(null);
  const [doublonAccepte, setDoublonAccepte] = useState(false);
  const [carteExistante, setCarteExistante] = useState(null); // « Ouvrir la demande existante »
  const searchRef = useRef(null);

  const { results, isSearching } = useClientSearch(orgId, searchTerm);

  // Focus on search input when opening
  useEffect(() => {
    if (isOpen && !prefillClient) {
      setTimeout(() => searchRef.current?.focus(), 100);
    }
  }, [isOpen, prefillClient]);

  // Le client a-t-il déjà une demande en cours ? Même lecture que le RDV SAV du planning.
  // Lecture en échec : on ne bloque pas la création (la demande d'un client au téléphone prime).
  const clientId = selectedClient?.id || null;
  useEffect(() => {
    setDemandeOuverte(null);
    setDoublonAccepte(false);
    if (!isOpen || !clientId) return undefined;
    let actif = true;
    savService.getOpenSavCardId(clientId).then(({ data }) => { if (actif) setDemandeOuverte(data || null); });
    return () => { actif = false; };
  }, [isOpen, clientId]);

  // Appareils du client : l'appareil concerné se choisit, un seul appareil est proposé d'office.
  useEffect(() => {
    setAppareils(null);
    if (!isOpen || !clientId) return undefined;
    let actif = true;
    equipmentsService.getClientEquipments(clientId).then(({ data }) => {
      if (!actif) return;
      const liste = data || [];
      setAppareils(liste);
      setEquipmentId((courant) => {
        if (courant && liste.some((e) => e.id === courant)) return courant;
        return liste.length === 1 ? liste[0].id : null;
      });
    });
    return () => { actif = false; };
  }, [isOpen, clientId]);

  const ouvrirExistante = async () => {
    const { data: card, error } = await savService.getCardById(demandeOuverte);
    if (error || !card) { toast.error('La demande existante n’a pas pu être ouverte'); return; }
    setCarteExistante(card);
  };

  // À l'ouverture : ce que l'appelant préremplit (une fenêtre toujours montée ne relit pas ses états initiaux)
  useEffect(() => {
    if (!isOpen) return;
    if (prefillClient) setSelectedClient(prefillClient);
    setDescription(prefillDescription);
    setOrigine(savOrigin);
    setEquipmentId(prefillEquipmentId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Reset on close
  useEffect(() => {
    if (!isOpen) {
      setSearchTerm('');
      setSelectedClient(prefillClient);
      setDescription(prefillDescription);
      setUrgence(SAV_URGENCE_DEFAUT);
      setOrigine(savOrigin);
      setEquipmentId(prefillEquipmentId);
      setPlanCard(null);
      setCarteExistante(null);
    }
  }, [isOpen, prefillClient, prefillDescription, savOrigin, prefillEquipmentId]);

  const handleSubmit = async (planifier = false) => {
    if (!selectedClient || !description.trim()) return;

    try {
      // Client pré-rempli sans project_id / indicateur de contrat (ex. fiche choisie dans
      // « Nouveau RDV ») : relus ici, sinon createSAV refuse (projectId requis) ou perd le contrat.
      let client = selectedClient;
      if (!client.project_id || client.has_active_contract === undefined) {
        const { data: complet, error: lectureErr } = await supabase
          .from('majordhome_clients_all')
          .select('project_id, has_active_contract')
          .eq('id', client.id)
          .maybeSingle();
        if (lectureErr || !complet?.project_id) {
          logger.error('[CreateSAVModal] fiche client incomplète:', lectureErr);
          toast.error('Fiche client incomplète : impossible de créer la demande SAV');
          return;
        }
        client = { ...client, ...complet };
      }

      // Récupérer le contract_id si le client a un contrat actif
      let contractId = prefillContractId;
      if (!contractId && client.has_active_contract) {
        const { data: contractData } = await supabase
          .from('majordhome_contracts')
          .select('id')
          .eq('client_id', client.id)
          .eq('status', 'active')
          .maybeSingle();
        contractId = contractData?.id || null;
      }

      const created = await createSAV({
        orgId,
        clientId: client.id,
        contractId,
        projectId: client.project_id,
        equipmentId,
        sourceCertificatId: prefillCertificatId,
        savDescription: description.trim(),
        savOrigin: origine,
        savUrgency: urgence,
        createdBy: user?.id,
      });

      // La carte créée remonte à l'appelant (RDV SAV du planning : le RDV s'y rattache)
      onCreated?.(created);
      if (planifier && created?.id) {
        // La demande existe quoi qu'il arrive : un échec de lecture se dit, sans la défaire
        const { data: card, error: cardErr } = await savService.getCardById(created.id);
        if (!cardErr && card) { setPlanCard(card); return; }
        logger.error('[CreateSAVModal] lecture carte créée:', cardErr);
        toast.warning('Demande SAV créée, mais la planification n’a pas pu s’ouvrir : planifiez-la depuis le kanban');
      }
      onClose();
    } catch (err) {
      logger.error('[CreateSAVModal] submit error:', err);
    }
  };

  if (!isOpen) return null;

  // Planifier tout de suite : la fiche SAV de la carte créée, ouverte sur l'assistant
  if (planCard) {
    return <EntretienSAVModal item={planCard} initialScheduling onClose={onClose} />;
  }
  if (carteExistante) {
    return <EntretienSAVModal item={carteExistante} onClose={onClose} />;
  }

  const doublonARegler = !!demandeOuverte && !doublonAccepte;
  const creationFermee = !selectedClient || !description.trim() || isCreatingSAV || doublonARegler;

  return (
    <CalqueModal
      onClose={onClose}
      titreId="nouveau-sav-titre"
      // Un clic sur le fond ne ferme plus une demande en cours de saisie
      fermerAuFond={!description.trim()}
      className="flex items-start justify-center pt-[10vh] bg-black/50"
    >

      {/* Contenu */}
      <div className="relative bg-white rounded-xl shadow-2xl w-full max-w-lg max-h-[80vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-orange-100 flex items-center justify-center">
              <Wrench className="w-4 h-4 text-orange-600" />
            </div>
            <h2 id="nouveau-sav-titre" className="text-base font-semibold text-secondary-900">Nouvelle demande SAV</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-2 text-secondary-400 hover:text-secondary-600 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Sélection client */}
          {selectedClient ? (
            <div className="space-y-2">
              <label className="block text-sm font-medium text-secondary-700">Client</label>
              <div className="flex items-center justify-between p-3 bg-blue-50 rounded-lg border border-blue-200">
                <div className="flex items-center gap-2">
                  <User className="w-4 h-4 text-blue-500" />
                  <div>
                    <p className="text-sm font-medium text-secondary-900">{selectedClient.display_name}</p>
                    <p className="text-xs text-secondary-500">
                      {[selectedClient.client_number, selectedClient.postal_code, selectedClient.city].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                </div>
                {!prefillClient && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedClient(null);
                      setSearchTerm('');
                    }}
                    className="text-xs text-blue-600 hover:underline"
                  >
                    Changer
                  </button>
                )}
              </div>
              {doublonARegler && (
                <div role="alert" className="rounded-lg border border-st-attente bg-st-attente-bg px-3 py-2 space-y-2">
                  <p className="flex items-start gap-2 text-sm text-secondary-900">
                    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-st-attente" aria-hidden="true" />
                    Ce client a déjà une demande SAV en cours.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={ouvrirExistante} className="px-3 py-1.5 text-sm font-medium rounded-lg bg-primary-600 text-white hover:bg-primary-700 transition-colors">
                      Ouvrir la demande existante
                    </button>
                    <button type="button" onClick={() => setDoublonAccepte(true)} className="px-3 py-1.5 text-sm font-medium rounded-lg border border-secondary-300 bg-white text-secondary-700 hover:bg-secondary-50 transition-colors">
                      Créer quand même
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <label className="block text-sm font-medium text-secondary-700">Rechercher un client</label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-secondary-400" />
                <input
                  ref={searchRef}
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Nom, code postal, ville..."
                  className="w-full pl-9 pr-4 py-2.5 border border-secondary-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                />
                {isSearching && (
                  <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-secondary-400 animate-spin" />
                )}
              </div>

              {/* Résultats */}
              {results.length > 0 && (
                <div className="border border-secondary-200 rounded-lg max-h-48 overflow-y-auto divide-y divide-secondary-100">
                  {results.map((client) => (
                    <button
                      key={client.id}
                      type="button"
                      onClick={() => {
                        setSelectedClient(client);
                        setSearchTerm('');
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-secondary-50 transition-colors"
                    >
                      <p className="text-sm font-medium text-secondary-900">{client.display_name}</p>
                      <p className="text-xs text-secondary-500">
                        {/* N° de client : départage les homonymes (C9) */}
                        {[client.client_number, client.postal_code, client.city].filter(Boolean).join(' · ')}
                        {client.has_active_contract && (
                          <span className="ml-2 text-green-600 font-medium">Contrat actif</span>
                        )}
                      </p>
                    </button>
                  ))}
                </div>
              )}

              {searchTerm.length >= 2 && results.length === 0 && !isSearching && (
                <p className="text-xs text-secondary-400 italic py-2">Aucun client trouvé</p>
              )}
            </div>
          )}

          {/* Appareil concerné (appareils du client) */}
          {selectedClient && appareils?.length > 0 && (
            <div className="space-y-2">
              <span className="block text-sm font-medium text-secondary-700">Appareil concerné</span>
              <div className="flex flex-wrap gap-2">
                {appareils.map((eq) => {
                  const actif = equipmentId === eq.id;
                  const marqueModele = [eq.brand, eq.model].filter(Boolean).join(' ');
                  return (
                    <button
                      key={eq.id} type="button" aria-pressed={actif}
                      onClick={() => setEquipmentId(actif ? null : eq.id)}
                      className={`${CHOIX} ${actif ? CHOIX_ACTIF : CHOIX_INACTIF}`}
                    >
                      {actif && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                      {libelleEquipement(eq, referentiel)}{marqueModele ? ` · ${marqueModele}` : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Origine de la demande */}
          <div className="space-y-2">
            <span className="block text-sm font-medium text-secondary-700">Origine</span>
            <div className="flex flex-wrap gap-2">
              {ORIGINES_SAV.map((o) => {
                const actif = origine === o.value;
                return (
                  <button
                    key={o.value} type="button" aria-pressed={actif}
                    onClick={() => setOrigine(o.value)}
                    className={`${CHOIX} ${actif ? CHOIX_ACTIF : CHOIX_INACTIF}`}
                  >
                    {actif && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Description */}
          <div className="space-y-2">
            <label className="block text-sm font-medium text-secondary-700">
              Description du problème <span className="font-normal text-secondary-500">(obligatoire)</span>
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Décrivez le problème signalé par le client..."
              rows={4}
              className="w-full px-3 py-2 border border-secondary-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none resize-none"
            />
          </div>

          {/* Degré d'urgence */}
          <div className="space-y-2">
            <span className="block text-sm font-medium text-secondary-700">Degré d&apos;urgence</span>
            <SAVUrgencySelect value={urgence} onChange={setUrgence} />
          </div>

          {suite && <p className="text-xs text-secondary-500">{suite}</p>}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t bg-secondary-50 rounded-b-xl flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-secondary-600 hover:text-secondary-800 transition-colors"
          >
            Annuler
          </button>
          {allowSchedule && (
            <button
              type="button"
              onClick={() => handleSubmit(true)}
              disabled={creationFermee}
              title="Créer la demande et poser le RDV tout de suite"
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-orange-700 bg-white border border-orange-300 rounded-lg hover:bg-orange-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <CalendarPlus className="w-4 h-4" />
              Créer et planifier
            </button>
          )}
          <button
            type="button"
            onClick={() => handleSubmit(false)}
            disabled={creationFermee}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-orange-600 rounded-lg hover:bg-orange-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isCreatingSAV ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Wrench className="w-4 h-4" />
            )}
            Créer la demande SAV
          </button>
        </div>
      </div>
    </CalqueModal>
  );
}

export default CreateSAVModal;

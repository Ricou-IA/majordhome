// Fenêtre d'une étape de « Pour bien démarrer » (Eric 2026-12-13 : « une modale plutôt que la page, le retour
// arrière n'est pas intuitif et plusieurs actions pointent sur la même page »).
// Elle n'a aucun formulaire à elle : elle héberge celui des réglages (une seule définition), sans quitter
// l'accueil. Quelle étape ouvre quelle fenêtre : `fenetre` de src/lib/organisation/demarrage.js.
// Chargée à la demande par DemarrageCard (les onglets de réglages ne pèsent pas sur l'accueil).
import { useCallback, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import { usePricingAdmin } from '@hooks/usePricing';
import { CalqueModal } from '@/components/ui/calque-modal';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import IdentityTab from '../organization/IdentityTab';
import ContactTab from '../organization/ContactTab';
import TerritoryTab from '../organization/TerritoryTab';
import LogoUpload from '../organization/components/LogoUpload';
import MetiersGrid from '../activite/MetiersGrid';

function Metiers() {
  const admin = usePricingAdmin();
  if (!admin.orgId || admin.isLoading) {
    return <div className="flex justify-center py-12" role="status"><Loader2 className="w-6 h-6 text-primary-600 animate-spin" aria-hidden="true" /></div>;
  }
  return <MetiersGrid admin={admin} />;
}

function Logo() {
  const { organization } = useAuth();
  return <div className="rounded-xl border border-secondary-200 bg-white p-5"><LogoUpload orgId={organization?.id} /></div>;
}

/**
 * @param {object} p
 * @param {{ cle: string, fenetre: string, titre: string, detail: string }} p.etape
 * @param {() => void} p.onFermer
 */
export default function FenetreEtape({ etape, onFermer }) {
  const [modifie, setModifie] = useState(false);
  const [confirmer, setConfirmer] = useState(false);
  const onModifie = useCallback((etat) => setModifie(Boolean(etat)), []);
  // Fermer sur une saisie non enregistrée se confirme ; un enregistrement réussi ferme sans rien demander.
  const demanderFermeture = () => (modifie ? setConfirmer(true) : onFermer());

  // Logo et métiers s'enregistrent à chaque geste : pas de saisie en attente, on ferme quand on a fini.
  const contenu = {
    identite: <IdentityTab onEnregistre={onFermer} onModifie={onModifie} />,
    coordonnees: <ContactTab onEnregistre={onFermer} onModifie={onModifie} />,
    siege: <TerritoryTab onEnregistre={onFermer} onModifie={onModifie} />,
    logo: <Logo />,
    metiers: <Metiers />,
  }[etape.fenetre];
  if (!contenu) return null;
  const enregistreAuGeste = etape.fenetre === 'logo' || etape.fenetre === 'metiers';

  return (
    <>
      <CalqueModal onClose={demanderFermeture} titreId="demarrage-fenetre-titre">
        <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-secondary-50 shadow-xl">
          <div className="flex items-start justify-between gap-4 border-b border-secondary-200 bg-white px-5 py-4">
            <div className="min-w-0">
              <h2 id="demarrage-fenetre-titre" className="font-semibold text-secondary-900">{etape.titre}</h2>
              <p className="mt-0.5 text-sm text-secondary-500">{etape.detail}</p>
            </div>
            <button
              type="button"
              onClick={demanderFermeture}
              aria-label="Fermer"
              className="rounded-md p-1.5 text-secondary-500 hover:bg-secondary-100 hover:text-secondary-900"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 sm:p-5">{contenu}</div>
          {enregistreAuGeste && (
            <div className="flex justify-end border-t border-secondary-200 bg-white px-5 py-3">
              <button type="button" onClick={onFermer} className="btn-secondary">Fermer</button>
            </div>
          )}
        </div>
      </CalqueModal>
      <ConfirmDialog
        open={confirmer}
        onOpenChange={setConfirmer}
        title="Abandonner les modifications ?"
        description="Ce que vous avez saisi dans cette fenêtre n’est pas enregistré."
        confirmLabel="Abandonner"
        variant="default"
        onConfirm={() => { setConfirmer(false); onFermer(); }}
      />
    </>
  );
}

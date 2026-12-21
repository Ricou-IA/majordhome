import LogoArpet from './LogoArpet';

// Papier quadrillé du site www.arpet.ai.
const PAPIER_QUADRILLE =
  'bg-[linear-gradient(to_right,rgba(28,25,21,0.075)_1px,transparent_1px),linear-gradient(to_bottom,rgba(28,25,21,0.075)_1px,transparent_1px)] bg-[length:2rem_2rem] bg-center';

// Cadre des pages d'accès à l'application (connexion, mot de passe, création de compte) : panneau de marque et
// formulaire. Commun à toutes les entreprises, donc ni logo ni nom d'une entreprise ici.
export default function CadreConnexion({ icone, titre, sousTitre, children }) {
  return (
    // 100dvh : hauteur réelle du viewport mobile (barre d'adresse comprise), le
    // formulaire tient sur un écran sans défilement. Sur téléphone (< md) la
    // carte devient la page elle-même : le panneau de marque devient un bandeau.
    <div className="min-h-[100dvh] flex items-center justify-center bg-secondary-100 px-0 py-0 md:px-4 md:py-12">
      <div className="w-full min-h-[100dvh] md:min-h-0 max-w-4xl bg-white md:rounded-2xl md:shadow-xl overflow-hidden flex flex-col md:flex-row">

        {/* Partie gauche — Branding (bureau et tablette) */}
        <div className={`hidden md:flex md:w-1/2 bg-secondary-50 flex-col items-center justify-center p-12 border-r border-secondary-200 ${PAPIER_QUADRILLE}`}>
          <LogoArpet className="text-7xl" />
          <p className="mt-48 text-center font-lora text-xl font-semibold leading-snug text-secondary-900">
            Clients, planning, devis, chantiers :
            <span className="block text-primary-600">toute l&apos;entreprise au même endroit</span>
          </p>
        </div>

        {/* Partie droite — Formulaire */}
        <div className="md:w-1/2 flex-1 px-6 py-8 md:p-12 flex flex-col md:justify-center pb-[max(2rem,env(safe-area-inset-bottom))]">
          {/* Bandeau de marque (téléphone uniquement) */}
          <div className={`md:hidden -mx-6 -mt-8 mb-8 flex justify-center border-b border-secondary-200 bg-secondary-50 pb-20 pt-8 ${PAPIER_QUADRILLE}`}>
            <LogoArpet className="text-4xl" />
          </div>

          <div className="mb-6 md:mb-8">
            {icone}
            <h1 className="font-lora text-3xl font-semibold text-secondary-900 mb-1 md:mb-2">{titre}</h1>
            <p className="text-secondary-500">{sousTitre}</p>
          </div>

          {children}
        </div>
      </div>
    </div>
  );
}

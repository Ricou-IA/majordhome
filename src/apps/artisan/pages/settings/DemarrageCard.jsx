// « Pour bien démarrer » : ce qu'il reste à régler pour que l'entreprise serve vraiment. Affiché à
// l'administrateur sur l'accueil et dans Paramètres. Rien n'est calculé ici ni stocké : les étapes
// viennent de useDemarrage (src/lib/organisation/demarrage.js). Repliable ; ne disparaît que complet.
// Une étape courte (`fenetre`) s'ouvre dans une fenêtre par-dessus la page, avec le formulaire des réglages ;
// une étape trop grande (équipe, import des clients, tarifs) mène à son écran, qui affiche un retour.
import { Suspense, lazy, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronDown, ChevronRight, ChevronUp } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import { useDemarrage } from '@hooks/useDemarrage';

const FenetreEtape = lazy(() => import('./demarrage/FenetreEtape'));
const LIGNE = 'flex w-full items-center gap-3 py-2.5 text-left hover:bg-secondary-50 -mx-2 px-2 rounded';

const cleRepli = (userId) => `mdh-demarrage-replie:${userId}`;

function lireRepli(userId) {
  try {
    return window.localStorage.getItem(cleRepli(userId)) === '1';
  } catch {
    return false;
  }
}

function LigneEtape({ e }) {
  return (
    <>
      <span
        className={`w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 ${e.fait === true ? 'bg-primary-600 text-white' : e.fait === null ? 'border border-dashed border-secondary-300' : 'border border-secondary-300'}`}
        aria-hidden="true"
      >
        {e.fait === true && <Check className="w-3.5 h-3.5" />}
      </span>
      <span className="flex-1 min-w-0">
        <span className={`block text-sm font-medium ${e.fait === true ? 'text-secondary-500 line-through' : 'text-secondary-900'}`}>{e.titre}</span>
        {e.fait !== true && <span className="block text-xs text-secondary-500">{e.detail}</span>}
      </span>
      <span className="sr-only">{e.fait === true ? 'Fait' : e.fait === null ? 'État inconnu' : 'À faire'}</span>
      <ChevronRight className="w-4 h-4 text-secondary-400" aria-hidden="true" />
    </>
  );
}

export default function DemarrageCard() {
  const { user } = useAuth();
  const { etapes, termine, pret } = useDemarrage();
  const [replie, setReplie] = useState(() => lireRepli(user?.id));
  // Clé de l'étape ouverte : la fenêtre lit l'étape dans la liste à jour, jamais un objet capturé au clic.
  const [ouverte, setOuverte] = useState(null);
  const etapeOuverte = (etapes || []).find((e) => e.cle === ouverte && e.fenetre) || null;

  if (!pret || termine) return null;

  const faites = etapes.filter((e) => e.fait === true).length;
  const basculer = () => {
    const suivant = !replie;
    setReplie(suivant);
    try {
      window.localStorage.setItem(cleRepli(user?.id), suivant ? '1' : '0');
    } catch {
      // Stockage indisponible (navigation privée) : le repli vaut pour cette visite.
    }
  };

  return (
    <section className="card" aria-labelledby="demarrage-titre">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-3 min-w-0">
          <h2 id="demarrage-titre" className="font-semibold text-secondary-900">Pour bien démarrer</h2>
          <span className="text-sm text-secondary-500 tabular-nums">{faites} sur {etapes.length}</span>
        </div>
        <button
          type="button"
          onClick={basculer}
          aria-expanded={!replie}
          aria-controls="demarrage-etapes"
          className="flex items-center gap-1 rounded px-2 py-1 text-sm font-medium text-primary-600 hover:bg-secondary-50 hover:text-primary-700"
        >
          {replie ? 'Afficher' : 'Replier'}
          {replie ? <ChevronDown className="w-4 h-4" aria-hidden="true" /> : <ChevronUp className="w-4 h-4" aria-hidden="true" />}
        </button>
      </div>
      {!replie && (
        <ul id="demarrage-etapes" className="mt-3 divide-y divide-secondary-100">
          {etapes.map((e) => (
            <li key={e.cle}>
              {e.fenetre ? (
                <button type="button" onClick={() => setOuverte(e.cle)} className={LIGNE}>
                  <LigneEtape e={e} />
                </button>
              ) : (
                <Link to={e.vers} state={{ depuisDemarrage: true }} className={LIGNE}>
                  <LigneEtape e={e} />
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      {etapeOuverte && (
        <Suspense fallback={null}>
          <FenetreEtape etape={etapeOuverte} onFermer={() => setOuverte(null)} />
        </Suspense>
      )}
    </section>
  );
}

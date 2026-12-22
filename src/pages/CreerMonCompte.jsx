import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, Eye, EyeOff, Loader2, MailCheck } from 'lucide-react';
import { useAuth } from '@contexts/AuthContext';
import { MOT_DE_PASSE_MIN, conditionsAcceptees, issueInscription, metadonneesInscription, validerInscription } from '@lib/inscription';
import CaseConditions from '@/components/CaseConditions';
import { useConditions } from '@hooks/useConditions';
import { useRenvoiConfirmation } from './inscription/useRenvoiConfirmation';
import CadreConnexion from './public/CadreConnexion';

// =============================================================================
// PAGE « CRÉER MON COMPTE » — un gérant ouvre lui-même son entreprise.
// Rien n'est créé en base ici : le compte attend la confirmation de l'adresse, puis l'entreprise
// naît à la première session (AuthContext → inscription_finaliser). Règles : src/lib/inscription.js.
// Même cadre que la page de connexion.
// =============================================================================

const CHAMP = 'w-full h-12 px-4 border rounded-lg text-base md:text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500 transition-colors';
const bordure = (erreur) => (erreur ? 'border-red-400' : 'border-secondary-300');

function Champ({ id, label, erreur, aide, children }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-secondary-700 mb-1">{label}</label>
      {children}
      {erreur
        ? <p id={`${id}-erreur`} className="mt-1 text-sm text-red-700">{erreur}</p>
        : aide && <p id={`${id}-aide`} className="mt-1 text-xs text-secondary-500">{aide}</p>}
    </div>
  );
}

function AttenteConfirmation({ email, onModifier }) {
  const { renvoyer, enCours, attente, message, erreur } = useRenvoiConfirmation(email);
  return (
    <CadreConnexion
      icone={(
        <div className="w-12 h-12 rounded-full bg-primary-50 flex items-center justify-center mb-4">
          <MailCheck className="w-6 h-6 text-primary-600" aria-hidden="true" />
        </div>
      )}
      titre={<>Vérifiez votre boîte <span className="whitespace-nowrap">e-mail</span></>}
      sousTitre={(
        <>
          Nous avons envoyé un lien à <span className="font-medium text-secondary-900 break-all">{email}</span>.
          Cliquez dessus pour ouvrir votre espace.
        </>
      )}
    >
      <p className="text-sm text-secondary-500">Rien reçu ? Regardez dans les indésirables.</p>

      <div className="mt-6 space-y-3">
        <button
          type="button"
          onClick={renvoyer}
          disabled={enCours || attente > 0}
          className="w-full h-12 flex items-center justify-center gap-2 border border-secondary-300 hover:bg-secondary-50 disabled:opacity-60 text-secondary-800 font-semibold px-6 rounded-lg transition-colors"
        >
          {enCours && <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />}
          {attente > 0 ? `Renvoyer l’e-mail (${attente} s)` : 'Renvoyer l’e-mail'}
        </button>
        <div aria-live="polite">
          {message && <p className="text-sm text-secondary-700">{message}</p>}
          {erreur && <p role="alert" className="text-sm text-red-700">{erreur}</p>}
        </div>
        <button type="button" onClick={onModifier} className="py-1 text-sm text-primary-600 hover:text-primary-700 font-medium">
          Modifier l&apos;adresse
        </button>
      </div>
    </CadreConnexion>
  );
}

export default function CreerMonCompte() {
  const navigate = useNavigate();
  const { signUp } = useAuth();
  const { conditions } = useConditions();
  const [saisie, setSaisie] = useState({ entreprise: '', nom: '', email: '', motDePasse: '', conditions: null });
  const [erreurs, setErreurs] = useState({});
  const [soumis, setSoumis] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [alerte, setAlerte] = useState(null); // { texte, connexion }
  const [voir, setVoir] = useState(false);
  const [enAttente, setEnAttente] = useState(false);

  const poser = (champ, valeur) => {
    const suivante = { ...saisie, [champ]: valeur };
    setSaisie(suivante);
    setAlerte(null);
    if (soumis) setErreurs(validerInscription(suivante, conditions));
  };
  const changer = (e) => poser(e.target.name, e.target.value);

  const envoyer = async (e) => {
    e.preventDefault();
    if (envoi) return;
    setSoumis(true);
    const constat = validerInscription(saisie, conditions);
    setErreurs(constat);
    const premier = ['entreprise', 'nom', 'email', 'motDePasse', 'conditions'].find((champ) => constat[champ]);
    if (premier) {
      document.getElementById(premier)?.focus();
      return;
    }
    setEnvoi(true);
    setAlerte(null);
    const resultat = issueInscription(await signUp(saisie.email, saisie.motDePasse, metadonneesInscription(saisie, conditions)));
    setEnvoi(false);
    if (resultat.issue === 'a_confirmer') setEnAttente(true);
    else if (resultat.issue === 'connecte') navigate('/', { replace: true });
    else setAlerte({ texte: resultat.message, connexion: resultat.issue === 'deja_inscrit' });
  };

  if (enAttente) {
    return <AttenteConfirmation email={saisie.email.trim().toLowerCase()} onModifier={() => setEnAttente(false)} />;
  }

  const decrit = (id, aide) => (erreurs[id] ? `${id}-erreur` : aide ? `${id}-aide` : undefined);

  return (
    <CadreConnexion titre="Créer mon compte" sousTitre="Votre entreprise sur Arpet, en deux minutes.">
      <form onSubmit={envoyer} className="space-y-4" noValidate>
        <Champ id="entreprise" label="Nom de votre entreprise" erreur={erreurs.entreprise}>
          <input
            id="entreprise" name="entreprise" type="text" value={saisie.entreprise} onChange={changer}
            autoComplete="organization" maxLength={120} required
            aria-invalid={Boolean(erreurs.entreprise)} aria-describedby={decrit('entreprise')}
            className={`${CHAMP} ${bordure(erreurs.entreprise)}`}
          />
        </Champ>
        <Champ id="nom" label="Votre nom" erreur={erreurs.nom}>
          <input
            id="nom" name="nom" type="text" value={saisie.nom} onChange={changer}
            autoComplete="name" maxLength={120} required
            aria-invalid={Boolean(erreurs.nom)} aria-describedby={decrit('nom')}
            className={`${CHAMP} ${bordure(erreurs.nom)}`}
          />
        </Champ>
        <Champ id="email" label="Adresse e-mail" erreur={erreurs.email}>
          <input
            id="email" name="email" type="email" value={saisie.email} onChange={changer}
            autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} required
            aria-invalid={Boolean(erreurs.email)} aria-describedby={decrit('email')}
            className={`${CHAMP} ${bordure(erreurs.email)}`}
          />
        </Champ>
        <Champ id="motDePasse" label="Mot de passe" erreur={erreurs.motDePasse} aide={`${MOT_DE_PASSE_MIN} caractères au moins.`}>
          <div className="relative">
            <input
              id="motDePasse" name="motDePasse" type={voir ? 'text' : 'password'} value={saisie.motDePasse} onChange={changer}
              autoComplete="new-password" required
              aria-invalid={Boolean(erreurs.motDePasse)} aria-describedby={decrit('motDePasse', true)}
              className={`${CHAMP} pr-12 ${bordure(erreurs.motDePasse)}`}
            />
            <button
              type="button" onClick={() => setVoir(!voir)}
              aria-label={voir ? 'Masquer le mot de passe' : 'Afficher le mot de passe'} aria-pressed={voir}
              className="absolute right-0 top-0 h-12 w-12 flex items-center justify-center rounded-r-lg text-secondary-400 hover:text-secondary-600 transition-colors"
            >
              {voir ? <EyeOff className="w-5 h-5" aria-hidden="true" /> : <Eye className="w-5 h-5" aria-hidden="true" />}
            </button>
          </div>
        </Champ>

        <CaseConditions
          conditions={conditions} coche={conditionsAcceptees(saisie.conditions, conditions)} erreur={erreurs.conditions}
          onChange={(v) => poser('conditions', v ? conditions.version : null)}
        />

        {alerte && (
          <div role="alert" className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-lg">
            <AlertCircle className="w-4 h-4 text-red-500 flex-shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-sm text-red-700">
              {alerte.texte}
              {alerte.connexion && <> <Link to="/login" className="font-medium underline">Se connecter</Link></>}
            </p>
          </div>
        )}

        <button
          type="submit" disabled={envoi}
          className="w-full h-12 flex items-center justify-center gap-2 bg-primary-600 hover:bg-primary-700 disabled:bg-primary-400 text-white font-semibold px-6 rounded-lg transition-colors"
        >
          {envoi ? (<><Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />Création…</>) : 'Créer mon compte'}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-secondary-500">
        Déjà un compte ?{' '}
        <Link to="/login" className="text-primary-600 hover:text-primary-700 font-medium">Se connecter</Link>
      </p>
    </CadreConnexion>
  );
}

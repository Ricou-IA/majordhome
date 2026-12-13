// src/apps/artisan/pages/settings/entretiens/mensualisation/ChampSecret.jsx
// Champ à écriture seule d'un secret du Vault : l'état (enregistrée / absente) vient de
// org_secret_status, la valeur saisie ne quitte jamais ce composant (vidée dès l'envoi, jamais
// relue, jamais journalisée, jamais dans `settings` ni dans le cache).
// `valider(valeur)` (facultatif) : une valeur refusée n'est jamais envoyée au coffre ; son message s'affiche sous
// le champ à la perte du focus ou à la tentative d'enregistrement, puis « Enregistrer » reste fermé tant que la
// valeur est refusée. Le message ne reprend jamais la valeur.
// `ferme` (facultatif) : raison pour laquelle aucun enregistrement n'est possible pour l'instant (champ fermé).
import { useState } from 'react';
import { KeyRound, Loader2, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatDateShortFR } from '@/lib/utils';
import { INPUT_CLASS, LABEL_CLASS, HINT_CLASS, ERROR_CLASS } from './styles';

export default function ChampSecret({ label, etat, chargement, onEnregistrer, occupe, valider, ferme }) {
  const [valeur, setValeur] = useState('');
  const [montrerRefus, setMontrerRefus] = useState(false);
  const presente = etat?.exists === true;
  const verdict = valeur && typeof valider === 'function' ? valider(valeur) : { ok: true };
  const refus = verdict.ok ? null : verdict.message;
  const refusAffiche = montrerRefus ? refus : null;

  const envoyer = async () => {
    if (ferme || !valeur.trim()) return;
    if (refus) {
      setMontrerRefus(true);
      return;
    }
    try {
      await onEnregistrer(valeur);
      setValeur('');
      setMontrerRefus(false);
      toast.success(`${label} : valeur enregistrée`);
    } catch (err) {
      toast.error(err?.message?.includes('org_admin') ? 'Réservé à un administrateur' : 'Enregistrement refusé');
    }
  };

  return (
    <div>
      <label className={LABEL_CLASS}>{label}</label>
      <div className="flex items-center gap-2">
        <input
          type="password" value={valeur} onChange={(e) => setValeur(e.target.value)}
          onBlur={() => { if (valeur) setMontrerRefus(true); }}
          disabled={!!ferme}
          autoComplete="new-password" spellCheck={false} className={INPUT_CLASS} aria-invalid={refusAffiche ? true : undefined}
          placeholder={presente ? 'Saisir une nouvelle valeur pour la remplacer' : 'Coller la valeur'}
        />
        <button
          type="button" onClick={envoyer} disabled={!!ferme || occupe || !valeur.trim() || !!refusAffiche}
          className="btn-secondary btn-sm shrink-0 inline-flex items-center gap-1"
        >
          {occupe ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <KeyRound className="w-4 h-4" aria-hidden="true" />}
          Enregistrer
        </button>
      </div>
      {refusAffiche && <p className={ERROR_CLASS} role="alert">{refusAffiche}</p>}
      {ferme && <p className={HINT_CLASS}>{ferme}</p>}
      <p className={HINT_CLASS} role="status">
        {chargement ? 'Vérification…' : presente ? (
          <span className="inline-flex items-center gap-1 text-secondary-700">
            <CheckCircle2 className="w-3.5 h-3.5 text-st-ok" aria-hidden="true" />
            Enregistrée{etat.updatedAt ? ` le ${formatDateShortFR(etat.updatedAt)}` : ''}. La valeur n’est jamais réaffichée.
          </span>
        ) : 'Absente. Rangée dans le coffre chiffré, jamais réaffichée.'}
      </p>
    </div>
  );
}

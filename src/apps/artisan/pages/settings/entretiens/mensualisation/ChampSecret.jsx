// src/apps/artisan/pages/settings/entretiens/mensualisation/ChampSecret.jsx
// Champ à écriture seule d'un secret du Vault : l'état (enregistrée / absente) vient de
// org_secret_status, la valeur saisie ne quitte jamais ce composant (vidée dès l'envoi, jamais
// relue, jamais journalisée, jamais dans `settings` ni dans le cache).
// `valider(valeur)` (facultatif) : une valeur refusée affiche son message sous le champ, ferme « Enregistrer »
// et rien n'est envoyé au coffre. Le message ne reprend jamais la valeur.
import { useState } from 'react';
import { KeyRound, Loader2, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatDateShortFR } from '@/lib/utils';
import { INPUT_CLASS, LABEL_CLASS, HINT_CLASS, ERROR_CLASS } from './styles';

export default function ChampSecret({ label, etat, chargement, onEnregistrer, occupe, valider }) {
  const [valeur, setValeur] = useState('');
  const presente = etat?.exists === true;
  const verdict = valeur && typeof valider === 'function' ? valider(valeur) : { ok: true };
  const refus = verdict.ok ? null : verdict.message;

  const envoyer = async () => {
    if (!valeur.trim() || refus) return;
    try {
      await onEnregistrer(valeur);
      setValeur('');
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
          autoComplete="new-password" spellCheck={false} className={INPUT_CLASS} aria-invalid={refus ? true : undefined}
          placeholder={presente ? 'Saisir une nouvelle valeur pour la remplacer' : 'Coller la valeur'}
        />
        <button type="button" onClick={envoyer} disabled={occupe || !valeur.trim() || !!refus} className="btn-secondary btn-sm shrink-0 inline-flex items-center gap-1">
          {occupe ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <KeyRound className="w-4 h-4" aria-hidden="true" />}
          Enregistrer
        </button>
      </div>
      {refus && <p className={ERROR_CLASS} role="alert">{refus}</p>}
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

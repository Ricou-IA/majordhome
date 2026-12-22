// src/apps/artisan/pages/settings/devis/DelegatairesCee.jsx
// Accordéon « Prime CEE » de Settings → Devis : les délégataires de l'entreprise et le texte que chacun demande
// d'imprimer sous la prime. Édition pure d'état ; les étiquettes sont remplacées par src/lib/devisAides.js.
import { useRef } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

const ETIQUETTES = ['[Montant]', '[Fiche]', '[Date]'];

function Delegataire({ rang, delegataire, onChange, onSupprimer }) {
  const zone = useRef(null);

  const inserer = (etiquette) => {
    const { selectionStart: debut, selectionEnd: fin } = zone.current;
    const texte = delegataire.texte;
    onChange({ ...delegataire, texte: texte.slice(0, debut) + etiquette + texte.slice(fin) });
    // le curseur revient après l'étiquette, une fois le texte rendu
    requestAnimationFrame(() => {
      zone.current?.focus();
      zone.current?.setSelectionRange(debut + etiquette.length, debut + etiquette.length);
    });
  };

  return (
    <div className="space-y-2 rounded-lg border border-secondary-200 p-3">
      <div className="flex items-center gap-2">
        <Input value={delegataire.nom} onChange={(e) => onChange({ ...delegataire, nom: e.target.value })} placeholder="Nom du délégataire" aria-label={`Nom du délégataire ${rang}`} />
        <Button variant="ghost" size="icon" onClick={onSupprimer} aria-label={`Supprimer ${delegataire.nom || `le délégataire ${rang}`}`}><Trash2 /></Button>
      </div>
      <Textarea ref={zone} rows={5} value={delegataire.texte} onChange={(e) => onChange({ ...delegataire, texte: e.target.value })} aria-label={`Texte du délégataire ${rang}`} />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-secondary-600">Insérer</span>
        {ETIQUETTES.map((e) => <Button key={e} variant="secondary" size="sm" onClick={() => inserer(e)}>{e}</Button>)}
      </div>
    </div>
  );
}

/**
 * @param {{ delegataires: Array<{ nom: string, texte: string }>, onChange: (liste: Array<{ nom: string, texte: string }>) => void }} p
 */
export default function DelegatairesCee({ delegataires, onChange }) {
  return (
    <div className="space-y-3">
      <p className="text-xs text-secondary-500">Texte fourni par votre délégataire, imprimé sous la prime.</p>
      {delegataires.map((d, i) => (
        <Delegataire key={i} rang={i + 1} delegataire={d}
          onChange={(suivant) => onChange(delegataires.map((x, j) => (j === i ? suivant : x)))}
          onSupprimer={() => onChange(delegataires.filter((_, j) => j !== i))} />
      ))}
      <Button variant="secondary" size="sm" onClick={() => onChange([...delegataires, { nom: '', texte: '' }])}><Plus /> Ajouter un délégataire</Button>
    </div>
  );
}

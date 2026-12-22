/**
 * FormulaireAides.jsx — les champs de la demande d'aides. Aucune règle ici : contrôle et envoi dans src/lib/aides/demande.js.
 * Les questions de performance et leurs réponses viennent du moteur, renvoyées telles quelles.
 */

import { Combobox } from '@/components/ui/combobox';
import { FormField, TextInput } from '../../../components/FormFields';
import { CHAUFFAGES_REMPLACES } from '@/lib/aides/demande.js';

const LOGEMENTS = [{ value: 'maison', label: 'Maison' }, { value: 'appartement', label: 'Appartement' }];
const CHAUFFAGES = CHAUFFAGES_REMPLACES.map((c) => ({ value: c.valeur, label: c.libelle }));

/**
 * @param {{ form: any, travaux: Array<{ cle: string, libelle: string }>, questions: Array<{ cle: string, libelle: string, possibilites: Array<{ libelle: string, valeur: string }>|null }>,
 *   communes: Array<{ nom: string, code: string }>, communesEnCours: boolean, erreurCommunes: unknown, onChange: (patch: object) => void }} p
 */
export default function FormulaireAides({ form, travaux, questions, communes, communesEnCours, erreurCommunes, onChange }) {
  const champ = (cle, libelle, props = {}) => (
    <FormField label={libelle}>
      <TextInput value={form[cle]} onChange={(v) => onChange({ [cle]: v })} aria-label={libelle} inputMode="numeric" {...props} />
    </FormField>
  );
  const choix = (cle, libelle, options, props = {}) => (
    <FormField label={libelle}>
      <Combobox value={form[cle]} onChange={(v) => onChange({ [cle]: v })} options={options} libelle={libelle} {...props} />
    </FormField>
  );
  const sansCommune = form.code_postal.length === 5 && !communesEnCours && !erreurCommunes && communes.length === 0;

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">{choix('geste', 'Travaux', travaux.map((g) => ({ value: g.cle, label: g.libelle })))}</div>
      {questions.map((q) => (
        <div key={q.cle} className="sm:col-span-2">
          <FormField label={q.libelle}>
            <Combobox value={form.reponses[q.cle] ?? ''} onChange={(v) => onChange({ reponses: { ...form.reponses, [q.cle]: v } })} libelle={q.libelle}
              options={(q.possibilites ?? []).map((p) => ({ value: p.valeur, label: p.libelle }))} />
          </FormField>
        </div>
      ))}
      {champ('code_postal', 'Code postal', { maxLength: 6 })}
      <div>
        {choix('code_insee', 'Commune', communes.map((c) => ({ value: c.code, label: c.nom })), { disabled: communes.length === 0, placeholder: communesEnCours ? 'Recherche…' : 'Choisir…' })}
        {erreurCommunes ? <p role="alert" className="mt-1 text-xs text-st-alerte">La liste des communes ne répond pas. Réessayez dans un instant.</p> : null}
        {sansCommune && <p role="alert" className="mt-1 text-xs text-st-alerte">Aucune commune pour ce code postal.</p>}
      </div>
      {choix('type_logement', 'Logement', LOGEMENTS)}
      {champ('surface', 'Surface chauffée (m²)', { inputMode: 'decimal' })}
      {champ('annee_construction', 'Année de construction', { maxLength: 4 })}
      {choix('chauffage_remplace', 'Chauffage remplacé', CHAUFFAGES)}
      <label className="flex items-center gap-2 text-sm text-secondary-800 sm:col-span-2">
        <input type="checkbox" checked={form.residence_principale} onChange={(e) => onChange({ residence_principale: e.target.checked })} className="rounded border-secondary-300" />
        Résidence principale
      </label>
      {champ('personnes', 'Personnes du foyer', { maxLength: 2 })}
      <div>
        {champ('revenu', 'Revenu fiscal de référence (€)')}
        <p className="mt-1 text-xs text-secondary-500">Sert au calcul, n’est pas enregistré.</p>
      </div>
    </div>
  );
}

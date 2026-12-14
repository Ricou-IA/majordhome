// src/apps/artisan/pages/settings/entretiens/mensualisation/OffreMensualisation.jsx
// Bloc 2 : paramètres de l'offre (`settings.mensualisation`).
import { DateInput } from '@/components/ui/date-input';
import { PRESTATIONS_DEFAUT } from '@/lib/mensualisation.js';
import { SECTION_TITLE, INPUT_CLASS, LABEL_CLASS, HINT_CLASS, ERROR_CLASS } from './styles';

function Champ({ label, unite, hint, erreur, children }) {
  return (
    <div>
      <label className={LABEL_CLASS}>{label}</label>
      <div className="flex items-center gap-2">
        {children}
        {unite && <span className="text-sm text-secondary-500 shrink-0">{unite}</span>}
      </div>
      {erreur ? <p className={ERROR_CLASS}>{erreur}</p> : hint ? <p className={HINT_CLASS}>{hint}</p> : null}
    </div>
  );
}

export default function OffreMensualisation({ form, set, erreurs }) {
  const nombre = (k, props) => (
    <input type="number" value={form[k] ?? ''} onChange={(e) => set(k)(e.target.value)} className={INPUT_CLASS} {...props} />
  );
  return (
    <section>
      <h3 className={SECTION_TITLE}>Offre</h3>
      <label className="flex items-start gap-3 text-sm text-secondary-700 mb-4">
        <input type="checkbox" checked={!!form.enabled} onChange={(e) => set('enabled')(e.target.checked)} className="mt-0.5" />
        <span>
          <span className="font-medium">Offre ouverte aux clients</span>
          <br />
          Désactivée : aucun lien d’adhésion n’est proposé et la page publique répond « non ouvert ».
        </span>
      </label>
      <div className="grid sm:grid-cols-2 gap-4">
        <Champ label="Année du contrat" erreur={erreurs.annee} hint="Année des échéances proposées.">
          {nombre('annee', { min: 2000, max: 2100 })}
        </Champ>
        <Champ label="Jour de prélèvement" unite="du mois" erreur={erreurs.jour_prelevement} hint="De 1 à 28.">
          {nombre('jour_prelevement', { min: 1, max: 28 })}
        </Champ>
        <Champ label="Délai estimé du premier prélèvement" unite="jours" erreur={erreurs.delai_premier_prelevement_jours}
          hint="Délai entre la signature du mandat et le premier prélèvement.">
          {nombre('delai_premier_prelevement_jours', { min: 0 })}
        </Champ>
        <Champ label="Montant annuel minimum" unite="€" erreur={erreurs.montant_annuel_minimum} hint="En dessous, l’offre n’est pas proposée. 0 : aucun minimum.">
          {nombre('montant_annuel_minimum', { min: 0, step: '0.01' })}
        </Champ>
        <Champ label="Date limite d’adhésion" erreur={erreurs.date_limite_adhesion} hint="Dernier jour où un client peut adhérer, dans l’année du contrat et au plus tard le 10 décembre.">
          <DateInput value={form.date_limite_adhesion || ''} onChange={set('date_limite_adhesion')} libelle="Date limite d’adhésion" />
        </Champ>
      </div>
      <div className="mt-4">
        <label className={LABEL_CLASS} htmlFor="mensualisation-prestations">Ce qui est compris (une ligne par prestation)</label>
        <textarea
          id="mensualisation-prestations" rows={6} value={form.prestations ?? ''}
          onChange={(e) => set('prestations')(e.target.value)} className={INPUT_CLASS}
        />
        {erreurs.prestations
          ? <p className={ERROR_CLASS}>{erreurs.prestations}</p>
          : <p className={HINT_CLASS}>
            Montré au client sur la page de l’offre et dans son contrat. Laissé vide, la liste proposée s’applique :{' '}
            {PRESTATIONS_DEFAUT.join(' ; ')}.
          </p>}
      </div>
    </section>
  );
}

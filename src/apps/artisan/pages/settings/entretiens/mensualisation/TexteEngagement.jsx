// src/apps/artisan/pages/settings/entretiens/mensualisation/TexteEngagement.jsx
// Bloc 3 : texte de l'engagement montré au client et empreint dans l'offre. Seule {{ANNEE}} est remplacée.
import { TEXTE_ENGAGEMENT_DEFAUT } from '@/lib/mensualisation.js';
import { SECTION_TITLE, INPUT_CLASS, LABEL_CLASS, HINT_CLASS, ERROR_CLASS } from './styles';

export default function TexteEngagement({ form, set, erreurs }) {
  return (
    <section>
      <h3 className={SECTION_TITLE}>Texte de l’engagement</h3>
      <label className={LABEL_CLASS} htmlFor="mensualisation-texte">Texte que le client accepte</label>
      <textarea
        id="mensualisation-texte" rows={5} value={form.texte_engagement ?? ''}
        onChange={(e) => set('texte_engagement')(e.target.value)} className={INPUT_CLASS}
      />
      {erreurs.texte_engagement
        ? <p className={ERROR_CLASS}>{erreurs.texte_engagement}</p>
        : <p className={HINT_CLASS}>La variable {'{{ANNEE}}'} est remplacée par l’année du contrat. Toute modification change l’offre montrée aux nouveaux clients.</p>}
      <button type="button" onClick={() => set('texte_engagement')(TEXTE_ENGAGEMENT_DEFAUT)} className="btn-secondary btn-sm mt-2">
        Remettre le texte proposé
      </button>
    </section>
  );
}

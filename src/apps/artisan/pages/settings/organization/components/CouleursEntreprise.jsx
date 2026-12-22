// Les deux couleurs de l'entreprise (réglages `accent_color` et `secondary_color`), seul lieu de saisie : le devis,
// les autres documents, les pages ouvertes aux clients et les e-mails les lisent. Présentation seule, enregistrées
// avec l'onglet Identité ; règles dans src/lib/mailHabillageEcran.js.
import { DEFAUTS_MARQUE } from '@/lib/mailHabillage';
import {
  couleurBandeauUtilisee, formulaireInitial, lisibiliteBandeau, lisibiliteBoutons, PASTILLES_BANDEAU, PASTILLES_BOUTONS,
} from '@/lib/mailHabillageEcran';
import { moduleActif } from '@/lib/modules';
import { AvertissementLisibilite, ChampCouleur } from '../../communication/habillage/elements';

/**
 * @param {{
 *   form: { accent_color: string, secondary_color: string }, erreurs: Record<string, string>,
 *   settings: Record<string, any> | null | undefined, onChange: (cle: string, valeur: string) => void,
 * }} p
 */
export default function CouleursEntreprise({ form, erreurs, settings, onChange }) {
  // L'avertissement ne vaut que pour les e-mails : le devis et les pages publiques adaptent leurs teintes.
  const emails = moduleActif(settings, 'communication');
  const boutons = lisibiliteBoutons(form.accent_color);
  const bandeau = lisibiliteBandeau(form.secondary_color);
  const bandeauUtilise = emails && couleurBandeauUtilisee(formulaireInitial(settings));

  return (
    <div className="grid sm:grid-cols-2 gap-x-6 gap-y-4 items-start">
      <ChampCouleur
        id="couleur-principale"
        libelle="Couleur principale"
        aide="Les traits de vos devis, les boutons de vos e-mails et des pages ouvertes à vos clients."
        valeur={form.accent_color}
        defaut={DEFAUTS_MARQUE.accent}
        pastilles={PASTILLES_BOUTONS}
        erreur={erreurs.accent_color}
        onChange={(v) => onChange('accent_color', v)}
      >
        {emails && !erreurs.accent_color && !boutons.lisible && (
          <AvertissementLisibilite
            texte="Dans vos e-mails, le texte blanc des boutons se lit mal sur cette couleur."
            suggestion={boutons.suggestion}
            onSuggestion={(c) => onChange('accent_color', c)}
          />
        )}
      </ChampCouleur>

      <ChampCouleur
        id="couleur-seconde"
        libelle="Seconde couleur"
        aide="Les titres de vos devis (sans elle, ils prennent la principale) et le bandeau de vos e-mails."
        valeur={form.secondary_color}
        defaut={DEFAUTS_MARQUE.bandeau}
        pastilles={PASTILLES_BANDEAU}
        erreur={erreurs.secondary_color}
        onChange={(v) => onChange('secondary_color', v)}
      >
        {bandeauUtilise && !erreurs.secondary_color && !bandeau.lisible && (
          <AvertissementLisibilite
            texte="Dans vos e-mails, le texte blanc du bandeau et du pied de page se lit mal sur cette couleur."
            suggestion={bandeau.suggestion}
            onSuggestion={(c) => onChange('secondary_color', c)}
          />
        )}
      </ChampCouleur>
    </div>
  );
}

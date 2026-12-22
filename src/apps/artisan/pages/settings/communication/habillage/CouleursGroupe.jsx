/**
 * CouleursGroupe.jsx — « Couleurs » de l'écran Habillage des e-mails
 * ============================================================================
 * Montre les deux couleurs de l'entreprise telles qu'elles servent dans les e-mails. Elles se règlent dans
 * Organisation → Identité, à côté du logo (2026-12-22) : un seul lieu de saisie, ouvert à toute entreprise.
 * Présentation seule : règles dans `src/lib/mailHabillageEcran.js`.
 * ============================================================================
 */
import { Link } from 'react-router-dom';
import { couleurBandeauUtilisee, lisibiliteBandeau, lisibiliteBoutons } from '@/lib/mailHabillageEcran';
import { AvertissementLisibilite, Groupe, HINT_CLASS, LABEL_CLASS, LIEN_CLASS } from './elements';

function Couleur({ libelle, aide, lisibilite, avertissement }) {
  return (
    <div>
      <div className="flex items-center gap-3">
        <span className="h-9 w-9 shrink-0 rounded-md border border-black/10" style={{ background: lisibilite.couleur }} aria-hidden="true" />
        <div className="min-w-0">
          <p className={LABEL_CLASS}>{libelle}</p>
          <p className={HINT_CLASS}>{aide}</p>
        </div>
      </div>
      {!lisibilite.lisible && <AvertissementLisibilite texte={avertissement} />}
    </div>
  );
}

export default function CouleursGroupe({ form, settings }) {
  return (
    <Groupe titre="Couleurs">
      <Couleur
        libelle="Couleur principale"
        aide="Les boutons, les liens et le liseré des encadrés."
        lisibilite={lisibiliteBoutons(settings?.accent_color)}
        avertissement="Le texte blanc des boutons se lit mal sur cette couleur."
      />
      {couleurBandeauUtilisee(form) && (
        <Couleur
          libelle="Seconde couleur"
          aide="La bande sous le logo, et le fond du pied de page si vous le choisissez."
          lisibilite={lisibiliteBandeau(settings?.secondary_color)}
          avertissement="Le texte blanc du bandeau et du pied de page se lit mal sur cette couleur."
        />
      )}
      <p className="text-xs">
        <Link to="/settings/organization?tab=identity" className={LIEN_CLASS}>Changer les couleurs dans Organisation → Identité</Link>
      </p>
    </Groupe>
  );
}

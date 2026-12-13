// src/apps/artisan/pages/settings/MensualisationSettings.jsx
// Settings → Entretiens → Mensualisation (/settings/mensualisation) : connexion GoCardless,
// offre de paiement mensuel du contrat, texte de l'engagement.
import SettingsPage from './SettingsPage';
import MensualisationTab from './entretiens/MensualisationTab';

export default function MensualisationSettings() {
  return (
    <SettingsPage
      title="Mensualisation"
      description="Paiement du contrat d’entretien par prélèvements mensuels : connexion, offre et texte de l’engagement."
    >
      <MensualisationTab />
    </SettingsPage>
  );
}

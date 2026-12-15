/** Statut d'un devis ou d'une facture Pennylane, selon la table de libellés de l'onglet. */
export function StatutPL({ config, status }) {
  const { label, color } = config[status] || {
    label: status || 'Inconnu',
    color: 'bg-secondary-100 text-secondary-600 border border-secondary-200',
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-full ${color}`}>{label}</span>
  );
}

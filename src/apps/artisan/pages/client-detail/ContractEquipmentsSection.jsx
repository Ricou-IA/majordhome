/**
 * ContractEquipmentsSection.jsx — équipements liés au contrat.
 */

import { Loader2, Zap, Flame, Wind, Thermometer, Fan, Wrench } from 'lucide-react';
import { useContractEquipments } from '@hooks/useContracts';
import { useEquipmentReferential } from '@hooks/useEquipmentReferential';
import { libelleEquipement } from '@/lib/equipmentReferential';

const getEquipmentIcon = (type) => {
  const icons = {
    chaudiere_gaz: Flame, chaudiere_fioul: Flame, chaudiere_bois: Flame,
    pac_air_air: Wind, pac_air_eau: Wind, climatisation: Fan,
    vmc: Fan, chauffe_eau_thermo: Thermometer, ballon_ecs: Thermometer,
    poele: Flame,
  };
  return icons[type] || Wrench;
};

export const ContractEquipmentsSection = ({ contractId }) => {
  const { equipments, isLoading } = useContractEquipments(contractId);
  const { index: referentiel } = useEquipmentReferential();
  const getLabel = (eq) => libelleEquipement(eq, referentiel);

  return (
    <div className="pt-6 border-t border-secondary-200">
      <h4 className="text-sm font-semibold text-secondary-900 mb-3 flex items-center gap-2">
        <Zap className="w-4 h-4 text-secondary-500" />
        Équipements sous contrat
      </h4>
      {isLoading ? (
        <div className="flex items-center justify-center py-4">
          <Loader2 className="w-5 h-5 text-primary-600 animate-spin" />
        </div>
      ) : equipments.length === 0 ? (
        <p className="text-sm text-secondary-500 italic py-2">
          Aucun équipement lié à ce contrat. Associez des équipements depuis l&apos;onglet Équipements.
        </p>
      ) : (
        <div className="space-y-2">
          {equipments.map((eq) => {
            const Icon = getEquipmentIcon(referentiel.categoriesById.get(eq.category_id)?.code);
            const typeLabel = getLabel(eq);
            const unitCount = eq.unit_count || 1;
            const pricingType = eq.equipment_type_id ? referentiel.typesById.get(eq.equipment_type_id) : null;
            const unitLabel = pricingType?.unit_label || 'unité';
            const details = [eq.brand, eq.model, eq.serial_number].filter(v => v && v !== 'À renseigner');
            return (
              <div key={eq.id} className="flex items-center gap-3 px-3 py-2.5 bg-secondary-50 rounded-lg">
                <Icon className="w-4 h-4 text-secondary-500 flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <span className="text-sm font-medium text-secondary-900">{typeLabel}</span>
                  {unitCount > 1 && (
                    <span className="inline-flex items-center ml-1.5 px-1.5 py-0.5 text-xs font-semibold rounded-full bg-indigo-100 text-indigo-700">
                      {unitCount} {unitLabel}{unitCount > 1 ? 's' : ''}
                    </span>
                  )}
                  {details.length > 0 && (
                    <span className="text-sm text-secondary-500 ml-2">
                      — {details.join(' · ')}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

/**
 * useDevisTypes — devis types de l'organisation proposés dans la fenêtre de saisie d'un devis (sorti de
 * CreateDevisModal, 2026-12-04). `ajouter` y range un devis type tout juste enregistré, sans relire la liste.
 */

import { useCallback, useEffect, useState } from 'react';
import { devisService } from '@services/devis.service';

export function useDevisTypes(orgId) {
  const [devisTypes, setDevisTypes] = useState([]);
  useEffect(() => {
    if (!orgId) return;
    devisService.getTemplates(orgId).then(({ data }) => setDevisTypes(data || []));
  }, [orgId]);
  const ajouter = useCallback((t) => {
    if (t) setDevisTypes((prev) => [...prev, t].sort((a, b) => a.name.localeCompare(b.name, 'fr')));
  }, []);
  return { devisTypes, ajouter };
}

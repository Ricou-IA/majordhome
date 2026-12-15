// Mon activité → « Métiers » : une ligne par métier, deux colonnes à cocher (règles : src/lib/activite/metiers.js).
//   « Projets et devis » : type de projet proposé dans les leads et « Nouveau devis » (settings.devis.familles).
//   « Parc client » : catégorie et type d'équipement recensés chez le client et entretenus.
// Chaque coche s'enregistre aussitôt. Décocher désactive, ne supprime jamais.
// Un métier absent de la liste s'ajoute d'un nom, en bas : codes, catégorie et type se créent seuls.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Loader2, Plus } from 'lucide-react';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { buildDevisConfig, outilDeFamille, validerDevisConfig } from '@/lib/devisConfig.js';
import { moduleActif } from '@/lib/modules';
import { METIERS, avecFamille, etatMetier, metierLibre, metiersAjoutes, planMiseAuParc, planRetraitDuParc } from '@/lib/activite/metiers';
import { depuisConfig, patchFamilles, versSettings } from '../devis/famillesSettings';

const GROUPES = [
  { key: 'pose', titre: 'Installation' },
  { key: 'hors_pose', titre: 'Hors installation' },
  { key: 'ajoute', titre: 'Vos autres métiers' },
];
const NOUVEAU = { nom: '', projet: false, parc: true };
const CASE = 'w-4 h-4 rounded border-secondary-300 text-primary-600 focus:ring-primary-500 cursor-pointer';

function Coche({ valeur, enCours, onChange, libelle }) {
  if (valeur === null) return <span className="text-secondary-300" aria-hidden="true">—</span>;
  if (enCours) return <Loader2 className="w-4 h-4 mx-auto text-primary-600 animate-spin" aria-label="Enregistrement" />;
  return (
    <input
      type="checkbox"
      checked={valeur}
      onChange={(e) => onChange(e.target.checked)}
      aria-label={libelle}
      className={CASE}
    />
  );
}

export default function MetiersGrid({ admin }) {
  const { settings, save } = useOrgSettings();
  const [enCours, setEnCours] = useState(null); // `${metier}:projet|parc`, ou 'nouveau'
  const [nouveau, setNouveau] = useState(NOUVEAU);

  const config = useMemo(() => buildDevisConfig(settings), [settings]);
  const referentiel = { familles: config.familles, categories: admin.categories, types: admin.equipmentTypes };
  const lignes = [...METIERS, ...metiersAjoutes(referentiel)];
  const entretiensOuvert = moduleActif(settings, 'entretiens');

  const ecrireProjet = async (metier, actif) => {
    const familles = avecFamille(depuisConfig(config), metier, actif);
    const validation = validerDevisConfig({ familles: versSettings(familles), document: config.document });
    if (!validation.ok) throw new Error(validation.erreurs[0]);
    await save(patchFamilles(settings, familles));
  };

  const ecrireParc = async (metier, actif) => {
    if (actif) {
      const plan = planMiseAuParc(metier, referentiel);
      let categoryId = plan.categorie.id;
      if (plan.categorie.action === 'creer') categoryId = (await admin.createCategory.mutateAsync(plan.categorie.payload)).id;
      if (plan.categorie.action === 'reactiver') await admin.updateCategory.mutateAsync({ id: plan.categorie.id, payload: { is_active: true } });
      if (plan.categorieDuType) await admin.updateCategory.mutateAsync({ id: plan.categorieDuType, payload: { is_active: true } });
      if (plan.type.action === 'creer') await admin.createEquipmentType.mutateAsync({ ...plan.type.payload, category_id: plan.type.payload.category_id || categoryId });
      if (plan.type.action === 'reactiver') await admin.updateEquipmentType.mutateAsync({ id: plan.type.id, payload: { is_active: true } });
    } else {
      const plan = planRetraitDuParc(metier, referentiel);
      for (const id of plan.types) await admin.updateEquipmentType.mutateAsync({ id, payload: { is_active: false } });
      for (const id of plan.categories) await admin.updateCategory.mutateAsync({ id, payload: { is_active: false } });
    }
  };

  // Une étape a pu passer avant l'échec : la grille relit le référentiel et montre l'état réel.
  const basculer = async (cle, ecrire) => {
    setEnCours(cle);
    try { await ecrire(); return true; } catch (err) {
      toast.error(err.message || "Erreur lors de l'enregistrement");
      return false;
    } finally { setEnCours(null); }
  };

  const ajouter = async () => {
    if (enCours) return;
    const { metier, erreur } = metierLibre(nouveau.nom, referentiel);
    if (erreur) { toast.error(erreur); return; }
    if (!nouveau.projet && !nouveau.parc) { toast.error('Cochez au moins une colonne'); return; }
    const fait = await basculer('nouveau', async () => {
      if (nouveau.parc) await ecrireParc(metier, true);
      if (nouveau.projet) await ecrireProjet(metier, true);
    });
    if (fait) { toast.success(`« ${metier.label} » ajouté`); setNouveau(NOUVEAU); }
  };

  return (
    <div className="card max-w-3xl space-y-5">
      <p className="text-sm text-secondary-600">
        Cochez ce que vous faites. <strong className="font-medium text-secondary-800">Projets et devis</strong> : le type
        est proposé dans les leads et les devis. <strong className="font-medium text-secondary-800">Parc client</strong> : vous
        recensez cet équipement chez vos clients et vous l&apos;entretenez. Chaque coche s&apos;enregistre aussitôt ; décocher
        masque sans rien effacer.
      </p>

      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-secondary-200 text-left text-secondary-500">
            <th className="py-2 pr-3 font-medium">Métier</th>
            <th className="py-2 px-3 font-medium text-center w-36">Projets et devis</th>
            <th className="py-2 pl-3 font-medium text-center w-36">Parc client</th>
          </tr>
        </thead>
        {GROUPES.map((g) => (
          <tbody key={g.key}>
            <tr>
              <th colSpan={3} className="pt-4 pb-1 text-left text-xs font-semibold uppercase tracking-wide text-secondary-500">{g.titre}</th>
            </tr>
            {lignes.filter((m) => m.groupe === g.key).map((m) => {
              const etat = etatMetier(m, referentiel);
              const outil = m.famille ? outilDeFamille(m.famille) : null;
              return (
                <tr key={m.key} className="border-t border-secondary-100">
                  <td className="py-2.5 pr-3">
                    <span className="text-secondary-900">{m.label}</span>
                    {g.key === 'ajoute' && m.categorie && m.categorie.label !== m.label && (
                      <span className="block text-xs text-secondary-500">Catégorie {m.categorie.label}</span>
                    )}
                    {outil && (
                      <span className="block text-xs text-secondary-500">
                        {outil.libelle}{outil.module && !moduleActif(settings, outil.module) ? ' : avec le module correspondant' : ''}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <Coche valeur={etat.projet} enCours={enCours === `${m.key}:projet`} libelle={`${m.label} : projets et devis`}
                      onChange={(v) => basculer(`${m.key}:projet`, () => ecrireProjet(m, v))} />
                  </td>
                  <td className="py-2.5 pl-3 text-center">
                    <Coche valeur={etat.parc} enCours={enCours === `${m.key}:parc`} libelle={`${m.label} : parc client`}
                      onChange={(v) => basculer(`${m.key}:parc`, () => ecrireParc(m, v))} />
                  </td>
                </tr>
              );
            })}
            {g.key === 'ajoute' && (
              <tr className="border-t border-secondary-100">
                <td className="py-2.5 pr-3">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={nouveau.nom}
                      onChange={(e) => setNouveau((n) => ({ ...n, nom: e.target.value }))}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); ajouter(); } }}
                      placeholder="Ajouter un métier, ex. Cheminée ouverte"
                      aria-label="Nom du métier à ajouter"
                      maxLength={60}
                      className="h-[38px] w-full max-w-xs rounded-lg border border-secondary-300 bg-white px-3 text-sm outline-none focus-visible:border-primary-600 focus-visible:shadow-ring"
                    />
                    <button type="button" onClick={ajouter} disabled={!nouveau.nom.trim() || Boolean(enCours)} className="btn-secondary shrink-0">
                      {enCours === 'nouveau' ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Plus className="w-4 h-4 mr-1" />}
                      Ajouter
                    </button>
                  </div>
                </td>
                <td className="py-2.5 px-3 text-center">
                  <input type="checkbox" checked={nouveau.projet} onChange={(e) => setNouveau((n) => ({ ...n, projet: e.target.checked }))}
                    aria-label="Nouveau métier : projets et devis" className={CASE} />
                </td>
                <td className="py-2.5 pl-3 text-center">
                  <input type="checkbox" checked={nouveau.parc} onChange={(e) => setNouveau((n) => ({ ...n, parc: e.target.checked }))}
                    aria-label="Nouveau métier : parc client" className={CASE} />
                </td>
              </tr>
            )}
          </tbody>
        ))}
      </table>

      <p className="text-xs text-secondary-500">
        Un métier ajouté part avec le certificat générique et une TVA de 10 % : ils se règlent dans l&apos;onglet Catégories d&apos;équipement.
      </p>

      {entretiensOuvert && (
        <p className="text-xs text-secondary-500">
          Durée et prix d&apos;entretien de chaque équipement : <Link to="/settings/pricing" className="text-primary-700 hover:underline">Tarification</Link>.
        </p>
      )}
    </div>
  );
}

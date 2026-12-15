// Mon activité → « Métiers » : une ligne par métier, deux colonnes à cocher (règles : src/lib/activite/metiers.js).
//   « Projets et devis » : type de projet proposé dans les leads et « Nouveau devis » (settings.devis.familles).
//   « Parc client » : catégorie et type d'équipement recensés chez le client et entretenus.
// Chaque coche s'enregistre aussitôt. Décocher désactive, ne supprime jamais.
// Un métier absent de la liste s'ajoute par le bouton « + Métier » (un nom, deux coches ; ses lignes viennent en tête) : codes, catégorie et type se créent seuls.
// Seuls les métiers ajoutés se renomment et se suppriment ; un métier utilisé se décoche, il ne se supprime pas.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { buildDevisConfig, outilDeFamille, validerDevisConfig } from '@/lib/devisConfig.js';
import { moduleActif } from '@/lib/modules';
import {
  METIERS, avecFamille, elementsDuMetier, etatMetier, metierLibre, metiersAjoutes, nomDuMetier, planMiseAuParc, planRetraitDuParc,
} from '@/lib/activite/metiers';
import { depuisConfig, patchFamilles, versSettings } from '../devis/famillesSettings';
import { metiersService } from '@services/metiers.service';
import { ActionButtons, ToolbarHeader } from '../pricing/ui';
import MetierModal from './MetierModal';

const GROUPES = [
  { key: 'ajoute', titre: 'Vos métiers ajoutés' },
  { key: 'pose', titre: 'Installation' },
  { key: 'hors_pose', titre: 'Hors installation' },
];
const estUtilise = (err) => err?.code === '23503' || /foreign key/i.test(err?.message || '');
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
  const [enCours, setEnCours] = useState(null); // `${metier}:projet|parc`, ou 'fenetre'
  const [fenetre, setFenetre] = useState(null); // { metier } : métier à renommer, ou null dedans pour en créer un

  const config = useMemo(() => buildDevisConfig(settings), [settings]);
  const referentiel = { familles: config.familles, categories: admin.categories, types: admin.equipmentTypes };
  const lignes = [...METIERS, ...metiersAjoutes(referentiel)];
  const entretiensOuvert = moduleActif(settings, 'entretiens');

  // Vérifiées AVANT toute écriture : rend la fonction qui enregistre.
  const preparerFamilles = (familles) => {
    const validation = validerDevisConfig({ familles: versSettings(familles), document: config.document });
    if (!validation.ok) throw new Error(validation.erreurs[0]);
    return () => save(patchFamilles(settings, familles));
  };

  const ecrireProjet = (metier, actif) => preparerFamilles(avecFamille(depuisConfig(config), metier, actif))();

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

  const ajouter = async ({ nom, projet, parc }) => {
    const { metier, erreur } = metierLibre(nom, referentiel);
    if (erreur) { toast.error(erreur); return; }
    if (!projet && !parc) { toast.error('Cochez au moins une colonne'); return; }
    const fait = await basculer('fenetre', async () => {
      if (parc) await ecrireParc(metier, true);
      if (projet) await ecrireProjet(metier, true);
    });
    if (fait) { toast.success(`« ${metier.label} » ajouté`); setFenetre(null); }
  };

  const renommer = async (metier, nom) => {
    const { label, erreur } = nomDuMetier(metier, nom, referentiel);
    if (erreur) { toast.error(erreur); return; }
    const { typeId, categorieId, famille } = elementsDuMetier(metier, referentiel);
    const fait = await basculer('fenetre', async () => {
      const enregistrer = famille
        ? preparerFamilles(depuisConfig(config).map((f) => (f.key === famille ? { ...f, label } : f))) : null;
      if (categorieId) await admin.updateCategory.mutateAsync({ id: categorieId, payload: { label } });
      if (typeId) await admin.updateEquipmentType.mutateAsync({ id: typeId, payload: { label } });
      if (enregistrer) await enregistrer();
    });
    if (fait) { toast.success('Métier renommé'); setFenetre(null); }
  };

  const supprimer = async (metier) => {
    const { typeId, categorieId, famille } = elementsDuMetier(metier, referentiel);
    try {
      const enregistrer = famille ? preparerFamilles(depuisConfig(config).filter((f) => f.key !== famille)) : null;
      if (famille) {
        const { data: leads, error } = await metiersService.compterLeads(admin.orgId, famille);
        if (error) throw error;
        if (leads > 0) { toast.error(`« ${metier.label} » est utilisé par ${leads} lead${leads > 1 ? 's' : ''} : décochez-le plutôt`); return; }
      }
      // Le type d'abord : la base refuse s'il est porté par un appareil, un lead ou un contrat, et rien n'a bougé.
      if (typeId) await admin.deleteEquipmentType.mutateAsync(typeId);
      if (enregistrer) await enregistrer();
      if (categorieId) {
        try { await admin.deleteCategory.mutateAsync(categorieId); } catch (err) {
          // Des appareils sans type la portent encore : on la masque.
          if (!estUtilise(err)) throw err;
          await admin.updateCategory.mutateAsync({ id: categorieId, payload: { is_active: false } });
        }
      }
      toast.success(`« ${metier.label} » supprimé`);
    } catch (err) {
      toast.error(estUtilise(err) ? `« ${metier.label} » est utilisé chez vos clients : décochez-le plutôt` : (err.message || 'Erreur'));
    }
  };

  return (
    <div className="card max-w-3xl space-y-5">
      <ToolbarHeader
        title="Métiers actifs"
        count={lignes.filter((m) => { const e = etatMetier(m, referentiel); return e.projet || e.parc; }).length}
        addLabel="Métier"
        onAdd={() => setFenetre({ metier: null })}
      />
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
            <th className="py-2 px-3 font-medium text-center w-36">Parc client</th>
            <th className="w-20"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        {GROUPES.filter((g) => lignes.some((m) => m.groupe === g.key)).map((g) => (
          <tbody key={g.key}>
            <tr>
              <th colSpan={4} className="pt-4 pb-1 text-left text-xs font-semibold uppercase tracking-wide text-secondary-500">{g.titre}</th>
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
                      onChange={(v) => basculer(`${m.key}:projet`, async () => ecrireProjet(m, v))} />
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <Coche valeur={etat.parc} enCours={enCours === `${m.key}:parc`} libelle={`${m.label} : parc client`}
                      onChange={(v) => basculer(`${m.key}:parc`, () => ecrireParc(m, v))} />
                  </td>
                  <td className="py-2.5">
                    {g.key === 'ajoute' && (
                      <ActionButtons onEdit={() => setFenetre({ metier: m })} onDelete={() => supprimer(m)} nom={m.label} />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>

      {entretiensOuvert && (
        <p className="text-xs text-secondary-500">
          Durée et prix d&apos;entretien de chaque équipement : <Link to="/settings/pricing" className="text-primary-700 hover:underline">Tarification</Link>.
        </p>
      )}

      {fenetre && (
        <MetierModal
          metier={fenetre.metier}
          enCours={enCours === 'fenetre'}
          onClose={() => setFenetre(null)}
          onValider={(saisie) => (fenetre.metier ? renommer(fenetre.metier, saisie.nom) : ajouter(saisie))}
        />
      )}
    </div>
  );
}

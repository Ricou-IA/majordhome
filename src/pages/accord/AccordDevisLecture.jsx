/**
 * AccordDevisLecture — le devis tel que le client l'a reçu (photo prise à l'envoi) : objet,
 * chapitres et lignes, totaux, commentaire, conditions. Affichage seul : toutes les chaînes
 * arrivent déjà mises en forme (même modèle que le PDF).
 */
import { Download } from 'lucide-react';
import { PageBoutonSecondaire, PageFiche } from '../public/pageUi';

function Paragraphes({ lignes }) {
  if (!lignes?.length) return null;
  return <p className="max-w-prose whitespace-pre-line text-base leading-relaxed text-secondary-700">{lignes.join('\n')}</p>;
}

function Ligne({ ligne, colonnes, prixMasques }) {
  const detailPrix = !prixMasques && colonnes.prix_unitaire && ligne.prix_unitaire;
  return (
    <li className="py-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-base font-semibold">{ligne.designation}</p>
          {colonnes.reference && ligne.reference && <p className="text-sm text-secondary-600">Réf. {ligne.reference}</p>}
        </div>
        {!prixMasques && ligne.total && <p className="shrink-0 text-base font-medium tabular-nums">{ligne.total}</p>}
      </div>
      <p className="mt-0.5 text-sm text-secondary-600 tabular-nums">
        {[ligne.quantite, ligne.unite].filter(Boolean).join(' ')}
        {detailPrix ? ` × ${ligne.prix_unitaire}` : ''}
        {!prixMasques && ligne.remise ? ` − ${ligne.remise}` : ''}
        {colonnes.tva && ligne.tva ? ` · TVA ${ligne.tva}` : ''}
      </p>
      {ligne.description && <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-secondary-700">{ligne.description}</p>}
      {ligne.caracteristiques?.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-secondary-600 marker:text-secondary-400">
          {ligne.caracteristiques.map((c) => <li key={c}>{c}</li>)}
        </ul>
      )}
    </li>
  );
}

/**
 * @param {{ photo: object, pdfUrl?: string | null }} props
 */
export default function AccordDevisLecture({ photo, pdfUrl }) {
  const { tableau, totaux } = photo;
  return (
    <div className="space-y-8">
      <PageFiche
        titre={photo.objet || undefined}
        lignes={[
          { libelle: 'Devis', valeur: [photo.entete.numero, photo.entete.date].filter(Boolean).join(' · ') },
          { libelle: 'Pour', valeur: [photo.client.nom, photo.client.adresse].filter(Boolean).join('\n'), multiligne: true },
        ]}
      />

      <Paragraphes lignes={photo.intro} />

      {tableau.chapitres.map((chapitre, i) => (
        <section key={`${i}-${chapitre.titre}`} className="rounded-2xl border border-secondary-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-lg font-semibold leading-snug">{chapitre.titre || 'Détail'}</h2>
            <p className="shrink-0 text-base font-semibold tabular-nums">{chapitre.sous_total}</p>
          </div>
          {chapitre.lignes.length > 0 && (
            <ul className="mt-2 divide-y divide-secondary-100">
              {chapitre.lignes.map((ligne, j) => (
                <Ligne key={`${j}-${ligne.designation}`} ligne={ligne} colonnes={tableau.colonnes} prixMasques={chapitre.prix_masques} />
              ))}
            </ul>
          )}
        </section>
      ))}

      <section className="rounded-2xl bg-secondary-100 p-5 sm:p-6" aria-label="Totaux">
        <dl className="space-y-2">
          {totaux.map((t) => (
            <div key={t.libelle} className={`flex items-baseline justify-between gap-4 ${t.gras ? 'text-lg font-semibold' : 'text-base text-secondary-700'}`}>
              <dt>{t.libelle}</dt>
              <dd className="tabular-nums">{t.valeur}</dd>
            </div>
          ))}
        </dl>
      </section>

      <Paragraphes lignes={photo.acompte} />

      {photo.commentaire.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">Commentaire</h2>
          <Paragraphes lignes={photo.commentaire} />
        </section>
      )}

      {(photo.conditions.lignes.length > 0 || photo.validite) && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">{photo.conditions.titre || 'Conditions'}</h2>
          {photo.validite && <p className="text-base text-secondary-700">{photo.validite}</p>}
          <Paragraphes lignes={photo.conditions.lignes} />
          <Paragraphes lignes={photo.mention_speciale} />
        </section>
      )}

      {pdfUrl && (
        <PageBoutonSecondaire icone={Download} onClick={() => window.open(pdfUrl, '_blank', 'noopener')}>
          Télécharger le devis (PDF)
        </PageBoutonSecondaire>
      )}
    </div>
  );
}

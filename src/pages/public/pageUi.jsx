/**
 * pageUi.jsx — habillage commun des pages ouvertes au client sans compte (/pv/:token,
 * /rdv/:token) : coque (en-tête, pied, teintes de l'entreprise), titre, étape numérotée,
 * fiche, pastille de confirmation, boutons, alerte, écran de message, attente.
 * Aucune règle ici : les teintes viennent de `teintesDeMarque` (src/lib/pagePublique.js),
 * posées en variables CSS sur la coque et lues par les classes `[color:var(--marque…)]`.
 */
import { AlertTriangle, Check, ChevronDown, Loader2, Phone } from 'lucide-react';
import { teintesDeMarque } from '@/lib/pagePublique';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary-900 focus-visible:ring-offset-2';

/**
 * Coque de la page : bandeau à la couleur de l'entreprise, en-tête, contenu, pied.
 * `attente` : le nom n'est pas encore connu, l'en-tête montre une silhouette.
 */
export function PageCoque({ nom, logo, couleur, telephone, attente = false, children }) {
  const t = teintesDeMarque(couleur);
  return (
    <div
      className="min-h-screen bg-secondary-50 text-secondary-900 antialiased"
      style={{ '--marque': t.accent, '--marque-texte': t.surAccent, '--marque-doux': t.doux }}
    >
      <div className="h-1 bg-[color:var(--marque)]" aria-hidden="true" />
      <header className="border-b border-secondary-200 bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4 sm:px-8">
          {attente ? (
            <div className="h-5 w-40 rounded bg-secondary-100" aria-hidden="true" />
          ) : (
            <div className="flex min-w-0 items-center gap-3">
              {logo && <img src={logo} alt="" className="h-9 w-auto max-w-[120px] shrink-0 object-contain" />}
              <p className="truncate text-base font-semibold">{nom}</p>
            </div>
          )}
          {telephone && (
            <a
              href={`tel:${telephone.replace(/\s/g, '')}`}
              aria-label={`Appeler ${nom} au ${telephone}`}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-full border border-secondary-200 px-4 text-sm font-medium text-secondary-800 hover:bg-secondary-50 ${FOCUS}`}
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              <span className="sm:hidden">Appeler</span>
              <span className="hidden sm:inline">{telephone}</span>
            </a>
          )}
        </div>
      </header>

      {/* Large sur ordinateur : les blocs se rangent en colonnes, les textes gardent une ligne lisible. */}
      <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:px-8 sm:pt-10">
        {children}
        {telephone && (
          <footer className="mt-12 border-t border-secondary-200 pt-6 text-center text-sm text-secondary-600">
            Une question ? Appelez-nous au{' '}
            <a href={`tel:${telephone.replace(/\s/g, '')}`} className="font-medium text-secondary-900 underline underline-offset-2">
              {telephone}
            </a>
            .
          </footer>
        )}
      </main>
    </div>
  );
}

/** Titre de page : surtitre discret, titre, phrase d'accueil. */
export function PageTitre({ surtitre, titre, children }) {
  return (
    <div className="space-y-3">
      {surtitre && <p className="text-sm font-medium text-secondary-600">{surtitre}</p>}
      <h1 className="text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">{titre}</h1>
      {children && <p className="max-w-prose text-base leading-relaxed text-secondary-700">{children}</p>}
    </div>
  );
}

/** Étape numérotée du procès-verbal. */
export function PageEtape({ numero, titre, aide, children }) {
  return (
    <section className="space-y-4">
      <div className="space-y-1.5">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[color:var(--marque)] text-sm font-semibold text-[color:var(--marque-texte)]"
          >
            {numero}
          </span>
          <h2 className="text-lg font-semibold leading-snug">{titre}</h2>
        </div>
        {aide && <p className="max-w-prose text-sm leading-relaxed text-secondary-600">{aide}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * Fiche : un titre facultatif puis des lignes « libellé / valeur », avec ou sans icône.
 * @param {{ titre?: string, lignes: { icone?: Function, libelle?: string, valeur: string, multiligne?: boolean }[] }} props
 */
export function PageFiche({ titre, lignes }) {
  const visibles = lignes.filter((l) => l && l.valeur);
  if (!titre && visibles.length === 0) return null;
  return (
    <div className="rounded-2xl border border-secondary-200 bg-white p-5 shadow-sm sm:p-6">
      {titre && <p className="text-lg font-semibold leading-snug">{titre}</p>}
      {visibles.length > 0 && (
        <dl className={`space-y-4 sm:grid sm:grid-cols-2 sm:gap-x-8 sm:gap-y-4 sm:space-y-0 lg:grid-cols-3 ${titre ? 'mt-4 border-t border-secondary-100 pt-4' : ''}`}>
          {visibles.map((l, i) => {
            const Icone = l.icone;
            return (
              <div key={`${i}-${l.libelle || l.valeur}`} className={`flex items-start gap-3 ${l.multiligne ? 'sm:col-span-2 lg:col-span-3' : ''}`}>
                {Icone && <Icone className="mt-0.5 h-5 w-5 shrink-0 text-secondary-400" aria-hidden="true" />}
                <div className="min-w-0">
                  {l.libelle && <dt className="text-sm text-secondary-600">{l.libelle}</dt>}
                  <dd className={`text-base ${l.multiligne ? 'whitespace-pre-line' : 'font-medium'}`}>{l.valeur}</dd>
                </div>
              </div>
            );
          })}
        </dl>
      )}
    </div>
  );
}

/** Bouton principal, à la couleur de l'entreprise. */
export function PageBouton({ attente = false, libelleAttente = 'Enregistrement…', icone: Icone, children, ...props }) {
  return (
    <button
      type="button"
      disabled={attente}
      {...props}
      className={`inline-flex min-h-[56px] w-full items-center sm:w-auto sm:min-w-[20rem] justify-center gap-2 rounded-xl py-3 bg-[color:var(--marque)] px-5 text-base font-semibold text-[color:var(--marque-texte)] shadow-sm transition hover:brightness-95 active:brightness-90 disabled:opacity-60 ${FOCUS}`}
    >
      {attente
        ? <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        : Icone && <Icone className="h-5 w-5" aria-hidden="true" />}
      {attente ? libelleAttente : children}
    </button>
  );
}

/** Bouton secondaire : contour, fond blanc. */
export function PageBoutonSecondaire({ attente = false, icone: Icone, children, ...props }) {
  return (
    <button
      type="button"
      disabled={attente}
      {...props}
      className={`inline-flex min-h-[52px] w-full items-center sm:w-auto sm:min-w-[16rem] justify-center gap-2 rounded-xl py-3 border border-secondary-300 bg-white px-5 text-base font-medium text-secondary-900 transition-colors hover:bg-secondary-100 disabled:opacity-60 ${FOCUS}`}
    >
      {attente
        ? <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        : Icone && <Icone className="h-5 w-5" aria-hidden="true" />}
      {children}
    </button>
  );
}

/** Refus ou avertissement : icône et texte, jamais la couleur seule. */
export function PageAlerte({ children }) {
  return (
    <p className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-base text-amber-950" role="alert">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

/** Écran de message (lien indisponible, PV pas encore prêt, signature enregistrée). */
export function PageMessage({ icone: Icone, titre, children, action }) {
  return (
    <section className="max-w-2xl rounded-2xl border border-secondary-200 bg-white p-6 shadow-sm sm:p-8">
      {Icone && (
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary-100 text-secondary-700">
          <Icone className="h-6 w-6" aria-hidden="true" />
        </span>
      )}
      <h1 className="mt-5 text-xl font-semibold leading-snug">{titre}</h1>
      {children && <p className="mt-2 text-base leading-relaxed text-secondary-700">{children}</p>}
      {action && <div className="mt-6">{action}</div>}
    </section>
  );
}

/** Pastille de confirmation, à la couleur de l'entreprise. */
export function PageCoche() {
  return (
    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[color:var(--marque)] text-[color:var(--marque-texte)]">
      <Check className="h-6 w-6" strokeWidth={3} aria-hidden="true" />
    </span>
  );
}

/**
 * Montant mis en avant, sur un fond teinté de la couleur de l'entreprise (teinte douce : le texte reste sombre,
 * lisible quelle que soit la couleur). « 15,83 € par mois » : le montant en grand, la suite plus petite.
 */
export function PageMontant({ titre, sousTitre }) {
  const [, montant = titre, suite = ''] = /^(.*?€)\s*(.*)$/.exec(String(titre ?? '')) || [];
  return (
    <div className="rounded-2xl bg-[color:var(--marque-doux)] px-5 py-6 ring-1 ring-inset ring-secondary-900/5 sm:px-8 sm:py-7">
      <p className="flex flex-wrap items-baseline gap-x-2 text-secondary-950">
        <span className="text-4xl font-semibold tracking-tight tabular-nums sm:text-5xl">{montant}</span>
        {suite && <span className="text-lg font-medium text-secondary-800">{suite}</span>}
      </p>
      {sousTitre && (
        <p className="mt-2 text-base text-secondary-700">
          {/* « 190,00 € par an · 12 prélèvements · sans frais » : la ligne ne se coupe qu'entre deux parties. */}
          {String(sousTitre).split(' · ').map((partie, i, parties) => (
            <span key={`${i}-${partie}`}>
              <span className="whitespace-nowrap">{i < parties.length - 1 ? `${partie} ·` : partie}</span>
              {i < parties.length - 1 && ' '}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

/**
 * Bloc à titre : carte blanche, titre, puis son contenu (même habillage que la fiche à titre).
 * `pied` : une phrase discrète sous le contenu.
 */
export function PageSection({ titre, pied, children }) {
  return (
    <section className="rounded-2xl border border-secondary-200 bg-white p-5 shadow-sm sm:p-6">
      <h2 className="text-lg font-semibold leading-snug">{titre}</h2>
      <div className="mt-4 border-t border-secondary-100 pt-4">{children}</div>
      {pied && <p className="mt-4 max-w-prose text-sm leading-relaxed text-secondary-600">{pied}</p>}
    </section>
  );
}

/** Liste cochée (« Ce qui est compris ») : une pastille à la couleur de l'entreprise devant chaque ligne. */
export function PageListeCochee({ lignes }) {
  const visibles = (lignes || []).filter(Boolean);
  if (visibles.length === 0) return null;
  return (
    <ul className="space-y-3">
      {visibles.map((l, i) => (
        <li key={`${i}-${l}`} className="flex items-start gap-3 text-base leading-relaxed">
          <span
            aria-hidden="true"
            className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[color:var(--marque)] text-[color:var(--marque-texte)]"
          >
            <Check className="h-3 w-3" strokeWidth={3} />
          </span>
          <span className="min-w-0">{l}</span>
        </li>
      ))}
    </ul>
  );
}

/** Étapes numérotées (« Et maintenant ») : liste ordonnée, numéros à la couleur de l'entreprise. */
export function PageEtapesNumerotees({ lignes }) {
  const visibles = (lignes || []).filter(Boolean);
  if (visibles.length === 0) return null;
  return (
    <ol className="space-y-4">
      {visibles.map((l, i) => (
        <li key={`${i}-${l}`} className="flex items-start gap-3 text-base leading-relaxed">
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[color:var(--marque)] text-sm font-semibold text-[color:var(--marque-texte)]"
          >
            {i + 1}
          </span>
          <span className="min-w-0 pt-0.5">{l}</span>
        </li>
      ))}
    </ol>
  );
}

/**
 * Lignes « libellé … valeur » séparées d'un filet (échéancier). `note` : une précision sous la valeur (état).
 * @param {{ lignes: { libelle: string, valeur: string, note?: string }[] }} props
 */
export function PageReleve({ lignes }) {
  const visibles = (lignes || []).filter((l) => l && l.valeur);
  if (visibles.length === 0) return null;
  return (
    <dl className="divide-y divide-secondary-100">
      {visibles.map((l, i) => (
        <div key={`${i}-${l.libelle}`} className="flex items-baseline justify-between gap-4 py-3 first:pt-0 last:pb-0">
          <dt className="min-w-0 flex-1 text-base text-secondary-700">{l.libelle}</dt>
          <dd className="min-w-0 max-w-[60%] break-words text-right">
            <span className="block text-base font-medium tabular-nums">{l.valeur}</span>
            {l.note && <span className="block text-sm text-secondary-600">{l.note}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Contenu replié derrière un libellé (élément natif : clavier et lecteur d'écran compris). */
export function PageDepliable({ libelle, ouvert = false, children }) {
  return (
    <details className="group" open={ouvert || undefined}>
      <summary
        className={`-mx-1.5 inline-flex min-h-[44px] cursor-pointer list-none items-center gap-2 rounded-lg px-1.5 text-base font-medium text-secondary-900 underline underline-offset-4 hover:text-secondary-700 [&::-webkit-details-marker]:hidden ${FOCUS}`}
      >
        <ChevronDown className="h-5 w-5 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
        {libelle}
      </summary>
      <div className="pt-3">{children}</div>
    </details>
  );
}

/**
 * Attente du premier chargement : la silhouette de la page, pas un texte seul.
 * `children` : une phrase visible quand l'attente peut durer (calcul des disponibilités).
 */
export function PageAttente({ libelle = 'Chargement', children }) {
  return (
    <div className="space-y-8" role="status" aria-label={libelle}>
      {children && <p className="text-base text-secondary-600">{children}</p>}
      <div className="animate-pulse space-y-8 motion-reduce:animate-none" aria-hidden="true">
        <div className="space-y-3">
          <div className="h-4 w-36 rounded bg-secondary-200" />
          <div className="h-8 w-4/5 rounded bg-secondary-200" />
          <div className="h-4 w-full rounded bg-secondary-200" />
          <div className="h-4 w-2/3 rounded bg-secondary-200" />
        </div>
        <div className="h-44 rounded-2xl border border-secondary-200 bg-white" />
        <div className="h-32 rounded-2xl border border-secondary-200 bg-white" />
      </div>
    </div>
  );
}

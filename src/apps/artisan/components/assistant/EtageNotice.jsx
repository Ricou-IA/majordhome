/**
 * EtageNotice.jsx — Étage « Demander à la notice » de la fenêtre « Trouver la pièce ou la panne »
 * ============================================================================
 * Selon l'état de l'appareil (edge `ia-notice`, action `etat`) : préparer la notice (une seule fois, progression
 * affichée), poser la question (prix annoncé), crédits épuisés, ou notice impossible (sans modèle, sans document,
 * illisible : la fenêtre propose de choisir le modèle). Réponse affichée par ReponseNotice, page citée ouverte dans
 * LecteurEnLigne, historique des questions de l'appareil (une réponse gardée se rouvre sans repayer).
 * Toutes les décisions : src/lib/ia/fenetrePieces.js.
 * ============================================================================
 */

import { useRef } from 'react';
import { toast } from 'sonner';
import { BookOpen, Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LignesSquelette } from '@/components/ui/squelette';
import { usePreparerNotice, useDemanderNotice } from '@hooks/useIaNotice';
import { useEquipmentModelDocuments } from '@hooks/useEquipmentDocuments';
import { messageIa } from '@/lib/ia/codes';
import {
  actionNotice, libelleProgression, messageEpuise, messageErreurNotice, prixQuestion, refusDemande, libelleAttente,
} from '@/lib/ia/fenetrePieces';
import { formatDateTimeFR } from '@/lib/utils';
import LecteurEnLigne from '../equipements/LecteurEnLigne';
import ReponseNotice from './ReponseNotice';

function Historique({ questions, courante, onChoisir }) {
  if (!questions.length) return null;
  return (
    <div>
      <h5 className="text-sm font-semibold text-secondary-900 mb-1">Questions déjà posées sur cet appareil</h5>
      <ul className="border border-secondary-200 rounded-lg divide-y divide-secondary-100 max-h-48 overflow-y-auto">
        {questions.map((q) => {
          const actif = courante?.id === q.id;
          return (
            <li key={q.id}>
              <button
                type="button" onClick={() => onChoisir(q)} aria-current={actif ? 'true' : undefined}
                className={`w-full text-left px-3 py-2 text-sm hover:bg-secondary-50 ${actif ? 'bg-primary-50 font-medium' : ''}`}
              >
                <span className="block text-secondary-900 truncate">{q.demande}</span>
                <span className="block text-xs text-secondary-500">{formatDateTimeFR(q.created_at)} · {q.created_by_name || 'auteur inconnu'}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * @param {object} p
 * @param {object} p.equipment
 * @param {string|null} p.interventionId carte SAV (la question y est rattachée)
 * @param {string} p.demande saisie de la fenêtre
 * @param {boolean} p.visible étage possible (`etagesVisibles().notice`) ; sinon le message de l'impossibilité
 * @param {object|null} p.etat réponse `etat` de l'edge
 * @param {string} p.etatNotice `etatDeLaNotice(...)`
 * @param {unknown} p.erreurEtat lecture de l'état en échec
 * @param {() => void} p.onRelire relire l'état
 * @param {{ questions: object[], isLoading: boolean, error: unknown }} p.historique
 * @param {object|null} p.courante réponse affichée ({ id?, demande, reponse?, brut?, modelId?, auteur?, date? })
 * @param {(c: object|null) => void} p.onCourante
 * @param {(piece: object, modeleDeLaReponse?: string|null) => ('carte'|'deja'|'demande'|null)} p.gesteDe
 * @param {(ligne: object) => void} p.onPoser
 * @param {(ligne: object) => void} p.onRanger
 * @param {{ doc: object, page: number }|null} p.lecture notice ouverte à une page citée (tenue par la fenêtre : Échap la
 *   ferme avant la fenêtre)
 * @param {(l: { doc: object, page: number }|null) => void} p.onLecture
 * @param {(() => void)|null} [p.onChoisirModele] « Choisir le modèle fabricant » (appareil sans modèle)
 */
export default function EtageNotice({
  equipment, interventionId, demande, visible, etat, etatNotice, erreurEtat, onRelire, historique, courante, onCourante,
  gesteDe, onPoser, onRanger, lecture, onLecture, onChoisirModele = null,
}) {
  const { preparer, enCours, progression, erreur: erreurPreparation } = usePreparerNotice(equipment.id);
  const { demander, isAsking } = useDemanderNotice(equipment.id);
  const { documentsByEquipmentId } = useEquipmentModelDocuments([equipment.id]);
  const documents = documentsByEquipmentId[equipment.id];
  const envoi = useRef(false); // un seul envoi à la fois : une question est payée
  const palier = etat?.palier;

  const poser = async () => {
    if (envoi.current || isAsking) return;
    const refus = refusDemande(demande);
    if (refus) { toast.error(messageIa(refus)); return; }
    const texte = demande.trim();
    envoi.current = true;
    onLecture(null);
    try {
      const res = await demander({ interventionId, demande: texte });
      onCourante({ id: res?.question_id ?? null, demande: texte, reponse: res?.reponse ?? null, modelId: equipment.equipment_model_id || null });
    } catch (err) {
      if (err?.code === 'reponse_illisible') onCourante({ id: null, demande: texte, reponse: null, brut: err?.data?.brut ?? '' });
      else toast.error(messageErreurNotice(err, palier));
    } finally {
      envoi.current = false;
    }
  };

  const titre = <h4 className="text-sm font-semibold text-secondary-900">Demander à la notice</h4>;

  if (!visible) {
    return (
      <section className="space-y-2">
        {titre}
        <p className="text-sm text-secondary-700">{messageIa(etatNotice)}</p>
        {etatNotice === 'sans_modele' && onChoisirModele && (
          <Button type="button" variant="secondary" size="sm" onClick={onChoisirModele}>Choisir le modèle fabricant</Button>
        )}
      </section>
    );
  }

  const action = actionNotice(etatNotice, etat);
  let corps = null;
  if (etatNotice === 'chargement') corps = <LignesSquelette nombre={2} libelle="Lecture de la notice de l'appareil" />;
  else if (etatNotice === 'erreur') {
    corps = (
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-secondary-700">{messageErreurNotice(erreurEtat, palier)}</p>
        <Button type="button" variant="secondary" size="sm" onClick={onRelire}>Réessayer</Button>
      </div>
    );
  } else if (etatNotice === 'credits_epuises') corps = <p className="text-sm text-secondary-700">{messageEpuise(palier)}</p>;
  else if (action === 'attendre') {
    // Les documents sont préparés en tâche de fond dès leur arrivée : rien à lancer, l'état est relu tout seul.
    corps = (
      <p className="flex items-start gap-2 text-sm text-secondary-800" role="status">
        <Loader2 className="w-4 h-4 animate-spin mt-0.5 shrink-0" aria-hidden="true" />{libelleAttente(etat)}
      </p>
    );
  } else if (action === 'preparer') {
    corps = enCours ? (
      <p className="flex items-start gap-2 text-sm text-secondary-800" role="status">
        <Loader2 className="w-4 h-4 animate-spin mt-0.5 shrink-0" aria-hidden="true" />{libelleProgression(progression)}
      </p>
    ) : (
      <div className="space-y-2">
        {erreurPreparation && <p className="text-sm text-secondary-700">{erreurPreparation.code === 'preparation_limite' ? messageIa('preparation_limite') : messageErreurNotice(erreurPreparation, palier)}</p>}
        <p className="text-sm text-secondary-700">La notice doit être préparée avant la première question, une seule fois.</p>
        <Button type="button" onClick={preparer}>
          <BookOpen />{erreurPreparation?.code === 'preparation_limite' ? 'Continuer' : 'Préparer la notice'}
        </Button>
      </div>
    );
  } else if (action === 'demander') {
    corps = (
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={poser} disabled={isAsking || !!refusDemande(demande)}>
          {isAsking ? <Loader2 className="animate-spin" /> : <Sparkles />}Demander à la notice
        </Button>
        <span className="text-xs text-secondary-600">{prixQuestion(etat)}</span>
      </div>
    );
  }

  return (
    <section className="space-y-3">
      {titre}
      {corps}
      {courante && (
        <div className="border border-secondary-200 rounded-lg p-3">
          <ReponseNotice
            courante={courante} documents={documents} gesteDe={(piece) => gesteDe(piece, courante.modelId ?? null)}
            onPoser={onPoser} onRanger={onRanger}
            onOuvrirPage={(doc, page) => onLecture({ doc, page })}
          />
        </div>
      )}
      {lecture && (
        <LecteurEnLigne
          key={`${lecture.doc.id}:${lecture.page}`} doc={lecture.doc} pageInitiale={lecture.page} onClose={() => onLecture(null)}
        />
      )}
      {historique.isLoading ? <LignesSquelette nombre={2} libelle="Chargement des questions déjà posées" />
        : historique.error ? <p className="text-sm text-secondary-600">Questions déjà posées indisponibles pour le moment.</p>
          : (
            <Historique
              questions={historique.questions} courante={courante}
              onChoisir={(q) => { onLecture(null); onCourante({ id: q.id, demande: q.demande, reponse: q.reponse, modelId: q.equipment_model_id || null, auteur: q.created_by_name, date: formatDateTimeFR(q.created_at) }); }}
            />
          )}
    </section>
  );
}

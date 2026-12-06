# Retire d'un PDF le filigrane de téléchargement (en-tête répété en petite police) avant son dépôt en bibliothèque
# commune. Exemple : Batipedia écrit en haut de chaque page « CSTB Editions pour … le <date> » et « <nom> - <e-mail> »
# de l'abonné ; sans ce nettoyage, ces lignes entreraient dans les passages et dans la copie lue par tous.
#
# Règle (générale, aucune source nommée) : une ligne est retirée quand elle est
#   - dans le bandeau du haut de page (son bord haut à moins de BANDE_HAUT points du haut),
#   - en petite police (au plus TAILLE_MAX points),
#   - et identique sur au moins la moitié des pages du document (au moins 3).
# Un titre courant en grande police, le corps des pages et tout ce qui n'est pas répété restent. Le texte retiré l'est
# par biffure (redaction) : il disparaît du fichier, pas seulement de l'affichage.
#
# Usage : python -I scripts/documents/nettoyer-filigrane.py <entrée.pdf> <sortie.pdf>
# Sortie standard : {"pages": N, "lignes_retirees": M, "lignes": ["texte", …]} (lignes distinctes, sans doublon).
import json
import sys
from collections import Counter

import fitz

BANDE_HAUT = 30.0
TAILLE_MAX = 9.0


def lignes_du_bandeau(page):
    for bloc in page.get_text('dict')['blocks']:
        for ligne in bloc.get('lines', []):
            spans = ligne.get('spans') or []
            texte = ''.join(s['text'] for s in spans).strip()
            if not texte or ligne['bbox'][1] >= BANDE_HAUT:
                continue
            if max(s['size'] for s in spans) > TAILLE_MAX:
                continue
            yield texte, fitz.Rect(ligne['bbox'])


def main():
    entree, sortie = sys.argv[1], sys.argv[2]
    doc = fitz.open(entree)
    n = doc.page_count
    par_page = [list(lignes_du_bandeau(p)) for p in doc]
    compte = Counter(t for lignes in par_page for t in {t for t, _ in lignes})
    seuil = max(3, (n + 1) // 2)
    retenues = {t for t, c in compte.items() if c >= seuil}
    retirees = 0
    for page, lignes in zip(doc, par_page):
        cibles = [r for t, r in lignes if t in retenues]
        for r in cibles:
            page.add_redact_annot(r)
        if cibles:
            page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE, graphics=fitz.PDF_REDACT_LINE_ART_NONE)
            retirees += len(cibles)
    doc.save(sortie, garbage=3, deflate=True)
    sys.stdout.reconfigure(encoding='utf-8')
    print(json.dumps({'pages': n, 'lignes_retirees': retirees, 'lignes': sorted(retenues)}, ensure_ascii=False))


if __name__ == '__main__':
    main()

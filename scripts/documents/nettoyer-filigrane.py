# Retire d'un PDF le filigrane de téléchargement (en-tête répété en petite police) avant son dépôt en bibliothèque
# commune. Exemple : Batipedia écrit en haut de chaque page « CSTB Editions pour … le <date> » et « <nom> - <e-mail> »
# de l'abonné ; sans ce nettoyage, ces lignes entreraient dans les passages et dans la copie lue par tous.
#
# Règle (générale, aucune source nommée) :
#   1. APPRENDRE les lignes du filigrane : une ligne est apprise quand elle est dans le bandeau du haut de page (bord
#      haut à moins de BANDE_HAUT points), en petite police (au plus TAILLE_MAX points), et identique sur au moins la
#      moitié des pages du document (au moins 3).
#   2. BIFFER chaque ligne apprise PARTOUT dans chaque page, quelle que soit sa position, même collée à une autre
#      ligne : la recherche se fait dans le flux des caractères de la page (`get_texttrace`), sans les blancs, et chaque
#      caractère retrouvé est biffé (redaction : il disparaît du fichier, pas seulement de l'affichage). Le flux voit
#      aussi les caractères que l'extraction structurée de PyMuPDF ne rend pas (vécu R801 : sur des pages d'abaques, la
#      ligne du filigrane était absente de `get_text('dict')` mais lue par unpdf, donc entrée dans les passages).
#   3. CONTRÔLER le PDF nettoyé, dans les deux sens : relire le flux de chaque page et échouer (code 3) s'il reste une
#      ligne apprise, ou une adresse e-mail apprise dans le filigrane (identifiant de l'abonné) ; échouer (code 4) si un
#      autre caractère a disparu (MuPDF biffe tout caractère dont la boîte touche la zone biffée : un gros titre qui
#      chevauche le bandeau perdrait des lettres). Le texte restant doit être exactement l'original moins le filigrane.
#      Le dépôt refuse alors le fichier.
# Un titre courant en grande police, le corps des pages et tout ce qui n'est pas répété restent.
#
# Usage :
#   python -I scripts/documents/nettoyer-filigrane.py <entrée.pdf> <sortie.pdf> [--lignes <fichier.json>] [--lignes-de <fichier.json>]
#   python -I scripts/documents/nettoyer-filigrane.py --verifier <fichier.pdf> --lignes-de <fichier.json>
# --lignes : écrit les lignes apprises dans ce fichier (pour un second contrôle par l'appelant) ; elles ne sont JAMAIS
# écrites sur la sortie standard (elles portent le nom et l'e-mail de l'abonné).
# --lignes-de : lignes à biffer en plus de celles apprises (reprise d'un PDF déjà nettoyé, dont le bandeau a disparu
# des pages où il avait été retiré et ne peut donc plus être appris).
# Sortie standard : {"pages": N, "lignes_apprises": K, "caracteres_biffes": C, "occurrences": O, "residus": R,
#   "pages_corps_touche": P}.
# Codes de sortie : 0 propre · 3 filigrane restant (ou trouvé par --verifier) · 4 texte hors filigrane abîmé · autre = erreur.
import json
import re
import sys
from collections import Counter

import fitz

BANDE_HAUT = 30.0
TAILLE_MAX = 9.0
EMAIL = re.compile(r'[\w.+-]+@[\w-]+(?:\.[\w-]+)+')


def compact(texte):
    return ''.join(texte.split())


def lignes_du_bandeau(page):
    for bloc in page.get_text('dict')['blocks']:
        for ligne in bloc.get('lines', []):
            spans = ligne.get('spans') or []
            texte = ''.join(s['text'] for s in spans).strip()
            if not texte or ligne['bbox'][1] >= BANDE_HAUT:
                continue
            if max(s['size'] for s in spans) > TAILLE_MAX:
                continue
            yield texte


def apprendre(doc):
    n = doc.page_count
    compte = Counter(t for page in doc for t in set(lignes_du_bandeau(page)))
    seuil = max(3, (n + 1) // 2)
    return sorted(t for t, c in compte.items() if c >= seuil)


def motifs_de(lignes):
    """Chaînes cherchées (sans blancs) : chaque ligne apprise, et chaque adresse e-mail qu'elle porte."""
    motifs = {compact(t) for t in lignes if compact(t)}
    for t in lignes:
        motifs.update(compact(m) for m in EMAIL.findall(t))
    # Les plus longs d'abord : une ligne entière est biffée avant l'e-mail qu'elle contient.
    return sorted(motifs, key=len, reverse=True)


def flux(page):
    """Caractères de la page dans l'ordre du flux, sans les blancs : (texte compact, rectangles des caractères)."""
    chars, rects = [], []
    for span in page.get_texttrace():
        for c in span['chars']:
            ch = chr(c[0])
            if ch.isspace():
                continue
            chars.append(ch)
            rects.append(fitz.Rect(c[3]))
    return ''.join(chars), rects


def occurrences(texte, motifs):
    """Plages [début, fin) du texte couvertes par un motif (sans chevauchement)."""
    pris = [False] * len(texte)
    plages = []
    for m in motifs:
        debut = texte.find(m)
        while debut >= 0:
            fin = debut + len(m)
            if not any(pris[debut:fin]):
                plages.append((debut, fin))
                for i in range(debut, fin):
                    pris[i] = True
            debut = texte.find(m, debut + 1)
    return plages


def biffer(doc, motifs):
    """Biffe les occurrences ; rend (caractères biffés, occurrences, texte attendu de chaque page après biffure)."""
    caracteres = 0
    nb = 0
    attendus = []
    for page in doc:
        texte, rects = flux(page)
        plages = occurrences(texte, motifs)
        garde = [True] * len(texte)
        for debut, fin in plages:
            for i in range(debut, fin):
                garde[i] = False
        attendus.append(''.join(ch for ch, g in zip(texte, garde) if g))
        if not plages:
            continue
        for debut, fin in plages:
            nb += 1
            for r in rects[debut:fin]:
                if r.is_empty or r.is_infinite:
                    continue
                # Rectangle resserré au cœur du caractère : un voisin d'une autre ligne n'est pas touché.
                cx, cy = (r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2
                dx, dy = max(r.width * 0.3, 0.2), max(r.height * 0.3, 0.2)
                page.add_redact_annot(fitz.Rect(cx - dx, cy - dy, cx + dx, cy + dy))
                caracteres += 1
        page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE, graphics=fitz.PDF_REDACT_LINE_ART_NONE)
    return caracteres, nb, attendus


def residus(doc, motifs):
    """Nombre d'occurrences d'un motif encore présentes dans le flux du document (0 = propre)."""
    return sum(len(occurrences(flux(page)[0], motifs)) for page in doc)


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    args = sys.argv[1:]
    if args and args[0] == '--verifier':
        pdf = args[1]
        lignes = json.load(open(args[args.index('--lignes-de') + 1], encoding='utf-8'))
        doc = fitz.open(pdf)
        r = residus(doc, motifs_de(lignes))
        print(json.dumps({'pages': doc.page_count, 'lignes_apprises': len(lignes), 'residus': r}))
        sys.exit(3 if r else 0)

    entree, sortie = args[0], args[1]
    fichier_lignes = args[args.index('--lignes') + 1] if '--lignes' in args else None
    doc = fitz.open(entree)
    lignes = apprendre(doc)
    if '--lignes-de' in args:
        lignes = sorted(set(lignes) | set(json.load(open(args[args.index('--lignes-de') + 1], encoding='utf-8'))))
    motifs = motifs_de(lignes)
    caracteres, nb, attendus = biffer(doc, motifs) if motifs else (0, 0, None)
    doc.save(sortie, garbage=3, deflate=True)
    propre = fitz.open(sortie)
    r = residus(propre, motifs) if motifs else 0
    touches = sum(1 for page, attendu in zip(propre, attendus) if flux(page)[0] != attendu) if attendus else 0
    if fichier_lignes:
        with open(fichier_lignes, 'w', encoding='utf-8') as f:
            json.dump(lignes, f, ensure_ascii=False)
    print(json.dumps({'pages': doc.page_count, 'lignes_apprises': len(lignes), 'caracteres_biffes': caracteres,
                      'occurrences': nb, 'residus': r, 'pages_corps_touche': touches}))
    sys.exit(3 if r else 4 if touches else 0)


if __name__ == '__main__':
    main()

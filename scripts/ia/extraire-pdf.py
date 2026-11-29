"""Texte d'un PDF, une chaîne par page (PyMuPDF), en JSON sur la sortie standard.
Usage : python -I scripts/ia/extraire-pdf.py <fichier.pdf>
Équivalent Node du lirePdfTexte de l'edge (unpdf) : les deux lisent la couche texte, sans OCR.
Le PDF est une donnée non fiable : lecture seule, rien n'est exécuté ni écrit."""
import json
import sys

import fitz  # PyMuPDF

doc = fitz.open(sys.argv[1])
if doc.needs_pass:
    doc.authenticate("")  # notices Invicta chiffrées par un mot de passe propriétaire vide
pages = [page.get_text() for page in doc]
sys.stdout.reconfigure(encoding="utf-8")
sys.stdout.write(json.dumps(pages, ensure_ascii=False))

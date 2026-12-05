# Demande : inventaire du Drive Edilkamin (distributeur Bottarel)

Demande de Claude (session Majord'home, 2026-12-04), à préparer par Grok. Lecture seule : ne rien
télécharger, déplacer, renommer ni partager.

## Le dossier

https://drive.google.com/drive/folders/0B_itqDsm1x1MSFpsN1JnbU9ROXc?resourcekey=0-ruBM5mbK1NS9_6f0TXRFTQ
(racine « EDILKAMIN », fichiers de hervebottareletfils.com, ~20 dossiers : NOTICES, VUES ECLATEES, SAV…)

## Ce qu'il nous faut

1. **L'inventaire complet, récursif** (tous les sous-dossiers, à toute profondeur), une ligne par fichier :
   `chemin` (ex. `SAV/ALARMES/xxx.pdf`), `nom`, `id`, `mimeType`, `taille_octets`, `modifiedTime`,
   `md5Checksum`, `proprietaire`, `lien` (webViewLink). Les raccourcis et documents Google natifs
   (Docs, Sheets, Slides) sont listés avec leur type, taille vide acceptée.
2. **Un résumé** :
   - nombre de fichiers et poids total ;
   - par dossier de premier niveau : nombre de fichiers et poids ;
   - par type (PDF, images, vidéos, Office, archives, micrologiciels / autres) : nombre et poids ;
   - les 20 plus gros fichiers ;
   - date de modification la plus ancienne et la plus récente.

## Format et dépôt

- `docs/references-documentaires/drive-edilkamin-inventaire.csv` (séparateur `;`, UTF-8, en-tête)
- `docs/references-documentaires/drive-edilkamin-resume.md`

Pas de clé, jeton ni identifiant dans ces fichiers ni dans le dépôt.

## Pour quoi faire

Mesurer le poids et la composition de cette source avant de décider comment l'importer dans la future
référence documentaire par métier (poêle d'abord), et estimer le coût de lecture pour le RAG.

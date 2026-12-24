# Recette — prime CEE dans le devis

- Adresse : https://app.arpet.ai — commit déployé `6e55b9fb`.
- Compte : celui d'Eric (administrateur de Mayer). Aucun compte de test.
- Légende : `[x]` validé, `[!]` anomalie, `[-]` non testable ou écarté (avec la raison).
- Un test à la fois ; chaque point est coché après le retour d'Eric et la lecture en base.
- Le revenu d'un vrai client est gardé avec son devis (A5) : ne jamais l'écrire dans ce fichier, ni le lire en base.

## Déjà fait

Vérifié le 2026-12-22 :

- Site en production sur `6af28a36`, qui contient tout le code des aides.
- Edges `aides-calcul` (première version) et `baikal-admin` déployées, contenu relu identique au dépôt ; 401 sans session. `devis-accord` portait déjà la règle de la prime, non redéployée.
- Tests, lint et build passés sur le contenu de `main`. Aucun essai sur un vrai devis.
- Secrets `MDH_AIDES_URL` et `MDH_AIDES_SECRET` posés par Eric, empreintes conformes au serveur du moteur.
- Module `aides` ouvert pour Mayer seulement, par `org_set_modules` (journalisé) ; ses autres modules inchangés.

## Tests

- [x] 2026-12-22 **C1. Le texte du délégataire.**
  Où : Paramètres → Devis → « Prime CEE » → « Ajouter un délégataire ».
  Saisir : le nom et le texte fourni par le délégataire, avec `[Montant]`, `[Fiche]` et `[Date]` à leur place. Enregistrer, recharger la page.
  Attendu : le nom et le texte sont toujours là.
  Vérification : `settings.devis.cee.delegataires` de l'organisation, et les autres réglages du devis inchangés.
  _Validé_ : Eric a recollé le texte propre, relu en base (aucun caractère illisible, étiquette `[Montant]` présente). Types de devis inchangés (empreinte identique, au repère interne `catalogue` près), autres réglages aux valeurs par défaut.

- [x] 2026-12-22 **C2. Calcul d'une pompe à chaleur, cas témoin.**
  Où : un devis d'essai de type pompe à chaleur, avec des lignes pour 15 000 € TTC environ, puis « Calculer les aides ».
  Saisir : pompe à chaleur air/eau, performance de 140 % ou plus, Gaillac, maison, 110 m², construite il y a plus de 15 ans, chaudière individuelle fioul, résidence principale, 3 personnes, revenu 32 000 € (ménage fictif, classé modeste).
  Attendu : 8 227,20 €, Coup de pouce compris, avec la fiche, la date du barème et les conditions. MaPrimeRénov' affiche son motif.
  Vérification : même demande envoyée au moteur, même montant.
  _Validé_ : Eric, « Oui, 8 227,20 € », montant du témoin du moteur (685 600 kWh cumac × 12 €/MWh). Remarque A1.

- [x] 2026-12-22 **C3. La prime dans le devis et le PDF.**
  Saisir : « Ajouter au devis », enregistrer, ouvrir le PDF.
  Attendu : un chapitre « Aides » en fin de devis, une ligne négative à 0 % de TVA, le texte du délégataire rempli. Le total TTC baisse exactement du montant de la prime, la TVA des travaux ne change pas.
  Vérification : `majordhome_quote_lines` du devis (référence `BAR-…`, montant négatif, TVA 0) et totaux recalculés.
  _Validé_ : capture du PDF par Eric. DEV-2026-0144 relu en base : 5 772,80 € HT, TVA 770,00 €, 6 542,80 € TTC ; prime −8 227,20 € à 0 %, référence BAR-TH-171, texte terminé par « 8 227,20 € ». Remarques A3 et A4.

- [ ] **C4. Montant corrigé, puis recalcul.**
  Saisir : changer le montant sur la ligne, puis « Recalculer les aides » et ajouter de nouveau.
  Attendu : le montant écrit dans le texte suit la correction ; la fenêtre rouvre avec la saisie déjà faite, aussi après enregistrement du devis ; après recalcul, toujours une seule prime.
  Vérification : une seule ligne `BAR-…` en base, et une ligne dans `quote_aides_saisies` pour ce devis (présence seule, sans lire le revenu).
  _Partiel, 2026-12-22_ : montant forcé à 6 000 €, le texte suit (« 6 000,00 € », capture d'Eric), devis non enregistré à ce stade. Reste le recalcul, à refaire après A5.
  _Partiel, 2026-12-23_ : après recalcul, DEV-2026-0144 relu en base : une seule prime, −8 227,20 €, texte terminé par « 8 227,20 € », total 6 542,80 € TTC. Saisie non gardée (`quote_aides_saisies` vide) : d'après les journaux, un calcul à 9 h 33 puis un rechargement de la page à 9 h 34, sans enregistrement du devis entre les deux ; aucune erreur, `quote_aides_enregistrer` jamais appelée. Reste : ajouter la prime, enregistrer, rouvrir. Proposé, non fait : garder la saisie dès « Ajouter au devis » quand le devis existe déjà.
  _Partiel, 2026-12-24_ : Eric « C'est enregistré », mais DEV-2026-0144 n'a été ni ouvert ni enregistré depuis le 2026-12-23 à 9 h 35 (base et journaux) : saisie toujours absente. À refaire depuis `app.arpet.ai` (voir R2).

- [ ] **C5. Devis de poêle.**
  Où : un devis d'essai de type poêle à granulés.
  Attendu : seuls les travaux du poêle et de l'insert sont proposés ; montant ou motif égal à celui du moteur.
  Vérification : même demande envoyée au moteur.

- [ ] **C6. Accord en ligne.**
  Saisir : envoyer le devis d'essai à l'adresse d'Eric, l'ouvrir par le lien et l'accepter.
  Attendu : la page du client montre la prime et le même total que le PDF.
  Vérification : `quote_accords` du devis, total figé égal au total du devis.

- [ ] **C7. Pennylane.**
  Saisir : envoyer le devis d'essai à Pennylane.
  Attendu : la prime est une ligne négative à 0 %, le total est égal à celui d'Arpet au centime.
  Vérification : le devis relu dans Pennylane.

## Anomalies

- [!] 2026-12-22 **R1. Texte collé depuis un PDF : lettres perdues et lignes coupées.** Trois mots abîmés (« ff » et « tt » devenus des caractères privés U+E007 et U+E009, illisibles dans le PDF du devis) et retours à la ligne au milieu des phrases. Vient de la police du PDF source, pas d'Arpet, mais rien ne le signale à l'écran. Contournement : texte propre fourni à Eric. Correctif proposé, non fait : avertir quand un texte contient un caractère illisible, et rejoindre les lignes coupées au collage.
- [!] 2026-12-24 **R2. L'ancienne adresse sert encore une vieille version d'Arpet.** `majordhome.vercel.app` renvoie vers `app.arpet.ai` depuis le 2026-12-13, `sw.js` compris ; or un navigateur refuse un service worker servi par une redirection. Un poste qui l'avait installé garde donc l'ancien code et ne se met plus à jour. Vu dans les journaux du 2026-12-24 : trois comptes, et un devis (DEV-2026-0130) enregistré sans `kit_label`, `page_break_after` ni `subtotal_after`. Conséquence : un enregistrement depuis cette adresse efface le mode kit, les sauts de page et les sous-totaux. Corrigé le 2026-12-24 (cause reproduite dans Chrome : « The script resource is behind a redirect, which is disallowed ») : l'ancienne adresse sert de nouveau les fichiers de l'application, et la version à jour part vers `app.arpet.ai` au démarrage. À revoir : plus aucune page ouverte sur l'ancienne adresse dans les journaux.

## Remarques

- 2026-12-22 **A1. « Il n'y a pas calculer les aides ».** Le bouton est caché tant que les travaux sont à 0 €, sans rien expliquer. Proposé, non fait : bouton toujours visible, grisé, avec « Chiffrez d'abord les travaux ».
- 2026-12-22 **A2. Etas : basse ou haute température (Eric).** Fiches BAR-TH-171 et 172 vA91-6, § 3 : la température ne change pas le montant, mais elle dit quel Etas lire (35 °C pour plancher, plafond, mur chauffant ou ventilo-convecteurs en chauffage seul ; 55 °C pour tout le reste, y compris radiateurs « basse température », solution mixte ou eau chaude) et relève le minimum à 126 % en basse température (111 % sinon). Le moteur demande l'Etas sans préciser lequel et ne connaît pas le seuil de 126 % : une PAC basse température entre 111 et 126 % recevrait une prime à tort. Proposé, non fait : la question dans le moteur, commun à MonsieurDPE, au site Mayer et à Arpet.
- 2026-12-22 **A3. Texte du délégataire « long et peu lisible », en gris clair (Eric).** Corrigé : la description court aussi sous « Réf. », en gris foncé et un peu plus grande, dans le PDF et l'aperçu. À revoir par Eric après mise en ligne.
- 2026-12-22 **A4. Devis « un peu ternes » (Eric).** Direction artistique du devis à travailler à part, sur maquettes.
- 2026-12-22 **A5. « Il faut tout ressaisir, il faudrait garder la saisie initiale » (Eric).** La demande ne vit que dans la fenêtre et disparaît à sa fermeture. Eric : « Revenu compris ». Codé : la saisie revient à chaque ouverture, dans la fenêtre du devis comme après enregistrement ; table à part, lisible seulement par ceux qui font des devis (migration `20270101_3`). En ligne le 2026-12-22 (`6e55b9fb`), droits de la table relus en production. À revoir avec C4.
- 2026-12-22 **A6. Montant forcé = part gardée par l'entreprise, à ne pas afficher (Eric).** Vérifié dans le code : le montant calculé n'est ni enregistré ni imprimé, seul le montant accordé apparaît. Il ne se voit que dans la fenêtre de calcul. Règle écrite dans `docs/regles/devis-parametrage.md`.

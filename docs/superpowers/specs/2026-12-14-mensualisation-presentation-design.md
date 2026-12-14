# Mensualisation — présentation, contrat par e-mail et récapitulatif des incidents

Date : 2026-12-14. Suite de la recette `docs/recette-2026-12-mensualisation.md` (remarques A1 à A5, anomalie R3).
Maquette validée par Eric le 2026-12-14 (« Oui, fais le plan »).

## Pourquoi

La recette en bac à sable a validé le moteur (adhésion, prélèvement, refus, litige, mandat révoqué). Eric juge la
présentation insuffisante pour l'envoyer à ses clients : la page « n'est pas sexy », ne reprend pas le contrat, la fin
du parcours est sèche, le client ne reçoit aucun document, et le bureau n'apprend un incident qu'en ouvrant la fiche.

## Objectifs

1. **Page de l'offre** : la mensualité en tête (« 15,83 € par mois »), le total annuel dessous ; un bloc « Votre
   contrat » (numéro, équipements, mois de la visite s'il est renseigné, montant annuel) ; un bloc « Ce qui est
   compris » ; l'échéancier résumé, les dates complètes dépliables.
2. **Page de remerciement** : « Merci {prénom}, c'est en place », trois étapes « Et maintenant », l'échéancier, un
   bouton de téléchargement du contrat de mensualisation.
3. **Contrat de mensualisation (PDF, une page)** joint à l'e-mail de confirmation et téléchargeable depuis la page.
4. **Récapitulatif hebdomadaire des incidents** au bureau, le lundi matin ; il **remplace** tout e-mail immédiat.
5. Pluriel correct (« 1 prélèvement »).

## Hors périmètre

- Le moteur (échéancier, prélèvements, webhook, états) ne change pas.
- Anomalies R1 et R2 de la fenêtre « Nouveau contrat » : chantier à part.
- Passage en mode réel, facture et pastille (I9), arrêt d'un client (I7).

## À ne pas faire

- Nommer la société de paiement sur la page (règle d'origine conservée).
- Pré-cocher la case d'accord.
- Envoyer un e-mail au client lors d'un incident (décision à part, non prise).
- Afficher un motif technique de Stripe au bureau.

## Approches

**Contrat PDF.** (a) Le générer dans l'edge avec `@cantoo/pdf-lib`, comme `devis-accord/accordPdf.ts`, à la
finalisation, puis le déposer dans le stockage ; (b) le générer dans le navigateur avec `@react-pdf` ; (c) n'envoyer
qu'un lien vers la page. Retenu : **(a)**. L'e-mail part du serveur, sans navigateur ouvert ; (b) ne peut pas joindre
le fichier, (c) ne donne pas de document au client. Le PDF est généré **à la demande et de façon déterministe** depuis
la ligne de mensualisation (aucun stockage) : même contenu à l'e-mail et au téléchargement, rien à purger.

**Ce qui est compris.** (a) Liste fixe dans le code ; (b) réglage modifiable par l'entreprise avec une valeur par
défaut. Retenu : **(b)**, `settings.mensualisation.prestations` (liste de lignes), défaut tiré de l'article 7 des
conditions générales (`ContractPDF.jsx`) ; Majordhome sert plusieurs entreprises.

**Récapitulatif.** (a) Nouvelle tâche planifiée hebdomadaire et retrait de l'alerte « prélèvements à vérifier »
envoyée à chaque passage ; (b) garder l'alerte par passage et ajouter le récapitulatif. Retenu : **(a)**, décision
d'Eric (« il le remplace, un mail pour chaque incident c'est ingérable »). Les retards signalés aujourd'hui par
passage entrent dans le récapitulatif.

## Décisions

- **Mensualité affichée** : le montant des échéances courantes (rang ≥ 2) ; la première porte l'arrondi et s'affiche
  à part quand elle diffère. Avec une seule échéance : « {montant} en 1 prélèvement », sans « par mois ».
- **Mois de la visite** : `contracts.maintenance_month` (1 à 12) ; ligne absente si vide.
- **Étape 3 du remerciement** : « Nous vous contactons pour fixer la date de votre visite » (avec « de {mois} » si
  connu). Texte du code, pas un réglage.
- **PDF** : en-tête de l'entreprise ; client ; contrat (numéro, équipements, montant annuel, année) ; échéancier
  complet ; texte d'engagement ; « Accord donné par {nom} le {date à Paris} » ; référence du mandat (identifiant
  Stripe du mandat, seul identifiant affiché) ; phrase sur les pièces. Aucune coordonnée bancaire.
- **Téléchargement** : action `contrat_pdf` de l'edge `mensualisation`, protégée par le jeton du lien, ouverte aux
  états actif, en défaut, terminé ; limitée en débit.
- **Récapitulatif** : lundi 7 h (Paris), par organisation. « Nouveaux » : incidents des 7 derniers jours ;
  « Toujours ouverts » : incidents antérieurs non réglés. Incident = échéance `echouee` ou `rejetee`, échéance en
  retard au-delà de `RETARD_ALERTE_JOURS`, mensualisation `resiliee` avec un reste dû. Motif en clair parmi :
  « Prélèvement refusé », « Contesté par le client », « Mandat retiré », « En retard », « Contrat clos »,
  « Prélèvement en double », « Sans nouvelle de la banque », « Paiement à vérifier » (les trois derniers dans une section
  « À vérifier », placée en premier). Liste étendue le 2026-12-14 pour qu'aucun signal de l'ancienne alerte ne soit perdu.
  Aucun e-mail s'il n'y a rien.
  Destinataire : adresse de réponse de l'entreprise, à défaut son adresse de contact (règle actuelle). Envoi
  idempotent par organisation et par semaine.
- **Gabarits d'e-mail** : `mensualisation_confirmation` (objet et corps revus, pièce jointe) ; `mensualisation_incident`
  devient le récapitulatif (même clé, pour garder la personnalisation possible dans Mailing → Éditeur).

## Laissé à l'exécutant

Mise en page fine de la page et du PDF, dans le langage visuel de `src/pages/public/pageUi.jsx` ; découpage en
composants ; noms internes.

## Vérification

Tests unitaires des fonctions pures et des edges ; recette en bac à sable par Eric sur le contrat CTR-00930 (page,
remerciement, e-mail avec PDF, récapitulatif déclenché à la main).

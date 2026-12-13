> Règles de CLAUDE.md, déplacées ici mot pour mot le 2026-12-13. À lire avant de toucher à : Ouverture à une 2ᵉ entité (Cimaj) : fait, reste à faire.

## Ouverture à une 2ᵉ entité — état au 2026-11-21 (Cimaj)

Cimaj (org core `62cd2073-96e0-4300-adae-4c1bb8934546`, org majordhome `12b73348-…`) est la première entreprise mise en présence de Mayer sur la même base. Exigences d'Eric : aucune aspérité Mayer, aucune perte de fonction, usages rangés en modules cohérents, paramétrage par le profil administrateur. Les RÈGLES qui en sortent sont rangées dans leurs sections (Multi-tenant & sécurité, Paramétrage par module, Module Devis, Dashboard du pipeline) ; ici, ce qui est fait et ce qui reste. Mémoire : `project_ouverture_cimaj_seconde_entite.md`.

**Fait et en production**
- **Étanchéité** (migrations `20261121_1` à `_3`) : vues du socle en `security_invoker` sans droit pour `anon`, sources de lead par organisation, changement de rôle borné à l'organisation. Mesuré en se mettant à la place d'un membre Cimaj : 0 ligne d'une autre organisation sur 117 tables.
- **Membres** : un membre créé dans Paramètres → Équipe est utilisable et administrable dans Baikal (éprouvé par Eric avec un compte Cimaj).
- **Plus de valeur Mayer par défaut** : page de connexion commune, mailing (catalogue d'adresses dans les réglages), PDF du contrat et du certificat d'entretien, carte Territoire (centres des réglages), cinq edges (`invite-client`, `mailing-send`, `mailing-unsubscribe`, `voice-extract-fieldreport`, `gsc-oauth-callback`).
- **Modules activables** : Webshop, Climatisation, Fumisterie, Cédants, Prospection, GeoGrid, Meta Ads sont sortis de la base commune ; Mayer les a tous, H&E a Climatisation et Fumisterie, Cimaj n'a que le CRM. `baikal-admin` redéployé (version 15) les connaît.
- **Types de projet par entreprise** : types proposés à activer, types libres à ajouter ; Cimaj démarre avec « Autre » seul.
- **Lead perdu réactivable**, pour toutes les entreprises.

**Jamais vu à l'écran** (tout a été vérifié par tests, lecture de la base et refus éprouvés, pas par un parcours) : le menu et les Paramètres de Cimaj après le passage en modules, le bouton de réactivation d'un lead, l'écran des types de projet, l'ouverture d'un module depuis Baikal, les PDF d'entretien de Mayer (logo des réglages au format large, QualiPV en plus), la carte Territoire de Mayer recalculée, un envoi de campagne et une connexion Search Console complets.

**Reste à faire**
- **Onboarding d'une nouvelle entreprise** (demandé par Eric) : l'import de sa base clients existe depuis le 2026-11-22 (cf. Module Import des clients) ; pour le reste elle arrive encore vide — identité, logo, siège, adresse d'expédition des e-mails (sans elle tout envoi est refusé), types d'équipement, commerciaux (un membre au rôle Commercial n'a pas de fiche `commercials` tant que la coche n'est pas posée), types de projet à activer.
- **Outil de paramétrage par module** (Eric : « on ne peut modifier que ce qui sert dans ce dont on a accès, il faut que ce soit facile ») : seul le masquage est fait. GeoGrid n'a pas sa page (ses deux réglages sont dans Organisation → Territoire) ; Cédants, Prospection, Meta Ads n'ont aucun réglage ; les tuiles du socle (Fournisseurs, Équipements, Facturation) n'ont pas été revues une à une.
- **Sources de lead** : pas d'écran pour qu'une entreprise crée les siennes (8 sources communes seulement).
- **Résidus Mayer en base** : `webshop_orders.org_id` / `webshop_products.org_id` avec Mayer en valeur par défaut, `majordhome.recevoir_lead_conseil_solaire` avec l'org Mayer en dur, ~40 RPC encore exécutables par `anon`, bucket public `product-images`, `equipment_brands` commune.
- **Portail client** (`src/apps/client`) : module en attente de développement, pas utilisé chez Mayer non plus — laissé au logo Mayer.
- **Carte Territoire** : partage fin par code postal pour les départements 31, 81 et 82 seulement.
- **Geste d'Eric** : renouveler la connexion Search Console de Mayer (son jeton a été lisible sans compte jusqu'au 2026-11-21).

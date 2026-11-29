# Lot publication-jeu-6 — Réveils programmés d'avance (vérification du passage à Cloud Tasks)

## Base
Branche `lot-publication-jeu-6`, partie de `main` à `f67cb91`. Question du propriétaire : sans la tâche Cloud Scheduler qui appelait le serveur chaque minute,
tout ce qui en dépendait fonctionne-t-il encore ? Rien ne change pour les visiteurs ni dans les gestes de l'admin.

## Constat sur le lot publication-jeu-4
Les réveils formaient une **chaîne** : chaque réveil ne programmait que le suivant (H − 30 seul, puis une minute après l'autre). Fonctionnel tant que rien ne
se perd, mais :
- **un réveil perdu** (serveur indisponible, 3 essais manqués de Cloud Tasks) arrêtait tout jusqu'à la prochaine lecture de la rubrique Jeu ;
- réveil de H − 30 perdu → ni envoi, ni « Échoué : trop tard » (aucun réveil après H − 11) ;
- le compte rendu n'était lu qu'une fois, à la fin de l'exécution (manqué s'il arrive après) ;
- accueil avancé **directement sur GitHub** : vu seulement à H − 30, parfois trop tard pour suivre.

## Ce qui a été fait
- **A — Serveur** (`reveilsNecessaires()`, `assurerReveil()`, `relireComptesRendus()` de `serveur/src/publication-jeu.js`) : les réveils sont **programmés
  d'avance** (chaque minute visée une seule fois : table `reveils`, puis nom de tâche chez Cloud Tasks) :

  | Situation | Réveils programmés |
  |---|---|
  | rien de planifié | **aucun** (le serveur dort) |
  | sortie planifiée | **H − 60** (pré-contrôle), **H − 30** (envoi), **H − 25**, **H − 10**, plus les **deux prochaines veilles** calées sur H − 60 (− 24 h, − 48 h…) ; à 29 jours au plus |
  | H − 30 passé sans envoi | les 3 minutes suivantes (envoi, ou « trop tard » après H − 11) |
  | demande envoyée ou en cours (jusqu'à H + 15 ; essai : 45 min) | **les 3 minutes suivantes**, toujours d'avance |
  | demande encore en cours après H + 15 | toutes les 5 min (deux d'avance), jusqu'à 24 h |
  | site à retenir, compte rendu attendu (15 min après la fin) | les 3 minutes suivantes |

  Le compte rendu (commentaire du mécanisme sur la PR) est relu à chaque réveil pendant 15 min après la fin de l'exécution.
- **B — Vérification de bout en bout** : les réveils clés sont programmés dès la planification ; l'admin affiche le pré-contrôle de H − 60.
- **C — Documentation** : fiche, `Docs/ref/serveur.md`, `CLAUDE.md`, récapitulatif, ce bilan.

## Réponse point par point (sortie à H, liée à l'accueil)
1. **Envoi unique** : réveil **H − 30** → envoi (verrou SQL : une seule fois). Perdu → **H − 25** envoie. Perdus tous deux → **H − 10** : plus rien n'est parti
   à H − 11, donc « **Échoué : trop tard** » (et site retenu, il reste 10 min).
2. **Suivi** : dès l'envoi, **les 3 minutes suivantes** sont toujours programmées (En cours, étape, puis Publié ou Échoué avec étape, raison et lien) jusqu'à
   H + 15, puis toutes les 5 min tant que l'exécution n'est pas finie (24 h au plus) ; compte rendu relu 15 min après la fin s'il manque. Un ou deux réveils
   perdus : les suivants, déjà programmés, reprennent.
3. **Protection du site** : l'échec (ou l'annulation dans GitHub) est vu au réveil de la minute suivante ; la programmation de l'accueil est retirée s'il reste
   au moins 5 min (sinon alerte) ; écriture impossible → nouvel essai chaque minute.
4. **Liaison** : accueil reprogrammé **depuis l'admin** → la sortie suit tout de suite et ses réveils clés sont programmés aussitôt ; **directement sur GitHub**
   → vu à la veille suivante ou au **pré-contrôle de H − 60** (encore 40 min pour suivre une heure avancée), sinon à H − 30 (alerte si trop proche).
5. **Réveil perdu** : couvert par les réveils suivants, déjà programmés (H − 25, H − 10, minutes d'avance, seconde veille). Si **tous** sont perdus (panne
   longue de Cloud Run ou de Cloud Tasks), la prochaine lecture de la rubrique Jeu reprogramme et le passage suivant conclut (envoi ou « trop tard »).

## Coût
~35 appels par sortie (veilles, 4 réveils clés, ~30 minutes de suivi, 2 à 3 réveils de fin qui ne font rien) ; **0 au repos**.

## Tests
- `serveur` : **167 / 167** (réveils réécrits avec une simulation de Cloud Tasks qui exécute chaque tâche à son heure et peut en perdre : réveils clés,
  veilles calées et renouvelées, envoi à H − 30 et suivi complet (~35 réveils), H − 30 perdu → envoi à H − 25, H − 30 et H − 25 perdus → « trop tard » et site
  retenu, deux minutes de suivi perdues, compte rendu en retard, suivi lent après H + 15, échec à H − 20 et annulation dans GitHub → site retenu, accueil
  reprogrammé depuis l'admin, accueil avancé sur GitHub vu à H − 60, tous les réveils perdus → repris par l'admin, essai, annulation, même minute, Cloud
  Tasks en panne, file absente).
- Bout en bout `verifier-publication-jeu.mjs` : **53 / 53** ; non-régression de l'admin verte. Pages publiques : aucun fichier changé.

## À faire par moi
Rien (aucun réglage Google Cloud ne change ; la file et les droits du lot publication-jeu-4 suffisent).

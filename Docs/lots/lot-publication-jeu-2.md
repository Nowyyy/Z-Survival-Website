# Lot publication-jeu-2 — Liaison automatique et version prête du jeu

**État : plan (partie A), en attente du « GO » du propriétaire.** Suite du lot publication-jeu (`Docs/ref/publication-jeu.md`). Rien ne change pour les visiteurs.

## Relevé
- **Site** : la seule publication programmable reste le changement de version de l'accueil (`contenus/accueil.json`, champ `bascule`). Une réécriture
  par le serveur (commit « Z-Survival admin ») est en ligne en 20 à 45 s ; le cache de GitHub Pages est vidé à chaque déploiement (relevé : `x-cache: MISS`,
  `age: 0` juste après) et le site lit le fichier sans cache du navigateur : **retirer une programmation prend environ 1 minute**.
- **Serveur** : la tâche `publication-jeu` passe chaque minute (`echeance()`) ; la liaison n'est aujourd'hui vérifiée qu'à l'affichage (alerte si l'heure
  de l'accueil a changé), jamais suivie.
- **Jeu** (branche `dev` lue en lecture seule, `f7090ed`) : la Recette (`/Recette/`) est publiée depuis `main` ; une sortie = **Pull Request `dev` → `main`**
  (V0.8 : PR n° 143, titre « V0.8 ») ; contrôle avant publication `scripts/publication/controler.mjs`, lancé **sur la machine de l'agent du jeu**
  (verdict « PRÊT À PUBLIER » publié nulle part) ; workflows « Tests » et « Pages » ; version visée de chaque lot dans `data/changelog.json`.
  Le mécanisme « Publication » (lot 9m) n'est toujours pas sur `dev`.

## Plan
**B — Serveur**
1. **Le jeu suit l'heure du site** (à chaque passage de la tâche et à chaque lecture de la rubrique), pour une sortie liée **pas encore envoyée** :
   accueil reprogrammé à une autre heure → la sortie prend la nouvelle heure si elle est à 40 min au moins (sinon : alerte, rien ne bouge) ; programmation
   de l'accueil retirée ou montrée tout de suite → **la sortie du jeu est retirée** (question 1) ; fichier illisible → rien ne change, nouvel essai la minute
   suivante. Après l'envoi (H − 30) : le jeu ne peut plus bouger, alerte seulement. Chaque changement est noté (événement, journal).
2. **Le site ne change pas si le jeu échoue** : exécution du mécanisme échouée ou annulée avant l'heure, accueil toujours programmé à la même minute →
   le serveur retire la programmation de l'accueil (même écriture que l'admin, empreinte à jour, un nouvel essai si 409), **s'il reste au moins 5 minutes** ;
   sinon alerte « le site changera quand même ». Annulation de la sortie depuis l'admin : on demande s'il faut aussi retirer l'accueil (question 2).
3. **« Récupérer la version prête »** (`GET /api/admin/jeu/pret`) : Pull Request ouverte `dev` → `main` du jeu ; son dernier commentaire contenant la ligne
   `PRÊT À PLANIFIER version=v0.9 sha=<40 caractères>` **écrit par le propriétaire ou un collaborateur du dépôt** (le dépôt est public : un commentaire d'un
   inconnu est ignoré) et dont le hash est **toujours la tête** de la PR → version, PR et hash « validés par l'agent du jeu ». Sinon : **candidat non validé**
   (tête de la PR, version du titre ou de `data/changelog.json`), clairement marqué, avec la raison (pas de ligne, ligne périmée car des commits ont été
   ajoutés). Dans les deux cas : état des workflows « Tests » et « Pages » sur ce hash. Même jeton (lecture seule pour tout cela).
4. Tests (horloge simulée, double du jeu complété : liste des PR, commentaires et leur auteur, exécutions par hash, `data/changelog.json`) : heure suivie,
   trop proche, accueil retiré, fichier illisible, échec du jeu avant l'heure → accueil retiré, trop tard → alerte, 409, version prête validée, ligne d'un
   inconnu ignorée, ligne périmée, aucune ligne, aucune PR, CI verte ou rouge ; aucun secret renvoyé ni journalisé.

**C — Admin** : bouton « Récupérer la version prête » (remplit version, PR, hash ; repère « Validé par l'agent du jeu » ou « Candidat non validé » et
état de la CI) ; sur la sortie planifiée : « suit l'heure de l'accueil » et les changements automatiques ; à l'annulation, choix de retirer aussi l'accueil ;
dans **Accueil**, rappel « Liée à la sortie du jeu v0.9 : la changer ou l'annuler change aussi la sortie du jeu ». Vérification de bout en bout sur le banc.

**D — Bilan**, fiche et mode d'emploi mis à jour, fusion comme le prévoit `CLAUDE.md`.

## Texte à transmettre à l'agent du jeu (lot 9m)
> Quand le contrôle de publication répond « PRÊT À PUBLIER » pour la Pull Request `dev` → `main`, poste sur cette Pull Request un commentaire (depuis le
> compte du propriétaire) contenant **exactement une ligne** : `PRÊT À PLANIFIER version=v0.9 sha=<hash complet de la tête de dev, 40 caractères>`.
> Reposte une nouvelle ligne si la tête de `dev` change. L'admin du site lit cette ligne, vérifie que le hash est toujours la tête de la PR et pré-remplit
> la planification.

## Questions
1. Programmation de l'accueil retirée (ou accueil montré tout de suite) alors que la sortie du jeu liée n'est pas encore envoyée : **retirer aussi la sortie
   du jeu** (proposé) ou seulement alerter ?
2. Annulation de la sortie du jeu depuis l'admin : **demander à chaque fois** s'il faut retirer aussi l'accueil (proposé, « oui » par défaut) ?
3. Seuil de la protection du site : **5 minutes** avant l'heure (proposé) ?
4. Sans la ligne « PRÊT À PLANIFIER », autoriser le pré-remplissage avec le **candidat non validé** (proposé, marqué comme tel) ?

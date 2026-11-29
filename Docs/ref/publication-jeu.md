# Publication du jeu planifiée depuis l'admin (lot publication-jeu) — fiche

Depuis l'admin (**Menu → Jeu**), planifier la sortie d'une version du jeu (dépôt `Nowyyy/Z-Survival`, mécanisme « Publication » du lot 9m du jeu)
**à la même minute** qu'une publication programmée du site. Rien ne change pour les visiteurs. Bilans : `Docs/lots/lot-publication-jeu.md`, `…-2.md`.

## Contrat avec le dépôt du jeu
- **Appel** : `POST https://api.github.com/repos/Nowyyy/Z-Survival/dispatches`, `{"event_type":"publier-version","client_payload":{"version":"v0.9",
  "pr":123,"sha":"<hash validé>","heure":"2026-12-05T19:00:00+01:00","essai":false,"id":"<identifiant unique>"}}` ; `heure` : heure de Paris avec son décalage.
- **Quand** : **H − 30 min** (le mécanisme refuse moins de 10 min et plus de 5 h avant). **Essai à blanc** (`essai: true`, rien n'est publié) : tout de suite,
  avec l'heure prévue si elle est saisie, sinon maintenant + 30 min ; le mécanisme ne contrôle que l'heure et dit si elle serait acceptée.
- **Instantané** : la sortie part d'une PR figée `publication/v0.N` → `main` (titre « Publication V0.N »), pour ne pas geler `dev` ; `pr` et `sha` = cette PR.
- **Suivi** : exécution `Publication <version> <id>` dans `…/actions/runs?event=repository_dispatch` (puis `workflow_dispatch`), étapes `…/runs/{id}/jobs`,
  compte rendu = commentaire du mécanisme sur la PR, qui cite l'`id` (confirmé par le jeu). **Annulation** : `POST …/actions/runs/{id}/cancel`.

## Jeton du jeu et réveils du serveur (le propriétaire, une fois ; jamais dans le dépôt, le navigateur ni les journaux)
1. GitHub → photo → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. **Token name** `Z-Survival publication` ; **Expiration** au choix ; **Repository access** : *Only select repositories* → **Nowyyy/Z-Survival** seulement.
3. **Repository permissions** : **Contents** *Read and write*, **Actions** *Read and write*, **Pull requests** *Read-only* (**Metadata** : automatique). **Generate token**, copier `github_pat_…`.
4. Console Google Cloud, projet `z-survival-website` → Cloud Shell (**>_**) → coller cette ligne, Entrée, puis coller le jeton (rien ne s'affiche : normal) :
   `bash <(curl -fsSL https://raw.githubusercontent.com/Nowyyy/Z-Survival-Website/main/serveur/deploiement/installer-gcp.sh) --publication-jeu`
5. Le script vérifie le jeton, le range dans **Secret Manager** (`github-jeton-jeu`), donne au seul compte `serveur-site` le droit de le lire, crée la file
   **Cloud Tasks** `publication-jeu` (europe-west3, sinon europe-west1) et le compte `planificateur-site` (aucun rôle), donne à `serveur-site` seulement le droit
   d'ajouter des réveils à cette file, passe au serveur le jeton et la file, **supprime l'ancienne tâche Cloud Scheduler** (un appel par minute) et essaie un
   réveil. Relançable ; même ligne pour un nouveau jeton. Déjà lancée avant le lot publication-jeu-4 : **la recoller une fois** (Entrée garde le jeton).

## Déclenchement et précision
- **Site** : la bascule programmée de l'accueil (`contenus/accueil.json`) est appliquée par le navigateur du visiteur à l'ouverture de la page : à la seconde
  près pour toute page ouverte après l'heure, si elle est programmée ≥ 15 min avant (republication 20 à 45 s). Seule programmation du site.
- **Jeu** (lots -4 et -6) : le serveur dort ; **réveils Cloud Tasks** seulement quand il le faut, **programmés d'avance** (pas de chaîne fragile) : aucun au
  repos ; H − 60 (pré-contrôle), H − 30 (envoi), H − 25 et H − 10 (envoi ou « trop tard » si les précédents sont perdus), deux veilles quotidiennes d'avance ; puis
  les 3 minutes suivantes tant qu'une demande est en route (H + 15, puis toutes les 5 min), un site à retenir ou un compte rendu attendu. ~35 appels par sortie.
- **Liaison automatique** (lot publication-jeu-2, à chaque passage) : accueil reprogrammé → la sortie pas encore envoyée prend sa nouvelle heure (si ≥ 40 min) ;
  programmation retirée, heure trop proche ou demande déjà partie → **alerte seulement**. Sortie liée échouée (ou annulée dans GitHub) ≥ 5 min avant l'heure →
  la programmation de l'accueil est **retirée** (le site ne change pas) ; plus tard : alerte « il changera quand même ».

## Gestes dans l'admin (Menu → Jeu)
1. **Récupérer la version prête** : PR ouverte de l'instantané `publication/v*` → `main` (repli : `dev` → `main`), ligne `PRÊT À PLANIFIER version=v0.N sha=<40>`
   du propriétaire ou d'un collaborateur, hash = tête de la PR, « Tests » réussi, « Pages » réussi s'il existe (sinon « non vérifié ») ; sinon la raison.
2. **Liée à** : choisir la bascule programmée de l'accueil (son heure est reprise) ; ou, dans **Accueil**, « Reprendre l'heure de la sortie du jeu ».
3. **Essai à blanc** → résultat et compte rendu sous « Essais à blanc ». 4. **Planifier la sortie…** → récapitulatif (version, PR, hash, heure de Paris
   et UTC, envoi, liaison) à confirmer. Refus : heure passée, à moins de 40 min, heure inexistante ou double au changement d'heure, deuxième sortie.

## États
Brouillon → **Planifié** → **Envoyé** (H − 30) → **En cours** (le mécanisme attend l'heure) → **Publié** ; ou **Échoué** (étape, raison, lien vers l'exécution ;
aussi « aucune exécution trouvée » 10 min après l'envoi) ; ou **Annulé**. Essai : Envoyé → En cours → **Essai réussi** / **Essai échoué**. « Jeton absent » :
la rubrique le dit, rien n'est envoyé, le site n'est pas concerné. État relu dans GitHub (aucun lien entrant), toutes les 5 à 15 s tant que l'écran est ouvert.

## Annulation et repli
**Annuler** : avant l'envoi, la planification est retirée (aucun appel au jeu) ; après l'envoi et avant l'heure, l'exécution du mécanisme est annulée ; après
l'heure : impossible depuis l'admin. Sortie liée : l'admin demande à chaque fois s'il faut retirer aussi la programmation de l'accueil. **Repli** : GitHub → `Nowyyy/Z-Survival` → **Actions → « Publication » → « Run workflow »**, mêmes valeurs.

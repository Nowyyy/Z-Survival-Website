# Lot publication-jeu-2 — Liaison automatique et version prête du jeu

## Base
Branche `lot-publication-jeu-2`, partie de `main` à `069ccda` (fusion du lot publication-jeu). Dépôt du jeu lu en lecture seule (branche `dev`, `f7090ed`,
copie hors du dépôt) : une sortie y est une Pull Request `dev` → `main` (V0.8 : PR n° 143, titre « V0.8 »), contrôlée par « Tests » et « Pages » ; le
verdict « PRÊT À PUBLIER » reste sur la machine de l'agent du jeu ; le mécanisme « Publication » (lot 9m) n'est toujours pas sur `dev`. Rien ne change
pour les visiteurs. Fiche : `Docs/ref/publication-jeu.md`.

## Réponses du propriétaire (partie A)
1. Programmation de l'accueil retirée ou accueil montré tout de suite : **alerte seulement** (la sortie du jeu n'est pas retirée).
2. Annulation de la sortie du jeu : **demander à chaque fois** s'il faut retirer aussi l'accueil.
3. Seuil de la protection du site : **5 minutes**.
4. Sans ligne « PRÊT À PLANIFIER » : **pas de pré-remplissage**.

## Ce qui a été fait
- **A — Relevé et plan** (plus les réponses ci-dessus). Relevé : retirer une programmation de l'accueil est en ligne en environ 1 minute (cache de
  GitHub Pages vidé au déploiement : `x-cache: MISS`, `age: 0`).
- **B — Serveur** (`serveur/src/publication-jeu.js`, `app.js`, migration `005_publications_jeu_liaison.sql`) :
  - **suivi de la liaison** à chaque passage de la tâche et à chaque lecture de la rubrique : accueil reprogrammé → la sortie pas encore envoyée prend la
    nouvelle heure si elle est à 40 min au moins (mise à jour conditionnelle, jamais pendant un envoi) ; heure trop proche, programmation retirée ou
    demande déjà partie → alerte seulement, notée une fois par état ; fichier illisible → rien ne change ;
  - **protection du site** : sortie liée échouée (ou annulée directement dans GitHub) au moins 5 min avant l'heure, accueil toujours programmé à la même
    minute → la programmation est retirée (même écriture que la rubrique Accueil, relue et réessayée une fois en cas de conflit, jamais une bascule déjà
    passée) ; sinon « trop tard », alerte ; échec d'écriture → nouvel essai chaque minute ;
  - **annulation** : corps facultatif `{ retirer_accueil }` (choix du propriétaire, sans protection automatique ensuite s'il garde l'accueil) ;
  - **version prête** (`GET /api/admin/jeu/pret`) : PR ouverte `dev` → `main`, dernière ligne `PRÊT À PLANIFIER version=… sha=…` d'un compte
    OWNER, MEMBER ou COLLABORATOR (un inconnu est ignoré : le dépôt est public), hash toujours en tête, CI « Tests » et « Pages » sur ce hash ; rien sinon.
- **C — Admin** : « Récupérer la version prête » (remplit version, PR et hash seulement si validés, CI affichée ; sinon la raison) ; sur la sortie :
  « la sortie suit son heure si elle change », alertes de liaison, sort du site (retiré, gardé, trop tard…) ; à l'annulation d'une sortie liée, seconde
  question « Retirer aussi le changement programmé de l'accueil ? » ; dans **Accueil**, rappel de la liaison et avertissement à l'annulation de la
  programmation (la sortie du jeu reste planifiée).
- **D — Documentation** : fiche (50 lignes), `Docs/ref/admin.md` (section 13), `Docs/ref/serveur.md`, `CLAUDE.md`, récapitulatif, ce bilan.

## Tests
- `serveur` : **146 / 146** (16 nouveaux : heure suivie puis envoi à la nouvelle H − 30, heure trop proche, programmation retirée → alerte et envoi quand
  même, fichier illisible, reprogrammation après l'envoi, échec → accueil retiré une seule fois, trop tard, conflit réessayé, envoi trop tard → site retenu,
  annulation dans GitHub, choix « garder » / « retirer » à l'annulation et corps refusé, version prête validée avec CI, ligne d'un inconnu ignorée,
  collaborateur accepté, ligne périmée, aucune ligne, aucune PR, aucun secret renvoyé ni journalisé). Le test de liaison du lot précédent suit le nouveau
  comportement (la sortie suit l'accueil au lieu de seulement alerter).
- Admin : `verifier-publication-jeu.mjs` **44 / 44** (7 nouveaux : version prête absente, d'un inconnu, validée ; heure suivie ; rappel dans Accueil ;
  question à l'annulation et accueil retiré) ; non-régression : `verifier-actus` 248, `verifier-ordinateur` 138, `verifier-accueil-admin` 56,
  `verifier-retour` 48. Pages publiques : aucun fichier changé.

## Points ouverts
- Rien n'a encore servi pour de vrai : il faut le mécanisme du lot 9m et le jeton du jeu (gestes du bilan précédent). La ligne « PRÊT À PLANIFIER » doit
  être ajoutée côté jeu (texte ci-dessous).
- Un échec du jeu à moins de 5 minutes de l'heure ne retient pas le site (alerte seulement) ; une page du site déjà ouverte change au prochain chargement.
- Reprogrammer l'accueil à moins de 40 minutes, ou après l'envoi (H − 30), désaligne le site et le jeu : alerte seulement, à corriger à la main.

## Idées
- Programmer un article (« Incoming Transmission ») ou l'apparition d'une section, pour les lier eux aussi à la sortie du jeu.
- Annonce Discord automatique quand la sortie du jeu est publiée ou échoue.

## Texte à transmettre à l'agent du jeu (lot 9m) — corrigé au lot publication-jeu-3
> Quand le contrôle de publication répond « PRÊT À PUBLIER » pour la Pull Request de l'instantané `publication/v0.N` → `main`, poste sur cette Pull Request
> un commentaire (depuis le compte du propriétaire) contenant **exactement une ligne** : `PRÊT À PLANIFIER version=v0.N sha=<hash complet de la tête de la
> Pull Request de l'instantané, 40 caractères>`. Reposte une nouvelle ligne si la tête de cette Pull Request change. L'admin du site lit cette ligne, vérifie que le hash est toujours la tête de la PR et pré-remplit
> la planification.

## À faire par moi
1. Transmettre le texte ci-dessus à l'agent du jeu (lot 9m).
2. Si ce n'est pas déjà fait : créer le jeton du jeu et le ranger avec la tâche planifiée (`Docs/lots/lot-publication-jeu.md`, « À faire par moi », point 1).
3. Fusion : faite par l'agent comme le prévoit `CLAUDE.md`.
4. Pour une sortie : programmer l'accueil, puis **Admin → Jeu** → « Récupérer la version prête », essai à blanc, « Liée à » l'accueil, « Planifier la sortie… ».

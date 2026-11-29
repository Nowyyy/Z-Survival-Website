# Lot publication-jeu-3 — Instantané publication/v0.N (accord avec le lot 9m du jeu)

## Base
Branche `lot-publication-jeu-3`, partie de `main` à `3b161a4` (fusion du lot publication-jeu-2). Retouche demandée par le propriétaire après un désaccord
avec le lot 9m du jeu : côté jeu, la sortie ne part pas d'une Pull Request `dev` → `main` mais d'un **instantané figé**, une Pull Request
`publication/v0.N` → `main` (titre « Publication V0.N »), pour ne pas geler `dev` pendant l'attente. Rien ne change pour les visiteurs.

## Ce qui a été fait
- **A — Serveur** (`lireVersionPrete()` de `serveur/src/publication-jeu.js`, route `GET /api/admin/jeu/pret`) :
  - Pull Requests ouvertes vers `main` du **dépôt du jeu lui-même** (une branche venue d'une copie, « fork », est ignorée) ; la plus récente dont la tête
    est une branche `publication/v*` ; **repli** sur `dev` → `main` si aucun instantané n'est ouvert ;
  - ligne inchangée : `PRÊT À PLANIFIER version=v0.N sha=<40 caractères>`, du propriétaire ou d'un collaborateur, hash = tête de cette Pull Request ;
  - contrôles sur ce hash : **« Tests » réussi exigé** ; **« Pages » réussi exigé s'il existe**, sinon `non_verifie` sans bloquer ; contrôles illisibles,
    « Tests » absent, en cours ou en échec, « Pages » en cours ou en échec : rien n'est proposé, la raison s'affiche ;
  - réponse : `pr` donne aussi la branche et la source (`instantane` ou `dev`).
- **B — Admin** : « Récupérer la version prête » dit d'où vient la version (« instantané publication/v0.9 → main » ou « repli dev → main (aucun
  instantané ouvert) ») et affiche « Pages : non vérifié sur l'instantané » quand « Pages » n'existe pas pour ce hash.
- **C — Documentation** : fiche `Docs/ref/publication-jeu.md` (instantané, contrat confirmé), `Docs/ref/admin.md` (section 13), `Docs/ref/serveur.md`,
  `CLAUDE.md`, récapitulatif, texte à transmettre à l'agent du jeu (aussi corrigé dans `Docs/lots/lot-publication-jeu-2.md`), ce bilan.

## Contrat
**Confirmé par le jeu** : le nom de l'exécution est exactement « Publication <version> <id> », et l'`id` figure dans le commentaire de compte rendu sur la
Pull Request. Les deux hypothèses des lots précédents sont levées. `pr` et `sha` envoyés au mécanisme sont ceux de la Pull Request de l'instantané.

## Tests
- `serveur` : **149 / 149** (« version prête » réécrite : instantané préféré à `dev` → `main` avec « Pages » non vérifié, repli `dev` → `main` avec
  « Pages » réussi, ligne périmée quand la tête de l'instantané change, « Tests » introuvable, en cours ou en échec, « Pages » en échec, ligne d'un inconnu
  ignorée et collaborateur accepté, branche d'une copie ignorée, aucune ligne, aucune Pull Request).
- Bout en bout `verifier-publication-jeu.mjs` : **46 / 46** (nouveaux : repli `dev` → `main` affiché, instantané trouvé avec « Pages : non vérifié sur
  l'instantané », tête de l'instantané changée → rien de proposé) ; `verifier-retour` 48 / 48.
- Pages publiques : aucun fichier changé.

## Points ouverts
- Rien n'a encore servi pour de vrai (mécanisme du lot 9m et jeton du jeu à mettre en place).
- Si plusieurs instantanés sont ouverts en même temps, le plus récent (numéro de Pull Request le plus haut) est pris.

## Texte à transmettre à l'agent du jeu (lot 9m)
> Quand le contrôle de publication répond « PRÊT À PUBLIER » pour la Pull Request de l'instantané `publication/v0.N` → `main`, poste sur cette Pull Request
> un commentaire (depuis le compte du propriétaire) contenant **exactement une ligne** : `PRÊT À PLANIFIER version=v0.N sha=<hash complet de la tête de la
> Pull Request de l'instantané, 40 caractères>`. Reposte une nouvelle ligne si la tête de cette Pull Request change.

## À faire par moi
1. Transmettre le texte ci-dessus à l'agent du jeu (il remplace celui du lot publication-jeu-2).
2. Si ce n'est pas déjà fait : jeton du jeu et tâche planifiée (`installer-gcp.sh --publication-jeu`, pas à pas dans la fiche).
3. Fusion : faite par l'agent comme le prévoit `CLAUDE.md`.

# Lot 5b — Accueil v2 : vidéos prêtes + interrupteur dans l'admin (immédiat ou programmé)

Branche `accueil-v2-interrupteur`, depuis `main` (`39ca42d`). Les vidéos de la scène v2 (lot 5a) sont fabriquées et publiées **sans être
utilisées** ; le propriétaire active le nouvel accueil depuis l'admin, tout de suite ou à une date et une heure programmées (heure de Paris),
et peut revenir à l'ancien à tout moment. **Par défaut (`contenus/accueil.json` : v1, aucune bascule), l'accueil public est exactement celui
d'avant.**

## Mode d'emploi en trois lignes
1. Admin → **Pages du site → Accueil** : regarder les vidéos v2 ; « Voir le nouvel accueil sur cet appareil » pour le voir sous le vrai site (seul cet appareil, 2 h au plus).
2. « **Activer le nouvel accueil maintenant** » (en ligne en une minute environ), ou « **Programmer l'activation** » : date et heure de Paris, au moins 15 min à l'avance.
3. « **Annuler la programmation** » ou « **Revenir à l'ancien accueil** » à tout moment ; chaque bascule demande une confirmation.

## Ce qui a été fait

### A — Vidéos v2 (`img/accueil-v2/`)
- `node outils/video/fabriquer.mjs --scene=v2` écrit maintenant dans **`img/accueil-v2/`** (publié avec `img/`) : mêmes formats et réglages
  que la v1 (1920 × 1080 et 1080 × 1920, 240 images à 30 im/s, boucle parfaite, H.264 High 4.0, `yuv420p`, deux passes à 2,6 Mbit/s, sans
  son, faststart ; affiches WebP à 1,9 s), et `fabrication.json` avec les empreintes et la **copie du jeu** (`dev` @ `2f7716a`, empreinte de
  `scene-v2/jeu/ORIGINE.json`). La v1 se fabrique toujours, sans option, dans `img/accueil/`, qui n'est pas touché.
- **Reproductible** : les quatre fichiers ont exactement les mêmes empreintes que ceux fabriqués le 20/11/2026 (branche `video-v2-en-attente`).
- **Table unique des versions** : `VERSIONS_ACCUEIL` dans `js/accueil-boucle.js` (v1, v2 : vidéos, affiches, instants des tirs, durée de la
  boucle, instant de l'affiche). La scène v2 (`scene-v2/js/boucle.js`, `tir.js`), la fabrication et le site lisent l'entrée v2. Les constantes
  de la v1 restent celles de toujours (`scene/` n'est pas touché). **Tirs de la v2 : 2,6 s (personnage 2, Colt) et 5,2 s (personnage 1,
  Kar98k), boucle de 8 s**, affiche à 1,9 s (aujourd'hui les mêmes que la v1).
- Étape facultative « refabriquer les vidéos v2 » ajoutée à la mise à jour de la v2 et au petit prompt (`Docs/ref/scene-accueil-v2.md`,
  `outils/scene/LISEZMOI.md`), sans toucher au réglage actif.

| Fichier (`img/accueil-v2/`) | Poids |
|---|---|
| `accueil-16x9.mp4` (ordinateur) | **2,45 Mo** (2 572 807 octets) |
| `accueil-9x16.mp4` (téléphone) | **2,46 Mo** (2 578 411 octets) |
| `accueil-16x9.webp` / `accueil-9x16.webp` (affiches) | 38 Kio / 29 Kio |

Même ordre de grandeur que la v1 (2,46 et 2,48 Mo), sous les 3 Mo visés.

### B — Le site choisit la version (`js/accueil-version.js`)
- Décision **unique, prise avant de poser la source de la vidéo** : (1) aperçu de l'admin valable sur cet appareil (localStorage
  `z-survival-site.apercu-accueil`, `{ version, jusqua }`, 2 heures au plus, protégé par try/catch ; expiré ou mal formé : effacé) ; (2) sinon
  `contenus/accueil.json` : `versionActive`, ou la version d'une bascule dont l'heure est passée ; (3) fichier absent, illisible, injoignable
  (2,5 s au plus), version inconnue → **v1**, sans rien d'anormal à l'écran.
- Le réglage est demandé **dès la tête de page** (`cache: 'no-store'`), en même temps que l'affiche ; l'**affiche reste cachée** (classe
  `accueil-attente`) jusqu'à la décision, puis prend les fichiers de la version choisie (en v2 : montrée une fois l'image v2 chargée). Jamais
  d'affiche ni de vidéo v1 qui démarre puis saute en v2. Filet : si le module ne tourne pas, la tête de page montre l'affiche v1 au bout de 3 s.
- Vidéo (`js/accueil-video.js`) : fichiers et instant de reprise de la version choisie ; tir (`js/accueil-tir.js`) : instants et durée de
  la version affichée (flash du cadre, coup de feu). L'entrée VHS, la musique et le reste de l'accueil ne changent pas.
- **Aucun paramètre d'adresse n'affiche la v2** (il n'en existait pas pour l'accueil ; `?video=0` de l'atelier v1 ne fait que couper la vidéo).
- Mouvement réduit : affiche fixe de la version affichée, aucune vidéo. La v2 n'est téléchargée que si elle est affichée.
- `contenus/accueil.json` créé : `"versionActive": "v1"`, `"bascule": null` ; format dans `Docs/ref/contenus.md`.
- **Pages de travail retirées** (ligne facultative gardée par le propriétaire) : `scene-v2/apercu.html`, `scene-v2/planche.html` et leurs
  fichiers propres (`js/apercu.js`, `css/apercu.css`, `css/planche.css`, `planche/`, `outils/planche.mjs`) ; `scene-v2/index.html` et tout ce
  qui fabrique les vidéos sont gardés. L'historique de la planche est passé en bas de `Docs/ref/scene-accueil-v2.md` ; `scene-v2/outils/verifier.mjs`,
  `outils/verifier-lot-4a.mjs`, `outils/scene/` et `Docs/ref/armes.md` mis à jour.

### C — Serveur (`serveur/src/accueil.js`)
- `GET /api/admin/accueil` et `PUT /api/admin/accueil` (jeton obligatoire), sur le modèle des armes : lecture de `contenus/accueil.json`
  (bascule passée vue comme faite, fichier absent ou illisible → v1), écriture par un commit « Z-Survival admin » sur `main` (même jeton
  GitHub), **409** si le fichier a changé depuis la lecture. Refus (400) : version inconnue, date invalide, passée ou à plus d'un an, bascule
  vers la version déjà active, champ inconnu. La date est réécrite à l'heure de Paris avec son décalage (`2026-12-24T18:00:00+01:00`).
- Tests : `serveur/tests/accueil.test.js` (12 nouveaux, dont heure d'été / d'hiver, conflit, illisible, absent, aucun secret dans le
  journal, mise en forme de `contenus/accueil.json` identique à celle du serveur) ; **107/107** avec tous les anciens.

### D — Admin : menu « Accueil »
- **Pages du site → Accueil** (après les boutons existants, inchangés) : version affichée au public en clair ; **lecteur des vidéos v2**
  (Téléphone / Ordinateur) ; **Voir le nouvel accueil sur cet appareil ↗** (indicateur 2 h au plus, jamais au-delà de la session, ouvre le
  site) et **Arrêter l'aperçu**, avec le rappel « Seul cet appareil voit le nouvel accueil » ; **Activer le nouvel accueil maintenant** (message
  sur la minute de mise en ligne et le cache des visiteurs) ; **Programmer l'activation** (date, heure de Paris, récapitulatif « Le nouvel
  accueil apparaîtra le … à … », conseil des 15 minutes) ; **Annuler la programmation** ; **Revenir à l'ancien accueil**. Confirmation avant
  chaque bascule ; date gardée si la session expire ; zones de toucher de 44 px ; utilisable au téléphone.
- La CSP de l'admin autorise maintenant `media-src 'self'` (lecteur vidéo).
- Mode d'emploi : `Docs/ref/admin.md`, section 12.

## Vérifications (copie exacte de ce que publie le workflow, servie à la racine ; serveur local sur SQLite, API GitHub simulée)
Tailles : téléphone 375 × 667 et 320 × 568, paysage 667 × 375, ordinateur 1440 × 900, avec et sans mouvement réduit.
- **`node outils/video/verifier-versions.mjs`** (nouveau) : **86/86**, à la racine et avec `--sous-dossier` (86/86) :
  - **réglage du dépôt (v1)** : à chaque taille, avec et sans mouvement réduit, vidéo et affiche v1, **aucune requête vers `img/accueil-v2/`**,
    tirs suivis aux instants de la v1 ; mouvement réduit : affiche seule, aucune vidéo ;
  - **aucun paramètre d'adresse** n'affiche la v2 : `?accueil=v2`, `?v2`, `?version=v2`, `?accueil=2`, `?apercu=v2`, `?apercu=accueil`,
    `?scene=v2`, `#v2` → v1 ;
  - **aperçu de l'admin** : indicateur valable → v2 sur cet appareil (375 et 1440 px) ; expiré, de plus de 2 heures, mal formé, version
    inconnue → v1 (et l'indicateur est effacé) ; posé puis retiré → v1 ; autre navigateur sans indicateur → v1 ;
  - **réglage v2** : à chaque taille, avec et sans mouvement réduit, v2 **sans jamais montrer la v1** (relevé image par image de l'affiche
    visible et de la vidéo), aucune vidéo v1 demandée, tirs suivis aux instants de la v2, boucle de 8 s ; en lecture, tirs reçus à **2,6 et
    5,2 s** (tolérance 0,1 s) avec le flash du cadre ;
  - **bascule programmée** (horloge du navigateur simulée) : 1 h et 1 min avant l'heure → v1 ; 1 min et un jour après → v2 ; bascule de retour
    vers la v1 passée → v1 ;
  - **fichier absent (404), illisible, injoignable, vide, version inconnue, bascule mal formée → v1**, sans erreur visible ni erreur console ;
  - empreintes de `img/accueil/` égales à `fabrication.json` (**vidéos v1 inchangées**) ; celles de `img/accueil-v2/` aussi ; tous les
    fichiers de la table des versions existent.
- **`node outils/admin/verifier-accueil-admin.mjs`** (nouveau, banc local) : **44/44** : boutons existants de « Pages du site » inchangés,
  « Accueil » après eux ; v1 affichée en clair ; lecteur v2 téléphone (1080 × 1920) et ordinateur (1920 × 1080), lus ; aperçu : indicateur
  posé (2 h au plus), site ouvert en v2 dans un nouvel onglet, autre navigateur en v1, arrêt → v1 ; date passée refusée (page et serveur),
  version inconnue refusée ; programmation (appareil réglé sur New York : date bien écrite à l'heure de Paris, `+01:00`), récapitulatif,
  confirmation, commit « Z-Survival admin », site v1 deux minutes avant l'heure et v2 deux minutes après ; annulation ; activation immédiate
  (site en v2), retour à la v1 (fichier revenu à l'identique) ; conflit refusé sans rien écraser ; expiration de session (date gardée et
  rouverte) ; 320, 375 et 1440 px sans débordement, commandes de 44 px au moins ; aucune erreur console ; aucun secret dans le journal.
- **Serveur** : `npm test` dans `serveur/` : **107/107** (95 anciens + 12 nouveaux).
- **Raccord de la boucle des vidéos v2** (images décodées par ffmpeg, réduites, écart moyen en niveaux de gris) : 16:9 jonction **0,48** pour
  des écarts entre images voisines de 0,45 en moyenne (médiane 0,34) ; 9:16 jonction **0,38** pour 0,47 (médiane 0,30) : la jonction ne se
  distingue pas d'un passage d'image ordinaire. 240 images, 30 im/s, H.264 High, `yuv420p`.
- **Reste du site inchangé** (réglage du dépôt) : accueil `verifier-accueil.mjs` **174/174** ; musique et navigation `verifier-site.mjs`
  **158/158** ; actualités `verifier-actus.mjs` **248/248** ; bandeau **29/29** ; armes `verifier-armes.mjs` **324/324** ; page « Armes » de
  l'admin **36/36** (seule adaptation : « Accueil » vient maintenant après « Armes ») ; boutons « ← Articles » `verifier-retour.mjs` **39/39**
  (écran « Accueil » ajouté) ; lot 3f **32/32** ; lot 4a **85/85** (les deux pages retirées de `scene-v2/` ne sont plus dans sa liste) ; lot 4b
  **26/26** ; scène v2 `scene-v2/outils/verifier.mjs` **41/41** (boucle, tirs à 2,6 et 5,2 s, verrou, `scene/` et `img/accueil/` identiques à
  `main`).
- Aucun chemin qui commence par « / », aucun secret dans le dépôt.

## Limites
- **« Maintenant » prend environ une minute** : le temps que GitHub Pages republie le site après le commit.
- **Cache des visiteurs** : le réglage est lu hors du cache du navigateur, mais le CDN de GitHub Pages peut servir l'ancien fichier quelques
  minutes ; une page déjà ouverte change de version au prochain chargement.
- **Programmation** : c'est l'**heure de l'appareil du visiteur** qui compte (une horloge décalée de quelques minutes décale d'autant) ; la
  bascule n'a besoin d'aucun serveur à l'heure dite (le fichier la contient déjà).
- **Fichiers v2 lisibles par qui connaît leur adresse** (`img/accueil-v2/`, publiés), et l'aperçu peut se poser à la main dans le navigateur
  par qui connaît son format : l'interrupteur décide de ce que voit le public, ce n'est pas un secret.
- En v2, l'affiche v1 (inscrite dans le HTML, 37 à 45 Kio) est quand même téléchargée, jamais montrée.
- **Aperçu de partage** (Discord, WhatsApp…) resté sur l'image v1 (`img/partage.jpg`).
- Testé dans Chromium (Playwright) seulement.

## Retour du propriétaire : un menu pour toutes les versions (branche `accueil-versions-menu`)
« Il y aura d'autres évolutions avec le temps : je veux qu'on puisse choisir le tout au fur et à mesure qu'elles vont se rajouter. »
- **Menu « Accueil » de l'admin** : une **fiche par version** de la table `VERSIONS_ACCUEIL`, la plus récente en haut (numéro, titre,
  description, repères « Montrée au public », « Programmée », « Aperçu sur cet appareil ») ; sur chaque fiche : **Regarder la vidéo**
  (téléphone / ordinateur, rien de téléchargé avant l'ouverture), **Voir sur cet appareil ↗**, **Montrer au public maintenant** (aussi pour
  revenir à une ancienne version), **Programmer…**. **Programmer un changement** : version à montrer (toutes sauf celle du moment), date et
  heure de Paris, récapitulatif « L'accueil « v2 · Accueil 1942 » apparaîtra le … à … ». « Annuler la programmation » dans la carte du public.
- **Table** : chaque version a un `titre` et une `description` (libellés de l'admin, en français ; v1 « Accueil d'origine », v2 « Accueil 1942 »).
- **Serveur** : les versions acceptées sont les clés de la table, **relues dans `js/accueil-boucle.js` du dépôt** à chaque lecture et
  écriture : une v3 ajoutée au site est acceptée dès sa fusion, sans redéployer le serveur (table illisible : seule la v1). `GET` renvoie
  aussi `versions`. Tests **109/109** (dont la lecture de la table et une v3 ajoutée).
- **Fabrication des vidéos** : `outils/video/fabriquer.mjs` lit aussi la table (scène, dossier de sortie, temps) : `--scene=v3` marchera sans
  retouche ; image rendue de la v2 identique au bit près.
- **Ajouter une version** : une entrée de plus dans la table (marche à suivre : `Docs/ref/scene-accueil-v2.md`, « Ajouter une nouvelle
  version de l'accueil »). Mode d'emploi : `Docs/ref/admin.md`, section 12.
- Vérifications : `outils/admin/verifier-accueil-admin.mjs` **56/56** (fiches dans l'ordre, titres de la table, vidéos des deux versions,
  aperçu, programmation à l'heure de Paris, montrer v2 puis revenir à v1 depuis sa fiche, **v3 d'essai ajoutée à la table : elle apparaît en
  haut, le serveur l'accepte et le site la montre**, conflit, expiration de session, 320 / 375 / 1440 px, 44 px) ; versions de l’accueil `verifier-versions.mjs` **86/86** ; boutons « ← Articles » **39/39** ; serveur **109/109**.

## État git
- Commits `accueil-v2-interrupteur A` à `E` sur la branche `accueil-v2-interrupteur`, PR vers `main` fusionnée par l'agent (règle de
  `CLAUDE.md`).
- Tag `lot-5b` créé en local ; **son push est refusé par l’environnement** (« the remote end hung up unexpectedly »), comme pour les lots précédents.

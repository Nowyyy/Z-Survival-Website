# Vidéos de l'accueil — fabrication (lot 2b)

`fabriquer.mjs` transforme la scène 3D de l'accueil (`scene/index.html`, cadrage **B** retenu au lot 1) en deux vidéos en boucle
de 8 s, plus une affiche (image fixe) par format. La page d'accueil du site ne charge jamais Three.js ni rien de `scene/` : elle lit
seulement ces fichiers.

| Fichier (`img/accueil/`) | Format | Usage |
|---|---|---|
| `accueil-16x9.mp4`, `accueil-16x9.webp` | 1920 × 1080 (cadrage B paysage) | écran en paysage (ordinateur, téléphone tourné) |
| `accueil-9x16.mp4`, `accueil-9x16.webp` | 1080 × 1920 (cadrage B portrait) | écran en portrait (téléphone, tablette debout) |
| `fabrication.json` | — | réglages et empreintes SHA-256 des fichiers produits |

## Lancer

```bash
node outils/video/fabriquer.mjs
```

- Prérequis : Node 18 ou plus, Playwright avec son Chromium, ffmpeg avec `libx264` et `libwebp`.
- Durée : environ 8 minutes (les deux formats sont rendus en même temps, un Chromium chacun ; rendu logiciel, sans carte graphique).
- Options : `--formats=ordinateur` ou `--formats=telephone` (un seul format) ; `--sans-rendu` (réencode les images déjà rendues,
  pour essayer d'autres réglages d'encodage) ; `--nettoyer` (efface les images rendues, environ 1 Go, dans `outils/video/rendu/`,
  dossier non suivi par git).

## Scène v2 (lot 5a ; vidéos publiées au lot 5b)

Par défaut, le script fabrique la vidéo de la **v1** (`scene/`), celle de l'accueil public, exactement comme avant. L'option `--scene=v2`
rend la scène v2 (`scene-v2/`, `Docs/ref/scene-accueil-v2.md`) avec les mêmes réglages et écrit ses fichiers dans **`img/accueil-v2/`**
(lot 5b), avec `fabrication.json` (empreintes, commit de la copie du jeu). `img/accueil/` n'est jamais touché par la v2, ni le réglage de la
version affichée (`contenus/accueil.json`, menu « Accueil » de l'admin) : refabriquer les vidéos v2 ne change donc pas ce que voient les
visiteurs, sauf si la v2 est déjà activée (ils voient alors la nouvelle vidéo à la publication).

```bash
node outils/video/fabriquer.mjs --scene=v2
```

Scène, dossier de sortie et temps de la boucle (durée, tirs, affiche) : entrée de la version dans la table `VERSIONS_ACCUEIL` de
`js/accueil-boucle.js` ; une version ajoutée à la table (v3…) se fabrique avec `--scene=v3`, sans rien changer ici.
Lot 5b : les vidéos v2 refaites le 29/11/2026 ont **exactement les mêmes empreintes** que celles fabriquées le 20/11/2026 (branche
`video-v2-en-attente`) : la fabrication est reproductible dans ce conteneur.

Contrôle sans rien fabriquer : `--images=0,57,156` rend seulement ces images (dans `outils/video/rendu/`, ou `rendu/v2/` pour la v2), sans
encoder ni toucher aux fichiers de sortie ; deux exécutions doivent donner des PNG identiques au bit près.

## Méthode

1. **Copie publiée** : le script sert une copie exacte de ce que publie `.github/workflows/pages.yml` (`outils/copie-publiee.mjs`),
   sous `/Z-Survival-Website/`, comme GitHub Pages.
2. **Rendu image par image, pas de temps fixe** : la scène est ouverte avec `?cadrage=B&format=paysage|portrait&capture=1&w=…&h=…`
   (taille exacte, pixel ratio 1, aucune boucle d'animation). Pour l'image k, le script appelle `window.__scene.rendre(k / 30)` puis
   récupère le PNG du canvas : le temps de calcul (environ 1 s par image ici) ne change rien à l'image. Toute la scène est une fonction
   du temps de la boucle (lot 1) : aucune horloge, aucun hasard.
3. **Exactement un tour** : 240 images, de t = 0 à t = 8 s − 1/30 s. La dernière image n'est pas la copie de la première ; la vidéo
   en boucle enchaîne donc 7,967 s → 0 s comme deux images voisines (vérifié par `outils/video/verifier-accueil.mjs`).
4. **Encodage** (ffmpeg) : H.264 **High 4.0**, `yuv420p`, BT.709, **deux passes** à 2,6 Mbit/s (plafond 4,2 Mbit/s), une image clé
   toutes les 2 s (reprise rapide au même instant quand on tourne l'écran), **sans piste son** (`-an`), **faststart** (index en tête
   de fichier : la lecture démarre avant la fin du téléchargement), métadonnées retirées, encodage déterministe (`-threads 1`,
   `bitexact`). Lisible partout, Safari de l'iPhone compris.
5. **Affiche** : l'image de `TEMPS_AFFICHE` (1,9 s : bras du zombie tendu, bouche ouverte, loin des éclairs des tirs), en WebP qualité 78. Le site
   démarre la vidéo à ce même instant : le passage de l'affiche à la vidéo ne se voit pas.

## Temps partagés

Toutes les valeurs de temps sont dans **`js/accueil-boucle.js`**, lu à la fois par ce script, par la scène (`scene/js/boucle.js`,
`scene/js/tir.js`) et par le site (`js/accueil-video.js`, `js/accueil-tir.js`) :
`DUREE_BOUCLE = 8`, **`TEMPS_TIR = 5.2`** et **`TEMPS_TIR_P2 = 2.6`** (réunis dans `TEMPS_TIRS`), `IMAGES_PAR_SECONDE = 30`,
`TEMPS_AFFICHE = 1.9`.
Si l'une change, relancer ce script : le site suit tout seul.

## Reproductibilité

Une nouvelle exécution redonne les mêmes images et les mêmes fichiers : comparer les empreintes de `img/accueil/fabrication.json`
avant et après (`git diff img/accueil/fabrication.json` ne doit rien montrer). Le rendu dépend de la version de Chromium (SwiftShader) et
de ffmpeg : avec d'autres versions, les images peuvent différer de quelques niveaux de gris, sans que la vidéo change d'aspect.

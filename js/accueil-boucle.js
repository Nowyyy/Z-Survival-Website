// Boucle de l'image animée de l'accueil (lot 2b) : SEULES valeurs de temps partagées par la fabrication de la vidéo
// (outils/video/fabriquer.mjs, la scène 3D scene/js/boucle.js et scene/js/tir.js) et par le site (js/accueil-video.js,
// js/accueil-tir.js). Module pur (aucun DOM) : il est aussi lu par Node. Voir Docs/ref/scene-accueil.md.
export const DUREE_BOUCLE = 8; // secondes : un tour de la scène, donc de la vidéo
export const TEMPS_TIR = 5.2; // secondes : coup de feu du personnage 1 dans chaque tour
export const TEMPS_TIR_P2 = 2.6; // secondes : coup de feu du personnage 2 sur le zombie, bras tendu (il retombe, la tête au sol)
// Tirs que le site suit sur la vidéo (flash du cadre, son), dans l'ordre du tour.
export const TEMPS_TIRS = [TEMPS_TIR_P2, TEMPS_TIR];
export const IMAGES_PAR_SECONDE = 30; // cadence de la vidéo (240 images par tour)
export const TEMPS_AFFICHE = 1.9; // secondes : instant de l'image fixe (affiche ; bras du zombie tendu, bouche ouverte), loin des éclairs des tirs
// Les constantes ci-dessus sont celles de la v1 (scene/, vidéos de img/accueil/), gardées telles quelles pour la scène v1.

// Versions de l'accueil (lot 5b) : TABLE UNIQUE de tout ce qui diffère entre la v1 et la v2 (fichiers des vidéos et des affiches, instants
// des tirs, durée de la boucle, instant de l'affiche). Le site (js/accueil-version.js, js/accueil-video.js, js/accueil-tir.js) suit
// l'entrée de la version affichée : flash du cadre et coup de feu aux instants de CETTE version. La scène v2 (scene-v2/js/boucle.js,
// scene-v2/js/tir.js) et la fabrication de ses vidéos (outils/video/fabriquer.mjs --scene=v2) lisent l'entrée v2.
// Une nouvelle version (v3, v4…) : UNE entrée de plus ici, avec ses vidéos (outils/video/fabriquer.mjs) ; rien d'autre à changer.
// Le menu « Accueil » de l'admin la liste toute seule (titre, description, vidéos), et le serveur (serveur/src/accueil.js) relit les clés
// de cette table dans le dépôt pour accepter la nouvelle version : garder la forme « vN: Object.freeze({ », deux espaces devant.
// titre, description : libellés du menu « Accueil » de l'admin (en français, comme toute l'admin), jamais affichés sur le site.
export const VERSIONS_ACCUEIL = Object.freeze({
  v1: Object.freeze({
    titre: 'Accueil d’origine',
    description: 'La vidéo d’origine (lot 2b) : pistolets, hélicoptère en flammes.',
    scene: 'scene', // atelier de la scène (lot 1) ; vidéo publique depuis le lot 2b
    duree: DUREE_BOUCLE,
    tirs: TEMPS_TIRS,
    affiche: TEMPS_AFFICHE,
    videos: Object.freeze({
      portrait: Object.freeze({ mp4: 'img/accueil/accueil-9x16.mp4', affiche: 'img/accueil/accueil-9x16.webp' }),
      paysage: Object.freeze({ mp4: 'img/accueil/accueil-16x9.mp4', affiche: 'img/accueil/accueil-16x9.webp' }),
    }),
  }),
  v2: Object.freeze({
    titre: 'Accueil 1942',
    description: 'Kar98k et Colt du jeu, tenues et décor de 1942 : avion écrasé en flammes, aile plantée, projecteur (lot 5a).',
    scene: 'scene-v2', // lot 5a : Kar98k, Colt, tenues et décor d'époque (Docs/ref/scene-accueil-v2.md)
    duree: 8, // secondes
    tirs: Object.freeze([2.6, 5.2]), // personnage 2 au Colt, puis personnage 1 au Kar98k (scene-v2/js/tir.js : TIR_P2, TIR)
    affiche: 1.9, // secondes : bras du zombie tendu, loin des deux éclairs
    videos: Object.freeze({
      portrait: Object.freeze({ mp4: 'img/accueil-v2/accueil-9x16.mp4', affiche: 'img/accueil-v2/accueil-9x16.webp' }),
      paysage: Object.freeze({ mp4: 'img/accueil-v2/accueil-16x9.mp4', affiche: 'img/accueil-v2/accueil-16x9.webp' }),
    }),
  }),
});
export const VERSION_PAR_DEFAUT = 'v1'; // version affichée tant que rien d'autre n'est réglé (ou si le réglage est illisible)
// Aperçu de l'admin (lot 5b) : indicateur posé dans le navigateur (localStorage) par admin/admin.js après connexion, lu par
// js/accueil-version.js : { version, jusqua (instant de fin, ms) }, valable 2 heures au plus, pour CET appareil seulement.
export const CLE_APERCU = 'z-survival-site.apercu-accueil';
export const DUREE_APERCU_MAX_MS = 2 * 3600 * 1000;

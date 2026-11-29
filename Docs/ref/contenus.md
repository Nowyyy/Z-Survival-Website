# Contenus modifiables sans toucher au code

Certains contenus du site sont rangés dans des **fichiers de données** (dossier `contenus/`, publié tel quel) plutôt que dans le code.
Aujourd'hui on les modifie directement sur GitHub ; plus tard, une **interface d'administration** les modifiera (même principe que le jeu,
qui prévoit une base de données Turso et une interface d'administration pour les contenus de son menu : `Docs/ref/menu-principal.md` du
jeu). Le jour venu, seule la **source** change (un fichier aujourd'hui, l'adresse de l'API demain) : le format reste le même.

Exception assumée à la règle « tous les textes dans `js/textes.js` » : ces contenus changent souvent et doivent pouvoir être réglés sans
développeur. Les libellés fixes (par exemple l'étiquette « Alerte ») restent dans `js/textes.js`.

## Bandeau d'alerte de l'accueil — `contenus/bandeau.json`

```json
{
  "version": 1,
  "messages": [
    { "id": "couvre-feu", "actif": true, "fr": "Couvre-feu : restez à l’abri jusqu’à l’aube", "en": "Curfew: stay inside until dawn" }
  ]
}
```

- `id` : identifiant unique, sans espace (sert à reconnaître un message, par exemple pour l'interface d'administration).
- `actif` : `false` cache le message sans le supprimer.
- `fr`, `en` : le texte dans chaque langue, **texte brut** (pas de HTML). Sans anglais, le français est affiché.
- Les messages défilent dans l'ordre du fichier. La vitesse reste la même quelle que soit la longueur (environ 70 px par seconde).
- Fichier illisible ou aucun message actif : pas de bandeau (l'accueil reprend sa mise en page sans bandeau).
- Lecture : `js/accueil-bandeau.js`, constante `SOURCE_BANDEAU`.
- Lot 3b : quand des articles sont publiés (page d'administration, `Docs/ref/admin.md`), le **titre du dernier article** passe en
  tête du bandeau (« Dernière transmission : … »), avec un lien vers l'article (`#actu/<slug>`).

### Modifier les messages depuis l'admin (lot 3d, le plus simple)
Page d'administration → **Pages du site** → **Modifier le bandeau d’alerte** (`Docs/ref/admin.md`, section 9) : textes FR / EN, affiché ou
caché, ordre, ajout et suppression, aperçu. Le serveur réécrit ce fichier dans le dépôt (même format, un message par ligne, commit
« Z-Survival admin » sur `main`) ; le site est republié en une minute environ. Le site lit toujours le fichier : il n'attend jamais le
serveur pour afficher le bandeau.

### Modifier les messages à la main sur GitHub (toujours possible)
1. Ouvrir https://github.com/Nowyyy/Z-Survival-Website/blob/main/contenus/bandeau.json
2. Cliquer sur le crayon (« Edit this file »).
3. Changer les textes entre guillemets, ajouter ou retirer un bloc `{ … }` (attention aux virgules entre les blocs).
4. « Commit changes » sur `main`. Le site est republié en une minute environ.

### Choix faits pour l'interface d'administration (lot 3d)
- Elle écrit **ce fichier** (pas une base de données) : le site n'a pas besoin du serveur pour le bandeau, et `SOURCE_BANDEAU` ne change pas.
- Connexion : celle de l'admin. Ordre : celui de la liste. Si quelqu'un a modifié le fichier entre-temps, l'enregistrement est refusé
  (aucune écriture à l'aveugle).
- Pas encore de dates de début et de fin par message (un message se cache ou se montre à la main).

## Armes de la section Armes — `contenus/armes.json` (lot 6a)

Noms, catégories, ordre et descriptions FR / EN des armes du jeu (section Armes, en coulisses derrière l'interrupteur
`SECTION_ARMES_ACTIVE`). Mis à jour par `node outils/armes/copier-armes.mjs`, qui ne touche jamais aux descriptions. Format et marche à
suivre : `Docs/ref/armes.md`.

## Version de l'accueil — `contenus/accueil.json` (lot 5b)

Choisit la version de l'accueil : **v1** (la vidéo d'origine, `img/accueil/`), **v2** (la scène v2, `img/accueil-v2/`), puis chaque version
ajoutée à la table `VERSIONS_ACCUEIL` de `js/accueil-boucle.js`. Réglé depuis la page d'administration (**Pages du site → Accueil**,
`Docs/ref/admin.md`, section 12), qui le réécrit par le serveur (commit « Z-Survival admin »
sur `main`, refus 409 si le fichier a changé entre-temps), comme le bandeau et les armes.

```json
{
  "_aide": "…",
  "versionActive": "v1",
  "bascule": { "version": "v2", "le": "2026-12-24T18:00:00+01:00" }
}
```

- `versionActive` : `"v1"`, `"v2"`… (une clé de `VERSIONS_ACCUEIL`), la version affichée tant qu'aucune bascule n'est passée.
- `bascule` : `null` (rien de programmé), ou une bascule programmée : `version` visée et `le`, **date ISO 8601 avec son décalage**, écrite
  à l'heure de Paris (`+01:00` l'hiver, `+02:00` l'été). Passé cet instant (horloge de l'appareil du visiteur), le site affiche `version`.
  Le serveur refuse une version absente de la table du site (qu'il relit dans le dépôt), une date invalide, passée ou à plus d'un an, et une bascule vers la version déjà active.
- **Fichier absent, illisible ou injoignable, version inconnue → v1**, sans rien afficher d'anormal.
- Lecture : `js/accueil-version.js` (`SOURCE_ACCUEIL`), demandée dès la tête de page en contournant le cache du navigateur
  (`cache: 'no-store'`), **avant** de poser la source de la vidéo. Ce que change chaque version (fichiers, instants des tirs, durée de la
  boucle) : table `VERSIONS_ACCUEIL` de `js/accueil-boucle.js`.
- Aucun paramètre d'adresse ne change la version. Seule exception, pour l'admin : l'aperçu sur un appareil (localStorage, 2 heures au plus).
- À la main sur GitHub (toujours possible) : même marche à suivre que le bandeau ; garder les guillemets et le décalage de la date.

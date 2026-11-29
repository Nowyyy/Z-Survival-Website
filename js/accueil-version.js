// Accueil : choix de la version affichée, v1 ou v2 (lot 5b). Ce que chaque version change (vidéos, affiches, instants des tirs, durée de la
// boucle) est dans UNE table : VERSIONS_ACCUEIL (js/accueil-boucle.js).
// Règle, prise UNE fois au chargement, AVANT de poser la source de la vidéo (jamais de v1 qui démarre puis saute en v2) :
//  1. aperçu de l'admin sur CET appareil (localStorage, posé par admin/ après connexion, 2 heures au plus) → la version de l'aperçu ;
//  2. sinon le réglage public, contenus/accueil.json (modifié depuis l'admin, lot 5b ; lu en contournant le cache du navigateur) :
//     versionActive, ou la version d'une bascule programmée dont l'heure est passée (horloge de l'appareil) ;
//  3. fichier absent, illisible, injoignable ou trop lent, version inconnue → v1 (VERSION_PAR_DEFAUT), sans rien afficher.
// AUCUN paramètre d'adresse ne change la version.
// Le fichier est demandé dès la tête de page (script en ligne d'index.html : window.__zsReglageAccueil), en même temps que l'affiche ;
// l'affiche reste cachée (classe accueil-attente sur <html>) jusqu'à la décision, puis prend les fichiers de la version choisie.
// Filet : si ce module ne tourne pas (navigateur trop ancien), le script de tête montre l'affiche v1 au bout de 3 s et fige la v1.
// La v2 n'est téléchargée (affiche, vidéo) que si elle est choisie. Mouvement réduit : affiche de la version choisie, aucune vidéo.
import { CLE_APERCU, DUREE_APERCU_MAX_MS, VERSIONS_ACCUEIL, VERSION_PAR_DEFAUT } from './accueil-boucle.js';

export const SOURCE_ACCUEIL = 'contenus/accueil.json';
const ATTENTE_MAX_MS = 2500; // réglage pas encore arrivé : v1 (le filet du script de tête attend 3 s)
const MOTIF_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

const connue = (v) => typeof v === 'string' && Object.hasOwn(VERSIONS_ACCUEIL, v);

/** Version d'après le réglage public (contenu de contenus/accueil.json) à l'instant maintenant (ms). */
export function versionDuReglage(doc, maintenant = Date.now()) {
  if (!doc || typeof doc !== 'object') return VERSION_PAR_DEFAUT;
  const b = doc.bascule;
  if (b && typeof b === 'object' && connue(b.version) && MOTIF_ISO.test(String(b.le))) {
    const le = Date.parse(b.le);
    if (Number.isFinite(le) && le <= maintenant) return b.version;
  }
  return connue(doc.versionActive) ? doc.versionActive : VERSION_PAR_DEFAUT;
}

/** Aperçu de l'admin valable sur cet appareil : sa version, sinon null (absent, expiré, trop long, illisible). */
export function versionApercu(maintenant = Date.now()) {
  let brut = null;
  try { brut = window.localStorage.getItem(CLE_APERCU); } catch { return null; } // stockage indisponible : pas d'aperçu
  if (!brut) return null;
  try {
    const a = JSON.parse(brut);
    const reste = Number(a?.jusqua) - maintenant;
    if (connue(a?.version) && reste > 0 && reste <= DUREE_APERCU_MAX_MS) return a.version;
  } catch { /* mal formé */ }
  try { window.localStorage.removeItem(CLE_APERCU); } catch { /* sans effet */ } // expiré ou mal formé : effacé
  return null;
}

function lireReglage() {
  const demande = window.__zsReglageAccueil // lancée par la tête de page
    ?? fetch(SOURCE_ACCUEIL, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const delai = new Promise((ok) => { setTimeout(() => ok(null), ATTENTE_MAX_MS); });
  return Promise.race([Promise.resolve(demande).catch(() => null), delai]);
}

const ATTENTE_AFFICHE_MS = 4000; // nouvelle affiche lente : montrée quand même au bout de ce délai

// Affiche de la version (sources du <picture> d'index.html), remplacée seulement si elle diffère (v1 : rien ne change, montrée aussitôt).
// Si elle change, elle reste cachée jusqu'à ce que la nouvelle image soit chargée : le navigateur garderait sinon l'ancienne à l'écran
// pendant le chargement. Retour : promesse résolue quand l'affiche peut être montrée.
function poserAffiche(version) {
  const picture = document.querySelector('.accueil-affiche');
  const source = picture?.querySelector('source');
  const img = picture?.querySelector('img');
  if (!img) return Promise.resolve();
  const { portrait, paysage } = version.videos;
  const change = (source && source.getAttribute('srcset') !== portrait.affiche) || img.getAttribute('src') !== paysage.affiche;
  if (!change) return Promise.resolve();
  const chargee = new Promise((ok) => {
    img.addEventListener('load', ok, { once: true });
    img.addEventListener('error', ok, { once: true });
    setTimeout(ok, ATTENTE_AFFICHE_MS);
  });
  if (source) source.setAttribute('srcset', portrait.affiche);
  img.setAttribute('src', paysage.affiche);
  return chargee;
}

async function decider() {
  const html = document.documentElement;
  const apercu = versionApercu();
  let nom;
  let origine;
  if (apercu) {
    nom = apercu;
    origine = 'apercu';
  } else {
    const doc = await lireReglage();
    nom = versionDuReglage(doc);
    origine = doc ? 'reglage' : 'defaut';
  }
  if (html.dataset.accueil && html.dataset.accueil !== nom) {
    // Filet du script de tête déjà passé (affiche v1 montrée) : on garde la v1 jusqu'au prochain chargement.
    nom = html.dataset.accueil;
    origine = 'filet';
  }
  const version = VERSIONS_ACCUEIL[nom];
  html.dataset.accueil = nom;
  poserAffiche(version).then(() => html.classList.remove('accueil-attente'));
  return { nom, origine, version };
}

/** Décision unique de la page : promesse de { nom: 'v1' | 'v2', origine, version (entrée de VERSIONS_ACCUEIL) }. */
export const versionAccueil = decider().catch(() => {
  document.documentElement.classList.remove('accueil-attente');
  document.documentElement.dataset.accueil = VERSION_PAR_DEFAUT;
  return { nom: VERSION_PAR_DEFAUT, origine: 'defaut', version: VERSIONS_ACCUEIL[VERSION_PAR_DEFAUT] };
});

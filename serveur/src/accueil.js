// Version de l'accueil du site (lot 5b, demande du propriétaire) : v1 (vidéo d'aujourd'hui) ou v2 (scène v2 du lot 5a), activée depuis la
// page d'administration tout de suite ou à une date et une heure programmées (heure de Paris).
// Le réglage reste dans le fichier du site contenus/accueil.json (format de Docs/ref/contenus.md, lu par js/accueil-version.js) : le serveur
// le lit et le réécrit dans le dépôt par l'API GitHub (même jeton que les images, GITHUB_JETON_IMAGES), un commit « Z-Survival admin » sur
// main, comme le bandeau (bandeau.js) et les armes (armes.js). GitHub Pages republie le site environ une minute plus tard.
// Une bascule programmée n'a besoin d'aucun serveur à l'heure dite : le fichier la contient déjà, et c'est le navigateur du visiteur qui
// l'applique quand l'heure est passée (horloge de son appareil).
// Écriture « optimiste » : l'admin renvoie l'empreinte (sha) du fichier qu'il a lu ; si le fichier a changé entre-temps, réponse 409.
import { AUTEUR, ErreurImage, clientGithub } from './images.js';
import { ErreurValidation } from './validation.js';

export const CHEMIN_ACCUEIL = 'contenus/accueil.json';
/** Versions connues : les mêmes que la table VERSIONS_ACCUEIL du site (js/accueil-boucle.js). */
export const VERSIONS_ACCUEIL = Object.freeze(['v1', 'v2']);
export const VERSION_PAR_DEFAUT = 'v1';
export const FUSEAU = 'Europe/Paris';
/** Une bascule se programme au plus un an à l'avance. */
export const AVANCE_MAX_MS = 366 * 24 * 3600 * 1000;

const AIDE = 'Version de l\'accueil du site, réglée depuis la page d\'administration (Pages du site → Accueil). versionActive : "v1" '
  + '(vidéo d\'origine) ou "v2" (scène v2). bascule : null, ou { "version": "v2", "le": date ISO 8601 avec son décalage, heure de Paris } : '
  + 'passé cet instant, le site affiche cette version. Fichier absent ou illisible : v1. Format : Docs/ref/contenus.md.';

// ISO 8601 complet avec décalage (ou Z) : 2026-12-24T18:00:00+01:00.
const MOTIF_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Décalage de l'heure de Paris sur l'heure universelle à l'instant ms, en minutes (60 l'hiver, 120 l'été). */
export function decalageParis(ms) {
  const morceaux = new Intl.DateTimeFormat('en-US', {
    timeZone: FUSEAU, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms));
  const v = Object.fromEntries(morceaux.map((m) => [m.type, Number(m.value)]));
  const commeUtc = Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.second);
  return Math.round((commeUtc - Math.floor(ms / 1000) * 1000) / 60000);
}

/** Instant ms écrit en ISO 8601 à l'heure de Paris, avec son décalage : « 2026-12-24T18:00:00+01:00 ». */
export function isoParis(ms) {
  const d = decalageParis(ms);
  const l = new Date(Math.floor(ms / 1000) * 1000 + d * 60000);
  const p = (n) => String(n).padStart(2, '0');
  return `${l.getUTCFullYear()}-${p(l.getUTCMonth() + 1)}-${p(l.getUTCDate())}T${p(l.getUTCHours())}:${p(l.getUTCMinutes())}:${p(l.getUTCSeconds())}`
    + `${d >= 0 ? '+' : '-'}${p(Math.floor(Math.abs(d) / 60))}:${p(Math.abs(d) % 60)}`;
}

/** Date ISO 8601 avec décalage → ms ; NaN si le texte n'a pas cette forme ou n'est pas une vraie date. */
export function analyserDate(texte) {
  if (typeof texte !== 'string' || !MOTIF_ISO.test(texte)) return NaN;
  const ms = Date.parse(texte);
  if (!Number.isFinite(ms)) return NaN;
  // Refuse les dates impossibles que Date.parse accepterait en les décalant (31 février…) : jour et mois relus tels quels.
  const [, a, m, j] = texte.match(/^(\d{4})-(\d{2})-(\d{2})/).map(Number);
  const jours = new Date(Date.UTC(a, m, 0)).getUTCDate();
  if (m < 1 || m > 12 || j < 1 || j > jours) return NaN;
  return ms;
}

/**
 * État du réglage tel que le voit le public à l'instant maintenant (même règle que le site, js/accueil-version.js) :
 * une bascule passée est appliquée. Retour : { versionActive, bascule, versionAffichee, basculeFaite }.
 * - versionActive : version affichée maintenant (bascule passée comprise) ; bascule : programmation encore à venir, ou null ;
 * - basculeFaite : { version, le } si une bascule programmée est passée (le fichier la contient encore), sinon null.
 */
export function etatAccueil(doc, maintenant) {
  const active = VERSIONS_ACCUEIL.includes(doc?.versionActive) ? doc.versionActive : VERSION_PAR_DEFAUT;
  const b = doc?.bascule;
  const ms = b && typeof b === 'object' ? analyserDate(b.le) : NaN;
  const bascule = Number.isFinite(ms) && VERSIONS_ACCUEIL.includes(b.version) ? { version: b.version, le: b.le } : null;
  if (bascule && ms <= maintenant) return { versionActive: bascule.version, bascule: null, versionAffichee: bascule.version, basculeFaite: bascule };
  return { versionActive: active, bascule, versionAffichee: active, basculeFaite: null };
}

/**
 * Contrôle le réglage envoyé par l'admin : { versionActive, bascule: null | { version, le }, sha }.
 * Refusés : version inconnue, date invalide, passée ou à plus d'un an, bascule vers la version déjà active.
 * La date est réécrite à l'heure de Paris, avec son décalage. Retour : { versionActive, bascule, sha }.
 */
export function validerAccueil(corps, maintenant) {
  if (!corps || typeof corps !== 'object' || Array.isArray(corps)) throw new ErreurValidation('Corps attendu : { versionActive, bascule, sha }.');
  const inconnus = Object.keys(corps).filter((k) => !['versionActive', 'bascule', 'sha'].includes(k));
  if (inconnus.length) throw new ErreurValidation(`Champ inconnu : ${inconnus[0]}.`);
  const { versionActive, bascule = null, sha = null } = corps;
  if (!VERSIONS_ACCUEIL.includes(versionActive)) throw new ErreurValidation(`Version inconnue : utilisez ${VERSIONS_ACCUEIL.join(' ou ')}.`);
  if (sha !== null && (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha))) throw new ErreurValidation('« sha » invalide : rechargez la page.');
  if (bascule === null) return { versionActive, bascule: null, sha };
  if (typeof bascule !== 'object' || Array.isArray(bascule)) throw new ErreurValidation('« bascule » doit valoir null ou { version, le }.');
  if (Object.keys(bascule).some((k) => !['version', 'le'].includes(k))) throw new ErreurValidation('« bascule » : seulement « version » et « le ».');
  if (!VERSIONS_ACCUEIL.includes(bascule.version)) throw new ErreurValidation(`Version programmée inconnue : utilisez ${VERSIONS_ACCUEIL.join(' ou ')}.`);
  if (bascule.version === versionActive) throw new ErreurValidation(`La version ${versionActive} est déjà affichée : rien à programmer.`);
  const ms = analyserDate(bascule.le);
  if (!Number.isFinite(ms)) throw new ErreurValidation('Date programmée invalide (attendu : date ISO 8601 avec décalage, par exemple 2026-12-24T18:00:00+01:00).');
  if (ms <= maintenant) throw new ErreurValidation('Cette date est déjà passée : choisissez une date et une heure à venir.');
  if (ms - maintenant > AVANCE_MAX_MS) throw new ErreurValidation('Date trop lointaine : un an à l’avance au plus.');
  return { versionActive, bascule: { version: bascule.version, le: isoParis(ms) }, sha };
}

/** Contenu du fichier : en-tête d'aide, la version active, la bascule (null ou sur une ligne). */
export function fichierAccueil({ versionActive, bascule }) {
  const b = bascule ? `{ "version": ${JSON.stringify(bascule.version)}, "le": ${JSON.stringify(bascule.le)} }` : 'null';
  return `{\n  "_aide": ${JSON.stringify(AIDE)},\n  "versionActive": ${JSON.stringify(versionActive)},\n  "bascule": ${b}\n}\n`;
}

/** Fichier tel qu'il est sur GitHub : { doc, sha, illisible }. Absent : doc null, sha null (le site affiche alors la v1). */
async function lireFichier(gh) {
  const r = await gh.appeler(CHEMIN_ACCUEIL, { avecRef: true });
  if (r.status === 404) return { doc: null, sha: null, illisible: false };
  if (r.status !== 200) throw gh.refuse(r.status);
  let json;
  try { json = await r.json(); } catch { throw new ErreurImage(502, 'Réponse de GitHub illisible.'); }
  const sha = typeof json?.sha === 'string' ? json.sha : null;
  try {
    const doc = JSON.parse(Buffer.from(String(json.content ?? ''), 'base64').toString('utf8'));
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('objet attendu');
    return { doc, sha, illisible: false };
  } catch {
    return { doc: null, sha, illisible: true }; // le site affiche la v1 ; un nouvel enregistrement réécrit le fichier
  }
}

/** Réglage pour l'admin. Retour : { versionActive, bascule, versionAffichee, basculeFaite, illisible, absent, sha, maintenant }. */
export async function lireAccueil({ config, fetchGithub, maintenant }) {
  const gh = clientGithub({ config, fetchGithub });
  const { doc, sha, illisible } = await lireFichier(gh);
  return { ...etatAccueil(doc, maintenant), illisible, absent: sha === null, sha, maintenant: isoParis(maintenant) };
}

/** Message du commit, lisible dans l'historique du dépôt. */
function messageCommit(avant, apres) {
  if (apres.bascule) {
    const [date, heure] = apres.bascule.le.split('T');
    const [a, m, j] = date.split('-');
    return `Accueil : bascule vers ${apres.bascule.version} programmée le ${j}/${m}/${a} à ${heure.slice(0, 5)} (heure de Paris)`;
  }
  if (avant.bascule && avant.versionActive === apres.versionActive) return `Accueil : programmation annulée (${apres.versionActive} reste affichée)`;
  return `Accueil : ${apres.versionActive} affichée`;
}

/** Écrit le réglage (relu sur GitHub d'abord) : un commit « Z-Survival admin ». Retour : état comme lireAccueil, plus commit. */
export async function ecrireAccueil({ config, fetchGithub, maintenant, versionActive, bascule, sha }) {
  const gh = clientGithub({ config, fetchGithub });
  const { doc, sha: actuel } = await lireFichier(gh);
  const conflit = () => new ErreurImage(409, 'Le réglage de l’accueil a été modifié ailleurs entre-temps (autre onglet ou GitHub). Rechargez la page, puis recommencez.');
  if (actuel !== sha) throw conflit();
  const avant = etatAccueil(doc, maintenant);
  const rep = await gh.appeler(CHEMIN_ACCUEIL, {
    methode: 'PUT',
    corps: {
      message: messageCommit(avant, { versionActive, bascule }),
      content: Buffer.from(fichierAccueil({ versionActive, bascule }), 'utf8').toString('base64'),
      branch: config.brancheGithub,
      author: AUTEUR,
      committer: AUTEUR,
      ...(sha ? { sha } : {}),
    },
  });
  if (rep.status === 409 || rep.status === 422) throw conflit();
  if (rep.status !== 200 && rep.status !== 201) throw gh.refuse(rep.status);
  let json = null;
  try { json = await rep.json(); } catch { /* sans corps lisible : sans gravité */ }
  const nouveau = json?.content?.sha ?? null;
  return {
    ...etatAccueil({ versionActive, bascule }, maintenant),
    illisible: false, absent: false, sha: nouveau, maintenant: isoParis(maintenant), commit: json?.commit?.sha ?? null,
  };
}

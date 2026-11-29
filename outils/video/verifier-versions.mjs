// Versions de l'accueil (lot 5b) : node outils/video/verifier-versions.mjs [--sous-dossier] [--en-ligne]
// Copie exacte de ce que publie le workflow (outils/copie-publiee.mjs), servie à la racine ; le réglage contenus/accueil.json est remplacé
// par Playwright selon le cas (fichier du dépôt sinon). --en-ligne : https://zsurvival-game.com/ (réglage en ligne : cas « public » seulement).
// Tailles : 375 × 667, 320 × 568, 667 × 375, 1440 × 900, avec et sans mouvement réduit.
//  - réglage du dépôt / v1 : vidéo et affiche v1, AUCUNE requête vers img/accueil-v2/ ; ?accueil=v2, ?v2, ?version=v2… : toujours la v1 ;
//  - aperçu de l'admin (localStorage) valable : v2 sur cet appareil ; expiré, trop long, mal formé, retiré, autre navigateur : v1 ;
//  - réglage v2 : v2 sans jamais montrer la v1 (affiche ni vidéo), tirs suivis aux instants de la v2, flash du cadre ;
//  - bascule programmée : horloge du navigateur avant l'heure → v1, après → v2 ;
//  - fichier absent (404), illisible, injoignable, version inconnue → v1, sans erreur visible ;
//  - mouvement réduit : affiche de la version affichée, aucune vidéo ; aucune erreur console, aucun fichier manquant.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { servirCopiePubliee, simulerActualites } from '../copie-publiee.mjs';
import { CLE_APERCU, VERSIONS_ACCUEIL } from '../../js/accueil-boucle.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EN_LIGNE = process.argv.includes('--en-ligne');

let echecs = 0;
let reussites = 0;
const verifier = (ok, texte) => {
  if (ok) reussites += 1; else echecs += 1;
  console.log(`${ok ? '  ok ' : 'ÉCHEC'} ${texte}`);
};

let base = 'https://zsurvival-game.com/';
let copie = null;
if (!EN_LIGNE) {
  copie = await servirCopiePubliee();
  base = copie.base;
}
const navigateur = await chromium.launch();

// Relevé posé avant tout script : chaque état visible de l'accueil (affiche montrée : src ; vidéo : src) et les tirs reçus.
const RELEVE = () => {
  window.__vus = { affiches: new Set(), videos: new Set() };
  window.__tirs = [];
  document.addEventListener('zs:tir', (e) => window.__tirs.push(Number(e.detail.temps.toFixed(3))));
  const voir = () => {
    const html = document.documentElement;
    const img = document.querySelector('.accueil-affiche img');
    if (img && !html.classList.contains('accueil-attente') && img.complete && img.naturalWidth) window.__vus.affiches.add(img.currentSrc);
    const v = document.querySelector('.accueil-video');
    if (v?.currentSrc) window.__vus.videos.add(v.currentSrc);
    requestAnimationFrame(voir);
  };
  requestAnimationFrame(voir);
};

const REGLAGE = (versionActive, bascule = null) => JSON.stringify({ _aide: 'test', versionActive, bascule });

// Ouvre l'accueil. reglage : contenu de contenus/accueil.json (texte), 404, 'coupe' (injoignable), ou undefined (fichier du dépôt).
// apercu : valeur de localStorage à poser avant le chargement ; decalage : ms ajoutées à l'horloge du navigateur.
async function ouvrir({ viewport = { width: 375, height: 667 }, reduit = false, reglage, apercu, decalage = 0, adresse = '', attente = 3500 } = {}) {
  const ctx = await navigateur.newContext({ viewport, reducedMotion: reduit ? 'reduce' : 'no-preference', locale: 'fr-FR' });
  await simulerActualites(ctx);
  if (reglage !== undefined) {
    await ctx.route('**/contenus/accueil.json', (route) => {
      if (reglage === 404) return route.fulfill({ status: 404, body: '' });
      if (reglage === 'coupe') return route.abort('connectionrefused');
      return route.fulfill({ status: 200, contentType: 'application/json', body: reglage });
    });
  }
  if (decalage) await ctx.addInitScript((d) => { const maintenant = Date.now.bind(Date); Date.now = () => maintenant() + d; }, decalage);
  // apercu : { brut } (texte tel quel) ou { version, dans } (fin de l'aperçu dans « dans » ms, calculée dans la page).
  if (apercu !== undefined) await ctx.addInitScript(([cle, a]) => { try { localStorage.setItem(cle, a.brut ?? JSON.stringify({ version: a.version, jusqua: Date.now() + a.dans })); } catch { /* */ } }, [CLE_APERCU, apercu]);
  await ctx.addInitScript(RELEVE);
  const page = await ctx.newPage();
  const erreurs = [];
  const requetes = [];
  page.on('pageerror', (e) => erreurs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !(m.location()?.url ?? '').includes('contenus/accueil.json') && !/ERR_CONNECTION_REFUSED/.test(m.text())) erreurs.push(m.text()); });
  page.on('request', (r) => requetes.push(r.url()));
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('contenus/accueil.json')) erreurs.push(`${r.status()} ${r.url()}`); });
  await page.goto(`${base}${adresse}`);
  await page.waitForTimeout(attente);
  const etat = await page.evaluate(() => ({
    version: document.documentElement.dataset.accueil ?? null,
    attente: document.documentElement.classList.contains('accueil-attente'),
    affiches: [...window.__vus.affiches],
    videos: [...window.__vus.videos],
    videoSrc: document.querySelector('.accueil-video').currentSrc,
    imgSrc: document.querySelector('.accueil-affiche img').currentSrc,
    imgVisible: getComputedStyle(document.querySelector('.accueil-affiche')).visibility === 'visible',
    tirs: [...window.__tirs],
    suivi: window.__zsAccueil?.etat(),
    erreurVisible: /erreur|error/i.test(document.querySelector('#accueil')?.innerText ?? ''),
  }));
  return { ctx, page, erreurs, requetes, etat };
}

const de = (nom) => (u) => u.includes(nom === 'v2' ? 'img/accueil-v2/' : 'img/accueil/');
const versionVue = (r, nom) => {
  const v = VERSIONS_ACCUEIL[nom];
  const ok = r.etat.version === nom && !r.etat.attente && r.etat.imgVisible && r.etat.affiches.length > 0 && r.etat.affiches.every(de(nom))
    && r.etat.videos.every(de(nom));
  const autre = nom === 'v1' ? 'v2' : 'v1';
  const fichiersAutre = VERSIONS_ACCUEIL[autre];
  // Requêtes de l'autre version : jamais de sa vidéo ; en v2, seule l'affiche v1 du HTML peut avoir été demandée (jamais montrée).
  const videosAutre = r.requetes.filter((u) => u.endsWith('.mp4') && de(autre)(u));
  const affichesAutre = r.requetes.filter((u) => u.endsWith('.webp') && de(autre)(u));
  return { ok: ok && videosAutre.length === 0 && (nom === 'v2' || affichesAutre.length === 0), v, fichiersAutre, detail: JSON.stringify({ version: r.etat.version, affiches: r.etat.affiches.map((u) => u.replace(base, '')), videos: r.etat.videos.map((u) => u.replace(base, '')), autre: [...videosAutre, ...affichesAutre].map((u) => u.replace(base, '')) }) };
};
const fermer = async (r) => { await r.ctx.close(); };
const TAILLES = [[375, 667], [320, 568], [667, 375], [1440, 900]];
const HEURE = 3600 * 1000;

// 1. Réglage du dépôt (v1) : accueil d'aujourd'hui, à toutes les tailles, avec et sans mouvement réduit.
console.log('\n# Réglage du dépôt (contenus/accueil.json)');
if (!EN_LIGNE) {
  const doc = JSON.parse(readFileSync(join(RACINE, 'contenus', 'accueil.json'), 'utf8'));
  verifier(doc.versionActive === 'v1' && doc.bascule === null, `contenus/accueil.json : v1, aucune bascule (${doc.versionActive}, ${JSON.stringify(doc.bascule)})`);
}
for (const [l, h] of TAILLES) {
  for (const reduit of [false, true]) {
    const n = `${l} × ${h}${reduit ? ', mouvement réduit' : ''}`;
    const r = await ouvrir({ viewport: { width: l, height: h }, reduit, attente: reduit ? 2500 : 4000 });
    const vu = versionVue(r, 'v1');
    const forme = l < h ? 'portrait' : 'paysage';
    verifier(vu.ok && !r.requetes.some((u) => u.includes('img/accueil-v2/')), `${n} : v1, aucune requête vers img/accueil-v2/ — ${vu.detail}`);
    if (reduit) verifier(r.etat.videoSrc === '' && !r.requetes.some((u) => u.endsWith('.mp4')), `${n} : affiche seule, aucune vidéo`);
    else verifier(r.etat.videoSrc.endsWith(VERSIONS_ACCUEIL.v1.videos[forme].mp4) && JSON.stringify(r.etat.suivi?.instants) === JSON.stringify(VERSIONS_ACCUEIL.v1.tirs), `${n} : vidéo ${forme} v1, tirs suivis à ${r.etat.suivi?.instants}`);
    verifier(r.erreurs.length === 0, `${n} : aucune erreur console ni fichier manquant${r.erreurs.length ? ` (${r.erreurs.join(' | ')})` : ''}`);
    await fermer(r);
  }
}

// 2. Aucun paramètre d'adresse n'affiche la v2.
console.log('\n# Paramètres d’adresse');
for (const adresse of ['?accueil=v2', '?v2', '?version=v2', '?accueil=2', '?apercu=v2', '?apercu=accueil', '?scene=v2', '#v2']) {
  const r = await ouvrir({ adresse, attente: 2500 });
  verifier(versionVue(r, 'v1').ok && !r.requetes.some((u) => u.includes('img/accueil-v2/')), `${adresse} : toujours la v1`);
  await fermer(r);
}

if (!EN_LIGNE) {
  // 3. Aperçu de l'admin.
  console.log('\n# Aperçu de l’admin (localStorage)');
  const apercu = (dans, version = 'v2') => ({ version, dans });
  for (const [l, h] of [[375, 667], [1440, 900]]) {
    const r = await ouvrir({ viewport: { width: l, height: h }, apercu: apercu(HEURE), attente: 5000 });
    const vu = versionVue(r, 'v2');
    verifier(vu.ok, `${l} × ${h} : indicateur valable (1 h) → v2 sur cet appareil — ${vu.detail}`);
    verifier(r.erreurs.length === 0, `${l} × ${h} : aucune erreur console`);
    // Retiré : rechargement → v1 (même navigateur).
    await r.page.evaluate((cle) => localStorage.removeItem(cle), CLE_APERCU);
    await r.page.evaluate(() => { window.__vus = { affiches: new Set(), videos: new Set() }; });
    await r.ctx.clearCookies();
    await fermer(r);
  }
  for (const [nom, valeur] of [
    ['expiré', apercu(-60 * 1000)],
    ['plus de 2 heures', apercu(3 * HEURE)],
    ['mal formé', { brut: '{pas du json' }],
    ['version inconnue', apercu(HEURE, 'v9')],
  ]) {
    const r = await ouvrir({ apercu: valeur, attente: 2500 });
    const restant = await r.page.evaluate((cle) => localStorage.getItem(cle), CLE_APERCU);
    verifier(versionVue(r, 'v1').ok && !r.requetes.some((u) => u.includes('img/accueil-v2/')), `indicateur ${nom} → v1`);
    verifier(restant === null, `indicateur ${nom} : effacé par le site`);
    await fermer(r);
  }
  {
    // Indicateur posé puis retiré, dans le même navigateur ; puis un autre navigateur (contexte neuf) sans indicateur.
    const ctx = await navigateur.newContext({ viewport: { width: 375, height: 667 } });
    await simulerActualites(ctx);
    await ctx.addInitScript(RELEVE);
    const page = await ctx.newPage();
    await page.goto(base);
    await page.evaluate((cle) => localStorage.setItem(cle, JSON.stringify({ version: 'v2', jusqua: Date.now() + 3600000 })), CLE_APERCU);
    await page.reload();
    await page.waitForTimeout(2500);
    const avec = await page.evaluate(() => document.documentElement.dataset.accueil);
    await page.evaluate((cle) => localStorage.removeItem(cle), CLE_APERCU);
    await page.reload();
    await page.waitForTimeout(2500);
    const sans = await page.evaluate(() => ({ v: document.documentElement.dataset.accueil, src: document.querySelector('.accueil-video').currentSrc }));
    verifier(avec === 'v2' && sans.v === 'v1' && sans.src.includes('img/accueil/'), `posé → ${avec} ; retiré → ${sans.v} (même navigateur)`);
    const autre = await navigateur.newContext({ viewport: { width: 375, height: 667 } });
    await simulerActualites(autre);
    const p2 = await autre.newPage();
    const req2 = [];
    p2.on('request', (q) => req2.push(q.url()));
    await p2.goto(base);
    await p2.waitForTimeout(2500);
    verifier(await p2.evaluate(() => document.documentElement.dataset.accueil) === 'v1' && !req2.some((u) => u.includes('img/accueil-v2/')), 'autre navigateur, sans indicateur → v1');
    await autre.close();
    await ctx.close();
  }

  // 4. Réglage public v2.
  console.log('\n# Réglage v2');
  for (const [l, h] of TAILLES) {
    for (const reduit of [false, true]) {
      const n = `${l} × ${h}${reduit ? ', mouvement réduit' : ''}`;
      const r = await ouvrir({ viewport: { width: l, height: h }, reduit, reglage: REGLAGE('v2'), attente: reduit ? 2500 : 4500 });
      const vu = versionVue(r, 'v2');
      const forme = l < h ? 'portrait' : 'paysage';
      verifier(vu.ok, `${n} : v2, jamais la v1 à l'écran (affiche ni vidéo), aucune vidéo v1 demandée — ${vu.detail}`);
      if (reduit) verifier(r.etat.videoSrc === '' && !r.requetes.some((u) => u.endsWith('.mp4')) && r.etat.imgSrc.endsWith(VERSIONS_ACCUEIL.v2.videos[forme].affiche), `${n} : affiche v2 fixe, aucune vidéo`);
      else verifier(r.etat.videoSrc.endsWith(VERSIONS_ACCUEIL.v2.videos[forme].mp4) && JSON.stringify(r.etat.suivi?.instants) === JSON.stringify(VERSIONS_ACCUEIL.v2.tirs) && r.etat.suivi?.duree === VERSIONS_ACCUEIL.v2.duree, `${n} : vidéo ${forme} v2, tirs suivis aux instants de la v2 (${r.etat.suivi?.instants}), boucle ${r.etat.suivi?.duree} s`);
      verifier(r.erreurs.length === 0, `${n} : aucune erreur console ni fichier manquant${r.erreurs.length ? ` (${r.erreurs.join(' | ')})` : ''}`);
      await fermer(r);
    }
  }
  {
    // Tirs de la v2 sur la vraie lecture : depuis l'affiche (1,9 s), tir à 2,6 puis 5,2 s, flash du cadre à chacun.
    const r = await ouvrir({ viewport: { width: 1440, height: 900 }, reglage: REGLAGE('v2'), attente: 2000 });
    await r.page.waitForFunction(() => window.__tirs.length >= 2, null, { timeout: 15000 }).catch(() => {});
    const t = await r.page.evaluate(() => ({ tirs: [...window.__tirs], flashs: window.__zsAccueil.etat().tirs }));
    const attendus = VERSIONS_ACCUEIL.v2.tirs.filter((x) => x > VERSIONS_ACCUEIL.v2.affiche);
    verifier(t.tirs.length >= attendus.length && attendus.every((x, i) => Math.abs(t.tirs[i] - x) < 0.1) && t.flashs >= attendus.length,
      `v2 en lecture : tirs à ${t.tirs.join(', ')} s (attendus ${attendus.join(', ')}), ${t.flashs} flash(s) du cadre`);
    await fermer(r);
  }

  // 5. Bascule programmée : horloge du navigateur de part et d'autre de l'heure.
  console.log('\n# Bascule programmée');
  const dans = (ms) => new Date(Date.now() + ms).toISOString().replace(/\.\d+Z$/, 'Z');
  const le = dans(2 * HEURE);
  for (const [nom, decalage, attendu] of [['1 h avant l’heure', HEURE, 'v1'], ['1 min avant', 2 * HEURE - 60000, 'v1'], ['1 min après', 2 * HEURE + 60000, 'v2'], ['un jour après', 26 * HEURE, 'v2']]) {
    const r = await ouvrir({ reglage: REGLAGE('v1', { version: 'v2', le }), decalage, attente: 3000 });
    verifier(versionVue(r, attendu).ok, `bascule vers v2 à ${le}, horloge ${nom} → ${r.etat.version} (attendu ${attendu})`);
    await fermer(r);
  }
  {
    const r = await ouvrir({ reglage: REGLAGE('v2', { version: 'v1', le }), decalage: 3 * HEURE, attente: 3000 });
    verifier(versionVue(r, 'v1').ok, 'bascule de retour vers v1, heure passée → v1');
    await fermer(r);
  }

  // 6. Fichier absent, illisible, injoignable, valeurs inconnues → v1, sans erreur visible.
  console.log('\n# Réglage absent ou illisible');
  for (const [nom, reglage] of [['absent (404)', 404], ['illisible', '{ pas du json'], ['injoignable', 'coupe'], ['version inconnue', REGLAGE('v9')], ['vide', ''], ['bascule mal formée', REGLAGE('v1', { version: 'v2', le: 'demain' })]]) {
    const r = await ouvrir({ reglage, attente: 3000 });
    verifier(versionVue(r, 'v1').ok && !r.requetes.some((u) => u.includes('img/accueil-v2/')) && !r.etat.erreurVisible && r.erreurs.length === 0, `${nom} → v1, sans erreur visible${r.erreurs.length ? ` (${r.erreurs.join(' | ')})` : ''}`);
    await fermer(r);
  }

  // 7. Fichiers v1 inchangés.
  console.log('\n# Fichiers');
  const fab = JSON.parse(readFileSync(join(RACINE, 'img/accueil/fabrication.json'), 'utf8'));
  const sha = (d, f) => createHash('sha256').update(readFileSync(join(RACINE, d, f))).digest('hex');
  verifier(Object.entries(fab.fichiers).every(([f, v]) => sha('img/accueil', f) === v.sha256), 'img/accueil/ : vidéos et affiches v1 identiques à fabrication.json');
  const fab2 = JSON.parse(readFileSync(join(RACINE, 'img/accueil-v2/fabrication.json'), 'utf8'));
  verifier(Object.keys(fab2.fichiers).length === 4 && Object.entries(fab2.fichiers).every(([f, v]) => sha('img/accueil-v2', f) === v.sha256), 'img/accueil-v2/ : vidéos et affiches v2 identiques à leur fabrication.json');
  verifier(Object.values(VERSIONS_ACCUEIL).every((v) => Object.values(v.videos).every((x) => [x.mp4, x.affiche].every((f) => { try { return readFileSync(join(RACINE, f)).length > 0; } catch { return false; } }))), 'table des versions : tous les fichiers existent');
}

await navigateur.close();
copie?.fermer();
console.log(`\n${reussites} vérifications réussies, ${echecs} en échec.`);
process.exitCode = echecs ? 1 : 0;

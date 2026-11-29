// Menu des catégories toujours accessible (demandes du propriétaire : bouton de retour collé en haut, puis menu des catégories qui le
// remplace) : node outils/admin/verifier-retour.mjs
// Banc local (outils/admin/banc.mjs). Sur chaque écran (article, Accueil, Jeu, Bandeau, Armes, À propos, Partage), à 320, 375 et 1440 px, une
// fois la page défilée jusqu'en bas :
// - téléphone : la rangée du menu reste collée juste sous la barre « Administration », l'entrée de l'écran affiché y est marquée et visible ;
// - ordinateur : la colonne du menu reste fixe à gauche, sous la barre « Administration » ;
// - l'entrée marquée n'est recouverte par rien (c'est elle qui reçoit un clic en son centre) ; « Articles » ramène bien à la liste ;
// - plus aucun bouton « ← Articles » ni « Pages du site ».
import { createRequire } from 'node:module';
import { demarrerBanc, ouvrirDepuisListe } from './banc.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

let echecs = 0;
let reussites = 0;
const verifier = (ok, texte) => {
  if (ok) reussites += 1; else echecs += 1;
  console.log(`${ok ? '  ok ' : 'ÉCHEC'} ${texte}`);
};

const ECRANS = [
  { nom: 'article', ouvrir: '#nouvel-article', ecran: '#ecran-editeur', entree: 'liste' },
  { nom: 'Accueil', ouvrir: 'accueil', ecran: '#ecran-accueil', entree: 'accueil' },
  { nom: 'Jeu', ouvrir: 'jeu', ecran: '#ecran-jeu', entree: 'jeu' },
  { nom: 'Bandeau', ouvrir: 'bandeau', ecran: '#ecran-bandeau', entree: 'bandeau' },
  { nom: 'Armes', ouvrir: 'armes', ecran: '#ecran-armes', entree: 'armes' },
  { nom: 'À propos', ouvrir: 'page', ecran: '#ecran-page', entree: 'page' },
  { nom: 'Partage', ouvrir: 'partage', ecran: '#ecran-partage', entree: 'partage' },
];

const banc = await demarrerBanc();
const navigateur = await chromium.launch();
for (const [l, h] of [[320, 568], [375, 667], [1440, 900]]) {
  const ordinateur = l >= 1100;
  console.log(`\n# ${l} × ${h}`);
  const contexte = await navigateur.newContext({ viewport: { width: l, height: h }, deviceScaleFactor: 1 });
  await banc.brancher(contexte);
  const page = await contexte.newPage();
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') erreurs.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.goto(`${banc.base}admin/`);
  await page.fill('#identifiant', banc.identifiant);
  await page.fill('#mot-de-passe', banc.motDePasse);
  await page.click('#bouton-connexion');
  await page.waitForSelector('#ecran-liste:not([hidden])');
  const anciens = await page.evaluate(() => document.querySelectorAll('.admin-pages, [id$="-retour"], #retour-liste').length);
  verifier(anciens === 0, 'plus de « Pages du site » ni de bouton « ← Articles »');
  for (const e of ECRANS) {
    if (e.ouvrir.startsWith('#')) await page.click(e.ouvrir); else await ouvrirDepuisListe(page, e.ouvrir);
    await page.waitForSelector(`${e.ecran}:not([hidden])`);
    await page.waitForTimeout(200);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(150);
    const m = await page.evaluate((entree) => {
      const menu = document.getElementById('menu').getBoundingClientRect();
      const entete = document.querySelector('.admin-entete').getBoundingClientRect();
      const actif = document.querySelector('#menu [aria-current="page"]');
      const ra = actif.getBoundingClientRect();
      const dessus = document.elementFromPoint(ra.left + ra.width / 2, ra.top + ra.height / 2);
      return {
        defile: Math.round(window.scrollY), defilable: document.documentElement.scrollHeight > innerHeight + 1,
        haut: Math.round(menu.top), gauche: Math.round(menu.left), sousEntete: Math.round(entete.bottom),
        actif: actif?.dataset.menu, actifVisible: ra.left >= menu.left - 1 && ra.right <= menu.right + 1, libre: dessus === actif || actif.contains(dessus),
        attendu: entree,
      };
    }, e.entree);
    const place = ordinateur ? `colonne fixe à gauche (x = ${m.gauche})` : `rangée collée sous l'en-tête (${m.haut} px, en-tête jusqu'à ${m.sousEntete} px)`;
    verifier((m.defile > 0 || !m.defilable) && Math.abs(m.haut - m.sousEntete) <= 1 && (!ordinateur || m.gauche === 0) && m.actif === m.attendu && m.actifVisible && m.libre,
      `${e.nom} : page ${m.defilable ? `défilée (${m.defile} px)` : 'entière à l’écran'}, menu en ${place}, « ${m.actif} » marqué, visible et non recouvert`);
    await page.click('#menu [data-menu="liste"]'); // sur téléphone, la rangée défile pour amener « Articles » en vue
    await page.waitForSelector('#ecran-liste:not([hidden])');
    verifier(true, `${e.nom} : « Articles » du menu ramène aux articles`);
  }
  verifier(erreurs.length === 0, `aucune erreur console${erreurs.length ? ` (${erreurs.join(' | ')})` : ''}`);
  await contexte.close();
}
await navigateur.close();
banc.fermer();
console.log(`\n${reussites} vérifications réussies, ${echecs} en échec.`);
process.exitCode = echecs ? 1 : 0;

// Admin sur ordinateur (demande du propriétaire : « que le site exploite toute la page ») : node outils/admin/verifier-ordinateur.mjs
// Banc local (outils/admin/banc.mjs). À 1100, 1440 et 1920 px : la page occupe la largeur (plus de colonne étroite au milieu), rien ne
// dépasse, et chaque écran a sa mise en page en colonnes (fiches denses des armes et des versions : deux colonnes à partir de 1440 px) (liste, éditeur avec aperçu en direct, « À propos », bandeau, partage, armes,
// accueil) ; l'aperçu en direct suit la frappe et l'onglet de langue. À 375 et 1024 px : une colonne (aperçu en
// direct caché, menu des catégories en rangée en haut). Menu de gauche (ordinateur) : six catégories dans l'ordre demandé, toujours visible, entrée de
// l'écran affiché marquée, navigation directe d'un écran à l'autre, confirmation s'il reste un texte non enregistré. Aucune erreur console.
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

const banc = await demarrerBanc();
const jeton = await banc.connecter();
for (let i = 1; i <= 3; i += 1) {
  await banc.api('POST', '/api/admin/articles', { jeton, corps: { slug: `essai-${i}`, titre_fr: `Article d’essai ${i}`, contenu_fr: `Texte ${i}.` } });
}
const navigateur = await chromium.launch();

// Boîte d'un élément (null s'il est caché).
const boite = (page, sel) => page.evaluate((s) => {
  const e = document.querySelector(s);
  if (!e || e.hidden || getComputedStyle(e).display === 'none' || (e.offsetParent === null && getComputedStyle(e).position !== 'fixed')) return null;
  const r = e.getBoundingClientRect();
  return { g: Math.round(r.left), d: Math.round(r.right), h: Math.round(r.top + scrollY), b: Math.round(r.bottom + scrollY), l: Math.round(r.width) };
}, sel);
// Retour à la liste : « Articles » du menu sur ordinateur, bouton « ← Articles » de l'écran sinon.
async function revenirListe(page, bouton) {
  const menu = page.locator('#menu [data-menu="liste"]');
  if (await menu.isVisible()) await menu.click(); else await page.click(bouton);
}
// Menu de gauche : visible, libellés, entrée marquée, collé au bord gauche.
const menuEtat = (page) => page.evaluate(() => {
  const m = document.getElementById('menu');
  const visible = Boolean(m && m.offsetParent !== null || (m && getComputedStyle(m).position === 'fixed' && getComputedStyle(m).display !== 'none' && !m.hidden));
  const actif = m?.querySelector('[aria-current="page"]');
  return {
    visible,
    gauche: visible && Math.round(m.getBoundingClientRect().left) === 0,
    libelles: [...(m?.querySelectorAll('[data-menu]') ?? [])].map((b) => b.textContent.trim()),
    actif: actif?.dataset.menu ?? null,
    libelleActif: actif?.textContent.trim() ?? null,
  };
});
const cote = (a, b) => Boolean(a && b && a.d <= b.g + 1); // a entièrement à gauche de b
const dessous = (a, b) => Boolean(a && b && a.h >= b.b - 1); // a sous b

const ECRANS = [
  ['page', '#ecran-page', '#page-retour'],
  ['bandeau', '#ecran-bandeau', '#bandeau-retour'],
  ['partage', '#ecran-partage', '#partage-retour'],
  ['armes', '#ecran-armes', '#armes-retour'],
  ['accueil', '#ecran-accueil', '#accueil-retour'],
];

for (const [l, h] of [[375, 667], [1024, 768], [1100, 800], [1440, 900], [1920, 1080]]) {
  const large = l >= 1100;
  console.log(`\n# ${l} × ${h} (${large ? 'ordinateur' : 'mise en page d’avant'})`);
  const contexte = await navigateur.newContext({ viewport: { width: l, height: h }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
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
  await page.waitForSelector('#ecran-liste:not([hidden]) .admin-article');
  const deborde = async () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);

  // Liste.
  const pages = await boite(page, '.admin-pages');
  const art = await page.$$eval('.admin-article', (as) => as.slice(0, 2).map((a) => Math.round(a.getBoundingClientRect().top)));
  const principal = await boite(page, '.admin-principal');
  if (large) {
    const menu = await menuEtat(page);
    verifier(menu.visible && JSON.stringify(menu.libelles) === JSON.stringify(['Articles', 'Accueil', 'Jeu', 'Bandeau', 'Armes', 'À propos', 'Partage']) && menu.actif === 'liste',
      `menu à gauche : ${menu.libelles.join(', ')} ; « Articles » marqué`);
    verifier(cote(await boite(page, '#menu'), principal) && principal.l >= Math.min(l, 1920) - 224 - 2, `contenu à droite du menu, sur toute la largeur restante (${principal.l} px)`);
    verifier(pages === null && art[0] === art[1], 'plus de « Pages du site » ; articles en grille (deux sur la même ligne)');
  } else {
    const menu = await menuEtat(page);
    const rangee = await boite(page, '#menu');
    verifier(menu.visible && JSON.stringify(menu.libelles) === JSON.stringify(['Articles', 'Accueil', 'Jeu', 'Bandeau', 'Armes', 'À propos', 'Partage']) && menu.actif === 'liste' && rangee && rangee.l === l && dessous(await boite(page, '#liste-articles'), rangee),
      `menu en rangée en haut, sur toute la largeur : ${menu.libelles.join(', ')} ; « Articles » marqué`);
    verifier(principal.l <= 736 + 1, `colonne d'avant (${principal.l} px)`);
    verifier(pages === null && art[1] > art[0], 'plus de « Pages du site » ; articles l’un sous l’autre');
  }
  verifier(!(await deborde()), 'liste : rien ne dépasse');

  // Éditeur et aperçu en direct.
  await page.click('.admin-article');
  await page.waitForSelector('#ecran-editeur:not([hidden])');
  if (large) {
    const m = await menuEtat(page);
    verifier(m.visible && m.actif === 'liste', 'éditeur : menu toujours là, « Articles » marqué');
  }
  const direct = await boite(page, '#apercu-direct');
  if (large) {
    verifier(cote(await boite(page, '#panneau-fr'), direct), 'éditeur : aperçu en direct à droite du texte');
    verifier(cote(await boite(page, '#carte-image'), await boite(page, '#carte-publication')), 'éditeur : image et publication côte à côte');
    await page.fill('#titre_fr', 'Titre tapé à l’instant');
    await page.waitForTimeout(150);
    const titre = await page.textContent('#direct-article .actu-article-titre, #direct-article h2, #direct-article h1').catch(() => '');
    verifier(/Titre tapé à l’instant/.test(await page.textContent('#apercu-direct')), `aperçu en direct : suit la frappe (« ${titre?.trim()} »)`);
    await page.click('#onglet-en');
    await page.waitForTimeout(150);
    verifier(/\(FR\)|FR/.test(await page.textContent('#apercu-direct')) && !(await page.isHidden('#direct-note')), 'aperçu en direct : suit l’onglet anglais (sans titre anglais : version française signalée)');
    await page.click('#onglet-fr');
  } else {
    verifier(direct === null, 'éditeur : aperçu en direct caché (bouton « Aperçu » comme avant)');
    verifier(dessous(await boite(page, '#carte-publication'), await boite(page, '#carte-image')), 'éditeur : image puis publication, l’une sous l’autre');
  }
  verifier(!(await deborde()), 'éditeur : rien ne dépasse');
  await revenirListe(page, '#retour-liste');
  await page.waitForSelector('#ecran-liste:not([hidden])');

  for (const [bouton, ecran, retour] of ECRANS) {
    await ouvrirDepuisListe(page, bouton);
    await page.waitForSelector(`${ecran}:not([hidden])`);
    const m = await menuEtat(page);
    if (large) verifier(m.visible && m.actif === bouton && m.gauche, `${ecran.slice(7)} : menu toujours à gauche, « ${m.libelleActif} » marqué`);
    else verifier(m.visible && m.actif === bouton, `${ecran.slice(7)} : menu en haut, « ${m.libelleActif} » marqué`);
    await page.waitForTimeout(300);
    const nom = ecran.slice(7);
    let paires;
    if (ecran === '#ecran-page') paires = [['#jeu_titre_fr', '#page_titre_fr', 'bloc du jeu et bloc du studio']];
    if (ecran === '#ecran-bandeau') paires = [['.admin-bandeau-message:nth-child(1)', '.admin-bandeau-message:nth-child(2)', 'messages']];
    if (ecran === '#ecran-partage') paires = [['#formulaire-partage', '#ecran-partage .admin-partage-carte', 'formulaire et aperçu']];
    if (ecran === '#ecran-armes') paires = [['.admin-arme:nth-child(1)', '.admin-arme:nth-child(2)', 'armes']];
    if (ecran === '#ecran-accueil') paires = [['.admin-accueil-etat', '#accueil-versions', 'réglages et versions'], ['.admin-accueil-fiche:nth-child(1)', '.admin-accueil-fiche:nth-child(2)', 'fiches des versions']];
    for (const [a, b, quoi] of paires) {
      const [ba, bb] = [await boite(page, a), await boite(page, b)];
      // Fiches denses (armes, versions) : une seule colonne tant que l'écran n'a pas la place de deux (1100 px), deux et plus ensuite.
      const dense = ['armes', 'fiches des versions'].includes(quoi);
      if (large && !(dense && l < 1440)) verifier(cote(ba, bb), `${nom} : ${quoi} côte à côte`);
      else if (large) verifier(Boolean(ba && bb), `${nom} : ${quoi} sur une colonne (place d'une seule à ${l} px)`);
      else verifier(dessous(bb, ba), `${nom} : ${quoi} l’un sous l’autre`);
    }
    verifier(!(await deborde()), `${nom} : rien ne dépasse`);
    await revenirListe(page, retour);
    await page.waitForSelector('#ecran-liste:not([hidden])');
  }
  if (large) {
    // Navigation par le menu, d'un écran à l'autre sans repasser par la liste ; menu fixe pendant le défilement ; texte non enregistré.
    await ouvrirDepuisListe(page, 'bandeau');
    await page.waitForSelector('#ecran-bandeau:not([hidden])');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const fixe = await boite(page, '#menu [data-menu="armes"]');
    await page.click('#menu [data-menu="armes"]');
    await page.waitForSelector('#ecran-armes:not([hidden])');
    verifier(fixe !== null && (await menuEtat(page)).actif === 'armes', 'menu : bandeau → armes directement, menu visible même en bas de page');
    await page.click('#menu [data-menu="page"]');
    await page.waitForSelector('#ecran-page:not([hidden])');
    await page.fill('#jeu_titre_fr', 'Titre pas encore enregistré');
    page.removeAllListeners('dialog');
    page.once('dialog', (d) => d.dismiss());
    await page.click('#menu [data-menu="partage"]');
    await page.waitForTimeout(300);
    const reste = !(await page.isHidden('#ecran-page')) && await page.inputValue('#jeu_titre_fr') === 'Titre pas encore enregistré';
    page.once('dialog', (d) => d.accept());
    await page.click('#menu [data-menu="partage"]');
    await page.waitForSelector('#ecran-partage:not([hidden])');
    verifier(reste && (await menuEtat(page)).actif === 'partage', 'menu : texte non enregistré → confirmation ; « Annuler » garde l’écran et le texte, « OK » change d’écran');
    page.on('dialog', (d) => d.accept());
    await page.click('#menu [data-menu="liste"]');
    await page.waitForSelector('#ecran-liste:not([hidden])');
    await page.click('#deconnexion');
    await page.waitForSelector('#ecran-connexion:not([hidden])');
    verifier((await menuEtat(page)).visible === false, 'déconnecté : plus de menu');
  }
  verifier(erreurs.length === 0, `aucune erreur console${erreurs.length ? ` (${erreurs.join(' | ')})` : ''}`);
  await contexte.close();
}

await navigateur.close();
banc.fermer();
console.log(`\n${reussites} vérifications réussies, ${echecs} en échec.`);
process.exitCode = echecs ? 1 : 0;

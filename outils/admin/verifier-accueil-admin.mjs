// Vérification de bout en bout du menu « Accueil » de l'admin (lot 5b) : node outils/admin/verifier-accueil-admin.mjs
// Banc local (outils/admin/banc.mjs) : copie publiée du site, vrai serveur sur SQLite, API GitHub simulée qui lit et écrit dans la copie
// (contenus/accueil.json), comme GitHub Pages republierait le site.
// - lecture (v1 affichée en clair), lecteur des vidéos v2 (téléphone / ordinateur) ;
// - aperçu sur cet appareil : indicateur posé (2 h au plus), le site s'ouvre en v2 ; arrêté : v1 ;
// - programmation : date passée refusée, récapitulatif, commit, le site bascule à l'heure (horloge simulée) ; annulation ;
// - activation immédiate, le site en v2 ; retour à la v1 ; conflit (fichier changé ailleurs) refusé, rien d'écrasé ;
// - expiration de session : la date choisie revient après la reconnexion ;
// - 320, 375 et 1440 px : rien ne dépasse, zones de toucher de 44 px ; aucune erreur console ; aucun secret dans le journal du serveur.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { demarrerBanc } from './banc.mjs';
import { CLE_APERCU, DUREE_APERCU_MAX_MS, VERSIONS_ACCUEIL } from '../../js/accueil-boucle.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

let echecs = 0;
let reussites = 0;
const verifier = (ok, texte) => {
  if (ok) reussites += 1; else echecs += 1;
  console.log(`${ok ? '  ok ' : 'ÉCHEC'} ${texte}`);
};

const banc = await demarrerBanc();
const fichier = join(banc.dossierSite, 'contenus', 'accueil.json');
const lireReglage = () => JSON.parse(readFileSync(fichier, 'utf8'));
const initial = readFileSync(fichier, 'utf8');
const navigateur = await chromium.launch();

// Date et heure de Paris, n jours après aujourd'hui (AAAA-MM-JJ).
const jourParis = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now() + n * 86400000);

async function nouvellePage(largeur = 375, hauteur = 667, { horloge = false } = {}) {
  const contexte = await navigateur.newContext({ viewport: { width: largeur, height: hauteur }, deviceScaleFactor: 1, reducedMotion: 'reduce', locale: 'fr-FR', timezoneId: 'America/New_York' });
  await banc.brancher(contexte);
  const page = await contexte.newPage();
  if (horloge) await page.clock.install();
  const erreurs = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 409/.test(m.text())) erreurs.push(m.text()); }); // 409 : cas du conflit, attendu
  page.on('pageerror', (e) => erreurs.push(`exception : ${e.message}`));
  const dialogues = [];
  page.on('dialog', (d) => { dialogues.push(d.message()); d.accept(); });
  return { page, contexte, erreurs, dialogues };
}
async function connecter(page) {
  await page.goto(`${banc.base}admin/`);
  await page.fill('#identifiant', banc.identifiant);
  await page.fill('#mot-de-passe', banc.motDePasse);
  await page.click('#bouton-connexion');
  await page.waitForSelector('#ecran-liste:not([hidden])');
}
async function ouvrirAccueil(page) {
  await page.click('#ouvrir-accueil');
  await page.waitForSelector('#ecran-accueil:not([hidden])');
  await page.waitForFunction(() => document.querySelector('#accueil-version').textContent !== '…');
}
// Le site, dans un navigateur neuf (sans indicateur d'aperçu) ; decalage : ms ajoutées à l'horloge du navigateur.
async function versionDuSite(decalage = 0) {
  const ctx = await navigateur.newContext({ viewport: { width: 375, height: 667 } });
  await banc.brancher(ctx);
  if (decalage) await ctx.addInitScript((d) => { const m = Date.now.bind(Date); Date.now = () => m() + d; }, decalage);
  const p = await ctx.newPage();
  await p.goto(banc.base);
  await p.waitForFunction(() => document.documentElement.dataset.accueil, null, { timeout: 5000 }).catch(() => {});
  const v = await p.evaluate(() => ({ version: document.documentElement.dataset.accueil, affiche: document.querySelector('.accueil-affiche img').getAttribute('src') }));
  await ctx.close();
  return v;
}

console.log('\n# Ouverture et lecture');
const { page, contexte, erreurs, dialogues } = await nouvellePage();
await connecter(page);
const ordre = await page.$$eval('.admin-pages button', (bs) => bs.map((b) => b.id));
verifier(JSON.stringify(ordre) === JSON.stringify(['ouvrir-page-a-propos', 'ouvrir-bandeau', 'ouvrir-partage', 'ouvrir-armes', 'ouvrir-accueil']),
  `« Pages du site » : boutons existants inchangés, « Accueil » après eux (${ordre.join(', ')})`);
await ouvrirAccueil(page);
verifier(/Ancien accueil \(v1/.test(await page.textContent('#accueil-version')) && await page.textContent('#accueil-statut') === 'Public : v1',
  `version affichée au public, en clair : « ${await page.textContent('#accueil-version')} »`);
const cartes = async () => page.evaluate(() => Object.fromEntries(['accueil-carte-activer', 'accueil-carte-programmer', 'accueil-carte-revenir', 'accueil-annuler-programmation', 'accueil-programme']
  .map((id) => [id.replace('accueil-', ''), !document.getElementById(id).hidden])));
verifier(JSON.stringify(await cartes()) === JSON.stringify({ 'carte-activer': true, 'carte-programmer': true, 'carte-revenir': false, 'annuler-programmation': false, programme: false }), 'v1 : « Activer » et « Programmer » proposés, ni retour ni annulation');

console.log('\n# Lecteur des vidéos v2');
{
  const lire = async () => page.evaluate(async () => {
    const v = document.getElementById('accueil-video');
    await v.play().catch(() => {});
    await new Promise((ok) => { setTimeout(ok, 1200); });
    return { src: v.getAttribute('src'), poster: v.getAttribute('poster'), etat: v.readyState, erreur: v.error?.code ?? null, largeur: v.videoWidth, hauteur: v.videoHeight };
  });
  const tel = await lire();
  verifier(tel.src === `../${VERSIONS_ACCUEIL.v2.videos.portrait.mp4}` && tel.erreur === null && tel.etat >= 2 && tel.largeur === 1080 && tel.hauteur === 1920, `format téléphone : ${tel.src}, ${tel.largeur} × ${tel.hauteur}, lue`);
  await page.click('[data-accueil-format="paysage"]');
  const ordi = await lire();
  verifier(ordi.src === `../${VERSIONS_ACCUEIL.v2.videos.paysage.mp4}` && ordi.erreur === null && ordi.largeur === 1920 && ordi.hauteur === 1080
    && await page.getAttribute('[data-accueil-format="paysage"]', 'aria-pressed') === 'true', `format ordinateur : ${ordi.src}, ${ordi.largeur} × ${ordi.hauteur}, lue`);
  await page.click('[data-accueil-format="portrait"]');
  await page.evaluate(() => document.getElementById('accueil-video').pause());
}

console.log('\n# Aperçu sur cet appareil');
verifier(/Seul cet appareil voit le nouvel accueil/.test(await page.textContent('#ecran-accueil')), 'rappel « Seul cet appareil voit le nouvel accueil. »');
{
  const [site] = await Promise.all([contexte.waitForEvent('page'), page.click('#accueil-apercu-voir')]);
  const indicateur = await page.evaluate((cle) => JSON.parse(localStorage.getItem(cle)), CLE_APERCU);
  const reste = indicateur.jusqua - Date.now();
  verifier(indicateur.version === 'v2' && reste > 0 && reste <= DUREE_APERCU_MAX_MS, `indicateur posé : v2, encore ${Math.round(reste / 60000)} min (2 h au plus)`);
  await site.waitForFunction(() => document.documentElement.dataset.accueil, null, { timeout: 5000 });
  const vu = await site.evaluate(() => ({ version: document.documentElement.dataset.accueil, affiche: document.querySelector('.accueil-affiche img').getAttribute('src') }));
  verifier(vu.version === 'v2' && vu.affiche.includes('img/accueil-v2/'), `le site s'ouvre dans un nouvel onglet, en v2 sur cet appareil (${vu.affiche})`);
  verifier((await versionDuSite()).version === 'v1', 'un autre navigateur, au même moment : v1');
  verifier(!(await page.isHidden('#accueil-apercu-arreter')) && /Aperçu en cours/.test(await page.textContent('#accueil-apercu-etat')), 'état de l’aperçu affiché, « Arrêter l’aperçu » proposé');
  await page.click('#accueil-apercu-arreter');
  verifier(await page.evaluate((cle) => localStorage.getItem(cle), CLE_APERCU) === null && await page.isHidden('#accueil-apercu-arreter'), 'arrêter l’aperçu : indicateur retiré');
  await site.reload();
  await site.waitForFunction(() => document.documentElement.dataset.accueil);
  verifier(await site.evaluate(() => document.documentElement.dataset.accueil) === 'v1', 'onglet du site rechargé : v1');
  await site.close();
}

console.log('\n# Programmation');
const commits = () => banc.github.commits.filter((c) => c.chemin === 'contenus/accueil.json');
{
  await page.fill('#accueil-date', jourParis(-1));
  await page.fill('#accueil-heure', '18:00');
  await page.click('#accueil-programmer');
  verifier(/déjà passée/.test(await page.textContent('#erreur-accueil')) && commits().length === 0, `date passée : refusée (« ${await page.textContent('#erreur-accueil')} »), rien d'écrit`);
  // Refus du serveur aussi (appel direct, sans passer par la page).
  const jeton = await banc.connecter();
  const sha = (await banc.api('GET', '/api/admin/accueil', { jeton })).json.sha;
  const direct = await banc.api('PUT', '/api/admin/accueil', { jeton, corps: { sha, versionActive: 'v1', bascule: { version: 'v2', le: '2020-01-01T10:00:00+01:00' } } });
  verifier(direct.statut === 400 && commits().length === 0, `serveur : date passée refusée (${direct.statut})`);
  const inconnue = await banc.api('PUT', '/api/admin/accueil', { jeton, corps: { sha, versionActive: 'v3', bascule: null } });
  verifier(inconnue.statut === 400, `serveur : version inconnue refusée (${inconnue.statut})`);

  const jour = jourParis(1);
  await page.fill('#accueil-date', jour);
  await page.fill('#accueil-heure', '18:00');
  const recap = await page.textContent('#accueil-recap');
  verifier(/^Le nouvel accueil apparaîtra le .+ à 18:00 \(heure de Paris\)\.$/.test(recap), `récapitulatif : « ${recap} »`);
  verifier(/au moins 15 minutes à l’avance/.test(await page.textContent('#accueil-carte-programmer')), 'conseil : programmer au moins 15 minutes à l’avance');
  const avant = dialogues.length;
  await page.click('#accueil-programmer');
  await page.waitForFunction(() => !document.getElementById('accueil-programme').hidden);
  const doc = lireReglage();
  const attendu = new Date(Date.parse(`${jour}T18:00:00+01:00`)).getTime();
  verifier(dialogues.length === avant + 1 && /Programmer le nouvel accueil le .+ à 18:00/.test(dialogues.at(-1)), `confirmation demandée (« ${dialogues.at(-1)?.split('\n')[0]} »)`);
  verifier(doc.versionActive === 'v1' && doc.bascule?.version === 'v2' && /^\d{4}-\d{2}-\d{2}T18:00:00\+0[12]:00$/.test(doc.bascule.le) && Date.parse(doc.bascule.le) === attendu,
    `contenus/accueil.json : v1, bascule vers v2 le ${doc.bascule?.le} (heure de Paris, appareil réglé sur New York)`);
  verifier(commits().length === 1 && commits()[0].auteur?.name === 'Z-Survival admin' && /programmée/.test(commits()[0].message), `un commit « Z-Survival admin » (« ${commits()[0]?.message} »)`);
  verifier(/Programmé : le nouvel accueil apparaîtra le .+ à 18:00/.test(await page.textContent('#accueil-programme')) && !(await page.isHidden('#accueil-annuler-programmation')), 'programmation affichée, « Annuler la programmation » proposé');
  const ecart = Date.parse(doc.bascule.le) - Date.now();
  verifier((await versionDuSite(ecart - 120000)).version === 'v1', 'site, horloge 2 min avant l’heure : v1');
  verifier((await versionDuSite(ecart + 120000)).version === 'v2', 'site, horloge 2 min après l’heure : v2');

  await page.click('#accueil-annuler-programmation');
  await page.waitForFunction(() => document.getElementById('accueil-programme').hidden);
  verifier(lireReglage().bascule === null && lireReglage().versionActive === 'v1' && commits().length === 2, 'annuler la programmation : bascule retirée, v1 gardée');
  verifier((await versionDuSite(ecart + 120000)).version === 'v1', 'site après annulation, même après l’heure : v1');
}

console.log('\n# Activation immédiate et retour');
{
  const avant = dialogues.length;
  await page.click('#accueil-activer');
  await page.waitForFunction(() => document.getElementById('accueil-version').dataset.version === 'v2');
  verifier(dialogues.length === avant + 1 && /Activer le nouvel accueil maintenant/.test(dialogues.at(-1)), 'confirmation avant l’activation');
  verifier(lireReglage().versionActive === 'v2' && lireReglage().bascule === null && commits().length === 3, 'contenus/accueil.json : v2');
  verifier(/Nouvel accueil \(v2\)/.test(await page.textContent('#accueil-version')) && JSON.stringify(await cartes()) === JSON.stringify({ 'carte-activer': false, 'carte-programmer': false, 'carte-revenir': true, 'annuler-programmation': false, programme: false }),
    'admin : « Nouvel accueil (v2) », seul « Revenir à l’ancien accueil » proposé');
  verifier(/une minute environ|environ une minute/.test(await page.textContent('#message') ?? ''), `message : « ${(await page.textContent('#message'))?.trim()} »`);
  const site = await versionDuSite();
  verifier(site.version === 'v2' && site.affiche.includes('img/accueil-v2/'), 'le site (navigateur neuf) : v2');
  await page.click('#accueil-revenir');
  await page.waitForFunction(() => document.getElementById('accueil-version').dataset.version === 'v1');
  verifier(/Revenir à l’ancien accueil/.test(dialogues.at(-1)) && lireReglage().versionActive === 'v1' && commits().length === 4, 'revenir à l’ancien accueil : confirmation, v1 écrite');
  verifier(readFileSync(fichier, 'utf8') === initial, 'fichier revenu exactement à son état de départ (v1, aucune bascule)');
  verifier((await versionDuSite()).version === 'v1', 'le site : v1');
}

console.log('\n# Conflit');
{
  writeFileSync(fichier, initial.replace('"versionActive": "v1"', '"versionActive": "v1" ')); // modifié ailleurs (autre empreinte)
  const avant = readFileSync(fichier, 'utf8');
  await page.click('#accueil-activer');
  await page.waitForSelector('#erreur-accueil:not([hidden])');
  verifier(/modifié ailleurs/.test(await page.textContent('#erreur-accueil')) && readFileSync(fichier, 'utf8') === avant && commits().length === 4, `fichier modifié ailleurs : refus clair (« ${await page.textContent('#erreur-accueil')} »), rien d'écrasé`);
  writeFileSync(fichier, initial);
}

console.log('\n# Expiration de session');
{
  const { page: p, contexte: c } = await nouvellePage(375, 667, { horloge: true });
  await connecter(p);
  await ouvrirAccueil(p);
  await p.fill('#accueil-date', jourParis(3));
  await p.fill('#accueil-heure', '20:30');
  await p.clock.fastForward('02:00:30');
  await p.waitForSelector('#ecran-connexion:not([hidden])');
  const raison = await p.textContent('#erreur-connexion');
  verifier(/Session expirée/.test(raison) && /gardé/.test(raison), `session expirée : retour à la connexion, date gardée (« ${raison} »)`);
  await p.clock.resume();
  await p.fill('#mot-de-passe', banc.motDePasse);
  await p.click('#bouton-connexion');
  await p.waitForSelector('#ecran-accueil:not([hidden])');
  verifier(await p.inputValue('#accueil-date') === jourParis(3) && await p.inputValue('#accueil-heure') === '20:30', 'après reconnexion : l’écran « Accueil » rouvert avec la date choisie');
  await c.close();
}

console.log('\n# Mise en page');
for (const [l, h] of [[320, 568], [375, 667], [1440, 900]]) {
  const { page: p, contexte: c, erreurs: e } = await nouvellePage(l, h);
  await connecter(p);
  await ouvrirAccueil(p);
  const m = await p.evaluate(() => {
    const ecran = document.getElementById('ecran-accueil');
    const visibles = [...ecran.querySelectorAll('button, input')].filter((b) => b.offsetParent !== null);
    const petits = visibles.filter((b) => { const r = b.getBoundingClientRect(); return r.height < 44 || r.width < 44; }).map((b) => b.id || b.textContent.trim());
    return { large: document.documentElement.scrollWidth, petits, n: visibles.length, video: document.getElementById('accueil-video').getBoundingClientRect().height };
  });
  verifier(m.large <= l && m.petits.length === 0 && m.video > 100 && m.video <= h, `${l} × ${h} : rien ne dépasse (${m.large} px), ${m.n} commandes de 44 px au moins${m.petits.length ? ` (trop petites : ${m.petits.join(', ')})` : ''}, lecteur de ${Math.round(m.video)} px de haut`);
  verifier(e.length === 0, `${l} × ${h} : aucune erreur console${e.length ? ` (${e.join(' | ')})` : ''}`);
  await c.close();
}

verifier(erreurs.length === 0, `aucune erreur console${erreurs.length ? ` (${erreurs.join(' | ')})` : ''}`);
const journal = banc.journalServeur.join('\n');
verifier(banc.secrets.every((s) => !journal.includes(s)), 'aucun secret dans le journal du serveur');
await contexte.close();
await navigateur.close();
banc.fermer();
console.log(`\n${reussites} vérifications réussies, ${echecs} en échec.`);
process.exitCode = echecs ? 1 : 0;

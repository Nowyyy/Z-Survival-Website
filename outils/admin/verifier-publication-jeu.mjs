// Vérification de bout en bout de la rubrique « Jeu » de l'admin (lot publication-jeu) : node outils/admin/verifier-publication-jeu.mjs
// Banc local (outils/admin/banc.mjs) : vrai serveur sur SQLite, API GitHub simulée (site) et DOUBLE LOCAL du mécanisme « Publication » du jeu
// (serveur/tests/jeu-simule.js : répond comme le contrat de Docs/ref/publication-jeu.md), tâche Cloud Scheduler simulée (jeton OIDC signé
// par les clés du banc). Le mécanisme réel du jeu n'existe pas encore sur sa branche par défaut : aucun appel au vrai dépôt du jeu.
// - lecture de la Pull Request (hash pré-rempli), heures affichées (Paris et UTC) = heure envoyée ;
// - essai à blanc de bout en bout : envoi (essai: true), suivi (envoyé → en cours → réussi), compte rendu affiché ;
// - liaison avec la bascule programmée de l'accueil (même minute), récapitulatif de confirmation, planification, refus d'une deuxième ;
// - rubrique Accueil : « Reprendre l'heure de la sortie du jeu » ; tâche planifiée : appel refusé sans bon jeton, rien d'envoyé avant H − 30 ;
// - annulation avant l'envoi (aucun appel au jeu) ; « jeton absent » sans erreur ; 320, 375 et 1440 px : rien ne dépasse ;
// - aucun secret dans les réponses du serveur, la page ni le journal ; aucune erreur console.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { demarrerBanc, ouvrirDepuisListe } from './banc.mjs';
import { isoParis } from '../../serveur/src/accueil.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

let echecs = 0;
let reussites = 0;
const verifier = (ok, texte) => {
  if (ok) reussites += 1; else echecs += 1;
  console.log(`${ok ? '  ok ' : 'ÉCHEC'} ${texte}`);
};
const SHA = '0123456789abcdef0123456789abcdef01234567';
const PR = 123;
const CAPTURES = process.env.CAPTURES || null; // dossier des captures (facultatif)
if (CAPTURES) mkdirSync(CAPTURES, { recursive: true });

const banc = await demarrerBanc({ avecJeu: true, prsJeu: { [PR]: { titre: 'Lot 9m — v0.9', sha: SHA } } });
const navigateur = await chromium.launch();
const reponses = [];

async function nouvellePage(b, largeur = 375, hauteur = 667) {
  const contexte = await navigateur.newContext({ viewport: { width: largeur, height: hauteur }, deviceScaleFactor: 1, locale: 'fr-FR', timezoneId: 'America/New_York' });
  await b.brancher(contexte);
  const page = await contexte.newPage();
  const erreurs = [];
  const dialogues = [];
  page.on('pageerror', (e) => erreurs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') erreurs.push(m.text()); });
  page.on('dialog', (d) => { dialogues.push(d.message()); d.accept(); });
  page.on('response', async (r) => { if (r.url().startsWith(b.ADRESSE_SERVEUR)) reponses.push(await r.text().catch(() => '')); });
  await page.goto(`${b.base}admin/`);
  await page.fill('#identifiant', b.identifiant);
  await page.fill('#mot-de-passe', b.motDePasse);
  await page.click('#bouton-connexion');
  await page.waitForSelector('#ecran-liste:not([hidden])');
  return { contexte, page, erreurs, dialogues };
}
const capture = async (page, nom) => { if (CAPTURES) await page.screenshot({ path: join(CAPTURES, `${nom}.png`), fullPage: true }); };

// --- 1. Essai à blanc de bout en bout (téléphone, 375 px) ---
console.log('\n# Essai à blanc');
const { contexte, page, erreurs, dialogues } = await nouvellePage(banc);
await ouvrirDepuisListe(page, 'jeu');
await page.waitForSelector('#ecran-jeu:not([hidden])');
verifier(await page.isHidden('#jeu-jeton-absent'), 'jeton du jeu rangé : pas d’alerte « jeton absent »');
verifier((await page.textContent('#jeu-statut')).includes('Aucune sortie planifiée'), 'état : aucune sortie planifiée');
verifier((await page.textContent('#jeu-reveil')).includes('Aucun réveil prévu') && banc.github.reveils.length === 0, 'au repos : aucun réveil du serveur programmé');

// Lot publication-jeu-2 : « Récupérer la version prête » (ligne « PRÊT À PLANIFIER » de l'agent du jeu sur la PR dev → main).
const attendreInfo = (texte) => page.waitForFunction((t) => document.getElementById('jeu-pret-info').textContent.includes(t), texte);
await page.click('#jeu-recuperer');
await attendreInfo('Rien de prêt');
verifier(await page.inputValue('#jeu-version') === '' && await page.inputValue('#jeu-sha') === '', 'version prête : sans ligne « PRÊT À PLANIFIER », rien n’est rempli et la raison s’affiche');
banc.jeu.commenter(PR, `PRÊT À PLANIFIER version=v0.9 sha=${SHA}`, 'NONE');
await page.evaluate(() => { document.getElementById('jeu-pret-info').textContent = ''; });
await page.click('#jeu-recuperer');
await attendreInfo('Rien de prêt');
verifier(await page.inputValue('#jeu-version') === '', 'version prête : ligne écrite par un inconnu ignorée');
banc.jeu.commenter(PR, `Contrôle : PRÊT À PUBLIER.\nPRÊT À PLANIFIER version=v0.9 sha=${SHA}`, 'OWNER');
banc.jeu.ci.push({ name: 'Tests', head_sha: SHA, status: 'completed', conclusion: 'success', created_at: new Date().toISOString() },
  { name: 'Pages', head_sha: SHA, status: 'completed', conclusion: 'success', created_at: new Date().toISOString() });
await page.click('#jeu-recuperer');
await attendreInfo('Validé par l’agent du jeu');
verifier(await page.inputValue('#jeu-version') === 'v0.9' && await page.inputValue('#jeu-pr') === String(PR) && await page.inputValue('#jeu-sha') === SHA
  && (await page.textContent('#jeu-pret-info')).includes('Tests réussi, Pages réussi') && (await page.textContent('#jeu-pret-info')).includes('repli dev → main'),
  'version prête validée (repli dev → main, aucun instantané) : version, Pull Request et hash remplis, contrôles affichés');

// Lot publication-jeu-3 : instantané figé publication/v0.9 → main (titre « Publication V0.9 »), préféré à dev → main.
const SHA_INST = 'fedcba9876543210fedcba9876543210fedcba98';
banc.jeu.prs[130] = { titre: 'Publication V0.9', sha: SHA_INST, branche: 'publication/v0.9' };
banc.jeu.commenter(130, `PRÊT À PLANIFIER version=v0.9 sha=${SHA_INST}`, 'OWNER');
banc.jeu.ci.push({ name: 'Tests', head_sha: SHA_INST, status: 'completed', conclusion: 'success', created_at: new Date().toISOString() });
await page.evaluate(() => { document.getElementById('jeu-pret-info').textContent = ''; });
await page.click('#jeu-recuperer');
await attendreInfo('Validé par l’agent du jeu');
const infoInst = await page.textContent('#jeu-pret-info');
verifier(await page.inputValue('#jeu-pr') === '130' && await page.inputValue('#jeu-sha') === SHA_INST && infoInst.includes('instantané publication/v0.9 → main')
  && infoInst.includes('Pages : non vérifié sur l’instantané'), 'instantané trouvé : PR publication/v0.9 → main préférée, « Pages : non vérifié sur l’instantané » sans bloquer');
banc.jeu.prs[130].sha = '0'.repeat(40);
await page.evaluate(() => { document.getElementById('jeu-pret-info').textContent = ''; });
await page.click('#jeu-recuperer');
await attendreInfo('Rien de prêt');
verifier((await page.textContent('#jeu-pret-info')).includes('commits ont été ajoutés'), 'tête de l’instantané changée : ligne périmée, rien de proposé');
banc.jeu.prs[130].ouverte = false;

await page.fill('#jeu-version', 'v0.9');
await page.fill('#jeu-pr', String(PR));
await page.click('#jeu-lire-pr');
await page.waitForFunction((s) => document.getElementById('jeu-sha').value === s && document.getElementById('jeu-pr-info').textContent.includes('Hash de tête'), SHA);
verifier(true, 'hash pré-rempli depuis la tête de la Pull Request');
verifier((await page.textContent('#jeu-pr-info')).includes('Lot 9m — v0.9'), 'titre de la Pull Request affiché');

// Heure de sortie : dans 2 h, minute pleine (heure de Paris), saisie comme le ferait le propriétaire.
const sortie = Math.ceil((Date.now() + 2 * 3600 * 1000) / 60000) * 60000;
const isoSortie = isoParis(sortie);
await page.fill('#jeu-date', isoSortie.slice(0, 10));
await page.fill('#jeu-heure', isoSortie.slice(11, 16));
const heureUtc = new Date(sortie).toISOString().slice(11, 16);
const recapHeures = await page.textContent('#jeu-heures');
verifier(recapHeures.includes(isoSortie.slice(11, 16).replace(':', ':')) && recapHeures.includes(`${heureUtc} UTC`),
  `heures affichées : ${isoSortie.slice(11, 16)} à Paris = ${heureUtc} UTC (« ${recapHeures.slice(0, 90)}… »)`);

await page.click('#jeu-essai');
await page.waitForFunction(() => document.querySelector('#jeu-essais .admin-statut')?.textContent === 'Essai réussi', null, { timeout: 30000 });
const envoi = JSON.parse(banc.jeu.envois.at(-1) ? JSON.stringify(banc.jeu.envois.at(-1)) : '{}');
verifier(envoi.event_type === 'publier-version' && envoi.client_payload?.essai === true, 'essai envoyé au double du jeu : publier-version, essai: true');
verifier(envoi.client_payload?.heure === isoSortie, `heure envoyée = heure affichée (${envoi.client_payload?.heure})`);
verifier(envoi.client_payload?.version === 'v0.9' && envoi.client_payload?.pr === PR && envoi.client_payload?.sha === SHA
  && /^[0-9a-f-]{36}$/.test(envoi.client_payload?.id ?? ''), 'version, Pull Request, hash et identifiant unique envoyés');
const texteEssai = await page.textContent('#jeu-essais');
verifier(/rien n'a été publié/.test(texteEssai) && /acceptée au vrai déclenchement/.test(texteEssai), 'compte rendu du mécanisme affiché (heure acceptée)');
verifier(texteEssai.includes('Voir l’exécution dans GitHub'), 'lien vers l’exécution affiché');
verifier(dialogues.some((d) => d.includes('essai à blanc') && d.includes(SHA)), 'confirmation avant l’essai');
verifier(banc.github.reveils.length >= 1, `essai : réveil programmé pour le suivi (${banc.github.reveils.length})`);
await page.waitForFunction(() => document.getElementById('jeu-reveil').textContent.includes('Aucun réveil prévu'), null, { timeout: 30000 });
verifier(true, 'essai terminé : plus aucun réveil prévu, le serveur se rendort');
await capture(page, 'jeu-essai-375');

// --- 2. Liaison avec la bascule programmée de l'accueil, puis planification ---
console.log('\n# Planification liée à l’accueil');
const jeton = await banc.connecter();
const accueil = await banc.api('GET', '/api/admin/accueil', { jeton });
const prog = await banc.api('PUT', '/api/admin/accueil', { jeton, corps: { versionActive: 'v1', bascule: { version: 'v2', le: isoSortie }, sha: accueil.json.sha } });
verifier(prog.statut === 200, 'bascule de l’accueil programmée à la même heure (préparation)');
await page.click('#jeu-actualiser');
await page.waitForFunction(() => document.querySelectorAll('#jeu-liaison option').length === 2);
await page.fill('#jeu-date', '');
await page.fill('#jeu-heure', '');
await page.selectOption('#jeu-liaison', 'accueil');
verifier(await page.inputValue('#jeu-date') === isoSortie.slice(0, 10) && await page.inputValue('#jeu-heure') === isoSortie.slice(11, 16),
  'choisir la publication du site reprend son heure');
await page.click('#jeu-planifier');
await page.waitForSelector('#jeu-carte-active:not([hidden])');
const recap = dialogues.at(-1);
verifier(recap.includes('Version : v0.9') && recap.includes(`n° ${PR}`) && recap.includes(SHA) && recap.includes('heure de Paris') && recap.includes(`${heureUtc} UTC`)
  && recap.includes('même minute'), 'récapitulatif de confirmation : version, Pull Request, hash, heure de Paris et UTC, liaison');
const active = await page.textContent('#jeu-active');
verifier(active.includes('Planifié') && active.includes('même minute ✔') && active.includes('Envoi au jeu'), 'sortie planifiée affichée, liée à l’accueil (même minute), envoi prévu');
verifier(await page.isDisabled('#jeu-planifier'), 'une seule sortie à la fois : « Planifier » désactivé');
// Lot publication-jeu-6 : réveils clés programmés d'avance dès la planification (H − 60, H − 30, H − 25, H − 10).
const iso = (ms) => new Date(ms).toISOString();
const cles = [60, 30, 25, 10].map((m) => iso(sortie - m * 60 * 1000));
for (let i = 0; i < 20 && !cles.every((c) => banc.github.reveils.some((x) => x.scheduleTime === c)); i += 1) await page.waitForTimeout(500);
const signes = cles.map((c) => banc.github.reveils.find((x) => x.scheduleTime === c));
verifier(signes.every((x) => x && x.httpRequest.url.endsWith('/api/tache/publication-jeu') && x.httpRequest.oidcToken?.serviceAccountEmail?.startsWith('planificateur-site@')),
  `réveils clés programmés d'avance (H − 60, H − 30, H − 25, H − 10 : ${cles.map((c) => c.slice(11, 16)).join(', ')} UTC), signés par planificateur-site`);
await page.click('#jeu-actualiser');
await page.waitForFunction((h) => document.getElementById('jeu-reveil').textContent.includes(`${h} UTC`), cles[0].slice(11, 16), { timeout: 10000 }).catch(() => {});
verifier((await page.textContent('#jeu-reveil')).includes(`Prochain réveil du serveur : le ${new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long' }).format(sortie - 60 * 60 * 1000)}`)
  && (await page.textContent('#jeu-reveil')).includes(`${cles[0].slice(11, 16)} UTC`), 'admin : prochain réveil du serveur affiché (pré-contrôle de H − 60, heure de Paris et UTC)');
const deux = await banc.api('POST', '/api/admin/jeu/planifier', { jeton, corps: { version: 'v1.0', pr: PR, sha: SHA, date: isoSortie.slice(0, 10), heure: isoSortie.slice(11, 16) } });
verifier(deux.statut === 409, 'deuxième planification refusée (409)');
const passee = await banc.api('POST', '/api/admin/jeu/planifier', { jeton, corps: { version: 'v1.0', pr: PR, sha: SHA, date: '2020-01-01', heure: '19:00' } });
verifier(passee.statut === 400, 'heure passée refusée (400)');
await capture(page, 'jeu-planifie-375');

// Lot publication-jeu-2 : l'accueil reprogrammé une heure plus tard, la sortie du jeu suit.
const plusTard = isoParis(sortie + 3600 * 1000);
const a2 = await banc.api('GET', '/api/admin/accueil', { jeton });
await banc.api('PUT', '/api/admin/accueil', { jeton, corps: { versionActive: 'v1', bascule: { version: 'v2', le: plusTard }, sha: a2.json.sha } });
await page.click('#jeu-actualiser');
await page.waitForFunction((h) => document.getElementById('jeu-active').textContent.includes(h), plusTard.slice(11, 16));
verifier((await page.textContent('#jeu-active')).includes('même minute ✔'), `accueil reprogrammé : la sortie du jeu suit sa nouvelle heure (${plusTard.slice(11, 16)}), toujours à la même minute`);

// Rubrique Accueil : reprendre l'heure de la sortie du jeu.
await ouvrirDepuisListe(page, 'accueil');
await page.waitForSelector('#accueil-jeu:not([hidden])');
verifier((await page.textContent('#accueil-jeu-texte')).includes('v0.9'), 'Accueil : « Reprendre l’heure de la sortie du jeu » proposé');
verifier(await page.isVisible('#accueil-lien-jeu') && (await page.textContent('#accueil-lien-jeu')).includes('déplace aussi la sortie du jeu'), 'Accueil : rappel de la liaison avec la sortie du jeu');
await ouvrirDepuisListe(page, 'jeu');
await page.waitForSelector('#ecran-jeu:not([hidden])');

// Tâche planifiée : bon jeton OIDC → accepté, rien d'envoyé avant H − 30 ; mauvais jeton → 401.
const avantTache = banc.jeu.envois.length;
const t1 = await banc.tache();
verifier(t1.statut === 200 && t1.json.envoyees === 0, `tâche planifiée acceptée, rien d’envoyé avant H − 30 (${JSON.stringify(t1.json)})`);
const t2 = await banc.tache({ aud: 'https://ailleurs.example' });
const t3 = await fetch(`${banc.local}/api/tache/publication-jeu`, { method: 'POST' });
verifier(t2.statut === 401 && t3.status === 401, 'tâche planifiée : mauvaise audience ou sans jeton → 401');
verifier(banc.jeu.envois.length === avantTache, 'aucun envoi supplémentaire');

// Annulation avant l'envoi : aucun appel au jeu.
const appelsAvant = banc.jeu.appels.filter((a) => a.methode === 'POST').length;
await page.click('#jeu-annuler');
await page.waitForSelector('#jeu-carte-active', { state: 'hidden' });
verifier(dialogues.some((d) => d.includes('Rien n’a encore été envoyé')), 'confirmation avant l’annulation');
verifier(dialogues.at(-1).includes('Retirer aussi le changement programmé de l’accueil'), 'annulation d’une sortie liée : on demande s’il faut retirer aussi l’accueil');
const apresAnnul = await banc.api('GET', '/api/admin/accueil', { jeton: await banc.connecter() });
verifier(apresAnnul.json.bascule === null, 'réponse « oui » : la programmation de l’accueil est retirée');
verifier((await page.textContent('#jeu-historique')).includes('Annulé'), 'annulée : visible dans les sorties précédentes');
verifier(banc.jeu.appels.filter((a) => a.methode === 'POST').length === appelsAvant, 'annulation avant l’envoi : aucun appel au jeu');
verifier(!(await page.isDisabled('#jeu-planifier')), 'une nouvelle sortie peut être planifiée');
verifier((await page.textContent('#jeu-reveil')).includes('Aucun réveil prévu'), 'sortie annulée : plus aucun réveil prévu');

// --- 3. Tailles d'écran ---
console.log('\n# Tailles d’écran');
for (const [l, h] of [[320, 568], [375, 667], [1440, 900]]) {
  await page.setViewportSize({ width: l, height: h });
  await page.waitForTimeout(200);
  const m = await page.evaluate(() => {
    const ecran = document.getElementById('ecran-jeu');
    const visibles = [...ecran.querySelectorAll('button, input, select')].filter((b) => b.offsetParent !== null);
    const petits = visibles.filter((b) => b.getBoundingClientRect().height < 44).map((b) => b.id || b.textContent.trim());
    return { large: document.documentElement.scrollWidth, petits, n: visibles.length };
  });
  verifier(m.large <= l && m.petits.length === 0, `${l} × ${h} : rien ne dépasse (${m.large} px), ${m.n} commandes de 44 px de haut au moins${m.petits.length ? ` (trop petites : ${m.petits.join(', ')})` : ''}`);
  await capture(page, `jeu-${l}`);
}
verifier(erreurs.length === 0, `aucune erreur console${erreurs.length ? ` (${erreurs.join(' | ')})` : ''}`);
await contexte.close();

// --- 4. Sans jeton du jeu : « jeton absent », sans erreur ---
console.log('\n# Sans jeton du jeu');
const sans = await demarrerBanc();
const p2 = await nouvellePage(sans);
await ouvrirDepuisListe(p2.page, 'jeu');
await p2.page.waitForSelector('#ecran-jeu:not([hidden])');
verifier(await p2.page.isVisible('#jeu-jeton-absent') && (await p2.page.textContent('#jeu-statut')) === 'Jeton absent', '« Jeton absent » affiché clairement');
verifier(await p2.page.isDisabled('#jeu-essai') && await p2.page.isDisabled('#jeu-planifier'), 'essai et planification désactivés');
verifier(await p2.page.isHidden('#jeu-reveil'), 'jeton absent : pas de ligne de réveil (l’alerte du jeton suffit)');
verifier(await p2.page.isHidden('#erreur-jeu') && p2.erreurs.length === 0, `aucune erreur${p2.erreurs.length ? ` (${p2.erreurs.join(' | ')})` : ''}`);
await capture(p2.page, 'jeu-jeton-absent-375');
await p2.contexte.close();
sans.fermer();

// --- 5. Secrets ---
console.log('\n# Secrets');
const tout = reponses.join('\n');
verifier(!tout.includes(banc.jetonJeu) && !/github_pat_/.test(tout), `aucun jeton dans les ${reponses.length} réponses du serveur reçues par la page`);
const journal = banc.journalServeur.join('\n');
verifier(banc.secrets.every((s) => !journal.includes(s)), 'aucun secret dans le journal du serveur');
verifier(journal.includes('Publication du jeu : demande envoyée'), 'envoi journalisé (sans valeur secrète)');
verifier(banc.jeu.appels.every((a) => a.entetes.Authorization === `Bearer ${banc.jetonJeu}`), 'le serveur seul présente le jeton au dépôt du jeu');

await navigateur.close();
banc.fermer();
console.log(`\n${reussites} vérifications réussies, ${echecs} en échec.`);
process.exitCode = echecs ? 1 : 0;

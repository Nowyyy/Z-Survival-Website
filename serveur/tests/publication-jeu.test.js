// Lot publication-jeu : planification de la sortie du jeu, envoi unique à H − 30 min par la tâche planifiée (horloge simulée, heure
// d'hiver et d'été), suivi, annulation avant et après l'envoi, refus, routes protégées, appel de la tâche vérifié (OIDC), aucun secret
// renvoyé ni journalisé. Le dépôt du jeu est un double local (tests/jeu-simule.js) ; aucune requête réseau réelle.

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fabriquer, ORIGINE } from './aide.js';
import { jeuSimule } from './jeu-simule.js';
import { creerVerificateurOidc, ADRESSE_CLES_GOOGLE } from '../src/oidc.js';
import { parisVersMs, heures } from '../src/publication-jeu.js';
import { ADRESSE_SERVICE, COMPTE_TACHE, lireConfig, valeursSecretes } from '../src/config.js';
import { fichierAccueil, isoParis } from '../src/accueil.js';
import { creerJeton } from '../src/jeton.js';

const JETON_JEU = `github_pat_${randomBytes(30).toString('hex')}`;
const JETON_SITE = `github_pat_${randomBytes(30).toString('hex')}`;
const SHA = 'a'.repeat(39) + 'b';
const PR = 123;
const HIVER = { date: '2026-12-05', heure: '19:00', utc: '2026-12-05T18:00:00Z', paris: '2026-12-05T19:00:00+01:00' };
const ETE = { date: '2027-06-12', heure: '19:00', utc: '2027-06-12T17:00:00Z', paris: '2027-06-12T19:00:00+02:00' };
const MIN = 60 * 1000;
// Jeton d'admin frais à l'heure simulée (il vaut 2 h et l'horloge des tests avance de plusieurs heures).
const jt = () => creerJeton(s.config.cleSession, horloge.t).jeton;

// --- Clés OIDC de test (Google simulé) ---
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const JWKS = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'cle-test', alg: 'RS256', use: 'sig' }] };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function jetonOidc(charge, { cle = privateKey, kid = 'cle-test' } = {}) {
  const entete = b64({ alg: 'RS256', kid, typ: 'JWT' });
  const corps = b64(charge);
  return `${entete}.${corps}.${sign('RSA-SHA256', Buffer.from(`${entete}.${corps}`), cle).toString('base64url')}`;
}

// --- dépôt du site simulé : contenus/accueil.json et table des versions (liaison avec la bascule de l'accueil) ---
const TABLE = readFileSync(new URL('../../js/accueil-boucle.js', import.meta.url), 'utf8');
const shaDe = (t) => createHash('sha1').update(t).digest('hex');
function siteSimule() {
  const etat = { contenu: fichierAccueil({ versionActive: 'v1', bascule: null }), commits: [], conflit: 0, panne: false };
  etat.fetch = async (adresse, options = {}) => {
    if (options.headers?.Authorization !== `Bearer ${JETON_SITE}`) return new Response('{}', { status: 401 });
    if (etat.panne) return new Response('{}', { status: 500 });
    if ((options.method ?? 'GET') === 'PUT') { // écriture de contenus/accueil.json (sha obligatoire et à jour, comme GitHub)
      const corps = JSON.parse(options.body);
      if (etat.conflit > 0) { etat.conflit -= 1; etat.contenu += ' '; } // modifié ailleurs juste avant
      if (corps.sha !== shaDe(etat.contenu)) return Response.json({ message: 'conflict' }, { status: 409 });
      etat.contenu = Buffer.from(corps.content, 'base64').toString('utf8');
      etat.commits.push(corps.message);
      return Response.json({ content: { sha: shaDe(etat.contenu) }, commit: { sha: 'c'.repeat(40) } });
    }
    const texte = /accueil-boucle\.js/.test(adresse) ? TABLE : /contenus\/accueil\.json/.test(adresse) ? etat.contenu : null;
    if (texte === null) return new Response('{}', { status: 404 });
    return Response.json({ sha: shaDe(texte), content: Buffer.from(texte).toString('base64') });
  };
  return etat;
}

let s; let jeu; let site; let horloge; let google;
// Lot publication-jeu-4 : serveur de métadonnées et Cloud Tasks simulés (réveils ponctuels).
const JETON_GOOGLE = `ya29.${randomBytes(24).toString('hex')}`;
const FILE = 'projects/z-survival-website/locations/europe-west3/queues/publication-jeu';
const ENV_REVEILS = { FILE_REVEILS: FILE, REVEILS_API: 'https://taches.test', METADONNEES_URL: 'http://meta.test' };
function googleSimule() {
  const etat = { taches: [], noms: new Set(), jetons: 0, panne: false };
  etat.fetch = async (url, o = {}) => {
    if (url.startsWith('http://meta.test/computeMetadata/v1/instance/service-accounts/default/token')) {
      if (o.headers?.['Metadata-Flavor'] !== 'Google') return new Response('', { status: 403 });
      etat.jetons += 1;
      return Response.json({ access_token: JETON_GOOGLE, expires_in: 3599, token_type: 'Bearer' });
    }
    if (url === `https://taches.test/v2/${FILE}/tasks` && o.method === 'POST') {
      if (o.headers?.Authorization !== `Bearer ${JETON_GOOGLE}`) return new Response('{}', { status: 401 });
      if (etat.panne) return new Response('{}', { status: 503 });
      const tache = JSON.parse(o.body).task;
      if (etat.noms.has(tache.name)) return Response.json({ error: { status: 'ALREADY_EXISTS' } }, { status: 409 });
      etat.noms.add(tache.name);
      etat.taches.push(tache);
      return Response.json(tache);
    }
    return new Response('{}', { status: 404 });
  };
  return etat;
}
async function preparer({ env = {}, maintenant = Date.parse('2026-12-05T12:00:00Z') } = {}) {
  horloge = { t: maintenant };
  jeu = jeuSimule({ jeton: JETON_JEU, avance: 'auto', maintenant: () => horloge.t, prs: { [PR]: { titre: 'Lot 9m — v0.9', sha: SHA } } });
  site = siteSimule();
  google = googleSimule();
  const verifierOidc = creerVerificateurOidc({ maintenant: () => horloge.t, fetchCles: async (u) => (u === ADRESSE_CLES_GOOGLE ? Response.json(JWKS) : new Response('', { status: 404 })) });
  s = await fabriquer({ env: { GITHUB_JETON_JEU: JETON_JEU, GITHUB_JETON_IMAGES: JETON_SITE, ...env }, fetchJeu: (...a) => jeu.fetch(...a), fetchGithub: (...a) => site.fetch(...a), verifierOidc, fetchGoogle: (...a) => google.fetch(...a) });
  s.horloge.t = maintenant;
  horloge = s.horloge;
  await s.connecter(); // la vraie connexion marche ; ensuite, jt() à chaque requête
}
const chargeTache = (extra = {}) => ({
  iss: 'https://accounts.google.com', aud: ADRESSE_SERVICE, email: COMPTE_TACHE, email_verified: true,
  iat: Math.floor(horloge.t / 1000), exp: Math.floor(horloge.t / 1000) + 3600, ...extra,
});
const tache = (charge = chargeTache()) => s.requete('POST', '/api/tache/publication-jeu', { entetes: { Authorization: `Bearer ${jetonOidc(charge)}` } });
const planifier = (h = HIVER, extra = {}) => s.requete('POST', '/api/admin/jeu/planifier', { jeton: jt(), corps: { version: 'v0.9', pr: PR, sha: SHA, date: h.date, heure: h.heure, ...extra } });
const etat = () => s.requete('GET', '/api/admin/jeu', { jeton: jt() });
const dispatches = () => jeu.appels.filter((a) => a.chemin.endsWith('/dispatches'));

describe('heure de Paris', () => {
  test('hiver, été, heures inexistante et double refusées', () => {
    assert.equal(new Date(parisVersMs(HIVER.date, HIVER.heure)).toISOString(), '2026-12-05T18:00:00.000Z');
    assert.equal(new Date(parisVersMs(ETE.date, ETE.heure)).toISOString(), '2027-06-12T17:00:00.000Z');
    assert.deepEqual(heures(Date.parse(HIVER.utc)), { paris: HIVER.paris, utc: HIVER.utc });
    assert.deepEqual(heures(Date.parse(ETE.utc)), { paris: ETE.paris, utc: ETE.utc });
    assert.throws(() => parisVersMs('2027-03-28', '02:30'), /n'existe pas/);
    assert.throws(() => parisVersMs('2026-10-25', '02:30'), /existe deux fois/);
    assert.throws(() => parisVersMs('2026-02-30', '19:00'), /impossible/);
    assert.throws(() => parisVersMs('2026-12-05', '7h'), /attendues/);
  });
});

describe('publication du jeu', () => {
  beforeEach(() => preparer());
  afterEach(() => s.fermer());

  test('routes protégées : sans connexion 401, autre origine 403', async () => {
    for (const [m, c] of [['GET', '/api/admin/jeu'], ['GET', `/api/admin/jeu/pr/${PR}`], ['POST', '/api/admin/jeu/planifier'], ['POST', '/api/admin/jeu/essai'],
      ['POST', '/api/admin/jeu/1/annuler'], ['PUT', '/api/admin/jeu/brouillon'], ['DELETE', '/api/admin/jeu/brouillon']]) {
      assert.equal((await s.requete(m, c, { corps: m === 'GET' || m === 'DELETE' ? undefined : {} })).statut, 401, `${m} ${c}`);
      assert.equal((await s.requete(m, c, { jeton: jt(), origine: 'https://exemple.com' })).statut, 403, `${m} ${c} origine`);
    }
    assert.equal((await etat()).statut, 200);
  });

  test('tâche planifiée : jeton OIDC de Google obligatoire et vérifié', async () => {
    assert.equal((await s.requete('POST', '/api/tache/publication-jeu')).statut, 401);
    assert.equal((await s.requete('POST', '/api/tache/publication-jeu', { jeton: jt() })).statut, 401); // jeton de l'admin : refusé
    assert.equal((await tache(chargeTache({ aud: 'https://ailleurs.example' }))).statut, 401);
    assert.equal((await tache(chargeTache({ email: 'intrus@example.com' }))).statut, 401);
    assert.equal((await tache(chargeTache({ email_verified: false }))).statut, 401);
    assert.equal((await tache(chargeTache({ iss: 'https://faux.example' }))).statut, 401);
    assert.equal((await tache(chargeTache({ exp: Math.floor(horloge.t / 1000) - 600 }))).statut, 401);
    const autre = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    const faux = jetonOidc(chargeTache(), { cle: autre });
    assert.equal((await s.requete('POST', '/api/tache/publication-jeu', { entetes: { Authorization: `Bearer ${faux}` } })).statut, 401);
    const ok = await tache();
    assert.equal(ok.statut, 200);
    assert.deepEqual(ok.json, { configure: true, envoyees: 0, suivies: 0, prochain_reveil: null });
    assert.ok(s.lignes.some((l) => l.includes('appel refusé')));
  });

  test('Pull Request : hash de tête lu dans le dépôt du jeu', async () => {
    const r = await s.requete('GET', `/api/admin/jeu/pr/${PR}`, { jeton: jt() });
    assert.equal(r.statut, 200);
    assert.equal(r.json.pr.sha, SHA);
    assert.equal(r.json.pr.titre, 'Lot 9m — v0.9');
    assert.equal((await s.requete('GET', '/api/admin/jeu/pr/999', { jeton: jt() })).statut, 404);
    assert.equal((await s.requete('GET', '/api/admin/jeu/pr/abc', { jeton: jt() })).statut, 400);
  });

  test('refus : heure passée, à moins de 40 min, champs invalides, deux publications', async () => {
    horloge.t = Date.parse('2026-12-05T18:30:00Z');
    assert.match((await planifier()).json.erreur, /passée/);
    horloge.t = Date.parse('2026-12-05T17:21:00Z'); // 39 min avant
    assert.match((await planifier()).json.erreur, /40 minutes/);
    horloge.t = Date.parse('2026-12-05T17:20:00Z'); // 40 min avant : accepté
    for (const extra of [{ version: '0.9' }, { pr: 0 }, { sha: 'xyz' }, { inconnu: 1 }]) assert.equal((await planifier(HIVER, extra)).statut, 400);
    const r = await planifier();
    assert.equal(r.statut, 201);
    assert.equal(r.json.publication.statut, 'planifie');
    const deux = await planifier({ date: '2026-12-06', heure: '19:00' });
    assert.equal(deux.statut, 409);
    assert.match(deux.json.erreur, /déjà planifiée/);
    assert.equal(dispatches().length, 0);
  });

  for (const [nom, h] of [['hiver', HIVER], ['été', ETE]]) {
    test(`envoi unique à H − 30 min (${nom}) : heure affichée = heure envoyée`, async () => {
      horloge.t = Date.parse(h.utc) - 3 * 3600 * 1000;
      const r = await planifier(h);
      assert.equal(r.statut, 201);
      const p = r.json.publication;
      assert.equal(p.heure, h.paris);
      assert.equal(p.heure_utc, h.utc);
      assert.equal(p.envoi_prevu.utc, new Date(Date.parse(h.utc) - 30 * MIN).toISOString().replace('.000Z', 'Z'));

      horloge.t = Date.parse(h.utc) - 31 * MIN;
      assert.equal((await tache()).json.envoyees, 0);
      assert.equal(dispatches().length, 0);

      horloge.t = Date.parse(h.utc) - 30 * MIN + 2000;
      const [a, b] = await Promise.all([tache(), tache()]); // deux passages simultanés : un seul envoi
      assert.equal(a.json.envoyees + b.json.envoyees, 1);
      assert.equal(dispatches().length, 1);
      const envoi = JSON.parse(dispatches()[0].corps);
      assert.deepEqual(envoi, { event_type: 'publier-version', client_payload: { version: 'v0.9', pr: PR, sha: SHA, heure: h.paris, essai: false, id: p.demande_id } });
      assert.equal(dispatches()[0].entetes.Authorization, `Bearer ${JETON_JEU}`);

      horloge.t += MIN;
      await tache();
      horloge.t += MIN;
      await tache();
      assert.equal(dispatches().length, 1, 'jamais deux envois');

      let e = (await etat()).json;
      assert.equal(e.active.statut, 'en_cours'); // le double attend l'heure
      assert.equal(e.active.nom_execution, `Publication v0.9 ${p.demande_id}`);
      assert.match(e.active.run_url, /^https:\/\/github\.com\/Nowyyy\/Z-Survival\/actions\/runs\/\d+$/);
      assert.match(e.active.etape, /Attente de l'heure/);

      horloge.t = Date.parse(h.utc) + 5000;
      await tache();
      e = (await etat()).json;
      assert.equal(e.active, null);
      assert.equal(e.historique[0].statut, 'publie');
      assert.match(e.historique[0].compte_rendu, /publiée/);
    });
  }

  test('suivi : échec du mécanisme (étape et raison)', async () => {
    await planifier();
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN;
    await tache();
    jeu.terminer('failure', 'Construction');
    const e = (await etat()).json;
    assert.equal(e.historique[0].statut, 'echoue');
    assert.equal(e.historique[0].etape, 'publier › Construction');
    assert.match(e.historique[0].raison, /échoué/);
    assert.match(e.historique[0].compte_rendu, /échouée/);
  });

  test('annulation avant l\'envoi : aucun appel au jeu, nouvelle planification possible', async () => {
    const p = (await planifier()).json.publication;
    const r = await s.requete('POST', `/api/admin/jeu/${p.id}/annuler`, { jeton: jt() });
    assert.equal(r.statut, 200);
    assert.equal(r.json.publication.statut, 'annule');
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN;
    await tache();
    assert.equal(jeu.appels.filter((a) => a.methode === 'POST').length, 0);
    assert.equal((await planifier({ date: '2026-12-06', heure: '19:00' })).statut, 201);
  });

  test('annulation après l\'envoi et avant l\'heure : exécution annulée ; après l\'heure : refusée', async () => {
    const p = (await planifier()).json.publication;
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN;
    await tache();
    horloge.t += 5 * MIN;
    const r = await s.requete('POST', `/api/admin/jeu/${p.id}/annuler`, { jeton: jt() });
    assert.equal(r.statut, 200);
    assert.equal(r.json.publication.statut, 'annule');
    assert.equal(jeu.annulations.length, 1);

    const q = (await planifier({ date: '2026-12-05', heure: '20:00' })).json.publication;
    horloge.t = Date.parse('2026-12-05T19:00:00Z') - 30 * MIN;
    await tache();
    horloge.t = Date.parse('2026-12-05T19:00:00Z') + MIN;
    const trop = await s.requete('POST', `/api/admin/jeu/${q.id}/annuler`, { jeton: jt() });
    assert.equal(trop.statut, 409);
    assert.match(trop.json.erreur, /passée/);
  });

  test('envoi incertain (502 reçu) : recherche par le nom, pas de second envoi', async () => {
    await planifier();
    jeu.panne = 1;
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN;
    await tache();
    assert.equal(dispatches().length, 1);
    assert.equal((await etat()).json.active.envoi_incertain, true);
    horloge.t += MIN;
    await tache(); // moins de 2 min : on attend
    assert.equal(dispatches().length, 1);
    horloge.t += MIN + 1000;
    await tache();
    assert.equal(dispatches().length, 1, 'retrouvée par son nom, sans renvoi');
    assert.equal((await etat()).json.active.statut, 'en_cours');
  });

  test('envoi perdu (502, jamais reçu) ou coupé : renvoyé avec le même id, une seule exécution', async () => {
    const p = (await planifier()).json.publication;
    jeu.perte = 1;
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN;
    await tache();
    horloge.t += 2 * MIN + 1000;
    jeu.coupure = 1;
    await tache();
    horloge.t += 2 * MIN + 1000;
    await tache();
    const ids = dispatches().map((d) => JSON.parse(d.corps).client_payload.id);
    assert.deepEqual(ids, [p.demande_id, p.demande_id]);
    assert.equal(jeu.runs.length, 1);
    assert.equal((await etat()).json.active.statut, 'en_cours');
  });

  test('trop tard (aucun passage avant H − 11 min) : échec sans envoi', async () => {
    await planifier();
    horloge.t = Date.parse(HIVER.utc) - 10 * MIN;
    await tache();
    assert.equal(dispatches().length, 0);
    const e = (await etat()).json;
    assert.equal(e.historique[0].statut, 'echoue');
    assert.match(e.historique[0].raison, /Trop tard/);
  });

  test('exécution introuvable 10 min après l\'envoi (mécanisme absent) : échec clair', async () => {
    await planifier();
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN;
    const avant = jeu.fetch; // le mécanisme « absent » : la demande est acceptée mais aucune exécution n'apparaît
    jeu.fetch = async (u, o) => { const r = await avant(u, o); if (u.endsWith('/dispatches')) jeu.runs.length = 0; return r; };
    await tache();
    horloge.t += 11 * MIN;
    await tache();
    const e = (await etat()).json;
    assert.equal(e.historique[0].statut, 'echoue');
    assert.match(e.historique[0].raison, /Aucune exécution/);
  });

  test('essai à blanc : envoyé tout de suite (heure prévue, sinon maintenant + 30 min), compte rendu', async () => {
    const sans = await s.requete('POST', '/api/admin/jeu/essai', { jeton: jt(), corps: { version: 'v0.9', pr: PR, sha: SHA } });
    assert.equal(sans.statut, 200);
    assert.equal(sans.json.publication.statut, 'envoye');
    let envoi = JSON.parse(dispatches()[0].corps).client_payload;
    assert.equal(envoi.essai, true);
    assert.equal(envoi.heure, '2026-12-05T13:30:00+01:00'); // 12:00Z + 30 min, à l'heure de Paris

    await planifier(); // une vraie sortie planifiée n'empêche pas un essai
    const avec = await s.requete('POST', '/api/admin/jeu/essai', { jeton: jt(), corps: { version: 'v0.9', pr: PR, sha: SHA, date: HIVER.date, heure: HIVER.heure } });
    envoi = JSON.parse(dispatches()[1].corps).client_payload;
    assert.equal(envoi.heure, HIVER.paris);
    assert.equal(envoi.essai, true);
    jeu.terminer('success');
    const e = (await etat()).json;
    assert.equal(e.essais[0].id, avec.json.publication.id);
    assert.equal(e.essais[0].statut, 'publie');
    assert.match(e.essais[0].compte_rendu, /rien n'a été publié/);
    assert.equal(e.active.statut, 'planifie', 'la vraie sortie reste planifiée');
  });

  test('brouillon : gardé, remplacé, effacé à la planification', async () => {
    await s.requete('PUT', '/api/admin/jeu/brouillon', { jeton: jt(), corps: { version: 'v0.9', pr: '123' } });
    let e = (await s.requete('PUT', '/api/admin/jeu/brouillon', { jeton: jt(), corps: { version: 'v0.9', pr: PR, sha: SHA, date: HIVER.date, heure: HIVER.heure } })).json;
    assert.equal(e.brouillon.statut, 'brouillon');
    assert.equal(e.brouillon.heure, HIVER.paris);
    await planifier();
    e = (await etat()).json;
    assert.equal(e.brouillon, null);
  });

  test('liaison avec la bascule programmée de l\'accueil : même minute exigée, écart signalé', async () => {
    site.contenu = fichierAccueil({ versionActive: 'v1', bascule: { version: 'v2', le: HIVER.paris } });
    let e = (await etat()).json;
    assert.deepEqual(e.site, [{ source: 'accueil', libelle: 'Accueil du site : passage à la version v2', le: HIVER.paris }]);
    assert.equal((await planifier({ date: HIVER.date, heure: '19:01' }, { liaison: 'accueil' })).statut, 409);
    const r = await planifier(HIVER, { liaison: 'accueil' });
    assert.equal(r.statut, 201);
    e = (await etat()).json;
    assert.equal(e.active.liaison.alignee, true);
    // Lot publication-jeu-2 : l'accueil reprogrammé (encore à 40 min au moins), la sortie du jeu suit sa nouvelle heure.
    site.contenu = fichierAccueil({ versionActive: 'v1', bascule: { version: 'v2', le: '2026-12-05T19:30:00+01:00' } });
    e = (await etat()).json;
    assert.equal(e.active.heure, '2026-12-05T19:30:00+01:00');
    assert.equal(e.active.liaison.alignee, true);
    assert.ok(e.active.evenements.some((v) => v.type === 'liaison_deplacee'));
  });

  test('aucun secret dans les réponses ni dans le journal', async () => {
    const r = [];
    r.push(await etat());
    r.push(await s.requete('GET', `/api/admin/jeu/pr/${PR}`, { jeton: jt() }));
    r.push(await planifier());
    r.push(await s.requete('POST', '/api/admin/jeu/essai', { jeton: jt(), corps: { version: 'v0.9', pr: PR, sha: SHA } }));
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN;
    r.push(await tache());
    jeu.panne = 1;
    r.push(await etat());
    for (const x of r) {
      assert.ok(!x.texte.includes(JETON_JEU), 'jeton du jeu renvoyé');
      assert.ok(!x.texte.includes(JETON_SITE));
      assert.ok(!/github_pat_/.test(x.texte));
    }
    const journal = s.lignes.join('\n');
    assert.ok(journal.includes('Publication du jeu : demande envoyée'));
    assert.ok(!journal.includes(JETON_JEU) && !/github_pat_/.test(journal));
  });
});

describe('sans jeton du jeu', () => {
  beforeEach(() => preparer({ env: { GITHUB_JETON_JEU: '' } }));
  afterEach(() => s.fermer());

  test('« jeton absent » : lecture sans erreur, rien n\'est envoyé', async () => {
    const e = await etat();
    assert.equal(e.statut, 200);
    assert.equal(e.json.configure, false);
    const p = await planifier();
    assert.equal(p.statut, 503);
    assert.match(p.json.erreur, /Jeton absent/);
    assert.equal((await s.requete('POST', '/api/admin/jeu/essai', { jeton: jt(), corps: { version: 'v0.9', pr: PR, sha: SHA } })).statut, 503);
    assert.deepEqual((await tache()).json, { configure: false, envoyees: 0, suivies: 0 });
    assert.equal(jeu.appels.length, 0);
  });
});

describe('origine', () => {
  beforeEach(() => preparer());
  afterEach(() => s.fermer());
  test('depuis le site : CORS accepté', async () => {
    const r = await s.requete('GET', '/api/admin/jeu', { jeton: jt(), origine: ORIGINE });
    assert.equal(r.statut, 200);
    assert.equal(r.entetes.get('Access-Control-Allow-Origin'), ORIGINE);
  });
});

describe('configuration', () => {
  test('en production, les clés OIDC sont toujours celles de Google ; le jeton du jeu est masqué dans le journal', () => {
    const prod = lireConfig({ NODE_ENV: 'production', TACHE_CLES_URL: 'http://127.0.0.1:1/cles', GITHUB_JETON_JEU: JETON_JEU });
    assert.equal(prod.clesTache, ADRESSE_CLES_GOOGLE);
    assert.equal(prod.audienceTache, ADRESSE_SERVICE);
    assert.equal(prod.compteTache, COMPTE_TACHE);
    assert.ok(valeursSecretes(prod).includes(JETON_JEU));
    assert.equal(lireConfig({ NODE_ENV: 'test', TACHE_CLES_URL: 'http://127.0.0.1:1/cles' }).clesTache, 'http://127.0.0.1:1/cles');
  });
});

// ---------- Lot publication-jeu-2 : liaison automatique, protection du site, version prête ----------
const accueilA = (le) => fichierAccueil({ versionActive: 'v1', bascule: le ? { version: 'v2', le } : null });
const basculeLue = () => JSON.parse(site.contenu).bascule;

describe('liaison automatique avec l\'accueil', () => {
  beforeEach(async () => {
    await preparer();
    site.contenu = accueilA(HIVER.paris);
    assert.equal((await planifier(HIVER, { liaison: 'accueil' })).statut, 201);
  });
  afterEach(() => s.fermer());

  test('accueil reprogrammé : la sortie suit, puis part à la nouvelle H − 30 avec la nouvelle heure', async () => {
    site.contenu = accueilA('2026-12-05T20:15:00+01:00');
    await tache();
    const e = (await etat()).json;
    assert.equal(e.active.heure, '2026-12-05T20:15:00+01:00');
    assert.equal(e.active.heure_utc, '2026-12-05T19:15:00Z');
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN; // ancienne H − 30 : rien ne part
    await tache();
    assert.equal(dispatches().length, 0);
    horloge.t = Date.parse('2026-12-05T19:15:00Z') - 30 * MIN;
    await tache();
    assert.equal(dispatches().length, 1);
    assert.equal(JSON.parse(dispatches()[0].corps).client_payload.heure, '2026-12-05T20:15:00+01:00');
  });

  test('nouvelle heure à moins de 40 min : rien ne bouge, alerte notée une fois', async () => {
    horloge.t = Date.parse(HIVER.utc) - 60 * MIN;
    site.contenu = accueilA(isoParis(horloge.t + 20 * MIN));
    await tache();
    await tache();
    const e = (await etat()).json;
    assert.equal(e.active.heure, HIVER.paris);
    assert.equal(e.active.liaison.alignee, false);
    assert.equal(e.active.liaison.etat, 'decalee_proche');
    assert.equal(e.active.evenements.filter((v) => v.type === 'liaison_decalee_proche').length, 1);
  });

  test('programmation de l\'accueil retirée : alerte seulement, la sortie part quand même', async () => {
    site.contenu = accueilA(null);
    await tache();
    await tache();
    let e = (await etat()).json;
    assert.equal(e.active.statut, 'planifie');
    assert.equal(e.active.liaison.etat, 'perdue');
    assert.equal(e.active.evenements.filter((v) => v.type === 'liaison_perdue').length, 1);
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN;
    await tache();
    assert.equal(dispatches().length, 1);
    e = (await etat()).json;
    assert.equal(e.active.statut, 'en_cours');
  });

  test('accueil illisible : rien ne change', async () => {
    site.panne = true;
    await tache();
    site.panne = false;
    const e = (await etat()).json;
    assert.equal(e.active.heure, HIVER.paris);
    assert.equal(e.active.liaison.etat, 'alignee');
  });

  test('accueil reprogrammé après l\'envoi : la sortie ne bouge plus, alerte', async () => {
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN;
    await tache();
    site.contenu = accueilA('2026-12-05T20:15:00+01:00');
    await tache();
    const e = (await etat()).json;
    assert.equal(e.active.heure, HIVER.paris);
    assert.equal(e.active.liaison.etat, 'decalee_envoyee');
  });

  test('sortie échouée avant l\'heure : la programmation de l\'accueil est retirée (le site ne change pas)', async () => {
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN;
    await tache();
    horloge.t += 10 * MIN;
    jeu.terminer('failure', 'Construction');
    await tache();
    assert.equal(basculeLue(), null);
    assert.equal(site.commits.length, 1);
    const e = (await etat()).json;
    assert.equal(e.historique[0].site_protection, 'retire');
    assert.ok(e.historique[0].evenements.some((v) => v.type === 'site_retenu'));
    await tache();
    assert.equal(site.commits.length, 1, 'une seule fois');
  });

  test('échec à moins de 5 min de l\'heure : trop tard, alerte, l\'accueil reste programmé', async () => {
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN;
    await tache();
    horloge.t = Date.parse(HIVER.utc) - 4 * MIN;
    jeu.terminer('failure', 'Bascule');
    await tache();
    assert.equal(basculeLue().le, HIVER.paris);
    assert.equal((await etat()).json.historique[0].site_protection, 'trop_tard');
  });

  test('conflit pendant le retrait : relu et réessayé une fois', async () => {
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN;
    await tache();
    jeu.terminer('failure', 'Construction');
    site.conflit = 1;
    await tache();
    assert.equal(basculeLue(), null);
  });

  test('envoi trop tard (aucun passage avant H − 11) : échec et site retenu', async () => {
    horloge.t = Date.parse(HIVER.utc) - 10 * MIN;
    await tache();
    assert.equal(dispatches().length, 0);
    assert.equal(basculeLue(), null);
  });

  test('exécution annulée directement dans GitHub : site retenu', async () => {
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN;
    await tache();
    jeu.terminer('cancelled');
    await tache();
    assert.equal(basculeLue(), null);
  });

  test('annulation depuis l\'admin : l\'accueil est retiré ou gardé selon le choix', async () => {
    const p = (await etat()).json.active;
    const garde = await s.requete('POST', `/api/admin/jeu/${p.id}/annuler`, { jeton: jt(), corps: { retirer_accueil: false } });
    assert.equal(garde.json.publication.statut, 'annule');
    assert.equal(basculeLue().le, HIVER.paris);
    await tache();
    assert.equal(basculeLue().le, HIVER.paris, 'aucune protection automatique après un choix « garder »');

    const q = (await planifier(HIVER, { liaison: 'accueil' })).json.publication;
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN;
    await tache();
    const retire = await s.requete('POST', `/api/admin/jeu/${q.id}/annuler`, { jeton: jt(), corps: { retirer_accueil: true } });
    assert.equal(retire.statut, 200);
    assert.equal(basculeLue(), null);
    assert.equal(jeu.annulations.length, 1);
    assert.equal((await s.requete('POST', `/api/admin/jeu/${q.id}/annuler`, { jeton: jt(), corps: { retirer_accueil: 'oui' } })).statut, 400);
  });

  test('aucun secret dans les réponses ni le journal', async () => {
    horloge.t = Date.parse(HIVER.utc) - 30 * MIN;
    await tache();
    jeu.terminer('failure', 'Construction');
    const r = await tache();
    const e = await etat();
    for (const x of [r, e]) assert.ok(!x.texte.includes(JETON_JEU) && !x.texte.includes(JETON_SITE));
    assert.ok(!s.lignes.join('\n').includes(JETON_SITE) && !/github_pat_/.test(s.lignes.join('\n')));
  });
});

describe('version prête du jeu', () => {
  beforeEach(() => preparer());
  afterEach(() => s.fermer());
  const pret = () => s.requete('GET', '/api/admin/jeu/pret', { jeton: jt() });
  const ligne = (sha = SHA) => `Contrôle de publication : PRÊT À PUBLIER.\nPRÊT À PLANIFIER version=v0.9 sha=${sha}\n`;
  const ci = (sha, nom, conclusion = 'success', status = 'completed') => jeu.ci.push({ name: nom, head_sha: sha, status, conclusion, created_at: '2026-12-05T10:00:00Z' });
  // Lot publication-jeu-3 : instantané figé publication/v0.9 → main (PR 130), à côté de la PR dev → main (PR 123) du double.
  const SHA_INST = 'c'.repeat(39) + 'd';
  const ouvrirInstantane = (extra = {}) => { jeu.prs[130] = { titre: 'Publication V0.9', sha: SHA_INST, branche: 'publication/v0.9', ...extra }; };

  test('instantané publication/v0.9 → main préféré à dev → main : version, PR et hash proposés, Pages non vérifié sans bloquer', async () => {
    ouvrirInstantane();
    jeu.commenter(130, ligne(SHA_INST), 'OWNER');
    jeu.commenter(PR, ligne(SHA), 'OWNER');
    ci(SHA_INST, 'Tests');
    const r = await pret();
    assert.equal(r.statut, 200);
    assert.deepEqual({ ...r.json.pret, le: undefined }, { version: 'v0.9', pr: 130, sha: SHA_INST, le: undefined });
    assert.equal(r.json.pr.source, 'instantane');
    assert.equal(r.json.pr.branche, 'publication/v0.9');
    assert.equal(r.json.pr.titre, 'Publication V0.9');
    assert.deepEqual(r.json.ci, { tests: 'reussi', pages: 'non_verifie' });
    assert.ok(!r.texte.includes(JETON_JEU));
  });

  test('repli dev → main quand aucun instantané n\'est ouvert ; Pages réussi accepté', async () => {
    jeu.commenter(PR, ligne(SHA), 'OWNER');
    ci(SHA, 'Tests');
    ci(SHA, 'Pages');
    const r = await pret();
    assert.equal(r.json.pret.pr, PR);
    assert.equal(r.json.pr.source, 'dev');
    assert.deepEqual(r.json.ci, { tests: 'reussi', pages: 'reussi' });
  });

  test('ligne périmée : la tête de l\'instantané a changé → rien n\'est proposé', async () => {
    ouvrirInstantane();
    jeu.commenter(130, ligne(SHA_INST), 'OWNER');
    ci(SHA_INST, 'Tests');
    jeu.prs[130].sha = 'e'.repeat(40);
    const r = await pret();
    assert.equal(r.json.pret, null);
    assert.equal(r.json.pr.numero, 130);
    assert.match(r.json.raison, /commits ont été ajoutés/);
    assert.match(r.json.raison, /publication\/v0\.9 → main/);
  });

  test('« Tests » exigé réussi ; « Pages » exigé réussi s\'il existe', async () => {
    ouvrirInstantane();
    jeu.commenter(130, ligne(SHA_INST), 'OWNER');
    let r = await pret();
    assert.equal(r.json.pret, null);
    assert.match(r.json.raison, /« Tests » introuvable/);
    ci(SHA_INST, 'Tests', null, 'in_progress');
    r = await pret();
    assert.match(r.json.raison, /« Tests » en cours/);
    jeu.ci.length = 0;
    ci(SHA_INST, 'Tests', 'failure');
    r = await pret();
    assert.match(r.json.raison, /« Tests » en échec/);
    jeu.ci.length = 0;
    ci(SHA_INST, 'Tests');
    ci(SHA_INST, 'Pages', 'failure');
    r = await pret();
    assert.equal(r.json.pret, null);
    assert.match(r.json.raison, /« Pages » en échec/);
  });

  test('ligne d\'un inconnu ignorée (dépôt public), collaborateur accepté', async () => {
    ci(SHA, 'Tests');
    jeu.commenter(PR, ligne(SHA), 'NONE');
    let r = await pret();
    assert.equal(r.json.pret, null);
    assert.match(r.json.raison, /Pas de ligne/);
    jeu.commenter(PR, ligne(SHA), 'COLLABORATOR');
    r = await pret();
    assert.equal(r.json.pret.sha, SHA);
  });

  test('branche publication/… venue d\'une copie (« fork ») ignorée', async () => {
    ouvrirInstantane({ depot: 'intrus/Z-Survival' });
    jeu.commenter(130, ligne(SHA_INST), 'OWNER');
    const r = await pret();
    assert.equal(r.json.pr.numero, PR, 'repli sur dev → main du dépôt du jeu');
  });

  test('aucune ligne, aucune Pull Request : rien n\'est proposé', async () => {
    let r = await pret();
    assert.equal(r.json.pret, null);
    assert.equal(r.json.pr.numero, PR);
    jeu.prs[PR].ouverte = false;
    r = await pret();
    assert.equal(r.json.pret, null);
    assert.equal(r.json.pr, null);
    assert.match(r.json.raison, /Aucune Pull Request d'instantané/);
  });
});

// ---------- Lot publication-jeu-4 : réveils ponctuels (Cloud Tasks) au lieu d'un appel par minute ----------
describe('réveils ponctuels', () => {
  beforeEach(() => preparer({ env: ENV_REVEILS }));
  afterEach(() => s.fermer());
  const heuresTaches = () => google.taches.map((x) => x.scheduleTime);

  test('au repos : aucun réveil ; sortie planifiée : un réveil à H − 30, pas recréé à chaque lecture', async () => {
    let e = (await etat()).json;
    assert.equal(e.reveil.configure, true);
    assert.equal(e.reveil.prochain, null);
    assert.equal(google.taches.length, 0);
    await planifier();
    e = (await etat()).json;
    await etat();
    assert.deepEqual(heuresTaches(), ['2026-12-05T17:30:00.000Z']);
    assert.equal(e.reveil.prochain, '2026-12-05T17:30:00.000Z');
    const tache = google.taches[0];
    assert.equal(tache.httpRequest.url, `${ADRESSE_SERVICE}/api/tache/publication-jeu`);
    assert.equal(tache.httpRequest.httpMethod, 'POST');
    assert.deepEqual(tache.httpRequest.oidcToken, { serviceAccountEmail: COMPTE_TACHE, audience: ADRESSE_SERVICE });
    assert.match(tache.name, new RegExp(`^${FILE}/tasks/r[0-9a-f]{8}-\\d+$`));
  });

  test('sortie à plus de 24 h : une veille par jour jusqu\'à H − 30', async () => {
    await planifier({ date: '2026-12-08', heure: '19:00' });
    assert.deepEqual(heuresTaches(), ['2026-12-06T12:00:00.000Z']);
    horloge.t = Date.parse('2026-12-06T12:00:00Z');
    const r = await tache();
    assert.equal(r.json.prochain_reveil, '2026-12-07T12:00:00.000Z');
    horloge.t = Date.parse('2026-12-07T12:00:00Z');
    assert.equal((await tache()).json.prochain_reveil, '2026-12-08T12:00:00.000Z');
    horloge.t = Date.parse('2026-12-08T12:00:00Z');
    assert.equal((await tache()).json.prochain_reveil, '2026-12-08T17:30:00.000Z', 'dernier réveil à H − 30');
    assert.equal(dispatches().length, 0);
  });

  test('après l\'envoi : un réveil par minute jusqu\'à la fin de l\'exécution, puis plus rien', async () => {
    await planifier();
    horloge.t = Date.parse('2026-12-05T17:30:00Z');
    let r = await tache();
    assert.equal(r.json.envoyees, 1);
    assert.equal(r.json.prochain_reveil, '2026-12-05T17:31:00.000Z');
    let n = 0;
    while (r.json.prochain_reveil && n < 40) {
      horloge.t = Date.parse(r.json.prochain_reveil);
      r = await tache();
      n += 1;
    }
    assert.equal(r.json.prochain_reveil, null, 'le serveur se rendort');
    assert.ok(n >= 30 && n <= 31, `${n} réveils pendant l'attente de l'heure`);
    assert.equal(dispatches().length, 1);
    assert.equal((await etat()).json.historique[0].statut, 'publie');
    assert.equal(google.taches.length, n + 1);
  });

  test('accueil reprogrammé depuis l\'admin : la sortie liée suit tout de suite et son réveil est reprogrammé', async () => {
    site.contenu = fichierAccueil({ versionActive: 'v1', bascule: { version: 'v2', le: HIVER.paris } });
    await planifier(HIVER, { liaison: 'accueil' });
    const a = (await s.requete('GET', '/api/admin/accueil', { jeton: jt() })).json;
    const r = await s.requete('PUT', '/api/admin/accueil', { jeton: jt(), corps: { versionActive: 'v1', bascule: { version: 'v2', le: '2026-12-05T21:00:00+01:00' }, sha: a.sha } });
    assert.equal(r.statut, 200);
    let e = (await etat()).json;
    assert.equal(e.active.heure, '2026-12-05T21:00:00+01:00');
    // Sortie retardée : le réveil déjà prévu plus tôt (17:30) suffit ; à son passage il ne fait rien et programme le suivant (19:30).
    assert.deepEqual(heuresTaches(), ['2026-12-05T17:30:00.000Z']);
    horloge.t = Date.parse('2026-12-05T17:30:00Z');
    const t1 = await tache();
    assert.equal(t1.json.envoyees, 0);
    assert.equal(t1.json.prochain_reveil, '2026-12-05T19:30:00.000Z');
    assert.equal(dispatches().length, 0);
    // Sortie avancée : un réveil plus tôt est programmé tout de suite.
    const a2 = (await s.requete('GET', '/api/admin/accueil', { jeton: jt() })).json;
    await s.requete('PUT', '/api/admin/accueil', { jeton: jt(), corps: { versionActive: 'v1', bascule: { version: 'v2', le: '2026-12-05T20:00:00+01:00' }, sha: a2.sha } });
    e = (await etat()).json;
    assert.equal(e.active.heure, '2026-12-05T20:00:00+01:00');
    assert.equal(heuresTaches().at(-1), '2026-12-05T18:30:00.000Z');
    assert.equal(e.reveil.prochain, '2026-12-05T18:30:00.000Z');
  });

  test('essai à blanc : réveils chaque minute le temps du suivi, puis plus rien', async () => {
    const r = await s.requete('POST', '/api/admin/jeu/essai', { jeton: jt(), corps: { version: 'v0.9', pr: PR, sha: SHA } });
    assert.equal(r.json.reveil.prochain, '2026-12-05T12:01:00.000Z');
    jeu.terminer('success');
    horloge.t = Date.parse('2026-12-05T12:01:00Z');
    const t1 = await tache();
    assert.equal(t1.json.prochain_reveil, null);
  });

  test('annulation avant l\'envoi : plus de réveil ; l\'ancien s\'exécute sans rien faire', async () => {
    const p = (await planifier()).json.publication;
    await s.requete('POST', `/api/admin/jeu/${p.id}/annuler`, { jeton: jt() });
    horloge.t = Date.parse('2026-12-05T17:30:00Z');
    const r = await tache();
    assert.deepEqual([r.json.envoyees, r.json.prochain_reveil], [0, null]);
    assert.equal(google.taches.length, 1);
  });

  test('même minute demandée deux fois : une seule tâche (nom fixé par la minute)', async () => {
    await planifier();
    await s.db.execute('DELETE FROM reveils');
    const e = (await etat()).json;
    assert.equal(e.reveil.resultat, 'existant');
    assert.equal(google.taches.length, 1);
    assert.equal(e.reveil.prochain, '2026-12-05T17:30:00.000Z');
  });

  test('Cloud Tasks en panne : la planification marche quand même, l\'alerte est journalisée ; aucun jeton renvoyé ni journalisé', async () => {
    google.panne = true;
    const r = await planifier();
    assert.equal(r.statut, 201);
    assert.equal(r.json.reveil.prochain, null);
    assert.equal(r.json.reveil.resultat, 'erreur');
    google.panne = false;
    const e = await etat();
    assert.equal(e.json.reveil.prochain, '2026-12-05T17:30:00.000Z', 'rattrapé à la lecture suivante');
    const journal = s.lignes.join('\n');
    assert.ok(journal.includes('réveil non programmé'));
    for (const texte of [r.texte, e.texte, journal]) assert.ok(!texte.includes(JETON_GOOGLE) && !texte.includes(JETON_JEU));
    assert.equal(google.jetons, 1, 'jeton d\'accès gardé en mémoire, pas redemandé à chaque réveil');
  });
});

describe('réveils non configurés', () => {
  beforeEach(() => preparer());
  afterEach(() => s.fermer());
  test('sans file : rien n\'est programmé, aucun appel à Google, l\'admin le sait', async () => {
    const r = await planifier();
    assert.equal(r.json.reveil.configure, false);
    assert.equal(r.json.reveil.resultat, 'non_configure');
    assert.equal(google.jetons + google.taches.length, 0);
  });
});

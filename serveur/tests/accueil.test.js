// Lot 5b : version de l'accueil (v1 / v2, tout de suite ou programmée), lue et réécrite dans contenus/accueil.json par l'API GitHub
// (simulée ici). Horloge des tests : 2026-11-15T12:00:00Z (13:00 à Paris, heure d'hiver).

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fabriquer } from './aide.js';
import { analyserDate, decalageParis, etatAccueil, fichierAccueil, isoParis, validerAccueil, versionsDepuisCode } from '../src/accueil.js';

const JETON_GITHUB = `github_pat_${randomBytes(30).toString('hex')}`;
const shaDe = (texte) => createHash('sha1').update(texte).digest('hex');
const MAINTENANT = Date.parse('2026-11-15T12:00:00Z');
// Table des versions du site (js/accueil-boucle.js), servie par l'API simulée comme sur GitHub ; TABLE_V3 : la même avec une v3 ajoutée.
const TABLE = readFileSync(new URL('../../js/accueil-boucle.js', import.meta.url), 'utf8');
const TABLE_V3 = TABLE.replace('\n});', "\n  v3: Object.freeze({\n    titre: 'Essai',\n  }),\n});");
const VERSIONS = ['v1', 'v2'];

/** API « contents » simulée pour contenus/accueil.json, avec le comportement de GitHub (sha obligatoire et à jour pour modifier). */
function githubSimule(contenuInitial) {
  const etat = { contenu: contenuInitial, commits: [], table: TABLE };
  etat.fetch = async (adresse, options = {}) => {
    if (options.headers?.Authorization !== `Bearer ${JETON_GITHUB}`) return new Response('{}', { status: 401 });
    if (/\/contents\/js\/accueil-boucle\.js/.test(adresse)) {
      if (etat.table === null) return new Response('{}', { status: 404 });
      return Response.json({ sha: shaDe(etat.table), content: Buffer.from(etat.table).toString('base64') });
    }
    if (!/\/repos\/Nowyyy\/Z-Survival-Website\/contents\/contenus\/accueil\.json/.test(adresse)) return new Response('{}', { status: 404 });
    if ((options.method ?? 'GET') === 'GET') {
      if (etat.contenu === null) return new Response('{}', { status: 404 });
      return Response.json({ sha: shaDe(etat.contenu), content: Buffer.from(etat.contenu).toString('base64') });
    }
    const corps = JSON.parse(options.body);
    if (etat.contenu !== null && !corps.sha) return Response.json({ message: 'sha wasn’t supplied' }, { status: 422 });
    if (etat.contenu !== null && corps.sha !== shaDe(etat.contenu)) return Response.json({ message: 'conflict' }, { status: 409 });
    etat.contenu = Buffer.from(corps.content, 'base64').toString('utf8');
    etat.commits.push({ message: corps.message, branche: corps.branch, auteur: corps.author?.name });
    return Response.json({ content: { sha: shaDe(etat.contenu) }, commit: { sha: randomBytes(20).toString('hex') } }, { status: 200 });
  };
  return etat;
}

const V1 = fichierAccueil({ versionActive: 'v1', bascule: null });

describe('heure de Paris et dates', () => {
  test('décalage hiver / été, écriture avec le décalage', () => {
    assert.equal(decalageParis(Date.parse('2026-12-24T17:00:00Z')), 60);
    assert.equal(decalageParis(Date.parse('2027-07-01T12:00:00Z')), 120);
    assert.equal(isoParis(Date.parse('2026-12-24T17:00:00Z')), '2026-12-24T18:00:00+01:00');
    assert.equal(isoParis(Date.parse('2027-07-01T12:00:00Z')), '2027-07-01T14:00:00+02:00');
    assert.equal(isoParis(Date.parse('2027-03-28T01:00:00Z')), '2027-03-28T03:00:00+02:00'); // passage à l'heure d'été
  });
  test('dates refusées', () => {
    for (const d of ['2026-12-24', '2026-12-24T18:00', '2026-02-30T10:00:00+01:00', 'demain', 42, null, '2026-12-24T18:00:00+1']) {
      assert.ok(Number.isNaN(analyserDate(d)), String(d));
    }
    assert.equal(analyserDate('2026-12-24T18:00:00+01:00'), Date.parse('2026-12-24T17:00:00Z'));
    assert.equal(analyserDate('2026-12-24T17:00Z'), Date.parse('2026-12-24T17:00:00Z'));
  });
});

describe('règle d’affichage (même règle que le site)', () => {
  test('bascule à venir, passée ; fichier absent ou bizarre → v1', () => {
    const doc = { versionActive: 'v1', bascule: { version: 'v2', le: '2026-12-24T18:00:00+01:00' } };
    const avant = etatAccueil(doc, Date.parse('2026-12-24T16:59:59Z'), VERSIONS);
    assert.equal(avant.versionAffichee, 'v1');
    assert.deepEqual(avant.bascule, doc.bascule);
    const apres = etatAccueil(doc, Date.parse('2026-12-24T17:00:00Z'), VERSIONS);
    assert.equal(apres.versionAffichee, 'v2');
    assert.equal(apres.bascule, null);
    assert.deepEqual(apres.basculeFaite, doc.bascule);
    assert.equal(etatAccueil(null, MAINTENANT, VERSIONS).versionAffichee, 'v1');
    assert.equal(etatAccueil({ versionActive: 'v9' }, MAINTENANT, VERSIONS).versionAffichee, 'v1');
    assert.equal(etatAccueil({ versionActive: 'v2', bascule: { version: 'v1', le: 'n’importe quand' } }, MAINTENANT, VERSIONS).versionAffichee, 'v2');
  });
  test('validation : version inconnue, date passée, invalide, trop lointaine, champ inconnu', () => {
    const ok = validerAccueil({ versionActive: 'v1', bascule: { version: 'v2', le: '2026-12-24T17:00:00Z' }, sha: null }, MAINTENANT, VERSIONS);
    assert.deepEqual(ok.bascule, { version: 'v2', le: '2026-12-24T18:00:00+01:00' }); // réécrite à l'heure de Paris
    const refus = [
      { versionActive: 'v3' },
      { versionActive: 'V2' },
      { versionActive: 'v1', bascule: { version: 'v3', le: '2026-12-24T18:00:00+01:00' } },
      { versionActive: 'v1', bascule: { version: 'v2', le: '2026-11-15T12:59:00+01:00' } }, // passée d'une minute
      { versionActive: 'v1', bascule: { version: 'v2', le: '2026-11-15T13:00:00+01:00' } }, // maintenant
      { versionActive: 'v1', bascule: { version: 'v2', le: '24/12/2026 18:00' } },
      { versionActive: 'v1', bascule: { version: 'v2', le: '2028-01-01T00:00:00+01:00' } },
      { versionActive: 'v1', bascule: { version: 'v1', le: '2026-12-24T18:00:00+01:00' } },
      { versionActive: 'v1', bascule: 'v2' },
      { versionActive: 'v1', sha: 'abc' },
      { versionActive: 'v1', autre: 1 },
    ];
    for (const corps of refus) assert.throws(() => validerAccueil(corps, MAINTENANT, VERSIONS), { name: 'ErreurValidation' }, JSON.stringify(corps));
    // Une version ajoutée à la table (v3) est acceptée.
    assert.equal(validerAccueil({ versionActive: 'v3' }, MAINTENANT, ['v1', 'v2', 'v3']).versionActive, 'v3');
  });
  test('versions lues dans la table du site : celles du dépôt, une v3 ajoutée, table illisible → v1 seule', () => {
    assert.deepEqual(versionsDepuisCode(TABLE), VERSIONS);
    assert.deepEqual(versionsDepuisCode(TABLE_V3), ['v1', 'v2', 'v3']);
    assert.deepEqual(versionsDepuisCode('rien'), ['v1']);
    assert.deepEqual(versionsDepuisCode(null), ['v1']);
    assert.deepEqual(versionsDepuisCode(TABLE.replace(/ {2}v1: Object/, '  vX: Object')), ['v1']); // sans v1 : refusée
  });
});

describe('réglage de l’accueil (admin)', () => {
  let s;
  let jeton;
  let gh;
  before(async () => {
    gh = githubSimule(V1);
    s = await fabriquer({ env: { GITHUB_JETON_IMAGES: JETON_GITHUB }, fetchGithub: gh.fetch });
    jeton = await s.connecter();
  });
  after(async () => { await s.fermer(); });

  test('connexion obligatoire', async () => {
    assert.equal((await s.requete('GET', '/api/admin/accueil')).statut, 401);
    assert.equal((await s.requete('PUT', '/api/admin/accueil', { corps: { versionActive: 'v2' } })).statut, 401);
    assert.equal(gh.commits.length, 0);
  });

  test('lecture : v1, aucune programmation, empreinte, jamais en cache', async () => {
    const r = await s.requete('GET', '/api/admin/accueil', { jeton });
    assert.equal(r.statut, 200);
    assert.equal(r.entetes.get('cache-control'), 'no-store');
    assert.equal(r.json.versionActive, 'v1');
    assert.equal(r.json.versionAffichee, 'v1');
    assert.equal(r.json.bascule, null);
    assert.equal(r.json.sha, shaDe(V1));
    assert.equal(r.json.maintenant, '2026-11-15T13:00:00+01:00');
    assert.deepEqual(r.json.versions, VERSIONS);
  });

  test('programmer, refuser une date passée, annuler, activer, revenir : un commit « Z-Survival admin » chacun', async () => {
    let sha = (await s.requete('GET', '/api/admin/accueil', { jeton })).json.sha;
    // Date passée : refus, rien d'écrit.
    const passee = await s.requete('PUT', '/api/admin/accueil', { jeton, corps: { sha, versionActive: 'v1', bascule: { version: 'v2', le: '2026-11-15T12:00:00+01:00' } } });
    assert.equal(passee.statut, 400);
    assert.match(passee.json.erreur, /passée/);
    assert.equal(gh.commits.length, 0);

    const prog = await s.requete('PUT', '/api/admin/accueil', { jeton, corps: { sha, versionActive: 'v1', bascule: { version: 'v2', le: '2026-12-24T18:00:00+01:00' } } });
    assert.equal(prog.statut, 200);
    assert.deepEqual(prog.json.bascule, { version: 'v2', le: '2026-12-24T18:00:00+01:00' });
    assert.equal(prog.json.versionAffichee, 'v1');
    assert.equal(prog.json.commit, undefined);
    assert.equal(prog.json.sha, shaDe(gh.contenu));
    const doc = JSON.parse(gh.contenu);
    assert.deepEqual({ v: doc.versionActive, b: doc.bascule }, { v: 'v1', b: { version: 'v2', le: '2026-12-24T18:00:00+01:00' } });
    assert.match(gh.commits.at(-1).message, /passage à v2 programmé le 24\/12\/2026 à 18:00 \(heure de Paris\)/);
    assert.equal(gh.commits.at(-1).auteur, 'Z-Survival admin');
    assert.equal(gh.commits.at(-1).branche, 'main');
    sha = prog.json.sha;

    const annule = await s.requete('PUT', '/api/admin/accueil', { jeton, corps: { sha, versionActive: 'v1', bascule: null } });
    assert.equal(annule.statut, 200);
    assert.equal(JSON.parse(gh.contenu).bascule, null);
    assert.match(gh.commits.at(-1).message, /programmation annulée/);
    sha = annule.json.sha;

    const active = await s.requete('PUT', '/api/admin/accueil', { jeton, corps: { sha, versionActive: 'v2', bascule: null } });
    assert.equal(active.statut, 200);
    assert.equal(active.json.versionAffichee, 'v2');
    assert.equal(JSON.parse(gh.contenu).versionActive, 'v2');
    assert.match(gh.commits.at(-1).message, /v2 affichée/);
    sha = active.json.sha;

    const retour = await s.requete('PUT', '/api/admin/accueil', { jeton, corps: { sha, versionActive: 'v1', bascule: null } });
    assert.equal(retour.statut, 200);
    assert.equal(gh.contenu, V1);
    assert.equal(gh.commits.length, 4);
  });

  test('version inconnue : 400 ; conflit (fichier changé ailleurs) : 409, rien d’écrasé', async () => {
    const sha = (await s.requete('GET', '/api/admin/accueil', { jeton })).json.sha;
    assert.equal((await s.requete('PUT', '/api/admin/accueil', { jeton, corps: { sha, versionActive: 'v3', bascule: null } })).statut, 400);
    gh.contenu = fichierAccueil({ versionActive: 'v2', bascule: null }); // modifié sur GitHub entre-temps
    const r = await s.requete('PUT', '/api/admin/accueil', { jeton, corps: { sha, versionActive: 'v1', bascule: { version: 'v2', le: '2026-12-01T10:00:00+01:00' } } });
    assert.equal(r.statut, 409);
    assert.equal(JSON.parse(gh.contenu).versionActive, 'v2');
  });

  test('version ajoutée à la table du site (v3) : acceptée sans redéployer le serveur ; table absente : v1 seule', async () => {
    gh.contenu = V1;
    gh.table = TABLE_V3;
    let lu = (await s.requete('GET', '/api/admin/accueil', { jeton })).json;
    assert.deepEqual(lu.versions, ['v1', 'v2', 'v3']);
    const r = await s.requete('PUT', '/api/admin/accueil', { jeton, corps: { sha: lu.sha, versionActive: 'v3', bascule: null } });
    assert.equal(r.statut, 200);
    assert.equal(JSON.parse(gh.contenu).versionActive, 'v3');
    gh.table = null;
    lu = (await s.requete('GET', '/api/admin/accueil', { jeton })).json;
    assert.deepEqual([lu.versions, lu.versionAffichee], [['v1'], 'v1']); // v3 inconnue : vue comme v1, comme sur le site
    assert.equal((await s.requete('PUT', '/api/admin/accueil', { jeton, corps: { sha: lu.sha, versionActive: 'v2', bascule: null } })).statut, 400);
    assert.equal((await s.requete('PUT', '/api/admin/accueil', { jeton, corps: { sha: lu.sha, versionActive: 'v1', bascule: null } })).statut, 200);
    gh.table = TABLE;
  });

  test('bascule passée : vue comme faite ; fichier illisible ou absent : v1', async () => {
    gh.contenu = '{"versionActive":"v1","bascule":{"version":"v2","le":"2026-11-15T12:30:00+01:00"}}';
    const faite = (await s.requete('GET', '/api/admin/accueil', { jeton })).json;
    assert.equal(faite.versionAffichee, 'v2');
    assert.equal(faite.bascule, null);
    assert.equal(faite.basculeFaite.le, '2026-11-15T12:30:00+01:00');
    gh.contenu = '{ pas du json';
    const illisible = (await s.requete('GET', '/api/admin/accueil', { jeton })).json;
    assert.equal(illisible.versionAffichee, 'v1');
    assert.equal(illisible.illisible, true);
    // Réécrit par un nouvel enregistrement (avec l'empreinte du fichier illisible).
    assert.equal((await s.requete('PUT', '/api/admin/accueil', { jeton, corps: { sha: illisible.sha, versionActive: 'v1', bascule: null } })).statut, 200);
    assert.equal(gh.contenu, V1);
    gh.contenu = null;
    const absent = (await s.requete('GET', '/api/admin/accueil', { jeton })).json;
    assert.deepEqual([absent.versionAffichee, absent.absent, absent.sha], ['v1', true, null]);
  });

  test('aucun secret dans le journal', () => {
    const tout = s.lignes.join('\n');
    assert.ok(!tout.includes(JETON_GITHUB));
    assert.ok(!tout.includes(jeton));
  });
});

test('sans jeton GitHub : 503 clair', async () => {
  const s = await fabriquer();
  try {
    const jeton = await s.connecter();
    const r = await s.requete('GET', '/api/admin/accueil', { jeton });
    assert.equal(r.statut, 503);
    assert.match(r.json.erreur, /Jeton GitHub/);
  } finally { await s.fermer(); }
});

test('contenus/accueil.json du dépôt : lisible, même mise en forme que le serveur', () => {
  // Les valeurs changent depuis l'admin (commits « Z-Survival admin ») : seule la forme est comparée.
  const texte = readFileSync(new URL('../../contenus/accueil.json', import.meta.url), 'utf8');
  const doc = JSON.parse(texte);
  assert.equal(texte, fichierAccueil({ versionActive: doc.versionActive, bascule: doc.bascule }));
});

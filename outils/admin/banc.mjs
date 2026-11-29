// Banc d'essai local des actualités (lot 3b), sans Internet ni secret réel :
// - le VRAI serveur (serveur/src/index.js) sur une base SQLite en fichier temporaire, avec des secrets tirés au hasard ;
// - une API GitHub SIMULÉE : chaque image « commitée » est écrite dans la copie publiée du site (comme GitHub Pages la republierait) ;
// - une copie exacte de ce que publie .github/workflows/pages.yml, servie sous /Z-Survival-Website/ (outils/copie-publiee.mjs) ;
// - brancher(page) : dans Playwright, les appels vers l'adresse de js/config.js (…run.app) partent vers ce serveur local.
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { servirCopiePubliee } from '../copie-publiee.mjs';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { ADRESSE_SERVEUR } = await import(pathToFileURL(join(RACINE, 'js', 'config.js')).href);
const { calculerEmpreinte } = await import(pathToFileURL(join(RACINE, 'serveur', 'src', 'mot-de-passe.js')).href);
// Lot publication-jeu : double local du mécanisme « Publication » du jeu (le même que les tests du serveur) et clés OIDC du banc.
const { jeuSimule } = await import(pathToFileURL(join(RACINE, 'serveur', 'tests', 'jeu-simule.js')).href);
const { ADRESSE_SERVICE, COMPTE_TACHE } = await import(pathToFileURL(join(RACINE, 'serveur', 'src', 'config.js')).href);

const libre = () => new Promise((ok) => {
  const s = createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

/** Fausse API GitHub (contents) : listage de img/actus, lecture (sha), PUT → écrit le fichier dans dossierSite (comme GitHub Pages le
 *  republierait), DELETE → l'efface. etat.commits : écritures ; etat.suppressions : suppressions. */
async function fausseApiGithub(dossierSite, jeton, { jeu = null, jwks = null } = {}) {
  const etat = { commits: [], suppressions: [], refus: false, fichiers: new Map(), reveils: [] };
  const json = (res, statut, corps) => { res.writeHead(statut, { 'content-type': 'application/json' }); res.end(JSON.stringify(corps)); };
  const serveur = createServer((req, res) => {
    let corps = '';
    req.on('data', (d) => { corps += d; });
    req.on('end', async () => {
      // Lot publication-jeu : clés « de Google » du banc (vérification OIDC de la tâche) et dépôt du jeu (double du mécanisme).
      if (jwks && req.url === '/cles-google') { json(res, 200, jwks); return; }
      // Lot publication-jeu-4 : serveur de métadonnées et Cloud Tasks simulés (réveils notés dans etat.reveils ; ceux des 3 prochaines minutes
      // sont exécutés à leur heure, comme Cloud Tasks : appel de la route de la tâche avec un jeton OIDC signé par les clés du banc).
      if (req.url.startsWith('/computeMetadata/v1/instance/service-accounts/default/token')) {
        if (req.headers['metadata-flavor'] !== 'Google') { json(res, 403, {}); return; }
        json(res, 200, { access_token: `banc-${randomBytes(8).toString('hex')}`, expires_in: 3599 });
        return;
      }
      if (/^\/v2\/projects\/[^/]+\/locations\/[^/]+\/queues\/[^/]+\/tasks$/.test(req.url) && req.method === 'POST') {
        const tache = JSON.parse(corps).task;
        if (etat.reveils.some((x) => x.name === tache.name)) { json(res, 409, { error: { status: 'ALREADY_EXISTS' } }); return; }
        etat.reveils.push(tache);
        etat.executer?.(tache);
        json(res, 200, tache);
        return;
      }
      if (jeu && req.url.startsWith('/repos/Nowyyy/Z-Survival/')) {
        try {
          const r = await jeu.fetch(`http://banc${req.url}`, { method: req.method, headers: { Authorization: req.headers.authorization }, body: corps || undefined });
          res.writeHead(r.status, { 'content-type': 'application/json' });
          res.end(Buffer.from(await r.arrayBuffer()));
        } catch { req.socket.destroy(); } // « coupure » du double : connexion fermée sans réponse
        return;
      }
      const m = /^\/repos\/([^/]+)\/([^/]+)\/contents\/(.+?)(?:\?.*)?$/.exec(req.url);
      if (!m || req.headers.authorization !== `Bearer ${jeton}` || etat.refus) { json(res, 401, { message: 'Bad credentials' }); return; }
      const chemin = decodeURIComponent(m[3]);
      if (req.method === 'GET' && chemin === 'img/actus') {
        const liste = [...etat.fichiers].map(([f, info]) => ({ type: 'file', name: f.slice(10), sha: info.sha, size: info.octets }));
        if (liste.length) json(res, 200, liste); else json(res, 404, { message: 'Not Found' });
        return;
      }
      // Lot 3d : fichiers déjà dans la copie du site (contenus/bandeau.json…) lus comme sur GitHub : contenu en base64 et empreinte
      // calculée sur le contenu (un fichier modifié sur le disque change d'empreinte, comme une modification faite ailleurs).
      const surDisque = join(dossierSite, chemin);
      const empreinteDisque = () => createHash('sha1').update(readFileSync(surDisque)).digest('hex');
      if (req.method === 'GET') {
        if (etat.fichiers.has(chemin)) json(res, 200, { sha: etat.fichiers.get(chemin).sha });
        else if (existsSync(surDisque) && statSync(surDisque).isFile()) json(res, 200, { sha: empreinteDisque(), content: readFileSync(surDisque).toString('base64') });
        else json(res, 404, {});
        return;
      }
      const donnees = JSON.parse(corps);
      if (req.method === 'DELETE') {
        if (!etat.fichiers.has(chemin)) { json(res, 404, {}); return; }
        if (donnees.sha !== etat.fichiers.get(chemin).sha) { json(res, 409, { message: 'sha' }); return; }
        etat.fichiers.delete(chemin);
        rmSync(join(dossierSite, chemin), { force: true });
        etat.suppressions.push({ chemin, branche: donnees.branch, auteur: donnees.author });
        json(res, 200, { commit: { sha: randomBytes(20).toString('hex') } });
        return;
      }
      const fichier = join(dossierSite, chemin);
      if (!chemin.startsWith('img/actus/') && existsSync(fichier)) {
        // Fichier existant : GitHub exige l'empreinte de la version actuelle (422 sans elle, 409 si elle est périmée).
        if (!donnees.sha) { json(res, 422, { message: 'sha wasn’t supplied' }); return; }
        if (donnees.sha !== empreinteDisque()) { json(res, 409, { message: 'conflict' }); return; }
      }
      mkdirSync(dirname(fichier), { recursive: true });
      const octets = Buffer.from(donnees.content, 'base64');
      writeFileSync(fichier, octets);
      const nouveau = chemin.startsWith('img/actus/');
      if (nouveau) etat.fichiers.set(chemin, { sha: randomBytes(20).toString('hex'), octets: octets.length });
      etat.commits.push({ depot: `${m[1]}/${m[2]}`, chemin, branche: donnees.branch, auteur: donnees.author, message: donnees.message });
      json(res, nouveau ? 201 : 200, { content: { sha: nouveau ? etat.fichiers.get(chemin).sha : empreinteDisque() }, commit: { sha: randomBytes(20).toString('hex') } });
    });
  });
  await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
  return { etat, adresse: `http://127.0.0.1:${serveur.address().port}`, fermer: () => serveur.close() };
}

export async function demarrerBanc({ avecJetonGithub = true, journal = false, avecJeu = false, prsJeu = {} } = {}) {
  const copie = await servirCopiePubliee();
  const dossierBase = mkdtempSync(join(tmpdir(), 'zs-banc-'));
  const identifiant = `admin-${randomBytes(4).toString('hex')}`;
  const motDePasse = randomBytes(15).toString('base64url');
  const jetonGithub = `test_${randomBytes(16).toString('hex')}`;
  // Lot publication-jeu (avecJeu) : jeton du jeu tiré au hasard, double du mécanisme (avance « auto », horloge réelle), clés OIDC du banc.
  const jetonJeu = `github_pat_${randomBytes(30).toString('hex')}`;
  const jeu = avecJeu ? jeuSimule({ jeton: jetonJeu, avance: 'auto', prs: prsJeu }) : null;
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwks = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'banc', alg: 'RS256', use: 'sig' }] };
  const github = await fausseApiGithub(copie.dossier, jetonGithub, { jeu, jwks });
  const port = await libre();
  const env = {
    PATH: process.env.PATH,
    NODE_ENV: 'development',
    PORT: String(port),
    TURSO_DATABASE_URL: `file:${join(dossierBase, 'banc.db')}`,
    ADMIN_IDENTIFIANT: identifiant,
    ADMIN_EMPREINTE: await calculerEmpreinte(motDePasse),
    CLE_SESSION: randomBytes(32).toString('base64'),
    GITHUB_API: github.adresse,
    ...(avecJetonGithub ? { GITHUB_JETON_IMAGES: jetonGithub } : {}),
    ...(avecJeu ? { GITHUB_JETON_JEU: jetonJeu } : {}),
    TACHE_CLES_URL: `${github.adresse}/cles-google`,
    FILE_REVEILS: 'projects/z-survival-website/locations/europe-west3/queues/publication-jeu',
    REVEILS_API: github.adresse,
    METADONNEES_URL: github.adresse,
  };
  const journalServeur = [];
  const processus = spawn(process.execPath, ['src/index.js'], { cwd: join(RACINE, 'serveur'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  const lireSortie = (d) => {
    for (const l of String(d).split('\n').filter(Boolean)) {
      journalServeur.push(l);
      if (journal) console.log(`   [serveur] ${l}`);
    }
  };
  processus.stdout.on('data', lireSortie);
  processus.stderr.on('data', lireSortie);
  const local = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(`${local}/api/sante`)).ok) break; } catch { /* pas encore prêt */ }
    await new Promise((ok) => setTimeout(ok, 100));
  }

  /** Dans Playwright : les requêtes vers ADRESSE_SERVEUR partent vers le serveur local (en-têtes et corps tels quels). */
  async function brancher(contexte, { coupe = () => false, lenteur = () => 0 } = {}) {
    await contexte.route(`${ADRESSE_SERVEUR}/**`, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (coupe(url, req)) { await route.abort('connectionrefused'); return; }
      const attente = lenteur(url, req);
      if (attente) await new Promise((ok) => setTimeout(ok, attente));
      const entetes = { ...req.headers() };
      delete entetes.host;
      try {
        const r = await fetch(`${local}${url.pathname}${url.search}`, { method: req.method(), headers: entetes, body: req.postDataBuffer() ?? undefined });
        await route.fulfill({ status: r.status, headers: Object.fromEntries(r.headers), body: Buffer.from(await r.arrayBuffer()) });
      } catch {
        await route.abort('failed').catch(() => {});
      }
    });
  }

  /** Appel direct au serveur local (préparation des données des tests). */
  async function api(methode, chemin, { corps, jeton, type } = {}) {
    const headers = {};
    if (corps !== undefined) headers['Content-Type'] = type ?? 'application/json';
    if (jeton) headers.Authorization = `Bearer ${jeton}`;
    const r = await fetch(`${local}${chemin}`, { method: methode, headers, body: corps === undefined ? undefined : type ? corps : JSON.stringify(corps) });
    const texte = await r.text();
    let json = null;
    try { json = JSON.parse(texte); } catch { /* pas du JSON */ }
    return { statut: r.status, json, texte };
  }

  async function connecter() {
    const r = await api('POST', '/api/admin/connexion', { corps: { identifiant, mot_de_passe: motDePasse } });
    return r.json?.jeton;
  }

  /** Passage de la tâche Cloud Scheduler simulée : jeton OIDC signé par les clés du banc (bonne audience et bon compte). */
  async function tache(charge = {}) {
    const t = Math.floor(Date.now() / 1000);
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const debut = `${b64({ alg: 'RS256', kid: 'banc', typ: 'JWT' })}.${b64({ iss: 'https://accounts.google.com', aud: ADRESSE_SERVICE, email: COMPTE_TACHE, email_verified: true, iat: t, exp: t + 3600, ...charge })}`;
    const jeton = `${debut}.${sign('RSA-SHA256', Buffer.from(debut), privateKey).toString('base64url')}`;
    const r = await fetch(`${local}/api/tache/publication-jeu`, { method: 'POST', headers: { Authorization: `Bearer ${jeton}` } });
    return { statut: r.status, json: await r.json().catch(() => null) };
  }

  const minuteurs = [];
  github.etat.executer = (t) => {
    const attente = Date.parse(t.scheduleTime) - Date.now();
    if (attente > 3 * 60 * 1000) return;
    const m = setTimeout(() => { tache().then((r) => { github.etat.executes = (github.etat.executes ?? 0) + (r.statut === 200 ? 1 : 0); }).catch(() => {}); }, Math.max(0, attente));
    m.unref();
    minuteurs.push(m);
  };

  function fermer() {
    minuteurs.forEach(clearTimeout);
    processus.kill('SIGTERM');
    github.fermer();
    copie.fermer();
    rmSync(dossierBase, { recursive: true, force: true });
  }

  return {
    base: copie.base, dossierSite: copie.dossier, commande: copie.commande, local, ADRESSE_SERVEUR,
    identifiant, motDePasse, jetonGithub, github: github.etat, journalServeur, secrets: [motDePasse, env.CLE_SESSION, env.ADMIN_EMPREINTE, jetonGithub, jetonJeu],
    jeu, jetonJeu, brancher, api, connecter, tache, fermer,
  };
}

// Ouvre un écran de l'admin depuis n'importe où, par le menu des catégories (seule navigation de l'admin : colonne à gauche sur ordinateur,
// rangée en haut sur téléphone). cle : liste (articles), accueil, bandeau, armes, page (« À propos »), partage.
export async function ouvrirDepuisListe(page, cle) {
  await page.click(`#menu [data-menu="${cle}"]`);
}
/** Retour à la liste des articles (« Articles » du menu). */
export async function revenirListe(page) {
  await page.click('#menu [data-menu="liste"]');
}

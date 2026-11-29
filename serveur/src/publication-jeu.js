// Publication du jeu planifiée depuis l'admin (lot publication-jeu, fiche : Docs/ref/publication-jeu.md).
// Le serveur garde les demandes dans la base du site (table publications_jeu, migration 004) et déclenche le mécanisme « Publication »
// du dépôt du jeu par l'API GitHub (repository_dispatch, event_type « publier-version ») :
//  - vraie sortie : envoyée à H − 30 min par la tâche Cloud Scheduler « publication-jeu » (chaque minute, POST /api/tache/publication-jeu,
//    jeton OIDC de Google vérifié par oidc.js) ; une seule fois (verrou SQL) ; le mécanisme refuse moins de 10 min avant l'heure, d'où
//    « trop tard » après H − 11 min ;
//  - essai à blanc (essai: true) : envoyé tout de suite, avec l'heure prévue si elle est saisie, sinon maintenant + 30 min.
// Suivi : l'exécution s'appelle « Publication <version> <id> » (run-name) ; elle est cherchée parmi les exécutions repository_dispatch
// (puis workflow_dispatch), son état et ses étapes sont relus par l'API, le compte rendu vient du commentaire du mécanisme sur la PR.
// Annulation : avant l'envoi, rien n'est appelé ; après l'envoi et avant l'heure, POST …/actions/runs/{id}/cancel.
// Jeton : GITHUB_JETON_JEU (Secret Manager), lu par le serveur seulement ; jamais renvoyé, jamais journalisé (masqué par le journal).
import { randomUUID } from 'node:crypto';
import { ErreurValidation } from './validation.js';
import { decalageParis, isoParis } from './accueil.js';

export const EVENEMENT = 'publier-version';
export const AVANCE_ENVOI_MS = 30 * 60 * 1000; // envoi à H − 30 min (contrat)
export const AVANCE_MIN_MS = 40 * 60 * 1000; // planification refusée à moins de 40 min
export const DERNIER_ENVOI_MS = 11 * 60 * 1000; // le mécanisme refuse à moins de 10 min : dernier envoi à H − 11 min
export const AVANCE_MAX_MS = 366 * 24 * 3600 * 1000;
export const ESSAI_DEFAUT_MS = 30 * 60 * 1000; // essai sans heure saisie : maintenant + 30 min
export const REESSAI_MS = 2 * 60 * 1000; // envoi incertain ou interrompu : nouvel essai (après recherche) au bout de 2 min
export const INTROUVABLE_MS = 10 * 60 * 1000; // envoyé mais aucune exécution trouvée au bout de 10 min : échec
export const ACTIFS = Object.freeze(['planifie', 'envoye', 'en_cours']);
export const MARGE_PROTECTION_MS = 5 * 60 * 1000; // lot publication-jeu-2 : le site n'est retenu que s'il reste au moins 5 minutes
export const ASSOCIATIONS_AUTORISEES = Object.freeze(['OWNER', 'MEMBER', 'COLLABORATOR']); // auteurs acceptés de la ligne « PRÊT À PLANIFIER »
const LIMITE_COMPTE_RENDU = 2000;

export class ErreurJeu extends Error {
  constructor(statut, message) {
    super(message);
    this.name = 'ErreurJeu';
    this.statut = statut;
  }
}

export const nomExecution = (version, id) => `Publication ${version} ${id}`;
const iso = (ms) => new Date(ms).toISOString();

// ---------- Heure de Paris ----------

/**
 * Date (AAAA-MM-JJ) et heure (HH:MM) de Paris → instant en ms. Refuse une heure qui n'existe pas (passage à l'heure d'été, fin mars)
 * ou qui existe deux fois (retour à l'heure d'hiver, fin octobre) : l'heure envoyée doit être sans ambiguïté.
 */
export function parisVersMs(date, heure) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof date === 'string' ? date : '');
  const h = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(typeof heure === 'string' ? heure : '');
  if (!d || !h) throw new ErreurValidation('Date (AAAA-MM-JJ) et heure (HH:MM) de Paris attendues.');
  const [a, m, j] = d.slice(1).map(Number);
  if (m < 1 || m > 12 || j < 1 || j > new Date(Date.UTC(a, m, 0)).getUTCDate()) throw new ErreurValidation('Date impossible.');
  const commeUtc = Date.UTC(a, m - 1, j, Number(h[1]), Number(h[2]));
  const possibles = [60, 120].map((dec) => commeUtc - dec * 60000).filter((ms) => decalageParis(ms) === Math.round((commeUtc - ms) / 60000));
  if (possibles.length === 0) throw new ErreurValidation(`${heure} n'existe pas à Paris le ${j}/${m}/${a} (passage à l'heure d'été) : choisissez une autre heure.`);
  if (possibles.length > 1) throw new ErreurValidation(`${heure} existe deux fois à Paris le ${j}/${m}/${a} (retour à l'heure d'hiver) : choisissez une autre heure.`);
  return possibles[0];
}

/** Instant ms → { paris: ISO avec décalage, utc: ISO en Z } (minute près). */
export function heures(ms) {
  return { paris: isoParis(ms), utc: iso(ms).replace('.000Z', 'Z') };
}

// ---------- Contrôle des entrées ----------

const MOTIF_VERSION = /^v\d{1,3}(?:\.\d{1,3}){0,3}(?:-[a-z0-9]{1,16})?$/i;
const MOTIF_SHA = /^[0-9a-f]{40}$/;
export const SOURCES_LIAISON = Object.freeze(['accueil']);

function champsConnus(corps, permis) {
  if (!corps || typeof corps !== 'object' || Array.isArray(corps)) throw new ErreurValidation('Corps JSON attendu.');
  const inconnus = Object.keys(corps).filter((k) => !permis.includes(k));
  if (inconnus.length > 0) throw new ErreurValidation(`Champ inconnu : ${inconnus.join(', ')}.`);
}
export function validerVersion(v) {
  if (typeof v !== 'string' || !MOTIF_VERSION.test(v)) throw new ErreurValidation('Version attendue sous la forme v0.9 (ou v1.2.3).');
  return v;
}
export function validerPr(n) {
  const v = typeof n === 'string' && /^\d{1,7}$/.test(n) ? Number(n) : n;
  if (!Number.isInteger(v) || v < 1 || v > 9_999_999) throw new ErreurValidation('Numéro de Pull Request attendu (entier positif).');
  return v;
}
export function validerSha(s) {
  if (typeof s !== 'string' || !MOTIF_SHA.test(s.trim().toLowerCase())) throw new ErreurValidation('Hash attendu : 40 caractères hexadécimaux.');
  return s.trim().toLowerCase();
}

/** Planification : { version, pr, sha, date, heure, liaison } → { version, pr, sha, ms, liaison }. */
export function validerPlanification(corps, maintenant) {
  champsConnus(corps, ['version', 'pr', 'sha', 'date', 'heure', 'liaison']);
  const ms = parisVersMs(corps.date, corps.heure);
  if (ms <= maintenant) throw new ErreurValidation('Cette heure est déjà passée.');
  if (ms - maintenant < AVANCE_MIN_MS) throw new ErreurValidation('Planifiez au moins 40 minutes à l\'avance (le jeu est envoyé 30 minutes avant l\'heure).');
  if (ms - maintenant > AVANCE_MAX_MS) throw new ErreurValidation('Planifiez au plus un an à l\'avance.');
  const liaison = corps.liaison ?? null;
  if (liaison !== null && !SOURCES_LIAISON.includes(liaison)) throw new ErreurValidation('Liaison inconnue.');
  return { version: validerVersion(corps.version), pr: validerPr(corps.pr), sha: validerSha(corps.sha), ms, liaison };
}

/** Essai à blanc : { version, pr, sha, date?, heure? } ; sans date ni heure, maintenant + 30 min (minute pleine). */
export function validerEssai(corps, maintenant) {
  champsConnus(corps, ['version', 'pr', 'sha', 'date', 'heure', 'liaison']);
  const saisie = Boolean(corps.date || corps.heure);
  const ms = saisie ? parisVersMs(corps.date, corps.heure) : Math.ceil((maintenant + ESSAI_DEFAUT_MS) / 60000) * 60000;
  return { version: validerVersion(corps.version), pr: validerPr(corps.pr), sha: validerSha(corps.sha), ms, heureSaisie: saisie };
}

/** Brouillon : mêmes champs, tous facultatifs, gardés tels quels s'ils sont bien formés. */
export function validerBrouillon(corps) {
  champsConnus(corps, ['version', 'pr', 'sha', 'date', 'heure', 'liaison']);
  const garder = (v, f) => { if (v === undefined || v === null || v === '') return null; try { return f(v); } catch { return null; } };
  let ms = null;
  if (corps.date && corps.heure) ms = garder(true, () => parisVersMs(corps.date, corps.heure));
  return {
    version: garder(corps.version, validerVersion),
    pr: garder(corps.pr, validerPr),
    sha: garder(corps.sha, validerSha),
    ms,
    liaison: SOURCES_LIAISON.includes(corps.liaison) ? corps.liaison : null,
  };
}

// ---------- API GitHub du dépôt du jeu ----------

/** Appel à l'API GitHub du dépôt du jeu → { statut, json, incertain } ; jamais d'exception (réseau coupé : statut 0, incertain). */
export async function appelerJeu({ config, fetchJeu }, chemin, { method = 'GET', corps } = {}) {
  let r;
  try {
    r = await fetchJeu(`${config.apiGithub}/repos/${config.depotJeu}${chemin}`, {
      method,
      headers: {
        Authorization: `Bearer ${config.jetonGithubJeu}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'z-survival-serveur',
        ...(corps ? { 'Content-Type': 'application/json' } : {}),
      },
      body: corps ? JSON.stringify(corps) : undefined,
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return { statut: 0, json: null, incertain: true };
  }
  let json = null;
  if (r.status !== 204) {
    try { json = await r.json(); } catch { json = null; }
  }
  return { statut: r.status, json, incertain: r.status >= 500 || r.status === 429 };
}

/** Message clair pour un refus de GitHub (jamais la réponse de GitHub ni le jeton). */
export function messageRefus(statut) {
  if (statut === 401) return 'GitHub refuse le jeton du jeu (expiré ou révoqué) : en créer un nouveau (Docs/ref/publication-jeu.md).';
  if (statut === 403) return 'Le jeton du jeu n\'a pas les droits nécessaires (Contents et Actions en écriture, Pull requests en lecture).';
  if (statut === 404) return 'Dépôt du jeu introuvable pour ce jeton (dépôt Nowyyy/Z-Survival choisi à la création du jeton ?).';
  if (statut === 422) return 'GitHub refuse la demande (valeurs refusées).';
  if (statut === 0) return 'GitHub ne répond pas.';
  return `Réponse inattendue de GitHub (${statut}).`;
}

/** Pull Request du jeu : { numero, titre, etat, fusionnee, sha, branche, base, adresse }. */
export async function lirePr(acces, numero) {
  const r = await appelerJeu(acces, `/pulls/${numero}`);
  if (r.statut === 404) throw new ErreurJeu(404, `Pull Request n° ${numero} introuvable dans le dépôt du jeu.`);
  if (r.statut !== 200 || !r.json) throw new ErreurJeu(502, messageRefus(r.statut));
  const p = r.json;
  return {
    numero: p.number,
    titre: String(p.title ?? '').slice(0, 200),
    etat: p.state === 'open' ? 'ouverte' : 'fermee',
    fusionnee: Boolean(p.merged_at),
    sha: typeof p.head?.sha === 'string' ? p.head.sha : null,
    branche: String(p.head?.ref ?? '').slice(0, 200),
    base: String(p.base?.ref ?? '').slice(0, 200),
    adresse: typeof p.html_url === 'string' && p.html_url.startsWith('https://github.com/') ? p.html_url : null,
  };
}

/** Corps de l'appel repository_dispatch (contrat). */
export function corpsEnvoi(pub) {
  return {
    event_type: EVENEMENT,
    client_payload: { version: pub.version, pr: pub.pr, sha: pub.sha, heure: pub.heure, essai: pub.essai === 1, id: pub.demande_id },
  };
}

/** Exécution « Publication <version> <id> » (repository_dispatch puis workflow_dispatch), ou null. */
export async function chercherExecution(acces, pub, maintenant) {
  const depuis = iso((pub.envoye_le ? Date.parse(pub.envoye_le) : Date.parse(pub.cree_le) || maintenant) - 5 * 60 * 1000).replace(/\.\d{3}Z$/, 'Z');
  const nom = nomExecution(pub.version, pub.demande_id);
  let incertain = false;
  for (const evenement of ['repository_dispatch', 'workflow_dispatch']) {
    const r = await appelerJeu(acces, `/actions/runs?event=${evenement}&per_page=100&created=${encodeURIComponent(`>=${depuis}`)}`);
    if (r.statut !== 200) { incertain = true; continue; }
    const run = (r.json?.workflow_runs ?? []).find((x) => x?.display_title === nom || x?.name === nom);
    if (run) return { run, evenement };
  }
  return incertain ? { erreur: true } : null;
}

/** État du site d'après une exécution GitHub. */
export function statutDepuisRun(run) {
  if (run.status !== 'completed') return run.status === 'in_progress' ? 'en_cours' : 'envoye';
  if (run.conclusion === 'success') return 'publie';
  if (run.conclusion === 'cancelled') return 'annule';
  return 'echoue';
}

/** Étape en cours, ou étape en échec : « job › étape ». */
async function lireEtape(acces, runId, enEchec) {
  const r = await appelerJeu(acces, `/actions/runs/${runId}/jobs?per_page=100`);
  if (r.statut !== 200) return null;
  for (const job of r.json?.jobs ?? []) {
    for (const s of job.steps ?? []) {
      if (enEchec ? s.conclusion === 'failure' : s.status === 'in_progress') return `${job.name} › ${s.name}`.slice(0, 300);
    }
    if (enEchec && job.conclusion === 'failure') return String(job.name).slice(0, 300);
  }
  return null;
}

/** Compte rendu du mécanisme : dernier commentaire de la PR qui cite l'identifiant de la demande (texte brut, tronqué). */
async function lireCompteRendu(acces, pub) {
  const depuis = iso(Date.parse(pub.cree_le) - 60 * 1000).replace(/\.\d{3}Z$/, 'Z');
  const r = await appelerJeu(acces, `/issues/${pub.pr}/comments?per_page=100&since=${encodeURIComponent(depuis)}`);
  if (r.statut !== 200 || !Array.isArray(r.json)) return null;
  const c = r.json.filter((x) => typeof x?.body === 'string' && x.body.includes(pub.demande_id)).pop();
  return c ? c.body.slice(0, LIMITE_COMPTE_RENDU) : null;
}

const RAISONS = {
  failure: 'Le mécanisme du jeu a échoué.',
  timed_out: 'Le mécanisme du jeu a dépassé son temps.',
  startup_failure: 'Le mécanisme du jeu n\'a pas pu démarrer.',
  action_required: 'Le mécanisme du jeu attend une action dans GitHub.',
  skipped: 'Le mécanisme du jeu a été sauté.',
  stale: 'Exécution périmée.',
  neutral: 'Exécution terminée sans résultat.',
};

// ---------- Base ----------

function enObjets(resultat) {
  return resultat.rows.map((ligne) => Object.fromEntries(resultat.columns.map((col, i) => [col, ligne[i]])));
}
export async function lirePublication(db, id) {
  const [p] = enObjets(await db.execute({ sql: 'SELECT * FROM publications_jeu WHERE id = ?', args: [id] }));
  return p ?? null;
}
export async function noter(db, id, maintenant, type, detail = null) {
  await db.execute({
    sql: 'INSERT INTO publications_jeu_evenements (publication_id, le, type, detail) VALUES (?, ?, ?, ?)',
    args: [id, iso(maintenant), type, detail === null ? null : String(detail).slice(0, 500)],
  });
}
async function modifier(db, id, maintenant, champs) {
  const cles = Object.keys(champs);
  await db.execute({
    sql: `UPDATE publications_jeu SET ${cles.map((k) => `${k} = ?`).join(', ')}, modifie_le = ? WHERE id = ?`,
    args: [...cles.map((k) => champs[k]), iso(maintenant), id],
  });
}

/** Nouvelle demande (planifiée ou essai) ; 409 si une vraie sortie est déjà en attente. */
export async function creerDemande(db, { essai, version, pr, sha, ms, liaison = null }, maintenant) {
  const h = heures(ms);
  try {
    const r = await db.execute({
      sql: `INSERT INTO publications_jeu (demande_id, essai, statut, version, pr, sha, heure, heure_utc, liaison_source, liaison_libelle, liaison_le, cree_le, modifie_le)
            VALUES (?, ?, 'planifie', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [randomUUID(), essai ? 1 : 0, version, pr, sha, h.paris, h.utc, liaison?.source ?? null, liaison?.libelle ?? null, liaison?.le ?? null,
        iso(maintenant), iso(maintenant)],
    });
    return Number(r.lastInsertRowid);
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message))) throw new ErreurJeu(409, 'Une publication du jeu est déjà planifiée : annulez-la avant d\'en planifier une autre.');
    throw err;
  }
}

// ---------- Envoi (une seule fois) ----------

/**
 * Envoie la demande si elle est due et que ce passage obtient le verrou. Retour : 'envoyee', 'retrouvee', 'trop_tard', 'refusee',
 * 'incertaine' ou null (rien à faire : pas due, déjà prise, déjà envoyée).
 */
export async function envoyerSiDue(acces, db, journal, pub, maintenant) {
  if (pub.statut !== 'planifie') return null;
  const heureMs = Date.parse(pub.heure_utc);
  const essai = pub.essai === 1;
  if (!essai && maintenant < heureMs - AVANCE_ENVOI_MS) return null;
  const verrouAvant = pub.envoi_verrou_le;
  if (verrouAvant && Date.parse(verrouAvant) > maintenant - REESSAI_MS) return null; // un autre passage s'en occupe
  // Verrou : une seule requête peut passer de « verrou lu » à « verrou posé » (UPDATE conditionnel, atomique).
  const prise = await db.execute({
    sql: "UPDATE publications_jeu SET envoi_verrou_le = ?, modifie_le = ? WHERE id = ? AND statut = 'planifie' AND envoi_verrou_le IS ?",
    args: [iso(maintenant), iso(maintenant), pub.id, verrouAvant ?? null],
  });
  if (prise.rowsAffected !== 1) return null;

  // Annulation demandée pendant un envoi incertain : on ne renvoie jamais ; l'exécution éventuelle est annulée par le suivi.
  if (pub.annulation_demandee_le) {
    const trouve = await chercherExecution(acces, pub, maintenant);
    if (trouve?.run) {
      await modifier(db, pub.id, maintenant, { statut: 'envoye', envoye_le: pub.envoye_le ?? iso(maintenant), envoi_incertain: 0,
        run_id: trouve.run.id, run_url: trouve.run.html_url ?? null, run_evenement: trouve.evenement });
      return 'retrouvee';
    }
    if (trouve === null) {
      await modifier(db, pub.id, maintenant, { statut: 'annule', termine_le: iso(maintenant) });
      await noter(db, pub.id, maintenant, 'annule', 'Aucune exécution trouvée : demande retirée.');
    }
    return null;
  }

  // Envoi précédent incertain ou interrompu : chercher d'abord l'exécution par son nom (le mécanisme ignorerait de toute façon un id reçu).
  if (verrouAvant) {
    const trouve = await chercherExecution(acces, pub, maintenant);
    if (trouve?.run) {
      await modifier(db, pub.id, maintenant, { statut: statutDepuisRun(trouve.run), envoye_le: pub.envoye_le ?? iso(maintenant), envoi_incertain: 0,
        run_id: trouve.run.id, run_url: trouve.run.html_url ?? null, run_evenement: trouve.evenement });
      await noter(db, pub.id, maintenant, 'retrouvee', 'Exécution retrouvée après un envoi incertain.');
      return 'retrouvee';
    }
  }
  const tropTard = essai ? maintenant - Date.parse(pub.cree_le) > INTROUVABLE_MS : maintenant > heureMs - DERNIER_ENVOI_MS;
  if (tropTard) {
    const raison = essai ? 'GitHub n\'a pas répondu clairement pendant 10 minutes.' : 'Trop tard : le mécanisme refuse un envoi à moins de 10 minutes de l\'heure.';
    await modifier(db, pub.id, maintenant, { statut: 'echoue', raison, termine_le: iso(maintenant) });
    await noter(db, pub.id, maintenant, 'echec', raison);
    journal.avertissement('Publication du jeu : trop tard pour envoyer', { publication: pub.id, essai });
    return 'trop_tard';
  }

  const r = await appelerJeu(acces, '/dispatches', { method: 'POST', corps: corpsEnvoi(pub) });
  if (r.statut === 204 || r.statut === 200) {
    await modifier(db, pub.id, maintenant, { statut: 'envoye', envoye_le: iso(maintenant), envoi_incertain: 0 });
    await noter(db, pub.id, maintenant, 'envoi', `Demande envoyée au mécanisme du jeu${essai ? ' (essai à blanc)' : ''}.`);
    journal.info('Publication du jeu : demande envoyée', { publication: pub.id, essai, version: pub.version, pr: pub.pr });
    return 'envoyee';
  }
  if (r.incertain) {
    await modifier(db, pub.id, maintenant, { envoi_incertain: 1 });
    await noter(db, pub.id, maintenant, 'incertain', `${messageRefus(r.statut)} Nouvel essai dans 2 minutes, après recherche de l'exécution.`);
    journal.avertissement('Publication du jeu : envoi incertain', { publication: pub.id, essai, statut_github: r.statut });
    return 'incertaine';
  }
  const raison = messageRefus(r.statut);
  await modifier(db, pub.id, maintenant, { statut: 'echoue', etape: 'Envoi de la demande', raison, termine_le: iso(maintenant) });
  await noter(db, pub.id, maintenant, 'echec', raison);
  journal.avertissement('Publication du jeu : envoi refusé par GitHub', { publication: pub.id, essai, statut_github: r.statut });
  return 'refusee';
}

// ---------- Suivi et annulation ----------

/** Relit l'exécution d'une demande envoyée (état, étape, compte rendu) ; relance l'annulation demandée. */
export async function actualiser(acces, db, journal, pub, maintenant) {
  if (!['envoye', 'en_cours'].includes(pub.statut)) return pub;
  let run = null;
  if (pub.run_id) {
    const r = await appelerJeu(acces, `/actions/runs/${pub.run_id}`);
    if (r.statut === 200) run = r.json;
  } else {
    const trouve = await chercherExecution(acces, pub, maintenant);
    if (trouve?.run) {
      run = trouve.run;
      await modifier(db, pub.id, maintenant, { run_id: run.id, run_url: run.html_url ?? null, run_evenement: trouve.evenement });
      await noter(db, pub.id, maintenant, 'execution', 'Exécution du mécanisme trouvée.');
    } else if (trouve === null && maintenant - Date.parse(pub.envoye_le) > INTROUVABLE_MS) {
      const raison = `Aucune exécution « ${nomExecution(pub.version, pub.demande_id)} » dans le dépôt du jeu : le mécanisme « Publication » est-il en place sur sa branche par défaut ?`;
      await modifier(db, pub.id, maintenant, { statut: 'echoue', etape: 'Démarrage du mécanisme', raison, termine_le: iso(maintenant) });
      await noter(db, pub.id, maintenant, 'echec', raison);
      journal.avertissement('Publication du jeu : exécution introuvable', { publication: pub.id, essai: pub.essai === 1 });
      return lirePublication(db, pub.id);
    }
  }
  if (!run) return lirePublication(db, pub.id);

  const statut = statutDepuisRun(run);
  if (pub.annulation_demandee_le && statut !== 'publie' && statut !== 'echoue' && statut !== 'annule') {
    const c = await appelerJeu(acces, `/actions/runs/${run.id}/cancel`, { method: 'POST' });
    if (c.statut === 202) await noter(db, pub.id, maintenant, 'annulation', 'Annulation de l\'exécution demandée à GitHub.');
  }
  const champs = { statut, etape: await lireEtape(acces, run.id, statut === 'echoue') };
  if (statut !== 'envoye' && statut !== 'en_cours') {
    champs.termine_le = iso(maintenant);
    champs.compte_rendu = await lireCompteRendu(acces, pub);
    if (statut === 'echoue') champs.raison = RAISONS[run.conclusion] ?? 'Le mécanisme du jeu s\'est arrêté.';
  } else if (!champs.etape) {
    delete champs.etape;
  }
  if (statut !== pub.statut || champs.termine_le) {
    await noter(db, pub.id, maintenant, statut, champs.raison ?? null);
    journal.info('Publication du jeu : nouvel état', { publication: pub.id, essai: pub.essai === 1, statut });
  }
  await modifier(db, pub.id, maintenant, champs);
  return lirePublication(db, pub.id);
}

/**
 * Annule une demande. Avant l'envoi : retirée sans appel à GitHub. Après l'envoi et avant l'heure : annulation de l'exécution
 * (POST …/cancel ; si l'exécution n'est pas encore visible, la demande est notée et relancée à chaque passage). Après l'heure : 409.
 */
export async function annuler(acces, db, journal, pub, maintenant, { site = null, retirerAccueil = false } = {}) {
  if (pub.essai === 0 && pub.liaison_source && ACTIFS.includes(pub.statut) && maintenant < Date.parse(pub.heure_utc)) {
    await choixAccueil(db, journal, site, pub, maintenant, retirerAccueil);
  }
  return annulerDemande(acces, db, journal, pub, maintenant);
}

/** Annulation depuis l'admin d'une sortie liée : retire ou garde la programmation de l'accueil selon le choix du propriétaire. */
async function choixAccueil(db, journal, site, pub, maintenant, retirer) {
  if (!retirer || !site) {
    await modifier(db, pub.id, maintenant, { site_protection: 'garde' });
    await noter(db, pub.id, maintenant, 'site_garde', 'Programmation de l\'accueil gardée (choix à l\'annulation).');
    return;
  }
  const r = await site.retirer(pub.liaison_source, pub.heure, maintenant);
  await modifier(db, pub.id, maintenant, { site_protection: r.resultat === 'echec' ? 'garde' : r.resultat });
  const textes = { retire: 'Programmation de l\'accueil retirée avec la sortie du jeu (choix à l\'annulation).', sans_objet: 'L\'accueil n\'était plus programmé à cette minute : rien à retirer.' };
  await noter(db, pub.id, maintenant, `site_${r.resultat}`, textes[r.resultat] ?? `Impossible de retirer la programmation de l'accueil (${r.detail ?? 'erreur'}) : à faire dans la rubrique Accueil.`);
  journal.info('Publication du jeu : accueil à l\'annulation', { publication: pub.id, resultat: r.resultat });
}

async function annulerDemande(acces, db, journal, pub, maintenant) {
  if (pub.statut === 'brouillon') {
    await db.execute({ sql: 'DELETE FROM publications_jeu WHERE id = ?', args: [pub.id] });
    return null;
  }
  if (!ACTIFS.includes(pub.statut)) throw new ErreurJeu(409, 'Cette demande est déjà terminée.');
  const heureMs = Date.parse(pub.heure_utc);
  if (pub.essai === 0 && maintenant >= heureMs) throw new ErreurJeu(409, 'L\'heure de sortie est passée : annulation impossible depuis l\'admin (voir le dépôt du jeu).');
  if (pub.statut === 'planifie' && !pub.envoi_verrou_le) {
    const r = await db.execute({
      sql: "UPDATE publications_jeu SET statut = 'annule', termine_le = ?, modifie_le = ? WHERE id = ? AND statut = 'planifie' AND envoi_verrou_le IS NULL",
      args: [iso(maintenant), iso(maintenant), pub.id],
    });
    if (r.rowsAffected === 1) {
      await noter(db, pub.id, maintenant, 'annule', 'Planification retirée avant l\'envoi.');
      journal.info('Publication du jeu : planification annulée', { publication: pub.id });
      return lirePublication(db, pub.id);
    }
    pub = await lirePublication(db, pub.id); // l'envoi vient de commencer : suite comme après l'envoi
  }
  // Envoi fait, en cours ou incertain : l'exécution doit être annulée.
  await modifier(db, pub.id, maintenant, { annulation_demandee_le: iso(maintenant) });
  await noter(db, pub.id, maintenant, 'annulation', 'Annulation demandée.');
  journal.info('Publication du jeu : annulation demandée', { publication: pub.id, essai: pub.essai === 1 });
  let run = null;
  if (pub.run_id) run = { id: pub.run_id };
  else {
    const trouve = await chercherExecution(acces, pub, maintenant);
    if (trouve?.run) {
      run = trouve.run;
      await modifier(db, pub.id, maintenant, { run_id: run.id, run_url: run.html_url ?? null, run_evenement: trouve.evenement });
    } else if (pub.statut === 'planifie' && trouve === null) {
      // Envoi incertain et aucune exécution : la demande est retirée (et ne sera plus renvoyée).
      await modifier(db, pub.id, maintenant, { statut: 'annule', termine_le: iso(maintenant) });
      await noter(db, pub.id, maintenant, 'annule', 'Aucune exécution trouvée : demande retirée.');
      return lirePublication(db, pub.id);
    }
  }
  if (run) {
    const c = await appelerJeu(acces, `/actions/runs/${run.id}/cancel`, { method: 'POST' });
    if (c.statut === 202) await noter(db, pub.id, maintenant, 'annulation', 'Annulation de l\'exécution demandée à GitHub.');
    else if (c.statut === 409) await noter(db, pub.id, maintenant, 'annulation', 'GitHub : l\'exécution est déjà terminée.');
    else await noter(db, pub.id, maintenant, 'annulation', `${messageRefus(c.statut)} Nouvel essai au prochain passage.`);
  }
  if (pub.statut === 'planifie') await modifier(db, pub.id, maintenant, { statut: 'envoye', envoye_le: pub.envoye_le ?? iso(maintenant) });
  return actualiser(acces, db, journal, await lirePublication(db, pub.id), maintenant);
}

/**
 * Passage de la tâche planifiée : suit d'abord la liaison avec le site (lot publication-jeu-2 : une sortie pas encore envoyée prend la nouvelle
 * heure de l'accueil), envoie ce qui est dû (une fois), suit les demandes envoyées, puis retient le site si une sortie liée a échoué.
 * site : { lire, retirer } (app.js) ou null.
 */
export async function echeance(acces, db, journal, maintenant, site = null) {
  const bilan = { envoyees: 0, suivies: 0 };
  if (site) await suivreLiaisons(db, journal, site, maintenant);
  const lignes = enObjets(await db.execute("SELECT * FROM publications_jeu WHERE statut IN ('planifie', 'envoye', 'en_cours') ORDER BY id"));
  for (const pub of lignes) {
    if (pub.statut === 'planifie') {
      const r = await envoyerSiDue(acces, db, journal, pub, maintenant);
      if (r === 'envoyee' || r === 'retrouvee') bilan.envoyees += 1;
    } else {
      await actualiser(acces, db, journal, pub, maintenant);
      bilan.suivies += 1;
    }
  }
  await relireComptesRendus(acces, db, maintenant);
  if (site) await protegerSite(db, journal, site, maintenant);
  return bilan;
}

// ---------- Liaison avec la publication programmée du site (lot publication-jeu-2) ----------

const MESSAGES_LIAISON = {
  perdue: 'La programmation du site liée a été retirée (ou montrée tout de suite) : la sortie du jeu reste planifiée, à vérifier.',
  decalee_proche: 'La publication du site liée a changé d\'heure, mais la nouvelle heure est à moins de 40 minutes : la sortie du jeu n\'a pas bougé.',
  decalee_envoyee: 'La publication du site liée a changé d\'heure après l\'envoi au jeu : la sortie du jeu ne peut plus bouger.',
  perdue_envoyee: 'La programmation du site liée a été retirée après l\'envoi au jeu : la sortie du jeu continue.',
};

/**
 * Suit la publication du site liée à la sortie du jeu en attente (vraie sortie, planifiée, envoyée ou en cours) :
 * - pas encore envoyée et l'heure du site a changé : la sortie prend la nouvelle heure si elle est à 40 minutes au moins ;
 * - programmation du site retirée, heure trop proche ou demande déjà envoyée : alerte seulement (événement noté une fois par état).
 * Site illisible : rien ne change (nouvel essai au passage suivant).
 */
export async function suivreLiaisons(db, journal, site, maintenant) {
  const [pub] = enObjets(await db.execute(
    "SELECT * FROM publications_jeu WHERE essai = 0 AND statut IN ('planifie', 'envoye', 'en_cours') AND liaison_source IS NOT NULL LIMIT 1",
  ));
  if (!pub) return null;
  const lu = await site.lire(maintenant);
  if (!lu?.lisible) return pub;
  const actuelle = lu.publications.find((s) => s.source === pub.liaison_source) ?? null;
  const heureMs = Date.parse(pub.heure_utc);
  const envoyee = pub.statut !== 'planifie' || Boolean(pub.envoi_verrou_le);
  const noterEtat = async (etat, detail, champs = {}) => {
    if (pub.liaison_etat === etat && Object.keys(champs).length === 0) return;
    await modifier(db, pub.id, maintenant, { liaison_etat: etat, ...champs });
    if (detail) {
      await noter(db, pub.id, maintenant, `liaison_${etat}`, detail);
      journal.info('Publication du jeu : liaison', { publication: pub.id, etat });
    }
  };
  if (!actuelle) return noterEtat(envoyee ? 'perdue_envoyee' : 'perdue', envoyee ? MESSAGES_LIAISON.perdue_envoyee : MESSAGES_LIAISON.perdue);
  const nouvelle = Date.parse(actuelle.le);
  if (!Number.isFinite(nouvelle) || nouvelle === heureMs) {
    return noterEtat('alignee', pub.liaison_etat && pub.liaison_etat !== 'alignee' ? 'De nouveau à la même minute que la publication du site.' : null,
      actuelle.libelle !== pub.liaison_libelle ? { liaison_libelle: actuelle.libelle } : {});
  }
  if (envoyee) return noterEtat('decalee_envoyee', MESSAGES_LIAISON.decalee_envoyee);
  if (nouvelle - maintenant < AVANCE_MIN_MS || nouvelle - maintenant > AVANCE_MAX_MS) return noterEtat('decalee_proche', MESSAGES_LIAISON.decalee_proche);
  // Déplacement : seulement si la demande n'a toujours pas été prise pour l'envoi (UPDATE conditionnel, comme le verrou d'envoi).
  const h = heures(nouvelle);
  const r = await db.execute({
    sql: `UPDATE publications_jeu SET heure = ?, heure_utc = ?, liaison_le = ?, liaison_libelle = ?, liaison_etat = 'alignee', modifie_le = ?
          WHERE id = ? AND statut = 'planifie' AND envoi_verrou_le IS NULL AND heure_utc = ?`,
    args: [h.paris, h.utc, actuelle.le, actuelle.libelle, iso(maintenant), pub.id, pub.heure_utc],
  });
  if (r.rowsAffected === 1) {
    await noter(db, pub.id, maintenant, 'liaison_deplacee', `Heure suivie : la publication du site est maintenant programmée à ${h.paris} ; sortie du jeu déplacée (avant : ${pub.heure}).`);
    journal.info('Publication du jeu : heure suivie', { publication: pub.id });
  }
  return lirePublication(db, pub.id);
}

/**
 * Retient le site quand une sortie liée a échoué (ou a été annulée directement dans GitHub) avant l'heure : retire la programmation de l'accueil
 * si elle vise toujours la même minute et qu'il reste au moins 5 minutes ; sinon alerte. Chaque sortie n'est traitée qu'une fois (site_protection),
 * sauf en cas d'échec de l'écriture (nouvel essai au passage suivant). Une annulation faite depuis l'admin suit le choix du propriétaire (annuler()).
 */
export async function protegerSite(db, journal, site, maintenant) {
  const lignes = enObjets(await db.execute({
    sql: `SELECT * FROM publications_jeu WHERE essai = 0 AND liaison_source IS NOT NULL AND (site_protection IS NULL OR site_protection = 'echec')
          AND (statut = 'echoue' OR (statut = 'annule' AND annulation_demandee_le IS NULL AND envoye_le IS NOT NULL)) AND heure_utc > ?`,
    args: [iso(maintenant).replace(/\.\d{3}Z$/, 'Z')],
  }));
  for (const pub of lignes) {
    const heureMs = Date.parse(pub.heure_utc);
    if (heureMs - maintenant < MARGE_PROTECTION_MS) {
      await modifier(db, pub.id, maintenant, { site_protection: 'trop_tard' });
      await noter(db, pub.id, maintenant, 'site_trop_tard', 'Échec à moins de 5 minutes de l\'heure : trop tard pour retenir le site, il changera quand même à l\'heure prévue.');
      journal.avertissement('Publication du jeu : trop tard pour retenir le site', { publication: pub.id });
      continue;
    }
    const r = await site.retirer(pub.liaison_source, pub.heure, maintenant);
    await modifier(db, pub.id, maintenant, { site_protection: r.resultat });
    if (r.resultat === 'retire') {
      await noter(db, pub.id, maintenant, 'site_retenu', 'Sortie du jeu échouée : la programmation de l\'accueil a été retirée, le site ne changera pas.');
      journal.info('Publication du jeu : site retenu', { publication: pub.id });
    } else if (r.resultat === 'sans_objet') {
      await noter(db, pub.id, maintenant, 'site_sans_objet', 'L\'accueil n\'était plus programmé à cette minute : rien à retirer.');
    } else if (pub.site_protection !== 'echec') {
      await noter(db, pub.id, maintenant, 'site_echec', `Impossible de retirer la programmation de l'accueil (${r.detail ?? 'erreur'}) : nouvel essai chaque minute.`);
      journal.avertissement('Publication du jeu : site non retenu', { publication: pub.id });
    }
  }
}

// ---------- Version prête du jeu (lot publication-jeu-2) ----------

const MOTIF_PRET = /^\s*PR[ÊE]T [ÀA] PLANIFIER version=(v\d{1,3}(?:\.\d{1,3}){1,3}(?:-[a-z0-9]{1,16})?) sha=([0-9a-f]{40})\s*$/im;
const etatCi = (runs, nom) => {
  const r = runs.filter((x) => x?.name === nom).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  if (!r) return 'absent';
  if (r.status !== 'completed') return 'en_cours';
  return r.conclusion === 'success' ? 'reussi' : 'echoue';
};

/**
 * Version prête à planifier (lot publication-jeu-3, accord avec le lot 9m du jeu) : la sortie part d'un **instantané figé**, une Pull Request ouverte
 * `publication/v0.N` → `main` (titre « Publication V0.N »), pour ne pas geler `dev` pendant l'attente ; repli : Pull Request `dev` → `main` si aucun
 * instantané n'est ouvert. Seules les branches du dépôt du jeu lui-même comptent (jamais celles d'une copie, « fork »).
 * Ligne lue (inchangée) : dernière « PRÊT À PLANIFIER version=… sha=… » écrite par le propriétaire ou un collaborateur (dépôt public : un commentaire
 * d'un inconnu est ignoré), dont le hash est toujours la tête de cette Pull Request.
 * Contrôles sur ce hash : « Tests » réussi exigé ; « Pages » réussi exigé s'il existe, sinon « non vérifié » (sans bloquer).
 * Retour : { pret: { version, pr, sha, le } | null, pr: { numero, titre, sha, branche, source, adresse } | null, ci: { tests, pages } | null, raison }.
 * Rien n'est proposé sans ligne valide et contrôles conformes (décision du propriétaire).
 */
export const MOTIF_INSTANTANE = /^publication\/v\d{1,3}(?:\.\d{1,3}){1,3}(?:-[a-z0-9]{1,16})?$/i;
export async function lireVersionPrete(acces) {
  const lp = await appelerJeu(acces, '/pulls?state=open&base=main&per_page=100');
  if (lp.statut !== 200 || !Array.isArray(lp.json)) throw new ErreurJeu(502, messageRefus(lp.statut));
  const duDepot = lp.json.filter((x) => x?.base?.ref === 'main' && x?.head?.repo?.full_name === acces.config.depotJeu);
  const recent = (a, b) => (b.number ?? 0) - (a.number ?? 0);
  const instantanes = duDepot.filter((x) => MOTIF_INSTANTANE.test(String(x.head?.ref ?? ''))).sort(recent);
  const dev = duDepot.filter((x) => x.head?.ref === 'dev').sort(recent);
  const p = instantanes[0] ?? dev[0];
  if (!p) {
    return { pret: null, pr: null, ci: null, raison: 'Aucune Pull Request d\'instantané publication/v… → main (ni dev → main) ouverte dans le dépôt du jeu : rien n\'est prêt à planifier.' };
  }
  const source = instantanes[0] ? 'instantane' : 'dev';
  const pr = { numero: p.number, titre: String(p.title ?? '').slice(0, 200), sha: p.head?.sha ?? null, branche: String(p.head?.ref ?? '').slice(0, 100), source,
    adresse: typeof p.html_url === 'string' && p.html_url.startsWith('https://github.com/') ? p.html_url : null };
  let ligne = null;
  for (let page = 1; page <= 5; page += 1) {
    const lc = await appelerJeu(acces, `/issues/${pr.numero}/comments?per_page=100&page=${page}`);
    if (lc.statut !== 200 || !Array.isArray(lc.json)) throw new ErreurJeu(502, messageRefus(lc.statut));
    for (const c of lc.json) {
      const m = typeof c?.body === 'string' ? MOTIF_PRET.exec(c.body) : null;
      if (m && ASSOCIATIONS_AUTORISEES.includes(c.author_association)) ligne = { version: m[1].toLowerCase(), sha: m[2], le: c.updated_at ?? c.created_at ?? null };
    }
    if (lc.json.length < 100) break;
  }
  const nomPr = `Pull Request n° ${pr.numero} (${pr.branche} → main)`;
  if (!ligne) {
    return { pret: null, pr, ci: null, raison: `Pas de ligne « PRÊT À PLANIFIER » du propriétaire ou d'un collaborateur sur la ${nomPr} : l'agent du jeu ne l'a pas encore validée.` };
  }
  if (ligne.sha !== pr.sha) {
    return { pret: null, pr, ci: null, raison: `La ligne « PRÊT À PLANIFIER » vise ${ligne.sha.slice(0, 7)}, mais la tête de la ${nomPr} est ${String(pr.sha).slice(0, 7)} : des commits ont été ajoutés depuis. Demandez à l'agent du jeu de refaire le contrôle.` };
  }
  const lr = await appelerJeu(acces, `/actions/runs?head_sha=${ligne.sha}&per_page=100`);
  if (lr.statut !== 200) return { pret: null, pr, ci: null, raison: `Contrôles du jeu illisibles sur ce hash (${messageRefus(lr.statut)}) : réessayez.` };
  const runs = lr.json?.workflow_runs ?? [];
  const ci = { tests: etatCi(runs, 'Tests'), pages: etatCi(runs, 'Pages') };
  if (ci.pages === 'absent') ci.pages = 'non_verifie';
  const libelles = { echoue: 'en échec', en_cours: 'en cours', absent: 'introuvable' };
  if (ci.tests !== 'reussi') {
    return { pret: null, pr, ci, raison: `« Tests » ${libelles[ci.tests]} sur ${ligne.sha.slice(0, 7)} : il doit être réussi avant de planifier.` };
  }
  if (ci.pages !== 'reussi' && ci.pages !== 'non_verifie') {
    return { pret: null, pr, ci, raison: `« Pages » ${libelles[ci.pages]} sur ${ligne.sha.slice(0, 7)} : il doit être réussi avant de planifier.` };
  }
  return { pret: { version: ligne.version, pr: pr.numero, sha: ligne.sha, le: ligne.le }, pr, ci, raison: null };
}

// ---------- Réveils ponctuels (lots publication-jeu-4 et -6) ----------
// Lot publication-jeu-6 : les réveils ne forment plus une chaîne fragile (chaque réveil ne programmant que le suivant). Pour une sortie planifiée,
// tous les réveils clés sont programmés d'avance (H − 60, H − 30, H − 25, H − 10) ; pendant le suivi, les 3 minutes suivantes sont toujours
// programmées ; les veilles sont calées sur l'heure de la sortie (deux d'avance). Un réveil perdu (serveur indisponible, 3 essais manqués de
// Cloud Tasks) est donc couvert par les suivants, déjà programmés. Noms de tâche fixés par la minute : jamais de doublon.

const MIN = 60 * 1000;
const JOUR = 24 * 3600 * 1000;
export const AVANCE_CONTROLE_MS = 60 * MIN; // pré-contrôle à H − 60 (accueil changé directement sur GitHub : encore le temps de suivre)
export const SUIVI_MINUTE_APRES_MS = 15 * MIN; // suivi à la minute jusqu'à H + 15 (essai : 45 min après sa création), puis toutes les 5 min
export const SUIVI_MAX_MS = JOUR; // au-delà de 24 h, plus de réveil de suivi (la rubrique de l'admin suit encore à chaque lecture)
export const COMPTE_RENDU_MS = 15 * MIN; // exécution terminée sans compte rendu : relu à la minute pendant 15 min
const HORIZON_MS = 29 * JOUR; // Cloud Tasks refuse un réveil à plus de 30 jours
const plafond = (ms) => Math.ceil(ms / MIN) * MIN;

/**
 * Réveils nécessaires (instants ms, minutes pleines, à venir, triés), vide quand il n'y a rien à faire (le serveur dort) :
 * - suivi à la minute (les 3 minutes suivantes) : demande envoyée ou en cours jusqu'à H + 15 (essai : 45 min), envoi pris mais pas abouti,
 *   essai pas encore parti, site à retenir, compte rendu attendu (15 min après la fin), sortie planifiée dont H − 30 est passé (envoi ou « trop tard ») ;
 * - suivi lent (deux multiples de 5 min) : demande toujours en cours après H + 15, jusqu'à 24 h ;
 * - sortie planifiée pas encore envoyée : H − 60, H − 30, H − 25, H − 10 (ceux à venir, à 29 jours au plus) et les deux prochaines veilles
 *   quotidiennes calées sur H − 60 (H − 60 − 24 h, − 48 h…).
 */
export async function reveilsNecessaires(db, maintenant) {
  const ilYa = (ms) => iso(maintenant - ms).replace(/\.\d{3}Z$/, 'Z');
  const lignes = enObjets(await db.execute("SELECT * FROM publications_jeu WHERE statut IN ('planifie', 'envoye', 'en_cours')"));
  const base = (p) => (p.essai === 1 ? Date.parse(p.cree_le) : Date.parse(p.heure_utc));
  const fenetre = (p) => (p.essai === 1 ? 45 * MIN : SUIVI_MINUTE_APRES_MS);
  const suivis = lignes.filter((p) => p.statut !== 'planifie' || p.essai === 1 || p.envoi_verrou_le);
  const sortie = lignes.find((p) => p.essai === 0 && p.statut === 'planifie' && !p.envoi_verrou_le);
  const [proteger] = enObjets(await db.execute({
    sql: `SELECT id FROM publications_jeu WHERE essai = 0 AND liaison_source IS NOT NULL AND (site_protection IS NULL OR site_protection = 'echec')
          AND (statut = 'echoue' OR (statut = 'annule' AND annulation_demandee_le IS NULL AND envoye_le IS NOT NULL)) AND heure_utc > ? LIMIT 1`,
    args: [ilYa(0)],
  }));
  const [compteRendu] = enObjets(await db.execute({
    sql: `SELECT id FROM publications_jeu WHERE statut IN ('publie', 'echoue', 'annule') AND run_id IS NOT NULL AND compte_rendu IS NULL
          AND termine_le > ? LIMIT 1`,
    args: [iso(maintenant - COMPTE_RENDU_MS)],
  }));
  const parMinute = suivis.some((p) => maintenant < base(p) + fenetre(p)) || Boolean(proteger) || Boolean(compteRendu)
    || (sortie && Date.parse(sortie.heure_utc) - AVANCE_ENVOI_MS <= maintenant);
  const cibles = new Set();
  if (parMinute) {
    const m = plafond(maintenant + 1);
    [m, m + MIN, m + 2 * MIN].forEach((x) => cibles.add(x));
  } else if (suivis.some((p) => maintenant < base(p) + SUIVI_MAX_MS)) {
    const c = Math.ceil((maintenant + 1) / (5 * MIN)) * 5 * MIN;
    [c, c + 5 * MIN].forEach((x) => cibles.add(x));
  }
  if (sortie) {
    const h = Date.parse(sortie.heure_utc);
    const controle = h - AVANCE_CONTROLE_MS;
    for (const x of [controle, h - AVANCE_ENVOI_MS, h - 25 * MIN, h - 10 * MIN]) {
      if (x > maintenant && x <= maintenant + HORIZON_MS) cibles.add(plafond(x));
    }
    // Veilles calées sur H − 60 (H − 60 − n·24 h) : les deux prochaines, toujours programmées d'avance.
    const n = Math.floor((controle - maintenant - 1) / JOUR);
    [n, n - 1].filter((k) => k >= 1).map((k) => controle - k * JOUR)
      .filter((x) => x > maintenant && x <= maintenant + HORIZON_MS).forEach((x) => cibles.add(plafond(x)));
  }
  return [...cibles].filter((x) => x > maintenant).sort((a, b) => a - b);
}

/**
 * S'assure que chaque réveil nécessaire est programmé (une seule fois par minute : table reveils, puis nom de tâche chez Cloud Tasks).
 * Retour : { prochain: ISO | null, resultat: rien | deja | cree | existant | erreur | non_configure, reveils: [ISO…] }.
 */
export async function assurerReveil(db, reveils, journal, maintenant) {
  await db.execute({ sql: 'DELETE FROM reveils WHERE le < ?', args: [iso(maintenant - JOUR)] });
  const cibles = await reveilsNecessaires(db, maintenant);
  if (cibles.length === 0) return { prochain: null, resultat: 'rien', reveils: [] };
  const etats = [];
  let premierOk = null;
  for (const cible of cibles) {
    const cibleIso = iso(cible);
    const [deja] = enObjets(await db.execute({ sql: 'SELECT le FROM reveils WHERE le = ?', args: [cibleIso] }));
    if (deja) { etats.push('deja'); premierOk ??= cibleIso; continue; }
    const r = await reveils.programmer(cible);
    etats.push(r.resultat);
    if (r.resultat === 'cree' || r.resultat === 'existant') {
      await db.execute({ sql: 'INSERT OR IGNORE INTO reveils (le, nom, cree_le) VALUES (?, ?, ?)', args: [cibleIso, String(cible / MIN), iso(maintenant)] });
      if (r.resultat === 'cree') journal.info('Publication du jeu : réveil programmé', { le: cibleIso });
      premierOk ??= cibleIso;
    } else if (r.resultat === 'erreur') {
      journal.avertissement('Publication du jeu : réveil non programmé', { le: cibleIso, detail: r.detail });
    }
  }
  const resultat = etats.includes('non_configure') ? 'non_configure' : etats.includes('erreur') ? 'erreur'
    : etats.includes('cree') ? 'cree' : etats.includes('existant') ? 'existant' : 'deja';
  // Prochain réveil affiché : le premier nécessaire, s'il est bien programmé (sinon null : l'admin signale le problème).
  return { prochain: premierOk === iso(cibles[0]) ? premierOk : null, resultat, reveils: cibles.map((x) => iso(x)) };
}

/** Exécutions terminées dont le compte rendu (commentaire du mécanisme sur la PR) n'était pas encore là : relu pendant 15 minutes. */
export async function relireComptesRendus(acces, db, maintenant) {
  const lignes = enObjets(await db.execute({
    sql: `SELECT * FROM publications_jeu WHERE statut IN ('publie', 'echoue', 'annule') AND run_id IS NOT NULL AND compte_rendu IS NULL
          AND termine_le > ?`,
    args: [iso(maintenant - COMPTE_RENDU_MS)],
  }));
  for (const pub of lignes) {
    const cr = await lireCompteRendu(acces, pub);
    if (cr) {
      await modifier(db, pub.id, maintenant, { compte_rendu: cr });
      await noter(db, pub.id, maintenant, 'compte_rendu', 'Compte rendu du mécanisme reçu sur la Pull Request.');
    }
  }
}

// ---------- Réponses pour l'admin ----------

/** Une demande, sans rien de secret : champs utiles à l'affichage, heure d'envoi prévue, événements. */
export async function versAdmin(db, pub) {
  if (!pub) return null;
  const evenements = enObjets(await db.execute({
    sql: 'SELECT le, type, detail FROM publications_jeu_evenements WHERE publication_id = ? ORDER BY id DESC LIMIT 20', args: [pub.id],
  }));
  const ms = pub.heure_utc ? Date.parse(pub.heure_utc) : NaN;
  return {
    id: pub.id,
    demande_id: pub.demande_id,
    essai: pub.essai === 1,
    statut: pub.statut,
    version: pub.version,
    pr: pub.pr,
    sha: pub.sha,
    heure: pub.heure,
    heure_utc: pub.heure_utc,
    envoi_prevu: Number.isFinite(ms) && pub.essai === 0 ? heures(ms - AVANCE_ENVOI_MS) : null,
    nom_execution: pub.version ? nomExecution(pub.version, pub.demande_id) : null,
    liaison: pub.liaison_source ? { source: pub.liaison_source, libelle: pub.liaison_libelle, le: pub.liaison_le, etat: pub.liaison_etat ?? null } : null,
    site_protection: pub.site_protection ?? null,
    envoye_le: pub.envoye_le,
    envoi_incertain: pub.envoi_incertain === 1,
    run_url: pub.run_url,
    etape: pub.etape,
    raison: pub.raison,
    compte_rendu: pub.compte_rendu,
    annulation_demandee: Boolean(pub.annulation_demandee_le),
    cree_le: pub.cree_le,
    termine_le: pub.termine_le,
    evenements,
  };
}

export async function lireTout(db) {
  const q = (sql) => db.execute(sql).then(enObjets);
  const [active] = await q("SELECT * FROM publications_jeu WHERE essai = 0 AND statut IN ('planifie', 'envoye', 'en_cours') LIMIT 1");
  const [brouillon] = await q("SELECT * FROM publications_jeu WHERE statut = 'brouillon' LIMIT 1");
  const essais = await q('SELECT * FROM publications_jeu WHERE essai = 1 ORDER BY id DESC LIMIT 5');
  const historique = await q("SELECT * FROM publications_jeu WHERE essai = 0 AND statut IN ('publie', 'echoue', 'annule') ORDER BY id DESC LIMIT 10");
  return { active: active ?? null, brouillon: brouillon ?? null, essais, historique };
}

/** Brouillon unique : créé ou remplacé. */
export async function enregistrerBrouillon(db, b, maintenant) {
  const h = b.ms ? heures(b.ms) : { paris: null, utc: null };
  const valeurs = [b.version, b.pr, b.sha, h.paris, h.utc, b.liaison];
  const r = await db.execute({
    sql: "UPDATE publications_jeu SET version = ?, pr = ?, sha = ?, heure = ?, heure_utc = ?, liaison_source = ?, modifie_le = ? WHERE statut = 'brouillon'",
    args: [...valeurs, iso(maintenant)],
  });
  if (r.rowsAffected === 0) {
    await db.execute({
      sql: `INSERT INTO publications_jeu (demande_id, essai, statut, version, pr, sha, heure, heure_utc, liaison_source, cree_le, modifie_le)
            VALUES (?, 0, 'brouillon', ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [randomUUID(), ...valeurs, iso(maintenant), iso(maintenant)],
    });
  }
}


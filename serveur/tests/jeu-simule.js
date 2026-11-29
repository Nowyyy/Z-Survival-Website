// Double local du dépôt du jeu (lot publication-jeu) : API GitHub simulée qui répond comme le mécanisme « Publication » du jeu
// (contrat : Docs/ref/publication-jeu.md). Sert aux tests du serveur et au banc de l'admin (outils/admin/banc.mjs).
// - POST /repos/<jeu>/dispatches (event_type « publier-version ») : 204 ; crée l'exécution « Publication <version> <id> » ;
//   un id déjà reçu est ignoré (« Demande déjà reçue ») ;
// - vraie sortie : refus (étape « Contrôle de l'heure » en échec) si l'heure est à moins de 10 min ou à plus de 5 h ; sinon en cours
//   jusqu'à l'heure, puis réussie ; essai : contrôle seulement l'heure (format, fuseau, futur), dit si elle serait acceptée, réussit ;
// - compte rendu en commentaire sur la Pull Request ; annulation (202, 409 si terminée) ; lecture de la PR, des exécutions, des étapes.
// avance : 'auto' (l'état suit l'horloge, pour le banc) ou 'manuel' (les tests font avancer avec terminer()).
// panne : nombre de prochains envois qui répondent 502 (en ayant quand même été reçus) ; perte : 502 sans avoir été reçus ;
// coupure : nombre d'envois reçus restés sans réponse (exception réseau).

const MOTIF_HEURE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/;

export function jeuSimule({ jeton, depot = 'Nowyyy/Z-Survival', maintenant = () => Date.now(), avance = 'manuel', prs = {} } = {}) {
  const etat = { envois: [], runs: [], commentaires: [], annulations: [], ci: [], panne: 0, coupure: 0, perte: 0, figer: false, compteRenduEnRetard: false, recus: new Set(), appels: [], prs };
  let prochainRun = 9000;
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const json = (corps, status = 200) => Response.json(corps, { status });

  function commenter(run, texte) {
    etat.commentaires.push({ pr: run.pr, body: texte, created_at: iso(maintenant()) });
  }
  function terminer(run, conclusion, etapeEnEchec = null) {
    if (run.status === 'completed') return;
    run.status = 'completed';
    run.conclusion = conclusion;
    run.etapeEnEchec = etapeEnEchec;
    const texte = conclusion === 'success'
      ? (run.essai ? `Essai à blanc ${run.version} (${run.demande}) : tout est prêt, rien n'a été publié. Heure ${run.heure} : ${run.heureAcceptee ? 'acceptée' : 'refusée'} au vrai déclenchement.`
        : `Version ${run.version} publiée (${run.demande}).`)
      : conclusion === 'cancelled' ? `Publication ${run.version} annulée (${run.demande}).` : `Publication ${run.version} échouée (${run.demande}) : ${etapeEnEchec}.`;
    if (!etat.compteRenduEnRetard) commenter(run, texte); // compteRenduEnRetard : le commentaire arrive après la fin de l'exécution
    else etat.compteRenduAttendu = { run, texte };
  }
  function avancer(run) {
    if (avance !== 'auto' || run.status === 'completed' || etat.figer) return; // figer : exécution qui ne finit pas (suivi lent)
    const t = maintenant();
    if (run.essai) {
      if (t - run.cree >= 1500) run.status = 'in_progress';
      if (t - run.cree >= 4000) terminer(run, 'success');
    } else if (run.refus) {
      terminer(run, 'failure', run.refus);
    } else {
      run.status = 'in_progress';
      if (t >= Date.parse(run.heure)) terminer(run, 'success');
    }
  }
  const vue = (r) => ({
    id: r.id, name: 'Publication', display_title: r.titre, event: r.event, status: r.status, conclusion: r.conclusion ?? null,
    html_url: `https://github.com/${depot}/actions/runs/${r.id}`, created_at: r.created_at,
  });

  etat.fetch = async (adresse, options = {}) => {
    const url = new URL(adresse);
    const methode = options.method ?? 'GET';
    etat.appels.push({ methode, chemin: url.pathname + url.search, entetes: options.headers ?? {}, corps: options.body ?? null });
    if (options.headers?.Authorization !== `Bearer ${jeton}`) return json({ message: 'Bad credentials' }, 401);
    const base = `/repos/${depot}`;
    if (!url.pathname.startsWith(base)) return json({ message: 'Not Found' }, 404);
    const chemin = url.pathname.slice(base.length);

    if (chemin === '/dispatches' && methode === 'POST') {
      const corps = JSON.parse(options.body);
      etat.envois.push(corps);
      if (etat.coupure > 0) { etat.coupure -= 1; recevoir(corps); throw new TypeError('fetch failed'); }
      if (etat.perte > 0) { etat.perte -= 1; return json({ message: 'Server Error' }, 502); } // perdue : jamais reçue
      if (corps.event_type !== 'publier-version') return new Response(null, { status: 204 });
      recevoir(corps);
      if (etat.panne > 0) { etat.panne -= 1; return json({ message: 'Server Error' }, 502); }
      return new Response(null, { status: 204 });
    }
    let m;
        // Lot publication-jeu-3 : instantanés publication/v0.N → main (pr.branche), dev → main par défaut ; pr.depot : copie (« fork ») d'où vient la branche.
    if (chemin === '/pulls' && methode === 'GET') {
      const tete = url.searchParams.get('head')?.split(':').pop();
      const liste = Object.entries(etat.prs).filter(([, pr]) => pr.ouverte !== false && (!tete || (pr.branche ?? 'dev') === tete) && url.searchParams.get('base') === 'main');
      return json(liste.map(([n, pr]) => ({ number: Number(n), title: pr.titre, state: 'open',
        head: { sha: pr.sha, ref: pr.branche ?? 'dev', repo: { full_name: pr.depot ?? depot } }, base: { ref: 'main' },
        html_url: `https://github.com/${depot}/pull/${n}` })));
    }
    if ((m = /^\/pulls\/(\d+)$/.exec(chemin))) {
      const pr = etat.prs[m[1]];
      return pr ? json({ number: Number(m[1]), title: pr.titre, state: 'open', merged_at: null, head: { sha: pr.sha, ref: pr.branche ?? 'lot-9m' },
        base: { ref: 'main' }, html_url: `https://github.com/${depot}/pull/${m[1]}` }) : json({ message: 'Not Found' }, 404);
    }
    if (chemin === '/actions/runs' && methode === 'GET' && url.searchParams.get('head_sha')) { // CI du jeu (Tests, Pages) sur un hash
      return json({ workflow_runs: etat.ci.filter((r) => r.head_sha === url.searchParams.get('head_sha')) });
    }
    if (chemin === '/actions/runs' && methode === 'GET') {
      const evenement = url.searchParams.get('event');
      const depuis = Date.parse((url.searchParams.get('created') ?? '').replace(/^>=/, '')) || 0;
      const runs = etat.runs.filter((r) => r.event === evenement && Date.parse(r.created_at) >= depuis);
      runs.forEach(avancer);
      return json({ total_count: runs.length, workflow_runs: runs.map(vue).reverse() });
    }
    if ((m = /^\/actions\/runs\/(\d+)(\/jobs|\/cancel)?$/.exec(chemin))) {
      const run = etat.runs.find((r) => r.id === Number(m[1]));
      if (!run) return json({ message: 'Not Found' }, 404);
      avancer(run);
      if (m[2] === '/cancel' && methode === 'POST') {
        etat.annulations.push(run.id);
        if (run.status === 'completed') return json({ message: 'Cannot cancel a workflow run that is completed.' }, 409);
        terminer(run, 'cancelled');
        return json({}, 202);
      }
      if (m[2] === '/jobs') {
        const etapes = ['Contrôle de la demande', 'Contrôle de l\'heure', 'Construction', 'Attente de l\'heure', 'Bascule'].map((name) => ({
          name,
          status: run.status === 'completed' ? 'completed' : name === 'Attente de l\'heure' && run.status === 'in_progress' ? 'in_progress' : 'queued',
          conclusion: run.etapeEnEchec === name ? 'failure' : run.status === 'completed' ? 'success' : null,
        }));
        return json({ jobs: [{ name: 'publier', status: run.status, conclusion: run.conclusion ?? null, steps: etapes }] });
      }
      return json(vue(run));
    }
    if ((m = /^\/issues\/(\d+)\/comments$/.exec(chemin))) {
      if (Number(url.searchParams.get('page') ?? 1) > 1) return json([]);
      return json(etat.commentaires.filter((c) => c.pr === Number(m[1])).map((c, i) => ({
        id: i + 1, body: c.body, created_at: c.created_at, updated_at: c.created_at, author_association: c.association ?? 'NONE',
      })));
    }
    return json({ message: 'Not Found' }, 404);
  };

  function recevoir(corps) {
    const p = corps.client_payload ?? {};
    if (etat.recus.has(p.id)) return; // « Demande déjà reçue » : ignorée
    etat.recus.add(p.id);
    const t = maintenant();
    const h = MOTIF_HEURE.test(String(p.heure)) ? Date.parse(p.heure) : NaN;
    const ecart = h - t;
    const acceptable = Number.isFinite(h) && ecart >= 10 * 60000 && ecart <= 5 * 3600000;
    const run = {
      id: prochainRun++, titre: `Publication ${p.version} ${p.id}`, event: 'repository_dispatch', status: 'queued', created_at: iso(t), cree: t,
      version: p.version, demande: p.id, heure: p.heure, pr: p.pr, essai: p.essai === true,
      heureAcceptee: acceptable, refus: !p.essai && !acceptable ? 'Contrôle de l\'heure' : null,
    };
    etat.runs.push(run);
  }

  /** Commentaire posé sur une PR par un compte d'association donnée (OWNER, COLLABORATOR, NONE…). */
  etat.commenter = (pr, body, association = 'OWNER') => { etat.commentaires.push({ pr, body, association, created_at: iso(maintenant()) }); };
  /** Poste le compte rendu retenu (compteRenduEnRetard). */
  etat.posterCompteRendu = () => { if (etat.compteRenduAttendu) { commenter(etat.compteRenduAttendu.run, etat.compteRenduAttendu.texte); etat.compteRenduAttendu = null; } };
  etat.terminer = (conclusion = 'success', etape = null) => { const r = etat.runs.at(-1); terminer(r, conclusion, etape); };
  etat.demarrer = () => { etat.runs.at(-1).status = 'in_progress'; };
  return etat;
}

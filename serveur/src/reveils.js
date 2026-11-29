// Réveils ponctuels du serveur (lot publication-jeu-4) : au lieu d'une tâche Cloud Scheduler qui appelait le serveur chaque minute, le serveur
// programme lui-même, dans une file Cloud Tasks, l'appel de sa route POST /api/tache/publication-jeu (jeton OIDC du compte planificateur-site,
// vérifié par oidc.js comme avant) seulement quand il y a quelque chose à faire (calcul : reveilsNecessaires() de publication-jeu.js).
// - Accès à Cloud Tasks : API REST, jeton d'accès du compte du service (serveur-site) lu sur le serveur de métadonnées de Google (aucune clé,
//   aucune dépendance) ; le serveur n'a que le droit d'AJOUTER des tâches à cette file (jamais d'en supprimer : un réveil devenu inutile s'exécute
//   et ne fait rien, le passage de la tâche étant idempotent).
// - Nom de la tâche fixé par la minute visée : deux demandes pour la même minute ne créent qu'une tâche (Cloud Tasks répond 409).
// - Sans file configurée (FILE_REVEILS absente : tests, avant le script d'installation) : rien n'est programmé (« non_configure »).
// Jamais de jeton dans une réponse ni dans le journal (le jeton d'accès vit en mémoire, quelques minutes).
import { createHash } from 'node:crypto';

export const MINUTE = 60 * 1000;
const ENTETES_METADONNEES = { 'Metadata-Flavor': 'Google' };

/** Instant ms arrondi à la minute pleine suivante (ou égale) : nom de tâche stable. */
export const minutePleine = (ms) => Math.ceil(ms / MINUTE) * MINUTE;

/** Nom court de la tâche pour une minute (préfixe haché : Cloud Tasks déconseille les noms qui se suivent). */
export function nomTache(ms) {
  const minute = Math.round(ms / MINUTE);
  return `r${createHash('sha1').update(String(minute)).digest('hex').slice(0, 8)}-${minute}`;
}

/**
 * @param {object} o
 * @param {object} o.config        configuration (fileReveils, apiReveils, metadonnees, audienceTache, compteTache)
 * @param {typeof fetch} o.fetchGoogle  appels au serveur de métadonnées et à Cloud Tasks (remplaçable dans les tests)
 * @param {() => number} o.maintenant
 */
export function creerReveils({ config, fetchGoogle, maintenant }) {
  let jeton = { valeur: null, jusqua: 0 };

  async function jetonAcces() {
    if (jeton.valeur && jeton.jusqua > maintenant()) return jeton.valeur;
    const r = await fetchGoogle(`${config.metadonnees}/computeMetadata/v1/instance/service-accounts/default/token`, {
      headers: ENTETES_METADONNEES, signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) throw new Error(`métadonnées ${r.status}`);
    const json = await r.json();
    if (typeof json?.access_token !== 'string') throw new Error('métadonnées sans jeton');
    jeton = { valeur: json.access_token, jusqua: maintenant() + Math.max(60, Number(json.expires_in) || 300) * 1000 - 60 * 1000 };
    return jeton.valeur;
  }

  return {
    configure: Boolean(config.fileReveils),
    file: config.fileReveils || null,
    /** Programme un réveil à l'instant ms (minute pleine). Retour : { resultat: cree | existant | non_configure | erreur, detail? }. */
    async programmer(ms) {
      if (!config.fileReveils) return { resultat: 'non_configure' };
      try {
        const acces = await jetonAcces();
        const r = await fetchGoogle(`${config.apiReveils}/v2/${config.fileReveils}/tasks`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${acces}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            task: {
              name: `${config.fileReveils}/tasks/${nomTache(ms)}`,
              scheduleTime: new Date(ms).toISOString(),
              httpRequest: {
                url: `${config.audienceTache}/api/tache/publication-jeu`,
                httpMethod: 'POST',
                oidcToken: { serviceAccountEmail: config.compteTache, audience: config.audienceTache },
              },
            },
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (r.status === 200) return { resultat: 'cree' };
        if (r.status === 409) return { resultat: 'existant' };
        if (r.status === 401) jeton = { valeur: null, jusqua: 0 };
        return { resultat: 'erreur', detail: `Cloud Tasks ${r.status}` };
      } catch (err) {
        return { resultat: 'erreur', detail: err?.name === 'TimeoutError' ? 'Cloud Tasks ne répond pas' : 'Cloud Tasks injoignable' };
      }
    },
  };
}

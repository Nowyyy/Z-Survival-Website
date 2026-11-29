// Vérification du jeton OIDC de Google envoyé par la tâche Cloud Scheduler « publication-jeu » (lot publication-jeu).
// Le service Cloud Run est public (allUsers) : c'est donc le serveur qui vérifie lui-même l'appel, jamais une adresse ouverte.
// Jeton attendu : JWT RS256 signé par Google (clés publiques https://www.googleapis.com/oauth2/v3/certs, gardées une heure),
// émetteur accounts.google.com, audience = adresse du service, e-mail = compte de service de la tâche (vérifié), non expiré.
// Aucune dépendance : node:crypto lit les clés au format JWK.
import { createPublicKey, verify } from 'node:crypto';

export const ADRESSE_CLES_GOOGLE = 'https://www.googleapis.com/oauth2/v3/certs';
const EMETTEURS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const DUREE_CACHE_MS = 3600 * 1000;
const TOLERANCE_S = 300; // décalage d'horloge accepté

export class ErreurOidc extends Error {
  constructor(message) {
    super(message);
    this.name = 'ErreurOidc';
  }
}

function lireMorceau(texte) {
  try {
    return JSON.parse(Buffer.from(texte, 'base64url').toString('utf8'));
  } catch {
    throw new ErreurOidc('jeton illisible');
  }
}

/**
 * Crée un vérificateur. fetchCles : appel HTTP des clés (remplaçable dans les tests) ; maintenant : horloge en ms ;
 * adresseCles : clés publiques de Google (une autre adresse n'est acceptée qu'hors production : banc local, config.js).
 * verifier(jeton, { audience, email }) → charge utile, ou lève ErreurOidc (raison courte, jamais le jeton).
 */
export function creerVerificateurOidc({ fetchCles = (...a) => fetch(...a), maintenant = () => Date.now(), adresseCles = ADRESSE_CLES_GOOGLE } = {}) {
  let cache = { cles: null, jusqua: 0 };

  async function cles(forcer = false) {
    if (!forcer && cache.cles && cache.jusqua > maintenant()) return cache.cles;
    const r = await fetchCles(adresseCles, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new ErreurOidc('clés de Google injoignables');
    const json = await r.json();
    const parId = new Map((Array.isArray(json?.keys) ? json.keys : []).filter((k) => k?.kty === 'RSA' && k.kid).map((k) => [k.kid, k]));
    cache = { cles: parId, jusqua: maintenant() + DUREE_CACHE_MS };
    return parId;
  }

  return async function verifier(jeton, { audience, email }) {
    if (typeof jeton !== 'string' || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(jeton)) throw new ErreurOidc('jeton absent ou mal formé');
    const [h, p, s] = jeton.split('.');
    const entete = lireMorceau(h);
    const charge = lireMorceau(p);
    if (entete.alg !== 'RS256' || typeof entete.kid !== 'string') throw new ErreurOidc('algorithme refusé');
    let jwk = (await cles()).get(entete.kid);
    if (!jwk) jwk = (await cles(true)).get(entete.kid); // Google a changé ses clés
    if (!jwk) throw new ErreurOidc('clé inconnue');
    const valide = verify('RSA-SHA256', Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(s, 'base64url'));
    if (!valide) throw new ErreurOidc('signature invalide');
    const t = Math.floor(maintenant() / 1000);
    if (!EMETTEURS.has(charge.iss)) throw new ErreurOidc('émetteur refusé');
    const auds = Array.isArray(charge.aud) ? charge.aud : [charge.aud];
    if (!audience || !auds.includes(audience)) throw new ErreurOidc('audience refusée');
    if (!email || charge.email !== email || charge.email_verified !== true) throw new ErreurOidc('compte refusé');
    if (!Number.isFinite(charge.exp) || charge.exp + TOLERANCE_S < t) throw new ErreurOidc('jeton expiré');
    if (Number.isFinite(charge.iat) && charge.iat - TOLERANCE_S > t) throw new ErreurOidc('jeton daté du futur');
    return charge;
  };
}

# Lot publication-jeu-4 — Réveils ponctuels (Cloud Tasks) au lieu d'un appel par minute

**État : plan (partie A), en attente du « GO » du propriétaire.** Demande du propriétaire : la publication du jeu sera ponctuelle (environ une sortie
toutes les deux semaines) ; la tâche Cloud Scheduler qui réveille le serveur **chaque minute** (~43 000 appels par mois, gratuits mais inutiles au repos)
est remplacée par des **réveils programmés seulement quand il y a quelque chose à faire**. Rien ne change pour les visiteurs ni dans les gestes de l'admin.

## Relevé
- Aujourd'hui, **seul** appel régulier du serveur : la tâche Cloud Scheduler `publication-jeu` (`* * * * *`, créée par `installer-gcp.sh --publication-jeu`).
  Aucun workflow GitHub programmé, aucun minuteur dans le serveur ; sans visiteur, le serveur dort.
- Le traitement d'un passage (`echeance()`) est **idempotent** : suivre la liaison, envoyer ce qui est dû (verrou SQL), suivre les exécutions, retenir le site.
  Un réveil en trop ne fait donc rien ; un réveil manqué est rattrapé au suivant.
- Route `POST /api/tache/publication-jeu` : jeton OIDC de Google vérifié (`oidc.js`) ; un jeton émis par Cloud Tasks a la même forme que celui de Cloud
  Scheduler (émetteur Google, audience choisie, compte de service) : **la route et sa vérification ne changent pas**.
- Cloud Run (processeur facturé pendant les requêtes) : le serveur peut créer un réveil pendant une requête, par l'API REST de Cloud Tasks, avec le jeton
  d'accès du compte `serveur-site` lu sur le serveur de métadonnées de Google (aucune dépendance, aucune clé).

## Plan
**B — Serveur**
1. **Réveils** (`serveur/src/reveils.js`) : création d'une tâche Cloud Tasks (file `publication-jeu`, europe-west3) qui appellera la route de la tâche à
   l'heure dite, avec un jeton OIDC du compte `planificateur-site`. Nom de tâche fixé par la minute visée : deux demandes pour la même minute n'en créent
   qu'une. Le prochain réveil est noté en base (migration `006`) pour ne pas recréer la même tâche à chaque lecture de l'admin. **Jamais de suppression** :
   un réveil devenu inutile (sortie annulée ou déplacée) s'exécute et ne fait rien.
2. **Quand se réveiller** (calculé après chaque planification, essai, annulation, réglage de l'accueil, lecture de la rubrique et à la fin de chaque réveil) :
   - **aucune sortie ni essai en cours → aucun réveil** (le serveur dort) ;
   - sortie planifiée, pas encore envoyée → à **H − 30** ; si H − 30 est à plus de 24 h, **veille quotidienne** (question 1) ;
   - demande envoyée ou en cours (sortie ou essai), envoi incertain, site à retenir → **toutes les minutes**, jusqu'à la fin de l'exécution ;
   - accueil reprogrammé depuis l'admin → la sortie liée suit tout de suite (comme aujourd'hui) et son réveil est reprogrammé.
   Ordre de grandeur : **~30 à 50 appels par sortie** au lieu de ~20 000 sur deux semaines.
3. Sans file configurée (tests, avant le script) : rien n'est programmé, l'admin affiche « réveils non configurés » ; la route de la tâche reste utilisable.
4. **Script** `installer-gcp.sh --publication-jeu` : active Cloud Tasks, crée la file `publication-jeu` (europe-west3 ; 3 essais, délai de 30 s), donne à
   `serveur-site` **seulement** le droit d'ajouter des tâches à cette file et d'émettre le jeton du compte `planificateur-site` (qui reste sans aucun rôle),
   passe l'adresse de la file au serveur, puis **supprime la tâche Cloud Scheduler** `publication-jeu` si elle existe (déjà installée ou non : même ligne).
5. Tests (horloge simulée, Cloud Tasks et serveur de métadonnées simulés) : aucun réveil au repos ; H − 30 après planification ; veille quotidienne ;
   réveil reprogrammé quand l'accueil change ; chaîne d'une minute après l'envoi puis arrêt ; essai ; envoi incertain ; protection du site ; même minute
   demandée deux fois → une seule tâche ; file absente ; aucun jeton dans les réponses ni le journal.

**C — Admin** : « Prochain réveil du serveur : … » dans la rubrique Jeu (ou « aucun : rien de planifié ») ; alerte si les réveils ne sont pas configurés.
Vérification de bout en bout complétée sur le banc (réveils simulés).

**D — Bilan**, fiche, `Docs/ref/serveur.md`, `CLAUDE.md`, gestes du propriétaire mis à jour ; fusion comme le prévoit `CLAUDE.md`.

## Coût
Cloud Tasks : 1 million d'opérations gratuites par mois (ici, quelques dizaines par sortie). Cloud Scheduler : plus utilisé. Cloud Run, Turso, journaux :
quelques dizaines d'appels par sortie au lieu de 1 440 par jour.

## Gestes du propriétaire (après la fusion)
Recoller la même ligne dans Cloud Shell : `bash <(curl -fsSL https://raw.githubusercontent.com/Nowyyy/Z-Survival-Website/main/serveur/deploiement/installer-gcp.sh) --publication-jeu`
(Entrée seule pour garder le jeton s'il est déjà rangé). Si vous ne l'avez pas encore lancée : même ligne, une seule fois, jeton compris.

## Questions
1. Pendant qu'une sortie est planifiée à plus de 24 h : **une veille par jour** (proposé : rattrape une programmation de l'accueil changée directement sur
   GitHub ou un réveil perdu, ~14 appels sur deux semaines), ou **rien du tout avant H − 30** ?
2. Région de la file : **europe-west3** (Francfort, comme le reste) ; si Google ne la propose pas pour Cloud Tasks, **europe-west1** (Belgique) ?

#!/usr/bin/env bash
# ============================================================================
# Installation Google Cloud du serveur du site Z-Survival (lot 3a, jeton GitHub des images : lot 3b, webhook Discord : lot 3c)
# ============================================================================
# À lancer dans Cloud Shell (icône >_ en haut de la console Google Cloud),
# en collant CETTE LIGNE (pas le contenu du fichier : voir serveur/LISEZMOI.md) :
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/Nowyyy/Z-Survival-Website/main/serveur/deploiement/installer-gcp.sh)
#
# Pour ranger SEULEMENT le jeton GitHub des images (lot 3b), sans toucher au reste, ajouter « --jeton-github » :
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/Nowyyy/Z-Survival-Website/main/serveur/deploiement/installer-gcp.sh) --jeton-github
#
# Pour ranger SEULEMENT l'adresse du webhook Discord des actualités (lot 3c : annonce de chaque article publié), ajouter « --discord » :
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/Nowyyy/Z-Survival-Website/main/serveur/deploiement/installer-gcp.sh) --discord
#
# Pour la publication du jeu planifiée depuis l'admin (lot publication-jeu, Docs/ref/publication-jeu.md), ajouter « --publication-jeu » :
# range le jeton GitHub du JEU (dépôt Nowyyy/Z-Survival), le donne au serveur, et crée la file Cloud Tasks « publication-jeu » dans laquelle
# le serveur programme ses réveils ponctuels (lot publication-jeu-4 : aucun appel quand rien n'est planifié ; jeton OIDC du compte
# « planificateur-site », sans aucun droit) ; supprime l'ancienne tâche Cloud Scheduler (un appel par minute) si elle existe :
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/Nowyyy/Z-Survival-Website/main/serveur/deploiement/installer-gcp.sh) --publication-jeu
#
# Ce que fait le script (relançable sans casse : chaque étape regarde d'abord ce qui existe) :
#   1. vérifie le projet (z-survival-website) ;
#   2. active les API nécessaires ;
#   3. crée le dépôt d'images Artifact Registry (europe-west3), qui ne garde que les 3 dernières images ;
#   4. crée deux comptes de service : « serveur-site » (le serveur : lecture de ses secrets, rien d'autre)
#      et « deploiement-github » (GitHub : envoyer une image et déployer le service, rien d'autre) ;
#   5. relie GitHub à Google Cloud SANS CLÉ (fédération d'identité), seulement pour le dépôt
#      Nowyyy/Z-Survival-Website et la branche main ;
#   6. vous DEMANDE les valeurs secrètes (saisie masquée) et calcule l'empreinte du mot de passe ici ;
#      génère lui-même la clé de session ; demande le jeton GitHub des images des articles (facultatif) ;
#   7. range ces valeurs dans Secret Manager ;
#   8. affiche les 4 valeurs NON secrètes à recopier dans GitHub (onglet Variables).
#
# Les secrets ne sont jamais affichés, jamais écrits sur le disque, jamais dans l'historique :
# ils passent du clavier à Secret Manager par un tube (printf | gcloud … --data-file=-).
# Le mot de passe en clair n'est jamais stocké : seule son empreinte PBKDF2-SHA256 l'est.
# ============================================================================

main() {
  set -Eeuo pipefail
  # --jeton-github : ne ranger QUE le jeton GitHub des images (le reste n'est ni vérifié ni modifié).
  # --discord : ne ranger QUE l'adresse du webhook Discord des actualités (lot 3c).
  # --publication-jeu : ne ranger QUE le jeton GitHub du jeu et créer la tâche planifiée (lot publication-jeu).
  local JETON_SEUL=0 DISCORD_SEUL=0 JEU_SEUL=0
  case "${1:-}" in
    --jeton-github) JETON_SEUL=1 ;;
    --discord) DISCORD_SEUL=1 ;;
    --publication-jeu) JEU_SEUL=1 ;;
    "") ;;
    *) echo "✖ Option inconnue : $1 (options possibles : --jeton-github, --discord, --publication-jeu)" >&2; exit 1 ;;
  esac
  set +o history 2>/dev/null || true
  umask 077
  # gcloud ne pose JAMAIS de question (une question cachée par « >/dev/null 2>&1 » bloquait le script) :
  # sans réponse possible, il prend la réponse par défaut ou s'arrête avec un message visible.
  export CLOUDSDK_CORE_DISABLE_PROMPTS=1

  # --- Réglages (non secrets) ------------------------------------------------
  local PROJET_ATTENDU="${PROJET:-z-survival-website}"
  local REGION="europe-west3"
  local DEPOT_GITHUB="Nowyyy/Z-Survival-Website"
  local BRANCHE="main"
  local DEPOT_IMAGES="serveur"
  local SERVICE="z-survival-serveur"
  local SA_SERVEUR="serveur-site"
  local SA_DEPLOIEMENT="deploiement-github"
  local POOL="github"
  local FOURNISSEUR="github-oidc"
  # Noms des secrets dans Secret Manager (les mêmes que dans .github/workflows/serveur.yml).
  local S_URL="turso-url" S_JETON="turso-jeton" S_ID="admin-identifiant" S_EMPREINTE="admin-empreinte" S_CLE="cle-session"
  # Lot 3b : jeton GitHub des images des articles (facultatif ; sans lui, seul l'envoi d'images est refusé).
  local S_GITHUB="github-jeton-images"
  # Lot 3c : adresse du webhook Discord du salon des actualités (facultatif ; sans elle, pas d'annonce).
  local S_DISCORD="discord-webhook-actus"
  # Lot publication-jeu : jeton GitHub du dépôt du jeu (facultatif ; sans lui, la rubrique « Jeu » de l'admin affiche « jeton absent »),
  # tâche Cloud Scheduler et son compte de service (aucun rôle : il ne sert qu'à signer l'appel, vérifié par le serveur).
  local S_JEU="github-jeton-jeu" DEPOT_JEU="Nowyyy/Z-Survival" TACHE="publication-jeu" SA_TACHE="planificateur-site" FILE_REVEILS_NOM="publication-jeu"
  local IMAGE_ATTENTE="us-docker.pkg.dev/cloudrun/container/hello"

  local ETAPE="démarrage"
  trap 'echo; echo "✖ Arrêt pendant : ${ETAPE}. Rien de grave : corrigez si besoin, puis relancez la même ligne." >&2' ERR
  trap 'unset turso_url turso_jeton identifiant mdp1 mdp2 jeton_github webhook jeton_jeu 2>/dev/null || true' EXIT

  titre() { printf '\n\033[1m== %s ==\033[0m\n' "$1"; ETAPE="$1"; }
  info() { printf '   %s\n' "$1"; }
  fait() { printf '   ✔ %s\n' "$1"; }
  # Question oui/non. $2 = réponse par défaut (o ou n).
  oui_non() {
    local reponse
    while true; do
      if [[ "$2" == "o" ]]; then printf '%s (O/n) ' "$1" >/dev/tty; else printf '%s (o/N) ' "$1" >/dev/tty; fi
      IFS= read -r reponse </dev/tty || reponse=""
      reponse="${reponse:-$2}"
      case "$reponse" in [oOyY]*) return 0 ;; [nN]*) return 1 ;; esac
    done
  }
  # Saisie masquée dans la variable nommée $1 (rien n'est affiché ni gardé ailleurs).
  lire_masque() {
    printf '%s' "$2" >/dev/tty
    IFS= read -r -s "$1" </dev/tty
    printf '\n' >/dev/tty
  }
  # Vrai si la ressource existe. Commande silencieuse, sans clavier, coupée au bout de 60 s.
  existe() {
    timeout 60 "$@" >/dev/null 2>&1 </dev/null
  }
  # Valeur lue sans bruit (vide si absente), sans clavier, coupée au bout de 60 s.
  lire() {
    timeout 60 "$@" 2>/dev/null </dev/null || true
  }
  # Attend qu'une API tout juste activée réponde (cela peut prendre une à deux minutes chez Google).
  attendre_api() {
    local nom="$1" n
    shift
    for n in $(seq 1 18); do
      if existe "$@"; then return 0; fi
      info "… ${nom} pas encore prête, nouvel essai dans 10 s ($n/18)"
      sleep 10
    done
    echo "✖ ${nom} ne répond toujours pas après 3 minutes. Attendez quelques minutes, puis relancez la même ligne." >&2
    exit 1
  }
  # Nouvel essai (les droits d'un compte tout juste créé mettent parfois quelques secondes à arriver).
  reessayer() {
    local n
    for n in 1 2 3 4 5 6; do
      # Messages d'erreur masqués pendant les essais (souvent « n'existe pas » : le compte vient d'être créé) ;
      # le dernier essai, plus bas, les affiche.
      if "$@" 2>/dev/null; then return 0; fi
      info "… nouvel essai dans 10 s ($n/6)"
      sleep 10
    done
    "$@"
  }

  # --- 1. Projet ---------------------------------------------------------------
  titre "1. Projet Google Cloud"
  local projet compte
  projet="$(lire gcloud config get-value project)"
  compte="$(lire gcloud config get-value account)"
  info "Compte connecté : ${compte:-aucun}"
  if [[ -z "$compte" ]]; then
    echo "✖ Aucun compte connecté. Dans Cloud Shell, cela ne devrait pas arriver : rechargez la page." >&2
    exit 1
  fi
  if [[ "$projet" != "$PROJET_ATTENDU" ]]; then
    info "Projet actuel : ${projet:-aucun}. Projet attendu : ${PROJET_ATTENDU}."
    if existe gcloud projects describe "$PROJET_ATTENDU" && oui_non "   Utiliser le projet ${PROJET_ATTENDU} ?" o; then
      gcloud config set project "$PROJET_ATTENDU" >/dev/null 2>&1
      projet="$PROJET_ATTENDU"
    else
      echo "✖ Projet ${PROJET_ATTENDU} introuvable ou refusé. Choisissez-le en haut de la console, puis relancez." >&2
      exit 1
    fi
  fi
  local NUMERO
  NUMERO="$(gcloud projects describe "$projet" --format='value(projectNumber)')"
  local EMAIL_SERVEUR="${SA_SERVEUR}@${projet}.iam.gserviceaccount.com"
  local EMAIL_DEPLOIEMENT="${SA_DEPLOIEMENT}@${projet}.iam.gserviceaccount.com"
  fait "Projet : ${projet} (numéro ${NUMERO})"

  # Fonctions des secrets (utilisées par l'étape 6 et par le mode --jeton-github).
  a_une_valeur() {
    [[ -n "$(lire gcloud secrets versions list "$1" --filter='state=ENABLED' --limit=1 --format='value(name)')" ]]
  }
  # Ajoute une version au secret $1 avec la valeur lue sur l'entrée standard, puis détruit les anciennes
  # (une seule version utile : moins de risque, et Secret Manager facture chaque version gardée).
  ranger() {
    local nom="$1" derniere v
    if ! existe gcloud secrets describe "$nom"; then
      gcloud secrets create "$nom" --replication-policy=user-managed --locations="$REGION" \
        --labels=application=z-survival-serveur --quiet >/dev/null
    fi
    gcloud secrets versions add "$nom" --data-file=- --quiet >/dev/null
    derniere="$(gcloud secrets versions list "$nom" --filter='state=ENABLED' --sort-by='~createTime' --limit=1 --format='value(name.basename())')"
    for v in $(gcloud secrets versions list "$nom" --filter='state=ENABLED OR state=DISABLED' --format='value(name.basename())'); do
      if [[ "$v" != "$derniere" ]]; then gcloud secrets versions destroy "$v" --secret="$nom" --quiet >/dev/null; fi
    done
    fait "Secret « ${nom} » rangé (version ${derniere})"
  }
  # Demande le jeton GitHub des images (saisie masquée), le contrôle, le range. Retour 1 si la personne remet à plus tard.
  demander_jeton_github() {
    local jeton_github="" code
    info "Jeton GitHub « fine-grained » (Settings → Developer settings → Fine-grained tokens) : dépôt ${DEPOT_GITHUB} SEULEMENT,"
    info "permission « Contents » en lecture et écriture, expiration d'un an. Il commence par github_pat_. Mode d'emploi : Docs/ref/admin.md."
    while true; do
      lire_masque jeton_github "   Jeton GitHub des images (Entrée seule = plus tard) : "
      jeton_github="$(printf '%s' "$jeton_github" | tr -d '[:space:]')"
      if [[ -z "$jeton_github" ]]; then info "Jeton remis à plus tard : l'envoi d'images restera refusé, tout le reste fonctionne."; return 1; fi
      if [[ ! "$jeton_github" =~ ^(github_pat_[A-Za-z0-9_]{40,}|ghp_[A-Za-z0-9]{30,})$ ]]; then
        info "Jeton non reconnu : un jeton « fine-grained » commence par github_pat_ (copiez-le en entier). Réessayez."
        continue
      fi
      # Contrôle : le jeton donne-t-il accès au dépôt ? (le jeton passe par l'entrée standard de curl, jamais en argument)
      code="$(printf 'Authorization: Bearer %s\n' "$jeton_github" | curl -s -o /dev/null -w '%{http_code}' --max-time 20 -H @- \
        -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/${DEPOT_GITHUB}" 2>/dev/null || true)"
      if [[ "$code" == "200" ]]; then
        fait "Jeton accepté par GitHub pour ${DEPOT_GITHUB} (le droit d'écriture sera utilisé au premier envoi d'image)"
        break
      fi
      info "GitHub refuse ce jeton pour ${DEPOT_GITHUB} (code ${code:-aucun}) : expiré, ou dépôt non choisi dans « Repository access » ?"
      if oui_non "   Le ranger quand même ?" n; then break; fi
    done
    printf '%s' "$jeton_github" | ranger "$S_GITHUB"
    unset jeton_github
    return 0
  }
  # Donne le jeton GitHub au service Cloud Run (variable GITHUB_JETON_IMAGES, version « latest »). Crée une nouvelle révision.
  brancher_jeton_github() {
    reessayer gcloud secrets add-iam-policy-binding "$S_GITHUB" --member="serviceAccount:${EMAIL_SERVEUR}" \
      --role="roles/secretmanager.secretAccessor" --quiet >/dev/null
    if existe gcloud run services describe "$SERVICE" --region="$REGION"; then
      gcloud run services update "$SERVICE" --region="$REGION" \
        --update-secrets="GITHUB_JETON_IMAGES=${S_GITHUB}:latest" --quiet >/dev/null
      fait "Jeton GitHub donné au serveur (nouvelle révision lancée : il le lit au démarrage)"
    else
      info "Service Cloud Run pas encore créé : relancez ce script sans option pour l'installation complète."
    fi
  }

  # Demande l'adresse du webhook Discord (saisie masquée), la contrôle auprès de Discord (sans rien poster), propose un message
  # d'essai, la range. Retour 1 si la personne remet à plus tard. L'adresse passe à curl par son entrée standard (-K -), jamais
  # en argument : elle n'apparaît ni dans la liste des processus ni dans l'historique.
  demander_webhook_discord() {
    local webhook="" code
    info "Discord → votre serveur → Paramètres du serveur → Intégrations → Webhooks → Nouveau webhook → choisir le salon des"
    info "actualités → « Copier l'URL du webhook ». Elle commence par https://discord.com/api/webhooks/. Mode d'emploi : Docs/ref/admin.md."
    while true; do
      lire_masque webhook "   Adresse du webhook Discord (Entrée seule = plus tard) : "
      webhook="$(printf '%s' "$webhook" | tr -d '[:space:]')"
      if [[ -z "$webhook" ]]; then info "Webhook remis à plus tard : les articles publiés ne seront pas annoncés sur Discord."; return 1; fi
      if [[ ! "$webhook" =~ ^https://(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)/api/webhooks/[0-9]{5,25}/[A-Za-z0-9_-]{20,200}$ ]]; then
        info "Adresse non reconnue : copiez-la en entier depuis Discord (https://discord.com/api/webhooks/…). Réessayez."
        continue
      fi
      code="$(printf 'url = "%s"\n' "$webhook" | curl -s -o /dev/null -w '%{http_code}' --max-time 20 -K - 2>/dev/null || true)"
      if [[ "$code" == "200" ]]; then
        fait "Webhook accepté par Discord"
        if oui_non "   Envoyer un message d'essai dans le salon ?" o; then
          code="$(printf 'url = "%s?wait=true"\nheader = "Content-Type: application/json"\ndata = "{\\"username\\":\\"Z-Survival\\",\\"content\\":\\"Essai : les actualités publiées sur zsurvival-game.com seront annoncées ici.\\",\\"allowed_mentions\\":{\\"parse\\":[]}}"\n' "$webhook" \
            | curl -s -o /dev/null -w '%{http_code}' --max-time 20 -K - 2>/dev/null || true)"
          if [[ "$code" == "200" ]]; then fait "Message d'essai envoyé : regardez le salon"; else info "Message d'essai refusé (code ${code:-aucun})."; fi
        fi
        break
      fi
      info "Discord refuse cette adresse (code ${code:-aucun}) : webhook supprimé, ou adresse incomplète ?"
      if oui_non "   La ranger quand même ?" n; then break; fi
    done
    printf '%s' "$webhook" | ranger "$S_DISCORD"
    unset webhook
    return 0
  }
  # Donne l'adresse du webhook au service Cloud Run (variable DISCORD_WEBHOOK_ACTUS, version « latest »). Crée une nouvelle révision.
  brancher_webhook_discord() {
    reessayer gcloud secrets add-iam-policy-binding "$S_DISCORD" --member="serviceAccount:${EMAIL_SERVEUR}" \
      --role="roles/secretmanager.secretAccessor" --quiet >/dev/null
    if existe gcloud run services describe "$SERVICE" --region="$REGION"; then
      gcloud run services update "$SERVICE" --region="$REGION" \
        --update-secrets="DISCORD_WEBHOOK_ACTUS=${S_DISCORD}:latest" --quiet >/dev/null
      fait "Webhook Discord donné au serveur (nouvelle révision lancée : il le lit au démarrage)"
    else
      info "Service Cloud Run pas encore créé : relancez ce script sans option pour l'installation complète."
    fi
  }

  # --- Publication du jeu (lot publication-jeu) ----------------------------------------------------------------------
  # Demande le jeton GitHub du jeu (saisie masquée), le contrôle auprès de GitHub, le range. Retour 1 si la personne remet à plus tard.
  demander_jeton_jeu() {
    local jeton_jeu="" code
    info "Jeton GitHub « fine-grained » : dépôt ${DEPOT_JEU} SEULEMENT ; permissions Contents (lecture et écriture), Actions (lecture et"
    info "écriture), Pull requests (lecture), Metadata (lecture, automatique). Il commence par github_pat_. Pas à pas : Docs/ref/publication-jeu.md."
    while true; do
      lire_masque jeton_jeu "   Jeton GitHub du jeu (Entrée seule = plus tard) : "
      jeton_jeu="$(printf '%s' "$jeton_jeu" | tr -d '[:space:]')"
      if [[ -z "$jeton_jeu" ]]; then info "Jeton remis à plus tard : la rubrique « Jeu » de l'admin affichera « jeton absent »."; return 1; fi
      if [[ ! "$jeton_jeu" =~ ^github_pat_[A-Za-z0-9_]{40,}$ ]]; then
        info "Jeton non reconnu : un jeton « fine-grained » commence par github_pat_ (copiez-le en entier). Réessayez."
        continue
      fi
      # Contrôles (le jeton passe par l'entrée standard de curl, jamais en argument) : accès au dépôt, puis lecture des exécutions (Actions).
      code="$(printf 'Authorization: Bearer %s\n' "$jeton_jeu" | curl -s -o /dev/null -w '%{http_code}' --max-time 20 -H @- \
        -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/${DEPOT_JEU}" 2>/dev/null || true)"
      if [[ "$code" == "200" ]]; then
        code="$(printf 'Authorization: Bearer %s\n' "$jeton_jeu" | curl -s -o /dev/null -w '%{http_code}' --max-time 20 -H @- \
          -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/${DEPOT_JEU}/actions/runs?per_page=1" 2>/dev/null || true)"
        if [[ "$code" == "200" ]]; then fait "Jeton accepté par GitHub pour ${DEPOT_JEU} (dépôt et exécutions lisibles)"; break; fi
        info "Le jeton ouvre ${DEPOT_JEU} mais pas ses exécutions (code ${code:-aucun}) : permission « Actions » oubliée ?"
      else
        info "GitHub refuse ce jeton pour ${DEPOT_JEU} (code ${code:-aucun}) : expiré, ou dépôt non choisi dans « Repository access » ?"
      fi
      if oui_non "   Le ranger quand même ?" n; then break; fi
    done
    printf '%s' "$jeton_jeu" | ranger "$S_JEU"
    unset jeton_jeu
    return 0
  }
  # Réveils ponctuels (lot publication-jeu-4) : crée la file Cloud Tasks « publication-jeu » (europe-west3, sinon europe-west1) et le compte
  # planificateur-site (aucun rôle : il ne sert qu'à signer l'appel), donne au compte du serveur SEULEMENT le droit d'ajouter des tâches à cette
  # file et d'émettre le jeton de planificateur-site, passe au serveur l'adresse de la file, le jeton du jeu (GITHUB_JETON_JEU) et l'audience
  # attendue (TACHE_AUDIENCE), supprime l'ancienne tâche Cloud Scheduler (un appel par minute, lot publication-jeu) si elle existe, puis essaie.
  brancher_publication_jeu() {
    local avec_jeton="$1" adresse email_tache="${SA_TACHE}@${projet}.iam.gserviceaccount.com" options region_file="" nom code r
    if ! existe gcloud run services describe "$SERVICE" --region="$REGION"; then
      info "Service Cloud Run pas encore créé : relancez ce script sans option pour l'installation complète."; return 0
    fi
    adresse="$(gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)')"

    titre "Réveils ponctuels du serveur (Cloud Tasks : aucun appel quand rien n'est planifié)"
    gcloud services enable cloudtasks.googleapis.com --quiet >/dev/null
    attendre_api "Cloud Tasks" gcloud tasks queues list --location="$REGION" --limit=1
    if ! existe gcloud iam service-accounts describe "$email_tache"; then
      gcloud iam service-accounts create "$SA_TACHE" --display-name="Réveils publication-jeu (signe l'appel, aucun droit)" --quiet >/dev/null
      fait "Compte « ${SA_TACHE} » créé (aucun rôle)"
    fi
    local reglages=(--max-attempts=3 --min-backoff=10s --max-backoff=60s --max-dispatches-per-second=1 --max-concurrent-dispatches=2)
    for r in "$REGION" europe-west1; do
      if existe gcloud tasks queues describe "$FILE_REVEILS_NOM" --location="$r"; then
        gcloud tasks queues update "$FILE_REVEILS_NOM" --location="$r" "${reglages[@]}" --quiet >/dev/null
        region_file="$r"; break
      fi
    done
    if [[ -z "$region_file" ]]; then
      for r in "$REGION" europe-west1; do
        if gcloud tasks queues create "$FILE_REVEILS_NOM" --location="$r" "${reglages[@]}" --quiet >/dev/null 2>&1; then region_file="$r"; break; fi
        info "File Cloud Tasks impossible à créer en ${r}, essai suivant…"
      done
    fi
    if [[ -z "$region_file" ]]; then
      echo "✖ Impossible de créer la file Cloud Tasks (europe-west3 ni europe-west1). Relancez dans quelques minutes ; sinon, me prévenir." >&2
      return 1
    fi
    fait "File « ${FILE_REVEILS_NOM} » prête (${region_file}) : 3 essais au plus par réveil"
    reessayer gcloud tasks queues add-iam-policy-binding "$FILE_REVEILS_NOM" --location="$region_file" \
      --member="serviceAccount:${EMAIL_SERVEUR}" --role="roles/cloudtasks.enqueuer" --quiet >/dev/null
    reessayer gcloud iam service-accounts add-iam-policy-binding "$email_tache" \
      --member="serviceAccount:${EMAIL_SERVEUR}" --role="roles/iam.serviceAccountUser" --quiet >/dev/null
    fait "Le serveur peut seulement ajouter des réveils à cette file (signés par « ${SA_TACHE} »)"

    options=(--update-env-vars="TACHE_AUDIENCE=${adresse},TACHE_COMPTE=${email_tache},FILE_REVEILS=projects/${projet}/locations/${region_file}/queues/${FILE_REVEILS_NOM}")
    if [[ "$avec_jeton" == 1 ]]; then
      reessayer gcloud secrets add-iam-policy-binding "$S_JEU" --member="serviceAccount:${EMAIL_SERVEUR}" \
        --role="roles/secretmanager.secretAccessor" --quiet >/dev/null
      options+=(--update-secrets="GITHUB_JETON_JEU=${S_JEU}:latest")
    fi
    gcloud run services update "$SERVICE" --region="$REGION" "${options[@]}" --quiet >/dev/null
    if [[ "$avec_jeton" == 1 ]]; then fait "Jeton du jeu et file des réveils donnés au serveur (nouvelle révision lancée)"
    else info "Pas de jeton du jeu : la rubrique « Jeu » affichera « jeton absent » (relancez cette ligne avec le jeton)."; fi

    # Ancienne tâche Cloud Scheduler (lot publication-jeu, un appel par minute) : supprimée si elle existe.
    if existe gcloud scheduler jobs describe "$TACHE" --location="$REGION"; then
      gcloud scheduler jobs delete "$TACHE" --location="$REGION" --quiet >/dev/null
      fait "Ancienne tâche Cloud Scheduler « ${TACHE} » (un appel par minute) supprimée"
    fi

    # Essai : un réveil tout de suite, puis lecture de la RÉPONSE DU SERVEUR dans ses journaux (lot publication-jeu-5 : l'état de la tâche dans la
    # file n'est pas fiable pour cela — une tâche disparaît aussi bien après un succès qu'après ses 3 essais manqués, et son code se lit trop tôt).
    # L'ancienne tâche Cloud Scheduler est déjà supprimée : tout appel de la route après « debut » vient de ce réveil d'essai.
    info "Essai d'un réveil (une fois, tout de suite ; jusqu'à 2 minutes pour lire la réponse du serveur)…"
    sleep 20 # la nouvelle révision du serveur démarre
    local debut statuts raison filtre
    debut="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    nom="$(gcloud tasks create-http-task --queue="$FILE_REVEILS_NOM" --location="$region_file" --url="${adresse}/api/tache/publication-jeu" \
      --method=POST --oidc-service-account-email="$email_tache" --oidc-token-audience="$adresse" --format='value(name)' --quiet 2>/dev/null || true)"
    if [[ -z "$nom" ]]; then
      info "Le réveil d'essai n'a pas pu être créé (droits sur la file ?) : relancez la même ligne dans quelques minutes ; sinon, me prévenir."
      return 0
    fi
    filtre="resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${SERVICE}\" AND jsonPayload.chemin=\"/api/tache/publication-jeu\" AND timestamp>=\"${debut}\""
    statuts=""
    for _ in $(seq 1 12); do
      sleep 10
      statuts="$(lire gcloud logging read "$filtre" --freshness=1h --limit=5 --format='value(jsonPayload.statut)' | tr '\n' ' ')"
      if [[ "$statuts" == *200* ]]; then break; fi
    done
    if [[ "$statuts" == *200* ]]; then
      fait "Le réveil d'essai a joint le serveur (réponse 200) : les réveils fonctionnent"
    elif [[ "$statuts" == *401* ]]; then
      raison="$(lire gcloud logging read "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${SERVICE}\" AND jsonPayload.message=\"Tâche publication-jeu : appel refusé\" AND timestamp>=\"${debut}\"" \
        --freshness=1h --limit=1 --format='value(jsonPayload.raison)')"
      info "Le serveur a refusé le jeton du réveil d'essai (401${raison:+ : ${raison}}) : me prévenir avec ce message."
    elif [[ -n "${statuts// /}" ]]; then
      info "Le serveur a répondu au réveil d'essai par une erreur (${statuts% }) : relancez la même ligne dans quelques minutes ; sinon, me prévenir."
    else
      info "Aucune réponse du serveur au réveil d'essai dans les journaux après 2 minutes : relancez la même ligne dans quelques minutes ; sinon, me prévenir."
    fi
  }

  if [[ "$JEU_SEUL" == 1 ]]; then
    titre "Jeton GitHub du jeu (saisie masquée : rien ne s'affiche quand vous collez, c'est normal)"
    local avec=0
    if a_une_valeur "$S_JEU"; then info "Un jeton du jeu est déjà rangé : Entrée seule le garde, un nouveau le remplace."; fi
    if demander_jeton_jeu; then avec=1; elif a_une_valeur "$S_JEU"; then avec=1; fi
    brancher_publication_jeu "$avec"
    titre "Terminé"
    info "Admin → menu « Jeu » : « Récupérer la version prête », essai à blanc, puis planification. Le serveur ne se réveille que pour une sortie."
    info "Pensez à noter l'expiration du jeton du jeu dans votre agenda."
    ETAPE="fin"
    return 0
  fi

  if [[ "$DISCORD_SEUL" == 1 ]]; then
    titre "Webhook Discord des actualités (saisie masquée : rien ne s'affiche quand vous collez, c'est normal)"
    if a_une_valeur "$S_DISCORD"; then info "Une adresse est déjà rangée : la nouvelle va la remplacer."; fi
    if demander_webhook_discord; then
      brancher_webhook_discord
      titre "Terminé"
      info "Chaque article publié pour la première fois sera annoncé dans le salon (une seule fois par article)."
      info "Pour arrêter les annonces : supprimez le webhook dans Discord (Intégrations → Webhooks)."
    fi
    ETAPE="fin"
    return 0
  fi

  if [[ "$JETON_SEUL" == 1 ]]; then
    titre "Jeton GitHub des images des articles (saisie masquée : rien ne s'affiche quand vous tapez, c'est normal)"
    if a_une_valeur "$S_GITHUB"; then info "Un jeton est déjà rangé : le nouveau va le remplacer."; fi
    if demander_jeton_github; then
      brancher_jeton_github
      titre "Terminé"
      info "Le serveur peut maintenant enregistrer les images des articles dans le dépôt."
      info "Pour finir : GitHub → onglet « Actions » → workflow « serveur » → « Run workflow » (branche main)."
      info "Pensez à noter le renouvellement du jeton dans votre agenda (11 mois)."
    fi
    ETAPE="fin"
    return 0
  fi

  # --- 2. API ------------------------------------------------------------------
  titre "2. Activation des API (une à deux minutes la première fois)"
  # Cloud Resource Manager : nécessaire pour donner un rôle au niveau du projet.
  # Pas de Cloud Build : l'image est construite par GitHub Actions.
  gcloud services enable \
    run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
    iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com \
    cloudresourcemanager.googleapis.com --quiet
  attendre_api "Artifact Registry" gcloud artifacts repositories list --location="$REGION" --limit=1
  attendre_api "Secret Manager" gcloud secrets list --limit=1
  attendre_api "Cloud Run" gcloud run services list --region="$REGION" --limit=1
  fait "API actives"

  # --- 3. Artifact Registry ---------------------------------------------------
  titre "3. Dépôt d'images Artifact Registry (${REGION})"
  if existe gcloud artifacts repositories describe "$DEPOT_IMAGES" --location="$REGION"; then
    fait "Dépôt « ${DEPOT_IMAGES} » déjà là"
  else
    gcloud artifacts repositories create "$DEPOT_IMAGES" --repository-format=docker --location="$REGION" \
      --description="Images du serveur du site Z-Survival" --quiet
    fait "Dépôt « ${DEPOT_IMAGES} » créé"
  fi
  local politique
  politique="$(mktemp)"
  cat >"$politique" <<'JSON'
[
  { "name": "garder-les-3-dernieres", "action": { "type": "Keep" }, "mostRecentVersions": { "keepCount": 3 } },
  { "name": "supprimer-les-autres", "action": { "type": "Delete" }, "condition": { "tagState": "any" } }
]
JSON
  gcloud artifacts repositories set-cleanup-policies "$DEPOT_IMAGES" --location="$REGION" --policy="$politique" --quiet >/dev/null
  rm -f "$politique"
  fait "Règle de nettoyage : seules les 3 dernières images sont gardées (nettoyage automatique, environ une fois par jour)"

  # --- 4. Comptes de service ---------------------------------------------------
  titre "4. Comptes de service"
  local sa
  for sa in "$SA_SERVEUR:Serveur du site Z-Survival (lecture de ses secrets)" "$SA_DEPLOIEMENT:Déploiement depuis GitHub Actions"; do
    if existe gcloud iam service-accounts describe "${sa%%:*}@${projet}.iam.gserviceaccount.com"; then
      fait "Compte « ${sa%%:*} » déjà là"
    else
      gcloud iam service-accounts create "${sa%%:*}" --display-name="${sa#*:}" --quiet
      fait "Compte « ${sa%%:*} » créé"
    fi
  done
  # Déploiement : déployer le service Cloud Run (sans pouvoir changer qui y a accès)…
  reessayer gcloud projects add-iam-policy-binding "$projet" --member="serviceAccount:${EMAIL_DEPLOIEMENT}" \
    --role="roles/run.developer" --condition=None --quiet >/dev/null
  # … envoyer des images dans CE dépôt seulement…
  reessayer gcloud artifacts repositories add-iam-policy-binding "$DEPOT_IMAGES" --location="$REGION" \
    --member="serviceAccount:${EMAIL_DEPLOIEMENT}" --role="roles/artifactregistry.writer" --quiet >/dev/null
  # … et faire tourner le service sous le compte du serveur (et aucun autre).
  reessayer gcloud iam service-accounts add-iam-policy-binding "$EMAIL_SERVEUR" \
    --member="serviceAccount:${EMAIL_DEPLOIEMENT}" --role="roles/iam.serviceAccountUser" --quiet >/dev/null
  fait "Droits du déploiement : Cloud Run (déployer), dépôt « ${DEPOT_IMAGES} » (écrire), compte du serveur (utiliser)"
  info "Le compte du serveur n'a aucun droit sur le projet : seulement la lecture de ses secrets (étape 7)."

  # --- 5. Fédération d'identité GitHub → Google Cloud (sans clé) ---------------
  titre "5. Liaison GitHub ↔ Google Cloud sans clé"
  local etat
  etat="$(lire gcloud iam workload-identity-pools describe "$POOL" --location=global --format='value(state)')"
  if [[ -z "$etat" ]]; then
    gcloud iam workload-identity-pools create "$POOL" --location=global --display-name="GitHub Actions" --quiet
    fait "Groupe d'identités « ${POOL} » créé"
  elif [[ "$etat" == "DELETED" ]]; then
    gcloud iam workload-identity-pools undelete "$POOL" --location=global --quiet
    fait "Groupe d'identités « ${POOL} » restauré"
  else
    fait "Groupe d'identités « ${POOL} » déjà là"
  fi
  # Condition : seul ce dépôt, seule la branche main. On ajoute l'identifiant numérique du propriétaire du dépôt
  # quand GitHub le donne (un dépôt supprimé puis recréé sous le même nom par quelqu'un d'autre serait refusé).
  local condition="assertion.repository == '${DEPOT_GITHUB}' && assertion.ref == 'refs/heads/${BRANCHE}'"
  local proprietaire_id
  proprietaire_id="$(curl -fsS --max-time 15 "https://api.github.com/repos/${DEPOT_GITHUB}" 2>/dev/null \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["owner"]["id"])' 2>/dev/null || true)"
  if [[ "$proprietaire_id" =~ ^[0-9]+$ ]]; then
    condition="${condition} && assertion.repository_owner_id == '${proprietaire_id}'"
  else
    info "(Identifiant du propriétaire GitHub non lu : condition sur le nom du dépôt et la branche seulement.)"
  fi
  local correspondance="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref,attribute.repository_owner_id=assertion.repository_owner_id"
  etat="$(lire gcloud iam workload-identity-pools providers describe "$FOURNISSEUR" --location=global \
    --workload-identity-pool="$POOL" --format='value(state)')"
  if [[ "$etat" == "DELETED" ]]; then
    gcloud iam workload-identity-pools providers undelete "$FOURNISSEUR" --location=global --workload-identity-pool="$POOL" --quiet
    etat="ACTIVE"
  fi
  if [[ -z "$etat" ]]; then
    gcloud iam workload-identity-pools providers create-oidc "$FOURNISSEUR" --location=global --workload-identity-pool="$POOL" \
      --display-name="GitHub Z-Survival-Website" --issuer-uri="https://token.actions.githubusercontent.com" \
      --attribute-mapping="$correspondance" --attribute-condition="$condition" --quiet
    fait "Fournisseur « ${FOURNISSEUR} » créé"
  else
    gcloud iam workload-identity-pools providers update-oidc "$FOURNISSEUR" --location=global --workload-identity-pool="$POOL" \
      --display-name="GitHub Z-Survival-Website" --issuer-uri="https://token.actions.githubusercontent.com" \
      --attribute-mapping="$correspondance" --attribute-condition="$condition" --quiet >/dev/null
    fait "Fournisseur « ${FOURNISSEUR} » mis à jour"
  fi
  info "Condition : ${condition}"
  reessayer gcloud iam service-accounts add-iam-policy-binding "$EMAIL_DEPLOIEMENT" --role="roles/iam.workloadIdentityUser" \
    --member="principalSet://iam.googleapis.com/projects/${NUMERO}/locations/global/workloadIdentityPools/${POOL}/attribute.repository/${DEPOT_GITHUB}" \
    --quiet >/dev/null
  fait "GitHub (${DEPOT_GITHUB}, branche ${BRANCHE}) peut utiliser le compte « ${SA_DEPLOIEMENT} », sans clé"

  # --- 6 et 7. Secrets ---------------------------------------------------------
  titre "6. Valeurs secrètes (saisie masquée : rien ne s'affiche quand vous tapez, c'est normal)"

  local change=0
  # 6a. Turso
  if a_une_valeur "$S_URL" && a_une_valeur "$S_JETON" && oui_non "   L'adresse et le jeton Turso sont déjà rangés. Les garder ?" o; then
    fait "Turso : valeurs actuelles gardées"
  else
    info "Turso → base « z-survival-site » → bouton « Connect » : adresse (libsql://…) et jeton (« Create token »)."
    local turso_url="" turso_jeton=""
    while true; do
      lire_masque turso_url "   Adresse de la base Turso (libsql://…) : "
      turso_url="$(printf '%s' "$turso_url" | tr -d '[:space:]')"
      if [[ "$turso_url" =~ ^(libsql|https)://[A-Za-z0-9.-]+(:[0-9]+)?/?$ ]]; then break; fi
      info "Adresse non reconnue : elle commence par libsql:// (ex. libsql://nom-de-la-base-compte.turso.io). Réessayez."
    done
    while true; do
      lire_masque turso_jeton "   Jeton Turso : "
      turso_jeton="$(printf '%s' "$turso_jeton" | tr -d '[:space:]')"
      if [[ ${#turso_jeton} -ge 20 ]]; then break; fi
      info "Jeton trop court (copiez-le en entier). Réessayez."
    done
    printf '%s' "$turso_url" | ranger "$S_URL"
    printf '%s' "$turso_jeton" | ranger "$S_JETON"
    unset turso_url turso_jeton
    change=1
  fi

  # 6b. Administrateur
  if a_une_valeur "$S_ID" && a_une_valeur "$S_EMPREINTE" && oui_non "   L'identifiant et le mot de passe admin sont déjà rangés. Les garder ?" o; then
    fait "Administrateur : valeurs actuelles gardées"
  else
    command -v python3 >/dev/null || { echo "✖ python3 introuvable (il est pourtant fourni par Cloud Shell)." >&2; exit 1; }
    local identifiant="" mdp1="" mdp2=""
    while true; do
      lire_masque identifiant "   Identifiant admin (celui que vous taperez pour vous connecter) : "
      identifiant="$(printf '%s' "$identifiant" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
      if [[ -n "$identifiant" && ${#identifiant} -le 200 ]]; then break; fi
      info "Identifiant vide ou trop long (200 caractères au plus). Réessayez."
    done
    while true; do
      lire_masque mdp1 "   Mot de passe admin (12 caractères au moins) : "
      lire_masque mdp2 "   Le même, encore une fois : "
      if [[ "$mdp1" != "$mdp2" ]]; then info "Les deux saisies sont différentes. Réessayez."; continue; fi
      if [[ ${#mdp1} -lt 12 || ${#mdp1} -gt 256 ]]; then info "Entre 12 et 256 caractères. Réessayez."; continue; fi
      break
    done
    printf '%s' "$identifiant" | ranger "$S_ID"
    # Empreinte PBKDF2-SHA256, 600 000 itérations, sel aléatoire de 16 octets, calculée ici (dans Cloud Shell).
    # Le mot de passe passe par un tube vers python3, l'empreinte par un tube vers Secret Manager.
    printf '%s' "$mdp1" | python3 -c '
import base64, hashlib, os, sys
mdp = sys.stdin.buffer.read()
sel = os.urandom(16)
empreinte = hashlib.pbkdf2_hmac("sha256", mdp, sel, 600000, 32)
sys.stdout.write("pbkdf2$600000$" + base64.b64encode(sel).decode() + "$" + base64.b64encode(empreinte).decode())
' | ranger "$S_EMPREINTE"
    unset identifiant mdp1 mdp2
    change=1
  fi

  # 6c. Clé de session (signature des jetons de connexion) : générée ici, 32 octets aléatoires.
  if a_une_valeur "$S_CLE" && oui_non "   La clé de session existe déjà. La garder ? (une nouvelle clé déconnecte l'admin)" o; then
    fait "Clé de session : actuelle gardée"
  else
    head -c 32 /dev/urandom | base64 | tr -d '\n' | ranger "$S_CLE"
    change=1
  fi

  # 6d. Jeton GitHub des images des articles (lot 3b, facultatif).
  local jeton_github_present=0 jeton_github_change=0
  if a_une_valeur "$S_GITHUB"; then
    jeton_github_present=1
    if oui_non "   Le jeton GitHub des images est déjà rangé. Le garder ?" o; then
      fait "Jeton GitHub des images : actuel gardé"
    elif demander_jeton_github; then
      jeton_github_change=1
    fi                       # remis à plus tard : l'ancien reste en place
  elif oui_non "   Avez-vous le jeton GitHub des images des articles (lot 3b) sous la main ?" n && demander_jeton_github; then
    jeton_github_present=1
    jeton_github_change=1
  else
    info "Jeton GitHub des images : plus tard (relancer avec --jeton-github). L'envoi d'images reste refusé en attendant."
  fi

  # 6e. Webhook Discord des actualités (lot 3c, facultatif).
  local discord_present=0 discord_change=0
  if a_une_valeur "$S_DISCORD"; then
    discord_present=1
    if oui_non "   Le webhook Discord des actualités est déjà rangé. Le garder ?" o; then
      fait "Webhook Discord : actuel gardé"
    elif demander_webhook_discord; then
      discord_change=1
    fi
  elif oui_non "   Voulez-vous annoncer les actualités publiées dans un salon Discord (lot 3c) ?" n && demander_webhook_discord; then
    discord_present=1
    discord_change=1
  else
    info "Webhook Discord : plus tard (relancer avec --discord). Les articles publiés ne sont pas annoncés en attendant."
  fi

  titre "7. Accès du serveur à ses secrets (et à rien d'autre)"
  local s
  for s in "$S_URL" "$S_JETON" "$S_ID" "$S_EMPREINTE" "$S_CLE"; do
    reessayer gcloud secrets add-iam-policy-binding "$s" --member="serviceAccount:${EMAIL_SERVEUR}" \
      --role="roles/secretmanager.secretAccessor" --quiet >/dev/null
  done
  fait "Le compte « ${SA_SERVEUR} » peut lire ses 5 secrets"
  if [[ "$jeton_github_present" == 1 ]]; then
    reessayer gcloud secrets add-iam-policy-binding "$S_GITHUB" --member="serviceAccount:${EMAIL_SERVEUR}" \
      --role="roles/secretmanager.secretAccessor" --quiet >/dev/null
    fait "… et le jeton GitHub des images"
  fi
  if [[ "$discord_present" == 1 ]]; then
    reessayer gcloud secrets add-iam-policy-binding "$S_DISCORD" --member="serviceAccount:${EMAIL_SERVEUR}" \
      --role="roles/secretmanager.secretAccessor" --quiet >/dev/null
    fait "… et le webhook Discord des actualités"
  fi

  # --- Service Cloud Run -------------------------------------------------------
  titre "Service Cloud Run « ${SERVICE} » (${REGION})"
  local image_actuelle
  image_actuelle="$(lire gcloud run services describe "$SERVICE" --region="$REGION" --format='value(spec.template.spec.containers[0].image)')"
  if [[ -z "$image_actuelle" ]]; then
    # Service d'attente (page « Hello » de Google), remplacé par le vrai serveur au premier déploiement GitHub.
    # Le créer ici permet de rendre le service public une fois pour toutes : le compte de déploiement n'a
    # ainsi pas besoin du droit de changer qui a accès au service.
    gcloud run deploy "$SERVICE" --image="$IMAGE_ATTENTE" --region="$REGION" --service-account="$EMAIL_SERVEUR" \
      --min-instances=0 --max-instances=2 --cpu-throttling --cpu=1 --memory=256Mi --execution-environment=gen1 \
      --allow-unauthenticated --quiet
    fait "Service d'attente créé (le vrai serveur arrivera avec le workflow GitHub « serveur »)"
  else
    fait "Service déjà là"
    if [[ "$change" == 1 && "$image_actuelle" != "$IMAGE_ATTENTE" ]]; then
      # Nouvelle révision : les instances relisent les secrets (version « latest »).
      gcloud run services update "$SERVICE" --region="$REGION" --update-env-vars="SECRETS_MAJ_LE=$(date -u +%Y%m%d%H%M%S)" --quiet >/dev/null
      fait "Nouvelle révision lancée pour prendre les nouveaux secrets"
    fi
  fi
  # Jeton GitHub des images : donné au service (la variable reste d'un déploiement à l'autre : serveur.yml utilise --update-secrets).
  # Nouvelle révision seulement si le jeton vient d'être rangé, ou si le service ne le reçoit pas encore.
  if [[ "$jeton_github_present" == 1 ]]; then
    if [[ "$jeton_github_change" == 1 ]] || ! lire gcloud run services describe "$SERVICE" --region="$REGION" \
        --format='value(spec.template.spec.containers[0].env)' | grep -q GITHUB_JETON_IMAGES; then
      gcloud run services update "$SERVICE" --region="$REGION" --update-secrets="GITHUB_JETON_IMAGES=${S_GITHUB}:latest" --quiet >/dev/null
      fait "Jeton GitHub des images donné au serveur (nouvelle révision)"
    else
      fait "Le serveur reçoit déjà le jeton GitHub des images"
    fi
  fi
  # Webhook Discord (lot 3c) : même principe que le jeton GitHub.
  if [[ "$discord_present" == 1 ]]; then
    if [[ "$discord_change" == 1 ]] || ! lire gcloud run services describe "$SERVICE" --region="$REGION" \
        --format='value(spec.template.spec.containers[0].env)' | grep -q DISCORD_WEBHOOK_ACTUS; then
      gcloud run services update "$SERVICE" --region="$REGION" --update-secrets="DISCORD_WEBHOOK_ACTUS=${S_DISCORD}:latest" --quiet >/dev/null
      fait "Webhook Discord donné au serveur (nouvelle révision)"
    else
      fait "Le serveur reçoit déjà le webhook Discord"
    fi
  fi
  # Accès public (la sécurité est gérée par l'application : jeton pour l'administration).
  if ! gcloud run services add-iam-policy-binding "$SERVICE" --region="$REGION" --member="allUsers" --role="roles/run.invoker" --quiet >/dev/null 2>&1; then
    info "⚠ Impossible de rendre le service public (règle de l'organisation ?). Voir serveur/LISEZMOI.md, « Problèmes »."
  else
    fait "Service accessible publiquement"
  fi
  local adresse
  adresse="$(lire gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)')"

  # --- 8. Variables à recopier dans GitHub ---------------------------------------
  titre "8. Terminé. À recopier dans GitHub (valeurs NON secrètes)"
  cat <<EOF

   GitHub → dépôt ${DEPOT_GITHUB} → Settings → Secrets and variables → Actions
   → onglet « Variables » → « New repository variable », quatre fois :

   Nom (Name)                        Valeur (Value)
   --------------------------------  ----------------------------------------------
   GCP_PROJECT_ID                    ${projet}
   GCP_WORKLOAD_IDENTITY_PROVIDER    projects/${NUMERO}/locations/global/workloadIdentityPools/${POOL}/providers/${FOURNISSEUR}
   GCP_SERVICE_ACCOUNT               ${EMAIL_DEPLOIEMENT}
   GCP_REGION                        ${REGION}

   Puis : onglet « Actions » → workflow « serveur » → « Run workflow » (branche main).
   Adresse du serveur : ${adresse:-(affichée dans Cloud Run une fois le service créé)}
   Vérification : ${adresse:-https://…run.app}/api/sante → « ok »: true et « base »: « connectée ».

EOF
  ETAPE="fin"
}

main "$@"

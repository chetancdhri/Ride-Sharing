#!/usr/bin/env bash
# Safar on your own server (Ubuntu/Debian or any Linux with Docker). Run from the project folder:
#
#   ./deploy/deploy.sh             first time: asks for your domain, SMS and map keys, then builds and starts
#   ./deploy/deploy.sh update      get the latest code (git pull) and restart with it
#   ./deploy/deploy.sh status      what is running and healthy
#   ./deploy/deploy.sh logs [svc]  follow the logs (all, or one: trip-service, caddy, ...)
#   ./deploy/deploy.sh backup      save the database (accounts, partners, trips) to backups/
#   ./deploy/deploy.sh restore F   put a backup back (stops the services briefly)
#   ./deploy/deploy.sh stop        stop everything (data is kept)
#
# Settings live in .env.production (created on the first run, never committed). See DEPLOY.md.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
ENV_FILE="$ROOT/.env.production"
COMPOSE=(docker compose -f "$ROOT/docker-compose.prod.yml" --env-file "$ENV_FILE")

bold() { printf '\033[1m%s\033[0m\n' "$*"; }
ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
die()  { printf '  \033[31m✗\033[0m %s\n' "$*" >&2; exit 1; }

rand_chars() { (set +o pipefail; LC_ALL=C tr -dc "$1" </dev/urandom | head -c "$2"); }
get() { grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- || true; }
set_var() { # set_var NAME VALUE: replace or append in .env.production
  local tmp; tmp="$(mktemp)"
  grep -vE "^$1=" "$ENV_FILE" > "$tmp" || true
  printf '%s=%s\n' "$1" "$2" >> "$tmp"
  cat "$tmp" > "$ENV_FILE"; rm -f "$tmp"
}
ask() { # ask VAR "Question" [default] [secret]
  local cur answer; cur="$(get "$1")"; [ -n "$cur" ] || cur="${3:-}"
  if [ "${4:-}" = secret ]; then
    read -r -s -p "  $2${cur:+ [keep current]}: " answer; echo
  else
    read -r -p "  $2${cur:+ [$cur]}: " answer
  fi
  set_var "$1" "${answer:-$cur}"
}

need_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    warn "Docker is not installed."
    if [ "$(uname -s)" = Linux ] && [ -t 0 ]; then
      read -r -p "  Install Docker now with Docker's official script (needs sudo)? [y/N] " a
      if [[ "$a" =~ ^[Yy] ]]; then
        curl -fsSL https://get.docker.com | sudo sh
        sudo usermod -aG docker "$USER" || true
        ok "Docker installed. Log out and back in (so you can use docker without sudo), then run this again."
        exit 0
      fi
    fi
    die "Install Docker (https://docs.docker.com/engine/install/) and run this again."
  fi
  docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is missing (install the docker-compose-plugin package)."
  docker info >/dev/null 2>&1 || die "Docker is installed but not running, or you need sudo / the docker group."
}

memory_check() {
  [ -r /proc/meminfo ] || return 0
  local mem swap
  mem=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
  swap=$(awk '/SwapTotal/ {print int($2/1024)}' /proc/meminfo)
  if [ "$mem" -lt 3500 ]; then
    warn "This server has ${mem} MB of memory; Safar needs about 4 GB (8 GB is comfortable)."
    if [ "$swap" -lt 1024 ] && [ -t 0 ]; then
      read -r -p "  Add a 4 GB swap file so it fits (needs sudo)? [Y/n] " a
      if [[ ! "$a" =~ ^[Nn] ]]; then
        sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
        grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
        ok "4 GB swap added"
      fi
    fi
  fi
}

configure() {
  bold "Safar production settings (.env.production)"
  if [ ! -f "$ENV_FILE" ]; then
    cp "$ROOT/.env.production.example" "$ENV_FILE"
    sed -i.bak -e 's/^DOMAIN=.*/DOMAIN=/' "$ENV_FILE" && rm -f "$ENV_FILE.bak"
  fi
  chmod 600 "$ENV_FILE"
  [ -n "$(get JWT_SECRET)" ] || { set_var JWT_SECRET "$(rand_chars 'A-Za-z0-9' 64)"; ok "Generated JWT_SECRET"; }
  [ -n "$(get ADMIN_PASSWORD)" ] || { set_var ADMIN_PASSWORD "$(rand_chars 'A-Za-z0-9' 20)"; ok "Generated ADMIN_PASSWORD"; }
  [ -t 0 ] || return 0   # not interactive: use the file as it is

  echo
  echo "  Your domain must already point at this server (DNS A record), e.g. safar.example.in"
  ask DOMAIN "Domain"
  ask ACME_EMAIL "Email for the HTTPS certificate (optional)"

  echo
  echo "  Login codes are sent by SMS. Providers: msg91, fast2sms, twilio, webhook (your own gateway)."
  ask SMS_PROVIDER "SMS provider" "msg91"
  case "$(get SMS_PROVIDER)" in
    msg91)    ask MSG91_AUTH_KEY "MSG91 auth key" "" secret; ask MSG91_TEMPLATE_ID "MSG91 OTP template id (DLT approved, uses ##otp##)" ;;
    fast2sms) ask FAST2SMS_API_KEY "Fast2SMS API key" "" secret ;;
    twilio)   ask TWILIO_ACCOUNT_SID "Twilio account SID"; ask TWILIO_AUTH_TOKEN "Twilio auth token" "" secret
              ask TWILIO_FROM "Twilio sender (phone number or Messaging Service SID MG...)" ;;
    webhook)  ask SMS_WEBHOOK_URL "Webhook URL"; ask SMS_WEBHOOK_TOKEN "Webhook bearer token (optional)" "" secret ;;
    *) die "Unknown SMS provider '$(get SMS_PROVIDER)'" ;;
  esac

  echo
  echo "  Legal details for the Terms, Privacy Policy and grievance contact (required by Indian law)."
  ask LEGAL_OPERATOR "Company or person running this service (legal name)"
  ask LEGAL_ADDRESS "Registered address"
  ask SUPPORT_EMAIL "Support email for riders and partners"
  ask GRIEVANCE_OFFICER "Grievance Officer's name"
  ask GRIEVANCE_EMAIL "Grievance Officer's email" "$(get SUPPORT_EMAIL)"
  ask GRIEVANCE_PHONE "Grievance Officer's phone (optional)"
  ask LEGAL_JURISDICTION "City for disputes, e.g. Pune, Maharashtra"
  ask TRIP_RETENTION_DAYS "Days to keep ride records" "90"

  echo
  echo "  Google Maps (recommended): precise routes, all places in search, map tiles. Leave empty to use OpenStreetMap."
  ask GOOGLE_MAPS_API_KEY "Google Maps server key (Routes, Places (New), Geocoding)" "" secret
  ask GOOGLE_MAPS_BROWSER_KEY "Google Maps browser key for map tiles (restricted to https://$(get DOMAIN)/*)" "" secret
  ok "Saved .env.production (only readable by you)"
}

dns_check() {
  local domain ip mine
  domain="$(get DOMAIN)"
  [ -n "$domain" ] || die "DOMAIN is empty in .env.production"
  [ "$domain" = localhost ] && return 0
  ip="$(getent hosts "$domain" 2>/dev/null | awk '{print $1; exit}' || true)"
  mine="$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)"
  if [ -z "$ip" ]; then
    warn "$domain does not resolve yet. Add a DNS A record pointing at ${mine:-this server}; HTTPS starts once it does."
  elif [ -n "$mine" ] && [ "$ip" != "$mine" ]; then
    warn "$domain points at $ip but this server is $mine. HTTPS certificates will fail until DNS is fixed."
  else
    ok "$domain points at this server"
  fi
}

wait_healthy() {
  bold "Starting (the first build takes 5-10 minutes)…"
  local services=(redis kafka location-service pricing-service matching-service trip-service) s state i
  for i in $(seq 1 90); do
    local pending=0
    for s in "${services[@]}"; do
      state="$("${COMPOSE[@]}" ps --format '{{.Health}}' "$s" 2>/dev/null || true)"
      [ "$state" = healthy ] || pending=1
    done
    [ $pending = 0 ] && { ok "All services healthy"; return 0; }
    if "${COMPOSE[@]}" ps --format '{{.Service}} {{.State}}' 2>/dev/null | grep -qE 'exited|dead'; then
      "${COMPOSE[@]}" ps
      warn "A service stopped. Its last log lines:"
      "${COMPOSE[@]}" ps --format '{{.Service}} {{.State}}' | awk '$2 ~ /exited|dead/ {print $1}' | while read -r svc; do
        "${COMPOSE[@]}" logs --tail 25 "$svc"; done
      die "Fix the problem above (often a missing setting in .env.production) and run ./deploy/deploy.sh again."
    fi
    sleep 5
  done
  "${COMPOSE[@]}" ps
  die "Services did not become healthy in time. See: ./deploy/deploy.sh logs"
}

up() {
  "${COMPOSE[@]}" up -d --build --remove-orphans
  wait_healthy
  local domain; domain="$(get DOMAIN)"
  echo
  bold "Safar is live"
  echo "  Travellers:   https://$domain/"
  echo "  Partners:     https://$domain/driver/"
  echo "  Admin:        https://$domain/admin/   (password: ADMIN_PASSWORD in .env.production)"
  echo
  echo "  Daily backups: add to crontab -e   →   30 2 * * * cd $ROOT && ./deploy/deploy.sh backup >/dev/null"
}

backup() {
  mkdir -p "$ROOT/backups"
  local stamp file; stamp="$(date +%Y%m%d-%H%M%S)"; file="$ROOT/backups/safar-redis-$stamp.tgz"
  "${COMPOSE[@]}" exec -T redis redis-cli BGSAVE >/dev/null
  local i; for i in $(seq 1 60); do
    "${COMPOSE[@]}" exec -T redis redis-cli INFO persistence | grep -q 'rdb_bgsave_in_progress:0' && break; sleep 1
  done
  "${COMPOSE[@]}" exec -T redis sh -c 'cd /data && tar czf - .' > "$file"
  ok "Saved $file ($(du -h "$file" | cut -f1))"
  ls -1t "$ROOT"/backups/safar-redis-*.tgz | tail -n +15 | xargs -r rm -f   # keep the newest 14
}

restore() {
  local file="${1:-}"; [ -f "$file" ] || die "Usage: ./deploy/deploy.sh restore backups/safar-redis-....tgz"
  read -r -p "  This replaces all current data with $file. Continue? [y/N] " a
  [[ "$a" =~ ^[Yy] ]] || exit 1
  "${COMPOSE[@]}" stop trip-service matching-service location-service pricing-service redis
  "${COMPOSE[@]}" run --rm -T --no-deps --entrypoint sh redis -c 'rm -rf /data/* && tar xzf - -C /data' < "$file"
  "${COMPOSE[@]}" up -d
  wait_healthy
  ok "Restored $file"
}

case "${1:-start}" in
  start|"")
    need_docker; memory_check; configure; dns_check; up ;;
  update)
    need_docker
    [ -f "$ENV_FILE" ] || die "No .env.production yet: run ./deploy/deploy.sh first"
    if [ -d .git ]; then git pull --ff-only; fi
    if [ -n "$("${COMPOSE[@]}" ps -q --status running redis 2>/dev/null)" ]; then backup; fi
    up ;;
  status) "${COMPOSE[@]}" ps ;;
  logs) shift; "${COMPOSE[@]}" logs -f --tail 200 "$@" ;;
  backup) backup ;;
  restore) restore "${2:-}" ;;
  stop) "${COMPOSE[@]}" down ;;
  *) sed -n '2,12p' "$0"; exit 1 ;;
esac

#!/usr/bin/env bash
# deploy-nginx-config.sh
#
# Installs scripts/castle-celestial.nginx.conf from a release tag (or any git
# ref) into nginx safely: back up the live config, install, `nginx -t`,
# reload, smoke-test, and restore the backup if anything fails.
#
# Usage: sudo ./scripts/deploy-nginx-config.sh <ref> [--dry-run] [--no-verify]
# Also called by deploy-production-release.sh (NGINX_CONFIG_UPDATE=true).

set -euo pipefail

REPO="JECastle4/Castle-Celestial-View"
NGINX_SITE_FILE="${NGINX_SITE_FILE:-/etc/nginx/sites-available/castle-celestial}"
NGINX_SITE_LINK="${NGINX_SITE_LINK:-/etc/nginx/sites-enabled/castle-celestial}"
NGINX_BACKUP_DIR="${NGINX_BACKUP_DIR:-/var/backups/castle-celestial-nginx}"
SITE_HOST="${SITE_HOST:-castlecelestialview.net}"
# Server-specific paths baked into the repository config; override to match this server.
FE_INSTALL_DIR="${FE_INSTALL_DIR:-/home/deployuser/dist}"
SSL_LIVE_DIR="${SSL_LIVE_DIR:-/etc/letsencrypt/live/castlecelestialview.net}"
# Set false when this script runs before the new frontend is installed.
SMOKE_TEST_ENABLED=true

REF=""
DRY_RUN=false

info() { echo "  ✓ $*"; }
warn() { echo "  ! $*"; }
err()  { echo "  ✗ $*" >&2; }

usage() {
  cat <<EOF
Usage: sudo $0 <ref> [--dry-run] [--no-verify]

  <ref>        Release tag or git ref to download the nginx config from (e.g. v1.1.0.3)
  --dry-run    Download and validate the config's presence only; change nothing
  --no-verify  Skip the post-reload HTTP smoke tests

Environment overrides: NGINX_SITE_FILE, NGINX_SITE_LINK, NGINX_BACKUP_DIR, SITE_HOST,
FE_INSTALL_DIR (frontend root) and SSL_LIVE_DIR (certificate directory); these are
substituted into the downloaded config so customised servers keep their settings.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --help|-h)   usage; exit 0 ;;
    --dry-run)   DRY_RUN=true ;;
    --no-verify) SMOKE_TEST_ENABLED=false ;;
    -*)          err "Unknown argument: $1"; usage; exit 1 ;;
    *)           REF="$1" ;;
  esac
  shift
done

if [[ -z "$REF" ]]; then
  err "A tag or git ref is required (e.g. v1.1.0.3)"
  usage
  exit 1
fi
if [[ ! "$REF" =~ ^[A-Za-z0-9._/-]+$ ]]; then
  err "Invalid ref: $REF"
  exit 1
fi
if [[ "$DRY_RUN" != "true" && "$EUID" -ne 0 ]]; then
  err "Run with sudo (needed to write nginx config and reload nginx)"
  exit 1
fi

WORK_FILE="$(mktemp)"
BACKUP_FILE=""
trap 'rm -f "$WORK_FILE"' EXIT

URL="https://raw.githubusercontent.com/$REPO/$REF/scripts/castle-celestial.nginx.conf"
echo "── nginx config deployment ($REF) ──"
curl -fsSL "$URL" -o "$WORK_FILE" || { err "Could not download $URL"; exit 1; }
if ! grep -q "server_name" "$WORK_FILE"; then
  err "Downloaded file does not look like an nginx site config"
  exit 1
fi
info "Downloaded config for $REF"

# Render server-specific paths. Only the exact repository defaults are replaced.
sed -i \
  -e "s#root /home/deployuser/dist;#root $FE_INSTALL_DIR;#" \
  -e "s#/etc/letsencrypt/live/castlecelestialview.net/#$SSL_LIVE_DIR/#g" \
  "$WORK_FILE"
if ! grep -q "root $FE_INSTALL_DIR;" "$WORK_FILE"; then
  err "Could not apply FE_INSTALL_DIR to the downloaded config"
  exit 1
fi

if [[ "$DRY_RUN" == "true" ]]; then
  if [[ -f "$NGINX_SITE_FILE" ]] && diff -q "$NGINX_SITE_FILE" "$WORK_FILE" >/dev/null; then
    info "[dry-run] Live config already matches $REF"
  else
    info "[dry-run] Live config would be replaced ($NGINX_SITE_FILE)"
  fi
  exit 0
fi

if [[ -f "$NGINX_SITE_FILE" ]] && diff -q "$NGINX_SITE_FILE" "$WORK_FILE" >/dev/null; then
  info "Live config already matches $REF; nothing to change"
  exit 0
fi

restore_backup() {
  if [[ -n "$BACKUP_FILE" ]]; then
    cp -a "$BACKUP_FILE" "$NGINX_SITE_FILE"
    if nginx -t 2>/dev/null; then
      systemctl reload nginx
      warn "Restored previous nginx config from $BACKUP_FILE"
    else
      err "Restored config still fails nginx -t; fix manually (backup: $BACKUP_FILE)"
    fi
  else
    rm -f "$NGINX_SITE_FILE"
    warn "Removed newly installed config (there was no previous one)"
  fi
}

if [[ -f "$NGINX_SITE_FILE" ]]; then
  mkdir -p "$NGINX_BACKUP_DIR"
  BACKUP_FILE="$NGINX_BACKUP_DIR/castle-celestial.$(date +%Y%m%d-%H%M%S).conf"
  cp -a "$NGINX_SITE_FILE" "$BACKUP_FILE"
  info "Backed up live config to $BACKUP_FILE"
fi

install -m 0644 "$WORK_FILE" "$NGINX_SITE_FILE"
[[ -e "$NGINX_SITE_LINK" ]] || ln -s "$NGINX_SITE_FILE" "$NGINX_SITE_LINK"
info "Installed $NGINX_SITE_FILE"

if ! nginx -t; then
  err "nginx -t failed for the new config"
  restore_backup
  exit 1
fi
info "nginx -t passed"

if ! systemctl reload nginx; then
  err "nginx reload failed"
  restore_backup
  exit 1
fi
info "nginx reloaded"

smoke_status() {
  curl -ksS -o /dev/null -w '%{http_code}' \
    --resolve "$SITE_HOST:443:127.0.0.1" "https://$SITE_HOST$1" || echo "000"
}

if [[ "$SMOKE_TEST_ENABLED" == "true" ]]; then
  failed=false
  for check in "/en-GB/bodies/mars:200" "/en-GB/bodies/:301" "/en-GB/bodies/not-a-body:404"; do
    path="${check%:*}"
    expected="${check##*:}"
    actual="$(smoke_status "$path")"
    # `systemctl reload` only signals nginx; old workers can answer for a
    # moment, so retry before treating a mismatch as a failure.
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      [[ "$actual" == "$expected" ]] && break
      sleep 1
      actual="$(smoke_status "$path")"
    done
    if [[ "$actual" == "$expected" ]]; then
      info "GET $path -> $actual"
    else
      err "GET $path -> $actual (expected $expected)"
      failed=true
    fi
  done
  if [[ "$failed" == "true" ]]; then
    restore_backup
    exit 1
  fi
fi

info "nginx config deployed"

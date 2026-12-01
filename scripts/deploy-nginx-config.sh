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
# Servers set up by hand used a different site name; migrate it so only one site is enabled.
LEGACY_SITE_NAME="${LEGACY_SITE_NAME:-celestial-view}"
NGINX_MIGRATE_LEGACY="${NGINX_MIGRATE_LEGACY:-true}"
LEGACY_SITE_FILE="$(dirname "$NGINX_SITE_FILE")/$LEGACY_SITE_NAME"
LEGACY_SITE_LINK="$(dirname "$NGINX_SITE_LINK")/$LEGACY_SITE_NAME"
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

An existing legacy site (LEGACY_SITE_NAME, default celestial-view) is backed up, disabled
and replaced by this one; set NGINX_MIGRATE_LEGACY=false to abort instead. Any failure
rolls back every change (new file, symlink, legacy site) and re-checks nginx -t.

Environment overrides: NGINX_SITE_FILE, NGINX_SITE_LINK, NGINX_BACKUP_DIR, SITE_HOST,
LEGACY_SITE_NAME, NGINX_MIGRATE_LEGACY,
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
LINK_CREATED=false
LEGACY_FILE_BACKUP=""
LEGACY_LINK_TARGET=""
LEGACY_ENABLED_BACKUP=""
RETARGETED_LINK_TARGET=""
ROLLBACK_ARMED=false

rollback() {
  warn "Rolling back nginx config changes"
  if [[ "$LINK_CREATED" == "true" ]]; then rm -f "$NGINX_SITE_LINK"; fi
  if [[ -n "$BACKUP_FILE" ]]; then
    cp -a "$BACKUP_FILE" "$NGINX_SITE_FILE" || err "Could not restore $NGINX_SITE_FILE from $BACKUP_FILE"
  else
    rm -f "$NGINX_SITE_FILE"
  fi
  if [[ -n "$LEGACY_FILE_BACKUP" ]]; then
    cp -a "$LEGACY_FILE_BACKUP" "$LEGACY_SITE_FILE" || err "Could not restore $LEGACY_SITE_FILE from $LEGACY_FILE_BACKUP"
  fi
  if [[ -n "$RETARGETED_LINK_TARGET" ]]; then
    ln -sfn "$RETARGETED_LINK_TARGET" "$NGINX_SITE_LINK" || err "Could not restore $NGINX_SITE_LINK"
  fi
  if [[ -n "$LEGACY_LINK_TARGET" ]]; then
    ln -sfn "$LEGACY_LINK_TARGET" "$LEGACY_SITE_LINK" || err "Could not restore $LEGACY_SITE_LINK"
  elif [[ -n "$LEGACY_ENABLED_BACKUP" ]]; then
    cp -a "$LEGACY_ENABLED_BACKUP" "$LEGACY_SITE_LINK" || err "Could not restore $LEGACY_SITE_LINK"
  fi
  if nginx -t 2>/dev/null; then
    systemctl reload nginx || err "Rolled back, but nginx reload failed; reload manually"
    warn "Previous nginx state restored"
  else
    err "nginx -t still fails after rollback; fix manually (backups: $NGINX_BACKUP_DIR)"
  fi
}

on_exit() {
  local rc=$?
  rm -f "$WORK_FILE"
  if [[ $rc -ne 0 && "$ROLLBACK_ARMED" == "true" ]]; then
    ROLLBACK_ARMED=false
    rollback || true
  fi
  exit "$rc"
}
trap on_exit EXIT
trap 'exit 130' HUP INT TERM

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

legacy_present() {
  [[ "$LEGACY_SITE_FILE" != "$NGINX_SITE_FILE" ]] || return 1
  [[ -e "$LEGACY_SITE_FILE" || -L "$LEGACY_SITE_FILE" || -e "$LEGACY_SITE_LINK" || -L "$LEGACY_SITE_LINK" ]]
}

LEGACY_FOUND=false
if legacy_present; then
  LEGACY_FOUND=true
  if [[ "$NGINX_MIGRATE_LEGACY" != "true" ]]; then
    err "Existing legacy nginx site found ($LEGACY_SITE_FILE / $LEGACY_SITE_LINK)."
    err "Installing $NGINX_SITE_FILE alongside it would enable two default servers and break nginx -t."
    err "Nothing was changed. Re-run without NGINX_MIGRATE_LEGACY=false to migrate it, or remove it first."
    exit 1
  fi
  info "Legacy site $LEGACY_SITE_NAME found; it will be backed up, disabled and replaced"
fi

if [[ "$DRY_RUN" == "true" ]]; then
  if [[ -f "$NGINX_SITE_FILE" ]] && diff -q "$NGINX_SITE_FILE" "$WORK_FILE" >/dev/null; then
    info "[dry-run] Live config already matches $REF"
  else
    info "[dry-run] Live config would be replaced ($NGINX_SITE_FILE)"
  fi
  exit 0
fi

if [[ "$LEGACY_FOUND" != "true" && -f "$NGINX_SITE_FILE" ]] && diff -q "$NGINX_SITE_FILE" "$WORK_FILE" >/dev/null; then
  info "Live config already matches $REF; nothing to change"
  exit 0
fi

STAMP="$(date +%Y%m%d-%H%M%S).$$"
mkdir -p "$NGINX_BACKUP_DIR"

# Take every backup before changing anything, then arm the rollback.
if [[ -f "$NGINX_SITE_FILE" ]]; then
  BACKUP_FILE="$NGINX_BACKUP_DIR/castle-celestial.site.$STAMP.conf"
  cp -a "$NGINX_SITE_FILE" "$BACKUP_FILE"
  info "Backed up live config to $BACKUP_FILE"
fi
if [[ "$LEGACY_FOUND" == "true" ]]; then
  # Back up the entry itself (cp -a keeps a symlink, even a dangling one) so rollback restores the original state.
  if [[ -e "$LEGACY_SITE_FILE" || -L "$LEGACY_SITE_FILE" ]]; then
    LEGACY_FILE_BACKUP="$NGINX_BACKUP_DIR/$LEGACY_SITE_NAME.legacy.$STAMP.conf"
    cp -a "$LEGACY_SITE_FILE" "$LEGACY_FILE_BACKUP"
    info "Backed up legacy config to $LEGACY_FILE_BACKUP"
  fi
  if [[ -L "$LEGACY_SITE_LINK" ]]; then
    LEGACY_LINK_TARGET="$(readlink "$LEGACY_SITE_LINK")"
  elif [[ -e "$LEGACY_SITE_LINK" ]]; then
    LEGACY_ENABLED_BACKUP="$NGINX_BACKUP_DIR/$LEGACY_SITE_NAME.legacy-enabled.$STAMP.conf"
    cp -a "$LEGACY_SITE_LINK" "$LEGACY_ENABLED_BACKUP"
  fi
fi

ROLLBACK_ARMED=true

if [[ "$LEGACY_FOUND" == "true" ]]; then
  rm -f "$LEGACY_SITE_LINK" "$LEGACY_SITE_FILE"
  info "Disabled legacy site $LEGACY_SITE_NAME"
fi

install -m 0644 "$WORK_FILE" "$NGINX_SITE_FILE"
if [[ ! -e "$NGINX_SITE_LINK" && ! -L "$NGINX_SITE_LINK" ]]; then
  ln -s "$NGINX_SITE_FILE" "$NGINX_SITE_LINK"
  LINK_CREATED=true
elif [[ -L "$NGINX_SITE_LINK" && ! -e "$NGINX_SITE_LINK" ]]; then
  # Existing enabled entry now dangling because it pointed at the legacy file: retarget it.
  link_target="$(readlink "$NGINX_SITE_LINK")"
  if [[ "$(basename "$link_target")" == "$LEGACY_SITE_NAME" ]]; then
    RETARGETED_LINK_TARGET="$link_target"
    ln -sfn "$NGINX_SITE_FILE" "$NGINX_SITE_LINK"
    info "Retargeted $NGINX_SITE_LINK from $link_target"
  fi
fi
info "Installed $NGINX_SITE_FILE"

if ! nginx -t; then
  err "nginx -t failed for the new config"
  exit 1
fi
info "nginx -t passed"

if ! systemctl reload nginx; then
  err "nginx reload failed"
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
    exit 1
  fi
fi

ROLLBACK_ARMED=false
info "nginx config deployed"

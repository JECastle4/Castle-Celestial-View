#!/usr/bin/env bash
# harden-ssh.sh
#
# Idempotent SSH hardening for servers whose provider cloud-init user-data (which
# the repository cannot change) enables password logins and root login on first
# boot or rebuild: it sets `ssh_pwauth: True`, writes
# /etc/ssh/sshd_config.d/50-cloud-init.conf with `PasswordAuthentication yes`, and
# appends `PermitRootLogin yes` to /etc/ssh/sshd_config.
#
# What it does:
#   1. Refuses to run unless ~$DEPLOY_USER/.ssh/authorized_keys has a key, so
#      nobody is locked out.
#   2. Writes /etc/ssh/sshd_config.d/00-castle-hardening.conf (PasswordAuthentication no,
#      PermitRootLogin no, ChallengeResponseAuthentication no). sshd uses the first value it
#      reads and drop-ins are read in name order, so 00- wins over 50-cloud-init.conf.
#   3. Removes stray `PermitRootLogin yes` lines from sshd_config and other drop-ins.
#   4. Runs `sshd -t`, checks the effective config with `sshd -T`, then reloads sshd
#      (existing sessions stay connected). Any failure restores every file it changed.
#   5. Optionally locks the root password (--lock-root-password).
#
# Usage: sudo ./scripts/harden-ssh.sh [--dry-run] [--lock-root-password]
# After it succeeds, confirm key login from a SECOND terminal before closing this one.

set -euo pipefail

DEPLOY_USER="${DEPLOY_USER:-deployuser}"
SSHD_CONFIG="${SSHD_CONFIG:-/etc/ssh/sshd_config}"
SSHD_DROPIN_DIR="${SSHD_DROPIN_DIR:-/etc/ssh/sshd_config.d}"
SSH_BACKUP_DIR="${SSH_BACKUP_DIR:-/var/backups/castle-celestial-ssh}"
DROPIN_FILE="$SSHD_DROPIN_DIR/00-castle-hardening.conf"
STRAY_REGEX='^[[:space:]]*PermitRootLogin[[:space:]]+yes[[:space:]]*$'

DRY_RUN=false
LOCK_ROOT=false

info() { echo "  ✓ $*"; }
warn() { echo "  ! $*"; }
err()  { echo "  ✗ $*" >&2; }

usage() {
  cat <<EOF
Usage: sudo $0 [--dry-run] [--lock-root-password]

  --dry-run             Report what would change; modify nothing
  --lock-root-password  Also lock the root account password (passwd -l root)

Environment overrides: DEPLOY_USER (default deployuser), SSHD_CONFIG,
SSHD_DROPIN_DIR, SSH_BACKUP_DIR.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --help|-h)              usage; exit 0 ;;
    --dry-run)              DRY_RUN=true ;;
    --lock-root-password)   LOCK_ROOT=true ;;
    *)                      err "Unknown argument: $1"; usage; exit 1 ;;
  esac
  shift
done

if [[ "$DRY_RUN" != "true" && "$EUID" -ne 0 ]]; then
  err "Run with sudo (needed to edit sshd config and reload sshd)"
  exit 1
fi

echo "── SSH hardening ──"

# 1. Never lock anyone out: the deploy user must already have a key.
DEPLOY_HOME="$(getent passwd "$DEPLOY_USER" | cut -d: -f6 || true)"
if [[ -z "$DEPLOY_HOME" ]]; then
  err "User '$DEPLOY_USER' does not exist; nothing was changed"
  exit 1
fi
AUTH_KEYS="$DEPLOY_HOME/.ssh/authorized_keys"
if ! grep -Eqs '^[[:space:]]*[^#[:space:]]' "$AUTH_KEYS"; then
  err "$AUTH_KEYS is missing, empty or unreadable. Refusing to disable password login:"
  err "add a public key for $DEPLOY_USER and confirm key login first. Nothing was changed."
  exit 1
fi
info "$DEPLOY_USER has authorized keys in $AUTH_KEYS"

SSHD_BIN="$(command -v sshd || echo /usr/sbin/sshd)"
if ! "$SSHD_BIN" -t; then
  err "Current sshd configuration is invalid; fix it before hardening. Nothing was changed."
  exit 1
fi

DESIRED="$(mktemp)"
trap 'rm -f "$DESIRED"' EXIT
cat >"$DESIRED" <<'EOF'
# Managed by scripts/harden-ssh.sh. Drop-ins are read in name order and sshd keeps the
# first value, so this file overrides the provider's 50-cloud-init.conf.
PasswordAuthentication no
ChallengeResponseAuthentication no
PermitRootLogin no
EOF

effective_ok() {
  local out
  out="$("$SSHD_BIN" -T 2>/dev/null)" || return 1
  grep -qix 'passwordauthentication no' <<<"$out" && grep -qix 'permitrootlogin no' <<<"$out"
}

# Files other than our drop-in that carry a stray `PermitRootLogin yes`.
STRAY_FILES=()
for f in "$SSHD_CONFIG" "$SSHD_DROPIN_DIR"/*.conf; do
  [[ -f "$f" && "$f" != "$DROPIN_FILE" ]] || continue
  if grep -Eiqs "$STRAY_REGEX" "$f"; then STRAY_FILES+=("$f"); fi
done

DROPIN_CURRENT=false
if [[ -f "$DROPIN_FILE" ]] && cmp -s "$DROPIN_FILE" "$DESIRED"; then DROPIN_CURRENT=true; fi

NEEDS_CHANGE=true
if [[ "$DROPIN_CURRENT" == "true" && ${#STRAY_FILES[@]} -eq 0 ]] && effective_ok; then
  NEEDS_CHANGE=false
fi

if [[ "$DRY_RUN" == "true" ]]; then
  if [[ "$NEEDS_CHANGE" == "true" ]]; then
    [[ "$DROPIN_CURRENT" == "true" ]] || info "[dry-run] Would write $DROPIN_FILE"
    for f in "${STRAY_FILES[@]}"; do info "[dry-run] Would remove 'PermitRootLogin yes' from $f"; done
    info "[dry-run] Would run sshd -t, verify sshd -T and reload sshd"
  else
    info "[dry-run] SSH already hardened; no changes needed"
  fi
  [[ "$LOCK_ROOT" == "true" ]] && info "[dry-run] Would lock the root password"
  exit 0
fi

BACKUPS=()        # "original|backup" pairs
DROPIN_EXISTED=false
ROLLBACK_ARMED=false

rollback() {
  warn "Rolling back SSH config changes"
  local pair
  for pair in "${BACKUPS[@]:-}"; do
    [[ -n "$pair" ]] || continue
    cp -a "${pair#*|}" "${pair%%|*}" || err "Could not restore ${pair%%|*} from ${pair#*|}"
  done
  if [[ "$DROPIN_EXISTED" != "true" ]]; then rm -f "$DROPIN_FILE"; fi
  if "$SSHD_BIN" -t; then
    warn "Previous SSH configuration restored (sshd was not reloaded with the failed config)"
  else
    err "sshd -t still fails after rollback; fix manually (backups: $SSH_BACKUP_DIR)"
  fi
}

on_exit() {
  local rc=$?
  rm -f "$DESIRED"
  if [[ $rc -ne 0 && "$ROLLBACK_ARMED" == "true" ]]; then
    ROLLBACK_ARMED=false
    rollback || true
  fi
  exit "$rc"
}
trap on_exit EXIT
trap 'exit 130' INT TERM

reload_sshd() {
  systemctl reload ssh 2>/dev/null || systemctl reload sshd
}

if [[ "$NEEDS_CHANGE" == "true" ]]; then
  STAMP="$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$SSH_BACKUP_DIR"
  backup() {
    local f="$1" b
    b="$SSH_BACKUP_DIR/$(basename "$f").$STAMP"
    cp -a "$f" "$b"
    BACKUPS+=("$f|$b")
    info "Backed up $f to $b"
  }
  for f in "${STRAY_FILES[@]}"; do backup "$f"; done
  if [[ -f "$DROPIN_FILE" ]]; then DROPIN_EXISTED=true; backup "$DROPIN_FILE"; fi

  ROLLBACK_ARMED=true

  mkdir -p "$SSHD_DROPIN_DIR"
  install -m 0644 "$DESIRED" "$DROPIN_FILE"
  info "Wrote $DROPIN_FILE"
  for f in "${STRAY_FILES[@]}"; do
    sed -i -E "/$STRAY_REGEX/Id" "$f"
    info "Removed 'PermitRootLogin yes' from $f"
  done

  if ! "$SSHD_BIN" -t; then
    err "sshd -t failed for the new configuration"
    exit 1
  fi
  info "sshd -t passed"

  if ! effective_ok; then
    err "Effective config still allows password or root login (is 'Include $SSHD_DROPIN_DIR/*.conf' missing or after other settings in $SSHD_CONFIG?)"
    exit 1
  fi
  info "Effective config: PasswordAuthentication no, PermitRootLogin no"

  if ! reload_sshd; then
    err "sshd reload failed"
    exit 1
  fi
  info "sshd reloaded (existing sessions are unaffected)"
  ROLLBACK_ARMED=false
else
  info "SSH already hardened; nothing to change"
fi

if [[ "$LOCK_ROOT" == "true" ]]; then
  if [[ "$(passwd -S root | awk '{print $2}')" == "L" ]]; then
    info "Root password already locked"
  else
    passwd -l root >/dev/null
    info "Root password locked"
  fi
fi

echo
info "Done. Before closing this session, open a second terminal and confirm: ssh $DEPLOY_USER@<host> (key login works)"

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
#   1. Refuses to run unless ~$DEPLOY_USER/.ssh/authorized_keys has a parseable public key,
#      sshd lets $DEPLOY_USER use public keys, and the operator confirms key login works
#      from a second session (--yes skips the prompt), so nobody is locked out.
#   2. Writes /etc/ssh/sshd_config.d/00-castle-hardening.conf (PasswordAuthentication no,
#      PermitRootLogin no, KbdInteractiveAuthentication no). sshd uses the first value it
#      reads and drop-ins are read in name order, so 00- wins over 50-cloud-init.conf.
#   3. Removes stray `PermitRootLogin yes` lines from sshd_config and other drop-ins.
#   4. Refuses if any Match block sets password/keyboard-interactive/root login to anything
#      but "no" (such exceptions can apply to other addresses or users), runs `sshd -t`,
#      checks the effective config with `sshd -T -C` for $DEPLOY_USER and root, then reloads sshd (existing sessions stay connected). Any failure restores every file it changed.
#   5. Optionally locks the root password (--lock-root-password).
#
# Usage: sudo ./scripts/harden-ssh.sh [--dry-run] [--lock-root-password] [--yes]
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
ASSUME_YES=false

info() { echo "  ✓ $*"; }
warn() { echo "  ! $*"; }
err()  { echo "  ✗ $*" >&2; }

usage() {
  cat <<EOF
Usage: sudo $0 [--dry-run] [--lock-root-password] [--yes]

  --dry-run             Report what would change; modify nothing
  --lock-root-password  Also lock the root account password (passwd -l root)
  --yes                 Skip the "key login confirmed from a second session" prompt

Environment overrides: DEPLOY_USER (default deployuser), SSHD_CONFIG,
SSHD_DROPIN_DIR, SSH_BACKUP_DIR. All sshd checks use -f "$SSHD_CONFIG".
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --help|-h)              usage; exit 0 ;;
    --dry-run)              DRY_RUN=true ;;
    --lock-root-password)   LOCK_ROOT=true ;;
    --yes|-y)               ASSUME_YES=true ;;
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
SSHD_BIN="$(command -v sshd || echo /usr/sbin/sshd)"

# Accept only a line that ssh-keygen can parse as a public key (options before the key type are skipped).
has_valid_key() {
  local line key
  [[ -r "$AUTH_KEYS" ]] || return 1
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ "$line" =~ ^[[:space:]]*# || -z "${line//[[:space:]]/}" ]] && continue
    key="$(awk '{for(i=1;i<=NF;i++) if($i ~ /^(ssh-|ecdsa-|sk-)/){print $i" "$(i+1); exit}}' <<<"$line")"
    [[ -n "${key// /}" ]] || continue
    ssh-keygen -l -f /dev/stdin <<<"$key" >/dev/null 2>&1 && return 0
  done <"$AUTH_KEYS"
  return 1
}
if ! has_valid_key; then
  err "$AUTH_KEYS is missing, unreadable or has no valid public key. Refusing to disable password login:"
  err "add a public key for $DEPLOY_USER and confirm key login first. Nothing was changed."
  exit 1
fi
info "$DEPLOY_USER has a valid public key in $AUTH_KEYS"

sshd_t() { "$SSHD_BIN" -t -f "$SSHD_CONFIG"; }
# `sshd -T -C` can only test one connection at a time, so address/host-scoped Match blocks
# (e.g. `Match Address 203.0.113.0/24`) would stay invisible. Instead, list any Match-block
# line that sets an authentication directive to something other than "no".
# Walks the config and every Include (recursively), carrying Match context across files.
# Conservative: once a Match line was seen, it stays active for the rest of the walk,
# including inside included files and after an include returns.
IN_MATCH=false
scan_conf() {
  local f="$1" depth="$2" line key rest pat inc pats
  [[ -f "$f" && "$depth" -lt 8 ]] || return 0
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "$line" || "$line" == \#* ]] && continue
    key="${line%%[[:space:]=]*}"
    rest="${line#"$key"}"; key="${key,,}"; rest="${rest#"${rest%%[![:space:]=]*}"}"
    rest="${rest#=}"; rest="${rest#"${rest%%[![:space:]]*}"}"
    case "$key" in
      match) IN_MATCH=true ;;
      include)
        # Patterns may be quoted (and contain spaces); relative ones are resolved against /etc/ssh like sshd does.
        pats=()
        while [[ "$rest" =~ ^\"([^\"]*)\"[[:space:]]*(.*)$ || "$rest" =~ ^([^[:space:]\"]+)[[:space:]]*(.*)$ ]]; do
          pats+=("${BASH_REMATCH[1]}"); rest="${BASH_REMATCH[2]}"
        done
        for pat in "${pats[@]}"; do
          [[ "$pat" == /* ]] || pat="/etc/ssh/$pat"
          while IFS= read -r inc; do scan_conf "$inc" $((depth + 1)); done < <(compgen -G "$pat" || true)
        done ;;
      passwordauthentication|kbdinteractiveauthentication|challengeresponseauthentication|permitrootlogin)
        if [[ "$IN_MATCH" == "true" && "${rest%%[[:space:]]*}" != "no" ]]; then
          echo "$f: $line"
        fi ;;
    esac
  done <"$f"
}
match_conflicts() {
  IN_MATCH=false
  scan_conf "$SSHD_CONFIG" 0
  # Drop-ins not reachable through Include are not read by sshd, so they are not scanned.
}
# Effective settings for one connecting user; -C makes sshd evaluate Match blocks.
sshd_for() { "$SSHD_BIN" -T -f "$SSHD_CONFIG" -C "user=$1,host=localhost,addr=127.0.0.1" 2>/dev/null; }

if ! sshd_t; then
  err "Current sshd configuration is invalid; fix it before hardening. Nothing was changed."
  exit 1
fi
# Capture first: grep -q closing the pipe would SIGPIPE sshd and trip pipefail.
CONFLICTS="$(match_conflicts)"
if [[ -n "$CONFLICTS" ]]; then
  err "A Match block re-enables password, keyboard-interactive or root login:"
  while IFS= read -r line; do err "  $line"; done <<<"$CONFLICTS"
  err "Remove or change those lines first (they can apply to other addresses/users). Nothing was changed."
  exit 1
fi
if ! grep -qix 'pubkeyauthentication yes' <<<"$(sshd_for "$DEPLOY_USER")"; then
  err "sshd does not allow public key authentication for $DEPLOY_USER (PubkeyAuthentication no?). Nothing was changed."
  exit 1
fi

DESIRED="$(mktemp)"
trap 'rm -f "$DESIRED"' EXIT
cat >"$DESIRED" <<'EOF'
# Managed by scripts/harden-ssh.sh. Drop-ins are read in name order and sshd keeps the
# first value, so this file overrides the provider's 50-cloud-init.conf.
PasswordAuthentication no
KbdInteractiveAuthentication no
ChallengeResponseAuthentication no
PermitRootLogin no
EOF

# Password, keyboard-interactive and root login must be off globally and for the
# deploy user and root once Match blocks are applied; the deploy user must still allow keys.
effective_ok() {
  local out who kbd
  [[ -z "$(match_conflicts)" ]] || return 1
  for who in "" "$DEPLOY_USER" root; do
    if [[ -z "$who" ]]; then
      out="$("$SSHD_BIN" -T -f "$SSHD_CONFIG" 2>/dev/null)" || return 1
    else
      out="$(sshd_for "$who")" || return 1
    fi
    grep -qix 'passwordauthentication no' <<<"$out" || return 1
    grep -qix 'permitrootlogin no' <<<"$out" || return 1
    # Older OpenSSH reports the alias name.
    kbd="$(grep -iE '^(kbdinteractiveauthentication|challengeresponseauthentication) ' <<<"$out" || true)"
    [[ -n "$kbd" ]] && ! grep -qiE ' no$' <<<"$kbd" && return 1
  done
  grep -qix 'pubkeyauthentication yes' <<<"$(sshd_for "$DEPLOY_USER")"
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

if [[ "$NEEDS_CHANGE" == "true" && "$ASSUME_YES" != "true" ]]; then
  if [[ ! -t 0 ]]; then
    err "Not interactive: confirm key login works, then re-run with --yes. Nothing was changed."
    exit 1
  fi
  read -r -p "  Have you confirmed key login as $DEPLOY_USER from a SECOND session? [y/N] " reply
  if [[ ! "$reply" =~ ^[Yy]$ ]]; then
    err "Aborted; nothing was changed."
    exit 1
  fi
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
  if sshd_t; then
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
trap 'exit 130' HUP INT TERM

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

  if ! sshd_t; then
    err "sshd -t failed for the new configuration"
    exit 1
  fi
  info "sshd -t passed"

  if ! effective_ok; then
    err "Effective config still allows password, keyboard-interactive or root login for $DEPLOY_USER/root, or blocks key login (a Match block or earlier directive? is 'Include $SSHD_DROPIN_DIR/*.conf' missing or after other settings in $SSHD_CONFIG?)"
    exit 1
  fi
  info "Effective config (global, $DEPLOY_USER, root): password/keyboard-interactive/root login off, key login on"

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

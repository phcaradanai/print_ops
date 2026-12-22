#!/bin/sh
# PrintOps CUPS station bootstrap.
#
# Why this exists: CUPS authorizes queue management (CUPS-Add-Modify-Printer,
# Resume-Printer, CUPS-Accept-Jobs) with a *system* user that belongs to the
# scheduler's administrator group — the group named in `SystemGroup`, `lpadmin`
# on Debian/Ubuntu, which cupsd.conf refers to as @SYSTEM. The PrintOps dashboard
# account (`sysadmin@printerops.local`) is a row in PrintOps' own database and is
# never a CUPS user, so CUPS answers HTTP 401 and the app can only reply
# `403 CUPS_ADMIN_REQUIRED`. Nothing the web UI does can create that system user:
# it lives in the CUPS container's /etc/passwd, not in a volume.
#
# So the station's own deployment provisions it. This script runs as the CUPS
# container's entrypoint, creates or repairs the administrator account from the
# stack environment, and then execs the image's real start command. The PrintOps
# app reads the same CUPS_ADMIN_USER/CUPS_ADMIN_PASSWORD, which makes the account
# "deployment managed": the Add-printer dialog then needs no typing and no
# command on the host.
#
# Environment:
#   CUPS_ADMIN_USER           user name to create/repair   (default: printops)
#   CUPS_ADMIN_PASSWORD       its password (see ..._FILE for a Docker secret)
#   CUPS_ADMIN_PASSWORD_FILE  file holding the password     (default: /run/secrets/cups_admin_password)
#   CUPS_ADMIN_GROUP          administrator group          (default: lpadmin)
#
# The script must never keep CUPS from starting: if the account cannot be created
# the station still prints, and the app reports the rejected account with its own
# guidance instead of the whole container crash-looping on an auth problem.

set -u

log() {
  printf '[cups-bootstrap] %s\n' "$*"
}

admin_user="${CUPS_ADMIN_USER:-printops}"
admin_group="${CUPS_ADMIN_GROUP:-lpadmin}"
admin_password="${CUPS_ADMIN_PASSWORD:-}"
password_file="${CUPS_ADMIN_PASSWORD_FILE:-/run/secrets/cups_admin_password}"

if [ -z "$admin_password" ] && [ -f "$password_file" ]; then
  admin_password="$(tr -d '\r\n' < "$password_file")"
fi

ensure_admin_account() {
  if [ -z "$admin_user" ]; then
    log 'CUPS_ADMIN_USER is empty; skipping administrator provisioning'
    return 0
  fi

  if id "$admin_user" >/dev/null 2>&1; then
    log "user $admin_user already exists"
  elif command -v useradd >/dev/null 2>&1; then
    useradd -m -s /bin/sh -G "$admin_group" "$admin_user" >/dev/null 2>&1 || {
      log "useradd failed for $admin_user; starting CUPS without the account"
      return 0
    }
    log "created user $admin_user"
  elif command -v adduser >/dev/null 2>&1; then
    adduser -D -G "$admin_group" "$admin_user" >/dev/null 2>&1 || {
      log "adduser failed for $admin_user; starting CUPS without the account"
      return 0
    }
    log "created user $admin_user"
  else
    log 'neither useradd nor adduser is available; cannot provision the CUPS account'
    return 0
  fi

  # Idempotent repair: a pre-existing user may be missing the group, and the
  # group may be missing entirely on a stripped image.
  if ! getent group "$admin_group" >/dev/null 2>&1; then
    if command -v groupadd >/dev/null 2>&1; then groupadd "$admin_group" >/dev/null 2>&1 || true; fi
  fi
  if command -v usermod >/dev/null 2>&1; then
    usermod -aG "$admin_group" "$admin_user" >/dev/null 2>&1 || log "could not add $admin_user to $admin_group"
  elif command -v adduser >/dev/null 2>&1; then
    adduser "$admin_user" "$admin_group" >/dev/null 2>&1 || log "could not add $admin_user to $admin_group"
  fi

  if [ -n "$admin_password" ]; then
    if printf '%s:%s\n' "$admin_user" "$admin_password" | chpasswd >/dev/null 2>&1; then
      log "password set for $admin_user"
    else
      log "could not set the password for $admin_user; CUPS will reject Basic authentication"
    fi
  else
    log 'no CUPS administrator password configured; only a passwordless/peer-auth account could work'
  fi

  log "administrator account ready: $(id "$admin_user" 2>/dev/null || echo "$admin_user")"
}

ensure_admin_account

# Hand over to whatever the image normally runs. Images built on top of the
# Debian/Alpine CUPS base start cupsd through their own entrypoint script; when
# the entrypoint is the scheduler binary itself the image's CMD/args carry the
# flags. Every branch ends in exec so cupsd keeps PID 1 and signals work.
for candidate in /entrypoint.sh /docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh; do
  if [ -x "$candidate" ]; then
    log "starting CUPS through $candidate $*"
    exec "$candidate" "$@"
  fi
done

case "${1:-}" in
  '')
    log 'starting /usr/sbin/cupsd -f'
    exec /usr/sbin/cupsd -f
    ;;
  -*)
    log "starting /usr/sbin/cupsd $*"
    exec /usr/sbin/cupsd "$@"
    ;;
  *)
    log "starting $*"
    exec "$@"
    ;;
esac

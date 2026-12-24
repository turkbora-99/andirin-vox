#!/bin/sh
set -eu

: "${TURN_SHARED_SECRET:?TURN_SHARED_SECRET is required}"
: "${TURN_REALM:?TURN_REALM is required}"
: "${TURN_EXTERNAL_IP:?TURN_EXTERNAL_IP is required}"

case "$TURN_SHARED_SECRET" in
  *[!A-Fa-f0-9]*|'') echo "TURN_SHARED_SECRET must be hexadecimal" >&2; exit 1 ;;
esac
case "$TURN_REALM" in
  *[!A-Za-z0-9.-]*|'') echo "TURN_REALM must be a hostname-like value" >&2; exit 1 ;;
esac

escape_sed() { printf '%s' "$1" | sed 's/[\\&|]/\\&/g'; }
secret=$(escape_sed "$TURN_SHARED_SECRET")
realm=$(escape_sed "$TURN_REALM")
external_ip=$(escape_sed "$TURN_EXTERNAL_IP")

sed \
  -e "s|@@TURN_SHARED_SECRET@@|$secret|g" \
  -e "s|@@TURN_REALM@@|$realm|g" \
  -e "s|@@TURN_EXTERNAL_IP@@|$external_ip|g" \
  /etc/coturn/turnserver.conf.template > /tmp/turnserver.conf

exec turnserver --config-file=/tmp/turnserver.conf

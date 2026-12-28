#!/usr/bin/env bash
# Run inside the isolated CI container. No network, AWS credentials or Docker socket.
set -euo pipefail
test -f /.dockerenv
test ! -S /var/run/docker.sock
touch /etc/ledgerflow/rds.p12

aws() {
  case "$1" in
    ecr) echo test-login ;;
    ssm) printf 'DB_URL=jdbc:mysql://test/db?sslMode=VERIFY_IDENTITY\nREDIS_URL=rediss://test\n' ;;
    *) return 1 ;;
  esac
}

docker() {
  echo "$*" >> /run/actions
  case "$1" in
    login) cat >/dev/null ;;
    container) test -f "/run/$3" ;;
    rename) mv "/run/$2" "/run/$3" ;;
    run) touch /run/ledgerflow ;;
    rm) rm -f "/run/${!#}" ;;
    pull|start|stop) return 0 ;;
    *) return 1 ;;
  esac
}
curl() { test "$READY" = yes; }
sleep() { :; }
export -f aws docker curl sleep
image="123456789012.dkr.ecr.us-east-1.amazonaws.com/ledgerflow@sha256:$(printf 'a%.0s' {1..64})"
touch /run/ledgerflow
READY=yes bash scripts/rollout.sh "$image" us-east-1
grep -q '^rm ledgerflow-previous' /run/actions
test ! -e /run/ledgerflow-previous
if READY=no bash scripts/rollout.sh "$image" us-east-1; then
  echo 'Expected failed readiness to fail deployment' >&2
  exit 1
fi
grep -q '^start ledgerflow$' /run/actions
test -e /run/ledgerflow
test ! -e /run/ledgerflow-previous
echo 'Release and rollback simulation passed'

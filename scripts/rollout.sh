#!/usr/bin/env bash
# Invoked by Systems Manager on the deployment host, as root.
set -euo pipefail
umask 077
image=$1
region=$2
[[ $image =~ ^[0-9]{12}\.dkr\.ecr\.[a-z0-9-]+\.amazonaws\.com/ledgerflow@sha256:[a-f0-9]{64}$ ]]
[[ $region =~ ^[a-z0-9-]+$ ]]
export AWS_DEFAULT_REGION=$region
exec 9>/run/ledgerflow.lock
flock -n 9
work=$(mktemp -d /run/ledgerflow.XXXXXX)
trap 'rm -f "$work/env" "$work/config.json"; rmdir "$work"' EXIT
export DOCKER_CONFIG=$work
registry=${image%%/*}
aws ecr get-login-password | docker login --username AWS --password-stdin "$registry"
docker pull "$image"
aws ssm get-parameter --name /ledgerflow/production/env --with-decryption --query Parameter.Value --output text > "$work/env"
grep -q '^DB_URL=jdbc:mysql:.*sslMode=VERIFY_IDENTITY' "$work/env"
grep -q '^REDIS_URL=rediss://' "$work/env"
test -r /etc/ledgerflow/rds.p12
if docker container inspect ledgerflow-previous >/dev/null 2>&1; then
  echo "Resolve unfinished deployment first" >&2
  exit 1
fi
if docker container inspect ledgerflow >/dev/null 2>&1; then
  docker rename ledgerflow ledgerflow-previous
  docker stop --time 40 ledgerflow-previous
fi
if docker run -d --name ledgerflow --restart unless-stopped --read-only --tmpfs /tmp \
    --cap-drop ALL --security-opt no-new-privileges:true --memory 1g \
    --mount type=bind,source=/etc/ledgerflow/rds.p12,target=/app/rds.p12,readonly \
    --env-file "$work/env" -p 127.0.0.1:8180:8080 "$image"; then
  for i in {1..45}; do
    if curl -fsS --max-time 3 http://127.0.0.1:8180/actuator/health/readiness >/dev/null; then
      docker rm ledgerflow-previous 2>/dev/null || true
      exit 0
    fi
    sleep 3
  done
fi
docker rm -f ledgerflow || true
if docker container inspect ledgerflow-previous >/dev/null 2>&1; then
  docker rename ledgerflow-previous ledgerflow
  docker start ledgerflow
fi
exit 1

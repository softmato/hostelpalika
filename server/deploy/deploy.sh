#!/usr/bin/env bash
# deploy.sh <git-sha> [api|web] — roll the API (default) or the website on the VPS to
# ghcr.io/softmato/hostelpalika-<api|web>:<sha> with no gap. CI (server.yml and web.yml,
# job "deploy") copies server/deploy/ to ~/hostelpalika/incoming/ and runs this; by hand
# (rollback) it is the same command with an older sha:
# `bash ~/hostelpalika/deploy/deploy.sh <old-sha> [web]`.
#
# Layout on the VPS:  ~/hostelpalika/.env            (secrets, mode 600, never in git)
#                     ~/hostelpalika/deploy/         (compose.yaml, Caddyfile, redis.conf, this)
#                     ~/hostelpalika/deployed.txt    (current sha, then the one before;
#                                                     deployed-web.txt for the website)
#                     ~/hostelpalika/certs/          (Cloudflare origin certificate + key)
#
# Order: config in place → Redis up → indexes (only ever create) → new replicas beside
# the old → wait healthy → old ones drain on SIGTERM (Caddy retries on the others) →
# Caddy up/reloaded → deep health through Caddy. Any failure before the old replicas
# stop leaves the old release serving.
set -euo pipefail

TAG=${1:?usage: deploy.sh <git-sha> [api|web]}
SVC=${2:-api}
ROOT=${HOSTELPALIKA_ROOT:-$HOME/hostelpalika}
case $SVC in
  api) REPLICAS=${API_REPLICAS:-1} REPO=${API_IMAGE:-ghcr.io/softmato/hostelpalika-api} RECORD=$ROOT/deployed.txt ;;
  web) REPLICAS=1 REPO=${WEB_IMAGE:-ghcr.io/softmato/hostelpalika-web} RECORD=$ROOT/deployed-web.txt ;;
  *) echo "unknown service '$SVC' (api or web)" >&2; exit 2 ;;
esac
HEALTH_WAIT=${HEALTH_WAIT:-120}
SRC=$(cd "$(dirname "$0")" && pwd)
DST=$ROOT/deploy

log() { printf '%s deploy %s %s: %s\n' "$(date -u +%FT%TZ)" "$SVC" "$TAG" "$*"; }
die() { log "FAILED: $*"; exit 1; }

[ -f "$ROOT/.env" ] || die "$ROOT/.env is missing"
grep -Eq '^REDIS_PASSWORD=[0-9a-f]{32,}$' "$ROOT/.env" || die "REDIS_PASSWORD (hex, 32+ chars: openssl rand -hex 32) is missing from $ROOT/.env"

# 1. Config. Files are rewritten in place (same inode): Docker bind-mounts single
#    files by inode, so replacing one would leave Caddy reading the old copy.
mkdir -p "$DST" "$ROOT/certs"
caddy_changed=0 redis_changed=0
for f in compose.yaml Caddyfile redis.conf redis-cache.conf deploy.sh; do
  [ "$SRC" = "$DST" ] && break
  [ -f "$SRC/$f" ] || continue
  if ! cmp -s "$SRC/$f" "$DST/$f"; then
    [ "$f" = Caddyfile ] && [ -s "$DST/$f" ] && cp "$DST/$f" "$DST/Caddyfile.prev"
    [ -f "$DST/$f" ] || : >"$DST/$f"
    cat "$SRC/$f" >"$DST/$f"
    case $f in Caddyfile) caddy_changed=1 ;; redis.conf | redis-cache.conf) redis_changed=1 ;; esac
    log "updated $f"
  fi
done
cd "$DST"
# The other service keeps the release it runs: compose must never see it as changed.
if [ "$SVC" = api ]; then
  export API_TAG=$TAG WEB_TAG; WEB_TAG=$(head -n1 "$ROOT/deployed-web.txt" 2>/dev/null || echo latest)
else
  export WEB_TAG=$TAG API_TAG; API_TAG=$(head -n1 "$ROOT/deployed.txt" 2>/dev/null || echo latest)
fi
# The VPS .env feeds compose interpolation too (REDIS_PASSWORD).
dc() { docker compose --env-file "$ROOT/.env" -f compose.yaml "$@"; }

# 2. Image. Pulled, never built here: the VPS's memory belongs to the running API.
#    An image already here will do: by hand (a rollback, a restart for a new .env) there
#    is no registry login, which CI brings with it.
log "pulling"
dc pull --quiet "$SVC" || docker image inspect "$REPO:$TAG" >/dev/null 2>&1 || die "no image $REPO:$TAG here, and it cannot be pulled"

# 3. Redis first: the new replicas need it, and --no-deps below skips the wait.
dc up -d --no-deps redis redis-cache
[ "$redis_changed" = 1 ] && { log "redis config changed, restarting redis"; dc restart redis redis-cache; }

if [ "$SVC" = api ]; then
  # 4. Indexes are a migration (RULES.md §6): create-only and idempotent, so it runs
  #    every deploy. A failure (a unique index the data breaks) stops here.
  log "indexes"
  dc run --rm --no-deps --entrypoint indexes api || die "indexes failed; old release still serving"
else
  # 4. This release's build files go into the volume Caddy serves, beside the older
  #    ones: during the roll, and for tabs left open, both releases' files answer.
  #    Files no release has shipped for 30 days go.
  log "static files"
  docker run --rm --user 0 --entrypoint sh -v hostelpalika_web_static:/out "$REPO:$TAG" -c \
    'mkdir -p /out/_next/static && cp -r /app/apps/web/.next/static/. /out/_next/static/ && find /out/_next/static -type f -mtime +30 -delete' \
    || die "static files failed; old release still serving"
fi

# 5. New replicas beside the old ones.
old=$(dc ps -q "$SVC" || true)
n_old=$(printf '%s\n' "$old" | grep -c . || true)
log "starting $REPLICAS new replica(s) beside $n_old old"
dc up -d --no-deps --no-recreate --scale "$SVC=$((n_old + REPLICAS))" "$SVC"
new=$(dc ps -q "$SVC" | grep -vxF -f <(printf '%s\n' "$old" | grep .) || true)
[ -n "$new" ] || die "no new replica was created"

deadline=$((SECONDS + HEALTH_WAIT))
for id in $new; do
  while :; do
    s=$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null || echo gone)
    [ "$s" = healthy ] && break
    if [ "$s" = unhealthy ] || [ "$s" = gone ] || [ $SECONDS -ge $deadline ]; then
      docker logs --tail 50 "$id" 2>&1 || true
      # shellcheck disable=SC2086
      docker rm -f $new >/dev/null 2>&1 || true
      die "new replica $id is $s; removed the new ones, old release still serving"
    fi
    sleep 2
  done
done
log "new replica(s) healthy"

# 6. Old replicas drain: SIGTERM, in-flight requests finish (shutdownGrace 25 s),
#    Caddy sends new requests to the healthy ones.
if [ -n "$old" ]; then
  # shellcheck disable=SC2086
  docker stop -t 30 $old >/dev/null
  # shellcheck disable=SC2086
  docker rm $old >/dev/null
  log "old replica(s) stopped"
fi

# 7. Caddy: started on the first deploy, recreated if compose changed it, reloaded
#    (no dropped connections) if only the Caddyfile changed.
dc up -d --no-deps caddy
if [ "$caddy_changed" = 1 ]; then
  log "Caddyfile changed, reloading"
  dc exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
fi

# 7b. A new Caddyfile must leave the API's public name answering, with a certificate
#     everyone trusts (no -k), whichever service this roll-out is for. If not, the
#     previous Caddyfile goes back at once (the website roll of 2026-12-22 broke it).
if [ "$caddy_changed" = 1 ] && [ -s "$DST/Caddyfile.prev" ]; then
  api_host=$(dc exec -T caddy printenv API_HOST 2>/dev/null | tr -d '\r' || true)
  api_host=${api_host:-api.hostelpalika.com}
  api_ok=0
  for _ in 1 2 3 4 5; do
    if curl -fsS --max-time 3 --resolve "$api_host:443:127.0.0.1" "https://$api_host/api/v1/health" >/dev/null; then api_ok=1; break; fi
    sleep 1
  done
  if [ "$api_ok" = 0 ]; then
    cat "$DST/Caddyfile.prev" >"$DST/Caddyfile"
    dc exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
    die "$api_host stopped answering with the new Caddyfile; the previous one is back"
  fi
fi

# 8. Deep health through Caddy (Mongo + Redis pinged). On a first deploy Caddy is
#    still getting its certificate, which outlasted a 30 s loop on 2026-11-09, so the
#    wait is HEALTH_WAIT like the replicas'.
if [ "$SVC" = api ]; then
  host=$(dc exec -T caddy printenv API_HOST 2>/dev/null | tr -d '\r' || true)
  url="https://${host:-api.hostelpalika.com}/api/v1/health?deep=1" insecure=()
else
  # The origin certificate is Cloudflare's own, which only Cloudflare trusts.
  host=${WEB_HOST:-hostelpalika.com}
  url="https://$host/api/v1/health" insecure=(-k)
fi
host=${host:-api.hostelpalika.com}
ok=0
deadline=$((SECONDS + HEALTH_WAIT))
while [ $SECONDS -lt "$deadline" ]; do
  if curl -fsS --max-time 5 "${insecure[@]}" --resolve "$host:443:127.0.0.1" "$url" >/dev/null; then
    ok=1; break
  fi
  sleep 2
done
[ "$ok" = 1 ] || die "health through Caddy failed after the roll; roll back: bash $DST/deploy.sh $(head -n1 "$RECORD" 2>/dev/null || echo '<previous-sha>') $SVC"

# 9. Record, then keep only this image and the previous one (rollback) on disk.
prev=$(head -n1 "$RECORD" 2>/dev/null || true)
if [ "$prev" = "$TAG" ]; then
  prev=$(sed -n 2p "$RECORD") # a restart: the way back stays the release before
else
  printf '%s\n%s\n' "$TAG" "$prev" | grep . >"$RECORD"
fi
# grep finding nothing to remove (the first release) exits 1; that is not a failure.
docker images "$REPO" --format '{{.Tag}}' | { grep -vxF -e "$TAG" -e "${prev:-none}" -e latest || true; } \
  | while read -r t; do docker rmi "$REPO:$t" >/dev/null 2>&1 || true; done
docker image prune -f >/dev/null
log "done (previous: ${prev:-none})"

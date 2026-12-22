#!/usr/bin/env bash
# smoke-image.sh <image> — boots the site image as production runs it, with throwaway
# settings that open nothing real, and opens the pages that need its native parts.
set -euo pipefail
IMAGE=${1:?usage: smoke-image.sh <image>}
NAME=web-smoke
finish() { local rc=$?; [ $rc = 0 ] || docker logs --tail 60 $NAME; docker rm -f $NAME >/dev/null 2>&1; exit $rc; }
trap finish EXIT
docker rm -f $NAME >/dev/null 2>&1 || true
r() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
secret=$(r)
docker run -d --name $NAME -p 127.0.0.1:3300:3000 --memory 1g --cap-drop ALL --security-opt no-new-privileges:true \
  -e APP_URL=https://hostelpalika.com -e NEXT_PUBLIC_APP_URL=https://hostelpalika.com \
  -e API_URL="${SMOKE_API_URL:-https://api.hostelpalika.com}" -e REVALIDATE_SECRET="$secret" \
  -e MONGODB_URI=mongodb://127.0.0.1:1/none -e JWT_ACCESS_SECRET="$(r)" -e JWT_REFRESH_SECRET="$(r)" -e CRON_SECRET="$(r)" \
  -e R2_ENDPOINT=https://r2.invalid -e R2_ACCESS_KEY_ID=x -e R2_SECRET_ACCESS_KEY=x -e R2_BUCKET_PUBLIC=x -e R2_BUCKET_PRIVATE=x \
  "$IMAGE" >/dev/null
base=http://127.0.0.1:3300
for _ in $(seq 1 60); do curl -fsS "$base/api/v1/health" >/dev/null 2>&1 && break; sleep 1; done

open() { # path, expected type, smallest size
  local got type size
  got=$(curl -sS --max-time 60 -o /dev/null -w '%{http_code} %{content_type} %{size_download} %{time_total}' "$base$1")
  type=$(cut -d' ' -f2- <<<"$got"); size=$(awk '{print $(NF-1)}' <<<"$got")
  echo "$1 → $got"
  [[ $got == 200* && $type == $2* && $size -ge $3 ]] || { echo "FAILED: $1"; exit 1; }
}
open /api/v1/health application/json 20
open / text/html 20000
open /hostels text/html 20000
open /login text/html 5000
open /app text/html 500
open /app/login text/html 500
open /sitemap.xml application/xml 1000
open /robots.txt text/plain 100
open "/og?title=Smoke" image/ 5000
hostel=$(curl -fsS "$base/sitemap.xml" | grep -oE '/hostels/[a-z0-9-]+' | head -1 || true)
[ -z "$hostel" ] || open "$hostel" text/html 20000
photo=$(curl -fsS "$base/" | grep -oE '/_next/image\?url=[^" ]+' | head -1 | sed 's/&amp;/\&/g' || true)
[ -n "$photo" ] && open "$photo" image/ 500
chunk=$(curl -fsS "$base/login" | grep -oE '/_next/static/[^" \\]+\.js' | head -1)
open "$chunk" application/javascript 100
# A redirect must name the site, never the container.
to=$(curl -sS -o /dev/null -w '%{redirect_url}' -A Android "$base/get-app"); echo "/get-app → $to"
[[ $to == https://* ]] || { echo "FAILED: /get-app"; exit 1; }
to=$(curl -sS -o /dev/null -H 'Host: hostelpalika.com' -H 'X-Forwarded-Proto: https' -D - "$base/hostel-admin/dashboard" | grep -i '^location' || true); echo "/hostel-admin → $to"
[[ $to != *0.0.0.0* && $to != *localhost* && $to == *login* ]] || { echo "FAILED: portal redirect"; exit 1; }
[ "$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$base/api/revalidate")" = 401 ] || { echo "FAILED: revalidate is open"; exit 1; }
[ "$(curl -sS -o /dev/null -w '%{http_code}' -X POST -H "Authorization: Bearer $secret" "$base/api/revalidate")" = 200 ] || { echo "FAILED: revalidate"; exit 1; }
docker logs $NAME 2>&1 | grep 'build-time pages dropped (200)'
docker stats --no-stream --format 'memory {{.MemUsage}}' $NAME
echo "image size: $(docker image inspect "$IMAGE" --format '{{.Size}}' | awk '{printf "%.0f MB", $1/1e6}')"

#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
BASE_URL="${RG_BASE_URL:-http://127.0.0.1:18082}"
MODE="${RG_TEST_MODE:-closed}"
STATIC_BASE_URL="${RG_STATIC_BASE_URL:-$BASE_URL}"
[[ "$MODE" == "closed" || "$MODE" == "public" ]]
BODY="$(mktemp)"
CATALOG_HEADERS="$(mktemp)"
trap 'rm -f "$BODY" "$CATALOG_HEADERS"' EXIT

node --check "$ROOT/index.js" >/dev/null
grep -q "botPrizeImageCache" "$ROOT/index.js"
grep -q "manual-crop-v1" "$ROOT/index.js"
! grep -q "photo_ai_draft" "$ROOT/index.js"
! grep -q "photo_ai_base64" "$ROOT/index.js"
! grep -q "s\.photo_url || ''" "$ROOT/index.js"
grep -q "create_request_key" "$ROOT/index.js"
grep -q "create_request_key" "$ROOT/web/server.js"
grep -q "botPrizeImageCache" "$ROOT/index.js"
grep -q "catalog_page_" "$ROOT/index.js"
grep -q "g.status !== 'active' || !giveawayReadyForPublication(g)" "$ROOT/index.js"
for f in "$ROOT"/web/*.js; do
  case "$(basename "$f")" in
    *.backup.js) continue ;;
  esac
  node --check "$f" >/dev/null
done

code() {
  curl -sS -o "$BODY" -w '%{http_code}' "$@"
}

health_code="$(code "$BASE_URL/api/health")"
[[ "$health_code" == "200" ]]
jq -e '.ok == true and .db == true and .max_api_configured == true and (has("image_ai")|not)' "$BODY" >/dev/null

if [[ "$MODE" == "closed" ]]; then
  [[ "$(code "$BASE_URL/api/stats")" == "401" ]]
  [[ "$(code "$BASE_URL/api/giveaways?sort=new&limit=1&offset=0")" == "401" ]]
  API_NOT_AUTHORIZED=401
else
  API_NOT_AUTHORIZED=400
  stats_code="$(code "$BASE_URL/api/stats")"
[[ "$stats_code" == "200" ]]
jq -e 'has("participants") and has("completed") and has("winners")' "$BODY" >/dev/null

catalog_headers="$CATALOG_HEADERS"
catalog_code="$(curl -sS -D "$catalog_headers" -o "$BODY" -w '%{http_code}' "$BASE_URL/api/giveaways?sort=new&limit=1&offset=0")"
[[ "$catalog_code" == "200" ]]
jq -e 'type == "array" and length <= 1 and all(.[]; (has("draw_seed_secret")|not) and (has("image_token")|not) and (has("organizer_id")|not) and (has("city")|not))' "$BODY" >/dev/null
grep -qi '^X-RandGoRus-Has-More:' "$catalog_headers"
grep -qi '^X-RandGoRus-Page-Limit: 1' "$catalog_headers"
fi

[[ "$(code "$BASE_URL/api/me")" == "401" ]]
[[ "$(code "$BASE_URL/api/admin/summary")" == "401" ]]
[[ "$(code "$BASE_URL/api/channels/connection-status")" == "401" ]]
[[ "$(code -X POST -H 'content-type: application/json' --data '{}' "$BASE_URL/api/image/process")" == "$(if [[ "$MODE" == "closed" ]]; then echo 401; else echo 410; fi)" ]]
oversized_auth_body="$(python3 - <<'PY'
import json
print(json.dumps({'initData':'A'*17000}))
PY
)"
oversized_auth_code="$(curl -sS -o "$BODY" -w '%{http_code}' -H 'content-type: application/json' --data "$oversized_auth_body" "$BASE_URL/api/auth/max")"
[[ "$oversized_auth_code" == "413" ]]
[[ "$(code "$BASE_URL/api/cities")" == "$(if [[ "$MODE" == "closed" ]]; then echo 401; else echo 404; fi)" ]]
[[ "$(code "$BASE_URL/api/giveaways/not-a-number")" == "$API_NOT_AUTHORIZED" ]]
[[ "$(code "$BASE_URL/api/giveaways/0")" == "$API_NOT_AUTHORIZED" ]]
[[ "$(code "$BASE_URL/api/giveaways/9999999999999999")" == "$API_NOT_AUTHORIZED" ]]
[[ "$(code "$STATIC_BASE_URL/server.js")" == "404" ]]
[[ "$(code "$STATIC_BASE_URL/server.backup.js")" == "404" ]]
[[ "$(code "$STATIC_BASE_URL/randgorus-bg.webp")" == "404" ]]
[[ "$(code "$STATIC_BASE_URL/randgorus-header.jpg")" == "404" ]]
[[ "$(code "$STATIC_BASE_URL/randgorus-header-exact.webp")" == "404" ]]
[[ "$(code "$STATIC_BASE_URL/.env")" == "404" ]]
[[ "$(code "$STATIC_BASE_URL/package.json")" == "404" ]]
[[ "$(code "$STATIC_BASE_URL/db-schema.js")" == "404" ]]
[[ "$(code "$STATIC_BASE_URL/randgorus.db")" == "404" ]]

[[ "$(code "$STATIC_BASE_URL/index.html")" == "200" ]]
[[ "$(code "$STATIC_BASE_URL/auth.js")" == "200" ]]
[[ "$(code "$STATIC_BASE_URL/app-fixes.js")" == "200" ]]
[[ "$(code "$STATIC_BASE_URL/details.js")" == "200" ]]

headers="$(curl -sSI "$STATIC_BASE_URL/index.html")"
grep -qi '^x-content-type-options: nosniff' <<<"$headers"
grep -qi '^referrer-policy: no-referrer' <<<"$headers"
grep -qi '^content-security-policy:' <<<"$headers"
grep -qi "object-src 'none'" <<<"$headers"
grep -qi "frame-ancestors 'self' https://max.ru https://\*.max.ru" <<<"$headers"

printf 'RandGoRus smoke test: OK\n'

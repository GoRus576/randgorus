#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
BASE_URL="${RG_BASE_URL:-http://127.0.0.1:8080}"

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
  curl -sS -o /tmp/randgorus-smoke-body -w '%{http_code}' "$@"
}

health_code="$(code "$BASE_URL/api/health")"
[[ "$health_code" == "200" ]]
jq -e '.ok == true and .db == true and .max_api_configured == true and has("image_ai")|not' /tmp/randgorus-smoke-body >/dev/null

stats_code="$(code "$BASE_URL/api/stats")"
[[ "$stats_code" == "200" ]]
jq -e 'has("participants") and has("completed") and has("winners")' /tmp/randgorus-smoke-body >/dev/null

catalog_headers="$(mktemp)"
catalog_code="$(curl -sS -D "$catalog_headers" -o /tmp/randgorus-smoke-body -w '%{http_code}' "$BASE_URL/api/giveaways?sort=new&limit=1&offset=0")"
[[ "$catalog_code" == "200" ]]
jq -e 'type == "array" and length <= 1 and all(.[]; (has("draw_seed_secret")|not) and (has("image_token")|not) and (has("organizer_id")|not) and (has("city")|not))' /tmp/randgorus-smoke-body >/dev/null
grep -qi '^X-RandGoRus-Has-More:' "$catalog_headers"
grep -qi '^X-RandGoRus-Page-Limit: 1' "$catalog_headers"
rm -f "$catalog_headers"

[[ "$(code "$BASE_URL/api/me")" == "401" ]]
[[ "$(code "$BASE_URL/api/admin/summary")" == "401" ]]
[[ "$(code "$BASE_URL/api/channels/connection-status")" == "401" ]]
[[ "$(code -X POST -H 'content-type: application/json' --data '{}' "$BASE_URL/api/image/process")" == "410" ]]
oversized_auth_body="$(python3 - <<'PY'
import json
print(json.dumps({'initData':'A'*17000}))
PY
)"
oversized_auth_code="$(curl -sS -o /tmp/randgorus-smoke-body -w '%{http_code}' -H 'content-type: application/json' --data "$oversized_auth_body" "$BASE_URL/api/auth/max")"
[[ "$oversized_auth_code" == "413" ]]
[[ "$(code "$BASE_URL/api/cities")" == "404" ]]
[[ "$(code "$BASE_URL/api/giveaways/not-a-number")" == "400" ]]
[[ "$(code "$BASE_URL/api/giveaways/0")" == "400" ]]
[[ "$(code "$BASE_URL/api/giveaways/9999999999999999")" == "400" ]]
[[ "$(code "$BASE_URL/server.js")" == "404" ]]
[[ "$(code "$BASE_URL/server.backup.js")" == "404" ]]
[[ "$(code "$BASE_URL/randgorus-bg.webp")" == "404" ]]
[[ "$(code "$BASE_URL/randgorus-header.jpg")" == "404" ]]
[[ "$(code "$BASE_URL/randgorus-header-exact.webp")" == "404" ]]
[[ "$(code "$BASE_URL/.env")" == "404" ]]
[[ "$(code "$BASE_URL/package.json")" == "404" ]]
[[ "$(code "$BASE_URL/db-schema.js")" == "404" ]]
[[ "$(code "$BASE_URL/randgorus.db")" == "404" ]]

[[ "$(code "$BASE_URL/index.html")" == "200" ]]
[[ "$(code "$BASE_URL/auth.js")" == "200" ]]
[[ "$(code "$BASE_URL/app-fixes.js")" == "200" ]]
[[ "$(code "$BASE_URL/details.js")" == "200" ]]

headers="$(curl -sSI "$BASE_URL/index.html")"
grep -qi '^x-content-type-options: nosniff' <<<"$headers"
grep -qi '^referrer-policy: no-referrer' <<<"$headers"
grep -qi '^content-security-policy:' <<<"$headers"
grep -qi "object-src 'none'" <<<"$headers"
grep -qi "frame-ancestors 'self' https://max.ru https://\*.max.ru" <<<"$headers"

rm -f /tmp/randgorus-smoke-body
printf 'RandGoRus smoke test: OK\n'

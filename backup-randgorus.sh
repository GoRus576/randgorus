#!/usr/bin/env bash
set -euo pipefail
umask 077

ROOT="/opt/randgorus"
BACKUP_DIR="$ROOT/data-backups"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET="$BACKUP_DIR/$STAMP"
TMP="$BACKUP_DIR/.${STAMP}.tmp"

mkdir -p "$BACKUP_DIR"
rm -rf "$TMP"
mkdir -p "$TMP"

# 1) Transactionally consistent SQLite copy.
python3 - "$ROOT/data/randgorus.db" "$TMP/randgorus.db" <<'PY'
import sqlite3, sys
src, dst = sys.argv[1], sys.argv[2]
source = sqlite3.connect(f"file:{src}?mode=ro", uri=True, timeout=30)
target = sqlite3.connect(dst, timeout=30)
try:
    source.backup(target)
    result = target.execute("PRAGMA integrity_check").fetchone()[0]
    if result != "ok":
        raise SystemExit(f"backup integrity_check failed: {result}")
finally:
    target.close()
    source.close()
PY

# 2) User prize images. Drafts are intentionally excluded.
if [ -d "$ROOT/data/prize-images" ]; then
  tar -C "$ROOT/data" -czf "$TMP/prize-images.tar.gz" prize-images
else
  mkdir -p "$TMP/empty-prize-images"
  tar -C "$TMP" -czf "$TMP/prize-images.tar.gz" empty-prize-images
  rm -rf "$TMP/empty-prize-images"
fi

# 3) Active application/runtime source required to rebuild the service.
RUNTIME_FILES=(
  index.js db-schema.js db-invariants.js draw-proof.js
  package.json package-lock.json ecosystem.config.cjs
  smoke-test.sh frontend-test.mjs schema-test.mjs invariant-test.mjs draw-proof-test.mjs
  backup-randgorus.sh maintain-randgorus.sh
  web/index.html web/actions.js web/app-fixes.js web/auth.js web/catalog.js web/details.js web/server.js web/randgorus-bg.webp
  image-ai/app.py image-ai/requirements.txt image-ai/requirements.lock.txt
)
existing_runtime=()
for rel in "${RUNTIME_FILES[@]}"; do
  [ -f "$ROOT/$rel" ] && existing_runtime+=("$rel")
done
if [ "${#existing_runtime[@]}" -gt 0 ]; then
  tar -C "$ROOT" -czf "$TMP/runtime-files.tar.gz" "${existing_runtime[@]}"
fi

# 4) Pre-downloaded AI model: runtime has no external network access by design.
AI_MODEL="$ROOT/data/rembg-models/models/u2netp/u2netp.onnx"
if [ -f "$AI_MODEL" ]; then
  mkdir -p "$TMP/ai-model"
  install -m 600 "$AI_MODEL" "$TMP/ai-model/u2netp.onnx"
  tar -C "$TMP" -czf "$TMP/ai-model.tar.gz" ai-model
  rm -rf "$TMP/ai-model"
fi

# 5) Infrastructure definitions needed for a clean-server restore.
mkdir -p "$TMP/infra"
copy_if_exists() {
  local src="$1" dst="$2"
  if [ -f "$src" ]; then install -m 600 "$src" "$TMP/infra/$dst"; fi
}
copy_if_exists /etc/systemd/system/randgorus-image-ai.service randgorus-image-ai.service
copy_if_exists /etc/systemd/system/randgorus-backup.service randgorus-backup.service
copy_if_exists /etc/systemd/system/randgorus-backup.timer randgorus-backup.timer
copy_if_exists /etc/systemd/system/randgorus-maintenance.service randgorus-maintenance.service
copy_if_exists /etc/systemd/system/randgorus-maintenance.timer randgorus-maintenance.timer
copy_if_exists /etc/nginx/sites-enabled/randgorus-web nginx-randgorus-web.conf
copy_if_exists /etc/logrotate.d/randgorus-pm2 logrotate-randgorus-pm2.conf
if find "$TMP/infra" -type f -print -quit | grep -q .; then
  tar -C "$TMP" -czf "$TMP/infra.tar.gz" infra
fi
rm -rf "$TMP/infra"

# Secrets such as .env/MAX_TOKEN are deliberately NOT copied into backups.
printf '%s\n' "$STAMP" > "$TMP/created_at_utc.txt"
printf '%s\n' 'Secrets are excluded. Restore MAX_TOKEN/ADMIN_ID through the protected .env separately.' > "$TMP/RESTORE-NOTE.txt"

# Verify archives before publishing the backup directory.
for archive in "$TMP"/*.tar.gz; do
  [ -e "$archive" ] || continue
  tar -tzf "$archive" >/dev/null
done
(
  cd "$TMP"
  sha256sum randgorus.db *.tar.gz created_at_utc.txt RESTORE-NOTE.txt > SHA256SUMS
  sha256sum -c SHA256SUMS >/dev/null
)

mv "$TMP" "$TARGET"

find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d ! -name '.*.tmp' -mtime +14 -exec rm -rf {} +
printf 'RandGoRus backup created: %s\n' "$TARGET"

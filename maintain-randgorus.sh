#!/usr/bin/env bash
set -euo pipefail
umask 077

ROOT="/opt/randgorus"
DB="$ROOT/data/randgorus.db"

python3 - "$DB" "$ROOT/data/prize-images" "$ROOT/data/prize-drafts" <<'PY'
import os, re, sqlite3, sys, time

db_path, prize_dir, draft_dir = sys.argv[1:4]
con = sqlite3.connect(db_path, timeout=30)
try:
    con.execute('PRAGMA busy_timeout=30000')
    result = con.execute('PRAGMA quick_check').fetchone()[0]
    if result != 'ok':
        raise SystemExit(f'quick_check failed: {result}')
    con.execute('PRAGMA optimize')
    row = con.execute('PRAGMA wal_checkpoint(TRUNCATE)').fetchone()
    referenced = {
        str(r[0]) for r in con.execute("SELECT image_path FROM giveaways WHERE COALESCE(image_path,'')<>''")
        if r[0]
    }
finally:
    con.close()

now = time.time()
removed_drafts = 0
removed_orphans = 0
removed_tmp = 0

os.makedirs(draft_dir, mode=0o700, exist_ok=True)
for name in os.listdir(draft_dir):
    if not re.fullmatch(r'\d+-\d+-[0-9a-f]+\.webp', name, re.I):
        continue
    p = os.path.join(draft_dir, name)
    try:
        if os.path.isfile(p) and now - os.path.getmtime(p) > 24 * 3600:
            os.unlink(p); removed_drafts += 1
    except FileNotFoundError:
        pass

os.makedirs(prize_dir, mode=0o700, exist_ok=True)
for name in os.listdir(prize_dir):
    p = os.path.join(prize_dir, name)
    try:
        if not os.path.isfile(p):
            continue
        age = now - os.path.getmtime(p)
        if re.fullmatch(r'\.\d+-[0-9a-f]+\.tmp', name, re.I) and age > 3600:
            os.unlink(p); removed_tmp += 1
        elif re.fullmatch(r'\d+\.webp', name, re.I) and name not in referenced and age > 24 * 3600:
            os.unlink(p); removed_orphans += 1
    except FileNotFoundError:
        pass

print('RandGoRus maintenance:',
      'quick_check=ok',
      'wal_checkpoint=', row,
      f'removed_drafts={removed_drafts}',
      f'removed_orphans={removed_orphans}',
      f'removed_tmp={removed_tmp}')
PY

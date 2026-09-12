import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { initializeDatabase } from './db-schema.js';

const root = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'randgorus-schema-'));

function requiredSchema(db, label) {
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x=>x.name));
  for (const t of ['users','giveaways','giveaway_participants','giveaway_winners','giveaway_draws','channels','chat_messages','admin_login_codes','web_sessions','notification_outbox','giveaway_events','bot_states']) {
    if (!tables.has(t)) throw new Error(`${label}: missing table ${t}`);
  }
  const gcols = new Set(db.prepare('PRAGMA table_info(giveaways)').all().map(x=>x.name));
  for (const c of ['channel_chat_id','timezone_offset','image_token','manual_draw_notified_at','suspended_reason','suspended_at','image_path','image_mime','image_ai_version','image_ai_processed_at','create_request_key','draw_seed_secret','draw_seed_commitment','draw_seed_committed_at','draw_protocol_version']) if (!gcols.has(c)) throw new Error(`${label}: missing giveaways.${c}`);
  const pcols = new Set(db.prepare('PRAGMA table_info(giveaway_participants)').all().map(x=>x.name));
  for (const c of ['eligible_at_draw','eligibility_checked_at','eligibility_reason']) if (!pcols.has(c)) throw new Error(`${label}: missing giveaway_participants.${c}`);
  const dcols = new Set(db.prepare('PRAGMA table_info(giveaway_draws)').all().map(x=>x.name));
  for (const c of ['eligible_participants_count','ineligible_participants_count','eligible_participants_hash','eligibility_verified','draw_seed_reveal','draw_commitment','draw_randomness_hash','draw_material_hash','algorithm','protocol_version']) if (!dcols.has(c)) throw new Error(`${label}: missing giveaway_draws.${c}`);
  const ccols = new Set(db.prepare('PRAGMA table_info(chat_messages)').all().map(x=>x.name));
  if (!ccols.has('thread_user_id')) throw new Error(`${label}: missing chat_messages.thread_user_id`);
  const indexes = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(x=>x.name));
  for (const name of ['idx_draws_one_per_giveaway','idx_giveaways_status_mode_end','idx_giveaways_create_request','idx_notification_outbox_pending','idx_chat_giveaway_id','idx_chat_private_thread']) if (!indexes.has(name)) throw new Error(`${label}: missing index ${name}`);
  const drawIndexes = db.prepare("PRAGMA index_list('giveaway_draws')").all();
  const oneDraw = drawIndexes.find(x => x.name === 'idx_draws_one_per_giveaway');
  if (!oneDraw || Number(oneDraw.unique) !== 1) throw new Error(`${label}: draw uniqueness index is not unique`);
  const giveawayIndexes = db.prepare("PRAGMA index_list('giveaways')").all();
  const createRequest = giveawayIndexes.find(x => x.name === 'idx_giveaways_create_request');
  if (!createRequest || Number(createRequest.unique) !== 1) throw new Error(`${label}: create-request index is not unique`);
  const triggers = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='trigger' AND name LIKE 'trg_%'").get().c;
  if (triggers < 38) throw new Error(`${label}: expected >=38 triggers including cleanup, got ${triggers}`);
  const integrity = db.pragma('integrity_check', { simple: true });
  if (integrity !== 'ok') throw new Error(`${label}: integrity_check=${integrity}`);
}

// 1. Completely blank installation.
const blankPath = path.join(temp, 'blank.db');
const blank = new Database(blankPath);
initializeDatabase(blank);
requiredSchema(blank, 'blank');
blank.prepare("INSERT INTO users(max_user_id,first_name) VALUES('123','Test')").run();
const idemKey = '123e4567-e89b-12d3-a456-426614174000';
blank.prepare("INSERT INTO giveaways(title,status,organizer_id,create_request_key) VALUES('Idempotent','pending','123',?)").run(idemKey);
let duplicateCreateBlocked = false;
try { blank.prepare("INSERT INTO giveaways(title,status,organizer_id,create_request_key) VALUES('Duplicate','pending','123',?)").run(idemKey); } catch { duplicateCreateBlocked = true; }
if (!duplicateCreateBlocked) throw new Error('blank: duplicate create_request_key was not blocked');
const blankGiveawayId = Number(blank.prepare("INSERT INTO giveaways(title,status,organizer_id) VALUES('Fresh install','pending','123')").run().lastInsertRowid);
// Simulate an old installation that still contains a non-Moscow timezone.
blank.exec(`
  DROP TRIGGER IF EXISTS trg_giveaway_valid_timezone_update;
  DROP TRIGGER IF EXISTS trg_giveaway_terms_lock;
  DROP TRIGGER IF EXISTS trg_finished_giveaway_immutable;
`);
blank.prepare('UPDATE giveaways SET timezone_offset=240 WHERE id=?').run(blankGiveawayId);
initializeDatabase(blank);
requiredSchema(blank, 'blank-remigrate');
const blankNonMsk = Number(blank.prepare('SELECT COUNT(*) c FROM giveaways WHERE COALESCE(timezone_offset,180)<>180').get().c || 0);
if (blankNonMsk !== 0) throw new Error(`blank-remigrate: expected MSK normalization, got ${blankNonMsk} non-MSK rows`);
blank.close();

// 2. Upgrade a transactionally consistent copy of the current production DB when readable.
const sourcePath = path.join(root, 'data', 'randgorus.db');
let productionReadable = false;
try { fs.accessSync(sourcePath, fs.constants.R_OK); productionReadable = fs.statSync(sourcePath).size > 0; } catch {}
if (productionReadable) {
  const copyPath = path.join(temp, 'upgrade.db');
  const src = new Database(sourcePath, { readonly: true, fileMustExist: true });
  const before = {};
  for (const t of ['users','giveaways','giveaway_participants','giveaway_winners','giveaway_draws']) {
    try { before[t] = src.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c; } catch { before[t] = null; }
  }
  await src.backup(copyPath);
  src.close();

  const copy = new Database(copyPath);
  // Simulate a legacy database that still has a non-Moscow contest timezone.
  // Remove only old timezone/immutability guards in this temporary test copy,
  // then verify initializeDatabase() normalizes it back to MSK (UTC+3).
  copy.exec(`
    DROP TRIGGER IF EXISTS trg_giveaway_valid_timezone_update;
    DROP TRIGGER IF EXISTS trg_giveaway_terms_lock;
    DROP TRIGGER IF EXISTS trg_finished_giveaway_immutable;
  `);
  const legacyRow = copy.prepare('SELECT id FROM giveaways ORDER BY id LIMIT 1').get();
  if (legacyRow) copy.prepare('UPDATE giveaways SET timezone_offset=240 WHERE id=?').run(legacyRow.id);
  initializeDatabase(copy);
  requiredSchema(copy, 'upgrade');
  const nonMsk = Number(copy.prepare('SELECT COUNT(*) c FROM giveaways WHERE COALESCE(timezone_offset,180)<>180').get().c || 0);
  if (nonMsk !== 0) throw new Error(`upgrade: expected all contests normalized to MSK, got ${nonMsk} non-MSK rows`);
  for (const [t, expected] of Object.entries(before)) {
    if (expected === null) continue;
    const actual = copy.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
    if (actual !== expected) throw new Error(`upgrade: row count changed for ${t}: ${expected} -> ${actual}`);
  }
  copy.close();
}

fs.rmSync(temp, { recursive: true, force: true });
console.log('RandGoRus schema migration test: OK');

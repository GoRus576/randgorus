import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { applyDatabaseInvariants } from './db-invariants.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'randgorus-invariants-'));
const dbPath = path.join(dir, 'test.db');
const db = new Database(dbPath);
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  max_user_id TEXT UNIQUE NOT NULL,
  first_name TEXT
);
CREATE TABLE giveaways (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  city TEXT,
  prize TEXT,
  start_date TEXT,
  end_date TEXT,
  winners_count INTEGER DEFAULT 1,
  status TEXT DEFAULT 'active',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  geography_type TEXT,
  region TEXT,
  delivery_type TEXT,
  image_url TEXT,
  channel_url TEXT,
  organizer_id TEXT,
  winner_mode TEXT DEFAULT 'auto',
  end_time TEXT DEFAULT '',
  channel_chat_id INTEGER,
  timezone_offset INTEGER DEFAULT 180,
  image_token TEXT DEFAULT '',
  manual_draw_notified_at TEXT,
  suspended_reason TEXT DEFAULT '',
  suspended_at TEXT,
  image_path TEXT DEFAULT '',
  image_mime TEXT DEFAULT '',
  image_ai_version TEXT DEFAULT '',
  image_ai_processed_at TEXT,
  create_request_key TEXT DEFAULT '',
  draw_seed_secret TEXT DEFAULT '',
  draw_seed_commitment TEXT DEFAULT '',
  draw_seed_committed_at TEXT,
  draw_protocol_version INTEGER DEFAULT 1
);
CREATE TABLE giveaway_participants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  giveaway_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  eligible_at_draw INTEGER,
  eligibility_checked_at TEXT,
  eligibility_reason TEXT DEFAULT '',
  UNIQUE(giveaway_id,user_id)
);
CREATE TABLE giveaway_winners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  giveaway_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  selected_at TEXT DEFAULT CURRENT_TIMESTAMP,
  winner_name TEXT DEFAULT '',
  winner_profile_url TEXT DEFAULT '',
  UNIQUE(giveaway_id,user_id)
);
CREATE TABLE giveaway_draws (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  giveaway_id INTEGER NOT NULL,
  draw_uuid TEXT NOT NULL UNIQUE,
  mode TEXT NOT NULL,
  participants_count INTEGER NOT NULL,
  participants_hash TEXT NOT NULL,
  winners_json TEXT NOT NULL,
  drawn_at TEXT NOT NULL DEFAULT (datetime('now')),
  eligible_participants_count INTEGER DEFAULT 0,
  ineligible_participants_count INTEGER DEFAULT 0,
  eligible_participants_hash TEXT DEFAULT '',
  eligibility_verified INTEGER DEFAULT 0,
  draw_seed_reveal TEXT DEFAULT '',
  draw_commitment TEXT DEFAULT '',
  draw_randomness_hash TEXT DEFAULT '',
  draw_material_hash TEXT DEFAULT '',
  algorithm TEXT DEFAULT '',
  protocol_version INTEGER DEFAULT 1
);
CREATE TABLE giveaway_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  giveaway_id INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  actor_id TEXT NOT NULL DEFAULT '',
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  giveaway_id INTEGER NOT NULL,
  sender_id TEXT NOT NULL,
  sender_name TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  thread_user_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE notification_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_key TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  message TEXT NOT NULL,
  format TEXT NOT NULL DEFAULT 'html',
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at TEXT
);
CREATE TABLE channels (
  chat_id INTEGER PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  normalized_link TEXT NOT NULL DEFAULT '',
  is_channel INTEGER NOT NULL DEFAULT 1,
  bot_is_admin INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  added_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE web_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE admin_login_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE bot_states (
  user_id TEXT PRIMARY KEY,
  state_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_draws_one_per_giveaway ON giveaway_draws(giveaway_id);
`);

db.prepare('INSERT INTO users(max_user_id,first_name) VALUES(?,?)').run('100','Organizer');
db.prepare('INSERT INTO users(max_user_id,first_name) VALUES(?,?)').run('200','Participant');
db.prepare('INSERT INTO users(max_user_id,first_name) VALUES(?,?)').run('300','Other');
applyDatabaseInvariants(db);

function mustFail(label, fn, contains) {
  let failed = false;
  try { fn(); } catch (e) {
    failed = true;
    if (contains && !String(e.message).includes(contains)) throw new Error(`${label}: wrong error: ${e.message}`);
  }
  if (!failed) throw new Error(`${label}: operation unexpectedly succeeded`);
}

mustFail('invalid status insert', () => db.prepare("INSERT INTO giveaways(title,status) VALUES('x','bad')").run(), 'invalid_giveaway_status');
mustFail('invalid create request key', () => db.prepare("INSERT INTO giveaways(title,status,organizer_id,timezone_offset,create_request_key) VALUES('bad-key','pending','100',180,'not-a-uuid')").run(), 'invalid_create_request_key');
const keyedId = Number(db.prepare("INSERT INTO giveaways(title,status,organizer_id,timezone_offset,create_request_key) VALUES('Keyed','pending','100',180,'123e4567-e89b-12d3-a456-426614174000')").run().lastInsertRowid);
mustFail('create request key immutable', () => db.prepare("UPDATE giveaways SET create_request_key='123e4567-e89b-12d3-a456-426614174001' WHERE id=?").run(keyedId), 'create_request_key_immutable');
const pendingTransitionId = Number(db.prepare("INSERT INTO giveaways(title,status,organizer_id,timezone_offset) VALUES('Transition','pending','100',180)").run().lastInsertRowid);
mustFail('invalid pending to finished transition', () => db.prepare("UPDATE giveaways SET status='finished' WHERE id=?").run(pendingTransitionId), 'invalid_giveaway_status_transition');
db.prepare("UPDATE giveaways SET status='rejected' WHERE id=?").run(pendingTransitionId);
mustFail('invalid rejected to completed transition', () => db.prepare("UPDATE giveaways SET status='completed' WHERE id=?").run(pendingTransitionId), 'invalid_giveaway_status_transition');
mustFail('active without required image', () => db.prepare("UPDATE giveaways SET status='active' WHERE id=?").run(pendingTransitionId), 'giveaway_image_required');
mustFail('non-MSK timezone insert', () => db.prepare("INSERT INTO giveaways(title,status,timezone_offset) VALUES('x','pending',120)").run(), 'invalid_giveaway_timezone');
const id = Number(db.prepare(`INSERT INTO giveaways(title,description,city,prize,end_date,end_time,winners_count,status,delivery_type,organizer_id,winner_mode,timezone_offset,channel_url,channel_chat_id)
VALUES('Test','Terms','Kazan','Prize','2099-01-01','12:00',1,'pending','Доставка','100','auto',180,'https://max.ru/channel',123)`).run().lastInsertRowid);
db.prepare("UPDATE giveaways SET image_url=?,image_path=?,image_mime='image/jpeg',image_token='',image_ai_version='manual-crop-v1',image_ai_processed_at=datetime('now') WHERE id=?").run(`/api/giveaways/${id}/image`, `${id}.jpg`, id);
db.prepare("UPDATE giveaways SET status='active' WHERE id=?").run(id);
mustFail('non-MSK timezone update', () => db.prepare('UPDATE giveaways SET timezone_offset=240 WHERE id=?').run(id), 'invalid_giveaway_timezone');
mustFail('invalid organizer insert', () => db.prepare("INSERT INTO giveaways(title,status,organizer_id,timezone_offset) VALUES('bad','pending','999',180)").run(), 'invalid_giveaway_organizer');
mustFail('invalid organizer update', () => db.prepare("UPDATE giveaways SET organizer_id='999' WHERE id=?").run(id), 'invalid_giveaway_organizer');
mustFail('invalid channel insert', () => db.prepare("INSERT INTO channels(chat_id,owner_user_id,is_channel,bot_is_admin,active) VALUES(1,'abc',1,1,1)").run(), 'invalid_channel_record');
db.prepare("INSERT INTO channels(chat_id,owner_user_id,is_channel,bot_is_admin,active) VALUES(1,'100',1,1,1)").run();
mustFail('invalid channel update', () => db.prepare("UPDATE channels SET active=2 WHERE chat_id=1").run(), 'invalid_channel_record');
mustFail('invalid session insert', () => db.prepare("INSERT INTO web_sessions(token_hash,user_id,is_admin,expires_at) VALUES('bad','100',0,1)").run(), 'invalid_web_session');
db.prepare("INSERT INTO web_sessions(token_hash,user_id,is_admin,expires_at) VALUES(?,?,0,?)").run('a'.repeat(64),'100',Date.now()+10000);
mustFail('invalid session update', () => db.prepare("UPDATE web_sessions SET is_admin=2 WHERE token_hash=?").run('a'.repeat(64)), 'invalid_web_session');
mustFail('invalid admin code insert', () => db.prepare("INSERT INTO admin_login_codes(code_hash,expires_at,used) VALUES('bad',1,0)").run(), 'invalid_admin_code');
db.prepare("INSERT INTO admin_login_codes(code_hash,expires_at,used) VALUES(?,?,0)").run('b'.repeat(64),9999999999);
mustFail('invalid admin code update', () => db.prepare("UPDATE admin_login_codes SET used=2 WHERE code_hash=?").run('b'.repeat(64)), 'invalid_admin_code');
mustFail('invalid bot state insert', () => db.prepare("INSERT INTO bot_states(user_id,state_json,updated_at) VALUES('100','not-json',1)").run(), 'invalid_bot_state');
db.prepare("INSERT INTO bot_states(user_id,state_json,updated_at) VALUES('100','{}',1)").run();
mustFail('invalid bot state update', () => db.prepare("UPDATE bot_states SET state_json='not-json' WHERE user_id='100'").run(), 'invalid_bot_state');
db.prepare('INSERT INTO giveaway_participants(giveaway_id,user_id) VALUES(?,?)').run(id,'200');
mustFail('participant identity update before draw', () => db.prepare("UPDATE giveaway_participants SET user_id='300' WHERE giveaway_id=? AND user_id='200'").run(id), 'participant_identity_locked');
mustFail('participant delete before draw', () => db.prepare("DELETE FROM giveaway_participants WHERE giveaway_id=? AND user_id='200'").run(id), 'participant_history_locked');
mustFail('duplicate participation', () => db.prepare("INSERT INTO giveaway_participants(giveaway_id,user_id) VALUES(?,'200')").run(id));
mustFail('chat orphan giveaway', () => db.prepare("INSERT INTO chat_messages(giveaway_id,thread_user_id,sender_id,sender_name,message) VALUES(999,'200','200','P','hello')").run(), 'invalid_chat_message');
mustFail('chat invalid sender', () => db.prepare("INSERT INTO chat_messages(giveaway_id,thread_user_id,sender_id,sender_name,message) VALUES(?,'200','abc','P','hello')").run(id), 'invalid_chat_message');
mustFail('chat invalid thread participant', () => db.prepare("INSERT INTO chat_messages(giveaway_id,thread_user_id,sender_id,sender_name,message) VALUES(?,'300','100','Organizer','hello')").run(id), 'invalid_chat_message');
mustFail('chat cross-participant sender', () => db.prepare("INSERT INTO chat_messages(giveaway_id,thread_user_id,sender_id,sender_name,message) VALUES(?,'200','300','Other','hello')").run(id), 'invalid_chat_message');
mustFail('chat empty message', () => db.prepare("INSERT INTO chat_messages(giveaway_id,thread_user_id,sender_id,sender_name,message) VALUES(?,'200','200','P','   ')").run(id), 'invalid_chat_message');
db.prepare("INSERT INTO chat_messages(giveaway_id,thread_user_id,sender_id,sender_name,message) VALUES(?,'200','200','P','hello')").run(id);
db.prepare("INSERT INTO chat_messages(giveaway_id,thread_user_id,sender_id,sender_name,message) VALUES(?,'200','100','Organizer','reply')").run(id);
mustFail('outbox invalid status', () => db.prepare("INSERT INTO notification_outbox(event_key,user_id,message,format,status) VALUES('bad-status','200','hello','plain','oops')").run(), 'invalid_notification_outbox');
mustFail('outbox invalid user', () => db.prepare("INSERT INTO notification_outbox(event_key,user_id,message,format,status) VALUES('bad-user','abc','hello','plain','pending')").run(), 'invalid_notification_outbox');
db.prepare("INSERT INTO notification_outbox(event_key,user_id,message,format,status) VALUES('ok','200','hello','plain','pending')").run();
mustFail('outbox invalid update', () => db.prepare("UPDATE notification_outbox SET attempts=-1 WHERE event_key='ok'").run(), 'invalid_notification_outbox');

mustFail('organizer participation', () => db.prepare('INSERT INTO giveaway_participants(giveaway_id,user_id) VALUES(?,?)').run(id,'100'), 'participant_not_allowed');
mustFail('nonnumeric participant', () => db.prepare('INSERT INTO giveaway_participants(giveaway_id,user_id) VALUES(?,?)').run(id,'abc'), 'participant_not_allowed');
mustFail('unknown participant', () => db.prepare('INSERT INTO giveaway_participants(giveaway_id,user_id) VALUES(?,?)').run(id,'999'), 'participant_not_allowed');
mustFail('terms lock', () => db.prepare("UPDATE giveaways SET prize='Changed' WHERE id=?").run(id), 'giveaway_terms_locked');
mustFail('delete with history', () => db.prepare('DELETE FROM giveaways WHERE id=?').run(id), 'giveaway_history_locked');

db.prepare("UPDATE giveaways SET status='finished' WHERE id=?").run(id);
db.prepare("UPDATE giveaway_participants SET eligible_at_draw=1,eligibility_checked_at=datetime('now'),eligibility_reason='subscribed' WHERE giveaway_id=? AND user_id='200'").run(id);
db.prepare("INSERT INTO giveaway_winners(giveaway_id,user_id,winner_name) VALUES(?,?,?)").run(id,'200','Winner');
mustFail('ineligible winner', () => db.prepare("INSERT INTO giveaway_winners(giveaway_id,user_id,winner_name) VALUES(?,?,?)").run(id,'300','No'), 'winner_not_eligible');
mustFail('draw winner list mismatch', () => db.prepare(`INSERT INTO giveaway_draws(giveaway_id,draw_uuid,mode,participants_count,participants_hash,winners_json,eligible_participants_count,ineligible_participants_count,eligible_participants_hash,eligibility_verified) VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id,'draw-mismatch','test',1,'hash','[]',1,0,'eligible-hash',1), 'invalid_draw_record');
db.prepare(`INSERT INTO giveaway_draws(giveaway_id,draw_uuid,mode,participants_count,participants_hash,winners_json,eligible_participants_count,ineligible_participants_count,eligible_participants_hash,eligibility_verified)
VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id,'draw-1','test',1,'hash','["200"]',1,0,'eligible-hash',1);
mustFail('bad draw counts', () => db.prepare(`INSERT INTO giveaway_draws(giveaway_id,draw_uuid,mode,participants_count,participants_hash,winners_json,eligible_participants_count,ineligible_participants_count,eligible_participants_hash,eligibility_verified) VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id,'draw-2','test',2,'hash','[]',1,0,'x',1), 'invalid_draw_record');
mustFail('participant history delete', () => db.prepare("DELETE FROM giveaway_participants WHERE giveaway_id=? AND user_id='200'").run(id), 'participant_history_locked');
mustFail('participant history update', () => db.prepare("UPDATE giveaway_participants SET eligibility_reason='changed' WHERE giveaway_id=? AND user_id='200'").run(id), 'participant_history_locked');
mustFail('second draw for giveaway', () => db.prepare(`INSERT INTO giveaway_draws(giveaway_id,draw_uuid,mode,participants_count,participants_hash,winners_json,eligible_participants_count,ineligible_participants_count,eligible_participants_hash,eligibility_verified) VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id,'draw-second','test',1,'hash','["200"]',1,0,'eligible-hash',1));
mustFail('winner insert after draw', () => db.prepare("INSERT OR IGNORE INTO giveaway_winners(giveaway_id,user_id) VALUES(?,'200')").run(id), 'winner_history_locked');
mustFail('winner update', () => db.prepare("UPDATE giveaway_winners SET winner_name='Changed' WHERE giveaway_id=?").run(id), 'winner_history_locked');
mustFail('winner delete', () => db.prepare('DELETE FROM giveaway_winners WHERE giveaway_id=?').run(id), 'winner_history_locked');
mustFail('draw update', () => db.prepare("UPDATE giveaway_draws SET mode='changed' WHERE giveaway_id=?").run(id), 'draw_history_locked');
mustFail('draw delete', () => db.prepare('DELETE FROM giveaway_draws WHERE giveaway_id=?').run(id), 'draw_history_locked');
mustFail('finished giveaway edit', () => db.prepare("UPDATE giveaways SET title='Changed' WHERE id=?").run(id), 'finished_giveaway_immutable');

db.prepare("INSERT INTO giveaway_events(giveaway_id,event_type,actor_id,details_json) VALUES(?,?,?,?)").run(id,'test_event','system','{}');
mustFail('event update', () => db.prepare("UPDATE giveaway_events SET actor_id='x' WHERE giveaway_id=?").run(id), 'giveaway_event_immutable');
mustFail('event delete', () => db.prepare('DELETE FROM giveaway_events WHERE giveaway_id=?').run(id), 'giveaway_event_immutable');

const integrity = db.pragma('integrity_check', { simple: true });
if (integrity !== 'ok') throw new Error(`integrity_check=${integrity}`);
const triggerCount = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='trigger' AND name LIKE 'trg_%'").get().c;
if (triggerCount < 37) throw new Error(`expected >=37 invariant triggers, got ${triggerCount}`);

db.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(`RandGoRus invariant test: OK (${triggerCount} triggers)`);

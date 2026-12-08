import { applyDatabaseInvariants } from './db-invariants.js';
import { initializeRestrictions } from './restrictions.js';

function ensureColumn(db, table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some(c => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

export function initializeDatabase(db) {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('recursive_triggers = ON');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('journal_size_limit = 67108864');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      max_user_id TEXT UNIQUE NOT NULL,
      first_name TEXT,
      city TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      region TEXT,
      max_profile_url TEXT,
      avatar_url TEXT,
      app_mode TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS giveaways (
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
      draw_protocol_version INTEGER DEFAULT 1,
      main_channel_published_at TEXT DEFAULT '',
      main_channel_message_id TEXT DEFAULT '',
      rejection_reason TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS giveaway_participants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      giveaway_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      eligible_at_draw INTEGER,
      eligibility_checked_at TEXT,
      eligibility_reason TEXT DEFAULT '',
      UNIQUE(giveaway_id,user_id)
    );

    CREATE TABLE IF NOT EXISTS giveaway_winners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      giveaway_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      selected_at TEXT DEFAULT CURRENT_TIMESTAMP,
      winner_name TEXT DEFAULT '',
      winner_profile_url TEXT DEFAULT '',
      UNIQUE(giveaway_id,user_id)
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      giveaway_id INTEGER NOT NULL,
      sender_id TEXT NOT NULL,
      sender_name TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL,
      thread_user_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS channels (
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

    CREATE TABLE IF NOT EXISTS admin_login_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS web_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS giveaway_draws (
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

    CREATE TABLE IF NOT EXISTS notification_outbox (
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

    CREATE TABLE IF NOT EXISTS giveaway_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      giveaway_id INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      actor_id TEXT NOT NULL DEFAULT '',
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bot_states (
      user_id TEXT PRIMARY KEY,
      state_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS legal_acceptances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      document_key TEXT NOT NULL,
      document_version TEXT NOT NULL,
      accepted_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, document_key, document_version)
    );

    CREATE TABLE IF NOT EXISTS legal_profile (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      owner_name TEXT NOT NULL DEFAULT '',
      inn TEXT NOT NULL DEFAULT '',
      tax_status TEXT NOT NULL DEFAULT '',
      support_email TEXT NOT NULL DEFAULT '',
      legal_email TEXT NOT NULL DEFAULT '',
      postal_address TEXT NOT NULL DEFAULT '',
      hosting_provider TEXT NOT NULL DEFAULT '',
      hosting_country TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS data_deletion_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending',
      requested_at TEXT NOT NULL DEFAULT (datetime('now')),
      processed_at TEXT,
      note TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS giveaway_metrics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      giveaway_id INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      user_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS giveaway_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      giveaway_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      reason_code TEXT NOT NULL DEFAULT '',
      reason_text TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'new',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS feedback_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'other',
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new',
      admin_reply TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      answered_at TEXT
    );
  `);

  // Old installations are upgraded column-by-column before indexes/triggers are installed.
  ensureColumn(db, 'users', 'region', 'TEXT');
  ensureColumn(db, 'users', 'max_profile_url', 'TEXT');
  ensureColumn(db, 'users', 'avatar_url', 'TEXT');
  ensureColumn(db, 'users', 'app_mode', "TEXT DEFAULT ''");

  ensureColumn(db, 'giveaways', 'geography_type', 'TEXT');
  ensureColumn(db, 'giveaways', 'region', 'TEXT');
  ensureColumn(db, 'giveaways', 'delivery_type', 'TEXT');
  ensureColumn(db, 'giveaways', 'image_url', 'TEXT');
  ensureColumn(db, 'giveaways', 'channel_url', 'TEXT');
  ensureColumn(db, 'giveaways', 'organizer_id', 'TEXT');
  ensureColumn(db, 'giveaways', 'winner_mode', "TEXT DEFAULT 'auto'");
  ensureColumn(db, 'giveaways', 'end_time', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaways', 'channel_chat_id', 'INTEGER');
  ensureColumn(db, 'giveaways', 'timezone_offset', 'INTEGER DEFAULT 180');
  ensureColumn(db, 'giveaways', 'image_token', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaways', 'manual_draw_notified_at', 'TEXT');
  ensureColumn(db, 'giveaways', 'suspended_reason', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaways', 'suspended_at', 'TEXT');
  ensureColumn(db, 'giveaways', 'image_path', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaways', 'image_mime', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaways', 'image_ai_version', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaways', 'image_ai_processed_at', 'TEXT');
  ensureColumn(db, 'giveaways', 'create_request_key', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaways', 'draw_seed_secret', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaways', 'draw_seed_commitment', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaways', 'draw_seed_committed_at', 'TEXT');
  ensureColumn(db, 'giveaways', 'draw_protocol_version', 'INTEGER DEFAULT 1');
  ensureColumn(db, 'giveaways', 'main_channel_published_at', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaways', 'main_channel_message_id', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaways', 'rejection_reason', "TEXT DEFAULT ''");

  ensureColumn(db, 'giveaway_participants', 'eligible_at_draw', 'INTEGER');
  ensureColumn(db, 'giveaway_participants', 'eligibility_checked_at', 'TEXT');
  ensureColumn(db, 'giveaway_participants', 'eligibility_reason', "TEXT DEFAULT ''");

  ensureColumn(db, 'giveaway_draws', 'eligible_participants_count', 'INTEGER DEFAULT 0');
  ensureColumn(db, 'giveaway_draws', 'ineligible_participants_count', 'INTEGER DEFAULT 0');
  ensureColumn(db, 'giveaway_draws', 'eligible_participants_hash', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaway_draws', 'eligibility_verified', 'INTEGER DEFAULT 0');
  ensureColumn(db, 'giveaway_draws', 'draw_seed_reveal', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaway_draws', 'draw_commitment', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaway_draws', 'draw_randomness_hash', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaway_draws', 'draw_material_hash', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaway_draws', 'algorithm', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaway_draws', 'protocol_version', 'INTEGER DEFAULT 1');
  ensureColumn(db, 'giveaway_draws', 'bonus_weights_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, 'giveaway_draws', 'bonus_weights_hash', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'giveaway_draws', 'total_ticket_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'giveaway_draws', 'eligible_ticket_count', 'INTEGER NOT NULL DEFAULT 0');

  ensureColumn(db, 'giveaway_winners', 'winner_name', "TEXT DEFAULT ''");
  ensureColumn(db, 'giveaway_winners', 'winner_profile_url', "TEXT DEFAULT ''");
  ensureColumn(db, 'chat_messages', 'thread_user_id', "TEXT NOT NULL DEFAULT ''");

  // Legacy participant-authored chat rows can be assigned safely to the sender's private thread.
  // Ambiguous legacy organizer/admin rows are preserved with an empty thread and hidden by the new chat API.
  db.prepare(`UPDATE chat_messages SET thread_user_id=sender_id
    WHERE COALESCE(thread_user_id,'')=''
      AND EXISTS(SELECT 1 FROM giveaway_participants p WHERE p.giveaway_id=chat_messages.giveaway_id AND p.user_id=chat_messages.sender_id)` ).run();

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_channels_owner ON channels(owner_user_id,active);
    CREATE INDEX IF NOT EXISTS idx_channels_link ON channels(normalized_link);
    CREATE INDEX IF NOT EXISTS idx_web_sessions_expiry ON web_sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_web_sessions_user_expiry ON web_sessions(user_id,expires_at);
    CREATE INDEX IF NOT EXISTS idx_notification_outbox_pending ON notification_outbox(status,next_attempt_at,id);
    CREATE INDEX IF NOT EXISTS idx_giveaway_events_giveaway ON giveaway_events(giveaway_id,id);
    CREATE INDEX IF NOT EXISTS idx_legal_acceptances_user ON legal_acceptances(user_id,document_key,document_version);
    CREATE INDEX IF NOT EXISTS idx_data_deletion_requests_status ON data_deletion_requests(status,requested_at);
    CREATE INDEX IF NOT EXISTS idx_giveaway_metrics_giveaway ON giveaway_metrics(giveaway_id,event_type,created_at);
    CREATE INDEX IF NOT EXISTS idx_giveaway_metrics_user ON giveaway_metrics(giveaway_id,event_type,user_id,created_at);
    CREATE INDEX IF NOT EXISTS idx_giveaway_reports_giveaway ON giveaway_reports(giveaway_id,status,created_at);
    CREATE INDEX IF NOT EXISTS idx_giveaway_reports_user ON giveaway_reports(giveaway_id,user_id,created_at);
    CREATE INDEX IF NOT EXISTS idx_feedback_status_created ON feedback_messages(status,created_at);
    CREATE INDEX IF NOT EXISTS idx_feedback_user_created ON feedback_messages(user_id,created_at);
    CREATE INDEX IF NOT EXISTS idx_giveaways_status_created ON giveaways(status,created_at);
    CREATE INDEX IF NOT EXISTS idx_giveaways_status_end ON giveaways(status,end_date,end_time);
    CREATE INDEX IF NOT EXISTS idx_giveaways_status_mode_end ON giveaways(status,winner_mode,end_date,end_time);
    CREATE INDEX IF NOT EXISTS idx_giveaways_organizer_created ON giveaways(organizer_id,created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_giveaways_create_request ON giveaways(organizer_id,create_request_key) WHERE create_request_key<>'';
    CREATE INDEX IF NOT EXISTS idx_participants_user ON giveaway_participants(user_id,giveaway_id);
    CREATE INDEX IF NOT EXISTS idx_winners_user ON giveaway_winners(user_id,giveaway_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_draws_one_per_giveaway ON giveaway_draws(giveaway_id);
    CREATE INDEX IF NOT EXISTS idx_chat_giveaway_id ON chat_messages(giveaway_id,id);
    CREATE INDEX IF NOT EXISTS idx_chat_private_thread ON chat_messages(giveaway_id,thread_user_id,id);

    CREATE TRIGGER IF NOT EXISTS trg_giveaways_cleanup AFTER DELETE ON giveaways BEGIN
      DELETE FROM giveaway_participants WHERE giveaway_id=OLD.id;
      DELETE FROM giveaway_winners WHERE giveaway_id=OLD.id;
      DELETE FROM giveaway_draws WHERE giveaway_id=OLD.id;
      DELETE FROM chat_messages WHERE giveaway_id=OLD.id;
      DELETE FROM giveaway_metrics WHERE giveaway_id=OLD.id;
      DELETE FROM giveaway_reports WHERE giveaway_id=OLD.id;
    END;
  `);

  // RandGoRus uses one canonical timezone for every contest: Moscow time (UTC+3).
  // Old integrity triggers may exist on an upgraded database, so temporarily drop
  // only the triggers that could block this one-time normalization; the canonical
  // invariant set is recreated immediately below by applyDatabaseInvariants().
  db.exec(`
    DROP TRIGGER IF EXISTS trg_giveaway_valid_timezone_update;
    DROP TRIGGER IF EXISTS trg_giveaway_terms_lock;
    DROP TRIGGER IF EXISTS trg_finished_giveaway_immutable;
  `);
  db.prepare("UPDATE giveaways SET timezone_offset=180 WHERE COALESCE(timezone_offset,180)<>180 OR timezone_offset IS NULL").run();
  db.prepare("UPDATE giveaways SET end_time='23:59' WHERE status='active' AND (end_time IS NULL OR end_time='') AND end_date IS NOT NULL AND end_date<>''").run();
  db.prepare("UPDATE giveaways SET image_token=image_url WHERE (image_token IS NULL OR image_token='') AND image_url IS NOT NULL AND image_url<>'' AND image_url NOT LIKE 'http%' AND image_url NOT LIKE 'data:%' AND image_url NOT LIKE '/%'").run();
  db.prepare("UPDATE giveaways SET image_token='' WHERE image_url LIKE '/api/giveaways/%/image' AND image_token=image_url").run();

  applyDatabaseInvariants(db);
  initializeRestrictions(db);
  // Derived participant counters. Reconcile from authoritative rows on startup
  // inside the same write transaction as trigger installation.
  db.transaction(()=>{
    db.exec(`CREATE TABLE IF NOT EXISTS rg_participant_counts(
      giveaway_id INTEGER PRIMARY KEY,participant_count INTEGER NOT NULL CHECK(participant_count>=0));
      CREATE TRIGGER IF NOT EXISTS rg_participant_count_insert AFTER INSERT ON giveaway_participants
      BEGIN INSERT INTO rg_participant_counts(giveaway_id,participant_count) VALUES(NEW.giveaway_id,1)
      ON CONFLICT(giveaway_id) DO UPDATE SET participant_count=participant_count+1; END;
      CREATE TRIGGER IF NOT EXISTS rg_participant_count_delete AFTER DELETE ON giveaway_participants
      BEGIN UPDATE rg_participant_counts SET participant_count=participant_count-1 WHERE giveaway_id=OLD.giveaway_id;
      DELETE FROM rg_participant_counts WHERE giveaway_id=OLD.giveaway_id AND participant_count=0; END;
      CREATE INDEX IF NOT EXISTS rg_metrics_date ON giveaway_metrics(unixepoch(created_at));
      CREATE INDEX IF NOT EXISTS rg_participants_date ON giveaway_participants(unixepoch(created_at));
      CREATE INDEX IF NOT EXISTS rg_metrics_giveaway_date ON giveaway_metrics(giveaway_id,created_at,event_type,user_id);
      CREATE INDEX IF NOT EXISTS rg_participant_giveaway_date ON giveaway_participants(giveaway_id,created_at);
      CREATE INDEX IF NOT EXISTS rg_draws_verified_date ON giveaway_draws(unixepoch(drawn_at)) WHERE eligibility_verified=1;
      DELETE FROM rg_participant_counts;
      INSERT INTO rg_participant_counts SELECT giveaway_id,COUNT(*) FROM giveaway_participants GROUP BY giveaway_id;`);
  }).immediate();

}

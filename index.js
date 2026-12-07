import 'dotenv/config';
import { Bot, Keyboard } from '@maxhub/max-bot-api';
import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import net from 'net';
import { lookup } from 'dns/promises';
import { initializeDatabase } from './db-schema.js';
import { createMaintenance } from './maintenance.js';
import { createPromotions } from './promotions.js';
import { createNotificationQueue } from './notification-queue.js';
import { validMaxId, confirmedChannelOwner, inspectOwnedChannel } from './channel-ownership.js';
import { commitmentForActivation, computeDrawOutcome, DRAW_PROTOCOL_VERSION } from './draw-proof.js';
import { readBonusWeights } from './weighted-draw.js';
import { confirmedMemberIds } from './required-max-channels.js';
import { createRequiredChannelRuntime } from './required-channel-runtime.js';
import { createExtraChannelDrafts } from './extra-channel-drafts.js';

process.umask(0o077);

const TOKEN = process.env.MAX_TOKEN;
const ADMIN_ID = String(process.env.ADMIN_ID || '');
if(ADMIN_ID && (!/^[1-9]\d{0,15}$/.test(ADMIN_ID)||!Number.isSafeInteger(Number(ADMIN_ID))))throw Error('Invalid ADMIN_ID');
const TEST_CHANNEL_ID = String(process.env.RG_TEST_CHANNEL_ID || '');
if(TEST_CHANNEL_ID && (!/^-?[1-9]\d{0,15}$/.test(TEST_CHANNEL_ID)||!Number.isSafeInteger(Number(TEST_CHANNEL_ID))))throw Error('Invalid RG_TEST_CHANNEL_ID');
const BOT_NAME = String(process.env.RG_BOT_NAME || '');
if(!/^[A-Za-z0-9_]{3,64}$/.test(BOT_NAME)||!ADMIN_ID||!TEST_CHANNEL_ID)throw Error('Test bot configuration incomplete');
const MAIN_PROMO_CHANNEL_LINK = 'https://max.ru/channel_randgorus';
const MAIN_PROMO_CHANNEL_NORMALIZED = 'max.ru/channel_randgorus';
const PRIZE_IMAGE_DIR = process.env.RG_PRIZE_IMAGE_DIR || path.resolve('prize-images');
const PRIZE_DRAFT_DIR = process.env.RG_PRIZE_DRAFT_DIR || path.resolve('prize-drafts');
const LEGAL_DIR = process.env.RG_LEGAL_DIR || path.resolve('web/legal');
const LEGAL_VERSION = (() => {
  try {
    const src = fs.readFileSync(path.join(LEGAL_DIR,'legal-config.js'), 'utf8');
    return src.match(/version:\"([^\"]+)\"/)?.[1] || '2026-09-12-r3';
  } catch {
    return '2026-09-12-r3';
  }
})();
if (!TOKEN) {
  console.error('Ошибка: MAX_TOKEN не найден в .env');
  process.exit(1);
}

const DB_PATH = process.env.RG_DB_PATH || 'randgorus.db';
const db = new Database(DB_PATH);
initializeDatabase(db);
const extraChannelDrafts=createExtraChannelDrafts(db);
const requiredChannelRuntime=createRequiredChannelRuntime(db,{publicationEnabled:process.env.RG_MULTI_CHANNEL_PUBLICATION==='1'});
console.log('Multi-channel publication enabled:',requiredChannelRuntime.publicationEnabled);
const maintenance=createMaintenance(db);
const promotions=createPromotions(db);
const notificationQueue=createNotificationQueue(db);

class PersistentStateMap extends Map {
  constructor(database) {
    super();
    this.db = database;
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    this.db.prepare('DELETE FROM bot_states WHERE updated_at<?').run(cutoff);
    for (const row of this.db.prepare('SELECT user_id,state_json,updated_at FROM bot_states').all()) {
      try { Map.prototype.set.call(this, String(row.user_id), { ...JSON.parse(row.state_json), _updated_at: row.updated_at }); } catch {}
    }
  }
  set(key, value) {
    const id = String(key);
    const v = { ...value, _updated_at: Date.now() };
    Map.prototype.set.call(this, id, v);
    this.db.prepare(`INSERT INTO bot_states(user_id,state_json,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET state_json=excluded.state_json,updated_at=excluded.updated_at`).run(id, JSON.stringify(v), v._updated_at);
    return this;
  }
  get(key) { return Map.prototype.get.call(this, String(key)); }
  delete(key) {
    const id = String(key);
    const current = Map.prototype.get.call(this, id);
    try { cleanupBotPhotoDraft(current); } catch {}
    this.db.prepare('DELETE FROM bot_states WHERE user_id=?').run(id);
    return Map.prototype.delete.call(this, id);
  }
}

const createStates = new PersistentStateMap(db);
setInterval(() => {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const [id, state] of createStates) if (Number(state?._updated_at || 0) < cutoff) createStates.delete(id);
}, 30 * 60 * 1000).unref();

const bot = new Bot(TOKEN);
const ownershipApi={chat:id=>bot.api.getChat(id),membership:id=>bot.api.getChatMembership(id),members:(id,uid)=>bot.api.getChatMembers(id,{user_ids:[uid],count:1})};
bot.use(async (ctx, next) => {
  if (ctx.updateType === 'bot_added') {
    if(validMaxId(ctx.chatId))return next();
    return;
  }
  if (ctx.updateType === 'bot_removed' && ctx.chatId != null) {
    const row = db.prepare('SELECT owner_user_id FROM channels WHERE chat_id=?').get(Number(ctx.chatId));
    if (String(row?.owner_user_id || '') === ADMIN_ID) return next();
    return;
  }
  if (getUserId(ctx) !== ADMIN_ID) return;
  if (!['bot_started','message_created','message_callback'].includes(ctx.updateType)) return;
  if (ctx.message?.recipient?.chat_type !== 'dialog') {
    if (ctx.updateType !== 'bot_started' || ctx.chatId == null) return;
    const chat = await ctx.api.getChat(ctx.chatId);
    if (chat.type !== 'dialog' || String(chat.dialog_with_user?.user_id) !== ADMIN_ID) return;
  }
  if (ctx.updateType === 'message_created' && ctx.message?.link?.type === 'forward') {
    const id = Number(ctx.message.link.chat_id);
    if (!Number.isSafeInteger(id) || id === 0) return ctx.reply('MAX не передал ID исходного канала.');
    try {
      const chat = await ctx.api.getChat(id);
      if (chat.type !== 'channel') return ctx.reply('Перешлите сообщение именно из канала.');
      const owners = await ctx.api.getChatMembers(id,{user_ids:[Number(ADMIN_ID)]});
      if (!owners?.members?.some(m=>String(m.user_id)===ADMIN_ID && m.is_owner===true)) return ctx.reply('Не удалось подтвердить владельца канала.');
      const member = await ctx.api.getChatMembership(id);
      if (!member?.is_admin && !member?.is_owner) return ctx.reply('Бот не является администратором канала.');
      const row = await syncChannelRecord(id, ADMIN_ID);
      if (String(row.owner_user_id)!==ADMIN_ID || !row.bot_is_admin) return ctx.reply('Проверка канала не пройдена.');
      return ctx.reply('✅ Канал подключён. Обновите список каналов в Mini App.');
    } catch(e) {
      return ctx.reply('Не удалось проверить канал. Код ошибки: '+String(e.status || e.code || 'API').replace(/[^a-zA-Z0-9_.-]/g,'').slice(0,40));
    }
  }
  return next();
});
bot.on('bot_started', showMainMenu);

function getUserId(ctx) {
  return String(ctx.user?.user_id || ctx.message?.sender?.user_id || ctx.callback?.user?.user_id || '');
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function organizerLegalAccepted(userId) {
  const uid = String(userId || '');
  if (!uid) return false;
  const rows = db.prepare(`SELECT document_key FROM legal_acceptances WHERE user_id=? AND document_version=? AND document_key IN ('giveaway-rules','organizer-terms')`).all(uid, LEGAL_VERSION);
  const keys = new Set(rows.map(r => String(r.document_key || '')));
  return keys.has('giveaway-rules') && keys.has('organizer-terms');
}

function acceptOrganizerLegal(userId) {
  const uid = String(userId || '');
  const insert = db.prepare('INSERT OR IGNORE INTO legal_acceptances(user_id,document_key,document_version) VALUES(?,?,?)');
  const tx = db.transaction(() => {
    insert.run(uid, 'giveaway-rules', LEGAL_VERSION);
    insert.run(uid, 'organizer-terms', LEGAL_VERSION);
  });
  tx();
}

function legalHtmlToPlainText(documentKey) {
  const files = {
    'giveaway-rules': 'giveaway-rules.html',
    'organizer-terms': 'organizer-terms.html'
  };
  const file = files[String(documentKey || '')];
  if (!file) return '';
  let html = fs.readFileSync(path.join(LEGAL_DIR, file), 'utf8');
  const profile = db.prepare('SELECT support_email FROM legal_profile WHERE id=1').get() || {};
  const support = String(profile.support_email || 'службу поддержки RandGoRus').trim();
  html = html.replace(/<span data-legal="support_email">[\s\S]*?<\/span>/gi, support);
  const card = html.match(/<div class="card">([\s\S]*?)<footer>/i)?.[1] || html;
  return card
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/(?:h1|h2|p|li|ul|ol|div)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitBotText(text, max = 3000) {
  const src = String(text || '').trim();
  if (!src) return [];
  const out = [];
  let rest = src;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max);
    if (cut < Math.floor(max * 0.55)) cut = rest.lastIndexOf('\n', max);
    if (cut < Math.floor(max * 0.55)) cut = rest.lastIndexOf(' ', max);
    if (cut < 1) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

async function showBotOrganizerLegalGate(ctx) {
  const kb = Keyboard.inlineKeyboard([
    [Keyboard.button.callback('📄 Общие правила розыгрышей', 'bot_legal_giveaway_rules')],
    [Keyboard.button.callback('👤 Условия для организаторов', 'bot_legal_organizer_terms')],
    [Keyboard.button.callback('✅ ПРИНИМАЮ И ПРОДОЛЖИТЬ', 'bot_legal_accept_create')],
    [Keyboard.button.callback('↩️ Назад', 'role_organizer')]
  ]);
  return ctx.reply(`📄 <b>Перед созданием розыгрыша</b>\n\nОзнакомьтесь с двумя документами RandGoRus. Они открываются прямо здесь, в боте — без перехода на сайт.\n\nПосле ознакомления нажмите <b>«ПРИНИМАЮ И ПРОДОЛЖИТЬ»</b>.\n\nРедакция: <code>${escapeHtml(LEGAL_VERSION)}</code>`, { format: 'html', attachments: [kb] });
}

async function sendBotLegalDocument(ctx, documentKey, title) {
  let text = '';
  try { text = legalHtmlToPlainText(documentKey); } catch (e) { console.error('Bot legal document:', e); }
  if (!text) return ctx.reply('❌ Не удалось загрузить документ. Попробуйте ещё раз.');
  const chunks = splitBotText(text);
  for (let i = 0; i < chunks.length; i += 1) {
    const last = i === chunks.length - 1;
    await ctx.reply(`${i === 0 ? title + '\n\n' : ''}${chunks[i]}`, last ? { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('↩️ К ознакомлению', 'bot_organizer_legal_gate')]])] } : undefined);
  }
}

async function startBotGiveawayCreation(ctx, userId) {
  createStates.delete(userId);
  createStates.set(userId, { step: 'sync_title', create_request_key: crypto.randomUUID().toLowerCase() });
  return ctx.reply('🎁 <b>Создать розыгрыш</b>\n\nШаг 1. Введите название розыгрыша.', { format: 'html', attachments: [backKeyboard] });
}

const botPhotoAttempts = new Map();
const botChatAttempts = new Map();

function allowBotChat(userId) {
  const now = Date.now(), windowMs = 60 * 1000;
  const bump = (key, limit) => {
    let row = botChatAttempts.get(key);
    if (!row || row.resetAt <= now) row = { count: 0, resetAt: now + windowMs };
    row.count += 1; botChatAttempts.set(key, row);
    return row.count <= limit;
  };
  for (const [key, row] of botChatAttempts) if (!row || row.resetAt <= now) botChatAttempts.delete(key);
  return bump(`user:${String(userId)}`, 30) && bump('global', 300);
}

function allowBotPhotoUpload(userId) {
  const now = Date.now(), windowMs = 10 * 60 * 1000;
  const bump = (key, limit) => {
    let row = botPhotoAttempts.get(key);
    if (!row || row.resetAt <= now) row = { count: 0, resetAt: now + windowMs };
    row.count += 1; botPhotoAttempts.set(key, row);
    return row.count <= limit;
  };
  for (const [key, row] of botPhotoAttempts) if (!row || row.resetAt <= now) botPhotoAttempts.delete(key);
  return bump(`user:${String(userId)}`, 12) && bump('global', 60);
}

function detectImageMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return '';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))) return 'image/png';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return '';
}

function cleanupBotPhotoDraft(state) {
  const name = path.basename(String(state?.photo_draft || ''));
  if (!name || name !== String(state?.photo_draft || '')) return;
  try { fs.unlinkSync(path.join(PRIZE_DRAFT_DIR, name)); } catch {}
}

function writeBotPhotoDraft(userId, state, buffer) {
  const mime = detectImageMime(buffer);
  const ext = mime === 'image/jpeg' ? 'jpg' : (mime === 'image/png' ? 'png' : (mime === 'image/webp' ? 'webp' : ''));
  if (!ext) throw new Error('Некорректное фото');
  fs.mkdirSync(PRIZE_DRAFT_DIR, { recursive: true, mode: 0o700 });
  cleanupBotPhotoDraft(state);
  const filename = `${String(userId)}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  const finalPath = path.join(PRIZE_DRAFT_DIR, filename);
  const tmpPath = `${finalPath}.tmp`;
  fs.writeFileSync(tmpPath, buffer, { mode: 0o600 });
  fs.renameSync(tmpPath, finalPath);
  state.photo_draft = filename;
  return filename;
}

function readBotPhotoDraft(state) {
  const name = path.basename(String(state?.photo_draft || ''));
  if (!name || name !== String(state?.photo_draft || '')) return Buffer.alloc(0);
  try {
    const file = fs.readFileSync(path.join(PRIZE_DRAFT_DIR, name));
    if (!file.length || file.length > 2.5 * 1024 * 1024 || !['image/jpeg','image/png','image/webp'].includes(detectImageMime(file))) return Buffer.alloc(0);
    return file;
  } catch { return Buffer.alloc(0); }
}

function pruneBotPhotoDrafts(maxAgeMs = 24 * 60 * 60 * 1000) {
  try {
    fs.mkdirSync(PRIZE_DRAFT_DIR, { recursive: true, mode: 0o700 });
    const cutoff = Date.now() - maxAgeMs;
    for (const entry of fs.readdirSync(PRIZE_DRAFT_DIR, { withFileTypes: true })) {
      if (!entry.isFile() || !/^[0-9]+-[0-9]+-[0-9a-f]+\.(jpg|png|webp)$/i.test(entry.name)) continue;
      const full = path.join(PRIZE_DRAFT_DIR, entry.name);
      try { if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full); } catch {}
    }
  } catch (e) { console.error('Draft cleanup:', e.message); }
}

pruneBotPhotoDrafts();
setInterval(() => pruneBotPhotoDrafts(), 60 * 60 * 1000).unref();

function isPrivateNetworkAddress(value) {
  const host = String(value || '').replace(/^\[|\]$/g, '').toLowerCase();
  const version = net.isIP(host);
  if (version === 4) {
    const [a,b] = host.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19));
  }
  if (version === 6) {
    if (host === '::' || host === '::1') return true;
    if (host.startsWith('fc') || host.startsWith('fd') || /^fe[89ab]/.test(host)) return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host);
    return mapped ? isPrivateNetworkAddress(mapped[1]) : false;
  }
  return false;
}

async function validateMaxImageUrl(value) {
  let u;
  try { u = new URL(String(value || '').trim()); } catch { throw new Error('MAX передал некорректную ссылку на фотографию'); }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) throw new Error('MAX не передал безопасную HTTPS-ссылку на фотографию');
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || isPrivateNetworkAddress(host)) throw new Error('Недопустимый адрес фотографии');
  let addresses;
  try {
    addresses = await Promise.race([
      lookup(host, { all: true, verbatim: true }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('dns_timeout')), 5000))
    ]);
  } catch { throw new Error('Не удалось проверить адрес фотографии MAX'); }
  if (!Array.isArray(addresses) || !addresses.length || addresses.some(x => isPrivateNetworkAddress(x.address))) throw new Error('Недопустимый сетевой адрес фотографии');
  return u;
}

async function downloadMaxPrizeImage(url) {
  const maxBytes = 8 * 1024 * 1024;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  let current = String(url || '').trim();
  try {
    for (let redirects = 0; redirects <= 3; redirects++) {
      const safeUrl = await validateMaxImageUrl(current);
      let response;
      try { response = await fetch(safeUrl, { signal: controller.signal, redirect: 'manual' }); }
      catch { throw new Error('Не удалось скачать фотографию из MAX. Отправьте её ещё раз'); }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        try { await response.body?.cancel(); } catch {}
        if (!location || redirects === 3) throw new Error('Слишком много перенаправлений при получении фотографии');
        current = new URL(location, safeUrl).toString();
        continue;
      }
      if (!response.ok || !response.body) throw new Error('MAX не отдал фотографию. Отправьте её ещё раз');
      const declared = Number(response.headers.get('content-length') || 0);
      if (declared > maxBytes) {
        try { await response.body.cancel(); } catch {}
        throw new Error('Фотография слишком большая. Выберите файл поменьше');
      }
      const reader = response.body.getReader();
      const chunks = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch {}
          controller.abort();
          throw new Error('Фотография слишком большая. Выберите файл поменьше');
        }
        chunks.push(Buffer.from(value));
      }
      const buffer = Buffer.concat(chunks, total);
      if (!buffer.length) throw new Error('Фотография пустая');
      const mime = detectImageMime(buffer);
      if (!mime) throw new Error('Поддерживаются только JPG, PNG и WebP');
      return { buffer, mime };
    }
    throw new Error('Не удалось скачать фотографию из MAX');
  } finally {
    clearTimeout(timeout);
  }
}

function saveBotPrizeImage(giveawayId, buffer) {
  const mime = detectImageMime(buffer);
  const ext = mime === 'image/jpeg' ? 'jpg' : (mime === 'image/png' ? 'png' : (mime === 'image/webp' ? 'webp' : ''));
  if (!ext) throw new Error('Некорректное фото');
  fs.mkdirSync(PRIZE_IMAGE_DIR, { recursive: true, mode: 0o700 });
  const filename = `${Number(giveawayId)}.${ext}`;
  const finalPath = path.join(PRIZE_IMAGE_DIR, filename);
  const tmpPath = path.join(PRIZE_IMAGE_DIR, `.${Number(giveawayId)}-${crypto.randomBytes(6).toString('hex')}.tmp`);
  fs.writeFileSync(tmpPath, buffer, { mode: 0o600 });
  fs.renameSync(tmpPath, finalPath);
  return { filename, publicUrl: `/api/giveaways/${Number(giveawayId)}/image`, mime };
}

async function showBotPhotoReview(ctx, userId, state, buffer) {
  const attachment = await bot.api.uploadImage({ source: buffer, timeout: 30_000 });
  writeBotPhotoDraft(userId, state, buffer);
  state.step = 'sync_photo_review';
  createStates.set(userId, state);
  await ctx.reply('🖼️ <b>Фото готово</b>\n\nПроверьте, правильно ли отображается приз.', {
    format: 'html',
    attachments: [attachment, Keyboard.inlineKeyboard([
      [Keyboard.button.callback('✅ ВСЁ ВЕРНО', 'sync_photo_accept')],
      [Keyboard.button.callback('📷 ДРУГОЕ ФОТО', 'sync_photo_replace')]
    ])]
  });
}

function recordGiveawayEvent(giveawayId, eventType, actorId = '', details = {}) {
  const id = Number(giveawayId);
  if (!Number.isInteger(id) || id <= 0) return;
  let json = '{}';
  try { json = JSON.stringify(details ?? {}); } catch {}
  if (json.length > 8000) json = JSON.stringify({ truncated: true });
  const result = db.prepare('INSERT INTO giveaway_events(giveaway_id,event_type,actor_id,details_json) VALUES(?,?,?,?)').run(id, String(eventType || 'event').slice(0, 80), String(actorId || '').slice(0, 100), json);
  return Number(result.lastInsertRowid || 0);
}

function enqueueNotification(eventKey, userId, message, format = 'html') {
  const uid = String(userId || '');
  const key = String(eventKey || '');
  if (!/^\d+$/.test(uid) || !key || !message) return false;
  const result = db.prepare(`INSERT OR IGNORE INTO notification_outbox(event_key,user_id,message,format,status,next_attempt_at) VALUES(?,?,?,?, 'pending',0)`).run(key.slice(0, 250), uid, String(message).slice(0, 12000), format === 'html' ? 'html' : 'plain');
  return !!result.changes;
}

const REJECT_REASONS = {
  photo: 'Плохое или неподходящее фото',
  conditions: 'Непонятные условия розыгрыша',
  forbidden: 'Запрещённый или сомнительный приз',
  channel: 'Проблема с каналом',
  fraud: 'Похоже на обман',
  other: 'Другая причина'
};

const REPORT_REASONS = {
  scam: 'Похоже на обман',
  forbidden: 'Запрещённый приз',
  rules: 'Нарушены условия',
  channel: 'Проблема с каналом',
  other: 'Другая причина'
};

function reasonLabel(map, code, fallback = 'Не указано') {
  return map[String(code || '')] || String(fallback || 'Не указано');
}

function recordGiveawayMetric(giveawayId, eventType, userId = '') {
  const gid = Number(giveawayId);
  const type = String(eventType || '').trim().slice(0, 40);
  const uid = String(userId || '').trim().slice(0, 100);
  if (!Number.isInteger(gid) || gid <= 0 || !type) return false;
  try {
    if (type === 'view' && uid) {
      const recent = db.prepare("SELECT 1 FROM giveaway_metrics WHERE giveaway_id=? AND event_type='view' AND user_id=? AND created_at>=datetime('now','-1 day') LIMIT 1").get(gid, uid);
      if (recent) return false;
    }
    db.prepare('INSERT INTO giveaway_metrics(giveaway_id,event_type,user_id) VALUES(?,?,?)').run(gid, type, uid);
    return true;
  } catch (e) {
    console.error('metric:', e.message);
    return false;
  }
}

function giveawayStats(giveawayId) {
  const gid = Number(giveawayId);
  const views = db.prepare("SELECT COUNT(*) c,COUNT(DISTINCT CASE WHEN user_id<>'' THEN user_id END) u FROM giveaway_metrics WHERE giveaway_id=? AND event_type='view'").get(gid) || {};
  const joinClicks = db.prepare("SELECT COUNT(*) c,COUNT(DISTINCT CASE WHEN user_id<>'' THEN user_id END) u FROM giveaway_metrics WHERE giveaway_id=? AND event_type='join_click'").get(gid) || {};
  const joins = db.prepare("SELECT COUNT(*) c,COUNT(DISTINCT CASE WHEN user_id<>'' THEN user_id END) u FROM giveaway_metrics WHERE giveaway_id=? AND event_type='join'").get(gid) || {};
  const participants = db.prepare('SELECT COUNT(*) c FROM giveaway_participants WHERE giveaway_id=?').get(gid)?.c || 0;
  const winners = db.prepare('SELECT COUNT(*) c FROM giveaway_winners WHERE giveaway_id=?').get(gid)?.c || 0;
  const reports = db.prepare("SELECT COUNT(*) c FROM giveaway_reports WHERE giveaway_id=? AND status<>'closed'").get(gid)?.c || 0;
  const messages = db.prepare('SELECT COUNT(*) c FROM chat_messages WHERE giveaway_id=?').get(gid)?.c || 0;
  return {
    views: Number(views.c || 0),
    uniqueViews: Number(views.u || 0),
    joinClicks: Number(joinClicks.c || 0),
    uniqueJoinClicks: Number(joinClicks.u || 0),
    joins: Number(joins.c || 0),
    uniqueJoins: Number(joins.u || 0),
    participants: Number(participants || 0),
    winners: Number(winners || 0),
    reports: Number(reports || 0),
    messages: Number(messages || 0)
  };
}

function saveGiveawayReport(giveawayId, userId, reasonCode, reasonText = '') {
  const gid = Number(giveawayId);
  const uid = String(userId || '');
  const code = String(reasonCode || '').slice(0, 40);
  const text = String(reasonText || reasonLabel(REPORT_REASONS, code)).trim().slice(0, 1000);
  if (!Number.isInteger(gid) || gid <= 0 || !/^\d+$/.test(uid) || !code) return { ok: false, message: 'Не удалось сохранить жалобу.' };
  const g = db.prepare('SELECT id,title,organizer_id,status FROM giveaways WHERE id=?').get(gid);
  if (!g || !['active','finished','completed'].includes(String(g.status))) return { ok: false, message: 'Этот розыгрыш сейчас недоступен для жалобы.' };
  if (String(g.organizer_id || '') === uid) return { ok: false, message: 'Организатор не может жаловаться на свой розыгрыш.' };
  const duplicate = db.prepare("SELECT 1 FROM giveaway_reports WHERE giveaway_id=? AND user_id=? AND created_at>=datetime('now','-1 day') LIMIT 1").get(gid, uid);
  if (duplicate) return { ok: true, duplicate: true, message: '⚠️ Ваша жалоба уже принята. Модератор её увидит.' };
  const r = db.prepare("INSERT INTO giveaway_reports(giveaway_id,user_id,reason_code,reason_text,status) VALUES(?,?,?,?, 'new')").run(gid, uid, code, text || reasonLabel(REPORT_REASONS, code));
  recordGiveawayMetric(gid, 'report', uid);
  recordGiveawayEvent(gid, 'reported', uid, { reason_code: code, reason_text: text });
  enqueueNotification('report:' + gid + ':' + Number(r.lastInsertRowid), ADMIN_ID, `⚠️ <b>ЖАЛОБА НА РОЗЫГРЫШ</b>\n\nID: ${gid}\n🎁 ${escapeHtml(g.title || 'Розыгрыш')}\n👤 Пользователь: ${escapeHtml(uid)}\nПричина: ${escapeHtml(text || reasonLabel(REPORT_REASONS, code))}`);
  processNotificationOutbox().catch(e => console.error('Report notify outbox:', e.message));
  return { ok: true, message: '✅ Жалоба принята. Модератор проверит розыгрыш.' };
}

async function publishGiveawayToMainChannel(giveawayId) {
  const gid = Number(giveawayId);
  const g = db.prepare('SELECT * FROM giveaways WHERE id=?').get(gid);
  if (!g || g.status !== 'active' || !giveawayReadyForPublication(g)) return { ok: false, skipped: true, message: 'Розыгрыш не готов к публикации в канал.' };
  if (String(g.main_channel_published_at || '').trim()) return { ok: true, skipped: true, message: 'Уже опубликовано в канале.' };
  const channel = db.prepare("SELECT * FROM channels WHERE chat_id=? AND active=1 AND is_channel=1 AND bot_is_admin=1 ORDER BY updated_at DESC LIMIT 1").get(TEST_CHANNEL_ID ? Number(TEST_CHANNEL_ID) : 0);
  if (!channel) return { ok: false, message: 'Главный канал RandGoRus не подключён или бот не администратор.' };
  const text = `🎁 <b>НОВЫЙ РОЗЫГРЫШ В RANDGORUS</b>\n\n🎁 <b>${escapeHtml(g.title || 'Без названия')}</b>\n🏆 Приз: ${escapeHtml(g.prize || '—')}\n👥 Победителей: ${Number(g.winners_count || 1)}\n📅 Окончание: ${escapeHtml(g.end_date || '—')} ${escapeHtml(g.end_time || '')} (МСК)\n\n📋 Условия:\n${escapeHtml(shortBotText(g.description || '—', 600))}\n\nНажмите кнопку ниже, чтобы открыть RandGoRus и участвовать.\n\n⚠️ Нажимая «Участвовать», вы соглашаетесь с Политикой конфиденциальности RandGoRus и передачей публичных данных вашего профиля организатору розыгрыша.`;
  const attachments = [...(await imageAttachments(g)), Keyboard.inlineKeyboard([
    [Keyboard.button.openApp('🎁 Открыть RandGoRus', BOT_NAME)],
    [Keyboard.button.callback('👀 Смотреть розыгрыш', `open_giveaway_${gid}`)]
  ])];
  const message = await bot.api.sendMessageToChat(Number(channel.chat_id), text, { format: 'html', attachments });
  const messageId = String(message?.body?.mid || message?.mid || message?.id || '');
  db.prepare("UPDATE giveaways SET main_channel_published_at=datetime('now'),main_channel_message_id=? WHERE id=? AND COALESCE(main_channel_published_at,'')=''").run(messageId, gid);
  recordGiveawayMetric(gid, 'main_channel_publish', ADMIN_ID);
  recordGiveawayEvent(gid, 'published_to_main_channel', ADMIN_ID, { channel_chat_id: Number(channel.chat_id), channel_link: String(channel.link||''), message_id: messageId });
  return { ok: true, message: 'Опубликовано в канале RandGoRus.' };
}

let rgOutboxRunning=false;
async function processNotificationOutbox(limit=20){
 if(rgOutboxRunning)return;
 rgOutboxRunning=true;
 try{
  for(let n=0;n<Math.min(20,Math.max(1,Number(limit)||1));n++){
   const row=notificationQueue.claim();if(!row)break;
   try{await bot.api.sendMessageToUser(Number(row.user_id),String(row.message),row.format==='html'?{format:'html'}:undefined);}
   catch(e){notificationQueue.settle(row,false,e);continue;}
   notificationQueue.settle(row,true);
   if(n<limit-1)await new Promise(r=>setTimeout(r,1000));
  }
 }finally{rgOutboxRunning=false;}
}

function normalizeAvatarUrl(value) {
  const raw = String(value || '').trim();
  if (!raw || raw.length > 1200) return '';
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return '';
    u.username = '';
    u.password = '';
    u.hash = '';
    return u.toString();
  } catch {
    return '';
  }
}

function extractContextAvatarUrl(ctx) {
  const u = ctx?.user || ctx?.message?.sender || ctx?.callback_query?.sender || {};
  const list = [u.photo_url, u.avatar_url, u.avatarUrl, u.picture, u.profile_photo, u.profilePhoto, u.photo, u.userpic, u.userpic_url, u.image_url];
  for (const item of list) {
    if (!item) continue;
    const direct = typeof item === 'string' ? item : (item.url || item.href || item.link || item.src || '');
    const normalized = normalizeAvatarUrl(direct);
    if (normalized) return normalized;
  }
  return '';
}

function saveUser(ctx) {
  const id = getUserId(ctx);
  if (!id) return;
  const name = String(ctx.user?.name || ctx.user?.first_name || ctx.message?.sender?.name || '').slice(0, 100);
  const avatarUrl = extractContextAvatarUrl(ctx);
  db.prepare(`INSERT INTO users(max_user_id,first_name,avatar_url) VALUES(?,?,?) ON CONFLICT(max_user_id) DO UPDATE SET first_name=CASE WHEN excluded.first_name<>'' THEN excluded.first_name ELSE users.first_name END,avatar_url=CASE WHEN excluded.avatar_url<>'' THEN excluded.avatar_url ELSE users.avatar_url END`).run(id, name, avatarUrl);
}

function normalizeMaxLink(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = u.pathname.replace(/\/+$/, '').toLowerCase();
    return `${host}${pathname}`;
  } catch {
    return raw.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
  }
}

function validMaxLink(value) {
  const n = normalizeMaxLink(value);
  return n === 'max.ru' || n.startsWith('max.ru/');
}

function normalizeMaxHttpUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (!validMaxLink(raw)) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    u.protocol = 'https:';
    u.username = '';
    u.password = '';
    u.port = '';
    return u.toString();
  } catch {
    return null;
  }
}

function parseLocalEnd(date, time, offsetMinutes) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(time || ''))) return NaN;
  const [y, mo, d] = String(date).split('-').map(Number);
  const [hh, mm] = String(time).split(':').map(Number);
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return NaN;
  return Date.UTC(y, mo - 1, d, hh, mm) - Number(offsetMinutes || 0) * 60000;
}

function giveawayExpired(g) {
  if (!g?.end_date || !g?.end_time) return false;
  const ms = parseLocalEnd(g.end_date, g.end_time, 180);
  return Number.isFinite(ms) && Date.now() >= ms;
}

function addParticipantAtomic(giveawayId, userId, verifiedChannels) {
  const tx = db.transaction(() => {
    const current = db.prepare('SELECT * FROM giveaways WHERE id=?').get(Number(giveawayId));
    if (!current) return { ok: false, reason: 'not_found' };
    if (current.status !== 'active') return { ok: false, reason: 'closed' };
    if(requiredChannelRuntime.fingerprint(current)!==verifiedChannels)return {ok:false,reason:'closed'};
    if (giveawayExpired(current)) return { ok: false, reason: 'expired' };
    if (String(current.organizer_id || '') === String(userId)) return { ok: false, reason: 'organizer' };
    const inserted = db.prepare('INSERT OR IGNORE INTO giveaway_participants(giveaway_id,user_id) VALUES(?,?)').run(Number(giveawayId), String(userId));
    if (!inserted.changes) return { ok: false, reason: 'duplicate' };
    const count = db.prepare('SELECT COUNT(*) c FROM giveaway_participants WHERE giveaway_id=?').get(Number(giveawayId)).c;
    recordGiveawayEvent(Number(giveawayId), 'participant_joined', String(userId), { participant_count: Number(count || 0) });
    promotions.onJoin(Number(giveawayId),String(userId));
    return { ok: true, count: Number(count || 0) };
  });
  return tx.immediate();
}

function statusLabel(s) {
  return s === 'pending' ? '⏳ На модерации' : s === 'active' ? '🟢 Активен' : s === 'suspended' ? '⚠️ Временно приостановлен' : (s === 'completed' || s === 'finished') ? '🏁 Завершён' : s === 'rejected' ? '❌ Отклонён' : String(s || '—');
}

function giveawayReadyForPublication(g) {
  if (!g) return false;
  const winners = Number(g.winners_count);
  return !!String(g.title || '').trim() && !!String(g.description || '').trim() &&
    !!String(g.prize || '').trim() &&
    !!String(g.end_date || '').trim() && !!String(g.end_time || '').trim() &&
    !!String(g.image_url || '').trim() && !!String(g.image_path || '').trim() &&
    ['image/jpeg','image/png','image/webp'].includes(String(g.image_mime || '')) &&
    !!String(g.organizer_id || '').trim() && Number.isFinite(Number(g.channel_chat_id)) &&
    !!String(g.channel_url || '').trim() && Number.isInteger(winners) && winners >= 1 && winners <= 100 &&
    Number(g.timezone_offset ?? 180) === 180 &&
    ['auto','manual'].includes(String(g.winner_mode || '')) &&
    ['Доставка','Личная встреча','Электронный приз'].includes(String(g.delivery_type || ''));
}

const PUBLIC_CATALOG_WHERE = `
  coalesce(trim(g.title),'')<>'' AND coalesce(trim(g.description),'')<>'' AND
  coalesce(trim(g.prize),'')<>'' AND
  coalesce(trim(g.end_date),'')<>'' AND coalesce(trim(g.end_time),'')<>'' AND
  coalesce(trim(g.image_url),'')<>'' AND coalesce(trim(g.image_path),'')<>'' AND
  g.image_mime IN ('image/jpeg','image/png','image/webp') AND
  coalesce(trim(g.organizer_id),'')<>'' AND g.channel_chat_id IS NOT NULL AND
  coalesce(trim(g.channel_url),'')<>'' AND g.winners_count BETWEEN 1 AND 100 AND
  g.timezone_offset = 180 AND
  g.winner_mode IN ('auto','manual') AND
  g.delivery_type IN ('Доставка','Личная встреча','Электронный приз')
`;

const botPrizeImageCache = new Map();

async function imageAttachments(g) {
  const token = String(g?.image_token || ((!/^https?:/i.test(String(g?.image_url || '')) && !String(g?.image_url || '').startsWith('data:') && !String(g?.image_url || '').startsWith('/')) ? g?.image_url || '' : ''));
  if (token) return [{ type: 'image', payload: { token } }];
  if (!['image/jpeg','image/png','image/webp'].includes(String(g?.image_mime || ''))) return [];
  const filename = path.basename(String(g?.image_path || ''));
  if (!filename || filename !== String(g?.image_path || '') || !/^\d+\.(jpg|png|webp)$/i.test(filename)) return [];
  const absolute = path.join(PRIZE_IMAGE_DIR, filename);
  try {
    const stat = fs.statSync(absolute);
    if (!stat.isFile() || stat.size <= 0 || stat.size > 2.5 * 1024 * 1024) return [];
    const cacheKey = `${filename}:${Math.trunc(stat.mtimeMs)}:${stat.size}`;
    const cached = botPrizeImageCache.get(cacheKey);
    if (cached) return [cached];
    const buffer = fs.readFileSync(absolute);
    if (!['image/jpeg','image/png','image/webp'].includes(detectImageMime(buffer))) return [];
    const attachment = await bot.api.uploadImage({ source: buffer, timeout: 30_000 });
    botPrizeImageCache.set(cacheKey, attachment);
    while (botPrizeImageCache.size > 200) botPrizeImageCache.delete(botPrizeImageCache.keys().next().value);
    return [attachment];
  } catch (e) {
    console.error('MAX image upload:', e?.message || e);
    return [];
  }
}


function mainKeyboardFor() {
  return Keyboard.inlineKeyboard([
    [Keyboard.button.openApp('📱 Открыть приложение', BOT_NAME)],
    [Keyboard.button.callback('🎉 Я участник', 'role_contestant')],
    [Keyboard.button.callback('🎁 Я организатор', 'role_organizer')]
  ]);
}

function contestantKeyboard() {
  return Keyboard.inlineKeyboard([
    [Keyboard.button.openApp('📱 Открыть приложение', BOT_NAME)],
    [Keyboard.button.callback('🎁 Смотреть розыгрыши', 'giveaways_sync')],
    [Keyboard.button.callback('🎉 Мои участия', 'my_participations'), Keyboard.button.callback('🏆 Мои победы', 'my_wins')],
    [Keyboard.button.callback('💬 Мои сообщения', 'my_messages_sync')],
    [Keyboard.button.callback('👤 Мой профиль', 'profile')],
    [Keyboard.button.callback('ℹ️ Как это работает', 'help')],
    [Keyboard.button.callback('↩️ Сменить роль', 'back')]
  ]);
}

function organizerKeyboard(userId) {
  const rows = [
    [Keyboard.button.openApp('📱 Открыть приложение', BOT_NAME)],
    [Keyboard.button.callback('➕ Создать розыгрыш', 'create_sync')],
    [Keyboard.button.callback('📋 Мои розыгрыши', 'my_giveaways')],
    [Keyboard.button.callback('📢 Мои каналы', 'my_channels_sync')],
    [Keyboard.button.callback('📢 Как подключить канал', 'connect_channel_help')],
    [Keyboard.button.callback('💬 Мои сообщения', 'my_messages_sync')],
    [Keyboard.button.callback('👤 Мой профиль', 'profile')]
  ];
  if (String(userId) === ADMIN_ID) rows.push([Keyboard.button.callback('🔐 Админ-панель', 'admin_sync')]);
  rows.push([Keyboard.button.callback('ℹ️ Как это работает', 'help')]);
  rows.push([Keyboard.button.callback('↩️ Сменить роль', 'back')]);
  return Keyboard.inlineKeyboard(rows);
}

const backKeyboard = Keyboard.inlineKeyboard([[Keyboard.button.callback('↩️ Назад', 'back')]]);

async function showMainMenu(ctx) {
  const userId = getUserId(ctx);
  saveUser(ctx);
  if (userId) createStates.delete(userId);
  // MAX сейчас возвращает 400 Can't deserialize body на стартовую welcome-картинку.
  // Поэтому первое сообщение делаем текстовым, чтобы /start всегда отвечал стабильно.
  await ctx.reply('🎁 <b>Добро пожаловать в RandGoRus!</b>\n\nRandGoRus — это бот розыгрышей в MAX.\n\nЗдесь можно:\n🎉 участвовать в розыгрышах;\n🎁 создавать свои розыгрыши;\n📢 продвигать канал через розыгрыши;\n🏆 честно выбирать победителей.\n\nВыберите, как хотите продолжить:', { format: 'html', attachments: [mainKeyboardFor(userId)] });
}

async function showContestantMenu(ctx) {
  const userId = getUserId(ctx);
  saveUser(ctx);
  if (userId) createStates.delete(userId);
  await ctx.reply('🎉 <b>Раздел участника</b>\n\nЗдесь можно смотреть розыгрыши, участвовать, проверять свои участия и победы.', { format: 'html', attachments: [contestantKeyboard()] });
}

async function showOrganizerMenu(ctx) {
  const userId = getUserId(ctx);
  saveUser(ctx);
  if (userId) createStates.delete(userId);
  await ctx.reply('🎁 <b>Раздел организатора</b>\n\nЗдесь можно создать розыгрыш, подключить канал, смотреть свои розыгрыши и статистику.', { format: 'html', attachments: [organizerKeyboard(userId)] });
}

function rgBlocked(owner,chat){return !!db.prepare("SELECT 1 FROM rg_blocks WHERE platform='MAX' AND revoked_at IS NULL AND ((kind='organizer' AND target_id=?) OR (kind='channel' AND target_id=?)) LIMIT 1").get(String(owner),String(chat));}

async function syncChannelRecord(chatId, ownerUserId) {
  const id=Number(chatId), owner=String(ownerUserId||'');
  if(!validMaxId(id)||!validMaxId(owner,true))throw new Error('Некорректный канал или владелец MAX');
  if(rgBlocked(owner,id))throw new Error('Подключение ограничено администратором');
  const verified=await inspectOwnedChannel(ownershipApi,id,owner);
  if(!verified)throw new Error('Не подтверждены владелец канала или права бота');
  if(rgBlocked(owner,id))throw new Error('Подключение ограничено администратором');
  const chat=verified.chat,link=String(chat.link||'');
  db.prepare(`INSERT INTO channels(chat_id,owner_user_id,title,link,normalized_link,is_channel,bot_is_admin,active,updated_at) VALUES(?,?,?,?,?,1,1,1,datetime('now')) ON CONFLICT(chat_id) DO UPDATE SET owner_user_id=excluded.owner_user_id,title=excluded.title,link=excluded.link,normalized_link=excluded.normalized_link,is_channel=1,bot_is_admin=1,active=1,updated_at=datetime('now')`).run(id,owner,String(chat.title||''),link,normalizeMaxLink(link));
  return db.prepare('SELECT * FROM channels WHERE chat_id=?').get(id);
}

async function resolveConnectedChannel(userId, channelUrl) {
  if (rgBlocked(userId,'')) return null;
  const normalized = normalizeMaxLink(channelUrl);
  if (!normalized) return null;
  let row = db.prepare('SELECT * FROM channels WHERE owner_user_id=? AND normalized_link=? AND active=1 ORDER BY updated_at DESC LIMIT 1').get(String(userId), normalized);
  if (!row) {
    const ownRows = db.prepare('SELECT * FROM channels WHERE owner_user_id=? AND active=1').all(String(userId));
    row = ownRows.find(r => normalizeMaxLink(r.link) === normalized) || null;
  }
  if (!row || rgBlocked(userId,row.chat_id)) return null;
  try {
    const member = await bot.api.getChatMembership(Number(row.chat_id));
    const isAdmin = !!member?.is_admin || !!member?.is_owner;
    db.prepare("UPDATE channels SET bot_is_admin=?,active=1,updated_at=datetime('now') WHERE chat_id=?").run(isAdmin ? 1 : 0, Number(row.chat_id));
    if (!isAdmin) return null;
    const chat = await bot.api.getChat(Number(row.chat_id));
    if (String(chat?.type || '').toLowerCase() !== 'channel') return null;
    if(!await confirmedChannelOwner(ownershipApi,row.chat_id,chat,userId))return null;
    if(rgBlocked(userId,row.chat_id))return null;
    const link = String(chat?.link || row.link || '');
    if (link && normalizeMaxLink(link) !== normalized) return null;
    db.prepare("UPDATE channels SET owner_user_id=?,title=?,link=?,normalized_link=?,is_channel=1,bot_is_admin=1,active=1,updated_at=datetime('now') WHERE chat_id=?").run(String(userId), String(chat?.title || row.title || ''), link, normalizeMaxLink(link || channelUrl), Number(row.chat_id));
    return db.prepare('SELECT * FROM channels WHERE chat_id=?').get(Number(row.chat_id));
  } catch {
    db.prepare("UPDATE channels SET bot_is_admin=0,updated_at=datetime('now') WHERE chat_id=?").run(Number(row.chat_id));
    return null;
  }
}

async function verifyGiveawayChannel(g,strict=false) {
  if (!g?.channel_chat_id || !g?.organizer_id) return false;
  try {
    const chatId = Number(g.channel_chat_id);
    const member = await bot.api.getChatMembership(chatId);
    if (!member?.is_admin && !member?.is_owner) return false;
    const chat = await bot.api.getChat(chatId);
    if (String(chat?.type || '').toLowerCase() !== 'channel') return false;
    if(!await confirmedChannelOwner(ownershipApi,chatId,chat,g.organizer_id))return false;
    const liveLink = String(chat?.link || '').trim();
    if (liveLink && g.channel_url && normalizeMaxLink(liveLink) !== normalizeMaxLink(g.channel_url)) return false;
    db.prepare("UPDATE channels SET owner_user_id=?,title=?,link=?,normalized_link=?,is_channel=1,bot_is_admin=1,active=1,updated_at=datetime('now') WHERE chat_id=?").run(String(g.organizer_id), String(chat?.title || ''), liveLink || String(g.channel_url || ''), normalizeMaxLink(liveLink || g.channel_url || ''), chatId);
    return true;
  } catch (e) {
    console.error('Giveaway channel check:', e.message);
    if(strict&&![403,404].includes(Number(e.status||e.statusCode)))throw e;
    return false;
  }
}

async function isSubscribed(chatId, userId) {
  const response = await bot.api.getChatMembers(Number(chatId), { user_ids: [Number(userId)], count: 1 });
  return confirmedMemberIds(response,[String(userId)]).has(String(userId));
}

async function pauseGiveawaysForChannel(chatId, reason) {
  const id = Number(chatId);
  if (!Number.isFinite(id)) return 0;
  const textReason = String(reason || 'обязательный канал больше не подтверждён').slice(0, 500);
  const rows = db.prepare("UPDATE giveaways SET status='suspended',suspended_reason=?,suspended_at=datetime('now') WHERE status='active' AND (channel_chat_id=? OR EXISTS(SELECT 1 FROM rg_extra_channel_publications p,json_each(p.selected_json) j WHERE p.giveaway_id=giveaways.id AND json_extract(j.value,'$.chat_id')=?)) RETURNING id,title,organizer_id").all(textReason,id,id);
  if (!rows.length) return 0;
  for (const g of rows) {
    const eventId = recordGiveawayEvent(g.id, 'suspended', 'system', { reason: textReason, channel_chat_id: id });
    const uid = String(g.organizer_id || '');
    if (!/^\d+$/.test(uid)) continue;
    enqueueNotification(`giveaway:${g.id}:suspended:event:${eventId}`, uid, `⚠️ <b>РОЗЫГРЫШ ВРЕМЕННО ПРИОСТАНОВЛЕН</b>\n\n🎁 ${escapeHtml(g.title || 'Розыгрыш')}\nПричина: ${escapeHtml(textReason)}.\n\nУчастники и условия сохранены. Восстановите обязательный канал — RandGoRus автоматически вернёт розыгрыш в работу.`);
  }
  processNotificationOutbox().catch(e => console.error('Pause outbox:', e.message));
  return rows.length;
}

let channelAuditCursor = 0;
async function auditActiveGiveawayChannels() {
  const missing = db.prepare("SELECT id,title,organizer_id FROM giveaways WHERE status='active' AND channel_chat_id IS NULL ORDER BY id LIMIT 100").all();
  if (missing.length) {
    const suspendMissing = db.prepare("UPDATE giveaways SET status='suspended',suspended_reason='обязательный канал не подтверждён',suspended_at=datetime('now') WHERE id=? AND status='active' AND channel_chat_id IS NULL");
    for (const g of missing) {
      if (!suspendMissing.run(g.id).changes) continue;
      const eventId = recordGiveawayEvent(g.id, 'suspended', 'system', { reason: 'обязательный канал не подтверждён', channel_chat_id: null });
      const uid = String(g.organizer_id || '');
      if (/^\d+$/.test(uid)) enqueueNotification(`giveaway:${g.id}:suspended:event:${eventId}`, uid, `⚠️ РОЗЫГРЫШ ВРЕМЕННО ПРИОСТАНОВЛЕН\n\n🎁 ${String(g.title || 'Розыгрыш')}\nПричина: обязательный канал не подтверждён.\n\nИстория участия сохранена. Подключите обязательный канал для восстановления розыгрыша.`, 'plain');
    }
  }

  let targets = db.prepare("SELECT id,title,status,channel_chat_id,organizer_id,channel_url FROM giveaways WHERE status IN ('active','suspended') AND channel_chat_id IS NOT NULL AND id>? ORDER BY id LIMIT 100").all(channelAuditCursor);
  if (!targets.length && channelAuditCursor !== 0) {
    channelAuditCursor = 0;
    targets = db.prepare("SELECT id,title,status,channel_chat_id,organizer_id,channel_url FROM giveaways WHERE status IN ('active','suspended') AND channel_chat_id IS NOT NULL AND id>? ORDER BY id LIMIT 100").all(0);
  }
  if (!targets.length) return;
  channelAuditCursor = targets.length < 100 ? 0 : Number(targets[targets.length - 1].id);

  const groups = new Map();
  for (const g of targets) {
    const key = `${Number(g.channel_chat_id)}:${String(g.organizer_id || '')}:${normalizeMaxLink(g.channel_url || '')}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(g);
  }

  for (const group of groups.values()) {
    const sample = group[0], chatId = Number(sample.channel_chat_id);
    try {
      const member = await bot.api.getChatMembership(chatId);
      const chat = await bot.api.getChat(chatId);
      const isAdmin = !!member?.is_admin || !!member?.is_owner;
      const isChannel = String(chat?.type || '').toLowerCase() === 'channel';
      const ownerOk = isAdmin&&isChannel&&await confirmedChannelOwner(ownershipApi,chatId,chat,sample.organizer_id);
      const liveLink = String(chat?.link || '').trim();
      const linkOk = !liveLink || !sample.channel_url || normalizeMaxLink(liveLink) === normalizeMaxLink(sample.channel_url);
      db.prepare("UPDATE channels SET bot_is_admin=?,active=1,updated_at=datetime('now') WHERE chat_id=?").run(isAdmin ? 1 : 0, chatId);

      if (!isAdmin || !isChannel || !ownerOk || !linkOk) {
        const reason = !isAdmin ? 'бот больше не является администратором обязательного канала' : !ownerOk ? 'владелец обязательного канала изменился' : !linkOk ? 'ссылка обязательного канала изменилась' : 'обязательный канал больше не подтверждён';
        await pauseGiveawaysForChannel(chatId, reason);
        continue;
      }

      for (const g of group) {
        let allOk=true;
        for(const c of requiredChannelRuntime.extrasFor(g)){
          if(!await verifyGiveawayChannel({...g,channel_chat_id:c.chat_id,channel_url:c.link},true)){allOk=false;await pauseGiveawaysForChannel(c.chat_id,'дополнительный обязательный канал не подтверждён');}
        }
        if(!allOk||g.status!=='suspended')continue;
        const resumed = db.prepare("UPDATE giveaways SET status='active',suspended_reason='',suspended_at=NULL WHERE id=? AND status='suspended'").run(g.id);
        if (!resumed.changes) continue;
        const eventId = recordGiveawayEvent(g.id, 'resumed', 'system', { channel_chat_id: chatId });
        const uid = String(g.organizer_id || '');
        if (/^\d+$/.test(uid)) enqueueNotification(`giveaway:${g.id}:resumed:event:${eventId}`, uid, `✅ РОЗЫГРЫШ ВОССТАНОВЛЕН\n\n🎁 ${String(g.title || 'Розыгрыш')}\nОбязательный канал снова подтверждён. Розыгрыш автоматически возвращён в работу.`, 'plain');
      }
    } catch (e) {
      console.error('Channel audit transient error', chatId, e.message);
    }
  }
}

let channelAuditBusy = false;
async function runChannelAudit() {
  if (channelAuditBusy) return;
  channelAuditBusy = true;
  try { await auditActiveGiveawayChannels(); }
  finally { channelAuditBusy = false; }
}

function participantsFor(giveawayId) {
  return db.prepare('SELECT user_id FROM giveaway_participants WHERE giveaway_id=? ORDER BY user_id').all(giveawayId).map(x => String(x.user_id));
}

function requiredChannelApi(g){
  return {verifyBinding:c=>verifyGiveawayChannel({...g,channel_chat_id:c.chat_id,channel_url:c.link}),isMember:(c,uid)=>isSubscribed(c.chat_id,uid),members:(c,batch)=>bot.api.getChatMembers(c.chat_id,{user_ids:batch.map(Number),count:batch.length})};
}
async function eligibleParticipantsAtDraw(giveaway) {
  const participants=participantsFor(giveaway.id);
  try{return await requiredChannelRuntime.eligible(giveaway,participants,requiredChannelApi(giveaway));}
  catch(e){console.error('Draw subscription verification:',e.message);throw Error('MAX временно не подтвердил подписки участников. Жеребьёвка отложена');}
}

async function selectGiveawayWinners(giveawayId, mode = 'auto') {
  const id = Number(giveawayId);
  const initial = db.prepare('SELECT * FROM giveaways WHERE id=?').get(id);
  if (!initial) throw new Error('Розыгрыш не найден');
  if (['finished', 'completed'].includes(initial.status)) {
    const existing = db.prepare('SELECT user_id FROM giveaway_winners WHERE giveaway_id=? ORDER BY id').all(id).map(x => String(x.user_id));
    return { success: false, alreadyFinished: true, giveaway: initial, winners: existing, participantsCount: participantsFor(id).length };
  }
  if (initial.status !== 'active') throw new Error('Розыгрыш не активен');
  if (!giveawayExpired(initial)) throw new Error('Время розыгрыша ещё не закончилось');

  const verifiedChannels=requiredChannelRuntime.fingerprint(initial);
  const eligibility = await eligibleParticipantsAtDraw(initial);
  const drawUuid = crypto.randomUUID();
  const tx = db.transaction(() => {
    const g = db.prepare('SELECT * FROM giveaways WHERE id=?').get(id);
    if (!g) return { kind: 'missing' };
    if (['finished', 'completed'].includes(g.status)) {
      const existing = db.prepare('SELECT user_id FROM giveaway_winners WHERE giveaway_id=? ORDER BY id').all(id).map(x => String(x.user_id));
      return { kind: 'finished', giveaway: g, winners: existing, participantsCount: participantsFor(id).length };
    }
    if (g.status !== 'active') return { kind: 'invalid' };

    if(requiredChannelRuntime.fingerprint(g)!==verifiedChannels||!giveawayExpired(g))return {kind:'stale'};
    const participants = participantsFor(id);
    if (participants.length !== eligibility.participants.length || participants.some((x, i) => x !== eligibility.participants[i])) return { kind: 'stale' };
    const claim = db.prepare("UPDATE giveaways SET status='finished' WHERE id=? AND status='active'").run(id);
    if (!claim.changes) return { kind: 'invalid' };

    const eligibleSet = new Set(eligibility.eligible);
    const eligible = participants.filter(x => eligibleSet.has(x));
    const ineligible = participants.filter(x => !eligibleSet.has(x));
    const markEligibility = db.prepare("UPDATE giveaway_participants SET eligible_at_draw=?,eligibility_checked_at=datetime('now'),eligibility_reason=? WHERE giveaway_id=? AND user_id=?");
    for (const userId of participants) markEligibility.run(eligibleSet.has(userId) ? 1 : 0, eligibleSet.has(userId) ? 'subscribed' : 'not_subscribed', id, userId);
    const outcome = computeDrawOutcome({ giveaway: g, participants, eligible, bonusWeights: Number(g.draw_protocol_version)===3?readBonusWeights(db,g.id):undefined });
    const winners = outcome.winners;
    const participantsHash = outcome.participantsHash;
    const eligibleHash = outcome.eligibleHash;
    db.prepare('DELETE FROM giveaway_winners WHERE giveaway_id=?').run(id);
    const insert = db.prepare('INSERT OR IGNORE INTO giveaway_winners(giveaway_id,user_id,winner_name,winner_profile_url) VALUES(?,?,?,?)');
    for (const userId of winners) {
      const user = db.prepare('SELECT first_name,max_profile_url FROM users WHERE max_user_id=?').get(String(userId));
      const profile = normalizeMaxHttpUrl(user?.max_profile_url || '');
      insert.run(id, userId, String(user?.first_name || 'Победитель').slice(0, 100), profile === null ? '' : profile);
    }
    db.prepare('INSERT INTO giveaway_draws(giveaway_id,draw_uuid,mode,participants_count,participants_hash,eligible_participants_count,ineligible_participants_count,eligible_participants_hash,eligibility_verified,draw_seed_reveal,draw_commitment,draw_randomness_hash,draw_material_hash,algorithm,protocol_version,winners_json,bonus_weights_json,bonus_weights_hash,total_ticket_count,eligible_ticket_count) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, drawUuid, String(mode), participants.length, participantsHash, eligible.length, ineligible.length, eligibleHash, 1, outcome.seedReveal, outcome.commitment, outcome.randomnessHash, outcome.materialHash, outcome.algorithm, outcome.protocolVersion, JSON.stringify(winners),outcome.weightsJson||'[]',outcome.weightsHash||'',outcome.totalTickets||0,outcome.eligibleTickets||0);
    recordGiveawayEvent(id, 'draw_completed', String(mode), { draw_uuid: drawUuid, participants: participants.length, eligible: eligible.length, ineligible: ineligible.length, winners: winners.length, protocol_version: outcome.protocolVersion, algorithm: outcome.algorithm, commitment: outcome.commitment || null });
    return { kind: 'drawn', giveaway: g, winners, participants, eligible, ineligible, drawUuid, protocolVersion: outcome.protocolVersion };
  });

  const result = tx.immediate();
  if (result.kind === 'missing') throw new Error('Розыгрыш не найден');
  if (result.kind === 'invalid') throw new Error('Розыгрыш не активен');
  if (result.kind === 'stale') throw new Error('Состав участников изменился во время проверки. Повторите жеребьёвку');
  if (result.kind === 'finished') {
    return { success: false, alreadyFinished: true, giveaway: result.giveaway, winners: result.winners, participantsCount: result.participantsCount };
  }

  const g = result.giveaway;
  const winners = result.winners;
  const participants = result.participants;
  const eligible = result.eligible || [];
  const ineligible = result.ineligible || [];
  for (const winnerId of winners) {
    enqueueNotification(`draw:${result.drawUuid}:winner:${winnerId}`, winnerId, `🎉 <b>ПОЗДРАВЛЯЕМ! ВЫ ПОБЕДИЛИ!</b>

🎁 <b>${escapeHtml(g.title || 'Розыгрыш')}</b>
🎁 Приз: ${escapeHtml(g.prize || 'Не указан')}
📦 Получение: ${escapeHtml(g.delivery_type || 'Уточняйте у организатора')}

Результат сохранён в разделе «Мои победы».`);
  }
  if (g.organizer_id) {
    const winnerRows = db.prepare(`SELECT user_id,COALESCE(NULLIF(winner_name,''),'Победитель') winner_name FROM giveaway_winners WHERE giveaway_id=? ORDER BY id`).all(g.id);
    const lines = winnerRows.map((w, i) => `${i + 1}. ${w.winner_name} (${w.user_id})`).join(String.fromCharCode(10)) || 'Допущенных участников не было.';
    enqueueNotification(`draw:${result.drawUuid}:organizer:${g.organizer_id}`, g.organizer_id, `🏁 <b>РОЗЫГРЫШ ЗАВЕРШЁН</b>

🎁 ${escapeHtml(g.title || 'Розыгрыш')}
👥 Всего участников: ${participants.length}
✅ Допущено после проверки подписки: ${eligible.length}
🚫 Не допущено: ${ineligible.length}
🏆 Победителей: ${winners.length}

${escapeHtml(lines)}`);
  }
  await processNotificationOutbox().catch(e => console.error('Notification outbox immediate:', e.message));
  return { success: true, giveaway: g, winners, participantsCount: participants.length, eligibleParticipantsCount: eligible.length, ineligibleParticipantsCount: ineligible.length, drawUuid: result.drawUuid };
}

async function approveGiveaway(id) {
  const g = db.prepare('SELECT * FROM giveaways WHERE id=?').get(Number(id));
  if (!g) return { ok: false, message: 'Розыгрыш не найден.' };
  if (g.status !== 'pending') return { ok: false, message: 'Этот розыгрыш уже обработан.' };
  let channelPlan;try{channelPlan=requiredChannelRuntime.prepareApproval(g);}catch(e){return {ok:false,message:e.message};}
  if (!giveawayReadyForPublication(g)) return { ok: false, message: 'Розыгрыш заполнен не полностью. Проверьте название, приз, условия, дату, время, канал, способ получения и настройки победителей.' };
  if (!g.channel_chat_id) return { ok: false, message: 'Обязательный канал ещё не подтверждён. Организатору нужно подключить канал.' };
  for(const c of channelPlan.channels)if(!await requiredChannelApi(g).verifyBinding(c))return {ok:false,message:'Обязательный канал не подтверждён. Проверьте владельца канала и права бота.'};
  if (giveawayExpired(g)) return { ok: false, message: 'Дата окончания уже прошла. Сначала измените дату.' };
  const participantCount = Number(db.prepare('SELECT COUNT(*) c FROM giveaway_participants WHERE giveaway_id=?').get(g.id)?.c || 0);
  const proof = commitmentForActivation({ secret: g.draw_seed_secret, commitment: g.draw_seed_commitment, protocolVersion: g.draw_protocol_version, participantCount });
  const committedAt = proof.created ? new Date().toISOString() : (g.draw_seed_committed_at || null);
  let activated;
  try{activated=db.transaction(()=>{requiredChannelRuntime.sealApproval(g,channelPlan);return db.prepare("UPDATE giveaways SET status='active',manual_draw_notified_at=NULL,suspended_reason='',suspended_at=NULL,rejection_reason='',draw_seed_secret=?,draw_seed_commitment=?,draw_seed_committed_at=?,draw_protocol_version=? WHERE id=? AND status='pending'").run(proof.secret, proof.commitment, committedAt, proof.protocolVersion, g.id);}).immediate();}catch(e){if(e.status)return {ok:false,message:e.message};throw e;}

  if (!activated.changes) return { ok: false, message: 'Статус розыгрыша уже изменился. Обновите список.' };
  recordGiveawayEvent(g.id, 'approved', ADMIN_ID, { from: 'pending', to: 'active', draw_protocol_version: proof.protocolVersion, draw_commitment: proof.commitment || null, committed_at: committedAt });
  recordGiveawayMetric(g.id, 'approved', ADMIN_ID);
  if (g.organizer_id) enqueueNotification(`giveaway:${g.id}:approved:${Date.now()}`, g.organizer_id, `✅ <b>ВАШ РОЗЫГРЫШ ОДОБРЕН!</b>\n\n«${escapeHtml(g.title || '')}» опубликован в каталоге.`);
  let publishText = '';
  try {
    const pub = await publishGiveawayToMainChannel(g.id);
    publishText = pub.ok ? '\n📢 Розыгрыш опубликован в канале RandGoRus.' : '\n⚠️ В каталог добавлен, но в главный канал не отправлен: ' + pub.message;
  } catch (e) {
    publishText = '\n⚠️ В каталог добавлен, но автопубликация в канал дала ошибку.';
    console.error('main channel publish:', e);
  }
  processNotificationOutbox().catch(e=>console.error('Approval notify outbox:',e.message));
  return { ok: true, message: '✅ Розыгрыш одобрен и опубликован.' + publishText };
}

async function rejectGiveaway(id, reason = '') {
  const g = db.prepare('SELECT * FROM giveaways WHERE id=?').get(Number(id));
  if (!g) return { ok: false, message: 'Розыгрыш не найден.' };
  if (!['pending','active','suspended'].includes(String(g.status))) return { ok: false, message: 'Этот розыгрыш уже обработан.' };
  const cleanReason = String(reason || 'Причина не указана').trim().slice(0, 500);
  const rejected = db.prepare("UPDATE giveaways SET status='rejected',suspended_reason='',suspended_at=NULL,rejection_reason=? WHERE id=? AND status=?").run(cleanReason, g.id, g.status);
  if (!rejected.changes) return { ok: false, message: 'Статус розыгрыша уже изменился. Обновите список.' };
  recordGiveawayEvent(g.id, g.status === 'pending' ? 'rejected' : 'removed_from_publication', ADMIN_ID, { from: g.status, to: 'rejected', reason: cleanReason });
  recordGiveawayMetric(g.id, 'rejected', ADMIN_ID);
  if (g.organizer_id) {
    const text = g.status === 'active' || g.status === 'suspended'
      ? `⚠️ <b>РОЗЫГРЫШ СНЯТ С ПУБЛИКАЦИИ</b>\n\n«${escapeHtml(g.title || '')}» снят модератором.\n\nПричина: ${escapeHtml(cleanReason)}\n\nИстория участия сохранена.`
      : `❌ <b>РОЗЫГРЫШ НЕ ПРОШЁЛ МОДЕРАЦИЮ</b>\n\n«${escapeHtml(g.title || '')}» отклонён.\n\nПричина: ${escapeHtml(cleanReason)}`;
    enqueueNotification(`giveaway:${g.id}:rejected:${Date.now()}`, g.organizer_id, text);
    processNotificationOutbox().catch(e=>console.error('Reject notify outbox:',e.message));
  }
  return { ok: true, message: (g.status === 'active' || g.status === 'suspended' ? '⚠️ Розыгрыш снят с публикации.' : '❌ Розыгрыш отклонён.') + '\nПричина: ' + cleanReason };
}

async function showDelivery(ctx) {
  await ctx.reply('🚚 <b>Как получить приз?</b>', { format: 'html', attachments: [Keyboard.inlineKeyboard([
    [Keyboard.button.callback('📦 Доставка', 'sync_delivery_delivery')],
    [Keyboard.button.callback('🤝 Личная встреча', 'sync_delivery_meeting')],
    [Keyboard.button.callback('📱 Электронный приз', 'sync_delivery_electronic')]
  ])] });
}

async function showCreatePreview(ctx, s) {
  await ctx.reply(
    '👁️ <b>Предварительный просмотр</b>\n\n' +
    `📝 <b>${escapeHtml(s.title || 'Без названия')}</b>\n` +
    `🎁 Приз: ${escapeHtml(s.prize || '—')}\n` +
    `📋 Условия: ${escapeHtml(s.description || '—')}\n` +
    `📢 Канал: ${escapeHtml(s.channel_url || '—')}\n` +
    `🕒 Время окончания: МСК\n` +
    `🚚 Получение: ${escapeHtml(s.delivery_type || '—')}\n` +
    `🏆 Победителей: ${Number(s.winners_count || 1)}\n` +
    `📅 Окончание: ${escapeHtml(s.end_date || '—')} ${escapeHtml(s.end_time || '')}\n` +
    `🎲 Выбор: ${s.winner_mode === 'manual' ? '👤 Вручную' : '🤖 Автоматически'}`,
    { format: 'html', attachments: [Keyboard.inlineKeyboard([
      [Keyboard.button.callback('↩️ Начать заново', 'create_sync')],
      [Keyboard.button.callback('🚀 ОТПРАВИТЬ НА МОДЕРАЦИЮ', 'sync_submit')]
    ])] }
  );
}

bot.command('start', showMainMenu);
bot.action('main_menu', showMainMenu);
bot.action('back', showMainMenu);
bot.action('role_contestant', showContestantMenu);
bot.action('role_organizer', showOrganizerMenu);

bot.on('bot_added', async ctx => {
  const id=Number(ctx.chatId);
  if(!validMaxId(id)||rgBlocked(ADMIN_ID,id))return;
  let row=null;
  for(const delay of [0,5000,10000,15000]){
    if(delay)await new Promise(r=>setTimeout(r,delay));
    try{row=await syncChannelRecord(id,ADMIN_ID);break;}catch(e){if(rgBlocked(ADMIN_ID,id))return;console.error('CHANNEL CHECK:',e.status||e.code||'unverified');}
  }
  if(!row)return;
  const owner=String(row.owner_user_id);
  const text='✅ Канал «'+escapeHtml(row.title||'Без названия')+'» подключён к RandGoRus. Теперь его можно использовать для проверки подписки в розыгрышах.';
  try{await bot.api.sendMessageToUser(Number(owner),text,{format:'html'});}catch(e){enqueueNotification('channel:'+id+':added:'+owner+':'+Date.now(),owner,text);}
  processNotificationOutbox().catch(e=>console.error('Channel added outbox:',e.message));
});

bot.on('bot_removed', async ctx => {
  const chatId = Number(ctx.chatId);
  if(!validMaxId(chatId))return;
  try{const current=await bot.api.getChatMembership(chatId);if(current?.is_admin||current?.is_owner)return;}catch(e){if(![403,404].includes(Number(e.status||e.statusCode)))return;}
  const row = db.prepare('SELECT is_channel FROM channels WHERE chat_id=?').get(chatId);
  db.prepare("UPDATE channels SET active=0,bot_is_admin=0,updated_at=datetime('now') WHERE chat_id=?").run(chatId);
  if (Number(row?.is_channel) === 1 || ctx.update?.is_channel) await pauseGiveawaysForChannel(chatId, 'бот удалён из обязательного канала');
});

bot.action('giveaways_sync', async ctx => {
  await ctx.reply('🎁 <b>Каталог розыгрышей</b>\n\nВыберите раздел:', { format: 'html', attachments: [Keyboard.inlineKeyboard([
    [Keyboard.button.callback('🆕 Новые', 'catalog_new'), Keyboard.button.callback('🔥 Активные', 'catalog_popular')],
    [Keyboard.button.callback('⏳ Скоро', 'catalog_soon'), Keyboard.button.callback('🏆 Завершённые', 'catalog_completed')],
    [Keyboard.button.callback('↩️ Назад', 'back')]
  ])] });
});

async function sendCatalog(ctx, mode = 'new', offset = 0) {
  const safeMode = ['new','popular','soon','completed'].includes(String(mode)) ? String(mode) : 'new';
  const pageSize = 6;
  const safeOffset = Math.max(0, Math.min(6000, Number(offset) || 0));
  let where = `g.status='active' AND (${PUBLIC_CATALOG_WHERE})`, order = 'g.created_at DESC';
  if (safeMode === 'completed') { where = `g.status IN ('completed','finished') AND (${PUBLIC_CATALOG_WHERE})`; order = 'g.created_at DESC'; }
  else if (safeMode === 'popular') order = 'participants DESC,g.created_at DESC';
  else if (safeMode === 'soon') order = "CASE WHEN g.end_date IS NULL OR g.end_date='' THEN 1 ELSE 0 END,g.end_date ASC,g.end_time ASC";
  const rows = db.prepare(`SELECT g.id,g.title,g.prize,g.end_date,g.end_time,(SELECT COUNT(*) FROM giveaway_participants p WHERE p.giveaway_id=g.id) participants FROM giveaways g WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(pageSize + 1, safeOffset);
  const hasMore = rows.length > pageSize;
  const page = rows.slice(0, pageSize);
  const label = safeMode === 'completed' ? '🏆 Завершённые' : safeMode === 'popular' ? '🔥 Активные' : safeMode === 'soon' ? '⏳ Скоро' : '🆕 Новые';
  if (!page.length && safeOffset === 0) return ctx.reply(`${label}\n\nРозыгрышей пока нет.`, { attachments: [backKeyboard] });
  if (!page.length) return ctx.reply(`${label}\n\nЭта страница уже недоступна. Вернитесь к списку разделов.`, { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('↩️ К категориям', 'giveaways_sync')]])] });
  const short = (value, max = 70) => { const text = String(value || ''); return text.length > max ? text.slice(0, max - 1) + '…' : text; };
  const lines = page.map((g, i) => `${safeOffset + i + 1}. 🎁 <b>${escapeHtml(short(g.title || 'Без названия'))}</b>\n🏆 ${escapeHtml(short(g.prize || 'Приз', 60))}\n👥 ${Number(g.participants || 0)} · 📅 ${escapeHtml(g.end_date || '—')} ${escapeHtml(g.end_time || '')}`).join('\n\n');
  const buttons = page.map((g, i) => [Keyboard.button.callback(`${safeOffset + i + 1}. ${short(g.title || 'Открыть', 34)}`, `open_giveaway_${g.id}`)]);
  const nav = [];
  if (safeOffset > 0) nav.push(Keyboard.button.callback('⬅️ Назад', `catalog_page_${safeMode}_${Math.max(0, safeOffset - pageSize)}`));
  if (hasMore) nav.push(Keyboard.button.callback('Дальше ➡️', `catalog_page_${safeMode}_${safeOffset + pageSize}`));
  if (nav.length) buttons.push(nav);
  buttons.push([Keyboard.button.callback('↩️ Категории', 'giveaways_sync')]);
  await ctx.reply(`🎁 <b>${label}</b>\n\n${lines}`, { format: 'html', attachments: [Keyboard.inlineKeyboard(buttons)] });
}

bot.action('catalog_new', ctx => sendCatalog(ctx, 'new', 0));
bot.action('catalog_popular', ctx => sendCatalog(ctx, 'popular', 0));
bot.action('catalog_soon', ctx => sendCatalog(ctx, 'soon', 0));
bot.action('catalog_completed', ctx => sendCatalog(ctx, 'completed', 0));
bot.action(/^catalog_page_(new|popular|soon|completed)_(\d+)$/, ctx => sendCatalog(ctx, ctx.match[1], Number(ctx.match[2])));

bot.action(/^open_giveaway_(\d+)$/, async ctx => {
  const id = Number(ctx.match[1]), userId = getUserId(ctx);
  const g = db.prepare(`SELECT g.*,(SELECT COUNT(*) FROM giveaway_participants p WHERE p.giveaway_id=g.id) participants FROM giveaways g WHERE g.id=?`).get(id);
  if (!g) return ctx.reply('❌ Розыгрыш не найден.');
  const ended = g.status === 'active' && giveawayExpired(g);
  const isOrganizer = String(g.organizer_id || '') === String(userId || '');
  const isParticipant = !!userId && !!db.prepare('SELECT 1 FROM giveaway_participants WHERE giveaway_id=? AND user_id=?').get(g.id, String(userId));
  const isAdminUser = String(userId || '') === ADMIN_ID;
  const publicVisible = ['active','completed','finished'].includes(String(g.status)) && giveawayReadyForPublication(g);
  if (!publicVisible && !isOrganizer && !isParticipant && !isAdminUser) return ctx.reply('❌ Розыгрыш не найден или пока недоступен.');
  if (publicVisible && userId) recordGiveawayMetric(g.id, 'view', userId);
  const rows = [];
  if(g.status==='active'&&!ended){for(const [i,c] of requiredChannelRuntime.channelList(g).entries())if(c.link)rows.push([Keyboard.button.link('📢 Обязательный канал '+(i+1),c.link)]);}
  if (g.status === 'active' && !ended && !isOrganizer && !isParticipant) rows.push([Keyboard.button.callback('🎉 УЧАСТВОВАТЬ', `participate_${g.id}`)]);
  if (publicVisible && !isOrganizer && !isAdminUser) rows.push([Keyboard.button.callback('⚠️ Пожаловаться', `report_${g.id}`)]);
  rows.push([Keyboard.button.callback('↩️ Назад', 'giveaways_sync')]);
  const stateLine = g.status === 'active' ? (ended ? '⏳ <b>Участие завершено — ожидаем итоги</b>' : isOrganizer ? '👤 <b>Вы организатор этого розыгрыша</b>' : isParticipant ? '✅ <b>Вы участвуете</b>' : '🟢 <b>Розыгрыш активен</b>') : `📊 <b>${escapeHtml(statusLabel(g.status))}</b>`;
  const participationLegalText = g.status === 'active' && !ended && !isOrganizer && !isParticipant
    ? '\n\n⚠️ Нажимая «Участвовать», вы соглашаетесь с Политикой конфиденциальности RandGoRus и передачей публичных данных вашего профиля организатору розыгрыша.'
    : '';
  let resultText = '';
  if (['finished','completed'].includes(String(g.status))) {
    const winners = db.prepare(`SELECT COALESCE(NULLIF(w.winner_name,''),u.first_name) first_name FROM giveaway_winners w LEFT JOIN users u ON u.max_user_id=w.user_id WHERE w.giveaway_id=? ORDER BY w.id`).all(g.id);
    const draw = db.prepare('SELECT draw_uuid,participants_count,participants_hash,eligible_participants_count,ineligible_participants_count,eligible_participants_hash,eligibility_verified,draw_seed_reveal,draw_commitment,draw_randomness_hash,draw_material_hash,algorithm,protocol_version,drawn_at FROM giveaway_draws WHERE giveaway_id=? ORDER BY id DESC LIMIT 1').get(g.id);
    const winnerLines = winners.length ? winners.map((w, i) => `${i + 1}. ${escapeHtml(w.first_name || 'Победитель')}`).join('\n') : 'Победителей нет.';
    resultText = `\n\n🏆 <b>РЕЗУЛЬТАТЫ:</b>\n${winnerLines}`;
    if (draw) {
      const eligibilityLine = Number(draw.eligibility_verified || 0) === 1
        ? `\n✅ Допущено после проверки подписки: ${Number(draw.eligible_participants_count || 0)}\n🚫 Не допущено: ${Number(draw.ineligible_participants_count || 0)}`
        : '\nℹ️ Исторический протокол: повторная проверка подписки при жеребьёвке ещё не применялась.';
      const proofLine = Number(draw.protocol_version || 1) === 2 && draw.draw_commitment && draw.draw_seed_reveal
        ? `\n🔐 Алгоритм: ${escapeHtml(draw.algorithm || '—')}\nCommitment: <code>${escapeHtml(draw.draw_commitment)}</code>\nReveal: <code>${escapeHtml(draw.draw_seed_reveal)}</code>\nХэш участников: <code>${escapeHtml(draw.participants_hash || '—')}</code>\nХэш допущенных: <code>${escapeHtml(draw.eligible_participants_hash || '—')}</code>\nИтоговая случайность: <code>${escapeHtml(draw.draw_randomness_hash || '—')}</code>\nХэш входных данных: <code>${escapeHtml(draw.draw_material_hash || '—')}</code>`
        : '';
      resultText += `\n\n🔎 <b>Протокол жеребьёвки</b>\nВсего участников: ${Number(draw.participants_count || 0)}${eligibilityLine}${proofLine}\nID: <code>${escapeHtml(draw.draw_uuid || '')}</code>\nПроведена: ${escapeHtml(draw.drawn_at || '—')}`;
    }
  }
  const fairnessText = Number(g.draw_protocol_version || 1) === 2 && g.draw_seed_commitment
    ? `\n\n🔐 <b>Код честности:</b> <code>${escapeHtml(g.draw_seed_commitment)}</code>${g.draw_seed_committed_at ? `\nЗафиксирован: ${escapeHtml(g.draw_seed_committed_at)}` : ''}`
    : '';
  await ctx.reply(
    `🎁 <b>${escapeHtml(g.title || 'Без названия')}</b>\n\n${stateLine}\n\n🎁 <b>Приз:</b> ${escapeHtml(g.prize || '—')}\n👥 <b>Участников:</b> ${Number(g.participants || 0)}\n🏆 <b>Победителей:</b> ${Number(g.winners_count || 1)}\n📅 <b>Окончание:</b> ${escapeHtml(g.end_date || '—')} ${escapeHtml(g.end_time || '')} (МСК)\n\n📋 <b>Условия:</b>\n${escapeHtml(g.description || '—')}${participationLegalText}${fairnessText}${resultText}`,
    { format: 'html', attachments: [...(await imageAttachments(g)), Keyboard.inlineKeyboard(rows)] }
  );
});

bot.action(/^participate_(\d+)$/, async ctx => {
  const id = Number(ctx.match[1]), userId = getUserId(ctx);
  saveUser(ctx);
  recordGiveawayMetric(id, 'join_click', userId);
  const g = db.prepare('SELECT * FROM giveaways WHERE id=?').get(id);
  if (!g || g.status !== 'active' || !giveawayReadyForPublication(g)) return ctx.reply('❌ Этот розыгрыш уже недоступен для участия.');
  if(Number(g.draw_protocol_version)===3)return ctx.reply('🎟 В этом розыгрыше действуют бонусные номерки. Откройте розыгрыш в Mini App, ознакомьтесь с условиями и участвуйте там.');
  if (giveawayExpired(g)) return ctx.reply('⏳ Время участия в этом розыгрыше уже закончилось.');
  if (String(g.organizer_id || '') === String(userId)) return ctx.reply('⚠️ Организатор не может участвовать в собственном розыгрыше.');
  if (db.prepare('SELECT 1 FROM giveaway_participants WHERE giveaway_id=? AND user_id=?').get(id, String(userId))) return ctx.reply('⚠️ Вы уже участвуете в этом розыгрыше.');
  let verifiedChannels;
  try{
    verifiedChannels=requiredChannelRuntime.fingerprint(g);
    const missing=await requiredChannelRuntime.missing(g,userId,requiredChannelApi(g));
    if(missing.length){
      const rows=missing.map((c,i)=>[Keyboard.button.link('📢 Подписаться на канал '+(i+1),c.link)]);
      rows.push([Keyboard.button.callback('✅ ПРОВЕРИТЬ И УЧАСТВОВАТЬ',`participate_${g.id}`)]);
      return ctx.reply('📢 <b>Подпишитесь на все обязательные каналы.</b>\n\nПосле подписки нажмите «Проверить и участвовать».',{format:'html',attachments:[Keyboard.inlineKeyboard(rows)]});
    }
  }catch(e){console.error('Subscription check:',e.message);return ctx.reply('⚠️ Сейчас не удалось проверить все подписки. Попробуйте позже.');}
  try {
    const joined = addParticipantAtomic(id, userId,verifiedChannels);
    if (!joined.ok) {
      if (joined.reason === 'not_found' || joined.reason === 'closed') return ctx.reply('❌ Этот розыгрыш уже недоступен для участия.');
      if (joined.reason === 'expired') return ctx.reply('⏳ Время участия в этом розыгрыше уже закончилось.');
      if (joined.reason === 'organizer') return ctx.reply('⚠️ Организатор не может участвовать в собственном розыгрыше.');
      if (joined.reason === 'duplicate') return ctx.reply('⚠️ Вы уже участвуете.');
      return ctx.reply('❌ Не удалось добавить участие.');
    }
    recordGiveawayMetric(id, 'join', userId);
    await ctx.reply(`🎉 <b>ВЫ УЧАСТВУЕТЕ!</b>\n\n🎁 ${escapeHtml(g.title || 'Розыгрыш')}\n👥 Участников: ${joined.count}\n\n🍀 Желаем удачи!`, { format: 'html' });
  } catch (e) {
    console.error('Join transaction:', e); await ctx.reply('❌ Не удалось добавить участие.');
  }
});

bot.action('bot_organizer_legal_gate', async ctx => {
  const userId = getUserId(ctx); if (!userId) return;
  saveUser(ctx);
  await showBotOrganizerLegalGate(ctx);
});

bot.action('bot_legal_giveaway_rules', async ctx => {
  const userId = getUserId(ctx); if (!userId) return;
  saveUser(ctx);
  await sendBotLegalDocument(ctx, 'giveaway-rules', '📄 ОБЩИЕ ПРАВИЛА РОЗЫГРЫШЕЙ');
});

bot.action('bot_legal_organizer_terms', async ctx => {
  const userId = getUserId(ctx); if (!userId) return;
  saveUser(ctx);
  await sendBotLegalDocument(ctx, 'organizer-terms', '👤 УСЛОВИЯ ДЛЯ ОРГАНИЗАТОРОВ');
});

bot.action('bot_legal_accept_create', async ctx => {
  const userId = getUserId(ctx); if (!userId) return;
  saveUser(ctx);
  acceptOrganizerLegal(userId);
  await ctx.reply(`✅ Документы приняты.\n\nРедакция ${LEGAL_VERSION}. Теперь можно создать розыгрыш.`);
  await startBotGiveawayCreation(ctx, userId);
});

bot.action('create_sync', async ctx => {
  const pause=maintenance.active('create');if(pause)return ctx.reply('Создание розыгрышей временно недоступно: '+pause.reason);
  const userId = getUserId(ctx); if (!userId) return;
  saveUser(ctx);
  createStates.delete(userId);
  if (!organizerLegalAccepted(userId)) return showBotOrganizerLegalGate(ctx);
  await startBotGiveawayCreation(ctx, userId);
});

bot.action('sync_photo_accept', async ctx => {
  const userId = getUserId(ctx), s = createStates.get(userId);
  if (!s || s.step !== 'sync_photo_review' || !String(s.photo_draft || '').trim() || !readBotPhotoDraft(s).length) return ctx.reply('⚠️ Мастер создания устарел. Начните создание розыгрыша заново.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('🎁 СОЗДАТЬ РОЗЫГРЫШ', 'create_sync')]])] });
  s.step = 'sync_description'; createStates.set(userId, s);
  await ctx.reply('✅ Фото подтверждено.\n\n📝 <b>Описание и условия</b>\n\nНапишите условия участия в розыгрыше.', { format: 'html' });
});

bot.action('sync_photo_retry', async ctx => {
  const userId = getUserId(ctx), s = createStates.get(userId);
  if (!s || s.step !== 'sync_photo_review') return ctx.reply('⚠️ Мастер создания устарел. Начните создание розыгрыша заново.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('🎁 СОЗДАТЬ РОЗЫГРЫШ', 'create_sync')]])] });
  await ctx.reply('📷 Чтобы изменить фото, отправьте другое изображение.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('📷 ДРУГОЕ ФОТО', 'sync_photo_replace')]])] });
});

bot.action('sync_photo_replace', async ctx => {
  const userId = getUserId(ctx), s = createStates.get(userId);
  if (!s || !['sync_photo_review','sync_photo'].includes(String(s.step))) return ctx.reply('⚠️ Мастер создания устарел. Начните создание розыгрыша заново.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('🎁 СОЗДАТЬ РОЗЫГРЫШ', 'create_sync')]])] });
  cleanupBotPhotoDraft(s); delete s.photo_draft; delete s.photo_source_url; delete s.photo_token; delete s.photo_url;
  s.step = 'sync_photo'; createStates.set(userId, s);
  await ctx.reply('📷 Отправьте другую фотографию приза одним сообщением.');
});

bot.action('sync_channel_verify', async ctx => {
  const userId = getUserId(ctx), s = createStates.get(userId);
  if (!s || s.step !== 'sync_channel_verify') return ctx.reply('⚠️ Проверка канала устарела. Начните создание розыгрыша заново.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('🎁 СОЗДАТЬ РОЗЫГРЫШ', 'create_sync')]])] });
  const channel = await resolveConnectedChannel(userId, s.channel_url);
  if (!channel) return ctx.reply('❌ Канал пока не подтверждён.\n\nПроверьте, что бот добавлен именно в этот канал и назначен администратором, затем нажмите кнопку ещё раз.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('🔄 ПРОВЕРИТЬ КАНАЛ', 'sync_channel_verify')],[Keyboard.button.callback('↩️ Начать заново','create_sync')]])] });
  s.channel_chat_id = Number(channel.chat_id); s.timezone_offset = 180; s.step = 'sync_delivery'; createStates.set(userId, s);
  await ctx.reply(`✅ Канал «${escapeHtml(channel.title || 'Без названия')}» подтверждён.\n\n🕒 Все время в RandGoRus указывается по МСК.`, { format: 'html' });
  await showDelivery(ctx);
});

for (const [action, delivery] of Object.entries({ sync_delivery_delivery: 'Доставка', sync_delivery_meeting: 'Личная встреча', sync_delivery_electronic: 'Электронный приз' })) {
  bot.action(action, async ctx => {
    const userId = getUserId(ctx), s = createStates.get(userId);
    if (!s || s.step !== 'sync_delivery') return ctx.reply('⚠️ Мастер создания устарел. Начните создание розыгрыша заново.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('🎁 СОЗДАТЬ РОЗЫГРЫШ', 'create_sync')]])] });
    s.delivery_type = delivery; s.step = 'sync_winners'; createStates.set(userId, s);
    await ctx.reply('🏆 <b>Количество победителей</b>\n\nВведите целое число от 1 до 100.', { format: 'html' });
  });
}

bot.action('sync_winner_auto', async ctx => {
  const userId = getUserId(ctx), s = createStates.get(userId);
  if (!s || s.step !== 'sync_winner_mode') return ctx.reply('⚠️ Мастер создания устарел. Начните создание розыгрыша заново.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('🎁 СОЗДАТЬ РОЗЫГРЫШ', 'create_sync')]])] });
  s.winner_mode = 'auto'; s.step = 'sync_preview'; createStates.set(userId, s); await showCreatePreview(ctx, s);
});
bot.action('sync_winner_manual', async ctx => {
  const userId = getUserId(ctx), s = createStates.get(userId);
  if (!s || s.step !== 'sync_winner_mode') return ctx.reply('⚠️ Мастер создания устарел. Начните создание розыгрыша заново.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('🎁 СОЗДАТЬ РОЗЫГРЫШ', 'create_sync')]])] });
  s.winner_mode = 'manual'; s.step = 'sync_preview'; createStates.set(userId, s); await showCreatePreview(ctx, s);
});

bot.action('sync_submit', async ctx => {
  const userId = getUserId(ctx), s = createStates.get(userId);
  if (!s || s.step !== 'sync_preview') return ctx.reply('⚠️ Предпросмотр устарел. Начните создание розыгрыша заново.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('🎁 СОЗДАТЬ РОЗЫГРЫШ', 'create_sync')]])] });
  if (!organizerLegalAccepted(userId)) {
    createStates.delete(userId);
    await ctx.reply('📄 Перед отправкой розыгрыша нужно принять актуальные документы RandGoRus.');
    return showBotOrganizerLegalGate(ctx);
  }
  const winners = Number(s.winners_count);
  const timezone = 180;
  const createRequestKey = String(s.create_request_key || '').trim().toLowerCase();
  const validDelivery = ['Доставка', 'Личная встреча', 'Электронный приз'].includes(String(s.delivery_type || ''));
  const validMode = ['auto', 'manual'].includes(String(s.winner_mode || ''));
  const validCreateKey = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(createRequestKey);
  if (!String(s.title || '').trim() || !String(s.prize || '').trim() || !String(s.description || '').trim() || !String(s.channel_url || '').trim() || !String(s.photo_draft || '').trim() || !Number.isInteger(winners) || winners < 1 || winners > 100 || timezone !== 180 || !validDelivery || !validMode || !validCreateKey) {
    createStates.delete(userId);
    return ctx.reply('❌ Данные мастера неполные или устарели. Начните создание розыгрыша заново.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('🎁 СОЗДАТЬ РОЗЫГРЫШ', 'create_sync')]])] });
  }
  const photoBuffer = readBotPhotoDraft(s);
  if (!photoBuffer.length) {
    cleanupBotPhotoDraft(s); delete s.photo_draft;
    s.step = 'sync_photo'; createStates.set(userId, s);
    return ctx.reply('❌ Фото повреждено или устарело. Отправьте фотографию приза ещё раз.');
  }
  const recentCreated = Number(db.prepare("SELECT COUNT(*) c FROM giveaways WHERE organizer_id=? AND created_at>=datetime('now','-1 hour')").get(String(userId))?.c || 0);
  if (recentCreated >= 20) return ctx.reply('⏳ За последний час уже создано 20 розыгрышей. Подождите немного и отправьте этот розыгрыш позже.');
  const channel = await resolveConnectedChannel(userId, s.channel_url);
  if (!channel || Number(channel.chat_id) !== Number(s.channel_chat_id)) {
    s.step = 'sync_channel_verify'; createStates.set(userId, s);
    return ctx.reply('❌ Перед отправкой не удалось подтвердить канал. Проверьте права бота.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('🔄 ПРОВЕРИТЬ КАНАЛ', 'sync_channel_verify')]])] });
  }
  const end = parseLocalEnd(s.end_date, s.end_time, 180);
  if (!Number.isFinite(end) || end <= Date.now() + 60 * 1000) {
    s.step = 'sync_date'; createStates.set(userId, s); return ctx.reply('❌ Дата окончания уже прошла. Введите новую дату в формате ГГГГ-ММ-ДД.');
  }
  let createdGiveawayId = 0, storedPrizeImage = null;
  try {
    const r = db.prepare(`INSERT INTO giveaways(title,description,prize,start_date,end_date,end_time,winners_count,status,delivery_type,image_url,image_token,channel_url,channel_chat_id,organizer_id,winner_mode,timezone_offset,create_request_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      s.title, s.description, s.prize, new Date().toISOString().slice(0,10), s.end_date, s.end_time, s.winners_count, 'pending', s.delivery_type, '', '', s.channel_url, s.channel_chat_id, String(userId), s.winner_mode || 'auto', 180, createRequestKey
    );
    const id = Number(r.lastInsertRowid);
    createdGiveawayId = id;
    storedPrizeImage = saveBotPrizeImage(id, photoBuffer);
    db.prepare("UPDATE giveaways SET image_url=?,image_path=?,image_mime=?,image_token=?,image_ai_version=?,image_ai_processed_at=datetime('now') WHERE id=?").run(storedPrizeImage.publicUrl, storedPrizeImage.filename, storedPrizeImage.mime, '', 'manual-crop-v1', id);
    recordGiveawayEvent(id, 'created', String(userId), { source: 'max_bot', status: 'pending', image_version: 'manual-crop-v1' });
    createStates.delete(userId);
    try {
      await bot.api.sendMessageToUser(Number(ADMIN_ID), `🔔 <b>НОВЫЙ РОЗЫГРЫШ НА МОДЕРАЦИЮ</b>\n\nID: ${id}\n🎁 ${escapeHtml(s.title)}\n🏆 ${escapeHtml(s.prize)}\n📅 ${escapeHtml(s.end_date)} ${escapeHtml(s.end_time)} (МСК)`, { format: 'html', attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('✅ ОДОБРИТЬ', `approve_${id}`), Keyboard.button.callback('❌ ОТКЛОНИТЬ', `reject_${id}`)]])] });
    } catch (e) {
      console.error('Admin notify:', e.message);
      enqueueNotification(`giveaway:${id}:moderation:new:bot-fallback`, ADMIN_ID, `🔔 НОВЫЙ РОЗЫГРЫШ НА МОДЕРАЦИЮ\n\nID: ${id}\n🎁 ${String(s.title||'')}\n🏆 ${String(s.prize||'')}\nОткройте админ-панель RandGoRus для проверки.`, 'plain');
    }
    await ctx.reply('✅ <b>Розыгрыш отправлен на модерацию!</b>\n\nПосле одобрения он появится в общем каталоге.', { format: 'html', attachments: [mainKeyboardFor(userId)] });
  } catch (e) {
    if (!createdGiveawayId) {
      const existing = db.prepare('SELECT id,status FROM giveaways WHERE organizer_id=? AND create_request_key=? LIMIT 1').get(String(userId), createRequestKey);
      if (existing) {
        const current = createStates.get(userId);
        if (current && String(current.create_request_key || '') === createRequestKey) createStates.delete(userId);
        return ctx.reply(`✅ <b>Этот розыгрыш уже отправлен на модерацию.</b>\n\nID: ${Number(existing.id)}`, { format: 'html', attachments: [mainKeyboardFor(userId)] });
      }
    }
    if (storedPrizeImage?.filename) {
      try {
        const safe = path.basename(String(storedPrizeImage.filename || ''));
        if (safe && safe === String(storedPrizeImage.filename)) fs.unlinkSync(path.join(PRIZE_IMAGE_DIR, safe));
      } catch {}
    }
    if (createdGiveawayId) {
      try { db.prepare("DELETE FROM giveaways WHERE id=? AND status='pending' AND organizer_id=? AND create_request_key=?").run(createdGiveawayId, String(userId), createRequestKey); } catch {}
    }
    if(String(e.message).includes('RG_BLOCKED'))return ctx.reply('Организатор или канал ограничен администратором.');
    if(String(e.message).includes('RG_MAINTENANCE_CREATE'))return ctx.reply('Создание розыгрышей временно недоступно. Ваш черновик сохранён.');
    console.error('sync_submit:', e);
    await ctx.reply('❌ Не удалось создать розыгрыш. Попробуйте ещё раз.');
  }
});

bot.on('message_created', async ctx => {
  const userId = getUserId(ctx); if (!userId) return;
  const s = createStates.get(userId); if (!s) return;
  const text = String(ctx.message?.body?.text || '').trim();

  if (s.step === 'report_custom') {
    if (!text) return ctx.reply('✍️ Напишите причину жалобы текстом.');
    const gid = Number(s.giveaway_id);
    createStates.delete(userId);
    const result = saveGiveawayReport(gid, userId, 'other', text);
    return ctx.reply(result.message, { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('↩️ К розыгрышу', `open_giveaway_${gid}`)]])] });
  }

  if (s.step === 'admin_reject_custom' && String(userId) === ADMIN_ID) {
    if (!text) return ctx.reply('✍️ Напишите причину отклонения текстом.');
    const gid = Number(s.giveaway_id);
    createStates.delete(userId);
    const r = await rejectGiveaway(gid, text);
    return ctx.reply(r.message, { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('⏳ К модерации','admin_pending_sync')],[Keyboard.button.callback('⚙️ К розыгрышу',`admin_manage_sync_${gid}`)]])] });
  }

  if (s.step === 'sync_title') {
    if (!text) return ctx.reply('✏️ Введите название розыгрыша.');
    s.title = text.slice(0, 200); s.step = 'sync_prize'; createStates.set(userId, s);
    return ctx.reply('🎁 <b>Что разыгрываете?</b>\n\nНапишите название приза.', { format: 'html' });
  }
  if (s.step === 'sync_prize') {
    if (!text) return ctx.reply('🎁 Напишите название приза.');
    s.prize = text.slice(0, 300); s.step = 'sync_photo'; createStates.set(userId, s);
    return ctx.reply('🖼️ <b>Фото розыгрыша</b>\n\nОтправьте фотографию приза одним сообщением.', { format: 'html' });
  }
  if (s.step === 'sync_photo') {
    const attachments = ctx.message?.body?.attachments || [], image = attachments.find(a => a.type === 'image');
    if (!image) return ctx.reply('🖼️ Отправьте именно фотографию приза.');
    const photoUrl = String(image?.payload?.url || '').trim();
    if (!photoUrl) return ctx.reply('❌ MAX не передал ссылку на фотографию. Отправьте фото ещё раз.');
    if (!allowBotPhotoUpload(userId)) return ctx.reply('⏳ Слишком много фото. Попробуйте немного позже.');
    try {
      const source = await downloadMaxPrizeImage(photoUrl);
      s.photo_source_url = photoUrl;
      delete s.photo_token; delete s.photo_url;
      await showBotPhotoReview(ctx, userId, s, source.buffer);
      return;
    } catch (e) {
      console.error('Bot photo:', e.message);
      s.step = 'sync_photo'; createStates.set(userId, s);
      return ctx.reply(`❌ ${escapeHtml(e.message || 'Не удалось получить фото')}

Отправьте другое фото или попробуйте ещё раз.`, { format: 'html' });
    }
  }
  if (s.step === 'sync_description') {
    if (!text) return ctx.reply('📝 Напишите описание и условия розыгрыша.');
    s.description = text.slice(0, 4000); s.step = 'sync_channel'; createStates.set(userId, s);
    return ctx.reply('📢 <b>Обязательный канал</b>\n\n1. Откройте свой канал MAX.\n2. Сначала добавьте RandGoRus в канал как участника/пользователя.\n3. Потом назначьте RandGoRus администратором канала.\n4. Отправьте сюда ссылку на канал.', { format: 'html' });
  }
  if (s.step === 'sync_channel') {
    if (!text || !validMaxLink(text)) return ctx.reply('📢 Отправьте корректную ссылку MAX на канал, например https://max.ru/...');
    s.channel_url = text; const channel = await resolveConnectedChannel(userId, text);
    if (!channel) {
      s.step = 'sync_channel_verify'; createStates.set(userId, s);
      return ctx.reply('⚠️ Канал пока не подтверждён.\n\nСначала добавьте бота в этот канал как участника/пользователя, потом назначьте его администратором и нажмите «Проверить канал».', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('🔄 ПРОВЕРИТЬ КАНАЛ', 'sync_channel_verify')],[Keyboard.button.callback('↩️ Начать заново','create_sync')]])] });
    }
    s.channel_chat_id = Number(channel.chat_id); s.timezone_offset = 180; s.step = 'sync_delivery'; createStates.set(userId, s);
    await ctx.reply(`✅ Канал «${escapeHtml(channel.title || 'Без названия')}» подтверждён.\n\n🕒 Все время в RandGoRus указывается по МСК.`, { format: 'html' });
    await showDelivery(ctx); return;
  }
  if (s.step === 'sync_channel_verify') return ctx.reply('Нажмите кнопку «Проверить канал» под предыдущим сообщением.');
  if (s.step === 'sync_winners') {
    const n = Number(text); if (!Number.isInteger(n) || n < 1 || n > 100) return ctx.reply('🏆 Введите целое число от 1 до 100.');
    s.winners_count = n; s.step = 'sync_date'; createStates.set(userId, s);
    return ctx.reply('📅 <b>Дата окончания</b>\n\nВведите дату в формате <b>ГГГГ-ММ-ДД</b>.', { format: 'html' });
  }
  if (s.step === 'sync_date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(parseLocalEnd(text, '12:00', 180))) return ctx.reply('📅 Введите реальную дату в формате ГГГГ-ММ-ДД.');
    s.end_date = text; s.step = 'sync_time'; createStates.set(userId, s);
    return ctx.reply('🕒 <b>Время окончания</b>\n\nВведите время в формате <b>ЧЧ:ММ</b>.', { format: 'html' });
  }
  if (s.step === 'sync_time') {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) return ctx.reply('🕒 Введите время в формате ЧЧ:ММ.');
    const ms = parseLocalEnd(s.end_date, text, 180);
    if (!Number.isFinite(ms) || ms <= Date.now() + 60 * 1000) return ctx.reply('❌ Это время уже прошло по МСК. Введите будущее время.');
    s.end_time = text; s.step = 'sync_winner_mode'; createStates.set(userId, s);
    return ctx.reply('🎲 <b>Как определить победителя?</b>', { format: 'html', attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('🤖 Автоматически', 'sync_winner_auto')],[Keyboard.button.callback('👤 Вручную', 'sync_winner_manual')]])] });
  }
  if (s.step === 'profile_edit_name') {
    if (!text) return ctx.reply('Введите имя.'); s.first_name = text.slice(0,100); s.step='profile_edit_url'; createStates.set(userId,s); return ctx.reply('🔗 Отправьте ссылку на ваш профиль MAX или «-», чтобы оставить пустой.');
  }
  if (s.step === 'profile_edit_url') {
    const profileUrl = text === '-' ? '' : normalizeMaxHttpUrl(text);
    if (profileUrl === null) return ctx.reply('❌ Ссылка профиля должна вести на max.ru. Отправьте корректную ссылку или «-».');
    s.max_profile_url = profileUrl;
    db.prepare(`INSERT INTO users(max_user_id,first_name,max_profile_url) VALUES(?,?,?) ON CONFLICT(max_user_id) DO UPDATE SET first_name=excluded.first_name,max_profile_url=excluded.max_profile_url`).run(String(userId),s.first_name||'',s.max_profile_url||'');
    createStates.delete(userId); return ctx.reply('✅ Профиль сохранён.', { attachments:[backKeyboard] });
  }
  if (s.step === 'sync_chat_message') {
    if (!text) return ctx.reply('💬 Напишите сообщение текстом.');
    const gid = Number(s.giveaway_id), threadUserId = String(s.thread_user_id || '');
    const access = resolveBotChatThread(gid, userId, threadUserId);
    if (!access.ok || !access.canWrite) {
      createStates.delete(userId);
      return ctx.reply('❌ Нет доступа к этой приватной переписке.');
    }
    if (!allowBotChat(userId)) return ctx.reply('⏳ Слишком много сообщений. Подождите немного и попробуйте снова.');
    const u = db.prepare('SELECT first_name FROM users WHERE max_user_id=?').get(String(userId));
    const safeText = text.slice(0, 2000);
    const r = db.prepare('INSERT INTO chat_messages(giveaway_id,thread_user_id,sender_id,sender_name,message) VALUES(?,?,?,?,?)').run(
      gid, access.threadUserId, String(userId), String(u?.first_name || 'Пользователь').slice(0,100), safeText
    );
    const peerId = String(userId) === String(access.giveaway.organizer_id || '') ? access.threadUserId : String(access.giveaway.organizer_id || '');
    if (peerId && /^\d+$/.test(peerId)) {
      enqueueNotification(`chat:${gid}:${Number(r.lastInsertRowid)}:${peerId}`, peerId, `💬 <b>НОВОЕ СООБЩЕНИЕ</b>\n\n🎁 ${escapeHtml(access.giveaway.title || 'Розыгрыш')}\n${escapeHtml(safeText.slice(0,500))}`);
      processNotificationOutbox().catch(e=>console.error('Chat notify outbox:',e.message));
    }
    createStates.delete(userId);
    return ctx.reply('✅ Сообщение отправлено.',{attachments:[Keyboard.inlineKeyboard([[Keyboard.button.callback('💬 Открыть переписку',`open_chat_sync_${gid}_${access.threadUserId}`)]])]});
  }
  if (s.step?.startsWith('admin_edit_') && String(userId) === ADMIN_ID) {
    if (s.step === 'admin_edit_title') { if(text!=='-')s.data.title=text; s.step='admin_edit_prize'; createStates.set(userId,s); return ctx.reply(`🎁 Приз: ${escapeHtml(s.data.prize||'—')}\nВведите новый или -`,{format:'html'}); }
    if (s.step === 'admin_edit_prize') { if(text!=='-')s.data.prize=text; s.step='admin_edit_description'; createStates.set(userId,s); return ctx.reply('📝 Введите новое описание или -'); }
    if (s.step === 'admin_edit_description') { if(text!=='-')s.data.description=text; s.step='admin_edit_date'; createStates.set(userId,s); return ctx.reply(`📅 Дата: ${escapeHtml(s.data.end_date||'—')}\nВведите ГГГГ-ММ-ДД или -`,{format:'html'}); }
    if (s.step === 'admin_edit_date') { if(text!=='-'){if(!/^\d{4}-\d{2}-\d{2}$/.test(text))return ctx.reply('❌ Формат ГГГГ-ММ-ДД');s.data.end_date=text;} s.step='admin_edit_time';createStates.set(userId,s);return ctx.reply(`🕒 Время: ${escapeHtml(s.data.end_time||'—')}\nВведите ЧЧ:ММ или -`,{format:'html'}); }
    if (s.step === 'admin_edit_time') { if(text!=='-'){if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(text))return ctx.reply('❌ Формат ЧЧ:ММ');s.data.end_time=text;} s.step='admin_edit_winners';createStates.set(userId,s);return ctx.reply(`🏆 Победителей: ${Number(s.data.winners_count||1)}\nВведите число или -`); }
    if (s.step === 'admin_edit_winners') { if(text!=='-'){const n=Number(text);if(!Number.isInteger(n)||n<1||n>100)return ctx.reply('❌ От 1 до 100');s.data.winners_count=n;} s.step='admin_edit_channel';createStates.set(userId,s);return ctx.reply(`📢 Канал: ${escapeHtml(s.data.channel_url||'—')}\nВведите новую ссылку или -`,{format:'html'}); }
    if (s.step === 'admin_edit_channel') {
      if(text!=='-'){
        if(!validMaxLink(text))return ctx.reply('❌ Нужна корректная ссылка MAX.');
        const ch=await resolveConnectedChannel(String(s.data.organizer_id),text);if(!ch)return ctx.reply('❌ Этот канал не подключён к боту как администратор.');s.data.channel_url=text;s.data.channel_chat_id=ch.chat_id;
      }
      s.step='admin_edit_delivery';createStates.set(userId,s);return ctx.reply('🚚 Выберите получение:',{attachments:[Keyboard.inlineKeyboard([[Keyboard.button.callback('📦 Доставка','admin_edit_delivery_delivery')],[Keyboard.button.callback('🤝 Личная встреча','admin_edit_delivery_meeting')],[Keyboard.button.callback('📱 Электронный приз','admin_edit_delivery_electronic')],[Keyboard.button.callback('➖ Оставить','admin_edit_delivery_keep')]])]});
    }
  }
});

bot.action('profile', async ctx => {
  const id=getUserId(ctx);saveUser(ctx);
  const u=db.prepare('SELECT first_name FROM users WHERE max_user_id=?').get(id)||{};
  const p=db.prepare(`SELECT COUNT(*) c FROM giveaway_participants p JOIN giveaways g ON g.id=p.giveaway_id WHERE p.user_id=? AND (${PUBLIC_CATALOG_WHERE})`).get(id).c;
  const w=db.prepare(`SELECT COUNT(*) c FROM giveaway_winners w JOIN giveaways g ON g.id=w.giveaway_id WHERE w.user_id=? AND (${PUBLIC_CATALOG_WHERE})`).get(id).c;
  const c=db.prepare('SELECT COUNT(*) c FROM giveaways WHERE organizer_id=?').get(id).c;
  await ctx.reply(`👤 <b>МОЙ ПРОФИЛЬ</b>\n\n👤 Имя: ${escapeHtml(u.first_name||'Пользователь')}\n\n🎉 Участий: ${p}\n🏆 Побед: ${w}\n🎁 Создано: ${c}`,{format:'html',attachments:[Keyboard.inlineKeyboard([[Keyboard.button.callback('🎉 МОИ УЧАСТИЯ','my_participations')],[Keyboard.button.callback('🏆 МОИ ПОБЕДЫ','my_wins')],[Keyboard.button.callback('📋 МОИ РОЗЫГРЫШИ','my_giveaways')],[Keyboard.button.callback('💬 МОИ СООБЩЕНИЯ','my_messages_sync')],[Keyboard.button.callback('📢 МОИ КАНАЛЫ','my_channels_sync')],[Keyboard.button.callback('📢 КАК ПОДКЛЮЧИТЬ КАНАЛ','connect_channel_help')],[Keyboard.button.callback('✏️ РЕДАКТИРОВАТЬ ПРОФИЛЬ','profile_edit_sync')],[Keyboard.button.callback('↩️ Главное меню','back')]])]});
});

bot.action('profile_edit_sync', async ctx=>{
  const id=getUserId(ctx),u=db.prepare('SELECT first_name,max_profile_url FROM users WHERE max_user_id=?').get(id)||{};
  createStates.set(id,{step:'profile_edit_name',first_name:u.first_name||'',max_profile_url:u.max_profile_url||''});
  await ctx.reply('✏️ <b>Редактировать профиль</b>\n\nВведите имя.',{format:'html'});
});

const BOT_LIST_PAGE_SIZE = 6;
const shortBotText = (value, max = 90) => { const text = String(value || ''); return text.length > max ? text.slice(0, max - 1) + '…' : text; };

async function sendMyParticipationsPage(ctx, offset = 0) {
  const id = getUserId(ctx), safeOffset = Math.max(0, Number(offset) || 0);
  const rows = db.prepare(`SELECT g.id,g.title,g.prize,g.status,g.end_date,g.end_time FROM giveaways g JOIN giveaway_participants p ON p.giveaway_id=g.id WHERE p.user_id=? AND (${PUBLIC_CATALOG_WHERE}) ORDER BY p.created_at DESC,g.id DESC LIMIT ? OFFSET ?`).all(id, BOT_LIST_PAGE_SIZE + 1, safeOffset);
  const hasMore = rows.length > BOT_LIST_PAGE_SIZE, page = rows.slice(0, BOT_LIST_PAGE_SIZE);
  if (!page.length && safeOffset === 0) return ctx.reply('🎉 <b>МОИ УЧАСТИЯ</b>\n\nПока нет участий.', { format:'html', attachments:[backKeyboard] });
  const lines = page.map((g,i)=>`${safeOffset+i+1}. 🎁 <b>${escapeHtml(shortBotText(g.title))}</b>\n${escapeHtml(shortBotText(g.prize,70))} · ${statusLabel(g.status)}\n📅 ${escapeHtml(g.end_date||'—')} ${escapeHtml(g.end_time||'')}`).join('\n\n');
  const buttons = page.map((g,i)=>[Keyboard.button.callback(`👀 ${safeOffset+i+1}. ${shortBotText(g.title,34)}`,`open_giveaway_${g.id}`)]);
  const nav=[]; if(safeOffset>0)nav.push(Keyboard.button.callback('⬅️ Назад',`my_participations_page_${Math.max(0,safeOffset-BOT_LIST_PAGE_SIZE)}`)); if(hasMore)nav.push(Keyboard.button.callback('Дальше ➡️',`my_participations_page_${safeOffset+BOT_LIST_PAGE_SIZE}`)); if(nav.length)buttons.push(nav); buttons.push([Keyboard.button.callback('↩️ Профиль','profile')]);
  await ctx.reply(`🎉 <b>МОИ УЧАСТИЯ</b>\n\n${lines}`,{format:'html',attachments:[Keyboard.inlineKeyboard(buttons)]});
}
bot.action('my_participations',ctx=>sendMyParticipationsPage(ctx,0));
bot.action(/^my_participations_page_(\d+)$/,ctx=>sendMyParticipationsPage(ctx,Number(ctx.match[1])));

async function sendMyWinsPage(ctx, offset = 0) {
  const id=getUserId(ctx),safeOffset=Math.max(0,Number(offset)||0);
  const rows=db.prepare(`SELECT g.id,g.title,g.prize,g.delivery_type FROM giveaways g JOIN giveaway_winners w ON w.giveaway_id=g.id WHERE w.user_id=? AND (${PUBLIC_CATALOG_WHERE}) ORDER BY w.selected_at DESC,g.id DESC LIMIT ? OFFSET ?`).all(id,BOT_LIST_PAGE_SIZE+1,safeOffset);
  const hasMore=rows.length>BOT_LIST_PAGE_SIZE,page=rows.slice(0,BOT_LIST_PAGE_SIZE);
  if(!page.length&&safeOffset===0)return ctx.reply('🏆 <b>МОИ ПОБЕДЫ</b>\n\nПока побед нет.',{format:'html',attachments:[backKeyboard]});
  const lines=page.map((g,i)=>`${safeOffset+i+1}. 🏆 <b>${escapeHtml(shortBotText(g.title))}</b>\n🎁 ${escapeHtml(shortBotText(g.prize,80))}\n📦 ${escapeHtml(shortBotText(g.delivery_type||'Уточняйте у организатора',80))}`).join('\n\n');
  const buttons=page.map((g,i)=>[Keyboard.button.callback(`🏆 ${safeOffset+i+1}. ${shortBotText(g.title,34)}`,`open_win_${g.id}`)]);
  const nav=[];if(safeOffset>0)nav.push(Keyboard.button.callback('⬅️ Назад',`my_wins_page_${Math.max(0,safeOffset-BOT_LIST_PAGE_SIZE)}`));if(hasMore)nav.push(Keyboard.button.callback('Дальше ➡️',`my_wins_page_${safeOffset+BOT_LIST_PAGE_SIZE}`));if(nav.length)buttons.push(nav);buttons.push([Keyboard.button.callback('↩️ Профиль','profile')]);
  await ctx.reply(`🏆 <b>МОИ ПОБЕДЫ</b>\n\n${lines}`,{format:'html',attachments:[Keyboard.inlineKeyboard(buttons)]});
}
bot.action('my_wins',ctx=>sendMyWinsPage(ctx,0));
bot.action(/^my_wins_page_(\d+)$/,ctx=>sendMyWinsPage(ctx,Number(ctx.match[1])));

bot.action(/^open_win_(\d+)$/,async ctx=>{
  const id=Number(ctx.match[1]),uid=getUserId(ctx);
  const g=db.prepare(`SELECT g.* FROM giveaways g JOIN giveaway_winners w ON w.giveaway_id=g.id WHERE g.id=? AND w.user_id=? AND (${PUBLIC_CATALOG_WHERE})`).get(id,uid);
  if(!g)return ctx.reply('❌ Победа не найдена.');
  await ctx.reply(`🏆 <b>МОЯ ПОБЕДА</b>\n\n🎁 ${escapeHtml(g.title||'Розыгрыш')}\n🎁 Приз: ${escapeHtml(g.prize||'—')}\n📦 Получение: ${escapeHtml(g.delivery_type||'Уточняйте у организатора')}`,{format:'html',attachments:[...(await imageAttachments(g)),Keyboard.inlineKeyboard([[Keyboard.button.callback('💬 НАПИСАТЬ ОРГАНИЗАТОРУ',`write_chat_sync_${g.id}`)],[Keyboard.button.callback('↩️ Назад','my_wins')]])]});
});

async function sendMyGiveawaysPage(ctx,offset=0){
  const id=getUserId(ctx),safeOffset=Math.max(0,Number(offset)||0);
  const rows=db.prepare(`SELECT g.id,g.title,g.status,(SELECT COUNT(*) FROM giveaway_participants p WHERE p.giveaway_id=g.id) participants FROM giveaways g WHERE organizer_id=? ORDER BY id DESC LIMIT ? OFFSET ?`).all(id,BOT_LIST_PAGE_SIZE+1,safeOffset);
  const hasMore=rows.length>BOT_LIST_PAGE_SIZE,page=rows.slice(0,BOT_LIST_PAGE_SIZE);
  if(!page.length&&safeOffset===0)return ctx.reply('📋 <b>МОИ РОЗЫГРЫШИ</b>\n\nПока нет созданных розыгрышей.',{format:'html',attachments:[backKeyboard]});
  const lines=page.map((g,i)=>`${safeOffset+i+1}. ${statusLabel(g.status)}\n🎁 <b>${escapeHtml(shortBotText(g.title))}</b> · 👥 ${Number(g.participants||0)}`).join('\n\n');
  const buttons=page.map((g,i)=>[Keyboard.button.callback(`⚙️ ${safeOffset+i+1}. ${shortBotText(g.title,34)}`,`my_giveaway_${g.id}`)]);
  const nav=[];if(safeOffset>0)nav.push(Keyboard.button.callback('⬅️ Назад',`my_giveaways_page_${Math.max(0,safeOffset-BOT_LIST_PAGE_SIZE)}`));if(hasMore)nav.push(Keyboard.button.callback('Дальше ➡️',`my_giveaways_page_${safeOffset+BOT_LIST_PAGE_SIZE}`));if(nav.length)buttons.push(nav);buttons.push([Keyboard.button.callback('↩️ Профиль','profile')]);
  await ctx.reply(`📋 <b>МОИ РОЗЫГРЫШИ</b>\n\n${lines}`,{format:'html',attachments:[Keyboard.inlineKeyboard(buttons)]});
}
bot.action('my_giveaways',ctx=>sendMyGiveawaysPage(ctx,0));
bot.action(/^my_giveaways_page_(\d+)$/,ctx=>sendMyGiveawaysPage(ctx,Number(ctx.match[1])));

bot.action(/^my_giveaway_(\d+)$/,async ctx=>{
  const id=Number(ctx.match[1]),uid=getUserId(ctx),g=db.prepare(`SELECT g.*,(SELECT COUNT(*) FROM giveaway_participants p WHERE p.giveaway_id=g.id) participants FROM giveaways g WHERE id=? AND organizer_id=?`).get(id,uid);
  if(!g)return ctx.reply('❌ Розыгрыш не найден.');
  const winners=db.prepare(`SELECT w.user_id,COALESCE(NULLIF(w.winner_name,''),u.first_name) first_name FROM giveaway_winners w LEFT JOIN users u ON u.max_user_id=w.user_id WHERE w.giveaway_id=? ORDER BY w.id`).all(id);
  const wt=winners.length?'\n\n🏆 <b>ПОБЕДИТЕЛИ:</b>\n'+winners.map((w,i)=>`${i+1}. ${escapeHtml(w.first_name||'Участник')} (${escapeHtml(w.user_id)})`).join('\n'):'';
  const rows=[];
  if(g.status==='active'&&g.winner_mode==='manual'&&giveawayExpired(g))rows.push([Keyboard.button.callback('🏆 ВЫБРАТЬ ПОБЕДИТЕЛЕЙ',`select_winners_${id}`)]);
  rows.push([Keyboard.button.callback('📊 СТАТИСТИКА',`giveaway_stats_${id}`)]);
  rows.push([Keyboard.button.callback('💬 УЧАСТНИКИ / ЧАТЫ',`giveaway_chats_sync_${id}_0`)],[Keyboard.button.callback('↩️ Назад','my_giveaways')]);
  await ctx.reply(`🎁 <b>${escapeHtml(g.title||'')}</b>\n\n📊 ${statusLabel(g.status)}\n🎁 ${escapeHtml(g.prize||'—')}\n👥 ${Number(g.participants||0)}\n🏆 ${Number(g.winners_count||1)}\n📅 ${escapeHtml(g.end_date||'—')} ${escapeHtml(g.end_time||'')} (МСК)${wt}`,{format:'html',attachments:[Keyboard.inlineKeyboard(rows)]});
});

bot.action(/^select_winners_(\d+)$/,async ctx=>{
  const id=Number(ctx.match[1]),uid=getUserId(ctx),g=db.prepare('SELECT * FROM giveaways WHERE id=?').get(id);
  if(!g)return ctx.reply('❌ Розыгрыш не найден.');
  if(String(g.organizer_id)!==String(uid))return ctx.reply('❌ Вы не организатор этого розыгрыша.');
  if(g.winner_mode!=='manual')return ctx.reply('🤖 Здесь выбран автоматический режим.');
  if(g.status!=='active')return ctx.reply('⚠️ Розыгрыш уже не активен.');
  if(!giveawayExpired(g))return ctx.reply(`⏳ Победителей можно выбрать после ${escapeHtml(g.end_date)} ${escapeHtml(g.end_time)} (МСК).`,{format:'html'});
  try{const r=await selectGiveawayWinners(id,'manual');await ctx.reply(`🏁 <b>РОЗЫГРЫШ ЗАВЕРШЁН</b>\n\n👥 Участников: ${r.participantsCount}\n🏆 Победителей: ${r.winners.length}`,{format:'html'});}catch(e){console.error(e);await ctx.reply('❌ Не удалось провести жеребьёвку.');}
});

bot.action('my_channels_sync',async ctx=>{
  const uid=getUserId(ctx),rows=db.prepare('SELECT * FROM channels WHERE owner_user_id=? AND active=1 ORDER BY updated_at DESC LIMIT 30').all(uid),valid=[],pending=[];
  let temporaryErrors=0;
  for(const ch of rows){
    try{
      const m=await bot.api.getChatMembership(Number(ch.chat_id));
      if(m?.is_admin||m?.is_owner){valid.push(ch);db.prepare("UPDATE channels SET bot_is_admin=1,updated_at=datetime('now') WHERE chat_id=?").run(ch.chat_id);}
      else{pending.push(ch);db.prepare("UPDATE channels SET bot_is_admin=0,updated_at=datetime('now') WHERE chat_id=?").run(ch.chat_id);}
    }catch(e){temporaryErrors++;console.error('My channels transient check:',ch.chat_id,e?.message||e);}
  }
  if(!valid.length&&!pending.length)return ctx.reply(`📢 <b>МОИ КАНАЛЫ</b>\n\n${temporaryErrors?'⚠️ Сейчас не удалось проверить каналы MAX. Попробуйте ещё раз позже.':'Подключённых каналов пока нет.\n\nКанал добавляется не из профиля бота. Откройте свой канал MAX → сначала добавьте RandGoRus как участника/пользователя → потом откройте администраторов → назначьте RandGoRus администратором. После этого канал появится здесь автоматически.'}`,{format:'html',attachments:[Keyboard.inlineKeyboard([[Keyboard.button.callback('📢 Инструкция подключения','connect_channel_help')],[Keyboard.button.callback('🔄 Проверить ещё раз','my_channels_sync')],[Keyboard.button.callback('↩️ Профиль','profile')]])]});
  let text='📢 <b>МОИ КАНАЛЫ</b>\n\n';
  if(valid.length)text+=valid.map(ch=>`✅ ${escapeHtml(shortBotText(ch.title||'Канал',60))}`).join('\n');
  if(pending.length)text+=(valid.length?'\n\n':'')+'⚠️ <b>НУЖНЫ ПРАВА АДМИНИСТРАТОРА:</b>\n'+pending.map(ch=>escapeHtml(shortBotText(ch.title||'Канал',60))).join('\n');
  if(temporaryErrors)text+='\n\n⚠️ Часть каналов временно не удалось перепроверить.';
  const kb=[];for(const ch of valid.slice(0,10))if(ch.link)kb.push([Keyboard.button.link(`📢 ${shortBotText(ch.title||'Канал',30)}`,ch.link)]);kb.push([Keyboard.button.callback('↩️ Профиль','profile')]);
  await ctx.reply(text,{format:'html',attachments:[Keyboard.inlineKeyboard(kb)]});
});

function resolveBotChatThread(giveawayId, userId, requestedThreadUserId = '') {
  const gid = Number(giveawayId), uid = String(userId || '');
  const g = db.prepare('SELECT id,title,organizer_id FROM giveaways WHERE id=?').get(gid);
  if (!g) return { ok: false, reason: 'missing' };
  const requested = String(requestedThreadUserId || '').trim();
  if (requested && !/^\d+$/.test(requested)) return { ok: false, reason: 'bad_thread', giveaway: g };
  const organizer = String(g.organizer_id || '') === uid;
  const admin = uid === ADMIN_ID;
  const participant = !!db.prepare('SELECT 1 FROM giveaway_participants WHERE giveaway_id=? AND user_id=?').get(gid, uid);
  let threadUserId = '';
  if (organizer || admin) {
    if (!requested) return { ok: false, reason: 'needs_thread', giveaway: g, organizer, admin };
    threadUserId = requested;
  } else if (participant) {
    if (requested && requested !== uid) return { ok: false, reason: 'forbidden', giveaway: g };
    threadUserId = uid;
  } else {
    return { ok: false, reason: 'forbidden', giveaway: g };
  }
  const target = db.prepare('SELECT 1 FROM giveaway_participants WHERE giveaway_id=? AND user_id=?').get(gid, threadUserId);
  if (!target) return { ok: false, reason: 'bad_thread', giveaway: g };
  const canWrite = organizer || (participant && threadUserId === uid);
  return { ok: true, giveaway: g, threadUserId, organizer, admin, participant, canWrite };
}

async function sendGiveawayChatsPage(ctx, giveawayId, offset = 0) {
  const gid = Number(giveawayId), uid = getUserId(ctx), safeOffset = Math.max(0, Number(offset) || 0);
  const g = db.prepare('SELECT id,title,organizer_id FROM giveaways WHERE id=?').get(gid);
  if (!g) return ctx.reply('❌ Розыгрыш не найден.');
  if (String(g.organizer_id || '') !== String(uid) && String(uid) !== ADMIN_ID) return ctx.reply('❌ Доступ запрещён.');
  const rows = db.prepare(`SELECT p.user_id,COALESCE(NULLIF(u.first_name,''),'Участник') first_name,
    (SELECT COUNT(*) FROM chat_messages m WHERE m.giveaway_id=p.giveaway_id AND m.thread_user_id=p.user_id) messages_count,
    (SELECT m.message FROM chat_messages m WHERE m.giveaway_id=p.giveaway_id AND m.thread_user_id=p.user_id ORDER BY m.id DESC LIMIT 1) last_message
    FROM giveaway_participants p LEFT JOIN users u ON u.max_user_id=p.user_id
    WHERE p.giveaway_id=? ORDER BY p.created_at DESC,p.user_id LIMIT ? OFFSET ?`).all(gid, BOT_LIST_PAGE_SIZE + 1, safeOffset);
  const hasMore = rows.length > BOT_LIST_PAGE_SIZE, page = rows.slice(0, BOT_LIST_PAGE_SIZE);
  if (!page.length && safeOffset === 0) return ctx.reply(`💬 <b>${escapeHtml(g.title || 'Розыгрыш')}</b>\n\nУчастников пока нет — приватных диалогов ещё нет.`, { format:'html', attachments:[Keyboard.inlineKeyboard([[Keyboard.button.callback('↩️ К розыгрышу', String(uid)===ADMIN_ID ? `admin_manage_sync_${gid}` : `my_giveaway_${gid}`)]])] });
  if (!page.length) return ctx.reply('Эта страница уже недоступна.', { attachments:[Keyboard.inlineKeyboard([[Keyboard.button.callback('↩️ К участникам',`giveaway_chats_sync_${gid}_0`)]])] });
  const lines = page.map((p,i)=>`${safeOffset+i+1}. 👤 <b>${escapeHtml(shortBotText(p.first_name,60))}</b>\n💬 Сообщений: ${Number(p.messages_count||0)}${p.last_message?`\n${escapeHtml(shortBotText(p.last_message,80))}`:''}`).join('\n\n');
  const buttons = page.map((p,i)=>[Keyboard.button.callback(`💬 ${safeOffset+i+1}. ${shortBotText(p.first_name,30)}`,`open_chat_sync_${gid}_${p.user_id}`)]);
  const nav=[];
  if(safeOffset>0)nav.push(Keyboard.button.callback('⬅️ Назад',`giveaway_chats_sync_${gid}_${Math.max(0,safeOffset-BOT_LIST_PAGE_SIZE)}`));
  if(hasMore)nav.push(Keyboard.button.callback('Дальше ➡️',`giveaway_chats_sync_${gid}_${safeOffset+BOT_LIST_PAGE_SIZE}`));
  if(nav.length)buttons.push(nav);
  buttons.push([Keyboard.button.callback('↩️ К розыгрышу', String(uid)===ADMIN_ID?`admin_manage_sync_${gid}`:`my_giveaway_${gid}`)]);
  await ctx.reply(`💬 <b>ПРИВАТНЫЕ ДИАЛОГИ</b>\n🎁 ${escapeHtml(g.title||'Розыгрыш')}\n\n${lines}`,{format:'html',attachments:[Keyboard.inlineKeyboard(buttons)]});
}

bot.action(/^giveaway_chats_sync_(\d+)_(\d+)$/,ctx=>sendGiveawayChatsPage(ctx,Number(ctx.match[1]),Number(ctx.match[2])));

async function sendMyMessagesPage(ctx,offset=0){
  const uid=getUserId(ctx),safeOffset=Math.max(0,Number(offset)||0),admin=String(uid)===ADMIN_ID?1:0;
  const rows=db.prepare(`SELECT g.id,g.title,g.organizer_id,m.thread_user_id,
    COALESCE(NULLIF(tu.first_name,''),'Участник') participant_name,
    COALESCE(NULLIF(ou.first_name,''),'Организатор') organizer_name,
    COUNT(*) messages_count,MAX(m.id) last_id,
    (SELECT m2.message FROM chat_messages m2 WHERE m2.giveaway_id=m.giveaway_id AND m2.thread_user_id=m.thread_user_id ORDER BY m2.id DESC LIMIT 1) last_message
    FROM chat_messages m JOIN giveaways g ON g.id=m.giveaway_id
    LEFT JOIN users tu ON tu.max_user_id=m.thread_user_id
    LEFT JOIN users ou ON ou.max_user_id=g.organizer_id
    WHERE COALESCE(m.thread_user_id,'')<>'' AND (?=1 OR g.organizer_id=? OR (m.thread_user_id=? AND EXISTS(SELECT 1 FROM giveaway_participants p WHERE p.giveaway_id=g.id AND p.user_id=?)))
    GROUP BY g.id,g.title,g.organizer_id,m.thread_user_id,tu.first_name,ou.first_name
    ORDER BY last_id DESC LIMIT ? OFFSET ?`).all(admin,uid,uid,uid,BOT_LIST_PAGE_SIZE+1,safeOffset);
  const hasMore=rows.length>BOT_LIST_PAGE_SIZE,page=rows.slice(0,BOT_LIST_PAGE_SIZE);
  if(!page.length&&safeOffset===0)return ctx.reply('💬 <b>МОИ СООБЩЕНИЯ</b>\n\nПока нет переписок.',{format:'html',attachments:[backKeyboard]});
  const lines=page.map((r,i)=>{
    const participantView=!admin&&String(r.thread_user_id)===String(uid)&&String(r.organizer_id)!==String(uid);
    const peer=participantView?r.organizer_name:r.participant_name;
    return `${safeOffset+i+1}. 💬 <b>${escapeHtml(shortBotText(r.title,70))}</b>\n👤 ${escapeHtml(shortBotText(peer,50))}\n${escapeHtml(shortBotText(r.last_message||'',80))}`;
  }).join('\n\n');
  const buttons=page.map((r,i)=>[Keyboard.button.callback(`💬 ${safeOffset+i+1}. ${shortBotText((!admin&&String(r.thread_user_id)===String(uid)&&String(r.organizer_id)!==String(uid))?r.organizer_name:r.participant_name,28)}`,`open_chat_sync_${r.id}_${r.thread_user_id}`)]);
  const nav=[];if(safeOffset>0)nav.push(Keyboard.button.callback('⬅️ Назад',`my_messages_page_${Math.max(0,safeOffset-BOT_LIST_PAGE_SIZE)}`));if(hasMore)nav.push(Keyboard.button.callback('Дальше ➡️',`my_messages_page_${safeOffset+BOT_LIST_PAGE_SIZE}`));if(nav.length)buttons.push(nav);buttons.push([Keyboard.button.callback('↩️ Профиль','profile')]);
  await ctx.reply(`💬 <b>МОИ СООБЩЕНИЯ</b>\n\n${lines}`,{format:'html',attachments:[Keyboard.inlineKeyboard(buttons)]});
}
bot.action('my_messages_sync',ctx=>sendMyMessagesPage(ctx,0));
bot.action(/^my_messages_page_(\d+)$/,ctx=>sendMyMessagesPage(ctx,Number(ctx.match[1])));

bot.action(/^open_chat_sync_(\d+)(?:_(\d+))?$/,async ctx=>{
  const gid=Number(ctx.match[1]),uid=getUserId(ctx),requested=String(ctx.match[2]||''),access=resolveBotChatThread(gid,uid,requested);
  if(!access.ok){
    if(access.reason==='needs_thread'&&(access.organizer||access.admin))return sendGiveawayChatsPage(ctx,gid,0);
    return ctx.reply(access.reason==='missing'?'❌ Розыгрыш не найден.':'❌ Нет доступа к этой приватной переписке.');
  }
  const msgs=db.prepare('SELECT sender_id,sender_name,message,created_at FROM chat_messages WHERE giveaway_id=? AND thread_user_id=? ORDER BY id DESC LIMIT 20').all(gid,access.threadUserId).reverse();
  const peer=access.organizer||access.admin
    ? db.prepare("SELECT COALESCE(NULLIF(first_name,''),'Участник') name FROM users WHERE max_user_id=?").get(access.threadUserId)?.name || 'Участник'
    : db.prepare("SELECT COALESCE(NULLIF(first_name,''),'Организатор') name FROM users WHERE max_user_id=?").get(String(access.giveaway.organizer_id||''))?.name || 'Организатор';
  const text=msgs.length?msgs.map(m=>`${String(m.sender_id)===String(uid)?'Вы':escapeHtml(m.sender_name||'Пользователь')}: ${escapeHtml(m.message)}`).join('\n\n'):'Сообщений пока нет.';
  const buttons=[];
  if(access.canWrite)buttons.push([Keyboard.button.callback('✍️ Написать сообщение',`write_chat_sync_${gid}_${access.threadUserId}`)]);
  buttons.push([Keyboard.button.callback('↩️ К сообщениям','my_messages_sync')]);
  await ctx.reply(`💬 <b>${escapeHtml(access.giveaway.title||'Переписка')}</b>\n👤 ${escapeHtml(peer)}\n\n${text}${access.admin&&!access.canWrite?'\n\n🔐 Администратор просматривает диалог в режиме только чтения.':''}`,{format:'html',attachments:[Keyboard.inlineKeyboard(buttons)]});
});

bot.action(/^write_chat_sync_(\d+)(?:_(\d+))?$/,async ctx=>{
  const gid=Number(ctx.match[1]),uid=getUserId(ctx),requested=String(ctx.match[2]||''),access=resolveBotChatThread(gid,uid,requested);
  if(!access.ok){
    if(access.reason==='needs_thread'&&(access.organizer||access.admin))return sendGiveawayChatsPage(ctx,gid,0);
    return ctx.reply('❌ Нет доступа к этой приватной переписке.');
  }
  if(!access.canWrite)return ctx.reply('🔐 Администратор может просматривать чужой диалог, но не писать от имени его участников.');
  createStates.set(uid,{step:'sync_chat_message',giveaway_id:gid,thread_user_id:access.threadUserId});
  await ctx.reply('✍️ Напишите сообщение одним текстовым сообщением.');
});


bot.action('connect_channel_help', async ctx => {
  await ctx.reply(`📢 <b>КАК ПОДКЛЮЧИТЬ КАНАЛ MAX</b>

Важно: канал нельзя добавить из профиля бота. Делать нужно из настроек самого канала.

1️⃣ Откройте свой канал MAX.
2️⃣ Зайдите в настройки канала.
3️⃣ Сначала добавьте RandGoRus в канал как пользователя/участника: <b>@\${escapeHtml(BOT_NAME)}</b>.
4️⃣ Потом откройте «Администраторы» или «Управление».
5️⃣ Назначьте RandGoRus администратором канала.
6️⃣ Вернитесь сюда и нажмите «Проверить мои каналы».

Без шага 3 бот может не появиться в списке администраторов.`, { format: 'html', attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('🔄 Проверить мои каналы','my_channels_sync')],[Keyboard.button.callback('↩️ Профиль','profile')]])] });
});

bot.action(/^report_(\d+)$/, async ctx => {
  const id = Number(ctx.match[1]), uid = getUserId(ctx);
  const g = db.prepare('SELECT id,title,status,organizer_id FROM giveaways WHERE id=?').get(id);
  if (!g || !['active','finished','completed'].includes(String(g.status))) return ctx.reply('❌ Розыгрыш недоступен для жалобы.');
  if (String(g.organizer_id || '') === String(uid)) return ctx.reply('⚠️ Организатор не может жаловаться на свой розыгрыш.');
  await ctx.reply(`⚠️ <b>ЖАЛОБА НА РОЗЫГРЫШ</b>

🎁 ${escapeHtml(g.title || 'Розыгрыш')}

Выберите причину:`, { format: 'html', attachments: [Keyboard.inlineKeyboard([
    [Keyboard.button.callback('🚫 Похоже на обман', `report_reason_${id}_scam`)],
    [Keyboard.button.callback('🔞 Запрещённый приз', `report_reason_${id}_forbidden`)],
    [Keyboard.button.callback('📋 Нарушены условия', `report_reason_${id}_rules`)],
    [Keyboard.button.callback('📢 Проблема с каналом', `report_reason_${id}_channel`)],
    [Keyboard.button.callback('✍️ Другая причина', `report_reason_${id}_other`)],
    [Keyboard.button.callback('↩️ К розыгрышу', `open_giveaway_${id}`)]
  ])] });
});

bot.action(/^report_reason_(\d+)_(scam|forbidden|rules|channel|other)$/, async ctx => {
  const id = Number(ctx.match[1]), code = String(ctx.match[2]), uid = getUserId(ctx);
  if (code === 'other') {
    createStates.set(uid, { step: 'report_custom', giveaway_id: id });
    return ctx.reply('✍️ Опишите причину жалобы одним сообщением.');
  }
  const result = saveGiveawayReport(id, uid, code, reasonLabel(REPORT_REASONS, code));
  await ctx.reply(result.message, { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('↩️ К розыгрышу', `open_giveaway_${id}`)]])] });
});

bot.action(/^giveaway_stats_(\d+)$/, async ctx => {
  const id = Number(ctx.match[1]), uid = getUserId(ctx);
  const g = db.prepare('SELECT id,title,status,organizer_id,main_channel_published_at,rejection_reason FROM giveaways WHERE id=?').get(id);
  if (!g) return ctx.reply('❌ Розыгрыш не найден.');
  const admin = String(uid) === ADMIN_ID;
  if (!admin && String(g.organizer_id || '') !== String(uid)) return ctx.reply('❌ Статистика доступна только организатору.');
  const st = giveawayStats(id);
  const published = String(g.main_channel_published_at || '').trim() ? `✅ Да, ${escapeHtml(g.main_channel_published_at)}` : '—';
  const reason = String(g.rejection_reason || '').trim() ? `
❌ Причина отклонения: ${escapeHtml(g.rejection_reason)}` : '';
  await ctx.reply(`📊 <b>СТАТИСТИКА РОЗЫГРЫША</b>

🎁 ${escapeHtml(g.title || 'Розыгрыш')}
📌 Статус: ${statusLabel(g.status)}

👀 Просмотры: ${st.views}
👤 Уникальные просмотры: ${st.uniqueViews}
🎉 Участников: ${st.participants}
✅ Нажали участвовать: ${st.joinClicks}
🎟️ Успешных участий: ${st.joins}
🏆 Победителей: ${st.winners}
💬 Сообщений: ${st.messages}
⚠️ Жалоб: ${st.reports}
📢 Публикация в канале RandGoRus: ${published}${reason}`, { format: 'html', attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('↩️ К розыгрышу', admin ? `admin_manage_sync_${id}` : `my_giveaway_${id}`)]])] });
});

bot.action('help',async ctx=>{
  await ctx.reply('ℹ️ <b>Как пользоваться RandGoRus?</b>\n\n🎁 <b>Участие:</b> откройте розыгрыш → подпишитесь на обязательный канал → нажмите «Участвовать». Бот проверит подписку перед добавлением.\n\n➕ <b>Создание:</b> укажите приз, фото, условия, подключённый канал, получение, количество победителей и дату окончания по МСК → выберите автоматический или ручной режим → отправьте на модерацию.\n\n🎲 <b>Победители:</b> в автоматическом режиме бот проведёт жеребьёвку сам. В ручном режиме организатор сможет запустить её только после окончания розыгрыша.\n\n🔐 Канал считается подключённым только когда RandGoRus действительно является его администратором.',{format:'html',attachments:[backKeyboard]});
});

function isAdmin(ctx){return String(getUserId(ctx))===ADMIN_ID;}

bot.action('admin_sync',async ctx=>{
  if(!isAdmin(ctx))return ctx.reply('❌ Доступ запрещён.');
  const users=db.prepare('SELECT COUNT(*) c FROM users').get().c,pending=db.prepare("SELECT COUNT(*) c FROM giveaways WHERE status='pending'").get().c,total=db.prepare('SELECT COUNT(*) c FROM giveaways').get().c,active=db.prepare("SELECT COUNT(*) c FROM giveaways WHERE status='active'").get().c,completed=db.prepare("SELECT COUNT(*) c FROM giveaways WHERE status IN ('completed','finished')").get().c,parts=db.prepare('SELECT COUNT(*) c FROM giveaway_participants').get().c;
  await ctx.reply(`🔐 <b>АДМИН-ПАНЕЛЬ</b>\n\n👥 Пользователи: ${users}\n⏳ На модерации: ${pending}\n🎁 Всего: ${total}\n🟢 Активных: ${active}\n🏁 Завершено: ${completed}\n🎉 Участий: ${parts}`,{format:'html',attachments:[Keyboard.inlineKeyboard([[Keyboard.button.callback('⏳ На модерации','admin_pending_sync')],[Keyboard.button.callback('🎁 Все розыгрыши','admin_contests_sync'),Keyboard.button.callback('👥 Пользователи','admin_users_sync')],[Keyboard.button.callback('⚠️ Жалобы','admin_reports_sync')],[Keyboard.button.callback('💻 Код для веб-админки','admin_web_code')],[Keyboard.button.openApp('📱 Админ-панель в приложении',BOT_NAME)],[Keyboard.button.callback('↩️ Главное меню','back')]])]});
});

bot.action('admin_web_code',async ctx=>{
  if(!isAdmin(ctx))return ctx.reply('❌ Доступ запрещён.');
  const code=String(crypto.randomInt(100000,1000000)),hash=crypto.createHmac('sha256',TOKEN).update(`admin-login:${code}`).digest('hex'),exp=Math.floor(Date.now()/1000)+300;
  db.prepare('DELETE FROM admin_login_codes').run();
  db.prepare('INSERT INTO admin_login_codes(code_hash,expires_at,used) VALUES(?,?,0)').run(hash,exp);
  await ctx.reply(`💻 <b>КОД ДЛЯ ВЕБ-АДМИНКИ</b>\n\n<code>${code}</code>\n\nКод одноразовый и действует 5 минут.\nОткройте защищённый сайт с параметром <b>?admin=1</b> и нажмите «Админ».`,{format:'html',attachments:[Keyboard.inlineKeyboard([[Keyboard.button.callback('↩️ Админ-панель','admin_sync')]])]});
});

async function sendAdminPendingPage(ctx,offset=0){
  if(!isAdmin(ctx))return ctx.reply('❌ Доступ запрещён.');
  const safeOffset=Math.max(0,Number(offset)||0),rows=db.prepare("SELECT g.id,g.title,g.prize,g.end_date,g.end_time FROM giveaways g WHERE g.status='pending' ORDER BY g.id DESC LIMIT ? OFFSET ?").all(BOT_LIST_PAGE_SIZE+1,safeOffset);
  const hasMore=rows.length>BOT_LIST_PAGE_SIZE,page=rows.slice(0,BOT_LIST_PAGE_SIZE);
  if(!page.length&&safeOffset===0)return ctx.reply('⏳ Розыгрышей на модерации нет.',{attachments:[Keyboard.inlineKeyboard([[Keyboard.button.callback('↩️ Админ-панель','admin_sync')]])]});
  const lines=page.map((g,i)=>`${safeOffset+i+1}. 🎁 <b>${escapeHtml(shortBotText(g.title))}</b>\n${escapeHtml(shortBotText(g.prize,70))}\n📅 ${escapeHtml(g.end_date||'—')} ${escapeHtml(g.end_time||'')}`).join('\n\n');
  const kb=[];for(const [i,g] of page.entries()){kb.push([Keyboard.button.callback(`✅ ${safeOffset+i+1}`,`approve_${g.id}`),Keyboard.button.callback(`❌ ${safeOffset+i+1}`,`reject_${g.id}`),Keyboard.button.callback(`⚙️ ${safeOffset+i+1}`,`admin_manage_sync_${g.id}`)]);}const nav=[];if(safeOffset>0)nav.push(Keyboard.button.callback('⬅️',`admin_pending_page_${Math.max(0,safeOffset-BOT_LIST_PAGE_SIZE)}`));if(hasMore)nav.push(Keyboard.button.callback('➡️',`admin_pending_page_${safeOffset+BOT_LIST_PAGE_SIZE}`));if(nav.length)kb.push(nav);kb.push([Keyboard.button.callback('↩️ Админ-панель','admin_sync')]);
  await ctx.reply(`⏳ <b>НА МОДЕРАЦИИ</b>\n\n${lines}`,{format:'html',attachments:[Keyboard.inlineKeyboard(kb)]});
}
bot.action('admin_pending_sync',ctx=>sendAdminPendingPage(ctx,0));
bot.action(/^admin_pending_page_(\d+)$/,ctx=>sendAdminPendingPage(ctx,Number(ctx.match[1])));

async function sendAdminContestsPage(ctx,offset=0){
  if(!isAdmin(ctx))return ctx.reply('❌ Доступ запрещён.');
  const safeOffset=Math.max(0,Number(offset)||0),rows=db.prepare(`SELECT g.id,g.title,g.status,(SELECT COUNT(*) FROM giveaway_participants p WHERE p.giveaway_id=g.id) participants FROM giveaways g ORDER BY CASE WHEN g.status='pending' THEN 0 ELSE 1 END,g.id DESC LIMIT ? OFFSET ?`).all(BOT_LIST_PAGE_SIZE+1,safeOffset);
  const hasMore=rows.length>BOT_LIST_PAGE_SIZE,page=rows.slice(0,BOT_LIST_PAGE_SIZE);
  if(!page.length&&safeOffset===0)return ctx.reply('🎁 Розыгрышей пока нет.');
  const lines=page.map((g,i)=>`${safeOffset+i+1}. ${statusLabel(g.status)}\n🎁 ${escapeHtml(shortBotText(g.title,85))}\n👥 ${Number(g.participants||0)}`).join('\n\n');
  const kb=page.map((g,i)=>[Keyboard.button.callback(`⚙️ ${safeOffset+i+1}. ${shortBotText(g.title,30)}`,`admin_manage_sync_${g.id}`)]);const nav=[];if(safeOffset>0)nav.push(Keyboard.button.callback('⬅️ Назад',`admin_contests_page_${Math.max(0,safeOffset-BOT_LIST_PAGE_SIZE)}`));if(hasMore)nav.push(Keyboard.button.callback('Дальше ➡️',`admin_contests_page_${safeOffset+BOT_LIST_PAGE_SIZE}`));if(nav.length)kb.push(nav);kb.push([Keyboard.button.callback('↩️ Админ-панель','admin_sync')]);
  await ctx.reply(`🎁 <b>ВСЕ РОЗЫГРЫШИ</b>\n\n${lines}`,{format:'html',attachments:[Keyboard.inlineKeyboard(kb)]});
}
bot.action('admin_contests_sync',ctx=>sendAdminContestsPage(ctx,0));
bot.action(/^admin_contests_page_(\d+)$/,ctx=>sendAdminContestsPage(ctx,Number(ctx.match[1])));

bot.action(/^approve_(\d+)$/, async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('❌ Доступ запрещён.');
  try {
    const r = await approveGiveaway(Number(ctx.match[1]));
    await ctx.reply(r.message || '✅ Готово.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('⏳ К модерации','admin_pending_sync')]])] });
  } catch (e) {
    if(String(e.message).includes('RG_BLOCKED'))return ctx.reply('Организатор или канал ограничен администратором.');
    if(String(e.message).includes('RG_EXTRA_CHANNELS_DRAFT_ONLY'))return ctx.reply('Многоканальная публикация пока недоступна.');
    console.error('approve action:', e);
    await ctx.reply('❌ Не удалось одобрить розыгрыш. Ошибка сохранена в логах.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('⏳ К модерации','admin_pending_sync')]])] });
  }
});
bot.action(/^reject_(\d+)$/, async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('❌ Доступ запрещён.');
  const id = Number(ctx.match[1]);
  const g = db.prepare('SELECT id,title,status FROM giveaways WHERE id=?').get(id);
  if (!g) return ctx.reply('❌ Розыгрыш не найден.');
  if (!['pending','active','suspended'].includes(String(g.status))) return ctx.reply('Этот розыгрыш уже обработан.');
  await ctx.reply(`❌ <b>ПРИЧИНА ОТКЛОНЕНИЯ</b>\n\n🎁 ${escapeHtml(g.title || 'Розыгрыш')}\n\nВыберите причину:`, { format: 'html', attachments: [Keyboard.inlineKeyboard([
    [Keyboard.button.callback('🖼️ Фото плохое', `reject_reason_${id}_photo`)],
    [Keyboard.button.callback('📋 Непонятные условия', `reject_reason_${id}_conditions`)],
    [Keyboard.button.callback('🚫 Запрещённый приз', `reject_reason_${id}_forbidden`)],
    [Keyboard.button.callback('📢 Неверный канал', `reject_reason_${id}_channel`)],
    [Keyboard.button.callback('⚠️ Похоже на обман', `reject_reason_${id}_fraud`)],
    [Keyboard.button.callback('✍️ Другая причина', `reject_reason_${id}_other`)],
    [Keyboard.button.callback('↩️ Отмена', `admin_manage_sync_${id}`)]
  ])] });
});

bot.action(/^reject_reason_(\d+)_(photo|conditions|forbidden|channel|fraud|other)$/, async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('❌ Доступ запрещён.');
  const id = Number(ctx.match[1]);
  const code = String(ctx.match[2]);
  if (code === 'other') {
    createStates.set(ADMIN_ID, { step: 'admin_reject_custom', giveaway_id: id });
    return ctx.reply('✍️ Напишите причину отклонения одним сообщением.');
  }
  try {
    const r = await rejectGiveaway(id, reasonLabel(REJECT_REASONS, code));
    await ctx.reply(r.message || '✅ Готово.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('⏳ К модерации','admin_pending_sync')],[Keyboard.button.callback('⚙️ К розыгрышу',`admin_manage_sync_${id}`)]])] });
  } catch (e) {
    console.error('reject reason action:', e);
    await ctx.reply('❌ Не удалось отклонить розыгрыш. Ошибка сохранена в логах.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('⏳ К модерации','admin_pending_sync')]])] });
  }
});

bot.action(/^admin_manage_sync_(\d+)$/,async ctx=>{
  if(!isAdmin(ctx))return ctx.reply('❌ Доступ запрещён.');const id=Number(ctx.match[1]),g=db.prepare(`SELECT g.*,(SELECT COUNT(*) FROM giveaway_participants p WHERE p.giveaway_id=g.id) participants FROM giveaways g WHERE g.id=?`).get(id);if(!g)return ctx.reply('❌ Розыгрыш не найден.');
  const review=requiredChannelRuntime.reviewDisplay(id);
  const channelReview='\n📢 Основной канал: '+escapeHtml(g.channel_url||'—')+review.extra_channels.map((c,i)=>'\n'+(review.extra_channels_published?'Дополнительный канал ':'Черновик дополнительного канала ')+(i+1)+': '+escapeHtml(c.link)).join('');
  const rows=[];
  if(g.status==='pending') rows.push([Keyboard.button.callback('✅ Одобрить',`approve_${id}`),Keyboard.button.callback('❌ Отклонить',`reject_${id}`)]);
  if(g.status==='active'&&giveawayExpired(g)) rows.push([Keyboard.button.callback('🏁 Завершить и разыграть',`admin_complete_confirm_${id}`)]);
  if(g.status==='active') rows.push([Keyboard.button.callback('⚠️ Снять с публикации',`reject_${id}`)]);
  rows.push([Keyboard.button.callback('📊 Статистика',`giveaway_stats_${id}`)]);
  if(!['finished','completed'].includes(String(g.status))&&Number(g.participants||0)===0) rows.push([Keyboard.button.callback('✏️ Редактировать',`admin_edit_sync_${id}`)]);
  if(!['finished','completed'].includes(String(g.status))&&Number(g.participants||0)===0) rows.push([Keyboard.button.callback('🗑️ Удалить',`admin_delete_sync_${id}`)]);
  rows.push([Keyboard.button.callback('💬 Чат',`open_chat_sync_${id}`)],[Keyboard.button.callback('↩️ К розыгрышам','admin_contests_sync')]);
  await ctx.reply(`⚙️ <b>УПРАВЛЕНИЕ</b>\n\n${statusLabel(g.status)}\n🎁 ${escapeHtml(g.title||'')}\n🏆 ${Number(g.winners_count||1)}\n📅 ${escapeHtml(g.end_date||'—')} ${escapeHtml(g.end_time||'')} (МСК)${channelReview}`,{format:'html',attachments:[Keyboard.inlineKeyboard(rows)]});
});

bot.action(/^admin_edit_sync_(\d+)$/, async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('❌ Доступ запрещён.');
  const id = Number(ctx.match[1]);
  const g = db.prepare(`SELECT g.*,(SELECT COUNT(*) FROM giveaway_participants p WHERE p.giveaway_id=g.id) participants FROM giveaways g WHERE g.id=?`).get(id);
  if (!g) return ctx.reply('❌ Розыгрыш не найден.');
  if (['finished','completed'].includes(String(g.status))) return ctx.reply('⚠️ Завершённый розыгрыш редактировать нельзя.');
  if (Number(g.participants || 0) > 0) return ctx.reply('⚠️ После появления первого участника условия розыгрыша изменять нельзя.');
  createStates.set(ADMIN_ID, {
    step: 'admin_edit_title',
    giveaway_id: id,
    data: {
      title: String(g.title || ''),
      prize: String(g.prize || ''),
      description: String(g.description || ''),
      end_date: String(g.end_date || ''),
      end_time: String(g.end_time || ''),
      winners_count: Number(g.winners_count || 1),
      delivery_type: String(g.delivery_type || ''),
      channel_url: String(g.channel_url || ''),
      channel_chat_id: g.channel_chat_id ? Number(g.channel_chat_id) : 0,
      organizer_id: String(g.organizer_id || ''),
      winner_mode: String(g.winner_mode || 'auto')
    }
  });
  return ctx.reply(`✏️ <b>РЕДАКТИРОВАНИЕ РОЗЫГРЫША</b>\n\n🎁 ${escapeHtml(g.title || 'Без названия')}\n\nВведите новое название или отправьте <b>-</b>, чтобы оставить как есть.`, { format: 'html', attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('↩️ Отмена', `admin_manage_sync_${id}`)]])] });
});

bot.action(/^admin_complete_confirm_(\d+)$/,async ctx=>{if(!isAdmin(ctx))return ctx.reply('❌ Доступ запрещён.');const id=Number(ctx.match[1]),g=db.prepare('SELECT status,end_date,end_time,timezone_offset FROM giveaways WHERE id=?').get(id);if(!g)return ctx.reply('❌ Розыгрыш не найден.');if(g.status!=='active')return ctx.reply('⚠️ Розыгрыш уже не активен.');if(!giveawayExpired(g))return ctx.reply(`⏳ Жеребьёвка станет доступна после ${escapeHtml(g.end_date||'—')} ${escapeHtml(g.end_time||'')} (МСК).`,{format:'html'});await ctx.reply('⚠️ Дедлайн наступил. Провести жеребьёвку и завершить розыгрыш?',{attachments:[Keyboard.inlineKeyboard([[Keyboard.button.callback('🏁 ДА, ПРОВЕСТИ ЖЕРЕБЬЁВКУ',`admin_complete_${id}`)],[Keyboard.button.callback('↩️ Отмена',`admin_manage_sync_${id}`)]])]});});
bot.action(/^admin_complete_(\d+)$/,async ctx=>{if(!isAdmin(ctx))return ctx.reply('❌ Доступ запрещён.');try{const r=await selectGiveawayWinners(Number(ctx.match[1]),'admin_bot');await ctx.reply(`✅ Розыгрыш завершён. Участников: ${r.participantsCount}, победителей: ${r.winners.length}.`);}catch(e){await ctx.reply('❌ '+e.message);}});

bot.action(/^admin_delete_sync_(\d+)$/,async ctx=>{
  if(!isAdmin(ctx))return ctx.reply('❌ Доступ запрещён.');
  const id=Number(ctx.match[1]);
  const g=db.prepare('SELECT id FROM giveaways WHERE id=?').get(id);if(!g)return ctx.reply('❌ Розыгрыш не найден.');
  const history=Number(db.prepare('SELECT COUNT(*) c FROM giveaway_participants WHERE giveaway_id=?').get(id)?.c||0)+Number(db.prepare('SELECT COUNT(*) c FROM giveaway_winners WHERE giveaway_id=?').get(id)?.c||0)+Number(db.prepare('SELECT COUNT(*) c FROM giveaway_draws WHERE giveaway_id=?').get(id)?.c||0);
  if(history>0)return ctx.reply('⚠️ Розыгрыш с историей участия удалять нельзя. Снимите его с публикации — история останется сохранена.');
  await ctx.reply('🗑️ Удалить розыгрыш без истории участия? Это действие нельзя отменить.',{attachments:[Keyboard.inlineKeyboard([[Keyboard.button.callback('🗑️ ДА, УДАЛИТЬ',`admin_delete_confirm_${id}`)],[Keyboard.button.callback('↩️ Отмена',`admin_manage_sync_${id}`)]])]});
});
bot.action(/^admin_delete_confirm_(\d+)$/,async ctx=>{
  if(!isAdmin(ctx))return ctx.reply('❌ Доступ запрещён.');
  const id=Number(ctx.match[1]);
  const tx=db.transaction(()=>{
    const existing=db.prepare('SELECT id,status,organizer_id FROM giveaways WHERE id=?').get(id);if(!existing)return{ok:false,reason:'missing'};
    const history=Number(db.prepare('SELECT COUNT(*) c FROM giveaway_participants WHERE giveaway_id=?').get(id)?.c||0)+Number(db.prepare('SELECT COUNT(*) c FROM giveaway_winners WHERE giveaway_id=?').get(id)?.c||0)+Number(db.prepare('SELECT COUNT(*) c FROM giveaway_draws WHERE giveaway_id=?').get(id)?.c||0);
    if(history>0)return{ok:false,reason:'history'};
    recordGiveawayEvent(id,'deleted',ADMIN_ID,{source:'max_bot',previous_status:String(existing.status||''),organizer_id:String(existing.organizer_id||'')});
    db.prepare('DELETE FROM chat_messages WHERE giveaway_id=?').run(id);db.prepare('DELETE FROM giveaway_winners WHERE giveaway_id=?').run(id);db.prepare('DELETE FROM giveaway_participants WHERE giveaway_id=?').run(id);db.prepare('DELETE FROM giveaway_draws WHERE giveaway_id=?').run(id);db.prepare('DELETE FROM giveaways WHERE id=?').run(id);return{ok:true};
  });
  const deleted=tx.immediate();
  if(!deleted.ok)return ctx.reply(deleted.reason==='missing'?'❌ Розыгрыш не найден.':'⚠️ За это время у розыгрыша появилась история участия. Удаление заблокировано.');
  await ctx.reply('✅ Розыгрыш удалён.',{attachments:[Keyboard.inlineKeyboard([[Keyboard.button.callback('🎁 К розыгрышам','admin_contests_sync')]])]});
});

async function sendAdminUsersPage(ctx,offset=0){
  if(!isAdmin(ctx))return ctx.reply('❌ Доступ запрещён.');
  const safeOffset=Math.max(0,Number(offset)||0),rows=db.prepare(`SELECT u.max_user_id,u.first_name,(SELECT COUNT(*) FROM giveaway_participants p WHERE p.user_id=u.max_user_id) participations,(SELECT COUNT(*) FROM giveaway_winners w WHERE w.user_id=u.max_user_id) wins,(SELECT COUNT(*) FROM giveaways g WHERE g.organizer_id=u.max_user_id) giveaways FROM users u ORDER BY u.rowid DESC LIMIT ? OFFSET ?`).all(BOT_LIST_PAGE_SIZE+1,safeOffset);
  const hasMore=rows.length>BOT_LIST_PAGE_SIZE,page=rows.slice(0,BOT_LIST_PAGE_SIZE);
  if(!page.length&&safeOffset===0)return ctx.reply('👥 Пользователей пока нет.');
  const lines=page.map((u,i)=>`${safeOffset+i+1}. 👤 <b>${escapeHtml(shortBotText(u.first_name||'Без имени',60))}</b>\n🎁 ${Number(u.participations||0)} · 🏆 ${Number(u.wins||0)} · 📋 ${Number(u.giveaways||0)}`).join('\n\n');
  const kb=page.map((u,i)=>[Keyboard.button.callback(`👤 ${safeOffset+i+1}. ${shortBotText(u.first_name||u.max_user_id,30)}`,`admin_user_${u.max_user_id}`)]);const nav=[];if(safeOffset>0)nav.push(Keyboard.button.callback('⬅️ Назад',`admin_users_page_${Math.max(0,safeOffset-BOT_LIST_PAGE_SIZE)}`));if(hasMore)nav.push(Keyboard.button.callback('Дальше ➡️',`admin_users_page_${safeOffset+BOT_LIST_PAGE_SIZE}`));if(nav.length)kb.push(nav);kb.push([Keyboard.button.callback('↩️ Админ-панель','admin_sync')]);
  await ctx.reply(`👥 <b>ПОЛЬЗОВАТЕЛИ</b>\n\n${lines}`,{format:'html',attachments:[Keyboard.inlineKeyboard(kb)]});
}
bot.action('admin_users_sync',ctx=>sendAdminUsersPage(ctx,0));
bot.action(/^admin_users_page_(\d+)$/,ctx=>sendAdminUsersPage(ctx,Number(ctx.match[1])));
bot.action(/^admin_user_(\d+)$/,async ctx=>{
  if(!isAdmin(ctx))return ctx.reply('❌ Доступ запрещён.');
  const uid=String(ctx.match[1]);
  const u=db.prepare('SELECT max_user_id,first_name,max_profile_url FROM users WHERE max_user_id=?').get(uid);
  if(!u)return ctx.reply('❌ Пользователь не найден.');
  const participations=Number(db.prepare('SELECT COUNT(*) c FROM giveaway_participants WHERE user_id=?').get(uid)?.c||0);
  const wins=Number(db.prepare('SELECT COUNT(*) c FROM giveaway_winners WHERE user_id=?').get(uid)?.c||0);
  const giveaways=Number(db.prepare('SELECT COUNT(*) c FROM giveaways WHERE organizer_id=?').get(uid)?.c||0);
  const kb=[];const profile=normalizeMaxHttpUrl(u.max_profile_url||'');if(profile)kb.push([Keyboard.button.link('👤 Открыть профиль MAX',profile)]);kb.push([Keyboard.button.callback('↩️ Пользователи','admin_users_sync')]);
  await ctx.reply(`👤 <b>ПРОФИЛЬ ПОЛЬЗОВАТЕЛЯ</b>\n\n👤 ${escapeHtml(u.first_name||'Без имени')}\n🆔 <code>${escapeHtml(uid)}</code>\n\n🎁 Участий: ${participations}\n🏆 Побед: ${wins}\n📋 Розыгрышей: ${giveaways}`,{format:'html',attachments:[Keyboard.inlineKeyboard(kb)]});
});
for(const [action,val] of Object.entries({admin_edit_delivery_delivery:'Доставка',admin_edit_delivery_meeting:'Личная встреча',admin_edit_delivery_electronic:'Электронный приз',admin_edit_delivery_keep:null}))bot.action(action,async ctx=>{if(!isAdmin(ctx))return;const s=createStates.get(ADMIN_ID);if(!s||s.step!=='admin_edit_delivery')return ctx.reply('⚠️ Редактирование устарело. Откройте розыгрыш заново.');if(val)s.data.delivery_type=val;s.step='admin_edit_winner_mode';createStates.set(ADMIN_ID,s);await ctx.reply('🎲 Выберите режим:',{attachments:[Keyboard.inlineKeyboard([[Keyboard.button.callback('🤖 Автоматически','admin_edit_mode_auto')],[Keyboard.button.callback('👤 Вручную','admin_edit_mode_manual')],[Keyboard.button.callback('➖ Оставить','admin_edit_mode_keep')]])]});});
for (const [action, val] of Object.entries({ admin_edit_mode_auto: 'auto', admin_edit_mode_manual: 'manual', admin_edit_mode_keep: null })) bot.action(action, async ctx => {
  if (!isAdmin(ctx)) return;
  const s = createStates.get(ADMIN_ID);
  if (!s || s.step !== 'admin_edit_winner_mode') return ctx.reply('⚠️ Редактирование устарело. Откройте розыгрыш заново.');
  if (val) s.data.winner_mode = val;
  const d = s.data;
  const id = Number(s.giveaway_id);
  const current = db.prepare('SELECT * FROM giveaways WHERE id=?').get(id);
  if (!current) { createStates.delete(ADMIN_ID); return ctx.reply('❌ Розыгрыш не найден.'); }
  if (['finished', 'completed'].includes(String(current.status))) { createStates.delete(ADMIN_ID); return ctx.reply('⚠️ Розыгрыш уже завершён и больше не может быть изменён.'); }
  const winners = Number(d.winners_count);
  const tz = 180;
  const ms = parseLocalEnd(d.end_date, d.end_time, tz);
  if (!String(d.title || '').trim() || !String(d.prize || '').trim() || !String(d.description || '').trim()) return ctx.reply('❌ Название, приз и условия не могут быть пустыми. Начните редактирование заново.');
  if (!Number.isInteger(winners) || winners < 1 || winners > 100) return ctx.reply('❌ Количество победителей должно быть от 1 до 100.');
  if (!Number.isFinite(ms) || ms <= Date.now() + 60 * 1000) return ctx.reply('❌ Укажите реальную будущую дату и время окончания. Начните редактирование заново.');
  if (!['auto', 'manual'].includes(String(d.winner_mode || ''))) return ctx.reply('❌ Выберите корректный режим определения победителей.');
  if (!['Доставка','Личная встреча','Электронный приз'].includes(String(d.delivery_type || ''))) return ctx.reply('❌ Выберите корректный способ получения приза.');
  if (!d.channel_chat_id || !validMaxLink(d.channel_url || '')) return ctx.reply('❌ Обязательный канал не подтверждён. Начните редактирование заново и укажите канал.');
  const channelOk = await verifyGiveawayChannel({ ...current, channel_chat_id: d.channel_chat_id, channel_url: d.channel_url });
  if (!channelOk) return ctx.reply('❌ Обязательный канал больше не подтверждён. Проверьте канал и повторите редактирование.');
  const changedFields = [];
  for (const [name, before, after] of [['title',current.title,d.title],['prize',current.prize,d.prize],['description',current.description,d.description],['end_date',current.end_date,d.end_date],['end_time',current.end_time,d.end_time],['winners_count',current.winners_count,winners],['delivery_type',current.delivery_type,d.delivery_type],['channel_url',current.channel_url,d.channel_url],['winner_mode',current.winner_mode,d.winner_mode],['timezone_offset',current.timezone_offset,tz]]) if (String(before ?? '') !== String(after ?? '')) changedFields.push(name);
  if (!changedFields.length) { createStates.delete(ADMIN_ID); return ctx.reply('ℹ️ Изменений нет.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('⚙️ К розыгрышу', `admin_manage_sync_${id}`)]])] }); }
  const commitEdit = db.transaction(() => {
    const fresh = db.prepare('SELECT status FROM giveaways WHERE id=?').get(id);
    if (!fresh) return { ok: false, reason: 'missing' };
    if (['finished','completed'].includes(String(fresh.status))) return { ok: false, reason: 'finished' };
    const participantCount = Number(db.prepare('SELECT COUNT(*) c FROM giveaway_participants WHERE giveaway_id=?').get(id)?.c || 0);
    if (participantCount > 0) return { ok: false, reason: 'participants' };
    const needsRemoderation = ['active','rejected','suspended'].includes(String(fresh.status));
    const nextStatus = needsRemoderation ? 'pending' : String(fresh.status || 'pending');
    const updated = db.prepare(`UPDATE giveaways SET title=?,prize=?,description=?,end_date=?,end_time=?,winners_count=?,delivery_type=?,channel_url=?,channel_chat_id=?,winner_mode=?,timezone_offset=?,status=?,suspended_reason='',suspended_at=NULL,draw_seed_secret='',draw_seed_commitment='',draw_seed_committed_at=NULL,draw_protocol_version=1 WHERE id=? AND status NOT IN ('finished','completed')`).run(String(d.title), String(d.prize), String(d.description), String(d.end_date), String(d.end_time), winners, String(d.delivery_type), String(d.channel_url), Number(d.channel_chat_id), String(d.winner_mode), tz, nextStatus, id);
    return updated.changes ? { ok: true, status: nextStatus, remoderation: needsRemoderation } : { ok: false, reason: 'changed' };
  });
  const committed = commitEdit.immediate();
  if (!committed.ok) {
    createStates.delete(ADMIN_ID);
    if (committed.reason === 'participants') return ctx.reply('⚠️ Пока вы редактировали розыгрыш, появился участник. Изменение условий заблокировано.');
    if (committed.reason === 'missing') return ctx.reply('❌ Розыгрыш не найден.');
    return ctx.reply('⚠️ Статус розыгрыша уже изменился. Обновите список.');
  }
  recordGiveawayEvent(id, 'edited_by_admin', ADMIN_ID, { changed_fields: changedFields, source: 'max_bot', resulting_status: committed.status, remoderation: committed.remoderation, draw_commitment_reset: true });
  createStates.delete(ADMIN_ID);
  await ctx.reply(committed.remoderation ? '✅ Розыгрыш сохранён и отправлен на повторную модерацию.' : '✅ Розыгрыш сохранён.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('⚙️ К розыгрышу', `admin_manage_sync_${id}`)]])] });
});

async function sendAdminReportsPage(ctx, offset = 0) {
  if (!isAdmin(ctx)) return ctx.reply('❌ Доступ запрещён.');
  const safeOffset = Math.max(0, Number(offset) || 0);
  const rows = db.prepare(`SELECT r.id,r.giveaway_id,r.user_id,r.reason_code,r.reason_text,r.status,r.created_at,
      g.title,g.prize,g.status giveaway_status,u.first_name reporter_name
    FROM giveaway_reports r
    LEFT JOIN giveaways g ON g.id=r.giveaway_id
    LEFT JOIN users u ON u.max_user_id=r.user_id
    WHERE r.status<>'closed'
    ORDER BY r.created_at DESC,r.id DESC LIMIT ? OFFSET ?`).all(BOT_LIST_PAGE_SIZE + 1, safeOffset);
  const hasMore = rows.length > BOT_LIST_PAGE_SIZE;
  const page = rows.slice(0, BOT_LIST_PAGE_SIZE);
  if (!page.length && safeOffset === 0) return ctx.reply('✅ Открытых жалоб нет.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('↩️ Админ-панель','admin_sync')]])] });
  if (!page.length) return ctx.reply('Эта страница уже недоступна.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('↩️ К жалобам','admin_reports_sync')]])] });
  const lines = page.map((r, i) => `${safeOffset + i + 1}. ⚠️ Жалоба №${Number(r.id)}\n🎁 ${escapeHtml(shortBotText(r.title || 'Розыгрыш не найден', 80))}\n👤 От: ${escapeHtml(r.reporter_name || r.user_id || '—')}\n📋 ${escapeHtml(shortBotText(r.reason_text || r.reason_code || '—', 180))}\n🕒 ${escapeHtml(r.created_at || '—')}`).join('\n\n');
  const kb = [];
  for (const [i, r] of page.entries()) {
    const row = [];
    if (Number(r.giveaway_id)) row.push(Keyboard.button.callback(`👀 ${safeOffset + i + 1}. Розыгрыш`, `admin_manage_sync_${Number(r.giveaway_id)}`));
    row.push(Keyboard.button.callback('✅ Закрыть', `admin_report_close_${Number(r.id)}`));
    kb.push(row);
  }
  const nav = [];
  if (safeOffset > 0) nav.push(Keyboard.button.callback('⬅️ Назад', `admin_reports_page_${Math.max(0, safeOffset - BOT_LIST_PAGE_SIZE)}`));
  if (hasMore) nav.push(Keyboard.button.callback('Дальше ➡️', `admin_reports_page_${safeOffset + BOT_LIST_PAGE_SIZE}`));
  if (nav.length) kb.push(nav);
  kb.push([Keyboard.button.callback('↩️ Админ-панель','admin_sync')]);
  await ctx.reply(`⚠️ <b>ЖАЛОБЫ</b>\n\n${lines}`, { format: 'html', attachments: [Keyboard.inlineKeyboard(kb)] });
}

bot.action('admin_reports_sync', ctx => sendAdminReportsPage(ctx, 0));
bot.action(/^admin_reports_page_(\d+)$/, ctx => sendAdminReportsPage(ctx, Number(ctx.match[1])));
bot.action(/^admin_report_close_(\d+)$/, async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('❌ Доступ запрещён.');
  const id = Number(ctx.match[1]);
  const r = db.prepare('SELECT id,giveaway_id,user_id,reason_text,status FROM giveaway_reports WHERE id=?').get(id);
  if (!r) return ctx.reply('❌ Жалоба не найдена.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('↩️ К жалобам','admin_reports_sync')]])] });
  if (String(r.status) !== 'closed') {
    db.prepare("UPDATE giveaway_reports SET status='closed' WHERE id=?").run(id);
    try { recordGiveawayEvent(r.giveaway_id, 'report_closed', ADMIN_ID, { report_id: id, user_id: r.user_id, reason_text: r.reason_text, source: 'bot_admin' }); } catch {}
  }
  await ctx.reply('✅ Жалоба закрыта.', { attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback('↩️ К жалобам','admin_reports_sync')]])] });
});

let autoDrawCursor = 0;
let autoDrawBusy = false;
async function checkExpiredGiveaways(){
  if (autoDrawBusy) return;
  autoDrawBusy = true;
  try {
  const dueSql = `SELECT * FROM giveaways
    WHERE status='active' AND winner_mode='auto'
      AND end_date IS NOT NULL AND end_date<>'' AND end_time IS NOT NULL AND end_time<>''
      AND (CAST(strftime('%s',end_date||' '||end_time) AS INTEGER) - 180*60) <= unixepoch()
      AND id>?
    ORDER BY id LIMIT 50`;
  let rows=db.prepare(dueSql).all(autoDrawCursor);
  if(!rows.length&&autoDrawCursor!==0){autoDrawCursor=0;rows=db.prepare(dueSql).all(0);}
  if(!rows.length)return;
  autoDrawCursor=rows.length<50?0:Number(rows[rows.length-1].id);
  for(const g of rows){try{await selectGiveawayWinners(g.id,'auto');console.log('Auto draw finished:',g.id);}catch(e){console.error('Auto draw',g.id,e);}}
  } finally {
    autoDrawBusy = false;
  }
}

async function notifyExpiredManualGiveaways(){
  const rows=db.prepare(`SELECT * FROM giveaways
    WHERE status='active' AND winner_mode='manual' AND manual_draw_notified_at IS NULL
      AND end_date IS NOT NULL AND end_date<>'' AND end_time IS NOT NULL AND end_time<>''
      AND (CAST(strftime('%s',end_date||' '||end_time) AS INTEGER) - 180*60) <= unixepoch()
    ORDER BY id LIMIT 100`).all();
  for(const g of rows){
    if(!giveawayExpired(g))continue;
    const claimed=db.prepare("UPDATE giveaways SET manual_draw_notified_at=datetime('now') WHERE id=? AND status='active' AND winner_mode='manual' AND manual_draw_notified_at IS NULL").run(g.id);
    if(!claimed.changes)continue;
    const uid=String(g.organizer_id||'');
    if(!/^\d+$/.test(uid))continue;
    try{
      await bot.api.sendMessageToUser(Number(uid),`⏰ <b>РОЗЫГРЫШ ЗАВЕРШЁН ПО ВРЕМЕНИ</b>\n\n🎁 ${escapeHtml(g.title||'Розыгрыш')}\n\nВы выбрали ручное определение победителей. Теперь проведите жеребьёвку — после этого результаты будут опубликованы.`,{format:'html',attachments:[Keyboard.inlineKeyboard([[Keyboard.button.callback('🏆 ВЫБРАТЬ ПОБЕДИТЕЛЕЙ',`select_winners_${g.id}`)]])]});
    }catch(e){
      console.error('Manual draw reminder:',e.message);
      enqueueNotification(`giveaway:${g.id}:manual-draw-reminder`, uid, `⏰ РОЗЫГРЫШ ЗАВЕРШЁН ПО ВРЕМЕНИ\n\n🎁 ${String(g.title||'Розыгрыш')}\nВы выбрали ручное определение победителей. Откройте «Мои розыгрыши» и проведите жеребьёвку.`, 'plain');
      processNotificationOutbox().catch(err=>console.error('Manual draw reminder fallback:',err.message));
    }
  }
}

checkExpiredGiveaways().catch(e=>console.error('Auto draw startup:',e.message));
notifyExpiredManualGiveaways().catch(e=>console.error('Manual draw reminder startup:',e.message));
setInterval(()=>checkExpiredGiveaways().catch(e=>console.error('Auto draw interval:',e.message)),60*1000).unref();
setInterval(()=>notifyExpiredManualGiveaways().catch(e=>console.error('Manual draw reminder interval:',e.message)),60*1000).unref();
setTimeout(()=>runChannelAudit().catch(e=>console.error('Channel audit startup:',e.message)),5000).unref();
setInterval(()=>runChannelAudit().catch(e=>console.error('Channel audit interval:',e.message)),5*60*1000).unref();
setTimeout(()=>processNotificationOutbox().catch(e=>console.error('Notification outbox startup:',e.message)),3000).unref();
setInterval(()=>processNotificationOutbox().catch(e=>console.error('Notification outbox interval:',e.message)),15*1000).unref();
setInterval(()=>{
  db.prepare("DELETE FROM notification_outbox WHERE status='sent' AND created_at<datetime('now','-30 days')").run();
  db.prepare("DELETE FROM notification_outbox WHERE status='failed' AND created_at<datetime('now','-90 days')").run();
},24*60*60*1000).unref();

console.log('🚀 RandGoRus запускается...');
bot.start().then(()=>console.log('🤖 RandGoRus подключён к MAX и ждёт пользователей!')).catch(err=>{console.error('Bot startup failed:',err);process.exit(1);});

let botShuttingDown = false;
function shutdownBot(signal) {
  if (botShuttingDown) return;
  botShuttingDown = true;
  console.log(`RandGoRus bot shutdown: ${signal}`);
  try { bot.stopPolling(); } catch {}
  const force = setTimeout(() => process.exit(1), 5000);
  force.unref();
  setTimeout(() => {
    try { db.close(); } catch {}
    clearTimeout(force);
    process.exit(0);
  }, 300).unref();
}
process.once('SIGTERM', () => shutdownBot('SIGTERM'));
process.once('SIGINT', () => shutdownBot('SIGINT'));

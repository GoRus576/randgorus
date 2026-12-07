import express from 'express';
import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { initializeDatabase } from '../db-schema.js';
import { createModerators, RIGHTS } from '../moderator-rights.js';
import { createAds } from '../advertising.js';
import { createGiveawayPromotion } from '../giveaway-promotion.js';
import { createPromotions } from '../promotions.js';
import { createNotificationQueue } from '../notification-queue.js';
import { queueDrawNotifications } from '../giveaway-notifications.js';
import { createFinance } from '../finance.js';
import { createPaymentSandbox } from '../payment-sandbox.js';
import { createOrganizerAccess } from '../organizer-access.js';
import { createMaintenance } from '../maintenance.js';
import { validMaxId, confirmedChannelOwner } from '../channel-ownership.js';
import { commitmentForActivation, computeDrawOutcome, DRAW_PROTOCOL_VERSION } from '../draw-proof.js';
import { readBonusWeights } from '../weighted-draw.js';
import { confirmedMemberIds } from '../required-max-channels.js';
import { createRequiredChannelRuntime } from '../required-channel-runtime.js';
import { createOrganizerRanking } from '../organizer-ranking.js';
import { createOrganizerReferral } from '../organizer-referral.js';
import { createPrizeGrowthPreview } from '../prize-growth.js';
import { createExtraChannelDrafts } from '../extra-channel-drafts.js';

process.umask(0o077);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const PRIZE_IMAGE_DIR = process.env.RG_PRIZE_IMAGE_DIR || path.join(__dirname,'..','prize-images');
fs.mkdirSync(PRIZE_IMAGE_DIR, { recursive: true });

const app = express();
app.set('trust proxy', 'loopback');
const DB_PATH = process.env.RG_DB_PATH || path.join(__dirname, '..', 'randgorus.db');
const db = new Database(DB_PATH);
db.function('rg_lower', { deterministic: true }, value => String(value ?? '').toLocaleLowerCase('ru-RU'));

const ADMIN_ID = String(process.env.ADMIN_ID || '');
if(ADMIN_ID && (!/^[1-9]\d{0,15}$/.test(ADMIN_ID)||!Number.isSafeInteger(Number(ADMIN_ID))))throw Error('Invalid ADMIN_ID');
const TEST_CHANNEL_ID = String(process.env.RG_TEST_CHANNEL_ID || '');
if(TEST_CHANNEL_ID && (!/^-?[1-9]\d{0,15}$/.test(TEST_CHANNEL_ID)||!Number.isSafeInteger(Number(TEST_CHANNEL_ID))))throw Error('Invalid RG_TEST_CHANNEL_ID');
const MAX_TOKEN = process.env.MAX_TOKEN || '';
if(MAX_TOKEN && !ADMIN_ID)throw Error('ADMIN_ID required for authenticated test contour');
const RG_PORT = Number(process.env.RG_PORT || 8080);
if(!Number.isInteger(RG_PORT)||RG_PORT<1024||RG_PORT>65535)throw Error('Invalid RG_PORT');
const BACKUP_STATUS_FILE = process.env.RG_BACKUP_STATUS_FILE || path.join(__dirname,'..','data-backups','status.json');
const MAX_API = 'https://platform-api2.max.ru';
// Independent MAX readiness; local liveness must not cause restart loops during API outages.
let maxProbe={state:MAX_TOKEN?'not_checked':'not_configured',checked_at:null,last_success_at:null};
let maxProbeBusy=false;
async function refreshMaxProbe(){
  if(!MAX_TOKEN||maxProbeBusy)return;
  maxProbeBusy=true;
  let state='unavailable';
  try{
    const bot=await maxApi('/me');
    state=validMaxId(bot?.user_id,true)&&bot?.is_bot===true?'ok':'unexpected_response';
  }catch(e){
    state=[401,403].includes(Number(e.status))?'auth_error':Number(e.status)===429?'rate_limited':'unavailable';
  }finally{
    const checked_at=new Date().toISOString();
    maxProbe={state,checked_at,last_success_at:state==='ok'?checked_at:maxProbe.last_success_at};
    maxProbeBusy=false;
  }
}
function maxProbeStatus(){
  const age=maxProbe.checked_at===null?null:Math.max(0,Math.floor((Date.now()-Date.parse(maxProbe.checked_at))/1000));
  return {...maxProbe,state:age!==null&&age>180?'stale':maxProbe.state,age_sec:age};
}

const MAIN_PROMO_CHANNEL_LINK = 'https://max.ru/channel_randgorus';
const MAIN_PROMO_CHANNEL_NORMALIZED = 'max.ru/channel_randgorus';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const ADMIN_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_INIT_AGE_SEC = 15 * 60;
const sessions = new Map();
const maxAuthAttempts = new Map();
const maxAuthGlobalAttempts = new Map();
const adminCodeAttempts = new Map();
const adminGlobalAttempts = new Map();
const chatMessageAttempts = new Map();
const giveawayCreateAttempts = new Map();
const joinAttempts = new Map();
const feedbackAttempts = new Map();
const drawAttempts = new Map();
const channelRefreshAttempts = new Map();
const channelStatusAttempts = new Map();
const channelListAttempts = new Map();
const chatStreamTokenAttempts = new Map();
const imageAiAttempts = new Map();
const imageAiGlobalAttempts = new Map();
const activeChatStreams = new Map();
const chatStreamTokens = new Map();
const IMAGE_AI_URL = 'http://127.0.0.1:8091';
const IMAGE_AI_VERSION = 'rg-u2netp-v1';
const IMAGE_AI_PROOF_TTL_MS = 30 * 60 * 1000;
const LEGAL_VERSION = '2026-09-12-r3';
const LEGAL_DOCUMENT_KEYS = new Set(['agreement', 'privacy', 'giveaway-rules', 'organizer-terms']);

function consumeWindowAttempt(store, key, limit, windowMs) {
  const now = Date.now();
  const k = String(key || 'unknown');
  let row = store.get(k);
  if (!row || row.resetAt <= now) row = { count: 0, resetAt: now + windowMs };
  row.count += 1;
  store.set(k, row);
  return { allowed: row.count <= limit, retryAfter: Math.max(1, Math.ceil((row.resetAt - now) / 1000)) };
}

function recordGiveawayEvent(giveawayId, eventType, actorId = '', details = {}) {
  const id = Number(giveawayId);
  if (!Number.isInteger(id) || id <= 0) return;
  let json = '{}';
  try { json = JSON.stringify(details ?? {}); } catch {}
  if (json.length > 8000) json = JSON.stringify({ truncated: true });
  return Number(db.prepare('INSERT INTO giveaway_events(giveaway_id,event_type,actor_id,details_json) VALUES(?,?,?,?)').run(id, String(eventType || 'event').slice(0, 80), String(actorId || '').slice(0, 100), json).lastInsertRowid);
}

function enqueueNotification(eventKey, userId, message, format = 'html') {
  const uid = String(userId || '');
  const key = String(eventKey || '');
  if (!/^\d+$/.test(uid) || !key || !message) return false;
  const result = db.prepare(`INSERT OR IGNORE INTO notification_outbox(event_key,user_id,message,format,status,next_attempt_at) VALUES(?,?,?,?, 'pending',0)`).run(key.slice(0, 250), uid, String(message).slice(0, 12000), format === 'html' ? 'html' : 'plain');
  return !!result.changes;
}

initializeDatabase(db);
const maintenance=createMaintenance(db);
const moderators = createModerators(db, ADMIN_ID);
const notificationQueue=createNotificationQueue(db);

app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if(req.secure)res.setHeader('Strict-Transport-Security','max-age=31536000');
  if(req.path.startsWith('/api/'))res.setHeader('Cache-Control','no-store, private');

  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' https://st.max.ru; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https://max.ru https://*.max.ru; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self' https://max.ru https://*.max.ru; upgrade-insecure-requests");
  next();
});
app.use((req,res,next)=>{
  if (!req.path.startsWith('/api/')) return next();
  if (req.path === '/api/health' || req.path === '/api/auth/max') return next();
  const session = readSession(req);
  if (!session) return res.status(401).json({error:'Закрытое тестирование'});
  const moderatorSelfService = (req.method==='GET' && req.path==='/api/legal/status') || (req.method==='POST' && req.path==='/api/legal/accept');
  if(session.userId!==ADMIN_ID && (!moderators.rights(session.userId).length || !(req.path.startsWith('/api/admin/') || ['/api/auth/session','/api/auth/logout'].includes(req.path) || moderatorSelfService))) return res.status(403).json({error:'Доступ запрещён'});
  return next();
});

// Authenticate before allocating memory for request bodies. MAX login requires only a small payload.
const authJson=express.json({limit:'32kb'});
const apiJson=express.json({limit:'8mb'});
app.use((req,res,next)=>{
 if(!req.path.startsWith('/api/'))return next();
 if(req.path==='/api/auth/max')return authJson(req,res,next);
 return apiJson(req,res,next);
});

const validatePositiveRouteInt = (req, res, next, value) => {
  const raw = String(value || '');
  if (!/^\d{1,15}$/.test(raw)) return res.status(400).json({ error: 'Некорректный идентификатор' });
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Некорректный идентификатор' });
  next();
};
app.param('id', validatePositiveRouteInt);
app.param('giveawayId', validatePositiveRouteInt);
app.get('/api/health', async (req, res) => {
  try {
    const dbOk = db.prepare('SELECT 1 ok').get()?.ok === 1;
    const ok = dbOk && !!MAX_TOKEN;
    res.status(ok ? 200 : 503).json({ ok, db: dbOk, max_api_configured: !!MAX_TOKEN, max_api_state:maxProbeStatus().state, multi_channel_publication_enabled:requiredChannelRuntime.publicationEnabled, uptime_sec: Math.floor(process.uptime()) });
  } catch (e) {
    res.status(503).json({ ok: false, db: false, max_api_configured: !!MAX_TOKEN });
  }
});
const PUBLIC_STATIC_FILES = new Set([
  'index.html', 'actions.js', 'app-fixes.js', 'auth.js', 'catalog.js', 'details.js'
]);
const PUBLIC_LEGAL_FILES = new Set([
  'legal/index.html',
  'legal/agreement.html',
  'legal/privacy.html',
  'legal/giveaway-rules.html',
  'legal/organizer-terms.html',
  'legal/legal.css',
  'legal/legal-config.js',
  'legal/legal-profile.js'
]);
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  let requested = req.path === '/' ? 'index.html' : req.path.replace(/^\/+/, '');
  if (requested === 'legal' || requested === 'legal/') requested = 'legal/index.html';
  if (!PUBLIC_STATIC_FILES.has(requested) && !PUBLIC_LEGAL_FILES.has(requested)) return res.status(404).end();
  next();
});
app.use(express.static(__dirname, { etag: false, lastModified: false, maxAge: 0, setHeaders(res){ res.setHeader('Cache-Control','no-store, no-cache, must-revalidate'); } }));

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

function normalizeMaxProfileUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 'max.ru') return null;
    u.protocol = 'https:';
    u.username = '';
    u.password = '';
    u.port = '';
    return u.toString();
  } catch {
    return null;
  }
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

function extractMaxAvatarUrl(user) {
  const list = [
    user?.photo_url, user?.avatar_url, user?.avatarUrl, user?.picture, user?.profile_photo,
    user?.profilePhoto, user?.photo, user?.userpic, user?.userpic_url, user?.image_url
  ];
  for (const item of list) {
    if (!item) continue;
    const direct = typeof item === 'string' ? item : (item.url || item.href || item.link || item.src || '');
    const normalized = normalizeAvatarUrl(direct);
    if (normalized) return normalized;
  }
  return '';
}

function normalizeDeliveryType(value) {
  const raw = String(value || '').trim();
  if (!raw || raw.length > 100) return null;
  const map = {
    delivery: 'Доставка',
    'доставка': 'Доставка',
    meeting: 'Личная встреча',
    'личная встреча': 'Личная встреча',
    electronic: 'Электронный приз',
    'электронный приз': 'Электронный приз'
  };
  return map[raw.toLowerCase()] || null;
}

function decodeDataImage(value) {
  const raw = String(value || '');
  const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(raw);
  if (!match) return null;
  const type = match[1].toLowerCase();
  let buffer;
  try { buffer = Buffer.from(match[2].replace(/\s/g, ''), 'base64'); } catch { return null; }
  if (!buffer.length || buffer.length > 2.5 * 1024 * 1024) return null;
  const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng = buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
  const isWebp = buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  if ((type === 'jpeg' || type === 'jpg') && !isJpeg) return null;
  if (type === 'png' && !isPng) return null;
  if (type === 'webp' && !isWebp) return null;
  const ext = type === 'jpeg' ? 'jpg' : type;
  const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
  return { buffer, ext, mime };
}

function imageBufferDigest(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function createAiImageProof(userId, buffer) {
  const expiresAt = Date.now() + IMAGE_AI_PROOF_TTL_MS;
  const digest = imageBufferDigest(buffer);
  const payload = `${String(userId)}.${expiresAt}.${digest}`;
  const signature = crypto.createHmac('sha256', MAX_TOKEN).update(`image-ai:${IMAGE_AI_VERSION}:${payload}`).digest('hex');
  return `${expiresAt}.${digest}.${signature}`;
}

function verifyAiImageProof(userId, buffer, proof) {
  const match = /^(\d{13})\.([0-9a-f]{64})\.([0-9a-f]{64})$/i.exec(String(proof || '').trim());
  if (!match) return false;
  const expiresAt = Number(match[1]);
  const now = Date.now();
  if (!Number.isFinite(expiresAt) || expiresAt < now || expiresAt > now + IMAGE_AI_PROOF_TTL_MS + 60_000) return false;
  const digest = imageBufferDigest(buffer);
  if (digest !== match[2].toLowerCase()) return false;
  const payload = `${String(userId)}.${expiresAt}.${digest}`;
  const expected = crypto.createHmac('sha256', MAX_TOKEN).update(`image-ai:${IMAGE_AI_VERSION}:${payload}`).digest('hex');
  const actualBuffer = Buffer.from(match[3].toLowerCase(), 'hex');
  const expectedBuffer = Buffer.from(expected, 'hex');
  return actualBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

async function processPrizeImageAi(image, refine = false) {
  let response;
  try {
    response = await fetch(`${IMAGE_AI_URL}/process?refine=${refine ? 1 : 0}`, {
      method: 'POST',
      headers: { 'Content-Type': image.mime, 'Content-Length': String(image.buffer.length) },
      body: image.buffer,
      signal: AbortSignal.timeout(refine ? 90_000 : 45_000)
    });
  } catch (e) {
    const err = new Error('Сервис обработки фото временно недоступен. Попробуйте ещё раз');
    err.statusCode = 503;
    throw err;
  }
  if (!response.ok) {
    let message = 'Не удалось аккуратно выделить приз. Попробуйте другое фото';
    try {
      const text = (await response.text()).slice(0, 1000);
      const parsed = JSON.parse(text);
      if (typeof parsed?.detail === 'string' && parsed.detail.trim()) message = parsed.detail.trim().slice(0, 300);
    } catch {}
    const err = new Error(message);
    err.statusCode = [413, 415, 422].includes(response.status) ? response.status : 503;
    throw err;
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  const isWebp = buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  if (!isWebp || !buffer.length || buffer.length > 2.5 * 1024 * 1024) {
    const err = new Error('Сервис обработки фото вернул некорректный результат');
    err.statusCode = 502;
    throw err;
  }
  return { buffer, ext: 'webp', mime: 'image/webp' };
}

function savePrizeImage(giveawayId, image) {
  const filename = `${Number(giveawayId)}.${image.ext}`;
  const finalPath = path.join(PRIZE_IMAGE_DIR, filename);
  const tmpPath = path.join(PRIZE_IMAGE_DIR, `.${Number(giveawayId)}-${crypto.randomBytes(6).toString('hex')}.tmp`);
  fs.writeFileSync(tmpPath, image.buffer, { mode: 0o640 });
  fs.renameSync(tmpPath, finalPath);
  return { filename, mime: image.mime, publicUrl: `/api/giveaways/${Number(giveawayId)}/image` };
}

function removePrizeImage(filename) {
  const safe = path.basename(String(filename || ''));
  if (!safe || safe !== String(filename || '')) return;
  try { fs.unlinkSync(path.join(PRIZE_IMAGE_DIR, safe)); } catch (e) { if (e?.code !== 'ENOENT') console.error('Image cleanup:', e.message); }
}

function cleanupOrphanPrizeImages() {
  try {
    const referenced = new Set(db.prepare("SELECT image_path FROM giveaways WHERE image_path IS NOT NULL AND image_path<>''").all().map(x => String(x.image_path)));
    for (const entry of fs.readdirSync(PRIZE_IMAGE_DIR, { withFileTypes: true })) {
      if (!entry.isFile() || !/^\d+\.(?:jpg|png|webp)$/i.test(entry.name)) continue;
      if (!referenced.has(entry.name)) removePrizeImage(entry.name);
    }
  } catch (e) { console.error('Orphan image cleanup:', e.message); }
}
setTimeout(cleanupOrphanPrizeImages, 2000).unref();
setInterval(cleanupOrphanPrizeImages, 6 * 60 * 60 * 1000).unref();

const MSK_OFFSET_MINUTES = 180;

function normalizeRussianTimezoneOffset() {
  return MSK_OFFSET_MINUTES;
}

function parseLocalEnd(date, time, offsetMinutes) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(time || ''))) return NaN;
  const [y, m, d] = String(date).split('-').map(Number);
  const [hh, mm] = String(time).split(':').map(Number);
  const utc = Date.UTC(y, m - 1, d, hh, mm) - Number(offsetMinutes || 0) * 60000;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return NaN;
  return utc;
}

function giveawayExpired(g) {
  if (!g?.end_date || !g?.end_time) return false;
  const end = parseLocalEnd(g.end_date, g.end_time, MSK_OFFSET_MINUTES);
  return Number.isFinite(end) && Date.now() >= end;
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
    const count = db.prepare('SELECT COALESCE((SELECT participant_count FROM rg_participant_counts WHERE giveaway_id=?),0) count').get(Number(giveawayId)).count;
    recordGiveawayEvent(Number(giveawayId), 'participant_joined', String(userId), { participant_count: Number(count || 0) });
    promotions.onJoin(Number(giveawayId),String(userId));
    return { ok: true, count: Number(count || 0) };
  });
  return tx.immediate();
}

function publicReadyGiveaway(row) {
  if (!row) return false;
  const winners = Number(row.winners_count);
  return !!String(row.title || '').trim() &&
    !!String(row.description || '').trim() &&
    !!String(row.prize || '').trim() &&
    !!String(row.end_date || '').trim() &&
    !!String(row.end_time || '').trim() &&
    !!String(row.image_url || '').trim() &&
    !!String(row.image_path ?? row._image_path ?? '').trim() &&
    ['image/jpeg','image/png','image/webp'].includes(String(row.image_mime ?? row._image_mime ?? '')) &&
    !!String(row.organizer_id ?? row._organizer_id ?? '').trim() &&
    Number.isFinite(Number(row.channel_chat_id ?? row._channel_chat_id)) &&
    !!String(row.channel_url || '').trim() &&
    Number.isInteger(winners) && winners >= 1 && winners <= 100 &&
    Number(row.timezone_offset ?? row._timezone_offset ?? 180) === MSK_OFFSET_MINUTES &&
    ['auto','manual'].includes(String(row.winner_mode || '')) &&
    !!normalizeDeliveryType(row.delivery_type);
}

const PUBLIC_GIVEAWAY_SQL = `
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

const prizeGrowthPreview=createPrizeGrowthPreview(db,PUBLIC_GIVEAWAY_SQL);

function decoratePublicGiveaway(row) {
  if (!row) return row;
  row.timezone_offset = MSK_OFFSET_MINUTES;
  row.ended = String(row.status) === 'active' && giveawayExpired(row);
  const publicImage = String(row.image_url || '').trim();
  const localPrizeImage = /^\/api\/giveaways\/\d+\/image$/.test(publicImage);
  if (publicImage && !localPrizeImage && !/^https?:\/\//i.test(publicImage) && !/^data:image\/(?:jpeg|jpg|png|webp);base64,/i.test(publicImage)) {
    row.image_url = '';
  }
  delete row._timezone_offset;
  return row;
}

function dailyHotGiveawayId() {
  const candidates = db.prepare(`SELECT g.id,g.status,g.end_date,g.end_time,g.timezone_offset AS _timezone_offset FROM giveaways g WHERE (${PUBLIC_GIVEAWAY_SQL}) AND g.status='active' ORDER BY g.id ASC`).all().filter(row => !giveawayExpired(row));
  if (!candidates.length) return 0;
  const mskDay = new Date(Date.now() + MSK_OFFSET_MINUTES * 60000).toISOString().slice(0, 10);
  let hash = 2166136261;
  for (const ch of mskDay) {
    hash ^= ch.charCodeAt(0);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return Number(candidates[hash % candidates.length].id || 0);
}

function publicGiveawayResults(giveawayId) {
  const winners = db.prepare(`SELECT COALESCE(NULLIF(w.winner_name,''),u.first_name) first_name,COALESCE(NULLIF(w.winner_profile_url,''),u.max_profile_url) max_profile_url FROM giveaway_winners w LEFT JOIN users u ON u.max_user_id=w.user_id WHERE w.giveaway_id=? ORDER BY w.id`).all(Number(giveawayId)).map((x, i) => {
    const profile = normalizeMaxProfileUrl(x.max_profile_url);
    return { place: i + 1, name: String(x.first_name || 'Победитель').slice(0, 100), profile_url: profile && profile !== null ? profile : '' };
  });
  const draw = db.prepare('SELECT draw_uuid,participants_count,participants_hash,eligible_participants_count,ineligible_participants_count,eligible_participants_hash,eligibility_verified,draw_seed_reveal,draw_commitment,draw_randomness_hash,draw_material_hash,algorithm,protocol_version,drawn_at,bonus_weights_hash,total_ticket_count,eligible_ticket_count FROM giveaway_draws WHERE giveaway_id=? ORDER BY id DESC LIMIT 1').get(Number(giveawayId));
  return {
    winners,
    audit: draw ? { draw_uuid: draw.draw_uuid, participants_count: draw.participants_count, participants_hash: draw.participants_hash || '', eligible_participants_count: draw.eligible_participants_count, ineligible_participants_count: draw.ineligible_participants_count, eligible_participants_hash: draw.eligible_participants_hash || '', eligibility_verified: Number(draw.eligibility_verified || 0) === 1, protocol_version: Number(draw.protocol_version || 1), algorithm: draw.algorithm || '', draw_commitment: draw.draw_commitment || '', draw_seed_reveal: draw.draw_seed_reveal || '', draw_randomness_hash: draw.draw_randomness_hash || '', draw_material_hash: draw.draw_material_hash || '', drawn_at: draw.drawn_at, bonus_weights_hash:draw.bonus_weights_hash||'',total_ticket_count:draw.total_ticket_count||0,eligible_ticket_count:draw.eligible_ticket_count||0 } : null
  };
}

function hashSessionToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function hashAdminLoginCode(code) {
  return crypto.createHmac('sha256', MAX_TOKEN).update(`admin-login:${String(code || '')}`).digest('hex');
}

let lastSessionCleanup=0;
function cleanSessions() {
  const now = Date.now();
  if(now-lastSessionCleanup<60000&&now>=lastSessionCleanup)return;
  lastSessionCleanup=now;
  for (const [token, session] of sessions) if (session.expiresAt <= now) sessions.delete(token);
  for (const [token, item] of chatStreamTokens) if (item.expiresAt <= now) chatStreamTokens.delete(token);
  for (const store of [maxAuthAttempts, maxAuthGlobalAttempts, adminCodeAttempts, adminGlobalAttempts, chatMessageAttempts, giveawayCreateAttempts, joinAttempts, drawAttempts, channelRefreshAttempts, channelStatusAttempts, channelListAttempts, feedbackAttempts, chatStreamTokenAttempts, imageAiAttempts, imageAiGlobalAttempts, bonusInviteAttempts]) {
    for (const [key, row] of store) if (!row || row.resetAt <= now) store.delete(key);
  }
  db.prepare('DELETE FROM web_sessions WHERE expires_at<=?').run(now);
  db.prepare('DELETE FROM admin_login_codes WHERE used=1 OR expires_at<?').run(Math.floor(now / 1000));
}
setInterval(cleanSessions, 15 * 60 * 1000).unref();

function issueSession(userId, isAdmin = false) {
  cleanSessions();
  const token = crypto.randomBytes(32).toString('hex');
  const ttl = isAdmin ? ADMIN_SESSION_TTL_MS : SESSION_TTL_MS;
  const session = { userId: String(userId), isAdmin: !!isAdmin, expiresAt: Date.now() + ttl };
  sessions.set(token, session);
  db.prepare('INSERT INTO web_sessions(token_hash,user_id,is_admin,expires_at) VALUES(?,?,?,?)').run(hashSessionToken(token), session.userId, session.isAdmin ? 1 : 0, session.expiresAt);
  db.prepare(`DELETE FROM web_sessions WHERE user_id=? AND token_hash NOT IN (
    SELECT token_hash FROM web_sessions WHERE user_id=? ORDER BY expires_at DESC LIMIT 5
  )`).run(session.userId, session.userId);
  const validHashes = new Set(db.prepare('SELECT token_hash FROM web_sessions WHERE user_id=?').all(session.userId).map(x => String(x.token_hash)));
  for (const [cachedToken, cachedSession] of sessions) {
    if (cachedSession.userId === session.userId && !validHashes.has(hashSessionToken(cachedToken))) sessions.delete(cachedToken);
  }
  return { token, expiresAt: session.expiresAt };
}

function issueChatStreamToken(session, giveawayId, threadUserId) {
  cleanSessions();
  const uid = String(session?.userId || '');
  const gid = Number(giveawayId);
  const tid = String(threadUserId || '');
  for (const [token, item] of chatStreamTokens) {
    if (item.userId === uid && item.giveawayId === gid && item.threadUserId === tid) chatStreamTokens.delete(token);
  }
  const outstanding = [...chatStreamTokens.values()].filter(item => item.userId === uid&&item.expiresAt>Date.now()).length;
  if (outstanding >= 5) throw new Error('too_many_stream_tokens');
  const token = crypto.randomBytes(24).toString('hex');
  const item = { userId: uid, isAdmin: isAdminSession(session), giveawayId: gid, threadUserId: tid, expiresAt: Date.now() + 2 * 60 * 1000 };
  chatStreamTokens.set(token, item);
  return { token, expiresAt: item.expiresAt };
}

function readSession(req) {
  cleanSessions();
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  let session = sessions.get(token);
  const tokenHash = hashSessionToken(token);
  if (session && session.expiresAt > Date.now()) {
    const stillValid = db.prepare('SELECT 1 ok FROM web_sessions WHERE token_hash=? AND expires_at>?').get(tokenHash, Date.now());
    if (stillValid?.ok === 1) return session;
    sessions.delete(token);
  } else {
    sessions.delete(token);
  }
  const row = db.prepare('SELECT user_id,is_admin,expires_at FROM web_sessions WHERE token_hash=?').get(tokenHash);
  if (!row || Number(row.expires_at) <= Date.now()) {
    if (row) db.prepare('DELETE FROM web_sessions WHERE token_hash=?').run(tokenHash);
    return null;
  }
  session = { userId: String(row.user_id), isAdmin: !!row.is_admin, expiresAt: Number(row.expires_at) };
  sessions.set(token, session);
  return session;
}

function requireUser(req, res) {
  const session = readSession(req);
  if (!session) {
    res.status(401).json({ error: 'Откройте RandGoRus через MAX и войдите заново' });
    return null;
  }
  return session;
}

function isAdminSession(session) {
  return !!session && session.isAdmin === true && session.userId === ADMIN_ID;
}

function requireAdmin(req, res) {
  const session = requireUser(req, res);
  if (!session) return null;
  if (!isAdminSession(session)) {
    res.status(403).json({ error: 'Доступ запрещён' });
    return null;
  }
  return session;
}

function requireRight(req,res,...rights){
 const actor=requireUser(req,res);if(!actor)return null;
 if(isAdminSession(actor)|| (actor.userId!==ADMIN_ID && rights.some(r=>moderators.has(actor.userId,r))))return actor;
 res.status(403).json({error:'Недостаточно полномочий'});return null;
}

function hasLegalAcceptance(userId, documentKey, version = LEGAL_VERSION) {
  return !!db.prepare('SELECT 1 ok FROM legal_acceptances WHERE user_id=? AND document_key=? AND document_version=?').get(String(userId), String(documentKey), String(version))?.ok;
}

function readLegalProfile() {
  const row = db.prepare(`SELECT owner_name,inn,tax_status,support_email,legal_email,postal_address,hosting_provider,hosting_country,updated_at FROM legal_profile WHERE id=1`).get() || {};
  return {
    owner_name: String(row.owner_name || ''),
    inn: String(row.inn || ''),
    tax_status: String(row.tax_status || ''),
    support_email: String(row.support_email || ''),
    legal_email: String(row.legal_email || ''),
    postal_address: String(row.postal_address || ''),
    hosting_provider: String(row.hosting_provider || ''),
    hosting_country: String(row.hosting_country || ''),
    updated_at: String(row.updated_at || '')
  };
}

app.get('/api/legal/public-profile', (req, res) => {
  res.json(readLegalProfile());
});

app.get('/api/admin/legal-profile', (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json(readLegalProfile());
});

app.post('/api/admin/legal-profile', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const clean = (value, max = 500) => String(value ?? '').trim().slice(0, max);
  const ownerName = clean(req.body?.owner_name, 200);
  const inn = clean(req.body?.inn, 20).replace(/\s+/g, '');
  const taxStatus = clean(req.body?.tax_status, 200);
  const supportEmail = clean(req.body?.support_email, 254);
  const legalEmail = clean(req.body?.legal_email, 254);
  const postalAddress = clean(req.body?.postal_address, 500);
  const hostingProvider = clean(req.body?.hosting_provider, 200);
  const hostingCountry = clean(req.body?.hosting_country, 200);
  const emailOk = value => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  if (!ownerName) return res.status(400).json({ error: 'Укажите ФИО или наименование владельца' });
  if (inn && !/^(\d{10}|\d{12})$/.test(inn)) return res.status(400).json({ error: 'ИНН должен содержать 10 или 12 цифр' });
  if (!emailOk(supportEmail) || !emailOk(legalEmail)) return res.status(400).json({ error: 'Проверьте адрес электронной почты' });
  db.prepare(`INSERT INTO legal_profile(id,owner_name,inn,tax_status,support_email,legal_email,postal_address,hosting_provider,hosting_country,updated_at)
    VALUES(1,?,?,?,?,?,?,?,?,datetime('now'))
    ON CONFLICT(id) DO UPDATE SET owner_name=excluded.owner_name,inn=excluded.inn,tax_status=excluded.tax_status,support_email=excluded.support_email,legal_email=excluded.legal_email,postal_address=excluded.postal_address,hosting_provider=excluded.hosting_provider,hosting_country=excluded.hosting_country,updated_at=datetime('now')`)
    .run(ownerName, inn, taxStatus, supportEmail, legalEmail, postalAddress, hostingProvider, hostingCountry);
  res.json({ ok: true, profile: readLegalProfile() });
});

app.get('/api/legal/status', (req, res) => {
  const session = requireUser(req, res);
  if (!session) return;
  const rows = db.prepare('SELECT document_key,accepted_at FROM legal_acceptances WHERE user_id=? AND document_version=?').all(session.userId, LEGAL_VERSION);
  const accepted = {};
  for (const row of rows) accepted[String(row.document_key)] = String(row.accepted_at || '');
  res.json({ version: LEGAL_VERSION, accepted });
});

app.post('/api/legal/accept', (req, res) => {
  const session = requireUser(req, res);
  if (!session) return;
  const version = String(req.body?.version || '');
  const documents = Array.isArray(req.body?.documents) ? [...new Set(req.body.documents.map(x => String(x)))] : [];
  if (version !== LEGAL_VERSION) return res.status(409).json({ error: 'Версия документов изменилась. Обновите страницу' });
  if (!documents.length || documents.length > LEGAL_DOCUMENT_KEYS.size || documents.some(key => !LEGAL_DOCUMENT_KEYS.has(key))) {
    return res.status(400).json({ error: 'Некорректный список документов' });
  }
  const insert = db.prepare('INSERT OR IGNORE INTO legal_acceptances(user_id,document_key,document_version) VALUES(?,?,?)');
  const tx = db.transaction(() => {
    for (const key of documents) insert.run(session.userId, key, LEGAL_VERSION);
  });
  tx();
  const rows = db.prepare('SELECT document_key,accepted_at FROM legal_acceptances WHERE user_id=? AND document_version=?').all(session.userId, LEGAL_VERSION);
  const accepted = {};
  for (const row of rows) accepted[String(row.document_key)] = String(row.accepted_at || '');
  res.json({ ok: true, version: LEGAL_VERSION, accepted });
});

function validateMaxInitData(initData) {
  if (!MAX_TOKEN) throw new Error('MAX_TOKEN не настроен');
  const raw = String(initData || '');
  if (!raw) throw new Error('Нет данных MAX');
  const params = new URLSearchParams(raw);
  const hashes = params.getAll('hash');
  if (hashes.length !== 1) throw new Error('Некорректная подпись MAX');
  const providedHash = hashes[0];
  if(!/^[a-fA-F0-9]{64}$/.test(providedHash))throw Error('Некорректная подпись MAX');
  const keys=new Set();
  for(const key of params.keys()){if(keys.has(key))throw Error('Повторяющийся параметр MAX');keys.add(key);}

  const entries = [];
  for (const [key, value] of params.entries()) if (key !== 'hash') entries.push([key, value]);
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  const launchParams = entries.map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(MAX_TOKEN).digest();
  const calculated = crypto.createHmac('sha256', secret).update(launchParams).digest('hex');
  const a = Buffer.from(calculated, 'hex');
  const b = Buffer.from(providedHash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new Error('Подпись MAX не прошла проверку');
  const rawDate=params.get('auth_date')||'';
  if(!/^\d{1,12}$/.test(rawDate))throw Error('Некорректное время входа MAX');
  const authDate=Number(rawDate);
  const now = Math.floor(Date.now() / 1000);
  if (!authDate || authDate > now + 300 || now - authDate > MAX_INIT_AGE_SEC) throw new Error('Сессия MAX устарела. Откройте приложение заново');
  let user;
  try { user = JSON.parse(params.get('user') || '{}'); } catch { throw new Error('Некорректные данные пользователя MAX'); }
  const id = String(user?.id ?? user?.user_id ?? '');
  if (!/^[1-9]\d{0,15}$/.test(id)||!Number.isSafeInteger(Number(id))) throw new Error('Не удалось определить пользователя MAX');
  return { id, firstName: String(user?.first_name || user?.name || ''), avatarUrl: extractMaxAvatarUrl(user), raw: user };
}

async function maxApi(pathname, options = {}) {
  const testMethod = String(options.method || 'GET').toUpperCase();
  if (testMethod !== 'GET') {
    const allowed = testMethod === 'POST'
      && pathname === '/messages'
      && !!TEST_CHANNEL_ID && String(options.query?.chat_id) === TEST_CHANNEL_ID
      && Object.keys(options.query || {}).length === 1;
    if (!allowed) throw new Error('Внешнее действие запрещено в тестовой версии');
  }
  if (!MAX_TOKEN) throw new Error('MAX API не настроен');
  const url = new URL(pathname.replace(/^\//, ''), `${MAX_API}/`);
  if (options.query) for (const [key, value] of Object.entries(options.query)) if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  const init = { method: options.method || 'GET', headers: { Authorization: MAX_TOKEN }, signal: AbortSignal.timeout(10_000) };
  if (options.body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  const response = await fetch(url, init);
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  if (!response.ok) {
    const error = new Error(data?.message || data?.error || `MAX API ${response.status}`);
    error.status = response.status;
    error.code = data?.code || '';
    throw error;
  }
  return data;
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
  } catch (e) { console.error('metric:', e.message); return false; }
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
    unique_views: Number(views.u || 0),
    join_clicks: Number(joinClicks.c || 0),
    unique_join_clicks: Number(joinClicks.u || 0),
    successful_joins: Number(joins.c || 0),
    unique_successful_joins: Number(joins.u || 0),
    participants: Number(participants || 0),
    winners: Number(winners || 0),
    reports: Number(reports || 0),
    messages: Number(messages || 0)
  };
}

function cleanForMessage(value, max = 1000) {
  return String(value || '').replace(/[<>]/g, '').trim().slice(0, max);
}

function saveGiveawayReport(giveawayId, userId, reasonText) {
  const gid = Number(giveawayId), uid = String(userId || ''), text = cleanForMessage(reasonText || 'Жалоба без уточнения', 1000);
  if (!Number.isInteger(gid) || gid <= 0 || !/^\d+$/.test(uid)) return { ok: false, message: 'Не удалось сохранить жалобу' };
  const g = db.prepare('SELECT id,title,status,organizer_id FROM giveaways WHERE id=?').get(gid);
  if (!g || !['active','finished','completed'].includes(String(g.status))) return { ok: false, message: 'Розыгрыш недоступен для жалобы' };
  if (String(g.organizer_id || '') === uid) return { ok: false, message: 'Организатор не может жаловаться на свой розыгрыш' };
  const duplicate = db.prepare("SELECT 1 FROM giveaway_reports WHERE giveaway_id=? AND user_id=? AND created_at>=datetime('now','-1 day') LIMIT 1").get(gid, uid);
  if (duplicate) return { ok: true, duplicate: true, message: 'Ваша жалоба уже принята' };
  const r = db.prepare("INSERT INTO giveaway_reports(giveaway_id,user_id,reason_code,reason_text,status) VALUES(?,?,?,?,'new')").run(gid, uid, 'web', text);
  recordGiveawayMetric(gid, 'report', uid);
  recordGiveawayEvent(gid, 'reported', uid, { source: 'mini_app', reason_text: text });
  enqueueNotification('report:web:' + gid + ':' + Number(r.lastInsertRowid), ADMIN_ID, '⚠️ ЖАЛОБА НА РОЗЫГРЫШ\n\nID: ' + gid + '\n🎁 ' + cleanForMessage(g.title, 200) + '\n👤 Пользователь: ' + uid + '\nПричина: ' + text, 'plain');
  return { ok: true, message: 'Жалоба принята. Модератор проверит розыгрыш' };
}

async function publishGiveawayToMainChannelWeb(giveawayId) {
  const gid = Number(giveawayId);
  const g = db.prepare('SELECT * FROM giveaways WHERE id=?').get(gid);
  if (!g || g.status !== 'active' || !publicReadyGiveaway(g)) return { ok: false, skipped: true, message: 'Розыгрыш не готов к публикации в канал' };
  if (String(g.main_channel_published_at || '').trim()) return { ok: true, skipped: true, message: 'Уже опубликовано в канале' };
  const channel = db.prepare("SELECT * FROM channels WHERE chat_id=? AND active=1 AND is_channel=1 AND bot_is_admin=1 ORDER BY updated_at DESC LIMIT 1").get(TEST_CHANNEL_ID ? Number(TEST_CHANNEL_ID) : 0);
  if (!channel) return { ok: false, message: 'Главный канал RandGoRus не подключён или бот не администратор' };
  const text = '🎁 <b>НОВЫЙ РОЗЫГРЫШ В RANDGORUS</b>\n\n🎁 <b>' + cleanForMessage(g.title, 200) + '</b>\n🏆 Приз: ' + cleanForMessage(g.prize, 200) + '\n👥 Победителей: ' + Number(g.winners_count || 1) + '\n📅 Окончание: ' + cleanForMessage(g.end_date, 20) + ' ' + cleanForMessage(g.end_time, 10) + ' (МСК)\n\n📋 Условия:\n' + cleanForMessage(g.description, 600) + '\n\nНажмите кнопку ниже, чтобы открыть RandGoRus и участвовать.\n\n⚠️ Нажимая «Участвовать», вы соглашаетесь с Политикой конфиденциальности RandGoRus и передачей публичных данных вашего профиля организатору розыгрыша.';
  const data = await maxApi('/messages', { method: 'POST', query: { chat_id: Number(channel.chat_id) }, body: { text, format: 'html', attachments: [{ type: 'inline_keyboard', payload: { buttons: [[{ type: 'open_app', text: '🎁 Открыть RandGoRus', web_app: BOT_NAME }]] } }] } });
  const messageId = String(data?.message?.body?.mid || data?.message?.mid || data?.message?.id || '');
  db.prepare("UPDATE giveaways SET main_channel_published_at=datetime('now'),main_channel_message_id=? WHERE id=? AND COALESCE(main_channel_published_at,'')=''").run(messageId, gid);
  recordGiveawayMetric(gid, 'main_channel_publish', ADMIN_ID);
  recordGiveawayEvent(gid, 'published_to_main_channel', ADMIN_ID, { source: 'web_admin', channel_chat_id: Number(channel.chat_id), channel_link: String(channel.link||''), message_id: messageId });
  return { ok: true, message: 'Опубликовано в канале RandGoRus' };
}

async function verifyChannelMember(chatId, userId) {
  try {
    const data = await maxApi(`/chats/${Number(chatId)}/members`, { query: { user_ids: Number(userId), count: 1 } });
    return confirmedMemberIds(data,[String(userId)]).has(String(userId));
  } catch (e) {
    console.error('Subscription check error:', e.message);
    throw new Error('Не удалось проверить подписку на канал. Попробуйте ещё раз');
  }
}

async function inspectChannelBinding(chatId, ownerId, expectedUrl = '', existingGiveaway = false) {
  if (!existingGiveaway && rgBlocked(ownerId,chatId)) return {status:'blocked',connected:false,chat_id:Number(chatId)};
  const id = Number(chatId);
  if (!validMaxId(id) || !validMaxId(ownerId,true)) return { status: 'invalid', connected: false, chat_id: id };
  try {
    const chat = await maxApi(`/chats/${id}`);
    if (String(chat?.type || '').toLowerCase() !== 'channel') {
      return { status: 'not_channel', connected: false, chat_id: id, title: String(chat?.title || '') };
    }
    if (chat?.owner_id != null && String(chat.owner_id) !== String(ownerId)) {
      return { status: 'wrong_owner', connected: false, chat_id: id, title: String(chat?.title || '') };
    }
    const liveLink = String(chat?.link || '').trim();
    if (expectedUrl && liveLink && normalizeMaxLink(liveLink) !== normalizeMaxLink(expectedUrl)) {
      return { status: 'link_mismatch', connected: false, chat_id: id, title: String(chat?.title || ''), link: liveLink };
    }

    let membership;
    try {
      membership = await maxApi(`/chats/${id}/members/me`);
    } catch (e) {
      if ([401, 403, 404].includes(Number(e?.status))) {
        db.prepare("UPDATE channels SET bot_is_admin=0,active=0,updated_at=datetime('now') WHERE chat_id=?").run(id);
        return { status: 'not_added', connected: false, chat_id: id, title: String(chat?.title || ''), link: liveLink || String(expectedUrl || '') };
      }
      console.error('Channel membership check:', e.message);
      return { status: 'temporary_error', connected: false, chat_id: id, title: String(chat?.title || ''), link: liveLink || String(expectedUrl || '') };
    }

    const isAdmin = !!membership?.is_admin || !!membership?.is_owner;
    if (isAdmin) {
      if(!await confirmedChannelOwner({members:(cid,uid)=>maxApi(`/chats/${cid}/members`,{query:{user_ids:String(uid),count:1}})},id,chat,ownerId))return {status:'wrong_owner',connected:false,chat_id:id};
    }

    if(!existingGiveaway&&rgBlocked(ownerId,id))return {status:'blocked',connected:false,chat_id:id};
    const normalized = normalizeMaxLink(liveLink || expectedUrl);
    db.prepare(`UPDATE channels SET owner_user_id=?,title=?,link=?,normalized_link=?,is_channel=1,bot_is_admin=?,active=1,updated_at=datetime('now') WHERE chat_id=?`).run(String(ownerId), String(chat?.title || ''), liveLink || String(expectedUrl || ''), normalized, isAdmin ? 1 : 0, id);
    return {
      status: isAdmin ? 'connected' : 'added_not_admin',
      connected: isAdmin,
      chat_id: id,
      title: String(chat?.title || ''),
      link: liveLink || String(expectedUrl || ''),
      bot_is_admin: isAdmin ? 1 : 0
    };
  } catch (e) {
    if ([401, 403, 404].includes(Number(e?.status))) {
      db.prepare("UPDATE channels SET bot_is_admin=0,active=0,updated_at=datetime('now') WHERE chat_id=?").run(id);
      return { status: 'not_added', connected: false, chat_id: id };
    }
    console.error('Channel binding check:', e.message);
    return { status: 'temporary_error', connected: false, chat_id: id };
  }
}

async function verifyChannelBinding(chatId, ownerId, expectedUrl = '') {
  const result = await inspectChannelBinding(chatId, ownerId, expectedUrl, true);
  if (!result.connected) return null;
  return db.prepare('SELECT * FROM channels WHERE chat_id=?').get(Number(chatId)) || null;
}

async function discoverChannelsForOwner(ownerId) {
  const rows = db.prepare('SELECT chat_id,link FROM channels WHERE owner_user_id=?').all(String(ownerId));
  let discovered=0;
  for (const row of rows) {
    const state=await inspectChannelBinding(row.chat_id,ownerId,row.link);
    if (['connected','added_not_admin'].includes(state.status)) discovered++;
  }
  return {discovered,error:''};
}

function rgBlocked(owner,chat){return !!db.prepare("SELECT 1 FROM rg_blocks WHERE platform='MAX' AND revoked_at IS NULL AND ((kind='organizer' AND target_id=?) OR (kind='channel' AND target_id=?)) LIMIT 1").get(String(owner),String(chat));}

async function connectedChannelFor(ownerId, channelUrl) {
  if (rgBlocked(ownerId,'')) return null;
  const normalized = normalizeMaxLink(channelUrl);
  if (!normalized) return null;
  await discoverChannelsForOwner(ownerId);
  let row = db.prepare('SELECT * FROM channels WHERE owner_user_id=? AND normalized_link=? AND active=1 ORDER BY updated_at DESC LIMIT 1').get(String(ownerId), normalized);
  if (!row) {
    const rows = db.prepare('SELECT * FROM channels WHERE owner_user_id=? AND active=1 ORDER BY updated_at DESC').all(String(ownerId));
    row = rows.find(x => normalizeMaxLink(x.link) === normalized) || null;
  }
  if (!row || rgBlocked(ownerId,row.chat_id)) return null;
  const verified = await verifyChannelBinding(row.chat_id, ownerId, channelUrl);
  return rgBlocked(ownerId,row.chat_id) ? null : verified;
}

function participantsFor(giveawayId) {
  return db.prepare('SELECT user_id FROM giveaway_participants WHERE giveaway_id=? ORDER BY user_id').all(giveawayId).map(x => String(x.user_id));
}

function requiredChannelApi(g){
  return {verifyBinding:async c=>!!await verifyChannelBinding(c.chat_id,g.organizer_id,c.link),isMember:(c,uid)=>verifyChannelMember(c.chat_id,uid),members:(c,batch)=>maxApi(`/chats/${c.chat_id}/members`,{query:{user_ids:batch.join(','),count:batch.length}})};
}
async function eligibleParticipantsAtDraw(giveaway) {
  const participants=participantsFor(giveaway.id);
  try{return await requiredChannelRuntime.eligible(giveaway,participants,requiredChannelApi(giveaway));}
  catch(e){console.error('Draw subscription verification:',e.message);throw Error('MAX временно не подтвердил подписки участников. Жеребьёвка отложена');}
}

async function drawGiveaway(giveawayId, mode = 'admin') {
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
    const ins = db.prepare('INSERT OR IGNORE INTO giveaway_winners(giveaway_id,user_id,winner_name,winner_profile_url) VALUES(?,?,?,?)');
    for (const userId of winners) {
      const user = db.prepare('SELECT first_name,max_profile_url FROM users WHERE max_user_id=?').get(String(userId));
      const profile = normalizeMaxProfileUrl(user?.max_profile_url || '');
      ins.run(id, userId, String(user?.first_name || 'Победитель').slice(0, 100), profile === null ? '' : profile);
    }
    db.prepare('INSERT INTO giveaway_draws(giveaway_id,draw_uuid,mode,participants_count,participants_hash,eligible_participants_count,ineligible_participants_count,eligible_participants_hash,eligibility_verified,draw_seed_reveal,draw_commitment,draw_randomness_hash,draw_material_hash,algorithm,protocol_version,winners_json,bonus_weights_json,bonus_weights_hash,total_ticket_count,eligible_ticket_count) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, drawUuid, String(mode), participants.length, participantsHash, eligible.length, ineligible.length, eligibleHash, 1, outcome.seedReveal, outcome.commitment, outcome.randomnessHash, outcome.materialHash, outcome.algorithm, outcome.protocolVersion, JSON.stringify(winners),outcome.weightsJson||'[]',outcome.weightsHash||'',outcome.totalTickets||0,outcome.eligibleTickets||0);
    recordGiveawayEvent(id, 'draw_completed', String(mode), { draw_uuid: drawUuid, participants: participants.length, eligible: eligible.length, ineligible: ineligible.length, winners: winners.length, protocol_version: outcome.protocolVersion, algorithm: outcome.algorithm, commitment: outcome.commitment || null });
    queueDrawNotifications(db,enqueueNotification,g,drawUuid,winners,{total:participants.length,eligible:eligible.length,ineligible:ineligible.length});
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
  return { success: true, giveaway: g, winners, participantsCount: participants.length, eligibleParticipantsCount: eligible.length, ineligibleParticipantsCount: ineligible.length, drawUuid: result.drawUuid };
}

app.post('/api/auth/max', (req, res) => {
  const perIp = consumeWindowAttempt(maxAuthAttempts, req.ip, 60, 60 * 1000);
  const globalLimit = consumeWindowAttempt(maxAuthGlobalAttempts, 'global', 3000, 60 * 1000);
  if (!perIp.allowed || !globalLimit.allowed) {
    res.setHeader('Retry-After', String(Math.max(perIp.retryAfter, globalLimit.retryAfter)));
    return res.status(429).json({ error: 'Слишком много попыток входа. Повторите немного позже' });
  }
  const initData = String(req.body?.initData || '');
  if (Buffer.byteLength(initData, 'utf8') > 16 * 1024) return res.status(413).json({ error: 'Данные входа MAX слишком большие' });
  try {
    const user = validateMaxInitData(initData);
    if (user.id !== ADMIN_ID && !moderators.rights(user.id).length) return res.status(403).json({error:'Закрытое тестирование'});
    db.prepare(`INSERT INTO users(max_user_id,first_name,avatar_url) VALUES(?,?,?) ON CONFLICT(max_user_id) DO UPDATE SET first_name=CASE WHEN excluded.first_name<>'' THEN excluded.first_name ELSE users.first_name END,avatar_url=CASE WHEN excluded.avatar_url<>'' THEN excluded.avatar_url ELSE users.avatar_url END`).run(user.id, user.firstName, user.avatarUrl || '');
    const session = issueSession(user.id, user.id === ADMIN_ID);
    res.json({ success: true, token: session.token, expires_at: session.expiresAt, user: { id: user.id, first_name: user.firstName, avatar_url: user.avatarUrl || '' }, is_admin: user.id === ADMIN_ID });
  } catch (e) {
    res.status(401).json({ error: e.message || 'Не удалось подтвердить вход через MAX' });
  }
});

app.get('/api/auth/session', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const u = db.prepare('SELECT max_user_id,first_name,avatar_url FROM users WHERE max_user_id=?').get(s.userId) || { max_user_id: s.userId, avatar_url: '' };
  res.json({ success: true, user: u, is_admin: isAdminSession(s), moderator_permissions: isAdminSession(s)?[]:moderators.rights(s.userId), expires_at: s.expiresAt });
});

app.post('/api/auth/logout', (req, res) => {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (token) {
    db.prepare('DELETE FROM web_sessions WHERE token_hash=?').run(hashSessionToken(token));
    sessions.delete(token);
  }
  res.json({ success: true });
});

app.post('/api/auth/logout-all', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  db.prepare('DELETE FROM web_sessions WHERE user_id=?').run(s.userId);
  for (const [token, cached] of sessions) if (cached.userId === s.userId) sessions.delete(token);
  res.json({ success: true });
});

app.post('/api/image/process', (req, res) => res.status(410).json({ error: 'Обработка фото отключена' }));

app.post('/api/auth/admin-code', (req, res) => {
  const key = String(req.ip || req.socket?.remoteAddress || 'unknown');
  const limit = consumeWindowAttempt(adminCodeAttempts, key, 10, 10 * 60 * 1000);
  const globalLimit = consumeWindowAttempt(adminGlobalAttempts, 'global', 100, 10 * 60 * 1000);
  if (!limit.allowed || !globalLimit.allowed) {
    const retryAfter = Math.max(limit.retryAfter, globalLimit.retryAfter);
    res.setHeader('Retry-After', String(retryAfter));
    return res.status(429).json({ error: 'Слишком много попыток. Попробуйте позже' });
  }
  const code = String(req.body?.code || '').trim();
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Введите 6-значный код' });
  const hash = hashAdminLoginCode(code);
  const now = Math.floor(Date.now() / 1000);
  const claimAdminCode = db.transaction(() => {
    const row = db.prepare('SELECT id FROM admin_login_codes WHERE code_hash=? AND used=0 AND expires_at>=? ORDER BY id DESC LIMIT 1').get(hash, now);
    if (!row) return false;
    const claimed = db.prepare('UPDATE admin_login_codes SET used=1 WHERE id=? AND used=0 AND expires_at>=?').run(row.id, now);
    return claimed.changes === 1;
  });
  if (!claimAdminCode.immediate()) return res.status(401).json({ error: 'Код неверный или уже истёк' });
  adminCodeAttempts.delete(key);
  const session = issueSession(ADMIN_ID, true);
  res.json({ success: true, token: session.token, expires_at: session.expiresAt, user: { id: ADMIN_ID }, is_admin: true });
});

app.get('/api/giveaways', (req, res) => {
  const allowedSorts = new Set(['new','popular','soon','completed']);
  const sortRaw = String(req.query.sort || 'new');
  const sort = allowedSorts.has(sortRaw) ? sortRaw : 'new';
  const query = String(req.query.q || '').trim().slice(0, 100);
  const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '48'), 10) || 48));
  const offset = Math.min(1000000, Math.max(0, Number.parseInt(String(req.query.offset || '0'), 10) || 0));

  let where = `(${PUBLIC_GIVEAWAY_SQL})`, params = [];
  if (query) {
    const escaped = query.toLocaleLowerCase('ru-RU').replace(/[\\%_]/g, m => `\\${m}`);
    const term = `%${escaped}%`;
    where += ` AND (rg_lower(coalesce(g.title,'')) LIKE ? ESCAPE '\\' OR rg_lower(coalesce(g.prize,'')) LIKE ? ESCAPE '\\' OR rg_lower(coalesce(g.description,'')) LIKE ? ESCAPE '\\')`;
    params.push(term, term, term);
  }
  if (sort === 'completed') where += " AND g.status IN ('completed','finished')"; else where += " AND g.status='active'";

  const hotId = 0; // hot contest disabled
  let order = 'g.created_at DESC,g.id DESC';
  if (sort === 'popular') order = 'participants DESC,g.created_at DESC,g.id DESC';
  if (sort === 'soon') order = "CASE WHEN g.end_date IS NULL OR g.end_date='' THEN 1 ELSE 0 END,g.end_date ASC,g.end_time ASC,g.id DESC";
  if (hotId) order = `CASE WHEN g.id=${Number(hotId)} THEN 0 ELSE 1 END,${order}`;

  const sql = `SELECT g.id,g.title,g.description,g.prize,g.start_date,g.end_date,g.end_time,g.winners_count,g.status,g.delivery_type,g.image_url,g.channel_url,g.winner_mode,g.created_at,g.timezone_offset AS _timezone_offset,COALESCE((SELECT participant_count FROM rg_participant_counts WHERE giveaway_id=g.id),0) participants FROM giveaways g WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`;
  const rows = db.prepare(sql).all(...params, limit + 1, offset);
  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();
  res.setHeader('X-RandGoRus-Has-More', hasMore ? '1' : '0');
  res.setHeader('X-RandGoRus-Page-Limit', String(limit));
  res.setHeader('Cache-Control', 'no-store');
  res.json(rows.map(row => {
    const decorated = decoratePublicGiveaway(row);
    decorated.is_hot_day = false;
    return decorated;
  }));
});

app.get('/api/giveaways/:id/image', (req, res) => {
  const id = Number(req.params.id);
  const g = db.prepare('SELECT * FROM giveaways WHERE id=?').get(id);
  if (!g || !g.image_path) return res.status(404).end();
  const s = readSession(req);
  const participant = s ? !!db.prepare('SELECT 1 FROM giveaway_participants WHERE giveaway_id=? AND user_id=?').get(id, s.userId) : false;
  const organizer = !!s && String(g.organizer_id || '') === s.userId;
  const publicVisible = ['active','completed','finished'].includes(String(g.status)) && publicReadyGiveaway(g);
  if (!publicVisible && (!s || (!isAdminSession(s) && !organizer && !participant))) return res.status(404).end();
  const filename = path.basename(String(g.image_path || ''));
  if (!filename || filename !== String(g.image_path || '')) return res.status(404).end();
  const absolute = path.join(PRIZE_IMAGE_DIR, filename);
  if (!fs.existsSync(absolute)) return res.status(404).end();
  res.setHeader('Content-Type', String(g.image_mime || 'application/octet-stream'));
  res.setHeader('Cache-Control', publicVisible ? 'public, max-age=86400, immutable' : 'private, no-store');
  res.sendFile(absolute);
});

app.get('/api/giveaways/:id', (req, res) => {
  const g = db.prepare('SELECT g.id,g.title,g.description,g.prize,g.start_date,g.end_date,g.end_time,g.winners_count,g.status,g.delivery_type,g.image_url,g.channel_url,g.winner_mode,g.created_at,g.timezone_offset AS _timezone_offset,g.organizer_id AS _organizer_id,g.channel_chat_id AS _channel_chat_id,g.image_token AS _image_token,g.image_path AS _image_path,g.image_mime AS _image_mime,g.image_ai_version AS _image_ai_version,g.image_ai_processed_at AS _image_ai_processed_at,g.draw_seed_commitment,g.draw_seed_committed_at,g.draw_protocol_version,COALESCE((SELECT participant_count FROM rg_participant_counts WHERE giveaway_id=g.id),0) participants FROM giveaways g WHERE g.id=?').get(Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'Розыгрыш не найден' });
  const s = readSession(req);
  const participant = s ? !!db.prepare('SELECT 1 FROM giveaway_participants WHERE giveaway_id=? AND user_id=?').get(g.id, s.userId) : false;
  const organizer = !!s && String(g._organizer_id) === s.userId;
  const publicVisible = ['active','completed','finished'].includes(String(g.status)) && publicReadyGiveaway(g);
  if (!publicVisible && (!s || (!isAdminSession(s) && !organizer && !participant))) return res.status(404).json({ error: 'Розыгрыш не найден' });
  if (publicVisible && s?.userId) recordGiveawayMetric(g.id, 'view', s.userId);
  g.is_participant = participant;
  g.is_organizer = organizer;
  g.can_chat = !!s && (isAdminSession(s) || organizer || participant);
  g.bonus_rules=promotions.publicRules(g.id);
  if(participant)Object.assign(g,promotions.ticketInfo(g.id,s.userId)||{});
  if (['completed','finished'].includes(String(g.status))) g.results = publicGiveawayResults(g.id);
  g.required_channels=requiredChannelRuntime.display(g.id);
  delete g._organizer_id;
  delete g._channel_chat_id;
  delete g._image_token;
  delete g._image_path;
  delete g._image_mime;
  delete g._image_ai_version;
  delete g._image_ai_processed_at;
  res.json(decoratePublicGiveaway(g));
});

app.get('/api/stats', (req, res) => {
  const participants = db.prepare(`SELECT COALESCE(SUM(c.participant_count),0) count FROM rg_participant_counts c JOIN giveaways g ON g.id=c.giveaway_id WHERE (${PUBLIC_GIVEAWAY_SQL}) AND g.status IN ('active','completed','finished')`).get().count;
  const growth=prizeGrowthPreview();
  const uniqueParticipants=growth.unique_participants;
  const completed = db.prepare(`SELECT COUNT(*) count FROM giveaways g WHERE (${PUBLIC_GIVEAWAY_SQL}) AND g.status IN ('completed','finished')`).get().count;
  const winners = db.prepare(`SELECT COUNT(*) count FROM giveaway_winners w JOIN giveaways g ON g.id=w.giveaway_id WHERE (${PUBLIC_GIVEAWAY_SQL}) AND g.status IN ('completed','finished')`).get().count;
  res.setHeader('Cache-Control','no-store');
  res.json({participants,unique_participants:uniqueParticipants,completed,winners,growth_preview:growth});
});

app.get('/api/prize-growth',(req,res)=>{
 if(!requireUser(req,res))return;
 res.setHeader('Cache-Control','no-store');res.json(prizeGrowthPreview());
});
app.get('/api/admin/prize-growth',(req,res)=>{
 if(!requireAdmin(req,res))return;
 res.setHeader('Cache-Control','no-store');res.json(prizeGrowthPreview());
});

app.get('/api/feedback/mine', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const rows = db.prepare('SELECT id,category,message,status,admin_reply,created_at,answered_at FROM feedback_messages WHERE user_id=? ORDER BY id DESC LIMIT 20').all(s.userId);
  res.setHeader('Cache-Control', 'no-store');
  res.json(rows);
});

app.post('/api/feedback', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const guard = consumeWindowAttempt(feedbackAttempts, s.userId, 5, 60 * 60 * 1000);
  if (!guard.allowed) return res.status(429).json({ error: 'Слишком много обращений. Попробуйте позже' });
  const categories = new Set(['question','idea','bug','other']);
  const rawCategory = String(req.body?.category || 'other').trim().toLowerCase();
  const category = categories.has(rawCategory) ? rawCategory : 'other';
  const message = String(req.body?.message || '').trim();
  if (message.length < 5) return res.status(400).json({ error: 'Напишите сообщение подробнее' });
  if (message.length > 2000) return res.status(400).json({ error: 'Сообщение слишком длинное' });
  const result = db.prepare("INSERT INTO feedback_messages(user_id,category,message,status) VALUES(?,?,?,'new')").run(s.userId, category, message);
  const id = Number(result.lastInsertRowid);
  enqueueNotification('feedback:' + id + ':admin', ADMIN_ID, '💬 ОБРАТНАЯ СВЯЗЬ\n\nID: ' + id + '\nПользователь: ' + s.userId + '\n\n' + cleanForMessage(message, 1800), 'plain');
  res.json({ success: true, id });
});

app.post('/api/giveaways/:id/join', async (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const giveawayId = Number(req.params.id), userId = s.userId;
  recordGiveawayMetric(giveawayId, 'join_click', userId);
  const joinLimit = consumeWindowAttempt(joinAttempts, userId, 30, 60 * 1000);
  if (!joinLimit.allowed) {
    res.setHeader('Retry-After', String(joinLimit.retryAfter));
    return res.status(429).json({ error: 'Слишком много попыток участия. Подождите немного' });
  }
  const g = db.prepare('SELECT * FROM giveaways WHERE id=?').get(giveawayId);
  if (!g) return res.status(404).json({ error: 'Розыгрыш не найден' });
  if (g.status !== 'active') return res.status(409).json({ error: 'Этот розыгрыш уже недоступен для участия' });
  if (giveawayExpired(g)) return res.status(409).json({ error: 'Время участия в этом розыгрыше уже закончилось' });
  if (String(g.organizer_id || '') === userId) return res.status(409).json({ error: 'Организатор не может участвовать в собственном розыгрыше' });
  if (db.prepare('SELECT 1 FROM giveaway_participants WHERE giveaway_id=? AND user_id=?').get(giveawayId, userId)) return res.status(409).json({ error: 'Вы уже участвуете' });
  if (!publicReadyGiveaway(g)) return res.status(409).json({ error: 'Этот розыгрыш временно недоступен для участия' });
  let verifiedChannels;
  try{
    verifiedChannels=requiredChannelRuntime.fingerprint(g);
    const missing=await requiredChannelRuntime.missing(g,userId,requiredChannelApi(g));
    if(missing.length)return res.status(403).json({error:'Подпишитесь на все обязательные каналы и повторите проверку',subscription_required:true,channel_url:missing[0].link,missing_channels:missing.map(c=>({link:c.link}))});
  }catch(e){return res.status(e.status===409?409:503).json({error:'Не удалось подтвердить все обязательные подписки. Попробуйте позже'});}
  try {
    const joined = addParticipantAtomic(giveawayId, userId,verifiedChannels);
    if (!joined.ok) {
      if (joined.reason === 'not_found') return res.status(404).json({ error: 'Розыгрыш не найден' });
      if (joined.reason === 'expired') return res.status(409).json({ error: 'Время участия в этом розыгрыше уже закончилось' });
      if (joined.reason === 'organizer') return res.status(409).json({ error: 'Организатор не может участвовать в собственном розыгрыше' });
      if (joined.reason === 'duplicate') return res.status(409).json({ error: 'Вы уже участвуете' });
      return res.status(409).json({ error: 'Этот розыгрыш уже недоступен для участия' });
    }
    recordGiveawayMetric(giveawayId, 'join', userId);
    res.json({ success: true, participants: joined.count });
  } catch (e) {
    console.error('Join transaction:', e);
    res.status(500).json({ error: 'Не удалось добавить участие' });
  }
});

app.post('/api/giveaways/:id/report', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const reason = String(req.body?.reason || req.body?.reason_text || '').trim().slice(0, 1000);
  if (!reason) return res.status(400).json({ error: 'Выберите или напишите причину жалобы' });
  const result = saveGiveawayReport(Number(req.params.id), s.userId, reason);
  if (!result.ok) return res.status(400).json({ error: result.message });
  res.json({ success: true, duplicate: !!result.duplicate, message: result.message });
});

app.get('/api/giveaways/:id/stats', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const id = Number(req.params.id);
  const g = db.prepare('SELECT id,title,status,organizer_id,main_channel_published_at,main_channel_message_id,rejection_reason FROM giveaways WHERE id=?').get(id);
  if (!g) return res.status(404).json({ error: 'Розыгрыш не найден' });
  if (!isAdminSession(s) && String(g.organizer_id || '') !== String(s.userId)) return res.status(403).json({ error: 'Статистика доступна только организатору' });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ giveaway: g, stats: giveawayStats(id) });
});

app.post('/api/giveaways', async (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  if (!hasLegalAcceptance(s.userId, 'organizer-terms') || !hasLegalAcceptance(s.userId, 'giveaway-rules')) {
    return res.status(428).json({ error: 'Перед созданием розыгрыша примите актуальные правила и условия для организаторов', legal_version: LEGAL_VERSION });
  }
  const b = req.body || {};
  const extraIds=b.extra_channel_ids===undefined?[]:b.extra_channel_ids;
  if(!Array.isArray(extraIds)||extraIds.length>3||extraIds.some(id=>!Number.isSafeInteger(id)||id===0)||new Set(extraIds).size!==extraIds.length)return res.status(400).json({error:'Некорректные дополнительные каналы'});
  if(extraIds.length&&b.extra_channels_draft_confirmed!==true)return res.status(400).json({error:'Подтвердите сохранение дополнительных каналов без публикации'});
  const createRequestKey = String(b.create_request_key || '').trim().toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(createRequestKey)) return res.status(400).json({ error: 'Некорректный идентификатор запроса создания' });
  const alreadyCreated = db.prepare('SELECT id,status FROM giveaways WHERE organizer_id=? AND create_request_key=? LIMIT 1').get(s.userId, createRequestKey);
  if (alreadyCreated) return res.json({ success: true, id: Number(alreadyCreated.id), status: String(alreadyCreated.status), idempotent: true });
  if(extraIds.length&&!extraChannelDrafts.permit(s.userId))return res.status(403).json({error:'Тестовый лимит на создание не выдан'});
  if(extraIds.length>(extraChannelDrafts.permit(s.userId)?.slot_limit||0))return res.status(409).json({error:'Лимит дополнительных каналов превышен'});
  const paused=maintenance.active('create');if(paused)return res.status(503).json({error:'Создание розыгрышей временно недоступно: '+paused.reason,maintenance:true});
  const title = String(b.title || '').trim(), prize = String(b.prize || '').trim(), description = String(b.description || '').trim();
  if (!title || !prize || !description) return res.status(400).json({ error: 'Заполните название, приз и условия' });
  if (title.length > 200) return res.status(400).json({ error: 'Название: не более 200 символов' });
  if (prize.length > 300) return res.status(400).json({ error: 'Приз: не более 300 символов' });
  if (description.length > 4000) return res.status(400).json({ error: 'Условия: не более 4000 символов' });
  const winners = Number(b.winners_count);
  if (!Number.isInteger(winners) || winners < 1 || winners > 100) return res.status(400).json({ error: 'Количество победителей: от 1 до 100' });
  const endDate = String(b.end_date || ''), endTime = String(b.end_time || '');
  const tz = normalizeRussianTimezoneOffset(b.timezone_offset, 180);
  const endMs = parseLocalEnd(endDate, endTime, tz);
  if (!Number.isFinite(endMs)) return res.status(400).json({ error: 'Укажите корректные дату и время окончания' });
  if (endMs <= Date.now() + 60 * 1000) return res.status(400).json({ error: 'Дата и время окончания должны быть в будущем' });
  const mode = b.winner_mode === 'manual' ? 'manual' : 'auto';
  const delivery = normalizeDeliveryType(b.delivery_type);
  if (!delivery) return res.status(400).json({ error: 'Укажите корректный способ получения приза' });
  const channelUrl = String(b.channel_url || '').trim();
  if (!channelUrl) return res.status(400).json({ error: 'Укажите обязательный канал' });
  if (channelUrl.length > 500) return res.status(400).json({ error: 'Ссылка на канал слишком длинная' });
  const imageUrl = String(b.image_url || '');
  if (!imageUrl) return res.status(400).json({ error: 'Добавьте фотографию приза' });
  if (imageUrl.length > 3_600_000) return res.status(413).json({ error: 'Фото слишком большое. Настройте кадрирование и повторите' });
  const decodedImage = decodeDataImage(imageUrl);
  if (!decodedImage) return res.status(400).json({ error: 'Некорректный или повреждённый файл фотографии' });
  if (!['image/jpeg','image/png','image/webp'].includes(decodedImage.mime)) return res.status(400).json({ error: 'Поддерживаются только JPG, PNG и WebP' });
  const createLimit = consumeWindowAttempt(giveawayCreateAttempts, s.userId, 20, 60 * 60 * 1000);
  if (!createLimit.allowed) {
    res.setHeader('Retry-After', String(createLimit.retryAfter));
    return res.status(429).json({ error: 'Слишком много созданных розыгрышей за короткое время. Попробуйте позже' });
  }
  let channel;
  try { channel = await connectedChannelFor(s.userId, channelUrl); } catch { channel = null; }
  if (!channel) return res.status(400).json({ error: 'Канал не подключён. Добавьте бота RandGoRus в этот канал администратором и повторите' });
  if(extraIds.length)try{extraChannelDrafts.checkCreate(s.userId,extraIds,{chat_id:channel.chat_id,link:channelUrl});}catch(e){return res.status(e.status||400).json({error:e.message});}
  let giveawayId = 0, storedImage = null;
  try {
    db.transaction(()=>{
    const r = db.prepare(`INSERT INTO giveaways(title,description,prize,start_date,end_date,end_time,winners_count,status,delivery_type,image_url,image_token,channel_url,channel_chat_id,organizer_id,winner_mode,timezone_offset,create_request_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      title, description, prize, new Date().toISOString().slice(0, 10), endDate, endTime, winners, 'pending', delivery, '', '', channelUrl, Number(channel.chat_id), s.userId, mode, tz, createRequestKey
    );
    giveawayId = Number(r.lastInsertRowid);
    storedImage = savePrizeImage(giveawayId, decodedImage);
    db.prepare("UPDATE giveaways SET image_url=?,image_path=?,image_mime=?,image_ai_version=?,image_ai_processed_at=datetime('now') WHERE id=?").run(storedImage.publicUrl, storedImage.filename, storedImage.mime, 'manual-crop-v1', giveawayId);
    extraChannelDrafts.attachCreate(giveawayId,s.userId,extraIds);
  recordGiveawayEvent(giveawayId, 'created', s.userId, { source: 'mini_app', status: 'pending', image_version: 'manual-crop-v1' });
  enqueueNotification(`giveaway:${giveawayId}:moderation:new`, ADMIN_ID, `🔔 НОВЫЙ РОЗЫГРЫШ НА МОДЕРАЦИЮ\n\nID: ${giveawayId}\n🎁 ${title}\n🏆 ${prize}\n📅 ${endDate} ${endTime}`, 'plain');

    }).immediate();
  } catch (e) {
    if (!giveawayId) {
      const existing = db.prepare('SELECT id,status FROM giveaways WHERE organizer_id=? AND create_request_key=? LIMIT 1').get(s.userId, createRequestKey);
      if (existing) return res.json({ success: true, id: Number(existing.id), status: String(existing.status), idempotent: true });
    }
    if (storedImage?.filename) removePrizeImage(storedImage.filename);
    // The creation transaction has already rolled back; never delete another request's row.
    if(e.status)return res.status(e.status).json({error:e.message});
    if(String(e.message).includes('RG_BLOCKED'))return res.status(409).json({error:'Организатор или канал ограничен администратором'});
    if(String(e.message).includes('RG_MAINTENANCE_CREATE'))return res.status(503).json({error:'Создание розыгрышей временно недоступно',maintenance:true});
    console.error('Create giveaway image storage:', e);
    return res.status(500).json({ error: 'Не удалось сохранить фотографию розыгрыша' });
  }
  res.json({ success: true, id: giveawayId, status: 'pending' });
});

app.get('/api/me', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const id = s.userId;
  const participations_count = Number(db.prepare(`SELECT COUNT(*) count FROM giveaway_participants p JOIN giveaways g ON g.id=p.giveaway_id WHERE p.user_id=? AND (${PUBLIC_GIVEAWAY_SQL})`).get(id)?.count || 0);
  const wins_count = Number(db.prepare(`SELECT COUNT(*) count FROM giveaway_winners w JOIN giveaways g ON g.id=w.giveaway_id WHERE w.user_id=? AND (${PUBLIC_GIVEAWAY_SQL})`).get(id)?.count || 0);
  const giveaways_count = Number(db.prepare('SELECT COUNT(*) count FROM giveaways WHERE organizer_id=?').get(id)?.count || 0);
  const organizer_active_count = Number(db.prepare("SELECT COUNT(*) count FROM giveaways WHERE organizer_id=? AND status='active'").get(id)?.count || 0);
  const organizer_participants_count = Number(db.prepare(`SELECT COUNT(*) count FROM giveaway_participants p JOIN giveaways g ON g.id=p.giveaway_id WHERE g.organizer_id=?`).get(id)?.count || 0);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ participations_count, wins_count, giveaways_count, organizer_active_count, organizer_participants_count });
});


app.get('/api/me/notifications', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const limit = Math.min(80, Math.max(1, Number(req.query.limit) || 40));
  const offset = Math.max(0, Math.min(1_000_000, Number(req.query.offset) || 0));
  const fetched = db.prepare(`SELECT id,event_key,message,format,status,attempts,last_error,created_at,sent_at,datetime(created_at,'+3 hours') created_at_msk,CASE WHEN sent_at IS NOT NULL AND sent_at<>'' THEN datetime(sent_at,'+3 hours') ELSE '' END sent_at_msk FROM notification_outbox WHERE user_id=? ORDER BY id DESC LIMIT ? OFFSET ?`).all(s.userId, limit + 1, offset);
  const hasMore = fetched.length > limit;
  const rows = fetched.slice(0, limit).map(row => ({
    id: Number(row.id),
    event_key: String(row.event_key || ''),
    message: String(row.message || ''),
    format: String(row.format || 'plain'),
    status: String(row.status || ''),
    attempts: Number(row.attempts || 0),
    last_error: String(row.last_error || ''),
    created_at: String(row.created_at || ''),
    sent_at: row.sent_at ? String(row.sent_at) : '',
    created_at_msk: String(row.created_at_msk || ''),
    sent_at_msk: row.sent_at_msk ? String(row.sent_at_msk) : ''
  }));
  res.setHeader('X-RandGoRus-Has-More', hasMore ? '1' : '0');
  res.setHeader('X-RandGoRus-Next-Offset', String(offset + rows.length));
  res.setHeader('Cache-Control', 'no-store');
  res.json(rows);
});

app.get('/api/me/:kind', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const id = s.userId, k = req.params.kind;
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 24));
  const offset = Math.max(0, Math.min(1_000_000, Number(req.query.offset) || 0));
  const fields = `g.id,g.title,g.description,g.prize,g.start_date,g.end_date,g.end_time,g.winners_count,g.status,g.delivery_type,g.image_url,g.channel_url,g.winner_mode,g.created_at,g.timezone_offset,(SELECT COUNT(*) FROM giveaway_participants pc WHERE pc.giveaway_id=g.id) participants`;
  let sql;
  if (k === 'participations') sql = `SELECT ${fields} FROM giveaways g JOIN giveaway_participants p ON p.giveaway_id=g.id WHERE p.user_id=? AND (${PUBLIC_GIVEAWAY_SQL}) ORDER BY p.created_at DESC,g.id DESC LIMIT ? OFFSET ?`;
  else if (k === 'wins') sql = `SELECT ${fields} FROM giveaways g JOIN giveaway_winners w ON w.giveaway_id=g.id WHERE w.user_id=? AND (${PUBLIC_GIVEAWAY_SQL}) ORDER BY w.selected_at DESC,g.id DESC LIMIT ? OFFSET ?`;
  else if (k === 'giveaways') sql = `SELECT ${fields} FROM giveaways g WHERE g.organizer_id=? ORDER BY g.created_at DESC,g.id DESC LIMIT ? OFFSET ?`;
  else return res.status(404).json({ error: 'Неизвестный раздел' });
  const fetched = db.prepare(sql).all(id, limit + 1, offset);
  const hasMore = fetched.length > limit;
  const rows = fetched.slice(0, limit);
  if(k==='participations')for(const row of rows)Object.assign(row,promotions.ticketInfo(row.id,id)||{});
  if (k === 'giveaways') {
    for (const row of rows) row.can_draw = row.status === 'active' && row.winner_mode === 'manual' && giveawayExpired(row);
  }
  res.setHeader('X-RandGoRus-Has-More', hasMore ? '1' : '0');
  res.setHeader('X-RandGoRus-Next-Offset', String(offset + rows.length));
  res.setHeader('Cache-Control', 'no-store');
  res.json(rows);
});

app.get('/api/profile', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const u = db.prepare('SELECT max_user_id,first_name,max_profile_url,avatar_url,app_mode FROM users WHERE max_user_id=?').get(s.userId);
  res.setHeader('Cache-Control', 'no-store');
  res.json(u || { max_user_id: s.userId, avatar_url: '', app_mode: '' });
});

app.post('/api/profile', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const b = req.body || {};
  const profileUrl = normalizeMaxProfileUrl(b.max_profile_url);
  if (profileUrl === null) return res.status(400).json({ error: 'Ссылка профиля должна вести на max.ru' });
  db.prepare(`INSERT INTO users(max_user_id,first_name,max_profile_url) VALUES(?,?,?) ON CONFLICT(max_user_id) DO UPDATE SET first_name=excluded.first_name,max_profile_url=excluded.max_profile_url`).run(s.userId, String(b.first_name || '').slice(0, 100), profileUrl.slice(0, 500));
  res.json({ success: true });
});

app.post('/api/profile/mode', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const mode = String(req.body?.mode || '').trim().toLowerCase();
  if (!['contestant','organizer'].includes(mode)) return res.status(400).json({ error: 'Выберите режим: участник или организатор' });
  db.prepare(`INSERT INTO users(max_user_id,app_mode) VALUES(?,?) ON CONFLICT(max_user_id) DO UPDATE SET app_mode=excluded.app_mode`).run(s.userId, mode);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, app_mode: mode });
});

app.get('/api/me/data-deletion-request', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const row = db.prepare('SELECT status,requested_at,processed_at FROM data_deletion_requests WHERE user_id=?').get(s.userId);
  res.setHeader('Cache-Control', 'no-store');
  res.json(row || { status: 'none', requested_at: '', processed_at: '' });
});

app.post('/api/me/data-deletion-request', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const current = db.prepare('SELECT status,requested_at FROM data_deletion_requests WHERE user_id=?').get(s.userId);
  if (current?.status === 'pending') return res.json({ success: true, status: 'pending', requested_at: current.requested_at, already_requested: true });
  db.prepare(`INSERT INTO data_deletion_requests(user_id,status,requested_at,processed_at,note)
    VALUES(?,'pending',datetime('now'),NULL,'')
    ON CONFLICT(user_id) DO UPDATE SET status='pending',requested_at=datetime('now'),processed_at=NULL,note=''`).run(s.userId);
  try { enqueueNotification(`data-deletion:${s.userId}:${Date.now()}`, ADMIN_ID, `🗑 ЗАПРОС НА УДАЛЕНИЕ ДАННЫХ\n\nПользователь MAX ID: ${s.userId}\nЗапрос создан через профиль RandGoRus.`, 'plain'); } catch (e) { console.error('Deletion request admin notification:', e); }
  const row = db.prepare('SELECT status,requested_at FROM data_deletion_requests WHERE user_id=?').get(s.userId);
  res.json({ success: true, status: row?.status || 'pending', requested_at: row?.requested_at || '' });
});

app.put('/api/giveaways/:id', async (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const b = req.body || {}, g = db.prepare('SELECT * FROM giveaways WHERE id=?').get(Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'Не найден' });
  if (String(g.organizer_id) !== s.userId) return res.status(403).json({ error: 'Нет доступа' });
  if (['finished','completed'].includes(String(g.status))) return res.status(409).json({ error: 'Завершённый розыгрыш редактировать нельзя' });
  const participantCount = Number(db.prepare('SELECT COUNT(*) count FROM giveaway_participants WHERE giveaway_id=?').get(g.id)?.count || 0);
  if (participantCount > 0) return res.status(409).json({ error: 'После появления первого участника условия розыгрыша изменять нельзя' });
  const title = String(b.title ?? g.title).trim();
  const description = String(b.description ?? g.description).trim();
  const prize = String(b.prize ?? g.prize).trim();
  if (!title || !description || !prize) return res.status(400).json({ error: 'Название, приз и условия не могут быть пустыми' });
  if (title.length > 200) return res.status(400).json({ error: 'Название: не более 200 символов' });
  if (prize.length > 300) return res.status(400).json({ error: 'Приз: не более 300 символов' });
  if (description.length > 4000) return res.status(400).json({ error: 'Условия: не более 4000 символов' });
  const winners = Number(b.winners_count ?? g.winners_count);
  if (!Number.isInteger(winners) || winners < 1 || winners > 100) return res.status(400).json({ error: 'Количество победителей: от 1 до 100' });
  const endDate = String(b.end_date ?? g.end_date), endTime = String(b.end_time ?? g.end_time);
  const tz = normalizeRussianTimezoneOffset(b.timezone_offset, Number(g.timezone_offset ?? 180));
  const endMs = parseLocalEnd(endDate, endTime, tz);
  if (!Number.isFinite(endMs)) return res.status(400).json({ error: 'Укажите корректные дату и время окончания' });
  if (endMs <= Date.now() + 60 * 1000) return res.status(400).json({ error: 'Дата и время окончания должны быть в будущем' });
  const mode = b.winner_mode === 'manual' ? 'manual' : (b.winner_mode === 'auto' ? 'auto' : String(g.winner_mode || 'auto'));
  const delivery = normalizeDeliveryType(b.delivery_type ?? g.delivery_type);
  if (!delivery) return res.status(400).json({ error: 'Укажите корректный способ получения приза' });
  const channelUrl = String(b.channel_url ?? g.channel_url ?? '').trim();
  if (!channelUrl) return res.status(400).json({ error: 'Укажите обязательный канал' });
  if (channelUrl.length > 500) return res.status(400).json({ error: 'Ссылка на канал слишком длинная' });
  let channel;
  try { channel = await connectedChannelFor(s.userId, channelUrl); } catch { channel = null; }
  if (!channel) return res.status(400).json({ error: 'Канал не подключён. Добавьте RandGoRus в канал администратором и повторите' });
  const commitEdit = db.transaction(() => {
    const current = db.prepare('SELECT status,organizer_id FROM giveaways WHERE id=?').get(g.id);
    if (!current) return { ok: false, reason: 'missing' };
    if (String(current.organizer_id) !== s.userId) return { ok: false, reason: 'forbidden' };
    if (['finished','completed'].includes(String(current.status))) return { ok: false, reason: 'finished' };
    const count = Number(db.prepare('SELECT COUNT(*) count FROM giveaway_participants WHERE giveaway_id=?').get(g.id)?.count || 0);
    if (count > 0) return { ok: false, reason: 'participants' };
    const needsRemoderation = ['active','rejected','suspended'].includes(String(current.status));
    const nextStatus = needsRemoderation ? 'pending' : String(current.status || 'pending');
    const updated = db.prepare(`UPDATE giveaways SET title=?,description=?,prize=?,end_date=?,end_time=?,winners_count=?,delivery_type=?,winner_mode=?,timezone_offset=?,channel_url=?,channel_chat_id=?,status=?,suspended_reason='',suspended_at=NULL,draw_seed_secret='',draw_seed_commitment='',draw_seed_committed_at=NULL,draw_protocol_version=1 WHERE id=? AND status NOT IN ('finished','completed')`).run(title, description, prize, endDate, endTime, winners, delivery, mode, tz, channelUrl, Number(channel.chat_id), nextStatus, g.id);
    return updated.changes ? { ok: true, status: nextStatus, remoderation: needsRemoderation } : { ok: false, reason: 'changed' };
  });
  const committed = commitEdit.immediate();
  if (!committed.ok) {
    if (committed.reason === 'missing') return res.status(404).json({ error: 'Розыгрыш не найден' });
    if (committed.reason === 'forbidden') return res.status(403).json({ error: 'Нет доступа' });
    if (committed.reason === 'participants') return res.status(409).json({ error: 'После появления первого участника условия розыгрыша изменять нельзя' });
    return res.status(409).json({ error: 'Розыгрыш уже изменён или завершён. Обновите данные и повторите' });
  }
  const changedFields = [];
  for (const [name, before, after] of [['title',g.title,title],['prize',g.prize,prize],['description',g.description,description],['end_date',g.end_date,endDate],['end_time',g.end_time,endTime],['winners_count',g.winners_count,winners],['delivery_type',g.delivery_type,delivery],['channel_url',g.channel_url,channelUrl],['winner_mode',g.winner_mode,mode],['timezone_offset',g.timezone_offset,tz]]) if (String(before ?? '') !== String(after ?? '')) changedFields.push(name);
  recordGiveawayEvent(g.id, 'edited_by_organizer', s.userId, { changed_fields: changedFields, remoderation: committed.remoderation, resulting_status: committed.status, draw_commitment_reset: true });
  if (committed.remoderation) {
    enqueueNotification(`giveaway:${g.id}:remoderation:${Date.now()}`, ADMIN_ID, `✏️ РОЗЫГРЫШ ИЗМЕНЁН ОРГАНИЗАТОРОМ\n\nID: ${g.id}\n🎁 ${title}\n\nРозыгрыш отправлен на повторную модерацию.`, 'plain');
  }
  res.json({ success: true, status: committed.status, remoderation: committed.remoderation });
});

app.post('/api/giveaways/:id/draw', async (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const id = Number(req.params.id);
  const drawLimit = consumeWindowAttempt(drawAttempts, `${s.userId}:${id}`, 10, 5 * 60 * 1000);
  if (!drawLimit.allowed) {
    res.setHeader('Retry-After', String(drawLimit.retryAfter));
    return res.status(429).json({ error: 'Слишком много попыток жеребьёвки. Подождите немного', retryable: true });
  }
  const g = db.prepare('SELECT * FROM giveaways WHERE id=?').get(id);
  if (!g) return res.status(404).json({ error: 'Розыгрыш не найден' });
  if (String(g.organizer_id) !== s.userId) return res.status(403).json({ error: 'Только организатор может запустить жеребьёвку' });
  if (g.winner_mode !== 'manual') return res.status(409).json({ error: 'Для этого розыгрыша включён автоматический выбор победителя' });
  if (g.status !== 'active') return res.status(409).json({ error: 'Розыгрыш уже не активен' });
  if (!giveawayExpired(g)) return res.status(409).json({ error: 'Победителей можно выбрать только после окончания розыгрыша' });
  try {
    const result = await drawGiveaway(id, 'manual_web');
    res.json({ success: true, status: 'finished', participants: result.participantsCount, eligible_participants: result.eligibleParticipantsCount ?? null, ineligible_participants: result.ineligibleParticipantsCount ?? null, winners: result.winners });
  } catch (e) {
    const message = String(e?.message || 'Не удалось провести жеребьёвку');
    if (/MAX|канал|подпис/i.test(message)) return res.status(503).json({ error: message, retryable: true });
    if (/Состав участников изменился/i.test(message)) return res.status(409).json({ error: message, retryable: true });
    res.status(500).json({ error: message });
  }
});

app.get('/api/channels/connection-status', async (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const limit = consumeWindowAttempt(channelStatusAttempts, s.userId, 40, 2 * 60 * 1000);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfter));
    return res.status(429).json({ error: 'Слишком много автоматических проверок. Подождите немного' });
  }
  const discovery = await discoverChannelsForOwner(s.userId);

  const rows = db.prepare(`SELECT chat_id,title,link,is_channel,bot_is_admin,active,updated_at
    FROM channels WHERE owner_user_id=? ORDER BY updated_at DESC LIMIT 10`).all(s.userId);
  const channels = [];
  for (const row of rows) {
    const updatedMs = row.updated_at ? Date.parse(String(row.updated_at).replace(' ', 'T') + 'Z') : 0;
    const cacheFresh = Number.isFinite(updatedMs) && Date.now() - updatedMs < 15_000;
    const state = rgBlocked(s.userId,row.chat_id) ? {status:'blocked',connected:false} : Number(row.active) === 1 && Number(row.is_channel) === 1 && Number(row.bot_is_admin) === 1 && cacheFresh
      ? { status: 'connected', connected: true, title: row.title, link: row.link }
      : await inspectChannelBinding(row.chat_id, s.userId, row.link);
    channels.push({
      chat_id: Number(row.chat_id),
      title: String(state.title || row.title || 'Канал'),
      link: String(state.link || row.link || ''),
      status: String(state.status || 'waiting_bot'),
      connected: !!state.connected,
      is_channel: state.status === 'not_channel' ? 0 : Number(row.is_channel || 0),
      bot_is_admin: state.connected ? 1 : 0,
      updated_at: row.updated_at || ''
    });
  }

  let state = 'waiting_bot';
  if (channels.some(x => x.status === 'not_channel')) state = 'not_channel';
  if (channels.some(x => x.status === 'added_not_admin')) state = 'added_not_admin';
  if (channels.some(x => x.status === 'blocked')) state = 'blocked';
  if (channels.some(x => x.status === 'connected')) state = 'connected';
  if (!channels.length) state = 'waiting_bot';
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, state, channels, discovered: discovery.discovered, discovery_error: discovery.error, checked_at: Date.now() });
});

app.get('/api/channels', async (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const listLimit = consumeWindowAttempt(channelListAttempts, s.userId, 30, 60 * 1000);
  if (!listLimit.allowed) {
    res.setHeader('Retry-After', String(listLimit.retryAfter));
    return res.status(429).json({ error: 'Слишком много запросов списка каналов. Подождите немного' });
  }
  const rows = db.prepare('SELECT chat_id,title,link,bot_is_admin,active,updated_at FROM channels WHERE owner_user_id=? AND active=1 ORDER BY updated_at DESC LIMIT 30').all(s.userId);
  const verified = [];
  for (const row of rows) {
    const updatedMs = row.updated_at ? Date.parse(String(row.updated_at).replace(' ', 'T') + 'Z') : 0;
    const fresh = Number(row.bot_is_admin) === 1 && Number.isFinite(updatedMs) && Date.now() - updatedMs < 15_000;
    if (fresh) { verified.push(row); continue; }
    const state = await inspectChannelBinding(row.chat_id, s.userId, row.link);
    if (state.connected) verified.push({ ...row, title: state.title || row.title, link: state.link || row.link, bot_is_admin: 1, active: 1 });
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json(verified);
});

app.post('/api/channels/refresh', async (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const refreshLimit = consumeWindowAttempt(channelRefreshAttempts, s.userId, 10, 60 * 1000);
  if (!refreshLimit.allowed) {
    res.setHeader('Retry-After', String(refreshLimit.retryAfter));
    return res.status(429).json({ error: 'Слишком много проверок канала. Подождите немного' });
  }
  const discovery = await discoverChannelsForOwner(s.userId);
  const rows = db.prepare('SELECT chat_id,link FROM channels WHERE owner_user_id=? AND active=1').all(s.userId);
  let verified = 0;
  for (const row of rows) if (await verifyChannelBinding(row.chat_id, s.userId, row.link)) verified++;
  res.json({ success: true, verified, discovered: discovery.discovered, discovery_error: discovery.error });
});

app.get('/api/admin/summary', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const users = db.prepare('SELECT COUNT(*) count FROM users').get().count;
  const total = db.prepare('SELECT COUNT(*) count FROM giveaways').get().count;
  const pending = db.prepare("SELECT COUNT(*) count FROM giveaways WHERE status='pending'").get().count;
  const active = db.prepare("SELECT COUNT(*) count FROM giveaways WHERE status='active'").get().count;
  const completed = db.prepare("SELECT COUNT(*) count FROM giveaways WHERE status IN ('completed','finished')").get().count;
  const suspended = db.prepare("SELECT COUNT(*) count FROM giveaways WHERE status='suspended'").get().count;
  const participants = db.prepare('SELECT COUNT(*) count FROM giveaway_participants').get().count;
  const notifications_pending = db.prepare("SELECT COUNT(*) count FROM notification_outbox WHERE status IN ('pending','sending')").get().count;
  const notifications_failed = db.prepare("SELECT COUNT(*) count FROM notification_outbox WHERE status='failed'").get().count;
  const data_deletion_pending = db.prepare("SELECT COUNT(*) count FROM data_deletion_requests WHERE status='pending'").get().count;
  const reports_open = db.prepare("SELECT COUNT(*) count FROM giveaway_reports WHERE status<>'closed'").get().count;
  const feedback_open = db.prepare("SELECT COUNT(*) count FROM feedback_messages WHERE status<>'closed'").get().count;
  res.json({ users, total, pending, active, suspended, completed, participants, reports_open, feedback_open, notifications_pending, notifications_failed, data_deletion_pending });
});

app.get('/api/admin/reports', (req, res) => {
  const actor=requireRight(req,res,'reports');if(!actor)return;
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const offset = Math.max(0, Math.min(1_000_000, Number(req.query.offset) || 0));
  const rows = db.prepare(`SELECT r.id,r.giveaway_id,r.user_id,r.reason_code,r.reason_text,r.status,r.created_at,
      g.title,g.prize,g.status giveaway_status,g.organizer_id,u.first_name reporter_name,u.max_profile_url reporter_profile_url
    FROM giveaway_reports r
    LEFT JOIN giveaways g ON g.id=r.giveaway_id
    LEFT JOIN users u ON u.max_user_id=r.user_id
    WHERE r.status<>'closed'
    ORDER BY r.created_at DESC,r.id DESC LIMIT ? OFFSET ?`).all(limit + 1, offset);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  res.setHeader('X-RandGoRus-Has-More', hasMore ? '1' : '0');
  res.setHeader('X-RandGoRus-Next-Offset', String(offset + page.length));
  res.setHeader('Cache-Control', 'no-store');
  res.json(page);
});

app.post('/api/admin/reports/:id/close', (req, res) => {
  const actor=requireRight(req,res,'reports');if(!actor)return;
  const id = Number(req.params.id);
  const row = db.prepare('SELECT id,giveaway_id,user_id,reason_text,status FROM giveaway_reports WHERE id=?').get(id);
  if (!row) return res.status(404).json({ error: 'Жалоба не найдена' });
  if (String(row.status) === 'closed') return res.json({ success: true, already_closed: true });
  db.transaction(()=>{
    const r=db.prepare("UPDATE giveaway_reports SET status='closed' WHERE id=? AND status<>'closed'").run(id);
    if(r.changes){recordGiveawayEvent(row.giveaway_id,'report_closed',actor.userId,{report_id:id,user_id:row.user_id,reason_text:row.reason_text});moderators.audit(actor.userId,String(id),'report_close');}
  }).immediate();
  res.json({ success: true });
});

app.get('/api/admin/feedback', (req, res) => {
  const actor=requireRight(req,res,'support');if(!actor)return;
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const offset = Math.max(0, Math.min(1_000_000, Number(req.query.offset) || 0));
  const rows = db.prepare(`SELECT f.id,f.user_id,f.category,f.message,f.status,f.admin_reply,f.created_at,f.answered_at,
      u.first_name user_name,u.max_profile_url user_profile_url
    FROM feedback_messages f
    LEFT JOIN users u ON u.max_user_id=f.user_id
    WHERE f.status<>'closed'
    ORDER BY f.created_at DESC,f.id DESC LIMIT ? OFFSET ?`).all(limit + 1, offset);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  res.setHeader('X-RandGoRus-Has-More', hasMore ? '1' : '0');
  res.setHeader('X-RandGoRus-Next-Offset', String(offset + page.length));
  res.setHeader('Cache-Control', 'no-store');
  res.json(page);
});

app.post('/api/admin/feedback/:id/reply', (req, res) => {
  const actor=requireRight(req,res,'support');if(!actor)return;
  const id = Number(req.params.id);
  const row = db.prepare('SELECT id,user_id,status FROM feedback_messages WHERE id=?').get(id);
  if (!row) return res.status(404).json({ error: 'Обращение не найдено' });
  const reply = String(req.body?.reply || '').trim();
  if (!reply) return res.status(400).json({ error: 'Введите ответ' });
  if (reply.length > 2000) return res.status(400).json({ error: 'Ответ слишком длинный' });
  if(row.status==='closed')return res.status(409).json({error:'Обращение уже закрыто'});
  db.transaction(()=>{
    db.prepare("UPDATE feedback_messages SET admin_reply=?,status='answered',answered_at=datetime('now') WHERE id=? AND status<>'closed'").run(reply,id);
    enqueueNotification('feedback:'+id+':reply:'+Date.now(),row.user_id,'💬 ОТВЕТ RandGoRus\n\n'+cleanForMessage(reply,1800),'plain');
    moderators.audit(actor.userId,String(id),'feedback_reply');
  }).immediate();
  res.json({ success: true });
});

app.post('/api/admin/feedback/:id/close', (req, res) => {
  const actor=requireRight(req,res,'support');if(!actor)return;
  const id = Number(req.params.id);
  const row = db.prepare('SELECT id,status FROM feedback_messages WHERE id=?').get(id);
  if (!row) return res.status(404).json({ error: 'Обращение не найдено' });
  if(row.status==='closed')return res.json({success:true,already_closed:true});
  db.transaction(()=>{const r=db.prepare("UPDATE feedback_messages SET status='closed' WHERE id=? AND status<>'closed'").run(id);if(r.changes)moderators.audit(actor.userId,String(id),'feedback_close');}).immediate();
  res.json({ success: true });
});

app.get('/api/admin/data-deletion-requests', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const rows = db.prepare(`SELECT d.id,d.user_id,d.status,d.requested_at,d.processed_at,u.first_name,u.max_profile_url
    FROM data_deletion_requests d LEFT JOIN users u ON u.max_user_id=d.user_id
    WHERE d.status='pending' ORDER BY d.requested_at ASC,d.id ASC LIMIT 100`).all();
  res.setHeader('Cache-Control', 'no-store');
  res.json(rows);
});

app.get('/api/admin/system-health', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const root = path.join(__dirname, '..');
  const backupDir = path.join(root, 'data-backups');
  const safeSize = file => { try { return Number(fs.statSync(file).size || 0); } catch { return 0; } };
  const shallowDirSize = dir => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).filter(x => x.isFile()).reduce((sum, x) => sum + safeSize(path.join(dir, x.name)), 0);
    } catch { return 0; }
  };
  let diskTotal = 0, diskFree = 0;
  try {
    const st = fs.statfsSync(root);
    diskTotal = Number(st.bsize) * Number(st.blocks);
    diskFree = Number(st.bsize) * Number(st.bavail);
  } catch {}
  let latestBackupAt = null;
  try {
    for (const entry of fs.readdirSync(backupDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^\d{8}T\d{6}Z$/.test(entry.name)) continue;
      const mtime = fs.statSync(path.join(backupDir, entry.name)).mtimeMs;
      if (!latestBackupAt || mtime > latestBackupAt) latestBackupAt = mtime;
    }
  } catch {}
  try{const b=JSON.parse(fs.readFileSync(BACKUP_STATUS_FILE,'utf8'));const t=Date.parse(b.latest);if(b.restore_verified===true&&Number.isFinite(t))latestBackupAt=t;}catch{}
  let quickCheck = 'unknown';
  try { quickCheck = String(db.pragma('quick_check', { simple: true }) || 'unknown'); } catch { quickCheck = 'error'; }
  const pendingOutbox = Number(db.prepare("SELECT COUNT(*) count FROM notification_outbox WHERE status IN ('pending','sending')").get()?.count || 0);
  const failedOutbox = Number(db.prepare("SELECT COUNT(*) count FROM notification_outbox WHERE status='failed'").get()?.count || 0);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: quickCheck === 'ok' && diskFree > 0,
    db_check: quickCheck,
    uptime_sec: Math.floor(process.uptime()),
    db_size_bytes: safeSize(DB_PATH),
    wal_size_bytes: safeSize(`${DB_PATH}-wal`),
    prize_images_bytes: shallowDirSize(PRIZE_IMAGE_DIR),
    disk_total_bytes: diskTotal,
    disk_free_bytes: diskFree,
    disk_used_percent: diskTotal > 0 ? Math.round((1 - diskFree / diskTotal) * 1000) / 10 : null,
    latest_backup_at: latestBackupAt ? new Date(latestBackupAt).toISOString() : null,
    latest_backup_age_sec: latestBackupAt ? Math.max(0, Math.floor((Date.now() - latestBackupAt) / 1000)) : null,
    notifications_pending: pendingOutbox,
    notifications_failed: failedOutbox,
    notification_health:notificationQueue.stats(),
    max_api:maxProbeStatus()
  });
});

app.get('/api/admin/giveaways', (req, res) => {
  const actor=requireRight(req,res,'approve','reject','unpublish','delete_empty');if(!actor)return;
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
  const offset = Math.max(0, Math.min(1_000_000, Number(req.query.offset) || 0));
  const wanted=String(req.query.status||'pending').trim();
  const status=isAdminSession(actor)?String(req.query.status||'').trim():wanted;
  if(!isAdminSession(actor)&&!((status==='pending'&&(moderators.has(actor.userId,'approve')||moderators.has(actor.userId,'reject')||moderators.has(actor.userId,'delete_empty')))||(status==='rejected'&&moderators.has(actor.userId,'delete_empty'))||(['active','suspended'].includes(status)&&moderators.has(actor.userId,'unpublish'))))return res.status(403).json({error:'Недостаточно полномочий'});
  const allowedStatuses = new Set(['pending','active','suspended','rejected','finished','completed']);
  if (status && !allowedStatuses.has(status)) return res.status(400).json({ error: 'Недопустимый статус' });
  const where = status ? 'WHERE g.status=?' : '';
  const params = status ? [status, limit + 1, offset] : [limit + 1, offset];
  const rows = db.prepare(`SELECT g.id,g.title,g.prize,g.description,g.winners_count,g.status,g.image_url,g.organizer_id,g.suspended_reason,g.end_date,g.end_time,g.timezone_offset,g.winner_mode,g.delivery_type,g.channel_url,g.created_at,u.first_name organizer_name,u.max_profile_url organizer_profile_url,COALESCE((SELECT participant_count FROM rg_participant_counts WHERE giveaway_id=g.id),0) participants FROM giveaways g LEFT JOIN users u ON u.max_user_id=g.organizer_id ${where} ORDER BY CASE WHEN g.status='pending' THEN 0 ELSE 1 END,g.created_at DESC,g.id DESC LIMIT ? OFFSET ?`).all(...params);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  for (const row of page){row.ended=String(row.status)==='active'&&giveawayExpired(row);Object.assign(row,requiredChannelRuntime.reviewDisplay(row.id));}
  res.setHeader('X-RandGoRus-Has-More', hasMore ? '1' : '0');
  res.setHeader('X-RandGoRus-Next-Offset', String(offset + page.length));
  res.setHeader('Cache-Control', 'no-store');
  res.json(page);
});

app.post('/api/admin/giveaways/:id/status', async (req, res) => {
  const requested=String(req.body?.status||'');
  const actor=requested==='active'?requireRight(req,res,'approve'):requested==='rejected'?requireRight(req,res,'reject','unpublish'):requireAdmin(req,res);if(!actor)return;
  const id = Number(req.params.id), status = String(req.body?.status || '');
  if (!['active', 'rejected', 'completed'].includes(status)) return res.status(400).json({ error: 'Недопустимый статус' });
  const g = db.prepare('SELECT * FROM giveaways WHERE id=?').get(id);
  if (!g) return res.status(404).json({ error: 'Розыгрыш не найден' });
  if(!isAdminSession(actor)&&!((requested==='active'&&g.status==='pending'&&moderators.has(actor.userId,'approve'))||(requested==='rejected'&&((g.status==='pending'&&moderators.has(actor.userId,'reject'))||(['active','suspended'].includes(g.status)&&moderators.has(actor.userId,'unpublish'))))))return res.status(403).json({error:'Недостаточно полномочий для этого статуса'});
  if (status === 'active') {
    if (!['pending','rejected'].includes(String(g.status))) return res.status(409).json({ error: 'Этот розыгрыш нельзя активировать из текущего статуса' });
    let channelPlan;try{channelPlan=requiredChannelRuntime.prepareApproval(g);}catch(e){return res.status(e.status||409).json({error:e.message});}
    if (!publicReadyGiveaway(g)) return res.status(409).json({ error: 'Розыгрыш заполнен не полностью. Проверьте название, приз, условия, дату, время, канал, способ получения и настройки победителей' });
    const endMs = parseLocalEnd(g.end_date, g.end_time, MSK_OFFSET_MINUTES);
    if (!Number.isFinite(endMs) || endMs <= Date.now() + 60 * 1000) return res.status(409).json({ error: 'Перед публикацией укажите будущую дату и время окончания' });
    for(const c of channelPlan.channels)if(!await requiredChannelApi(g).verifyBinding(c))return res.status(409).json({error:'Один из обязательных каналов не подтверждён: проверьте владельца и права бота'});
    if(!isAdminSession(actor)&&!moderators.has(actor.userId,'approve'))return res.status(403).json({error:'Право отозвано'});
    const participantCount = Number(db.prepare('SELECT COUNT(*) count FROM giveaway_participants WHERE giveaway_id=?').get(id)?.count || 0);
    const proof = commitmentForActivation({ secret: g.draw_seed_secret, commitment: g.draw_seed_commitment, protocolVersion: g.draw_protocol_version, participantCount });
    const committedAt = proof.created ? new Date().toISOString() : (g.draw_seed_committed_at || null);
    const activateTx = db.transaction(() => {
      if(!isAdminSession(actor)&&(!moderators.has(actor.userId,'approve')||db.prepare('SELECT status FROM giveaways WHERE id=?').get(id)?.status!=='pending'))return {changes:0};
      requiredChannelRuntime.sealApproval(g,channelPlan);
      if (String(g.status) === 'rejected' && proof.created) {
        db.prepare("UPDATE giveaways SET status='pending' WHERE id=? AND status='rejected'").run(id);
      }
      const changed=db.prepare("UPDATE giveaways SET status='active',manual_draw_notified_at=NULL,suspended_reason='',suspended_at=NULL,draw_seed_secret=?,draw_seed_commitment=?,draw_seed_committed_at=?,draw_protocol_version=? WHERE id=? AND status IN ('pending','rejected')").run(proof.secret, proof.commitment, committedAt, proof.protocolVersion, id);
      if(changed.changes){
    const eventId=recordGiveawayEvent(id, g.status === 'rejected' ? 'republished' : 'approved', actor.userId, { from: g.status, to: 'active', source: 'web_admin', draw_protocol_version: proof.protocolVersion, draw_commitment: proof.commitment || null, committed_at: committedAt });
    if (g.organizer_id) enqueueNotification(`giveaway:${id}:approved:event:${eventId}`, g.organizer_id, `✅ Ваш розыгрыш «${String(g.title || '').replace(/[<>]/g, '')}» одобрен и опубликован.`, 'plain');
    recordGiveawayMetric(id, 'approved', actor.userId);
      }
      return changed;
    });
    let activated;
    try { activated=activateTx.immediate(); } catch(e) { if(e.status)return res.status(e.status).json({error:e.message}); if(String(e.message).includes('RG_BLOCKED'))return res.status(409).json({error:'Организатор или канал ограничен администратором'});if(String(e.message).includes('RG_EXTRA_CHANNELS_DRAFT_ONLY'))return res.status(409).json({error:'У заявки сохранены дополнительные каналы в черновике. Многоканальная публикация пока недоступна.'});if(String(e.message).includes('bonus_publish_invalid'))return res.status(409).json({error:'Срок акции уже начался или протокол бонусов не подготовлен'});throw e; }
    if (!activated.changes) return res.status(409).json({ error: 'Статус розыгрыша уже изменился. Обновите список и повторите' });
    let main_channel_publish = null;
    try { main_channel_publish = await publishGiveawayToMainChannelWeb(id); } catch (e) { main_channel_publish = { ok: false, message: 'Ошибка автопубликации в канал' }; console.error('web main channel publish:', e); }
    return res.json({ success: true, status: 'active', main_channel_publish });
  }
  if (status === 'completed') {
    if (g.status !== 'active') return res.status(409).json({ error: 'Завершить и разыграть можно только активный розыгрыш' });
    if (!giveawayExpired(g)) return res.status(409).json({ error: 'Жеребьёвку можно провести только после установленного времени окончания розыгрыша' });
    try {
      const result = await drawGiveaway(id, 'admin_web');
      return res.json({ success: true, status: 'finished', winners: result.winners || [], eligible_participants: result.eligibleParticipantsCount ?? null, ineligible_participants: result.ineligibleParticipantsCount ?? null });
    } catch (e) {
      const message = String(e?.message || 'Не удалось провести жеребьёвку');
      if (/MAX|канал|подпис/i.test(message)) return res.status(503).json({ error: message, retryable: true });
      if (/Состав участников изменился/i.test(message)) return res.status(409).json({ error: message, retryable: true });
      return res.status(500).json({ error: message });
    }
  }
  if (['finished','completed'].includes(String(g.status))) return res.status(409).json({ error: 'Завершённый розыгрыш отклонить нельзя' });
  if (String(g.status) === 'rejected') return res.status(409).json({ error: 'Розыгрыш уже отклонён' });
  if (!['pending','active','suspended'].includes(String(g.status))) return res.status(409).json({ error: 'Этот розыгрыш нельзя отклонить из текущего статуса' });
  const reason = cleanForMessage(req.body?.reason || req.body?.rejection_reason || 'Причина не указана', 500);
  const rejected=db.transaction(()=>{
  const changed = db.prepare("UPDATE giveaways SET status='rejected',suspended_reason='',suspended_at=NULL,rejection_reason=? WHERE id=? AND status=?").run(reason, id, g.status);
  if(!changed.changes)return changed;
  const eventId=recordGiveawayEvent(id, g.status === 'pending' ? 'rejected' : 'removed_from_publication', actor.userId, { from: g.status, to: 'rejected', source: 'web_admin', reason });
  recordGiveawayMetric(id, 'rejected', actor.userId);
  if (g.organizer_id) enqueueNotification(`giveaway:${id}:rejected:event:${eventId}`, g.organizer_id, g.status === 'active' || g.status === 'suspended' ? `⚠️ Ваш розыгрыш «${String(g.title || '').replace(/[<>]/g, '')}» снят с публикации модератором. Причина: ${reason}. История участия сохранена.` : `❌ Ваш розыгрыш «${String(g.title || '').replace(/[<>]/g, '')}» отклонён модератором. Причина: ${reason}.`, 'plain');
  return changed;}).immediate();
  if(!rejected.changes)return res.status(409).json({error:'Статус розыгрыша уже изменился. Обновите список и повторите'});
  res.json({ success: true, status: 'rejected' });
});

app.put('/api/admin/giveaways/:id', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const id = Number(req.params.id), b = req.body || {}, g = db.prepare('SELECT * FROM giveaways WHERE id=?').get(id);
  if (!g) return res.status(404).json({ error: 'Розыгрыш не найден' });
  if (['finished','completed'].includes(String(g.status))) return res.status(409).json({ error: 'Завершённый розыгрыш редактировать нельзя' });
  const participantCount = Number(db.prepare('SELECT COUNT(*) count FROM giveaway_participants WHERE giveaway_id=?').get(g.id)?.count || 0);
  if (participantCount > 0) return res.status(409).json({ error: 'После появления первого участника условия розыгрыша изменять нельзя' });
  const title = String(b.title ?? g.title).trim();
  const prize = String(b.prize ?? g.prize).trim();
  const description = String(b.description ?? g.description).trim();
  if (!title || !prize || !description) return res.status(400).json({ error: 'Название, приз и условия не могут быть пустыми' });
  if (title.length > 200) return res.status(400).json({ error: 'Название: не более 200 символов' });
  if (prize.length > 300) return res.status(400).json({ error: 'Приз: не более 300 символов' });
  if (description.length > 4000) return res.status(400).json({ error: 'Условия: не более 4000 символов' });
  const winners = Number(b.winners_count ?? g.winners_count);
  if (!Number.isInteger(winners) || winners < 1 || winners > 100) return res.status(400).json({ error: 'Количество победителей: от 1 до 100' });
  const endDate = String(b.end_date ?? g.end_date), endTime = String(b.end_time ?? g.end_time);
  const tz = normalizeRussianTimezoneOffset(b.timezone_offset, Number(g.timezone_offset ?? 180));
  const endMs = parseLocalEnd(endDate, endTime, tz);
  if (!Number.isFinite(endMs)) return res.status(400).json({ error: 'Укажите корректные дату и время окончания' });
  if (endMs <= Date.now() + 60 * 1000) return res.status(400).json({ error: 'Дата и время окончания должны быть в будущем' });
  const delivery = normalizeDeliveryType(b.delivery_type ?? g.delivery_type);
  if (!delivery) return res.status(400).json({ error: 'Укажите корректный способ получения приза' });
  let chatId = g.channel_chat_id;
  const channelUrl = String(b.channel_url ?? g.channel_url ?? '').trim();
  if (!channelUrl) return res.status(400).json({ error: 'Обязательный канал не может быть пустым' });
  if (channelUrl.length > 500) return res.status(400).json({ error: 'Ссылка на канал слишком длинная' });
  if (channelUrl !== String(g.channel_url || '')) {
    const channel = await connectedChannelFor(String(g.organizer_id), channelUrl);
    if (!channel) return res.status(400).json({ error: 'Новый канал не подключён к боту как администратор' });
    chatId = channel.chat_id;
  }
  const mode = b.winner_mode === 'manual' ? 'manual' : (b.winner_mode === 'auto' ? 'auto' : String(g.winner_mode || 'auto'));
  const changedFields = [];
  for (const [name, before, after] of [['title',g.title,title],['prize',g.prize,prize],['description',g.description,description],['end_date',g.end_date,endDate],['end_time',g.end_time,endTime],['winners_count',g.winners_count,winners],['delivery_type',g.delivery_type,delivery],['channel_url',g.channel_url,channelUrl],['winner_mode',g.winner_mode,mode],['timezone_offset',g.timezone_offset,tz]]) if (String(before ?? '') !== String(after ?? '')) changedFields.push(name);
  if (!changedFields.length) return res.json({ success: true, unchanged: true, status: String(g.status || '') });
  const commitAdminEdit = db.transaction(() => {
    const current = db.prepare('SELECT status FROM giveaways WHERE id=?').get(id);
    if (!current) return { ok: false, reason: 'missing' };
    if (['finished','completed'].includes(String(current.status))) return { ok: false, reason: 'finished' };
    const count = Number(db.prepare('SELECT COUNT(*) count FROM giveaway_participants WHERE giveaway_id=?').get(id)?.count || 0);
    if (count > 0) return { ok: false, reason: 'participants' };
    const needsRemoderation = ['active','rejected','suspended'].includes(String(current.status));
    const nextStatus = needsRemoderation ? 'pending' : String(current.status || 'pending');
    const updated = db.prepare(`UPDATE giveaways SET title=?,prize=?,description=?,end_date=?,end_time=?,winners_count=?,delivery_type=?,channel_url=?,channel_chat_id=?,winner_mode=?,timezone_offset=?,status=?,suspended_reason='',suspended_at=NULL,draw_seed_secret='',draw_seed_commitment='',draw_seed_committed_at=NULL,draw_protocol_version=1 WHERE id=? AND status NOT IN ('finished','completed')`).run(title, prize, description, endDate, endTime, winners, delivery, channelUrl, chatId, mode, tz, nextStatus, id);
    return updated.changes ? { ok: true, status: nextStatus, remoderation: needsRemoderation } : { ok: false, reason: 'changed' };
  });
  const committed = commitAdminEdit.immediate();
  if (!committed.ok) {
    if (committed.reason === 'missing') return res.status(404).json({ error: 'Розыгрыш не найден' });
    if (committed.reason === 'participants') return res.status(409).json({ error: 'После появления первого участника условия розыгрыша изменять нельзя' });
    return res.status(409).json({ error: 'Розыгрыш уже изменён или завершён. Обновите данные и повторите' });
  }
  recordGiveawayEvent(id, 'edited_by_admin', ADMIN_ID, { changed_fields: changedFields, source: 'web_admin', resulting_status: committed.status, remoderation: committed.remoderation, draw_commitment_reset: true });
  res.json({ success: true, status: committed.status, remoderation: committed.remoderation });
});

app.delete('/api/admin/giveaways/:id', (req, res) => {
  const actor=requireRight(req,res,'delete_empty');if(!actor)return;
  const id = Number(req.params.id);
  const tx = db.transaction(() => {
    const existing = db.prepare('SELECT id,image_path,status,organizer_id FROM giveaways WHERE id=?').get(id);
    if (!existing) return { ok: false, reason: 'missing' };
    if(!isAdminSession(actor)&&!['pending','rejected'].includes(existing.status))return {ok:false,reason:'forbidden'};
    if(['finished','completed'].includes(existing.status))return {ok:false,reason:'history'};
    const participants = Number(db.prepare('SELECT COUNT(*) count FROM giveaway_participants WHERE giveaway_id=?').get(id)?.count || 0);
    const winners = Number(db.prepare('SELECT COUNT(*) count FROM giveaway_winners WHERE giveaway_id=?').get(id)?.count || 0);
    const draws = Number(db.prepare('SELECT COUNT(*) count FROM giveaway_draws WHERE giveaway_id=?').get(id)?.count || 0);
    if (participants > 0 || winners > 0 || draws > 0) return { ok: false, reason: 'history' };
    recordGiveawayEvent(id, 'deleted', actor.userId, { source: 'web_admin', previous_status: String(existing.status || ''), organizer_id: String(existing.organizer_id || '') });
    db.prepare('DELETE FROM chat_messages WHERE giveaway_id=?').run(id);
    db.prepare('DELETE FROM giveaway_winners WHERE giveaway_id=?').run(id);
    db.prepare('DELETE FROM giveaway_participants WHERE giveaway_id=?').run(id);
    db.prepare('DELETE FROM giveaway_draws WHERE giveaway_id=?').run(id);
    db.prepare('DELETE FROM giveaways WHERE id=?').run(id);
    moderators.audit(actor.userId,String(id),'giveaway_delete');
    return { ok: true, imagePath: String(existing.image_path || '') };
  });
  const deleted = tx.immediate();
  if (!deleted.ok) {
    if(deleted.reason==='forbidden')return res.status(403).json({error:'Можно удалять только новые или отклонённые заявки без истории'});
    if (deleted.reason === 'missing') return res.status(404).json({ error: 'Розыгрыш не найден' });
    return res.status(409).json({ error: 'Розыгрыш с историей участия удалять нельзя. Снимите его с публикации — участники и протокол останутся сохранены' });
  }
  if (deleted.imagePath) removePrizeImage(deleted.imagePath);
  res.json({ success: true });
});

app.get('/api/admin/giveaways/:id/events', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const id = Number(req.params.id);
  if (!db.prepare('SELECT id FROM giveaways WHERE id=?').get(id) && !db.prepare('SELECT 1 FROM giveaway_events WHERE giveaway_id=? LIMIT 1').get(id)) return res.status(404).json({ error: 'История розыгрыша не найдена' });
  const rows = db.prepare('SELECT id,event_type,actor_id,details_json,created_at FROM giveaway_events WHERE giveaway_id=? ORDER BY id DESC LIMIT 200').all(id).map(row => {
    let details = {};
    try { details = JSON.parse(row.details_json || '{}'); } catch {}
    return { id: row.id, event_type: row.event_type, actor_id: row.actor_id, details, created_at: row.created_at };
  });
  res.json(rows);
});

app.get('/api/admin/notifications', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const status = String(req.query.status || 'failed');
  if (!['failed','pending','sending','sent','uncertain','dismissed'].includes(status)) return res.status(400).json({ error: 'Недопустимый статус' });
  const rows = db.prepare('SELECT id,event_key,user_id,status,attempts,next_attempt_at,last_error,created_at,sent_at FROM notification_outbox WHERE status=? ORDER BY id DESC LIMIT 100').all(status);
  res.json(rows);
});

app.post('/api/admin/notifications/:id/retry',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Некорректный ID'});
 const ok=db.transaction(()=>{const ok=notificationQueue.retry(id,a.userId);if(ok)moderators.audit(a.userId,String(id),'notification_retry');return ok;}).immediate();
 if(!ok)return res.status(409).json({error:'Повтор разрешён только после подтверждённого отказа и до лимита попыток'});
 res.json({success:true});
});
app.post('/api/admin/notifications/:id/dismiss',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 if(req.body?.confirmed!==true)return res.status(400).json({error:'Подтвердите закрытие неопределённой отправки'});
 const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Некорректный ID'});
 const ok=db.transaction(()=>{const ok=notificationQueue.resolve(id,a.userId);if(ok)moderators.audit(a.userId,String(id),'notification_dismiss');return ok;}).immediate();
 if(!ok)return res.status(409).json({error:'Нет неопределённой отправки'});res.json({success:true});
});
app.get('/api/admin/analytics',(req,res)=>{
 if(!requireAdmin(req,res))return;
 const days=Number(req.query.days||30);if(![7,30,90].includes(days))return res.status(400).json({error:'Выберите 7, 30 или 90 дней'});
 const now=new Date(Date.now()+10800000);const start=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()-days+1)-10800000;
 const end=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+1)-10800000;
 const aggregate=(a,b)=>db.prepare("SELECT COUNT(CASE WHEN event_type='view' THEN 1 END) views,COUNT(DISTINCT CASE WHEN event_type='view' AND user_id<>'' THEN user_id END) unique_viewers,COUNT(CASE WHEN event_type='join_click' THEN 1 END) join_clicks,COUNT(CASE WHEN event_type='join' THEN 1 END) recorded_joins FROM giveaway_metrics WHERE unixepoch(created_at)>=? AND unixepoch(created_at)<?").get(a/1000,b/1000);
 const current=aggregate(start,end),previous=aggregate(start-days*86400000,start);
 const actualJoins=db.prepare('SELECT COUNT(*) n FROM giveaway_participants WHERE unixepoch(created_at)>=? AND unixepoch(created_at)<?').get(start/1000,end/1000).n;
 const daily=db.prepare("SELECT date(created_at,'+3 hours') day,COUNT(CASE WHEN event_type='view' THEN 1 END) views,COUNT(CASE WHEN event_type='join_click' THEN 1 END) join_clicks FROM giveaway_metrics WHERE unixepoch(created_at)>=? AND unixepoch(created_at)<? GROUP BY day ORDER BY day").all(start/1000,end/1000);
 const joinsByDay=db.prepare("SELECT date(created_at,'+3 hours') day,COUNT(*) joins FROM giveaway_participants WHERE unixepoch(created_at)>=? AND unixepoch(created_at)<? GROUP BY day").all(start/1000,end/1000);
 const rows=Array.from({length:days},(_,n)=>{const day=new Date(start+n*86400000+10800000).toISOString().slice(0,10);return {day,views:daily.find(r=>r.day===day)?.views||0,join_clicks:daily.find(r=>r.day===day)?.join_clicks||0,joins:joinsByDay.find(r=>r.day===day)?.joins||0};});
 res.setHeader('Cache-Control','no-store');res.json({days,current,previous,actual_joins:actualJoins,daily:rows,timezone:'Europe/Moscow',current_day_partial:true});
});
app.get('/api/admin/notification-health',(req,res)=>{
 if(!requireAdmin(req,res))return;res.setHeader('Cache-Control','no-store');res.json(notificationQueue.stats());
});


app.get('/api/admin/users', (req, res) => {
  const actor=requireRight(req,res,'users_view');if(!actor)return;
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const offset = Math.max(0, Math.min(1_000_000, Number(req.query.offset) || 0));
  const rows = db.prepare(`SELECT u.max_user_id,u.first_name,u.max_profile_url,(SELECT COUNT(*) FROM giveaway_participants p WHERE p.user_id=u.max_user_id) participations,(SELECT COUNT(*) FROM giveaway_winners w WHERE w.user_id=u.max_user_id) wins,(SELECT COUNT(*) FROM giveaways g WHERE g.organizer_id=u.max_user_id) giveaways FROM users u ORDER BY u.rowid DESC LIMIT ? OFFSET ?`).all(limit + 1, offset);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  res.setHeader('X-RandGoRus-Has-More', hasMore ? '1' : '0');
  res.setHeader('X-RandGoRus-Next-Offset', String(offset + page.length));
  res.setHeader('Cache-Control', 'no-store');
  res.json(page);
});

app.get('/api/admin/users/:userId', (req, res) => {
  const actor=requireRight(req,res,'users_view');if(!actor)return;
  const id = String(req.params.userId || '');
  const user = db.prepare('SELECT max_user_id,first_name,max_profile_url FROM users WHERE max_user_id=?').get(id);
  if (!user) return res.status(404).json({ error: 'Пользователь не найден' });
  const participations = db.prepare('SELECT COUNT(*) count FROM giveaway_participants WHERE user_id=?').get(id).count;
  const wins = db.prepare('SELECT COUNT(*) count FROM giveaway_winners WHERE user_id=?').get(id).count;
  const giveaways = db.prepare('SELECT COUNT(*) count FROM giveaways WHERE organizer_id=?').get(id).count;
  res.json({ ...user, participations, wins, giveaways });
});

app.get('/api/messages/conversations', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 30));
  const offset = Math.max(0, Math.min(1_000_000, Number(req.query.offset) || 0));
  const admin = isAdminSession(s) ? 1 : 0;
  const rows = db.prepare(`
    SELECT g.id,g.title,g.organizer_id,m.thread_user_id,
      COALESCE(tu.first_name,'') thread_user_name,
      COALESCE(ou.first_name,'') organizer_name,
      COUNT(*) messages_count,
      (SELECT m2.message FROM chat_messages m2 WHERE m2.giveaway_id=m.giveaway_id AND m2.thread_user_id=m.thread_user_id ORDER BY m2.id DESC LIMIT 1) last_message,
      (SELECT m2.created_at FROM chat_messages m2 WHERE m2.giveaway_id=m.giveaway_id AND m2.thread_user_id=m.thread_user_id ORDER BY m2.id DESC LIMIT 1) last_at,
      MAX(m.id) last_id
    FROM chat_messages m
    JOIN giveaways g ON g.id=m.giveaway_id
    LEFT JOIN users tu ON tu.max_user_id=m.thread_user_id
    LEFT JOIN users ou ON ou.max_user_id=g.organizer_id
    WHERE COALESCE(m.thread_user_id,'')<>''
      AND (
        ?=1 OR
        g.organizer_id=? OR
        (m.thread_user_id=? AND EXISTS(SELECT 1 FROM giveaway_participants p WHERE p.giveaway_id=g.id AND p.user_id=?))
      )
    GROUP BY g.id,g.title,g.organizer_id,m.thread_user_id,tu.first_name,ou.first_name
    ORDER BY last_id DESC
    LIMIT ? OFFSET ?
  `).all(admin, s.userId, s.userId, s.userId, limit + 1, offset);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).map(row => {
    const participantView = !admin && String(row.thread_user_id) === s.userId && String(row.organizer_id) !== s.userId;
    return {
      id: Number(row.id), title: row.title, organizer_id: row.organizer_id,
      thread_user_id: String(row.thread_user_id),
      peer_user_id: participantView ? String(row.organizer_id || '') : String(row.thread_user_id || ''),
      peer_name: participantView ? String(row.organizer_name || 'Организатор') : String(row.thread_user_name || 'Участник'),
      messages_count: Number(row.messages_count || 0), last_message: row.last_message || '', last_at: row.last_at || ''
    };
  });
  res.setHeader('X-RandGoRus-Has-More', hasMore ? '1' : '0');
  res.setHeader('X-RandGoRus-Next-Offset', String(offset + page.length));
  res.setHeader('Cache-Control', 'no-store');
  res.json(page);
});

function resolveChatThread(giveawayId, session, requestedThreadUserId = '') {
  const g = db.prepare('SELECT id,title,organizer_id FROM giveaways WHERE id=?').get(Number(giveawayId));
  if (!g) return { ok: false, missing: true };
  const uid = String(session?.userId || '');
  const admin = isAdminSession(session);
  const organizer = String(g.organizer_id || '') === uid;
  const participant = !!db.prepare('SELECT 1 FROM giveaway_participants WHERE giveaway_id=? AND user_id=?').get(Number(giveawayId), uid);
  const requested = String(requestedThreadUserId || '').trim();
  if (requested && !/^\d+$/.test(requested)) return { ok: false, invalidThread: true, giveaway: g };
  let threadUserId = '';
  if (organizer || admin) {
    if (requested) threadUserId = requested;
    else if (participant && !organizer) threadUserId = uid;
    else return { ok: false, needsThread: true, giveaway: g };
  } else if (participant) {
    if (requested && requested !== uid) return { ok: false, forbidden: true, giveaway: g };
    threadUserId = uid;
  } else {
    return { ok: false, forbidden: true, giveaway: g };
  }
  const targetParticipant = !!db.prepare('SELECT 1 FROM giveaway_participants WHERE giveaway_id=? AND user_id=?').get(Number(giveawayId), threadUserId);
  if (!targetParticipant) return { ok: false, invalidThread: true, giveaway: g };
  const canWrite = organizer || (participant && threadUserId === uid);
  return { ok: true, giveaway: g, threadUserId, organizer, participant, admin, canWrite };
}

function rejectChatAccess(res, access) {
  if (access?.missing) return res.status(404).json({ error: 'Розыгрыш не найден' });
  if (access?.needsThread) return res.status(400).json({ error: 'Выберите конкретного участника для приватной переписки' });
  if (access?.invalidThread) return res.status(404).json({ error: 'Диалог с этим участником не найден' });
  return res.status(403).json({ error: 'Нет доступа к этой приватной переписке' });
}

app.get('/api/chat/:giveawayId/messages', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const giveawayId = Number(req.params.giveawayId);
  const access = resolveChatThread(giveawayId, s, req.query.thread_user_id);
  if (!access.ok) return rejectChatAccess(res, access);
  res.setHeader('X-RandGoRus-Chat-Thread', access.threadUserId);
  res.setHeader('Cache-Control', 'no-store');
  res.json(db.prepare('SELECT * FROM (SELECT id,giveaway_id,thread_user_id,sender_id,sender_name,message,created_at FROM chat_messages WHERE giveaway_id=? AND thread_user_id=? ORDER BY id DESC LIMIT 200) ORDER BY id ASC').all(giveawayId, access.threadUserId));
});

app.post('/api/chat/:giveawayId/messages', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const giveawayId = Number(req.params.giveawayId), message = String(req.body?.message || '').trim();
  if (!message) return res.status(400).json({ error: 'Укажите сообщение' });
  if (message.length > 2000) return res.status(400).json({ error: 'Сообщение слишком длинное' });
  const access = resolveChatThread(giveawayId, s, req.body?.thread_user_id);
  if (!access.ok) return rejectChatAccess(res, access);
  if (!access.canWrite) return res.status(403).json({ error: 'Администратор может просматривать чужой диалог, но не писать от имени его участников' });
  const chatLimit = consumeWindowAttempt(chatMessageAttempts, s.userId, 30, 60 * 1000);
  if (!chatLimit.allowed) {
    res.setHeader('Retry-After', String(chatLimit.retryAfter));
    return res.status(429).json({ error: 'Слишком много сообщений. Подождите немного' });
  }
  const u = db.prepare('SELECT first_name FROM users WHERE max_user_id=?').get(s.userId);
  const name = String(u?.first_name || 'Пользователь').slice(0, 100);
  const r = db.prepare('INSERT INTO chat_messages(giveaway_id,thread_user_id,sender_id,sender_name,message) VALUES(?,?,?,?,?)').run(giveawayId, access.threadUserId, s.userId, name, message);
  const messageId = Number(r.lastInsertRowid);
  const peerId = String(s.userId) === String(access.giveaway.organizer_id || '') ? access.threadUserId : String(access.giveaway.organizer_id || '');
  if (peerId && /^\d+$/.test(peerId)) {
    enqueueNotification(`chat:${giveawayId}:${messageId}:${peerId}`, peerId, `💬 НОВОЕ СООБЩЕНИЕ\n\n🎁 ${String(access.giveaway.title || 'Розыгрыш').replace(/[<>]/g,'')}\n${message.slice(0,500).replace(/[<>]/g,'')}`, 'plain');
  }
  res.json(db.prepare('SELECT id,giveaway_id,thread_user_id,sender_id,sender_name,message,created_at FROM chat_messages WHERE id=?').get(messageId));
});

app.post('/api/chat/:giveawayId/stream-token', (req, res) => {
  const s = requireUser(req, res); if (!s) return;
  const giveawayId = Number(req.params.giveawayId);
  const tokenLimit = consumeWindowAttempt(chatStreamTokenAttempts, s.userId, 20, 60 * 1000);
  if (!tokenLimit.allowed) {
    res.setHeader('Retry-After', String(tokenLimit.retryAfter));
    return res.status(429).json({ error: 'Слишком много подключений к чату. Подождите немного' });
  }
  const access = resolveChatThread(giveawayId, s, req.body?.thread_user_id);
  if (!access.ok) return rejectChatAccess(res, access);
  try {
    const issued = issueChatStreamToken(s, giveawayId, access.threadUserId);
    res.json({ token: issued.token, expires_at: issued.expiresAt, thread_user_id: access.threadUserId });
  } catch (e) {
    if (String(e?.message) === 'too_many_stream_tokens') return res.status(429).json({ error: 'Слишком много незавершённых подключений к чату. Повторите чуть позже' });
    throw e;
  }
});

app.get('/api/chat/:giveawayId/stream', (req, res) => {
  cleanSessions();
  const giveawayId = Number(req.params.giveawayId);
  const token = String(req.query.stream_token || '');
  const streamSession = token ? chatStreamTokens.get(token) : null;
  if (!streamSession || streamSession.expiresAt <= Date.now() || streamSession.giveawayId !== giveawayId || !streamSession.threadUserId) return res.status(401).end();
  chatStreamTokens.delete(token);
  const access = resolveChatThread(giveawayId, { userId: streamSession.userId, isAdmin: streamSession.isAdmin === true }, streamSession.threadUserId);
  if (!access.ok || access.threadUserId !== streamSession.threadUserId) return res.status(access.missing ? 404 : 403).end();
  const streamKey = String(streamSession.userId);
  const currentStreams = Number(activeChatStreams.get(streamKey) || 0);
  if (currentStreams >= 5) return res.status(429).end();
  activeChatStreams.set(streamKey, currentStreams + 1);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let last = Math.max(0, Number(req.query.after || 0) || 0);
  let closed = false;
  let timer = null;
  let ping = null;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (timer) clearInterval(timer);
    if (ping) clearInterval(ping);
    const n = Math.max(0, Number(activeChatStreams.get(streamKey) || 1) - 1);
    if (n) activeChatStreams.set(streamKey, n); else activeChatStreams.delete(streamKey);
  };
  const fail = (error) => {
    if (!closed) console.error('Chat SSE error:', error?.message || error);
    cleanup();
    try { if (!res.writableEnded) res.end(); } catch {}
  };
  const send = () => {
    if (closed || res.destroyed || res.writableEnded) return cleanup();
    try {
      const rows = db.prepare('SELECT id,giveaway_id,thread_user_id,sender_id,sender_name,message,created_at FROM chat_messages WHERE giveaway_id=? AND thread_user_id=? AND id>? ORDER BY id ASC LIMIT 200').all(giveawayId, access.threadUserId, last);
      if (rows.length) {
        last = rows[rows.length - 1].id;
        res.write(`data: ${JSON.stringify(rows)}\n\n`);
      }
    } catch (e) { fail(e); }
  };
  const keepAlive = () => {
    if (closed || res.destroyed || res.writableEnded) return cleanup();
    try { res.write(': ping\n\n'); } catch (e) { fail(e); }
  };

  send();
  if (!closed) {
    timer = setInterval(send, 1000);
    ping = setInterval(keepAlive, 15000);
    timer.unref?.(); ping.unref?.();
  }
  req.on('close', cleanup);
  req.on('error', cleanup);
  res.on('error', cleanup);
});



// Advertising inventory and explicitly enabled home and catalog placements; no payment execution.
db.exec(`CREATE TABLE IF NOT EXISTS rg_ad_placements (
 id INTEGER PRIMARY KEY, title TEXT NOT NULL, placement TEXT NOT NULL,
 price_kopecks INTEGER NOT NULL CHECK(price_kopecks>=0), starts_at TEXT NOT NULL,
 ends_at TEXT NOT NULL, region TEXT NOT NULL DEFAULT '', target_url TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','archived')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
)`);
const ads=createAds(db);
app.get('/api/admin/advertising', (req,res)=>{
 if(!requireAdmin(req,res))return;
 res.json(db.prepare(`SELECT p.*,COALESCE(c.enabled,0) enabled,c.advertiser,c.erid,CASE WHEN c.ad_id IS NULL THEN 0 ELSE 1 END has_image,COALESCE((SELECT SUM(views) FROM rg_ad_daily d WHERE d.ad_id=p.id),0) views,COALESCE((SELECT SUM(clicks) FROM rg_ad_daily d WHERE d.ad_id=p.id),0) clicks FROM rg_ad_placements p LEFT JOIN rg_ad_creatives c ON c.ad_id=p.id ORDER BY p.id DESC LIMIT 200`).all());
});
app.post('/api/admin/advertising',(req,res)=>{
 if(!requireAdmin(req,res))return;
 const b=req.body||{},title=String(b.title||'').trim(),placement=String(b.placement||'');
 const price=Number(b.price_kopecks),start=String(b.starts_at||''),end=String(b.ends_at||'');
 const region=String(b.region||'').trim(),url=String(b.target_url||'').trim();
 const date=v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
 if(!title||title.length>200||!['home','catalog','promotion','max','site'].includes(placement)||!Number.isSafeInteger(price)||price<0||price>10000000000||!date(start)||!date(end)||end<start||region.length>100||url.length>500)return res.status(400).json({error:'Проверьте параметры размещения'});
 if(url){try{const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password)throw Error();}catch{return res.status(400).json({error:'Укажите корректную HTTPS-ссылку'});}}
 const r=db.prepare('INSERT INTO rg_ad_placements(title,placement,price_kopecks,starts_at,ends_at,region,target_url) VALUES(?,?,?,?,?,?,?)').run(title,placement,price,start,end,region,url);
 res.status(201).json({id:Number(r.lastInsertRowid),status:'draft'});
});
app.post('/api/admin/advertising/:id/archive',(req,res)=>{
 if(!requireAdmin(req,res))return;
 const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Некорректный ID'});
 const r=db.prepare("UPDATE rg_ad_placements SET status='archived' WHERE id=? AND status='draft'").run(id);
 if(!r.changes)return res.status(409).json({error:'Черновик не найден или уже в архиве'});
 res.json({success:true});
});

app.post('/api/admin/advertising/:id/creative',(req,res)=>{
 const actor=requireAdmin(req,res);if(!actor)return;
 const id=Number(req.params.id),row=db.prepare('SELECT * FROM rg_ad_placements WHERE id=?').get(id);
 if(!row||row.status!=='draft')return res.status(404).json({error:'Размещение не найдено'});
 const img=decodeDataImage(req.body?.image),advertiser=String(req.body?.advertiser||'').trim(),erid=String(req.body?.erid||'').trim();
 if(!img||!advertiser||advertiser.length>200||erid.length>200||!/^[A-Za-z0-9_-]+$/.test(erid))return res.status(400).json({error:'Загрузите JPG, PNG или WebP до 2,5 МБ и укажите рекламодателя и ERID'});
 db.transaction(()=>{db.prepare(`INSERT INTO rg_ad_creatives(ad_id,image,mime,advertiser,erid,enabled) VALUES(?,?,?,?,?,0) ON CONFLICT(ad_id) DO UPDATE SET image=excluded.image,mime=excluded.mime,advertiser=excluded.advertiser,erid=excluded.erid,enabled=0,updated_at=CURRENT_TIMESTAMP`).run(id,img.buffer,img.mime,advertiser,erid);moderators.audit(actor.userId,String(id),'ad_creative');}).immediate();
 res.json({success:true,enabled:false});
});
app.post('/api/admin/advertising/:id/enabled',(req,res)=>{
 const actor=requireAdmin(req,res);if(!actor)return;
 const id=Number(req.params.id),enabled=req.body?.enabled;
 if(typeof enabled!=='boolean')return res.status(400).json({error:'Укажите состояние'});
 const r=ads.read(id);
 if(!r||r.status!=='draft')return res.status(404).json({error:'Загрузите баннер в черновик'});
 if(enabled&&(!['home','catalog'].includes(r.placement)||r.ends_at<ads.day()||!r.target_url||!r.advertiser||!r.erid))return res.status(409).json({error:'Для показа нужны главная страница или каталог, актуальные даты, ссылка, рекламодатель и ERID'});
 db.transaction(()=>{db.prepare('UPDATE rg_ad_creatives SET enabled=?,updated_at=CURRENT_TIMESTAMP WHERE ad_id=?').run(enabled?1:0,id);moderators.audit(actor.userId,String(id),enabled?'ad_enable':'ad_disable');}).immediate();
 res.json({success:true,enabled});
});
function adAudience(req,res){const user=requireUser(req,res);if(!user)return null;const region=db.prepare('SELECT region FROM users WHERE max_user_id=?').get(user.userId)?.region||'';const viewer=crypto.createHmac('sha256',MAX_TOKEN).update('ad:'+ads.day()+':'+user.userId).digest('hex');return {region,viewer};}
app.get('/api/advertising/:placement',(req,res)=>{
 if(!['home','catalog'].includes(req.params.placement))return res.status(404).json({error:'Рекламное место недоступно'});
 const a=adAudience(req,res);if(!a)return;res.setHeader('Cache-Control','no-store');
 if(maintenance.active('ads'))return res.json({ad:null});
 const r=ads.pick(a.region,req.params.placement);if(!r)return res.json({ad:null});
 res.json({ad:{id:r.id,title:r.title,advertiser:r.advertiser,erid:r.erid,image:'data:'+r.mime+';base64,'+r.image.toString('base64')}});
});
app.post('/api/advertising/:id/view',(req,res)=>{
 if(maintenance.active('ads'))return res.status(503).json({error:'Рекламные показы приостановлены'});
 const a=adAudience(req,res);if(!a)return;const id=Number(req.params.id);
 if(!ads.record(id,a.viewer,'view',a.region))return res.status(404).json({error:'Размещение недоступно'});res.json({success:true});
});
app.post('/api/advertising/:id/click',(req,res)=>{
 if(maintenance.active('ads'))return res.status(503).json({error:'Рекламные показы приостановлены'});
 const a=adAudience(req,res);if(!a)return;const id=Number(req.params.id),r=ads.read(id);
 if(!r||!ads.record(id,a.viewer,'click',a.region))return res.status(404).json({error:'Размещение недоступно'});
 res.json({url:r.target_url});
});


// Separate single-slot promotion; free owner-test access, no charge or draw changes.
const giveawayPromotion=createGiveawayPromotion(db,{isEligible:g=>g.status==='active'&&publicReadyGiveaway(g),endMs:g=>parseLocalEnd(g.end_date,g.end_time,MSK_OFFSET_MINUTES)});
const promotionError=(res,e)=>res.status(e.status||500).json({error:e.status?e.message:'Ошибка продвижения'});
app.get('/api/admin/giveaway-promotion',(req,res)=>{
 if(!requireAdmin(req,res))return;
 res.setHeader('Cache-Control','no-store');
 const candidates=db.prepare(`SELECT g.id,g.title,g.end_date,g.end_time FROM giveaways g WHERE (${PUBLIC_GIVEAWAY_SQL}) AND g.status='active' ORDER BY g.id DESC LIMIT 200`).all().filter(g=>parseLocalEnd(g.end_date,g.end_time,MSK_OFFSET_MINUTES)>Date.now());
 res.json({rows:giveawayPromotion.list(),candidates,payments_connected:false,now_ms:Date.now(),paused:!!maintenance.active('ads')});
});
app.post('/api/admin/giveaway-promotion',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 try{const r=db.transaction(()=>{const r=giveawayPromotion.schedule(req.body||{},a.userId);if(!r.duplicate)moderators.audit(a.userId,String(r.id),'giveaway_promotion_schedule');return r;}).immediate();res.status(r.duplicate?200:201).json(r);}catch(e){promotionError(res,e);}
});
app.post('/api/admin/giveaway-promotion/:id/cancel',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 if(req.body?.confirmed!==true)return res.status(400).json({error:'Подтвердите остановку'});
 try{db.transaction(()=>{giveawayPromotion.cancel(Number(req.params.id),req.body.reason);moderators.audit(a.userId,String(req.params.id),'giveaway_promotion_cancel');}).immediate();res.json({success:true});}catch(e){promotionError(res,e);}
});
app.get('/api/giveaway-promotion',(req,res)=>{
 const a=adAudience(req,res);if(!a)return;res.setHeader('Cache-Control','no-store');
 if(maintenance.active('ads'))return res.json({promotion:null});
 const r=giveawayPromotion.pick();if(!r)return res.json({promotion:null});
 const g=db.prepare('SELECT id,title,prize,end_date,end_time FROM giveaways WHERE id=?').get(r.giveaway_id);
 res.json({promotion:{id:r.id,giveaway:g,advertiser:r.advertiser,erid:r.erid}});
});
app.post('/api/giveaway-promotion/:id/:kind',(req,res)=>{
 const a=adAudience(req,res);if(!a)return;
 if(maintenance.active('ads'))return res.status(503).json({error:'Рекламные показы приостановлены'});
 const id=Number(req.params.id),kind=req.params.kind;
 if(!Number.isSafeInteger(id)||id<1||!['view','click'].includes(kind)||!giveawayPromotion.record(id,a.viewer,kind))return res.status(404).json({error:'Продвижение недоступно'});
 res.json({success:true});
});

// Read-only owner directories; fixed queries, no arbitrary SQL.
const ownerDirectoryQueries={
 organizers:`SELECT u.max_user_id AS id,u.first_name AS name,(SELECT COUNT(*) FROM giveaways g WHERE g.organizer_id=u.max_user_id) AS giveaways,(SELECT COUNT(*) FROM channels c WHERE c.owner_user_id=u.max_user_id AND c.active=1) AS channels FROM users u WHERE EXISTS(SELECT 1 FROM giveaways g WHERE g.organizer_id=u.max_user_id) OR EXISTS(SELECT 1 FROM channels c WHERE c.owner_user_id=u.max_user_id) ORDER BY u.rowid DESC LIMIT ? OFFSET ?`,
 channels:`SELECT chat_id AS id,title AS name,owner_user_id,active,bot_is_admin FROM channels ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
 winners:`SELECT w.id,w.winner_name AS name,w.user_id,w.giveaway_id,g.title AS giveaway,w.selected_at FROM giveaway_winners w LEFT JOIN giveaways g ON g.id=w.giveaway_id ORDER BY w.id DESC LIMIT ? OFFSET ?`,
 history:`SELECT e.id,e.giveaway_id,g.title AS giveaway,e.event_type,e.actor_id,e.created_at FROM giveaway_events e LEFT JOIN giveaways g ON g.id=e.giveaway_id ORDER BY e.id DESC LIMIT ? OFFSET ?`
};
app.get('/api/admin/owner-directory/:kind',(req,res)=>{
 if(!requireAdmin(req,res))return;
 const kind=String(req.params.kind);if(!Object.hasOwn(ownerDirectoryQueries,kind))return res.status(404).json({error:'Раздел не найден'});
 const offset=Math.min(1000000,Math.max(0,Math.trunc(Number(req.query.offset)||0)));
 const rows=db.prepare(ownerDirectoryQueries[kind]).all(51,offset);
 res.setHeader('Cache-Control','no-store');res.json({rows:rows.slice(0,50),hasMore:rows.length>50,nextOffset:offset+50});
});

db.exec(`CREATE TABLE IF NOT EXISTS rg_blocks (id INTEGER PRIMARY KEY, platform TEXT NOT NULL, kind TEXT NOT NULL, target_id TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, revoked_at TEXT, revoke_reason TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS rg_blocks_active ON rg_blocks(platform,kind,target_id) WHERE revoked_at IS NULL;
CREATE TRIGGER IF NOT EXISTS rg_block_new_giveaway BEFORE INSERT ON giveaways WHEN EXISTS(SELECT 1 FROM rg_blocks WHERE platform='MAX' AND revoked_at IS NULL AND ((kind='organizer' AND target_id=CAST(NEW.organizer_id AS TEXT)) OR (kind='channel' AND target_id=CAST(NEW.channel_chat_id AS TEXT)))) BEGIN SELECT RAISE(ABORT,'RG_BLOCKED'); END;
CREATE TRIGGER IF NOT EXISTS rg_block_publish BEFORE UPDATE OF status ON giveaways WHEN NEW.status='active' AND OLD.status IN ('pending','rejected') AND EXISTS(SELECT 1 FROM rg_blocks WHERE platform='MAX' AND revoked_at IS NULL AND ((kind='organizer' AND target_id=CAST(NEW.organizer_id AS TEXT)) OR (kind='channel' AND target_id=CAST(NEW.channel_chat_id AS TEXT)))) BEGIN SELECT RAISE(ABORT,'RG_BLOCKED'); END;
CREATE TABLE IF NOT EXISTS rg_moderator_drafts (user_id TEXT PRIMARY KEY, permissions TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
`);
app.get('/api/admin/blocks',(req,res)=>{if(!requireRight(req,res,'blocks_add','blocks_revoke'))return;res.json(db.prepare('SELECT * FROM rg_blocks ORDER BY id DESC LIMIT 200').all());});
app.post('/api/admin/blocks',(req,res)=>{
 const actor=requireRight(req,res,'blocks_add');if(!actor)return;
 const b=req.body||{},kind=String(b.kind||''),id=String(b.target_id||'').trim(),reason=String(b.reason||'').trim();
 if(!['organizer','channel'].includes(kind)||!(/^-?[1-9]\d{0,15}$/.test(id))||!Number.isSafeInteger(Number(id))||(kind==='organizer'&&Number(id)<1)||!reason||reason.length>500)return res.status(400).json({error:'Проверьте ID и причину'});
 if(kind==='organizer'&&id===ADMIN_ID)return res.status(403).json({error:'Владельца нельзя заблокировать'});
 if(!isAdminSession(actor)&&kind==='organizer'&&moderators.rights(id).length)return res.status(403).json({error:'Блокировка модератора доступна владельцу'});
 if(db.prepare("SELECT 1 FROM rg_blocks WHERE platform='MAX' AND kind=? AND target_id=? AND revoked_at IS NULL").get(kind,id))return res.status(409).json({error:'Ограничение уже существует'});
 db.transaction(()=>{const r=db.prepare("INSERT INTO rg_blocks(platform,kind,target_id,reason) VALUES('MAX',?,?,?)").run(kind,id,reason);moderators.audit(actor.userId,String(r.lastInsertRowid),'block_add',[],[kind,id]);}).immediate();res.status(201).json({success:true});
});
app.post('/api/admin/blocks/:id/revoke',(req,res)=>{
 const actor=requireRight(req,res,'blocks_revoke');if(!actor)return;const reason=String(req.body?.reason||'').trim();if(!reason||reason.length>500)return res.status(400).json({error:'Укажите причину снятия'});
 const r=db.transaction(()=>{const result=db.prepare("UPDATE rg_blocks SET revoked_at=CURRENT_TIMESTAMP,revoke_reason=? WHERE id=? AND revoked_at IS NULL").run(reason,Number(req.params.id));if(result.changes)moderators.audit(actor.userId,String(req.params.id),'block_revoke');return result;}).immediate();if(!r.changes)return res.status(404).json({error:'Ограничение не найдено'});res.json({success:true});
});
app.get('/api/admin/moderator-drafts',(req,res)=>{if(!requireAdmin(req,res))return;res.json(db.prepare('SELECT * FROM rg_moderator_drafts ORDER BY updated_at DESC LIMIT 200').all());});
app.post('/api/admin/moderator-drafts',(req,res)=>{if(!requireAdmin(req,res))return;const id=String(req.body?.user_id||'').trim(),perms=req.body?.permissions;if(!/^[1-9]\d{0,15}$/.test(id)||!Number.isSafeInteger(Number(id))||id===ADMIN_ID||!Array.isArray(perms)||perms.some(x=>!['review','reports','support'].includes(x)))return res.status(400).json({error:'Некорректные данные'});db.prepare("INSERT INTO rg_moderator_drafts(user_id,permissions) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET permissions=excluded.permissions,updated_at=CURRENT_TIMESTAMP").run(id,JSON.stringify([...new Set(perms)]));res.json({success:true});});

db.exec(`CREATE TABLE IF NOT EXISTS rg_owner_plans(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('promotion','maintenance')), title TEXT NOT NULL, description TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, archived_at TEXT)`);
app.get('/api/admin/owner-plans/:kind',(req,res)=>{if(!requireAdmin(req,res))return;const kind=req.params.kind;if(!['promotion','maintenance'].includes(kind))return res.status(404).end();res.json(db.prepare('SELECT * FROM rg_owner_plans WHERE kind=? ORDER BY id DESC LIMIT 200').all(kind));});
app.post('/api/admin/owner-plans/:kind',(req,res)=>{if(!requireAdmin(req,res))return;const kind=req.params.kind,b=req.body||{},title=String(b.title||'').trim(),description=String(b.description||'').trim(),start=String(b.starts_at||''),end=String(b.ends_at||'');const date=v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;if(!['promotion','maintenance'].includes(kind)||!title||title.length>200||description.length>2000||!date(start)||!date(end)||end<start)return res.status(400).json({error:'Проверьте параметры'});db.prepare('INSERT INTO rg_owner_plans(kind,title,description,starts_at,ends_at) VALUES(?,?,?,?,?)').run(kind,title,description,start,end);res.status(201).json({success:true});});
app.post('/api/admin/owner-plans/:kind/:id/archive',(req,res)=>{if(!requireAdmin(req,res))return;const r=db.prepare('UPDATE rg_owner_plans SET archived_at=CURRENT_TIMESTAMP WHERE kind=? AND id=? AND archived_at IS NULL').run(req.params.kind,Number(req.params.id));if(!r.changes)return res.status(404).json({error:'Запись не найдена'});res.json({success:true});});
app.get('/api/admin/finance-preview',(req,res)=>{if(!requireAdmin(req,res))return;const r=db.prepare("SELECT COUNT(*) AS drafts,COALESCE(SUM(price_kopecks),0) AS planned_kopecks FROM rg_ad_placements WHERE status='draft'").get();res.json({...r,confirmed_revenue_kopecks:null,payments_connected:false});});

app.get('/api/admin/moderator-stats',(req,res)=>{
 if(!requireRight(req,res,'stats_view'))return;
 res.setHeader('Cache-Control','no-store');
 const count=q=>db.prepare(q).get().n;
 res.json({users:count('SELECT COUNT(*) n FROM users'),pending:count("SELECT COUNT(*) n FROM giveaways WHERE status='pending'"),active:count("SELECT COUNT(*) n FROM giveaways WHERE status='active'"),completed:count("SELECT COUNT(*) n FROM giveaways WHERE status IN ('finished','completed')"),participants:count('SELECT COUNT(*) n FROM giveaway_participants')});
});
app.get('/api/admin/moderators',(req,res)=>{
 const a=requireRight(req,res,'moderator_assign','moderator_remove','moderator_edit');if(!a)return;
 res.setHeader('Cache-Control','no-store');res.json({owner:isAdminSession(a),rights:moderators.rights(a.userId),rows:moderators.list(a.userId)});
});
app.post('/api/admin/moderators',(req,res)=>{
 const a=requireRight(req,res,'moderator_assign','moderator_edit');if(!a)return;
 try{moderators.update(a.userId,req.body?.user_id,req.body?.permissions);res.json({success:true});}catch(e){if(!e.status)console.error('moderator update:',e.message);res.status(e.status||500).json({error:e.status?e.message:'Ошибка сохранения'});}
});
app.post('/api/admin/moderators/remove',(req,res)=>{
 const a=requireRight(req,res,'moderator_remove');if(!a)return;
 try{moderators.update(a.userId,req.body?.user_id,[],true);res.json({success:true});}catch(e){res.status(e.status||500).json({error:e.status?e.message:'Ошибка снятия'});}
});
app.get('/api/admin/moderators/audit',(req,res)=>{if(!requireAdmin(req,res))return;res.json(db.prepare('SELECT * FROM rg_moderator_audit ORDER BY id DESC LIMIT 100').all());});

const promotions=createPromotions(db);
const bonusInviteAttempts=new Map();
app.get('/api/bonuses/status',(req,res)=>{
 if(!requireUser(req,res))return;
 res.setHeader('Cache-Control','no-store');
 const now=Date.now();
 const available=!!db.prepare("SELECT 1 FROM rg_bonus_campaigns c JOIN giveaways g ON g.id=c.giveaway_id WHERE c.kind='referral' AND c.state='scheduled' AND c.starts_ms<=? AND c.ends_ms>? AND g.status='active' AND g.draw_protocol_version=3 AND datetime(g.end_date||' '||g.end_time,'-180 minutes')>datetime('now') AND NOT EXISTS(SELECT 1 FROM giveaway_draws d WHERE d.giveaway_id=g.id) LIMIT 1").get(now,now);
 res.json({referral_available:available});
});
app.get('/api/bonuses/progress/:id',(req,res)=>{
 const a=requireUser(req,res);if(!a)return;
 const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Некорректный розыгрыш'});
 const info=promotions.progress(id,a.userId);if(!info)return res.status(404).json({error:'Участие не найдено'});
 res.setHeader('Cache-Control','no-store');res.json(info);
});
app.post('/api/bonuses/invite',(req,res)=>{
 const a=requireUser(req,res);if(!a)return;
 const id=Number(req.body?.giveaway_id);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Некорректный розыгрыш'});
 const progress=promotions.progress(id,a.userId);if(!progress?.campaigns.some(c=>c.kind==='referral'&&c.can_invite))return res.status(409).json({error:'Реферальная акция недоступна или лимит исчерпан'});
 const r=promotions.issueInvite(id,a.userId);if(!r)return res.status(409).json({error:'Реферальная акция недоступна'});
 res.setHeader('Cache-Control','no-store');res.json(r);
});
app.post('/api/bonuses/accept',(req,res)=>{
 const a=requireUser(req,res);if(!a)return;
 const limit=consumeWindowAttempt(bonusInviteAttempts,a.userId,15,60000);if(!limit.allowed)return res.status(429).json({error:'Слишком много попыток'});
 const r=promotions.acceptInvite(req.body?.code,a.userId);if(!r)return res.status(409).json({error:'Код недействителен, уже использован или участие зарегистрировано'});
 res.json(r);
});
app.post('/api/bonuses/claim-active',(req,res)=>{
 const a=requireUser(req,res);if(!a)return;
 const id=Number(req.body?.giveaway_id);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Некорректный розыгрыш'});
 const awarded=promotions.claimActive(id,a.userId);res.json({awarded});
});

app.get('/api/admin/bonus-campaigns',(req,res)=>{
 if(!requireAdmin(req,res))return;
 res.setHeader('Cache-Control','no-store');res.json({rows:promotions.list(),draw_integration:true,weighted_protocol_prepared:true});
});
app.post('/api/admin/bonus-campaigns',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 try{const id=db.transaction(()=>{const id=promotions.create(req.body||{});moderators.audit(a.userId,String(id),'bonus_draft');return id;}).immediate();res.status(201).json({id,state:'draft'});}catch(e){res.status(400).json({error:'Проверьте параметры: '+String(e.message).slice(0,200)});}
});
app.post('/api/admin/bonus-campaigns/:id/schedule',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1||req.body?.confirmed!==true)return res.status(400).json({error:'Подтвердите условия акции'});
 try{const giveawayId=db.transaction(()=>{const gid=promotions.schedule(id);moderators.audit(a.userId,String(id),'bonus_schedule');return gid;}).immediate();res.json({success:true,giveaway_id:giveawayId});}catch(e){res.status(409).json({error:'Нельзя утвердить акцию: '+String(e.message).slice(0,200)});}
});
app.post('/api/admin/bonus-campaigns/:id/archive',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1||req.body?.confirmed!==true)return res.status(400).json({error:'Подтвердите архивирование'});
 try{db.transaction(()=>{promotions.archive(id);moderators.audit(a.userId,String(id),'bonus_archive');}).immediate();res.json({success:true});}catch(e){res.status(409).json({error:'После публикации розыгрыша условия акции изменить нельзя'});}
});
const organizerReferral=createOrganizerReferral(db);
const referralError=(res,e)=>res.status(e.status||500).json({error:e.status?e.message:'Ошибка акции'});
app.get('/api/organizer-referral/status',(req,res)=>{
 const a=requireUser(req,res);if(!a)return;
 res.setHeader('Cache-Control','no-store');res.json(organizerReferral.userStats(a.userId));
});
app.post('/api/organizer-referral/invite',(req,res)=>{
 const a=requireUser(req,res);if(!a)return;
 try{res.setHeader('Cache-Control','no-store');res.json(organizerReferral.issue(a.userId));}catch(e){referralError(res,e);}
});
app.post('/api/organizer-referral/accept',(req,res)=>{
 const a=requireUser(req,res);if(!a)return;
 if(!consumeWindowAttempt(bonusInviteAttempts,'org:'+a.userId,15,60000).allowed)return res.status(429).json({error:'Слишком много попыток'});
 try{res.setHeader('Cache-Control','no-store');res.json(organizerReferral.accept(a.userId,req.body?.code));}catch(e){referralError(res,e);}
});
app.get('/api/admin/organizer-referral',(req,res)=>{
 if(!requireAdmin(req,res))return;
 try{res.setHeader('Cache-Control','no-store');res.json(organizerReferral.list(req.query.before===undefined?undefined:Number(req.query.before)));}catch(e){referralError(res,e);}
});
app.post('/api/admin/organizer-referral/settings',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 if(req.body?.confirmed!==true||typeof req.body?.enabled!=='boolean')return res.status(400).json({error:'Подтвердите режим приёма приглашений'});
 try{db.transaction(()=>{organizerReferral.setEnabled(req.body.enabled);moderators.audit(a.userId,'organizer_referral',req.body.enabled?'organizer_referral_enable':'organizer_referral_disable');}).immediate();res.json({enabled:organizerReferral.enabled(),rewards_enabled:false});}catch(e){referralError(res,e);}
});
const organizerRanking=createOrganizerRanking(db);
app.get('/api/admin/bonus-organizer-ranking',(req,res)=>{
 if(!requireAdmin(req,res))return;
 try{res.setHeader('Cache-Control','no-store');res.json(organizerRanking.get(Number(req.query.year),Number(req.query.half),null,true));}catch(e){res.status(e.status||500).json({error:e.status?e.message:'Ошибка рейтинга'});}
});
app.get('/api/organizer/ranking',(req,res)=>{
 const a=requireUser(req,res);if(!a)return;
 try{res.setHeader('Cache-Control','no-store');res.json(organizerRanking.get(Number(req.query.year),Number(req.query.half),a.userId));}catch(e){res.status(e.status||500).json({error:e.status?e.message:'Ошибка рейтинга'});}
});
const finance=createFinance(db);
const organizerAccess=createOrganizerAccess(db);
const financeError=(res,e)=>res.status(e.status||500).json({error:e.status?e.message:'Ошибка финансовой операции'});
const paymentSandbox=createPaymentSandbox(db);
app.get('/api/buyer/overview',(req,res)=>{
 const a=requireUser(req,res);if(!a)return;
 const t=Date.now();
 // Customer view never reads owner-only simulation orders or the financial ledger.
 const data=db.transaction(()=>{
  const tariffs=paymentSandbox.catalog().map(r=>({title:r.title,kind:r.kind,price_kopecks:r.price_kopecks,service:r.service_spec.service,units:r.service_spec.units,duration_days:r.duration_days}));
  const access=organizerAccess.summary(a.userId).map(r=>({
   id:r.id,title:r.title,feature:r.feature,source:'owner_test',starts_ms:r.starts_ms,ends_ms:r.ends_ms,
   draw_limit:r.draw_limit,used_draws:r.used_draws,remaining_draws:Math.max(0,r.draw_limit-r.used_draws),
   state:r.revoked_ms!==null?'revoked':t<r.starts_ms?'scheduled':t>=r.ends_ms?'expired':'active'
  }));
  return {sales_enabled:false,payments_connected:false,renewal_enabled:false,prices_status:'draft',free_basic:true,tariffs,access,order_history_available:false,now_ms:t};
 })();
 res.setHeader('Cache-Control','no-store, private');res.json(data);
});

app.get('/api/admin/payment-sandbox',(req,res)=>{
 if(!requireAdmin(req,res))return;
 try{res.json(paymentSandbox.list(req.query.before===undefined?undefined:Number(req.query.before)));}catch(e){financeError(res,e);}
});
app.post('/api/admin/payment-sandbox/orders',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 try{const r=db.transaction(()=>{const r=paymentSandbox.create(req.body||{},a.userId);if(!r.duplicate)moderators.audit(a.userId,String(r.order.id),'payment_test_order');return r;}).immediate();res.json(r);}catch(e){financeError(res,e);}
});
app.post('/api/admin/payment-sandbox/orders/:id/result',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 try{const r=db.transaction(()=>{const r=paymentSandbox.settle(Number(req.params.id),req.body||{},a.userId);if(!r.duplicate)moderators.audit(a.userId,String(r.order.id),'payment_test_'+r.order.status);return r;}).immediate();res.json(r);}catch(e){financeError(res,e);}
});

app.get('/api/admin/finance',(req,res)=>{
 if(!requireAdmin(req,res))return;
 res.setHeader('Cache-Control','no-store');
 const planned=db.prepare("SELECT COUNT(*) count,COALESCE(SUM(price_kopecks),0) amount FROM rg_ad_placements WHERE status='draft'").get();
 const periods=finance.summarize();
 res.json({periods,planned,payments_connected:false,tariffs:finance.tariffs()});
});
app.get('/api/admin/finance/entries',(req,res)=>{
 if(!requireAdmin(req,res))return;
 res.setHeader('Cache-Control','no-store');
 const before=Number(req.query.before||Number.MAX_SAFE_INTEGER);
 if(!Number.isSafeInteger(before)||before<1)return res.status(400).json({error:'Некорректная страница'});
 const rows=db.prepare('SELECT * FROM rg_finance_entries WHERE id<? ORDER BY id DESC LIMIT 51').all(before);
 const page=rows.slice(0,50);res.json({rows:page,next:rows.length>50?page[page.length-1].id:null});
});
app.post('/api/admin/finance/expense',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 const b=req.body||{};
 if(b.confirmed!==true||!['hosting','domain','advertising','services','other'].includes(b.category))return res.status(400).json({error:'Подтвердите фактически оплаченный расход и категорию'});
 try{const r=db.transaction(()=>{const r=finance.append({kind:'expense',category:b.category,amount:b.amount_kopecks,source:'owner_expense',reference:b.reference,description:b.description,actor_id:a.userId,occurred_ms:b.occurred_ms});if(!r.duplicate)moderators.audit(a.userId,String(r.id),'finance_expense');return r;}).immediate();res.json(r);}catch(e){financeError(res,e);}
});
app.post('/api/admin/finance/expense-reverse',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 const b=req.body||{},id=Number(b.id),r=finance.get(id);
 if(!r||r.kind!=='expense'||b.confirmed!==true)return res.status(400).json({error:'Подтвердите исправление расхода'});
 try{const result=db.transaction(()=>{const previous=db.prepare("SELECT id,description FROM rg_finance_entries WHERE source='owner_correction' AND reference=?").get('expense:'+id);if(previous){if(previous.description!==String(b.description||'').trim())throw Object.assign(new Error('Исправление уже зарегистрировано'),{status:409});return {id:previous.id,duplicate:true};}const r2=finance.append({kind:'expense_reverse',category:r.category,amount:r.amount,source:'owner_correction',reference:'expense:'+id,related_id:id,description:b.description,actor_id:a.userId,occurred_ms:Date.now()});moderators.audit(a.userId,String(r2.id),'finance_expense_reverse');return r2;}).immediate();res.json(result);}catch(e){financeError(res,e);}
});
app.post('/api/admin/finance/tariffs',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 try{const id=db.transaction(()=>{const id=finance.saveTariff(req.body||{});moderators.audit(a.userId,String(id),'tariff_draft');return id;}).immediate();res.json({id,status:'draft'});}catch(e){financeError(res,e);}
});
app.post('/api/admin/finance/tariffs/:id/archive',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 const id=Number(req.params.id);const r=db.transaction(()=>{const r=db.prepare('UPDATE rg_tariff_drafts SET archived_at=CURRENT_TIMESTAMP WHERE id=? AND archived_at IS NULL').run(id);if(r.changes)moderators.audit(a.userId,String(id),'tariff_archive');return r;}).immediate();
 if(!r.changes)return res.status(404).json({error:'Черновик не найден'});res.json({success:true});
});
app.get('/api/admin/organizer-access',(req,res)=>{
 if(!requireAdmin(req,res))return;res.setHeader('Cache-Control','no-store');res.json({rows:organizerAccess.list(),tariffs:finance.tariffs().filter(t=>t.kind==='organizer'&&!t.archived_at),payments_connected:false});
});
app.post('/api/admin/organizer-access',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 try{const r=db.transaction(()=>{const r=organizerAccess.grant(req.body||{},a.userId);if(!r.duplicate)moderators.audit(a.userId,String(r.id),'organizer_test_access');return r;}).immediate();res.json(r);}catch(e){financeError(res,e);}
});
app.post('/api/admin/organizer-access/:id/revoke',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 if(req.body?.confirmed!==true)return res.status(400).json({error:'Подтвердите отзыв доступа'});
 try{db.transaction(()=>{organizerAccess.revoke(Number(req.params.id),req.body.reason);moderators.audit(a.userId,String(req.params.id),'organizer_access_revoke');}).immediate();res.json({success:true});}catch(e){financeError(res,e);}
});
app.get('/api/organizer/access',(req,res)=>{
 const a=requireUser(req,res);if(!a)return;res.setHeader('Cache-Control','no-store');res.json({rows:organizerAccess.summary(a.userId),payments_connected:false,now_ms:Date.now()});
});
app.get('/api/organizer/analytics/giveaways',(req,res)=>{
 const a=requireUser(req,res);if(!a)return;res.setHeader('Cache-Control','no-store');
 try{res.json(organizerAccess.listGiveaways(a.userId,req.query.before===undefined?undefined:Number(req.query.before)));}catch(e){financeError(res,e);}
});
app.post('/api/organizer/analytics',(req,res)=>{
 const a=requireUser(req,res);if(!a)return;res.setHeader('Cache-Control','no-store');
 res.setHeader('Cache-Control','no-store');
 try{res.json(organizerAccess.analytics(a.userId,Number(req.body?.giveaway_id),req.body?.days===undefined?30:req.body.days));}catch(e){financeError(res,e);}
});

const extraChannelDrafts=createExtraChannelDrafts(db);
const requiredChannelRuntime=createRequiredChannelRuntime(db,{publicationEnabled:process.env.RG_MULTI_CHANNEL_PUBLICATION==='1'});
const extraChannelPrice=()=>finance.tariffs().find(t=>t.title==='Дополнительный канал MAX'&&t.kind==='organizer'&&!t.archived_at)?.price_kopecks??null;
app.get('/api/admin/extra-channel-drafts',(req,res)=>{
 if(!requireAdmin(req,res))return;res.setHeader('Cache-Control','no-store');res.json({rows:extraChannelDrafts.list(),permits:extraChannelDrafts.permits(),activation_enabled:requiredChannelRuntime.publicationEnabled,price_kopecks:extraChannelPrice()});
});
app.post('/api/admin/extra-channel-create-permit',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;if(req.body?.confirmed!==true)return res.status(400).json({error:'Подтвердите действие'});
 try{const b=req.body;db.transaction(()=>{if(b.revoke===true)extraChannelDrafts.revokeCreate(b.user_id);else extraChannelDrafts.grantCreate(b.user_id,b.slot_limit,b.reason,a.userId);moderators.audit(a.userId,String(b.user_id),b.revoke===true?'extra_create_revoke':'extra_create_grant');}).immediate();res.json({success:true});}catch(e){financeError(res,e);}
});
app.post('/api/admin/extra-channel-drafts/:id/grant',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;if(req.body?.confirmed!==true)return res.status(400).json({error:'Подтвердите тестовый лимит'});
 try{const id=Number(req.params.id);const r=db.transaction(()=>{const r=extraChannelDrafts.grant(id,req.body.slot_limit,req.body.reason,a.userId);moderators.audit(a.userId,String(id),'extra_channel_test_limit');return r;}).immediate();res.json(r);}catch(e){financeError(res,e);}
});
app.post('/api/admin/extra-channel-drafts/:id/revoke',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;if(req.body?.confirmed!==true)return res.status(400).json({error:'Подтвердите удаление черновика и отзыв лимита'});
 try{const id=Number(req.params.id);db.transaction(()=>{extraChannelDrafts.revoke(id);moderators.audit(a.userId,String(id),'extra_channel_test_limit_revoke');}).immediate();res.json({success:true});}catch(e){financeError(res,e);}
});
app.get('/api/organizer/extra-channel-drafts',(req,res)=>{
 const a=requireUser(req,res);if(!a)return;res.setHeader('Cache-Control','no-store');res.json({...extraChannelDrafts.forUser(a.userId),create_slot_limit:extraChannelDrafts.permit(a.userId)?.slot_limit||0,price_kopecks:extraChannelPrice()});
});
app.post('/api/organizer/extra-channel-drafts/:id',(req,res)=>{
 const a=requireUser(req,res);if(!a)return;
 if(req.body?.confirmed!==true)return res.status(400).json({error:'Подтвердите сохранение черновика'});
 try{const id=Number(req.params.id),ids=req.body.channel_ids;const p=extraChannelDrafts.plan(id,a.userId,ids);res.json(extraChannelDrafts.save(id,a.userId,ids,p.channels));}catch(e){financeError(res,e);}
});

app.get('/api/maintenance/status',(req,res)=>{
 if(!requireUser(req,res))return;res.setHeader('Cache-Control','no-store');res.json({active:['create','ads'].map(k=>maintenance.active(k)).filter(Boolean)});
});
app.get('/api/admin/maintenance',(req,res)=>{
 if(!requireAdmin(req,res))return;res.setHeader('Cache-Control','no-store');
 const count=q=>db.prepare(q).get().n;
 res.json({rows:maintenance.list(),active_draws:count("SELECT COUNT(*) n FROM giveaways WHERE status='active'"),pending_draws:count("SELECT COUNT(*) n FROM giveaways WHERE status='pending'"),enabled_ads:count("SELECT COUNT(*) n FROM rg_ad_creatives WHERE enabled=1"),now_ms:Date.now()});
});
app.post('/api/admin/maintenance',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 try{const id=db.transaction(()=>{const id=maintenance.schedule(req.body||{},a.userId);moderators.audit(a.userId,String(id),'maintenance_schedule');return id;}).immediate();res.status(201).json({id});}catch(e){res.status(e.status||500).json({error:e.status?e.message:'Ошибка сохранения'});}
});
app.post('/api/admin/maintenance/:id/cancel',(req,res)=>{
 const a=requireAdmin(req,res);if(!a)return;
 if(req.body?.confirmed!==true)return res.status(400).json({error:'Подтвердите отмену'});
 const id=Number(req.params.id);const r=db.transaction(()=>{const r=maintenance.cancel(id);if(r.changes)moderators.audit(a.userId,String(id),'maintenance_cancel');return r;}).immediate();
 if(!r.changes)return res.status(409).json({error:'Период уже завершён или отменён'});res.json({success:true});
});

app.get('/api/admin/backup-status',(req,res)=>{
 if(!requireAdmin(req,res))return;res.setHeader('Cache-Control','no-store');
 try{const d=JSON.parse(fs.readFileSync(BACKUP_STATUS_FILE,'utf8'));res.json({ok:d.ok===true,latest:d.latest??null,bytes:d.bytes??null,count:d.count??null,retention_days:d.retention_days??14,files_verified:d.files_verified??null,restore_verified:d.restore_verified===true,failed_at:d.failed_at??null});}catch{res.json({ok:false,restore_verified:false});}
});

// Register after every route, including later feature modules. Do not log request bodies,
// authentication data or upstream response objects from parser errors.
app.use((err,req,res,next)=>{
 if(res.headersSent)return next(err);
 if(err?.type==='entity.parse.failed')return res.status(400).json({error:'Некорректный JSON'});
 if(err?.type==='entity.too.large'||err?.status===413)return res.status(413).json({error:'Данные слишком большие. Уменьшите фотографию и повторите'});
 if(err?.status===415)return res.status(415).json({error:'Неподдерживаемый формат запроса'});
 if(String(err?.message||'').includes('bonus_terms_locked'))return res.status(409).json({error:'Условия утверждённой акции защищены от изменения'});
 console.error('Web request failed:',req.method,err?.name==='TypeError'?'TypeError':'RequestError');
 res.status(500).json({error:'Внутренняя ошибка сервера'});
});

const server = app.listen(RG_PORT, '127.0.0.1', () => console.log('RandGoRus web server: http://127.0.0.1:'+RG_PORT));
void refreshMaxProbe();
const maxProbeTimer=setInterval(()=>void refreshMaxProbe(),60000);
maxProbeTimer.unref();
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.on('error', err => {
  console.error('Web server error:', err);
});

let shuttingDown = false;
function shutdownWeb(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(maxProbeTimer);
  console.log(`RandGoRus web shutdown: ${signal}`);
  const force = setTimeout(() => process.exit(1), 10000);
  force.unref();
  server.close(() => {
    try { db.close(); } catch {}
    clearTimeout(force);
    process.exit(0);
  });
}
process.once('SIGTERM', () => shutdownWeb('SIGTERM'));
process.once('SIGINT', () => shutdownWeb('SIGINT'));

import {isRestricted} from './restrictions.js';
import {normalizeRequiredMaxChannels,MAX_EXTRA_CHANNELS} from './required-max-channels.js';
// Draft planning only. No payments, participation rules or published channel lists are changed.
export function createExtraChannelDrafts(db){
 db.exec(`CREATE TABLE IF NOT EXISTS rg_extra_create_permits(
 organizer_id TEXT PRIMARY KEY,slot_limit INTEGER NOT NULL CHECK(slot_limit BETWEEN 1 AND 3),granted_by TEXT NOT NULL,reason TEXT NOT NULL,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS rg_extra_channel_drafts(
 giveaway_id INTEGER PRIMARY KEY,organizer_id TEXT NOT NULL,slot_limit INTEGER NOT NULL CHECK(slot_limit BETWEEN 1 AND 3),
 selected_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(selected_json) AND json_type(selected_json)='array' AND json_array_length(selected_json)<=slot_limit),
 granted_by TEXT NOT NULL,reason TEXT NOT NULL,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE TRIGGER IF NOT EXISTS rg_extra_channel_drafts_publication_guard BEFORE UPDATE OF status ON giveaways
 WHEN NEW.status='active' AND EXISTS(SELECT 1 FROM rg_extra_channel_drafts d WHERE d.giveaway_id=NEW.id AND json_array_length(d.selected_json)>0)
 BEGIN SELECT RAISE(ABORT,'RG_EXTRA_CHANNELS_DRAFT_ONLY'); END;
 CREATE TRIGGER IF NOT EXISTS rg_extra_channel_drafts_cleanup AFTER DELETE ON giveaways
 BEGIN DELETE FROM rg_extra_channel_drafts WHERE giveaway_id=OLD.id; END;`);
 const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
 const idOk=id=>Number.isSafeInteger(id)&&id>0;
 const chatOk=id=>Number.isSafeInteger(id)&&id!==0;
 const pending=(id,uid)=>{
  if(!idOk(id))fail('Некорректный ID розыгрыша');
  const g=db.prepare('SELECT id,title,status,organizer_id,channel_chat_id,channel_url FROM giveaways WHERE id=?').get(id);
  if(!g||(uid!==undefined&&String(g.organizer_id)!==String(uid)))fail('Розыгрыш не найден',404);
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rg_extra_channel_publications'").get()&&db.prepare('SELECT 1 FROM rg_extra_channel_publications WHERE giveaway_id=?').get(id))fail('Опубликованные обязательные каналы изменять нельзя',409);
  if(g.status!=='pending'||db.prepare('SELECT 1 FROM giveaway_participants WHERE giveaway_id=? LIMIT 1').get(id))fail('Дополнительные каналы доступны только для заявки без участников',409);
  return g;
 };
 const get=id=>db.prepare('SELECT * FROM rg_extra_channel_drafts WHERE giveaway_id=?').get(id);
 const grant=db.transaction((id,limit,reason,actor)=>{
  if(!Number.isInteger(limit)||limit<1||limit>MAX_EXTRA_CHANNELS||typeof reason!=='string'||!reason.trim()||reason.trim().length>300)fail('Укажите лимит от 1 до 3 и причину');
  const g=pending(id),existing=get(id);
  if(!g.organizer_id)fail('У заявки нет организатора',409);
  if(existing&&JSON.parse(existing.selected_json).length>limit)fail('Сначала сократите список выбранных каналов',409);
  db.prepare(`INSERT INTO rg_extra_channel_drafts(giveaway_id,organizer_id,slot_limit,granted_by,reason) VALUES(?,?,?,?,?)
  ON CONFLICT(giveaway_id) DO UPDATE SET slot_limit=excluded.slot_limit,granted_by=excluded.granted_by,reason=excluded.reason,updated_at=CURRENT_TIMESTAMP`).run(id,String(g.organizer_id),limit,String(actor),reason.trim());
  return {giveaway_id:id,slot_limit:limit};
 });
 const available=uid=>db.prepare("SELECT chat_id,title,link FROM channels WHERE owner_user_id=? AND active=1 AND bot_is_admin=1 AND is_channel=1 AND trim(link)<>'' ORDER BY updated_at DESC,chat_id LIMIT 200").all(String(uid)).filter(c=>!isRestricted(db,uid,c.chat_id));
 const plan=(id,uid,ids)=>{
  const g=pending(id,uid),d=get(id);
  if(!d||d.organizer_id!==String(uid))fail('Тестовый лимит не выдан',403);
  if(!Array.isArray(ids)||ids.length>d.slot_limit||ids.some(x=>!chatOk(x))||new Set(ids).size!==ids.length)fail('Проверьте количество и уникальность каналов');
  if(!ids.length)return {g,channels:[]};
  if(ids.some(chat=>isRestricted(db,uid,chat)))fail('Организатор или канал ограничен администратором',409);
  const rows=ids.map(chat=>db.prepare("SELECT chat_id,title,link FROM channels WHERE chat_id=? AND owner_user_id=? AND active=1 AND bot_is_admin=1 AND is_channel=1").get(chat,String(uid)));
  if(rows.some(x=>!x))fail('Выберите только свои подключённые каналы',409);
  let normalized;
  try{normalized=normalizeRequiredMaxChannels({chat_id:g.channel_chat_id,link:g.channel_url},rows);}catch(e){fail(e.message);}
  return {g,channels:normalized.slice(1).map((c,i)=>({...c,title:rows[i].title||c.link}))};
 };
 const save=db.transaction((id,uid,ids,verified)=>{
  const p=plan(id,uid,ids);
  if(JSON.stringify(p.channels)!==JSON.stringify(verified))fail('Данные каналов изменились. Повторите проверку',409);
  db.prepare('UPDATE rg_extra_channel_drafts SET selected_json=?,updated_at=CURRENT_TIMESTAMP WHERE giveaway_id=?').run(JSON.stringify(p.channels),id);
  return {giveaway_id:id,selected:p.channels,activation_enabled:false};
 });
 const revoke=db.transaction(id=>{
  if(!idOk(id))fail('Некорректный ID розыгрыша');
  pending(id);
  if(!db.prepare('DELETE FROM rg_extra_channel_drafts WHERE giveaway_id=?').run(id).changes)fail('Лимит не найден',404);
 });
 const list=()=>db.prepare(`SELECT g.id,g.title,g.organizer_id,g.status,d.slot_limit,d.selected_json,d.reason,d.updated_at FROM giveaways g LEFT JOIN rg_extra_channel_drafts d ON d.giveaway_id=g.id WHERE g.status='pending' AND NOT EXISTS(SELECT 1 FROM giveaway_participants p WHERE p.giveaway_id=g.id) ORDER BY g.id DESC LIMIT 200`).all().map(({selected_json,...r})=>({...r,selected:JSON.parse(selected_json||'[]')}));
 const forUser=uid=>({activation_enabled:false,rows:db.prepare(`SELECT g.id,g.title,g.channel_chat_id,g.channel_url,d.slot_limit,d.selected_json FROM giveaways g JOIN rg_extra_channel_drafts d ON d.giveaway_id=g.id AND d.organizer_id=g.organizer_id WHERE g.organizer_id=? AND g.status='pending' AND NOT EXISTS(SELECT 1 FROM giveaway_participants p WHERE p.giveaway_id=g.id) ORDER BY g.id DESC LIMIT 200`).all(String(uid)).map(({selected_json,...r})=>({...r,selected:JSON.parse(selected_json)})),channels:available(uid)});
 const permit=uid=>db.prepare('SELECT slot_limit,granted_by,reason FROM rg_extra_create_permits WHERE organizer_id=?').get(String(uid));
 const permits=()=>db.prepare('SELECT organizer_id,slot_limit,reason FROM rg_extra_create_permits ORDER BY updated_at DESC LIMIT 200').all();
 const grantCreate=db.transaction((uid,limit,reason,actor)=>{
  if(typeof uid!=='string'||!idOk(Number(uid))||!/^\d+$/.test(uid)||!Number.isInteger(limit)||limit<1||limit>MAX_EXTRA_CHANNELS||typeof reason!=='string'||!reason.trim()||reason.trim().length>300)fail('Проверьте MAX ID, лимит и причину');
  if(!db.prepare('SELECT 1 FROM users WHERE max_user_id=?').get(uid))fail('Пользователь не зарегистрирован',404);
  db.prepare('INSERT INTO rg_extra_create_permits(organizer_id,slot_limit,granted_by,reason) VALUES(?,?,?,?) ON CONFLICT(organizer_id) DO UPDATE SET slot_limit=excluded.slot_limit,granted_by=excluded.granted_by,reason=excluded.reason,updated_at=CURRENT_TIMESTAMP').run(uid,limit,String(actor),reason.trim());
 });
 const revokeCreate=uid=>{if(!db.prepare('DELETE FROM rg_extra_create_permits WHERE organizer_id=?').run(String(uid)).changes)fail('Лимит не найден',404);};
 const checkCreate=(uid,ids,primary)=>{
  if(!Array.isArray(ids)||ids.length>MAX_EXTRA_CHANNELS||ids.some(x=>!chatOk(x))||new Set(ids).size!==ids.length)fail('Проверьте дополнительные каналы');
  if(!ids.length)return [];
  if(ids.some(chat=>isRestricted(db,uid,chat)))fail('Организатор или канал ограничен администратором',409);
  const d=permit(uid);if(!d)fail('Тестовый лимит на создание не выдан',403);
  if(ids.length>d.slot_limit)fail('Лимит дополнительных каналов превышен',409);
  const rows=ids.map(chat=>db.prepare("SELECT chat_id,title,link FROM channels WHERE chat_id=? AND owner_user_id=? AND active=1 AND bot_is_admin=1 AND is_channel=1").get(chat,String(uid)));
  if(rows.some(x=>!x))fail('Выберите только свои подключённые каналы',409);
  try{return normalizeRequiredMaxChannels(primary,rows).slice(1).map((c,i)=>({...c,title:rows[i].title||c.link}));}catch(e){fail(e.message);}
 };
 // Called inside the creation transaction; a grant is used only once and rolls back on failure.
 const attachCreate=(id,uid,ids)=>{
  if(!db.inTransaction)throw Error('Creation transaction required');
  if(!ids.length)return;
  const g=pending(id,uid),channels=checkCreate(uid,ids,{chat_id:g.channel_chat_id,link:g.channel_url}),d=permit(uid);
  grant(id,d.slot_limit,d.reason,d.granted_by);save(id,uid,ids,channels);
  revokeCreate(uid);
 };
 const hasSelection=id=>!!db.prepare('SELECT 1 FROM rg_extra_channel_drafts WHERE giveaway_id=? AND json_array_length(selected_json)>0').get(id);
 return {permit,permits,grantCreate:(...a)=>grantCreate.immediate(...a),revokeCreate,checkCreate,attachCreate,hasSelection,grant:(...a)=>grant.immediate(...a),plan,save:(...a)=>save.immediate(...a),revoke:(...a)=>revoke.immediate(...a),list,forUser};
}

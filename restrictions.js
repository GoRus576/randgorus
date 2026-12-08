const activeSQL="platform='MAX' AND revoked_at IS NULL AND (expires_ms IS NULL OR expires_ms>unixepoch('now')*1000)";
export function initializeRestrictions(db){
 db.transaction(()=>{
  db.exec(`CREATE TABLE IF NOT EXISTS rg_blocks(id INTEGER PRIMARY KEY,platform TEXT NOT NULL,kind TEXT NOT NULL,target_id TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,revoked_at TEXT,revoke_reason TEXT);`);
  const columns=db.pragma('table_info(rg_blocks)').map(c=>c.name);
  for(const [name,type] of [['expires_ms','INTEGER'],['created_by','TEXT'],['revoked_by','TEXT'],['request_key','TEXT'],['report_id','INTEGER']]){
   if(!columns.includes(name))db.exec('ALTER TABLE rg_blocks ADD COLUMN '+name+' '+type);
  }
  db.exec(`DROP INDEX IF EXISTS rg_blocks_active;
   CREATE INDEX IF NOT EXISTS rg_blocks_lookup ON rg_blocks(platform,kind,target_id,expires_ms) WHERE revoked_at IS NULL;
   CREATE UNIQUE INDEX IF NOT EXISTS rg_blocks_request ON rg_blocks(created_by,request_key) WHERE request_key IS NOT NULL;
   DROP TRIGGER IF EXISTS rg_block_new_giveaway;
   DROP TRIGGER IF EXISTS rg_block_publish;
   CREATE TRIGGER rg_block_new_giveaway BEFORE INSERT ON giveaways WHEN EXISTS(SELECT 1 FROM rg_blocks WHERE ${activeSQL} AND ((kind='organizer' AND target_id=CAST(NEW.organizer_id AS TEXT)) OR (kind='channel' AND target_id=CAST(NEW.channel_chat_id AS TEXT)))) BEGIN SELECT RAISE(ABORT,'RG_BLOCKED'); END;
   CREATE TRIGGER rg_block_publish BEFORE UPDATE OF status ON giveaways WHEN NEW.status='active' AND OLD.status IN ('pending','rejected') AND EXISTS(SELECT 1 FROM rg_blocks WHERE ${activeSQL} AND ((kind='organizer' AND target_id=CAST(NEW.organizer_id AS TEXT)) OR (kind='channel' AND target_id=CAST(NEW.channel_chat_id AS TEXT)))) BEGIN SELECT RAISE(ABORT,'RG_BLOCKED'); END;
   CREATE TRIGGER IF NOT EXISTS rg_block_duplicate_guard BEFORE INSERT ON rg_blocks WHEN EXISTS(SELECT 1 FROM rg_blocks WHERE ${activeSQL} AND kind=NEW.kind AND target_id=NEW.target_id) BEGIN SELECT RAISE(ABORT,'RG_BLOCK_EXISTS'); END;
   CREATE TRIGGER IF NOT EXISTS rg_block_no_delete BEFORE DELETE ON rg_blocks BEGIN SELECT RAISE(ABORT,'restriction_history_locked'); END;
   CREATE TRIGGER IF NOT EXISTS rg_block_terms_lock BEFORE UPDATE ON rg_blocks WHEN
    NEW.id IS NOT OLD.id OR NEW.platform IS NOT OLD.platform OR NEW.kind IS NOT OLD.kind OR NEW.target_id IS NOT OLD.target_id OR NEW.reason IS NOT OLD.reason OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_ms IS NOT OLD.expires_ms OR NEW.created_by IS NOT OLD.created_by OR NEW.request_key IS NOT OLD.request_key OR NEW.report_id IS NOT OLD.report_id OR OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR COALESCE(trim(NEW.revoke_reason),'')='' OR COALESCE(NEW.revoked_by,'')=''
   BEGIN SELECT RAISE(ABORT,'restriction_history_locked'); END;`);
 }).immediate();
}
export function isRestricted(db,owner,chat){
 return !!db.prepare("SELECT 1 FROM rg_blocks WHERE "+activeSQL+" AND ((kind='organizer' AND target_id=?) OR (kind='channel' AND target_id=?)) LIMIT 1").get(String(owner),String(chat));
}
export function createRestrictions(db,{owner,moderators,notify=()=>false}){
 const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
 const clock=()=>db.prepare("SELECT unixepoch('now')*1000 t").get().t;
 const keyOk=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{16,100}$/.test(v);
 const reason=v=>{if(typeof v!=='string'||!v.trim()||v.trim().length>500)fail('Укажите причину до 500 символов');return v.trim();};
 const targetOwner=(kind,id)=>{
  if(kind==='organizer')return db.prepare('SELECT max_user_id uid FROM users WHERE max_user_id=?').get(id)?.uid;
  return db.prepare('SELECT owner_user_id uid FROM channels WHERE chat_id=?').get(Number(id))?.uid;
 };
 const allow=(actor,right)=>{if(!moderators.has(actor,right))fail('Недостаточно прав',403);};
 const targetGuard=(actor,kind,id)=>{
  const uid=targetOwner(kind,id);
  if(!uid)fail('Пользователь или канал не найден',404);
  if(kind==='organizer'&&id===owner)fail('Владельца нельзя ограничить',403);
  if(actor!==owner&&(String(uid)===owner||String(uid)===actor||moderators.rights(uid).length))fail('Ограничения для владельца и модераторов доступны только владельцу',403);
  return String(uid);
 };
 const view=(r,t=clock())=>({...r,state:r.revoked_at?'revoked':r.expires_ms!==null&&r.expires_ms<=t?'expired':'active'});
 const add=db.transaction((actor,b)=>{
  actor=String(actor);allow(actor,'blocks_add');
  const kind=b.kind,id=typeof b.target_id==='string'?b.target_id.trim():'',text=reason(b.reason),days=b.duration_days,key=b.request_key,reportId=b.report_id??null;
  if(b.confirmed!==true||!['organizer','channel'].includes(kind)||!(/^-?[1-9]\d{0,15}$/.test(id))||!Number.isSafeInteger(Number(id))||(kind==='organizer'&&Number(id)<1)||!keyOk(key)||![null,1,7,30,90].includes(days))fail('Проверьте ID, срок и подтверждение');
  if(actor!==owner&&(days===null||days===90))fail('Модератор может ограничить на 1, 7 или 30 суток',403);
  const old=db.prepare('SELECT * FROM rg_blocks WHERE created_by=? AND request_key=?').get(actor,key);
  if(old){const oldDays=old.expires_ms===null?null:(old.expires_ms-Date.parse(old.created_at.replace(' ','T')+'Z'))/86400000;
   if(old.kind!==kind||old.target_id!==id||old.reason!==text||oldDays!==days||old.report_id!==reportId)fail('Ключ уже использован',409);
   return {id:old.id,duplicate:true};}
  const uid=targetGuard(actor,kind,id);
  if(reportId!==null){
   if(!Number.isSafeInteger(reportId)||reportId<=0)fail('Некорректный номер жалобы');
   if(!moderators.has(actor,'reports'))fail('Нет права просмотра жалоб',403);
   const report=db.prepare("SELECT g.organizer_id,g.channel_chat_id FROM giveaway_reports r JOIN rg_report_decisions d ON d.report_id=r.id JOIN giveaways g ON g.id=r.giveaway_id WHERE r.id=? AND d.outcome='confirmed'").get(reportId);
   if(!report||String(kind==='organizer'?report.organizer_id:report.channel_chat_id)!==id)fail('Жалоба не подтверждена или относится к другому объекту',409);
  }
  if(db.prepare('SELECT 1 FROM rg_blocks WHERE '+activeSQL+' AND kind=? AND target_id=?').get(kind,id))fail('Ограничение уже действует',409);
  const t=clock(),end=days===null?null:t+days*86400000;
  const row=Number(db.prepare("INSERT INTO rg_blocks(platform,kind,target_id,reason,created_at,expires_ms,created_by,request_key,report_id) VALUES('MAX',?,?,?,datetime(?/1000,'unixepoch'),?,?,?,?)").run(kind,id,text,t,end,actor,key,reportId).lastInsertRowid);
  moderators.audit(actor,String(row),'block_add',[],[kind,id,days,reportId]);
  if(!notify('restriction:'+row+':created',uid,'RandGoRus: ограничено создание и новая публикация розыгрышей. Подробности в профиле. Действующие розыгрыши не изменены.','plain'))throw Error('Restriction notification not queued');
  return {id:row,duplicate:false};
 });
 const revoke=db.transaction((actor,id,b)=>{
  actor=String(actor);allow(actor,'blocks_revoke');
  const text=reason(b.reason);if(b.confirmed!==true||!Number.isSafeInteger(id)||id<1)fail('Подтвердите снятие ограничения');
  const r=db.prepare("SELECT * FROM rg_blocks WHERE id=? AND platform='MAX'").get(id);if(!r)fail('Ограничение не найдено',404);
  if(actor!==owner&&(!r.created_by||r.created_by===owner))fail('Ограничение владельца может снять только владелец',403);
  if(actor!==owner)targetGuard(actor,r.kind,r.target_id);
  if(r.revoked_at){if(r.revoked_by===actor&&r.revoke_reason===text)return {success:true,duplicate:true};fail('Ограничение уже снято',409);}
  if(view(r).state==='expired')fail('Срок ограничения уже истёк',409);
  db.prepare('UPDATE rg_blocks SET revoked_at=CURRENT_TIMESTAMP,revoke_reason=?,revoked_by=? WHERE id=?').run(text,actor,id);
  moderators.audit(actor,String(id),'block_revoke');
  const uid=targetOwner(r.kind,r.target_id);
  if(uid&&!notify('restriction:'+id+':revoked',uid,'RandGoRus: ограничение на новые розыгрыши снято.','plain'))throw Error('Restriction notification not queued');
  return {success:true,duplicate:false};
 });
 const list=(actor,status='active',before=Number.MAX_SAFE_INTEGER)=>{
  actor=String(actor);if(!moderators.has(actor,'blocks_add')&&!moderators.has(actor,'blocks_revoke'))fail('Недостаточно прав',403);
  if(!['active','expired','revoked','all'].includes(status)||!Number.isSafeInteger(before)||before<1)fail('Некорректный фильтр');
  const filter={active:activeSQL,expired:"platform='MAX' AND revoked_at IS NULL AND expires_ms<=unixepoch('now')*1000",revoked:"platform='MAX' AND revoked_at IS NOT NULL",all:"platform='MAX'"}[status];
  const rows=db.prepare('SELECT * FROM rg_blocks WHERE '+filter+' AND id<? ORDER BY id DESC LIMIT 51').all(before),t=clock();
  return {rows:rows.slice(0,50).map(r=>{const x=view(r,t),uid=targetOwner(r.kind,r.target_id);delete x.request_key;if(!moderators.has(actor,'reports'))delete x.report_id;
   x.can_revoke=x.state==='active'&&moderators.has(actor,'blocks_revoke')&&(actor===owner||!!r.created_by&&r.created_by!==owner&&!!uid&&uid!==actor&&uid!==owner&&!moderators.rights(uid).length);return x;}),next_before:rows.length>50?rows[49].id:null};
 };
 const mine=uid=>db.prepare("SELECT id,kind,target_id,reason,created_at,expires_ms FROM rg_blocks WHERE "+activeSQL+" AND ((kind='organizer' AND target_id=?) OR (kind='channel' AND EXISTS(SELECT 1 FROM channels c WHERE CAST(c.chat_id AS TEXT)=rg_blocks.target_id AND c.owner_user_id=?))) ORDER BY id DESC LIMIT 100").all(String(uid),String(uid));
 return {add:(...a)=>add.immediate(...a),revoke:(...a)=>revoke.immediate(...a),list,mine};
}

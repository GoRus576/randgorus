export const REPORT_REASONS=Object.freeze({
 scam:'Похоже на обман',forbidden:'Запрещённый приз',rules:'Нарушены условия',
 channel:'Проблема с каналом',prize_not_received:'Приз не получен',other:'Другая причина'
});
export function createGiveawayReports(db,{notify=()=>{},event=()=>{},metric=()=>{},audit=()=>{},owner,ready=()=>true,now=()=>Date.now()}){
 db.exec(`CREATE TABLE IF NOT EXISTS rg_report_decisions(
 report_id INTEGER PRIMARY KEY REFERENCES giveaway_reports(id),
 actor_id TEXT NOT NULL,outcome TEXT NOT NULL CHECK(outcome IN ('confirmed','not_confirmed','insufficient')),
 explanation TEXT NOT NULL CHECK(length(trim(explanation)) BETWEEN 5 AND 1000),
 decided_ms INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS rg_reports_rate ON giveaway_reports(user_id,created_at);
 CREATE INDEX IF NOT EXISTS rg_reports_status_id ON giveaway_reports(status,id);
 CREATE TRIGGER IF NOT EXISTS rg_report_decision_insert BEFORE INSERT ON rg_report_decisions
 WHEN NOT EXISTS(SELECT 1 FROM giveaway_reports WHERE id=NEW.report_id AND status<>'closed')
 BEGIN SELECT RAISE(ABORT,'invalid_report_decision'); END;
 CREATE TRIGGER IF NOT EXISTS rg_report_close_guard BEFORE UPDATE OF status ON giveaway_reports
 WHEN NEW.status='closed' AND OLD.status<>'closed' AND NOT EXISTS(SELECT 1 FROM rg_report_decisions WHERE report_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'report_decision_required'); END;
 CREATE TRIGGER IF NOT EXISTS rg_report_decision_update BEFORE UPDATE ON rg_report_decisions BEGIN SELECT RAISE(ABORT,'report_decision_locked'); END;
 CREATE TRIGGER IF NOT EXISTS rg_report_decision_delete BEFORE DELETE ON rg_report_decisions BEGIN SELECT RAISE(ABORT,'report_decision_locked'); END;
 CREATE TRIGGER IF NOT EXISTS rg_reported_giveaway_delete BEFORE DELETE ON giveaways
 WHEN EXISTS(SELECT 1 FROM giveaway_reports WHERE giveaway_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'giveaway_report_history_locked'); END;
 CREATE TRIGGER IF NOT EXISTS rg_report_history_lock BEFORE UPDATE ON giveaway_reports
 WHEN NEW.id IS NOT OLD.id OR NEW.giveaway_id IS NOT OLD.giveaway_id OR NEW.user_id IS NOT OLD.user_id
 OR NEW.reason_code IS NOT OLD.reason_code OR NEW.reason_text IS NOT OLD.reason_text OR NEW.created_at IS NOT OLD.created_at
 OR OLD.status='closed'
 BEGIN SELECT RAISE(ABORT,'report_history_locked'); END;
 `);
 const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
 const idOk=x=>Number.isSafeInteger(x)&&x>0;
 const get=id=>db.prepare('SELECT * FROM giveaway_reports WHERE id=?').get(id);
 const create=db.transaction((gid,uid,code,reason='')=>{
  uid=String(uid);
  if(!idOk(gid)||!/^\d+$/.test(uid)||!Object.hasOwn(REPORT_REASONS,code))fail('Выберите причину жалобы');
  if(typeof reason!=='string'||reason.trim().length>1000)fail('Описание должно быть не длиннее 1000 символов');
  const message=reason.trim();
  if(code==='other'&&message.length<5)fail('Опишите причину подробнее');
  const g=db.prepare('SELECT * FROM giveaways WHERE id=?').get(gid);
  if(!g||!['active','finished','completed'].includes(g.status)||!ready(g))fail('Розыгрыш недоступен для жалобы',404);
  if(String(g.organizer_id)===uid)fail('Организатор не может жаловаться на свой розыгрыш',403);
  const t=now();
  const old=db.prepare("SELECT id FROM giveaway_reports WHERE giveaway_id=? AND user_id=? AND (status<>'closed' OR unixepoch(created_at)*1000>=?) ORDER BY id DESC LIMIT 1").get(gid,uid,t-86400000);
  if(old)return {ok:true,id:old.id,duplicate:true,message:'Ваша жалоба уже принята'};
  if(db.prepare('SELECT COUNT(*) n FROM giveaway_reports WHERE user_id=? AND unixepoch(created_at)*1000>=?').get(uid,t-86400000).n>=10)fail('Слишком много жалоб. Попробуйте позже',429);
  const id=Number(db.prepare("INSERT INTO giveaway_reports(giveaway_id,user_id,reason_code,reason_text,status,created_at) VALUES(?,?,?,?,'new',datetime(?/1000,'unixepoch'))").run(gid,uid,code,message||REPORT_REASONS[code],t).lastInsertRowid);
  metric(gid,'report',uid);event(gid,'reported',uid,{report_id:id,reason_code:code});
  notify('report:'+id+':new',owner,'⚠️ Новая жалоба RandGoRus №'+id+'. Откройте раздел жалоб.','plain');
  return {ok:true,id,duplicate:false,message:'Жалоба принята. Модератор проверит розыгрыш'};
 });
 const resolve=db.transaction((id,actor,b)=>{
  if(!idOk(id)||b.confirmed!==true||!['confirmed','not_confirmed','insufficient'].includes(b.outcome)||typeof b.explanation!=='string'||b.explanation.trim().length<5||b.explanation.trim().length>1000)fail('Укажите решение, пояснение и подтвердите');
  const r=get(id);if(!r)fail('Жалоба не найдена',404);
  const old=db.prepare('SELECT * FROM rg_report_decisions WHERE report_id=?').get(id);
  if(old){if(old.actor_id===String(actor)&&old.outcome===b.outcome&&old.explanation===b.explanation.trim())return {success:true,duplicate:true};fail('Решение уже зафиксировано',409);}
  if(r.status==='closed')fail('Жалоба уже закрыта',409);
  db.prepare('INSERT INTO rg_report_decisions VALUES(?,?,?,?,?)').run(id,String(actor),b.outcome,b.explanation.trim(),now());
  db.prepare("UPDATE giveaway_reports SET status='closed' WHERE id=?").run(id);
  event(r.giveaway_id,'report_closed',String(actor),{report_id:id,outcome:b.outcome});
  audit(String(actor),String(id),'report_resolve');
  notify('report:'+id+':resolved',r.user_id,'⚠️ Жалоба RandGoRus №'+id+' рассмотрена. Решение доступно в приложении.','plain');
  return {success:true,duplicate:false};
 });
 const list=(uid,staff,status='open',before=Number.MAX_SAFE_INTEGER)=>{
  if(!idOk(before)||!['open','closed','all'].includes(status))fail('Некорректный фильтр');
  const rows=db.prepare(`SELECT r.id,r.giveaway_id,r.reason_code,r.reason_text,r.status,r.created_at,
   g.title,g.organizer_id${staff?',r.user_id,g.status giveaway_status':''},
   d.outcome,d.explanation,d.decided_ms${staff?',d.actor_id':''}
   FROM giveaway_reports r LEFT JOIN giveaways g ON g.id=r.giveaway_id
   LEFT JOIN rg_report_decisions d ON d.report_id=r.id
   WHERE ${staff?'1=1':'r.user_id=?'} AND ${status==='all'?'1=1':status==='closed'?"r.status='closed'":"r.status<>'closed'"} AND r.id<? ORDER BY r.id DESC LIMIT 51`).all(...(staff?[]:[String(uid)]),before);
  // Do not expose organizer identifiers or staff identifiers to complainants.
  if(!staff)for(const r of rows)delete r.organizer_id;
  return {rows:rows.slice(0,50),next_before:rows.length>50?rows[49].id:null};
 };
 return {create:(...a)=>create.immediate(...a),resolve:(...a)=>resolve.immediate(...a),list};
}

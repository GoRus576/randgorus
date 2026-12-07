// Manual, owner-approved promotional display. Does not change the giveaway or its draw.
export function createGiveawayPromotion(db,{isEligible,endMs,now=()=>Date.now()}){
 db.exec(`CREATE TABLE IF NOT EXISTS rg_giveaway_promotion(
 id INTEGER PRIMARY KEY,giveaway_id INTEGER NOT NULL,starts_ms INTEGER NOT NULL,ends_ms INTEGER NOT NULL,
 advertiser TEXT NOT NULL,erid TEXT NOT NULL,actor_id TEXT NOT NULL,request_key TEXT NOT NULL UNIQUE,
 cancelled_ms INTEGER,cancel_reason TEXT,created_ms INTEGER NOT NULL,
 CHECK(ends_ms>starts_ms),CHECK(length(advertiser)>0),CHECK(length(erid)>0));
 CREATE INDEX IF NOT EXISTS rg_giveaway_promotion_window ON rg_giveaway_promotion(starts_ms,ends_ms);
 CREATE TABLE IF NOT EXISTS rg_giveaway_promotion_daily(promotion_id INTEGER NOT NULL REFERENCES rg_giveaway_promotion(id),day TEXT NOT NULL,views INTEGER NOT NULL DEFAULT 0,clicks INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(promotion_id,day));
 CREATE TABLE IF NOT EXISTS rg_giveaway_promotion_seen(promotion_id INTEGER NOT NULL REFERENCES rg_giveaway_promotion(id),day TEXT NOT NULL,viewer TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('view','click')),PRIMARY KEY(promotion_id,day,viewer,kind));
 CREATE TRIGGER IF NOT EXISTS rg_giveaway_promotion_no_delete BEFORE DELETE ON rg_giveaway_promotion BEGIN SELECT RAISE(ABORT,'promotion_history_locked'); END;
 CREATE TRIGGER IF NOT EXISTS rg_giveaway_promotion_lock BEFORE UPDATE ON rg_giveaway_promotion WHEN NEW.id IS NOT OLD.id OR NEW.giveaway_id IS NOT OLD.giveaway_id OR NEW.starts_ms IS NOT OLD.starts_ms OR NEW.ends_ms IS NOT OLD.ends_ms OR NEW.advertiser IS NOT OLD.advertiser OR NEW.erid IS NOT OLD.erid OR NEW.actor_id IS NOT OLD.actor_id OR NEW.request_key IS NOT OLD.request_key OR NEW.created_ms IS NOT OLD.created_ms OR OLD.cancelled_ms IS NOT NULL OR NEW.cancelled_ms IS NULL OR COALESCE(NEW.cancel_reason,'')='' BEGIN SELECT RAISE(ABORT,'promotion_history_locked'); END;`);
 const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
 const getGiveaway=id=>db.prepare('SELECT * FROM giveaways WHERE id=?').get(id);
 const clean=(v,n)=>typeof v==='string'&&v.trim().length<=n?v.trim():'';
 const active=(r,t=now())=>{if(!r||r.cancelled_ms!==null||r.starts_ms>t||r.ends_ms<=t)return false;const g=getGiveaway(r.giveaway_id);return !!g&&isEligible(g)&&Number.isFinite(endMs(g))&&endMs(g)>t;};
 const pick=()=>{const t=now();return db.prepare('SELECT * FROM rg_giveaway_promotion WHERE cancelled_ms IS NULL AND starts_ms<=? AND ends_ms>? ORDER BY id').all(t,t).find(r=>active(r,t));};
 const list=()=>db.prepare(`SELECT p.*,g.title giveaway_title,g.status giveaway_status,COALESCE((SELECT SUM(views) FROM rg_giveaway_promotion_daily d WHERE d.promotion_id=p.id),0) views,COALESCE((SELECT SUM(clicks) FROM rg_giveaway_promotion_daily d WHERE d.promotion_id=p.id),0) clicks FROM rg_giveaway_promotion p LEFT JOIN giveaways g ON g.id=p.giveaway_id ORDER BY p.id DESC LIMIT 200`).all().map(r=>({...r,active:active(r)}));
 const schedule=db.transaction((b,actor)=>{
  const id=b.giveaway_id,start=b.starts_ms,end=b.ends_ms,t=now(),advertiser=clean(b.advertiser,200),erid=clean(b.erid,200),key=clean(b.request_key,100);
  if(b.confirmed!==true||!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||!advertiser||!/^[A-Za-z0-9_-]+$/.test(erid)||!/^[a-zA-Z0-9_-]{16,100}$/.test(key))fail('Проверьте розыгрыш, сроки, маркировку и подтверждение');
  const previous=db.prepare('SELECT * FROM rg_giveaway_promotion WHERE request_key=?').get(key);
  if(previous){if(previous.giveaway_id!==id||previous.starts_ms!==start||previous.ends_ms!==end||previous.advertiser!==advertiser||previous.erid!==erid)fail('Ключ уже использован',409);return {id:previous.id,duplicate:true};}
  if(start<t-60000||end<=Math.max(t,start)||end-start>30*86400000)fail('Укажите будущий период не более 30 суток');
  const g=getGiveaway(id);if(!g||!isEligible(g)||!Number.isFinite(endMs(g))||end>endMs(g))fail('Выберите действующий опубликованный розыгрыш; период не должен выходить за дату его окончания',409);
  if(db.prepare('SELECT 1 FROM rg_giveaway_promotion WHERE cancelled_ms IS NULL AND starts_ms<? AND ends_ms>?').get(end,start))fail('На этот период уже запланировано продвижение',409);
  const r=db.prepare('INSERT INTO rg_giveaway_promotion(giveaway_id,starts_ms,ends_ms,advertiser,erid,actor_id,request_key,created_ms) VALUES(?,?,?,?,?,?,?,?)').run(id,start,end,advertiser,erid,String(actor),key,t);
  return {id:Number(r.lastInsertRowid),duplicate:false};
 });
 const cancel=db.transaction((id,reason)=>{reason=clean(reason,300);if(!Number.isSafeInteger(id)||id<1||!reason)fail('Укажите причину остановки');const t=now();if(!db.prepare('UPDATE rg_giveaway_promotion SET cancelled_ms=?,cancel_reason=? WHERE id=? AND cancelled_ms IS NULL AND ends_ms>?').run(t,reason,id,t).changes)fail('Действующее размещение не найдено',404);});
 const record=db.transaction((id,viewer,kind)=>{
  if(!['view','click'].includes(kind))return false;
  const r=db.prepare('SELECT * FROM rg_giveaway_promotion WHERE id=?').get(id),t=now();
  if(!active(r,t))return false;
  const day=new Date(t+10800000).toISOString().slice(0,10);
  if(kind==='click'&&!db.prepare("SELECT 1 FROM rg_giveaway_promotion_seen WHERE promotion_id=? AND day=? AND viewer=? AND kind='view'").get(id,day,viewer))return false;
  if(db.prepare('INSERT OR IGNORE INTO rg_giveaway_promotion_seen VALUES(?,?,?,?)').run(id,day,viewer,kind).changes){
   db.prepare('INSERT OR IGNORE INTO rg_giveaway_promotion_daily(promotion_id,day) VALUES(?,?)').run(id,day);
   db.prepare(kind==='view'?'UPDATE rg_giveaway_promotion_daily SET views=views+1 WHERE promotion_id=? AND day=?':'UPDATE rg_giveaway_promotion_daily SET clicks=clicks+1 WHERE promotion_id=? AND day=?').run(id,day);
  }
  db.prepare('DELETE FROM rg_giveaway_promotion_seen WHERE day<?').run(day);
  return true;
 });
 return {pick,list,active,schedule:(...a)=>schedule.immediate(...a),cancel:(...a)=>cancel.immediate(...a),record:(...a)=>record.immediate(...a)};
}

export function createOrganizerAccess(db,now=()=>Date.now()){
 db.exec(`CREATE TABLE IF NOT EXISTS rg_organizer_access(
 id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, tariff_id INTEGER NOT NULL, title TEXT NOT NULL,
 feature TEXT NOT NULL CHECK(feature='analytics'), duration_days INTEGER NOT NULL CHECK(duration_days BETWEEN 1 AND 3650),
 draw_limit INTEGER NOT NULL CHECK(draw_limit BETWEEN 1 AND 1000), starts_ms INTEGER NOT NULL, ends_ms INTEGER NOT NULL,
 actor_id TEXT NOT NULL, reason TEXT NOT NULL, source TEXT NOT NULL CHECK(source='owner_test'),
 revoked_ms INTEGER, revoke_reason TEXT, request_key TEXT NOT NULL UNIQUE,
 CHECK(ends_ms=starts_ms+duration_days*86400000));
 CREATE INDEX IF NOT EXISTS rg_organizer_access_lookup ON rg_organizer_access(user_id,feature,ends_ms);
 CREATE TABLE IF NOT EXISTS rg_organizer_access_usage(grant_id INTEGER NOT NULL REFERENCES rg_organizer_access(id),giveaway_id INTEGER NOT NULL,used_ms INTEGER NOT NULL,PRIMARY KEY(grant_id,giveaway_id));
 CREATE TRIGGER IF NOT EXISTS rg_access_no_delete BEFORE DELETE ON rg_organizer_access BEGIN SELECT RAISE(ABORT,'access_history_locked'); END;
 CREATE TRIGGER IF NOT EXISTS rg_access_terms_lock BEFORE UPDATE ON rg_organizer_access WHEN
 NEW.id IS NOT OLD.id OR NEW.user_id IS NOT OLD.user_id OR NEW.tariff_id IS NOT OLD.tariff_id OR NEW.title IS NOT OLD.title OR NEW.feature IS NOT OLD.feature OR NEW.duration_days IS NOT OLD.duration_days OR NEW.draw_limit IS NOT OLD.draw_limit OR NEW.starts_ms IS NOT OLD.starts_ms OR NEW.ends_ms IS NOT OLD.ends_ms OR NEW.actor_id IS NOT OLD.actor_id OR NEW.reason IS NOT OLD.reason OR NEW.source IS NOT OLD.source OR NEW.request_key IS NOT OLD.request_key OR OLD.revoked_ms IS NOT NULL OR NEW.revoked_ms IS NULL OR COALESCE(NEW.revoke_reason,'')=''
 BEGIN SELECT RAISE(ABORT,'access_history_locked'); END;
 CREATE TRIGGER IF NOT EXISTS rg_access_usage_no_update BEFORE UPDATE ON rg_organizer_access_usage BEGIN SELECT RAISE(ABORT,'access_usage_locked'); END;
 CREATE TRIGGER IF NOT EXISTS rg_access_usage_no_delete BEFORE DELETE ON rg_organizer_access_usage BEGIN SELECT RAISE(ABORT,'access_usage_locked'); END;
 CREATE TRIGGER IF NOT EXISTS rg_access_usage_guard BEFORE INSERT ON rg_organizer_access_usage WHEN NOT EXISTS(
 SELECT 1 FROM rg_organizer_access a JOIN giveaways g ON g.id=NEW.giveaway_id AND g.organizer_id=a.user_id
 WHERE a.id=NEW.grant_id AND a.revoked_ms IS NULL AND NEW.used_ms>=a.starts_ms AND NEW.used_ms<a.ends_ms
 AND (SELECT COUNT(*) FROM rg_organizer_access_usage u WHERE u.grant_id=a.id)<a.draw_limit)
 BEGIN SELECT RAISE(ABORT,'access_usage_invalid'); END;`);
 const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
 const idValid=id=>Number.isSafeInteger(id)&&id>0;
 const clean=(x,n)=>typeof x==='string'&&x.trim().length<=n?x.trim():'';
 const summary=(uid)=>db.prepare(`SELECT a.id,a.title,a.feature,a.duration_days,a.draw_limit,a.starts_ms,a.ends_ms,a.revoked_ms,a.source,
 (SELECT COUNT(*) FROM rg_organizer_access_usage u WHERE u.grant_id=a.id) used_draws FROM rg_organizer_access a WHERE a.user_id=? ORDER BY a.id DESC LIMIT 100`).all(String(uid));
 const list=()=>db.prepare(`SELECT a.*,(SELECT COUNT(*) FROM rg_organizer_access_usage u WHERE u.grant_id=a.id) used_draws FROM rg_organizer_access a ORDER BY a.id DESC LIMIT 200`).all();
 const grant=db.transaction((b,actor)=>{
 const uid=String(b.user_id||''),tid=b.tariff_id,limit=b.draw_limit,reason=clean(b.reason,300),key=clean(b.request_key,100);
 if(!/^[1-9]\d{0,15}$/.test(uid)||!idValid(Number(uid))||!idValid(tid)||!Number.isInteger(limit)||limit<1||limit>1000||!reason||!/^[a-zA-Z0-9_-]{16,100}$/.test(key)||b.confirmed!==true)fail('Проверьте ID, тариф, лимит и подтверждение');
 const old=db.prepare('SELECT * FROM rg_organizer_access WHERE request_key=?').get(key);
 if(old){if(old.user_id!==uid||old.tariff_id!==tid||old.draw_limit!==limit||old.reason!==reason)fail('Ключ уже использован',409);return {id:old.id,duplicate:true};}
 if(!db.prepare('SELECT 1 FROM users WHERE max_user_id=?').get(uid))fail('Пользователь не зарегистрирован',404);
 const t=db.prepare("SELECT * FROM rg_tariff_drafts WHERE id=? AND kind='organizer' AND archived_at IS NULL").get(tid);
 if(!t||!Number.isInteger(t.duration_days)||t.duration_days<1||t.duration_days>3650)fail('Укажите срок в черновике тарифа');
 const start=now(),end=start+t.duration_days*86400000;
 if(db.prepare("SELECT 1 FROM rg_organizer_access WHERE user_id=? AND feature='analytics' AND revoked_ms IS NULL AND ends_ms>?").get(uid,start))fail('У пользователя уже есть действующий доступ',409);
 const ins=db.prepare("INSERT INTO rg_organizer_access(user_id,tariff_id,title,feature,duration_days,draw_limit,starts_ms,ends_ms,actor_id,reason,source,request_key) VALUES(?,?,?,'analytics',?,?,?,?,?,?,'owner_test',?)").run(uid,tid,t.title,t.duration_days,limit,start,end,String(actor),reason,key);
 return {id:Number(ins.lastInsertRowid),duplicate:false};
 });
 const revoke=db.transaction((id,reason)=>{
 reason=clean(reason,300);if(!idValid(id)||!reason)fail('Укажите причину отзыва');
 const result=db.prepare('UPDATE rg_organizer_access SET revoked_ms=?,revoke_reason=? WHERE id=? AND revoked_ms IS NULL AND ends_ms>?').run(now(),reason,id,now());
 if(!result.changes)fail('Действующий доступ не найден',404);
 });
 const activeAccess=(uid,t=now())=>db.prepare("SELECT * FROM rg_organizer_access WHERE user_id=? AND feature='analytics' AND revoked_ms IS NULL AND starts_ms<=? AND ends_ms>? ORDER BY id DESC LIMIT 1").get(String(uid),t,t);
 const listGiveaways=(uid,before=Number.MAX_SAFE_INTEGER)=>{
  if(!idValid(before))fail('Некорректная страница');
  const a=activeAccess(uid);if(!a)fail('Доступ к расширенной аналитике не активен',403);
  const used=db.prepare('SELECT COUNT(*) n FROM rg_organizer_access_usage WHERE grant_id=?').get(a.id).n;
  const rows=db.prepare(`SELECT g.id,g.title,g.status,g.end_date,g.end_time,EXISTS(SELECT 1 FROM rg_organizer_access_usage u WHERE u.grant_id=? AND u.giveaway_id=g.id) analytics_unlocked FROM giveaways g WHERE g.organizer_id=? AND g.id<? ORDER BY g.id DESC LIMIT 51`).all(a.id,String(uid),before);
  const page=rows.slice(0,50).map(r=>({...r,analytics_unlocked:!!r.analytics_unlocked,analytics_available:!!r.analytics_unlocked||used<a.draw_limit}));
  return {rows:page,next:rows.length>50?page[page.length-1].id:null,grant_id:a.id,used_draws:used,draw_limit:a.draw_limit,remaining_draws:Math.max(0,a.draw_limit-used),ends_ms:a.ends_ms};
 };
 const analytics=db.transaction((uid,gid,days=30)=>{
 if(![7,30,90].includes(days))fail('Выберите период: 7, 30 или 90 дней');
 uid=String(uid);if(!idValid(gid))fail('Некорректный розыгрыш');
 const g=db.prepare('SELECT id,title,status FROM giveaways WHERE id=? AND organizer_id=?').get(gid,uid);
 if(!g)fail('Розыгрыш не найден',404);
 const t=now();
 const a=activeAccess(uid,t);
 if(!a)fail('Доступ к расширенной аналитике не активен',403);
 const exists=db.prepare('SELECT 1 FROM rg_organizer_access_usage WHERE grant_id=? AND giveaway_id=?').get(a.id,gid);
 const count=db.prepare('SELECT COUNT(*) n FROM rg_organizer_access_usage WHERE grant_id=?').get(a.id).n;
 if(!exists&&count>=a.draw_limit)fail('Лимит розыгрышей исчерпан',409);
 if(!exists)db.prepare('INSERT INTO rg_organizer_access_usage VALUES(?,?,?)').run(a.id,gid,t);
 const totals=db.prepare("SELECT COUNT(CASE WHEN event_type='view' THEN 1 END) recorded_views,COUNT(DISTINCT CASE WHEN event_type='view' AND user_id<>'' THEN user_id END) unique_viewers FROM giveaway_metrics WHERE giveaway_id=?").get(gid);
 const participants=db.prepare('SELECT COUNT(*) n FROM giveaway_participants WHERE giveaway_id=?').get(gid).n;
 const today=new Date(t+10800000).toISOString().slice(0,10);
 const startDay=new Date(Date.parse(today+'T00:00:00Z')-(days-1)*86400000).toISOString().slice(0,10);
 const from=new Date(Date.parse(startDay+'T00:00:00+03:00')).toISOString().slice(0,19).replace('T',' ');
 const until=new Date(t).toISOString().slice(0,19).replace('T',' ');
 const metrics=db.prepare(`SELECT COUNT(CASE WHEN event_type='view' THEN 1 END) views,COUNT(DISTINCT CASE WHEN event_type='view' AND user_id<>'' THEN user_id END) unique_viewers,COUNT(CASE WHEN event_type='join_click' THEN 1 END) join_clicks,COUNT(CASE WHEN event_type='join' THEN 1 END) recorded_joins FROM giveaway_metrics WHERE giveaway_id=? AND created_at>=? AND created_at<=?`).get(gid,from,until);
 const registered=db.prepare('SELECT COUNT(*) n FROM giveaway_participants WHERE giveaway_id=? AND created_at>=? AND created_at<=?').get(gid,from,until).n;
 const dailyMetrics=db.prepare(`SELECT date(created_at,'+3 hours') day,COUNT(CASE WHEN event_type='view' THEN 1 END) views,COUNT(CASE WHEN event_type='join_click' THEN 1 END) join_clicks FROM giveaway_metrics WHERE giveaway_id=? AND created_at>=? AND created_at<=? GROUP BY day`).all(gid,from,until);
 const dailyJoins=db.prepare("SELECT date(created_at,'+3 hours') day,COUNT(*) joins FROM giveaway_participants WHERE giveaway_id=? AND created_at>=? AND created_at<=? GROUP BY day").all(gid,from,until);
 const byDay=new Map(dailyMetrics.map(r=>[r.day,r])),byJoin=new Map(dailyJoins.map(r=>[r.day,r.joins]));
 const daily=Array.from({length:days},(_,i)=>{const day=new Date(Date.parse(startDay+'T00:00:00Z')+i*86400000).toISOString().slice(0,10);return {day,views:byDay.get(day)?.views||0,join_clicks:byDay.get(day)?.join_clicks||0,joins:byJoin.get(day)||0};});
 const used=count+(exists?0:1);
 return {giveaway:g,...totals,participants,daily,period:{days,start_day:startDay,end_day:today,...metrics,registered_joins:registered},used_draws:used,draw_limit:a.draw_limit,remaining_draws:Math.max(0,a.draw_limit-used),ends_ms:a.ends_ms};
 });
 return {summary,list,listGiveaways,grant:(b,a)=>grant.immediate(b,a),revoke:(...a)=>revoke.immediate(...a),analytics:(...a)=>analytics.immediate(...a)};
}

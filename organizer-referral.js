import crypto from 'node:crypto';
export function createOrganizerReferral(db,now=()=>Date.now()){
 db.exec(`CREATE TABLE IF NOT EXISTS rg_org_referral_settings(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL CHECK(enabled IN (0,1)));
 INSERT OR IGNORE INTO rg_org_referral_settings VALUES(1,0);
 CREATE TABLE IF NOT EXISTS rg_org_referral_started(organizer_id TEXT PRIMARY KEY);
 INSERT OR IGNORE INTO rg_org_referral_started SELECT DISTINCT organizer_id FROM giveaways WHERE COALESCE(organizer_id,'')<>'';
 CREATE TRIGGER IF NOT EXISTS rg_org_referral_started_insert AFTER INSERT ON giveaways WHEN COALESCE(NEW.organizer_id,'')<>'' BEGIN
 INSERT OR IGNORE INTO rg_org_referral_started VALUES(NEW.organizer_id); END;
 CREATE TRIGGER IF NOT EXISTS rg_org_referral_started_update AFTER UPDATE OF organizer_id ON giveaways WHEN COALESCE(NEW.organizer_id,'')<>'' BEGIN
 INSERT OR IGNORE INTO rg_org_referral_started VALUES(NEW.organizer_id); END;
 CREATE TABLE IF NOT EXISTS rg_org_referral_codes(inviter TEXT PRIMARY KEY,code TEXT NOT NULL UNIQUE CHECK(length(code)=32),created_ms INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS rg_org_referrals(id INTEGER PRIMARY KEY,invitee TEXT NOT NULL UNIQUE,inviter TEXT NOT NULL,accepted_ms INTEGER NOT NULL,CHECK(invitee<>inviter));
 CREATE INDEX IF NOT EXISTS rg_org_referrals_inviter ON rg_org_referrals(inviter,id);
 CREATE TRIGGER IF NOT EXISTS rg_org_referral_bind_guard BEFORE INSERT ON rg_org_referrals
 WHEN NOT EXISTS(SELECT 1 FROM rg_org_referral_settings WHERE id=1 AND enabled=1)
 OR EXISTS(SELECT 1 FROM rg_org_referral_started WHERE organizer_id=NEW.invitee)
 OR NOT EXISTS(SELECT 1 FROM users WHERE max_user_id=NEW.invitee)
 OR NOT EXISTS(SELECT 1 FROM rg_org_referral_codes WHERE inviter=NEW.inviter)
 OR EXISTS(WITH RECURSIVE ancestors(uid) AS (SELECT NEW.inviter UNION SELECT r.inviter FROM rg_org_referrals r JOIN ancestors a ON r.invitee=a.uid) SELECT 1 FROM ancestors WHERE uid=NEW.invitee)
 BEGIN SELECT RAISE(ABORT,'invalid_organizer_referral'); END;
 CREATE TRIGGER IF NOT EXISTS rg_org_referral_no_update BEFORE UPDATE ON rg_org_referrals BEGIN SELECT RAISE(ABORT,'organizer_referral_immutable'); END;
 CREATE TRIGGER IF NOT EXISTS rg_org_referral_no_delete BEFORE DELETE ON rg_org_referrals BEGIN SELECT RAISE(ABORT,'organizer_referral_immutable'); END;
 CREATE TRIGGER IF NOT EXISTS rg_org_referral_started_no_delete BEFORE DELETE ON rg_org_referral_started BEGIN SELECT RAISE(ABORT,'organizer_history_immutable'); END;
 CREATE TRIGGER IF NOT EXISTS rg_org_referral_started_no_update BEFORE UPDATE ON rg_org_referral_started BEGIN SELECT RAISE(ABORT,'organizer_history_immutable'); END;
 `);
 const fail=(message,status=409)=>{throw Object.assign(Error(message),{status});};
 const enabled=()=>db.prepare('SELECT enabled FROM rg_org_referral_settings WHERE id=1').get().enabled===1;
 const setEnabled=value=>{if(typeof value!=='boolean')fail('Некорректный режим',400);db.prepare('UPDATE rg_org_referral_settings SET enabled=? WHERE id=1').run(value?1:0);};
 const started=uid=>!!db.prepare('SELECT 1 FROM rg_org_referral_started WHERE organizer_id=?').get(uid);
 const binding=uid=>db.prepare('SELECT id,inviter,accepted_ms FROM rg_org_referrals WHERE invitee=?').get(uid);
 const registered=uid=>!!db.prepare('SELECT 1 FROM users WHERE max_user_id=?').get(uid);
 const issue=db.transaction(uid=>{
  uid=String(uid);if(!enabled())fail('Приём приглашений пока закрыт');
  if(!registered(uid))fail('Пользователь не зарегистрирован',404);
  let row=db.prepare('SELECT code FROM rg_org_referral_codes WHERE inviter=?').get(uid);
  if(!row){const code=crypto.randomBytes(16).toString('hex');db.prepare('INSERT INTO rg_org_referral_codes VALUES(?,?,?)').run(uid,code,now());row={code};}
  return {code:row.code};
 });
 const accept=db.transaction((uid,code)=>{
  uid=String(uid);code=String(code||'').trim().toLowerCase();
  if(!enabled())fail('Приём приглашений пока закрыт');
  if(!/^[a-f0-9]{32}$/.test(code))fail('Некорректный код',400);
  const c=db.prepare('SELECT inviter FROM rg_org_referral_codes WHERE code=?').get(code);
  if(!c||!registered(uid)||c.inviter===uid)fail('Приглашение недоступно');
  const previous=binding(uid);
  if(previous){if(previous.inviter===c.inviter)return {accepted:true,idempotent:true};fail('Вы уже приняли приглашение другого пользователя');}
  if(started(uid))fail('Код принимается до создания первой заявки на розыгрыш');
  const cycle=db.prepare('WITH RECURSIVE ancestors(uid) AS (SELECT ? UNION SELECT r.inviter FROM rg_org_referrals r JOIN ancestors a ON r.invitee=a.uid) SELECT 1 FROM ancestors WHERE uid=?').get(c.inviter,uid);
  if(cycle)fail('Взаимные и циклические приглашения недопустимы');
  db.prepare('INSERT INTO rg_org_referrals(invitee,inviter,accepted_ms) VALUES(?,?,?)').run(uid,c.inviter,now());
  return {accepted:true,idempotent:false};
 });
 // A referral qualifies once, after a real recorded draw, not merely publication.
 const proofSql=`SELECT g.id FROM giveaways g JOIN giveaway_draws d ON d.giveaway_id=g.id
 WHERE g.organizer_id=r.invitee AND g.status IN ('finished','completed')
 AND d.eligibility_verified=1 AND d.eligible_participants_count>0
 AND unixepoch(g.created_at)>=CAST(r.accepted_ms/1000 AS INTEGER)
 AND unixepoch(d.drawn_at)>=CAST(r.accepted_ms/1000 AS INTEGER) AND unixepoch(d.drawn_at)<=?
 AND EXISTS(SELECT 1 FROM giveaway_winners w JOIN giveaway_participants p ON p.giveaway_id=w.giveaway_id AND p.user_id=w.user_id WHERE w.giveaway_id=g.id AND p.eligible_at_draw=1 AND w.user_id<>g.organizer_id)
 ORDER BY d.drawn_at,g.id LIMIT 1`;
 const statSql=`SELECT COUNT(*) accepted,COALESCE(SUM(CASE WHEN (${proofSql}) IS NOT NULL THEN 1 ELSE 0 END),0) qualified FROM rg_org_referrals r`;
 const userStats=uid=>db.transaction(()=>{
  uid=String(uid);const t=Math.floor(now()/1000),incoming=db.prepare(`SELECT (${proofSql}) giveaway_id FROM rg_org_referrals r WHERE r.invitee=?`).get(t,uid);
  const totals=db.prepare(statSql+' WHERE r.inviter=?').get(t,uid);
  return {enabled:enabled(),rewards_enabled:false,can_accept:enabled()&&!incoming&&!started(uid),incoming:incoming?(incoming.giveaway_id?'qualified':'accepted'):null,accepted:totals.accepted,qualified:totals.qualified,pending:totals.accepted-totals.qualified};
 })();
 const list=(before=Number.MAX_SAFE_INTEGER)=>{
  if(!Number.isSafeInteger(before)||before<1)fail('Некорректная страница',400);
  return db.transaction(()=>{
   const t=Math.floor(now()/1000),totals=db.prepare(statSql).get(t);
   const rows=db.prepare(`SELECT r.id,r.inviter,r.invitee,r.accepted_ms,(${proofSql}) qualified_giveaway_id FROM rg_org_referrals r WHERE id<? ORDER BY id DESC LIMIT 101`).all(t,before);
   const page=rows.slice(0,100);
   return {enabled:enabled(),rewards_enabled:false,...totals,pending:totals.accepted-totals.qualified,rows:page,next_before:rows.length>100?page.at(-1).id:null};
  })();
 };
 return {enabled,setEnabled,issue:uid=>issue.immediate(uid),accept:(...a)=>accept.immediate(...a),userStats,list};
}

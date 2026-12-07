import crypto from 'node:crypto';

export function createPromotions(db, now=()=>Date.now()){
 db.exec(`CREATE TABLE IF NOT EXISTS rg_bonus_campaigns(id INTEGER PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('referral','active')),giveaway_id INTEGER NOT NULL,title TEXT NOT NULL,starts_ms INTEGER NOT NULL,ends_ms INTEGER NOT NULL,reward INTEGER NOT NULL,cap INTEGER NOT NULL,threshold INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','scheduled','paused','finished')),created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS rg_bonus_refs(campaign_id INTEGER NOT NULL,invitee TEXT NOT NULL,inviter TEXT NOT NULL,created_ms INTEGER NOT NULL,PRIMARY KEY(campaign_id,invitee));
 CREATE TABLE IF NOT EXISTS rg_bonus_invites(campaign_id INTEGER NOT NULL,inviter TEXT NOT NULL,code TEXT NOT NULL UNIQUE,created_ms INTEGER NOT NULL,PRIMARY KEY(campaign_id,inviter));
 CREATE UNIQUE INDEX IF NOT EXISTS rg_bonus_ref_once_per_campaign ON rg_bonus_refs(campaign_id,invitee);
 CREATE TRIGGER IF NOT EXISTS rg_bonus_ref_no_update BEFORE UPDATE ON rg_bonus_refs BEGIN SELECT RAISE(ABORT,'bonus_ref_immutable'); END;
 CREATE TRIGGER IF NOT EXISTS rg_bonus_ref_no_delete BEFORE DELETE ON rg_bonus_refs BEGIN SELECT RAISE(ABORT,'bonus_ref_immutable'); END;
 CREATE TABLE IF NOT EXISTS rg_bonus_awards(id INTEGER PRIMARY KEY,campaign_id INTEGER NOT NULL,giveaway_id INTEGER NOT NULL,user_id TEXT NOT NULL,source TEXT NOT NULL,amount INTEGER NOT NULL,created_ms INTEGER NOT NULL,UNIQUE(campaign_id,source));
 CREATE TRIGGER IF NOT EXISTS rg_bonus_award_no_update BEFORE UPDATE ON rg_bonus_awards BEGIN SELECT RAISE(ABORT,'bonus_award_immutable'); END;
 CREATE TRIGGER IF NOT EXISTS rg_bonus_award_no_delete BEFORE DELETE ON rg_bonus_awards BEGIN SELECT RAISE(ABORT,'bonus_award_immutable'); END;
 DROP TRIGGER IF EXISTS rg_bonus_award_valid;
 CREATE TRIGGER rg_bonus_award_valid BEFORE INSERT ON rg_bonus_awards WHEN NOT EXISTS(SELECT 1 FROM rg_bonus_campaigns c JOIN giveaways g ON g.id=c.giveaway_id JOIN giveaway_participants p ON p.giveaway_id=g.id AND p.user_id=NEW.user_id WHERE c.id=NEW.campaign_id AND c.giveaway_id=NEW.giveaway_id AND c.state='scheduled' AND NEW.amount=c.reward AND NEW.created_ms>=c.starts_ms AND NEW.created_ms<c.ends_ms AND unixepoch('now')*1000>=c.starts_ms-999 AND unixepoch('now')*1000<c.ends_ms AND NEW.created_ms BETWEEN unixepoch('now')*1000-5000 AND unixepoch('now')*1000+999 AND g.status='active' AND g.draw_protocol_version=3 AND datetime(g.end_date||' '||g.end_time,'-180 minutes')>datetime('now') AND NOT EXISTS(SELECT 1 FROM giveaway_draws d WHERE d.giveaway_id=g.id) AND (SELECT COALESCE(SUM(a.amount),0) FROM rg_bonus_awards a WHERE a.campaign_id=c.id AND a.user_id=NEW.user_id)+NEW.amount<=c.cap AND (SELECT COALESCE(SUM(a.amount),0) FROM rg_bonus_awards a WHERE a.giveaway_id=g.id AND a.user_id=NEW.user_id)+NEW.amount<=200) BEGIN SELECT RAISE(ABORT,'invalid_bonus_award'); END;`);
 db.exec(`
 CREATE INDEX IF NOT EXISTS rg_bonus_refs_inviter ON rg_bonus_refs(campaign_id,inviter);
 CREATE INDEX IF NOT EXISTS rg_bonus_awards_user ON rg_bonus_awards(giveaway_id,user_id);
 CREATE TRIGGER IF NOT EXISTS rg_bonus_ref_valid_insert BEFORE INSERT ON rg_bonus_refs
 WHEN NOT EXISTS(SELECT 1 FROM rg_bonus_campaigns c JOIN giveaways g ON g.id=c.giveaway_id JOIN giveaway_participants p ON p.giveaway_id=g.id AND p.user_id=NEW.inviter
 JOIN users u ON u.max_user_id=NEW.invitee
 WHERE c.id=NEW.campaign_id AND c.kind='referral' AND c.state='scheduled' AND g.status='active' AND g.draw_protocol_version=3
 AND NEW.invitee<>NEW.inviter AND NEW.invitee<>g.organizer_id AND NEW.created_ms>=c.starts_ms AND NEW.created_ms<c.ends_ms
 AND datetime(g.end_date||' '||g.end_time,'-180 minutes')>datetime('now')
 AND NOT EXISTS(SELECT 1 FROM giveaway_participants t WHERE t.giveaway_id=g.id AND t.user_id=NEW.invitee)
 AND NOT EXISTS(SELECT 1 FROM giveaway_draws d WHERE d.giveaway_id=g.id))
 BEGIN SELECT RAISE(ABORT,'invalid_bonus_ref'); END;
 CREATE TRIGGER IF NOT EXISTS rg_bonus_award_source_guard BEFORE INSERT ON rg_bonus_awards
 WHEN NOT EXISTS(SELECT 1 FROM rg_bonus_campaigns c WHERE c.id=NEW.campaign_id AND (
 (c.kind='referral' AND EXISTS(SELECT 1 FROM rg_bonus_refs r JOIN giveaway_participants p ON p.giveaway_id=c.giveaway_id AND p.user_id=r.invitee WHERE r.campaign_id=c.id AND r.inviter=NEW.user_id AND NEW.source='ref:'||r.invitee AND r.inviter<>r.invitee
 AND unixepoch(p.created_at)*1000>=r.created_ms-r.created_ms%1000 AND unixepoch(p.created_at)*1000>=c.starts_ms-c.starts_ms%1000 AND unixepoch(p.created_at)*1000<c.ends_ms))
 OR (c.kind='active' AND NEW.source='active:'||NEW.user_id AND (SELECT COUNT(DISTINCT p.giveaway_id) FROM giveaway_participants p JOIN giveaways g ON g.id=p.giveaway_id WHERE p.user_id=NEW.user_id AND p.eligible_at_draw=1 AND g.status IN ('finished','completed') AND EXISTS(SELECT 1 FROM giveaway_draws d WHERE d.giveaway_id=g.id AND d.eligibility_verified=1) AND unixepoch(p.created_at)*1000>=c.starts_ms AND unixepoch(p.created_at)*1000<c.ends_ms)>=c.threshold)))
 BEGIN SELECT RAISE(ABORT,'invalid_bonus_source'); END;
 CREATE UNIQUE INDEX IF NOT EXISTS rg_bonus_one_scheduled_kind ON rg_bonus_campaigns(giveaway_id,kind) WHERE state='scheduled';
 CREATE TRIGGER IF NOT EXISTS rg_bonus_campaign_terms_lock BEFORE UPDATE ON rg_bonus_campaigns
 WHEN OLD.state='scheduled' AND (
 NEW.id IS NOT OLD.id OR NEW.giveaway_id IS NOT OLD.giveaway_id OR NEW.kind IS NOT OLD.kind OR NEW.title IS NOT OLD.title OR NEW.starts_ms IS NOT OLD.starts_ms OR NEW.ends_ms IS NOT OLD.ends_ms OR NEW.reward IS NOT OLD.reward OR NEW.cap IS NOT OLD.cap OR NEW.threshold IS NOT OLD.threshold OR NEW.created_at IS NOT OLD.created_at
 OR (NEW.state<>OLD.state AND (NEW.state<>'finished' OR NOT EXISTS(SELECT 1 FROM giveaways g WHERE g.id=OLD.giveaway_id AND g.status='pending' AND COALESCE(g.draw_seed_commitment,'')='' AND NOT EXISTS(SELECT 1 FROM giveaway_participants p WHERE p.giveaway_id=g.id)))))
 BEGIN SELECT RAISE(ABORT,'bonus_terms_locked'); END;
 CREATE TRIGGER IF NOT EXISTS rg_bonus_campaign_no_delete BEFORE DELETE ON rg_bonus_campaigns WHEN OLD.state='scheduled' OR EXISTS(SELECT 1 FROM rg_bonus_awards a WHERE a.campaign_id=OLD.id) BEGIN SELECT RAISE(ABORT,'bonus_terms_locked'); END;
 CREATE TRIGGER IF NOT EXISTS rg_bonus_campaign_schedule_guard BEFORE UPDATE OF state ON rg_bonus_campaigns WHEN NEW.state='scheduled' AND OLD.state<>'scheduled' AND (OLD.state<>'draft' OR NOT EXISTS(SELECT 1 FROM giveaways g WHERE g.id=NEW.giveaway_id AND g.status='pending' AND COALESCE(g.draw_seed_commitment,'')='' AND NOT EXISTS(SELECT 1 FROM giveaway_participants p WHERE p.giveaway_id=g.id) AND NOT EXISTS(SELECT 1 FROM giveaway_draws d WHERE d.giveaway_id=g.id) AND NOT EXISTS(SELECT 1 FROM giveaway_events e WHERE e.giveaway_id=g.id AND e.event_type IN ('approved','republished')) AND NEW.starts_ms>unixepoch('now')*1000 AND NEW.ends_ms<=unixepoch(g.end_date||' '||g.end_time,'-180 minutes')*1000) OR NEW.ends_ms<=NEW.starts_ms OR NEW.reward<>CASE NEW.kind WHEN 'referral' THEN 1 ELSE 2 END OR NEW.cap<NEW.reward OR NEW.cap>100 OR NEW.threshold NOT BETWEEN 1 AND 1000)
 BEGIN SELECT RAISE(ABORT,'bonus_schedule_invalid'); END;
 CREATE TRIGGER IF NOT EXISTS rg_bonus_campaign_insert_guard BEFORE INSERT ON rg_bonus_campaigns WHEN NEW.state<>'draft' BEGIN SELECT RAISE(ABORT,'bonus_schedule_invalid'); END;
 CREATE TRIGGER IF NOT EXISTS rg_bonus_giveaway_terms_lock BEFORE UPDATE OF end_date,end_time,timezone_offset,organizer_id,channel_chat_id,channel_url,description,winners_count,draw_protocol_version ON giveaways
 WHEN EXISTS(SELECT 1 FROM rg_bonus_campaigns c WHERE c.giveaway_id=OLD.id AND c.state='scheduled') AND (
 NEW.end_date IS NOT OLD.end_date OR NEW.end_time IS NOT OLD.end_time OR NEW.timezone_offset IS NOT OLD.timezone_offset OR NEW.organizer_id IS NOT OLD.organizer_id OR NEW.channel_chat_id IS NOT OLD.channel_chat_id OR NEW.channel_url IS NOT OLD.channel_url OR NEW.description IS NOT OLD.description OR NEW.winners_count IS NOT OLD.winners_count OR NEW.draw_protocol_version<>3)
 BEGIN SELECT RAISE(ABORT,'bonus_terms_locked'); END;
 CREATE TRIGGER IF NOT EXISTS rg_bonus_giveaway_no_delete BEFORE DELETE ON giveaways WHEN EXISTS(SELECT 1 FROM rg_bonus_campaigns c WHERE c.giveaway_id=OLD.id AND c.state='scheduled') BEGIN SELECT RAISE(ABORT,'bonus_terms_locked'); END;
 CREATE TRIGGER IF NOT EXISTS rg_bonus_publish_guard BEFORE UPDATE OF status ON giveaways WHEN NEW.status='active' AND OLD.status IN ('pending','rejected') AND EXISTS(SELECT 1 FROM rg_bonus_campaigns c WHERE c.giveaway_id=NEW.id AND c.state='scheduled') AND (NEW.draw_protocol_version<>3 OR length(COALESCE(NEW.draw_seed_commitment,''))<>64 OR (COALESCE(OLD.draw_seed_commitment,'')='' AND EXISTS(SELECT 1 FROM rg_bonus_campaigns c WHERE c.giveaway_id=NEW.id AND c.state='scheduled' AND c.starts_ms<=unixepoch('now')*1000)))
 BEGIN SELECT RAISE(ABORT,'bonus_publish_invalid'); END;
 `);
 const get=id=>db.prepare('SELECT * FROM rg_bonus_campaigns WHERE id=?').get(id);
 const draw=id=>db.prepare('SELECT id,title,status,organizer_id,end_date,end_time,timezone_offset,draw_protocol_version FROM giveaways WHERE id=?').get(id);
 const end=g=>Date.parse(g.end_date+'T'+g.end_time+':00Z')-Number(g.timezone_offset??180)*60000;
 const active=c=>c&&c.state==='scheduled'&&now()>=c.starts_ms&&now()<c.ends_ms;
 const joined=(g,u)=>!!db.prepare('SELECT 1 FROM giveaway_participants WHERE giveaway_id=? AND user_id=?').get(g,u);
 const open=c=>{const g=c&&draw(c.giveaway_id);return !!g&&g.status==='active'&&Number(g.draw_protocol_version)===3&&Number.isFinite(end(g))&&now()<end(g)&&!db.prepare('SELECT 1 FROM giveaway_draws WHERE giveaway_id=? LIMIT 1').get(g.id);};
 const create=b=>{
 const g=draw(Number(b.giveaway_id)),kind=b.kind,title=String(b.title||'').trim(),start=Number(b.starts_ms),finish=Number(b.ends_ms),cap=Number(b.cap),threshold=kind==='active'?Number(b.threshold):1,reward=kind==='referral'?1:2;
 if(!g||!['pending','active'].includes(g.status)||!['active','referral'].includes(kind)||!title||title.length>200||!Number.isSafeInteger(start)||!Number.isSafeInteger(finish)||start<now()||finish<=start||!Number.isFinite(end(g))||finish>end(g)||!Number.isInteger(cap)||cap<reward||cap>100||!Number.isInteger(threshold)||threshold<1||threshold>1000)throw new Error('Проверьте розыгрыш, сроки, порог и лимит');
 return Number(db.prepare('INSERT INTO rg_bonus_campaigns(kind,giveaway_id,title,starts_ms,ends_ms,reward,cap,threshold) VALUES(?,?,?,?,?,?,?,?)').run(kind,g.id,title,start,finish,reward,cap,threshold).lastInsertRowid);
 };
 const publicRules=gid=>db.prepare("SELECT kind,title,starts_ms,ends_ms,reward,cap,threshold FROM rg_bonus_campaigns WHERE giveaway_id=? AND state='scheduled' ORDER BY id").all(gid);
 const schedule=db.transaction(id=>{
  const c=get(id),g=c&&draw(c.giveaway_id);
  if(!c||c.state!=='draft'||!g||g.status!=='pending'||c.starts_ms<=now()||c.ends_ms>end(g))throw Error('Акцию можно утвердить только до публикации и до начала акции');
  if(publicRules(g.id).some(r=>r.kind===c.kind))throw Error('Акция этого вида уже утверждена');
  db.prepare("UPDATE rg_bonus_campaigns SET state='scheduled' WHERE id=? AND state='draft'").run(id);
  db.prepare("UPDATE giveaways SET draw_protocol_version=3 WHERE id=? AND status='pending'").run(g.id);
  return c.giveaway_id;
 });
 const archive=db.transaction(id=>{
  const c=get(id);if(!c||!['draft','scheduled'].includes(c.state))throw Error('Акция не найдена или уже завершена');
  db.prepare("UPDATE rg_bonus_campaigns SET state='finished' WHERE id=?").run(id);
  if(c.state==='scheduled'&&!publicRules(c.giveaway_id).length)db.prepare("UPDATE giveaways SET draw_protocol_version=1 WHERE id=? AND status='pending' AND COALESCE(draw_seed_commitment,'')=''").run(c.giveaway_id);
 });
 const bind=db.transaction((id,inviter,invitee)=>{
 const c=get(id);inviter=String(inviter);invitee=String(invitee);
 if(!active(c)||!open(c)||c.kind!=='referral'||inviter===invitee||!/^\d+$/.test(invitee)||!joined(c.giveaway_id,inviter)||joined(c.giveaway_id,invitee))return false;
 if(String(draw(c.giveaway_id).organizer_id)===invitee)return false;
 return !!db.prepare('INSERT OR IGNORE INTO rg_bonus_refs VALUES(?,?,?,?)').run(id,invitee,inviter,now()).changes;
 });
 const award=(c,u,source)=>{
 if(!active(c)||!open(c)||!joined(c.giveaway_id,u))return false;
 const n=db.prepare('SELECT COALESCE(SUM(amount),0) n FROM rg_bonus_awards WHERE campaign_id=? AND user_id=?').get(c.id,u).n;
 const total=db.prepare('SELECT COALESCE(SUM(amount),0) n FROM rg_bonus_awards WHERE giveaway_id=? AND user_id=?').get(c.giveaway_id,u).n;
 if(n+c.reward>c.cap||total+c.reward>200||db.prepare('SELECT 1 FROM rg_bonus_awards WHERE campaign_id=? AND source=?').get(c.id,source))return false;
 return !!db.prepare('INSERT OR IGNORE INTO rg_bonus_awards(campaign_id,giveaway_id,user_id,source,amount,created_ms) VALUES(?,?,?,?,?,?)').run(c.id,c.giveaway_id,u,source,c.reward,now()).changes;
 };
 const confirm=db.transaction((id,invitee)=>{
 const c=get(id);invitee=String(invitee);
 if(!active(c)||!open(c)||c.kind!=='referral'||!joined(c.giveaway_id,invitee))return false;
 const r=db.prepare('SELECT * FROM rg_bonus_refs WHERE campaign_id=? AND invitee=?').get(id,invitee);if(!r)return false;
 // A confirmed membership must be recorded within the active campaign period.
 const joinedAt=db.prepare('SELECT created_at FROM giveaway_participants WHERE giveaway_id=? AND user_id=?').get(c.giveaway_id,invitee)?.created_at;
 const ts=Date.parse(String(joinedAt).replace(' ','T')+'Z');
 if(!Number.isFinite(ts)||ts<Math.floor(r.created_ms/1000)*1000||ts<Math.floor(c.starts_ms/1000)*1000||ts>=c.ends_ms)return false;
 return award(c,r.inviter,'ref:'+invitee);
 });
 const activeProgress=(c,u)=>db.prepare(`SELECT COUNT(DISTINCT p.giveaway_id) n FROM giveaway_participants p JOIN giveaways g ON g.id=p.giveaway_id WHERE p.user_id=? AND p.eligible_at_draw=1 AND g.status IN ('finished','completed') AND EXISTS(SELECT 1 FROM giveaway_draws d WHERE d.giveaway_id=g.id AND d.eligibility_verified=1) AND unixepoch(p.created_at)*1000>=? AND unixepoch(p.created_at)*1000<?`).get(u,c.starts_ms,c.ends_ms).n;
 const qualify=db.transaction((id,u)=>{
 const c=get(id);u=String(u);
 if(!active(c)||!open(c)||c.kind!=='active')return false;
 // Pilot condition: participation in N distinct completed giveaways in the campaign interval.
 const n=activeProgress(c,u);
 return n>=c.threshold&&award(c,u,'active:'+u);
 });
 const available=(gid,kind)=>db.prepare("SELECT * FROM rg_bonus_campaigns WHERE giveaway_id=? AND kind=? AND state='scheduled' AND starts_ms<=? AND ends_ms>? ORDER BY id").all(gid,kind,now(),now()).filter(open);
 const issueInvite=db.transaction((gid,uid)=>{
  uid=String(uid);const c=available(gid,'referral')[0];
  if(!c||!joined(gid,uid))return null;
  let row=db.prepare('SELECT code FROM rg_bonus_invites WHERE campaign_id=? AND inviter=?').get(c.id,uid);
  if(!row){const code=crypto.randomBytes(16).toString('hex');db.prepare('INSERT INTO rg_bonus_invites(campaign_id,inviter,code,created_ms) VALUES(?,?,?,?)').run(c.id,uid,code,now());row={code};}
  return {code:row.code,giveaway_id:c.giveaway_id,ends_ms:c.ends_ms};
 });
 const acceptInvite=db.transaction((code,uid)=>{
  uid=String(uid);code=String(code||'').trim().toLowerCase();
  if(!/^[a-f0-9]{32}$/.test(code))return null;
  const row=db.prepare('SELECT campaign_id,inviter FROM rg_bonus_invites WHERE code=?').get(code);
  if(!row)return null;
  const c=get(row.campaign_id);
  if(!active(c)||!open(c))return null;
  const previous=db.prepare('SELECT inviter FROM rg_bonus_refs WHERE campaign_id=? AND invitee=?').get(c.id,uid);
  if(previous)return previous.inviter===row.inviter&&!joined(c.giveaway_id,uid)?{giveaway_id:c.giveaway_id,idempotent:true}:null;
  if(!bind.immediate(c.id,row.inviter,uid))return null;
  return {giveaway_id:c.giveaway_id,idempotent:false};
 });
 const onJoin=(gid,uid)=>{
  for(const c of available(gid,'referral'))confirm.immediate(c.id,uid);
  for(const c of available(gid,'active'))qualify.immediate(c.id,uid);
 };
 const claimActive=db.transaction((gid,uid)=>{
  let awarded=0;
  for(const c of available(gid,'active'))if(qualify.immediate(c.id,String(uid)))awarded+=c.reward;
  return awarded;
 });
 const ticketInfo=(gid,uid)=>{
  const g=draw(gid);if(!g||!joined(gid,String(uid)))return null;
  const bonus=Number(db.prepare('SELECT COALESCE(SUM(amount),0) n FROM rg_bonus_awards WHERE giveaway_id=? AND user_id=?').get(gid,String(uid)).n);
  return {base_tickets:1,bonus_tickets:bonus,total_tickets:1+bonus,referral_available:available(gid,'referral').length>0,active_available:available(gid,'active').length>0};
 };
 const progress=(gid,uid)=>{
  uid=String(uid);
  const info=ticketInfo(gid,uid);if(!info)return null;
  const rows=db.prepare("SELECT * FROM rg_bonus_campaigns WHERE giveaway_id=? AND state='scheduled' ORDER BY id").all(gid);
  return {...info,campaigns:rows.map(c=>{
   const earned=Number(db.prepare('SELECT COALESCE(SUM(amount),0) n FROM rg_bonus_awards WHERE campaign_id=? AND user_id=?').get(c.id,uid).n);
   const live=active(c)&&open(c),remaining=Math.max(0,Math.min(c.cap-earned,200-info.bonus_tickets));
   const base={kind:c.kind,title:c.title,reward:c.reward,cap:c.cap,earned,remaining,available:live,ends_ms:c.ends_ms};
   if(c.kind==='referral'){
    const counts=db.prepare(`SELECT COUNT(*) invited,COALESCE(SUM(CASE WHEN p.user_id IS NOT NULL THEN 1 ELSE 0 END),0) joined FROM rg_bonus_refs r LEFT JOIN giveaway_participants p ON p.giveaway_id=? AND p.user_id=r.invitee WHERE r.campaign_id=? AND r.inviter=?`).get(gid,c.id,uid);
    return {...base,...counts,can_invite:live&&remaining>=c.reward};
   }
   const completed=activeProgress(c,uid);
   return {...base,completed,threshold:c.threshold,can_claim:live&&earned===0&&remaining>=c.reward&&completed>=c.threshold};
  })};
 };
 const list=()=>db.prepare(`SELECT c.*,g.title giveaway_title,COALESCE((SELECT SUM(a.amount) FROM rg_bonus_awards a WHERE a.campaign_id=c.id),0) recorded_bonus FROM rg_bonus_campaigns c LEFT JOIN giveaways g ON g.id=c.giveaway_id ORDER BY c.id DESC LIMIT 200`).all();
 return {create,list,get,progress,publicRules,schedule:id=>schedule.immediate(id),archive:id=>archive.immediate(id),ticketInfo,onJoin,issueInvite:(...a)=>issueInvite.immediate(...a),acceptInvite:(...a)=>acceptInvite.immediate(...a),claimActive:(...a)=>claimActive.immediate(...a),bind:(...a)=>bind.immediate(...a),confirm:(...a)=>confirm.immediate(...a),qualify:(...a)=>qualify.immediate(...a)};
}


export function createMaintenance(db){
 db.exec(`CREATE TABLE IF NOT EXISTS rg_maintenance_windows(id INTEGER PRIMARY KEY,feature TEXT NOT NULL CHECK(feature IN ('create','ads')),reason TEXT NOT NULL,starts_ms INTEGER NOT NULL,ends_ms INTEGER NOT NULL,actor_id TEXT NOT NULL,cancelled_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE INDEX IF NOT EXISTS rg_maintenance_lookup ON rg_maintenance_windows(feature,starts_ms,ends_ms);
 CREATE TRIGGER IF NOT EXISTS rg_maintenance_create BEFORE INSERT ON giveaways WHEN EXISTS(SELECT 1 FROM rg_maintenance_windows WHERE feature='create' AND cancelled_at IS NULL AND starts_ms<=unixepoch('now')*1000 AND ends_ms>unixepoch('now')*1000) BEGIN SELECT RAISE(ABORT,'RG_MAINTENANCE_CREATE'); END;`);
 const active=feature=>db.prepare("SELECT id,feature,reason,starts_ms,ends_ms FROM rg_maintenance_windows WHERE feature=? AND cancelled_at IS NULL AND starts_ms<=unixepoch('now')*1000 AND ends_ms>unixepoch('now')*1000 ORDER BY id DESC LIMIT 1").get(feature);
 const list=()=>db.prepare('SELECT * FROM rg_maintenance_windows ORDER BY id DESC LIMIT 200').all();
 const schedule=db.transaction((b,actor)=>{
  const feature=b.feature,reason=String(b.reason||'').trim(),start=b.starts_ms,end=b.ends_ms,now=Math.floor(Date.now()/1000)*1000;
  if(!['create','ads'].includes(feature)||!reason||reason.length>300||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<now-60000||end<=Math.max(start,now)||end-start>7*86400000||b.confirmed!==true)throw Object.assign(new Error('Проверьте сроки (до 7 суток), причину и подтверждение'),{status:400});
  if(db.prepare('SELECT 1 FROM rg_maintenance_windows WHERE feature=? AND cancelled_at IS NULL AND starts_ms<? AND ends_ms>?').get(feature,end,start))throw Object.assign(new Error('Пересечение с другим периодом работ'),{status:409});
  return Number(db.prepare('INSERT INTO rg_maintenance_windows(feature,reason,starts_ms,ends_ms,actor_id) VALUES(?,?,?,?,?)').run(feature,reason,start,end,actor).lastInsertRowid);
 });
 const cancel=id=>db.prepare("UPDATE rg_maintenance_windows SET cancelled_at=CURRENT_TIMESTAMP WHERE id=? AND cancelled_at IS NULL AND ends_ms>unixepoch('now')*1000").run(id);
 return {active,list,schedule:(...a)=>schedule.immediate(...a),cancel};
}

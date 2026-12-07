
export function createAds(db){
 db.exec(`CREATE TABLE IF NOT EXISTS rg_ad_creatives(ad_id INTEGER PRIMARY KEY REFERENCES rg_ad_placements(id), image BLOB NOT NULL,mime TEXT NOT NULL,advertiser TEXT NOT NULL,erid TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS rg_ad_daily(ad_id INTEGER NOT NULL,day TEXT NOT NULL,views INTEGER NOT NULL DEFAULT 0,clicks INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(ad_id,day));
 CREATE TABLE IF NOT EXISTS rg_ad_seen(ad_id INTEGER NOT NULL,day TEXT NOT NULL,viewer TEXT NOT NULL,kind TEXT NOT NULL,PRIMARY KEY(ad_id,day,viewer,kind));`);
 const day=()=>new Date(Date.now()+10800000).toISOString().slice(0,10);
 const norm=x=>String(x||'').trim().toLocaleLowerCase('ru-RU').replace(/ё/g,'е');
 const eligible=(r,region,today=day())=>!!r&&r.status==='draft'&&['home','catalog'].includes(r.placement)&&r.enabled===1&&r.starts_at<=today&&r.ends_at>=today&&(!norm(r.region)||norm(r.region)===norm(region));
 const read=id=>db.prepare('SELECT p.*,c.enabled,c.advertiser,c.erid,c.mime,c.image FROM rg_ad_placements p JOIN rg_ad_creatives c ON c.ad_id=p.id WHERE p.id=?').get(id);
 const pick=(region,placement='home')=>db.prepare("SELECT p.*,c.enabled,c.advertiser,c.erid,c.mime,c.image FROM rg_ad_placements p JOIN rg_ad_creatives c ON c.ad_id=p.id WHERE p.status='draft' AND p.placement=? AND c.enabled=1 AND p.starts_at<=? AND p.ends_at>=? ORDER BY p.id").all(placement,day(),day()).find(r=>eligible(r,region));
 const record=db.transaction((id,viewer,kind,region)=>{
  const row=read(id);if(!eligible(row,region))return false;
  const today=day();if(kind==='click'&&!db.prepare("SELECT 1 FROM rg_ad_seen WHERE ad_id=? AND day=? AND viewer=? AND kind='view'").get(id,today,viewer))return false;
  const seen=db.prepare('INSERT OR IGNORE INTO rg_ad_seen(ad_id,day,viewer,kind) VALUES(?,?,?,?)').run(id,today,viewer,kind);
  if(seen.changes){db.prepare('INSERT OR IGNORE INTO rg_ad_daily(ad_id,day) VALUES(?,?)').run(id,today);db.prepare(kind==='view'?'UPDATE rg_ad_daily SET views=views+1 WHERE ad_id=? AND day=?':'UPDATE rg_ad_daily SET clicks=clicks+1 WHERE ad_id=? AND day=?').run(id,today);}
  db.prepare('DELETE FROM rg_ad_seen WHERE day<?').run(today);
  return true;
 });
 return {day,eligible,read,pick,record:(...args)=>record.immediate(...args)};
}

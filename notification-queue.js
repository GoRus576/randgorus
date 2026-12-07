export async function deliverWithDeadline(send,timeoutMs=25000){
 let timer;
 try{return await Promise.race([Promise.resolve().then(send),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('delivery_timeout')),timeoutMs);})]);}
 finally{clearTimeout(timer);}
}
function retryAfterSeconds(error,now){
 const raw=error?.retryAfter??error?.response?.headers?.get?.('retry-after');
 if(raw==null||raw==='')return 0;
 const seconds=Number(raw);
 if(Number.isFinite(seconds))return Math.min(Number.MAX_SAFE_INTEGER/1000,Math.max(0,Math.ceil(seconds)));
 const date=Date.parse(String(raw));return Number.isFinite(date)?Math.max(0,Math.ceil((date-now)/1000)):0;
}
export function createNotificationQueue(db,now=()=>Date.now()){
 db.exec(`CREATE TABLE IF NOT EXISTS rg_notification_delivery(id INTEGER PRIMARY KEY,notification_id INTEGER NOT NULL,action TEXT NOT NULL,actor_id TEXT NOT NULL DEFAULT '',created_ms INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS rg_outbox_due ON notification_outbox(status,next_attempt_at,id);
 CREATE TABLE IF NOT EXISTS rg_notification_worker(id INTEGER PRIMARY KEY CHECK(id=1),last_tick_ms INTEGER NOT NULL DEFAULT 0,next_send_ms INTEGER NOT NULL DEFAULT 0);
 INSERT OR IGNORE INTO rg_notification_worker(id) VALUES(1);`);
 const log=(id,action,actor='')=>db.prepare('INSERT INTO rg_notification_delivery(notification_id,action,actor_id,created_ms) VALUES(?,?,?,?)').run(id,action,String(actor),now());
 const claim=db.transaction(()=>{
  const t=now(),sec=Math.floor(t/1000);
  db.prepare('UPDATE rg_notification_worker SET last_tick_ms=? WHERE id=1').run(t);
  for(const r of db.prepare("SELECT id FROM notification_outbox WHERE status='sending' AND next_attempt_at<=?").all(sec)){
   db.prepare("UPDATE notification_outbox SET status='uncertain',last_error='Результат отправки неизвестен',next_attempt_at=0 WHERE id=?").run(r.id);log(r.id,'uncertain');
  }
  if(db.prepare('SELECT next_send_ms FROM rg_notification_worker WHERE id=1').get().next_send_ms>t||db.prepare("SELECT 1 FROM notification_outbox WHERE status='sending' LIMIT 1").get())return null;
  const r=db.prepare("SELECT * FROM notification_outbox WHERE status='pending' AND next_attempt_at<=? ORDER BY id LIMIT 1").get(sec);
  if(!r)return null;
  db.prepare("UPDATE notification_outbox SET status='sending',attempts=attempts+1,next_attempt_at=? WHERE id=?").run(sec+300,r.id);
  db.prepare('UPDATE rg_notification_worker SET next_send_ms=? WHERE id=1').run(t+1000);log(r.id,'claim');return {...r,attempts:r.attempts+1};
 });
 const settle=db.transaction((row,success,error)=>{
  const t=now(),sec=Math.floor(t/1000),current=db.prepare('SELECT status,attempts FROM notification_outbox WHERE id=?').get(row.id);
  if(!current||current.attempts!==row.attempts||!['sending','uncertain'].includes(current.status))return false;
  let status='sent',message='',next=0;
  if(!success){
   const code=Number(error?.status||error?.statusCode||error?.response?.status||0);
   if(code===429){status=row.attempts>=20?'failed':'pending';const retry=retryAfterSeconds(error,t);const delay=Math.max(30,retry,Math.min(3600,30*2**Math.min(7,row.attempts-1)));next=status==='pending'?sec+delay:0;message='MAX: ограничение частоты (429)';db.prepare('UPDATE rg_notification_worker SET next_send_ms=MAX(next_send_ms,?) WHERE id=1').run(t+delay*1000);}
   else if([400,401,403,404,410,413,422].includes(code)){status='failed';message='MAX: отказ ('+code+')';}
   else{status='uncertain';message='Результат доставки не подтверждён';}
  }
  db.prepare("UPDATE notification_outbox SET status=?,last_error=?,next_attempt_at=?,sent_at=CASE WHEN ?='sent' THEN datetime('now') ELSE sent_at END WHERE id=?").run(status,message,next,status,row.id);log(row.id,status);return true;
 });
 const retry=db.transaction((id,actor)=>{const r=db.prepare("UPDATE notification_outbox SET status='pending',next_attempt_at=0,last_error='' WHERE id=? AND status='failed' AND attempts<20").run(id);if(r.changes)log(id,'manual_retry',actor);return !!r.changes;});
 const resolve=db.transaction((id,actor)=>{const r=db.prepare("UPDATE notification_outbox SET status='dismissed',next_attempt_at=0 WHERE id=? AND status='uncertain'").run(id);if(r.changes)log(id,'dismiss_uncertain',actor);return !!r.changes;});
 const stats=()=>{const counts={pending:0,sending:0,sent:0,failed:0,uncertain:0,dismissed:0};for(const r of db.prepare('SELECT status,COUNT(*) n FROM notification_outbox GROUP BY status').all())counts[r.status]=r.n;const worker=db.prepare('SELECT last_tick_ms,next_send_ms FROM rg_notification_worker WHERE id=1').get();const last=worker.last_tick_ms,t=now();return {counts,last_tick_ms:last,worker_recent:last>0&&t>=last&&t-last<60000,next_send_ms:worker.next_send_ms,ready_count:db.prepare("SELECT COUNT(*) n FROM notification_outbox WHERE status='pending' AND next_attempt_at<=?").get(Math.floor(t/1000)).n,oldest_pending:db.prepare("SELECT MIN(created_at) v FROM notification_outbox WHERE status='pending'").get().v};};
 return {claim:()=>claim.immediate(),settle:(...a)=>settle.immediate(...a),retry:(...a)=>retry.immediate(...a),resolve:(...a)=>resolve.immediate(...a),stats};
}

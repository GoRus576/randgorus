export function createSupportTickets(db,{notify=()=>{},audit=()=>{},owner,now=()=>Date.now()}){
 db.transaction(()=>{
 db.exec(`CREATE TABLE IF NOT EXISTS rg_support_thread(
 id INTEGER PRIMARY KEY,ticket_id INTEGER NOT NULL REFERENCES feedback_messages(id) ON DELETE CASCADE,
 role TEXT NOT NULL CHECK(role IN ('user','support')),message TEXT NOT NULL,
 created_ms INTEGER NOT NULL,actor_id TEXT NOT NULL,request_key TEXT,
 UNIQUE(actor_id,request_key));
 CREATE INDEX IF NOT EXISTS rg_support_thread_ticket ON rg_support_thread(ticket_id,id);
 CREATE INDEX IF NOT EXISTS rg_support_thread_rate ON rg_support_thread(actor_id,role,created_ms);
 CREATE TABLE IF NOT EXISTS rg_support_open_keys(actor_id TEXT NOT NULL,request_key TEXT NOT NULL,ticket_id INTEGER NOT NULL REFERENCES feedback_messages(id) ON DELETE CASCADE,PRIMARY KEY(actor_id,request_key));
 CREATE INDEX IF NOT EXISTS rg_support_ticket_user_id ON feedback_messages(user_id,id);
 CREATE INDEX IF NOT EXISTS rg_support_ticket_status_id ON feedback_messages(status,id);
 INSERT INTO rg_support_thread(ticket_id,role,message,created_ms,actor_id)
 SELECT f.id,'user',f.message,COALESCE(unixepoch(f.created_at)*1000,0),f.user_id FROM feedback_messages f
 WHERE NOT EXISTS(SELECT 1 FROM rg_support_thread t WHERE t.ticket_id=f.id);
 INSERT INTO rg_support_thread(ticket_id,role,message,created_ms,actor_id)
 SELECT f.id,'support',f.admin_reply,COALESCE(unixepoch(f.answered_at)*1000,unixepoch(f.created_at)*1000,0),'legacy'
 FROM feedback_messages f WHERE f.admin_reply<>'' AND NOT EXISTS(SELECT 1 FROM rg_support_thread t WHERE t.ticket_id=f.id AND t.role='support');
 CREATE TRIGGER IF NOT EXISTS rg_support_thread_no_update BEFORE UPDATE ON rg_support_thread BEGIN SELECT RAISE(ABORT,'support_history_locked'); END;
 `);
 }).immediate();
 const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
 const idOk=x=>Number.isSafeInteger(x)&&x>0;
 const keyOk=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{16,100}$/.test(x);
 const msg=(x,min=1)=>{if(typeof x!=='string'||x.trim().length<min||x.trim().length>2000)fail('Введите сообщение допустимой длины');return x.trim();};
 const categories=['question','idea','bug','other','payment'];
 const ticket=(id,uid,staff=false)=>{
  if(!idOk(id))fail('Некорректный номер обращения');
  const r=db.prepare('SELECT * FROM feedback_messages WHERE id=?').get(id);
  if(!r||(!staff&&r.user_id!==String(uid)))fail('Обращение не найдено',404);return r;
 };
 const detail=(id,uid,staff=false,before=Number.MAX_SAFE_INTEGER)=>{
  const r=ticket(id,uid,staff);if(!idOk(before))fail('Некорректная страница');
  const rows=db.prepare('SELECT id,role,message,created_ms FROM rg_support_thread WHERE ticket_id=? AND id<? ORDER BY id DESC LIMIT 51').all(id,before);
  const page=rows.slice(0,50);
  return {id:r.id,category:r.category,status:r.status,created_at:r.created_at,...(staff?{user_id:r.user_id}:{}),messages:page.reverse(),next_before:rows.length>50?page[0].id:null};
 };
 const list=(uid,staff=false,status='open',before=Number.MAX_SAFE_INTEGER)=>{
  if(!idOk(before)||!['open','all','new','answered','closed'].includes(status))fail('Некорректный фильтр');
  const where=staff?'1=1':'f.user_id=?',args=staff?[]:[String(uid)];
  const filter=status==='all'?'1=1':status==='open'?"f.status<>'closed'":"f.status=?";
  if(!['all','open'].includes(status))args.push(status);
  const rows=db.prepare(`SELECT f.id,f.category,f.message,f.status,f.created_at,f.answered_at${staff?',f.user_id':''},
   (SELECT COUNT(*) FROM rg_support_thread t WHERE t.ticket_id=f.id) message_count
   FROM feedback_messages f WHERE ${where} AND ${filter} AND f.id<? ORDER BY f.id DESC LIMIT 51`).all(...args,before);
  return {rows:rows.slice(0,50),next_before:rows.length>50?rows[49].id:null};
 };
 const create=db.transaction((uid,b)=>{
  uid=String(uid);const message=msg(b.message,5),category=b.category??'other',key=b.request_key;
  if(!categories.includes(category)||!keyOk(key))fail('Проверьте тему и идентификатор обращения');
  const existing=db.prepare('SELECT ticket_id FROM rg_support_open_keys WHERE actor_id=? AND request_key=?').get(uid,key);
  if(existing){const r=ticket(existing.ticket_id,uid);if(r.message!==message||r.category!==category)fail('Ключ уже использован',409);return {success:true,id:r.id,duplicate:true};}
  const t=now();
  if(db.prepare('SELECT COUNT(*) n FROM feedback_messages WHERE user_id=? AND unixepoch(created_at)*1000>=?').get(uid,t-3600000).n>=5)fail('Слишком много обращений. Попробуйте позже',429);
  const id=Number(db.prepare("INSERT INTO feedback_messages(user_id,category,message,status,created_at) VALUES(?,?,?,'new',datetime(?/1000,'unixepoch'))").run(uid,category,message,t).lastInsertRowid);
  db.prepare("INSERT INTO rg_support_thread(ticket_id,role,message,created_ms,actor_id) VALUES(?,'user',?,?,?)").run(id,message,t,uid);
  db.prepare('INSERT INTO rg_support_open_keys VALUES(?,?,?)').run(uid,key,id);
  notify('support:'+id+':new',owner,'💬 Новое обращение RandGoRus №'+id+'. Откройте раздел поддержки.','plain');
  return {success:true,id,duplicate:false};
 });
 const append=db.transaction((id,uid,b,staff=false)=>{
  uid=String(uid);const r=ticket(id,uid,staff),message=msg(staff?b.reply:b.message),key=b.request_key,role=staff?'support':'user';
  if(!keyOk(key))fail('Некорректный идентификатор сообщения');
  const old=db.prepare('SELECT * FROM rg_support_thread WHERE actor_id=? AND request_key=?').get(uid,key);
  if(old){if(old.ticket_id!==id||old.message!==message||old.role!==role)fail('Ключ уже использован',409);return {success:true,id:old.id,duplicate:true};}
  if(r.status==='closed')fail('Обращение закрыто',409);
  const t=now();
  if(!staff&&db.prepare("SELECT COUNT(*) n FROM rg_support_thread WHERE actor_id=? AND role='user' AND created_ms>=?").get(uid,t-3600000).n>=20)fail('Слишком много сообщений. Попробуйте позже',429);
  const mid=Number(db.prepare('INSERT INTO rg_support_thread(ticket_id,role,message,created_ms,actor_id,request_key) VALUES(?,?,?,?,?,?)').run(id,role,message,t,uid,key).lastInsertRowid);
  if(staff){
   db.prepare("UPDATE feedback_messages SET status='answered',admin_reply=?,answered_at=datetime(?/1000,'unixepoch') WHERE id=?").run(message,t,id);
   notify('support:message:'+mid,r.user_id,'💬 Ответ RandGoRus по обращению №'+id+'. Откройте «Обратная связь».','plain');audit(uid,String(id),'feedback_reply');
  }else{
   db.prepare("UPDATE feedback_messages SET status='new' WHERE id=?").run(id);
   notify('support:message:'+mid,owner,'💬 Дополнение к обращению RandGoRus №'+id+'. Откройте раздел поддержки.','plain');
  }
  return {success:true,id:mid,duplicate:false};
 });
 const close=db.transaction((id,uid,staff=false)=>{
  const r=ticket(id,uid,staff);
  if(r.status==='closed')return {success:true,already_closed:true};
  db.prepare("UPDATE feedback_messages SET status='closed' WHERE id=?").run(id);
  if(staff)audit(String(uid),String(id),'feedback_close');
  return {success:true,already_closed:false};
 });
 return {list,detail,create:(...a)=>create.immediate(...a),append:(...a)=>append.immediate(...a),close:(...a)=>close.immediate(...a)};
}

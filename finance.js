
export function createFinance(db,now=()=>Date.now()){
 db.exec(`CREATE TABLE IF NOT EXISTS rg_finance_entries(id INTEGER PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('payment','refund','expense','expense_reverse')),category TEXT NOT NULL,amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount>0),source TEXT NOT NULL,reference TEXT NOT NULL,related_id INTEGER REFERENCES rg_finance_entries(id),description TEXT NOT NULL,actor_id TEXT NOT NULL,occurred_ms INTEGER NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(source,reference));
 CREATE INDEX IF NOT EXISTS rg_finance_period ON rg_finance_entries(occurred_ms);
 CREATE TABLE IF NOT EXISTS rg_tariff_drafts(id INTEGER PRIMARY KEY,title TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('organizer','advertising')),description TEXT NOT NULL,price_kopecks INTEGER CHECK(price_kopecks IS NULL OR (typeof(price_kopecks)='integer' AND price_kopecks>=0)),duration_days INTEGER,archived_at TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE TRIGGER IF NOT EXISTS rg_finance_no_edit BEFORE UPDATE ON rg_finance_entries BEGIN SELECT RAISE(ABORT,'immutable finance entry'); END;
 CREATE TRIGGER IF NOT EXISTS rg_finance_no_delete BEFORE DELETE ON rg_finance_entries BEGIN SELECT RAISE(ABORT,'immutable finance entry'); END;`);
 const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
 const get=id=>db.prepare('SELECT * FROM rg_finance_entries WHERE id=?').get(id);
 const money=v=>Number.isSafeInteger(v)&&v>0&&v<=10000000000;
 const clean=(v,n)=>typeof v==='string'&&v.trim().length<=n?v.trim():'';
 const append=db.transaction(b=>{
  const {kind,amount,occurred_ms}=b;
  const source=clean(b.source,80),reference=clean(b.reference,200),category=clean(b.category,80),description=clean(b.description,1000),actor=clean(String(b.actor_id||''),80);
  const related=b.related_id==null?null:Number(b.related_id);
  if(!['payment','refund','expense','expense_reverse'].includes(kind)||!money(amount)||!source||!reference||!category||!description||!actor||!Number.isSafeInteger(occurred_ms)||occurred_ms<0||occurred_ms>now()||(related!==null&&(!Number.isSafeInteger(related)||related<=0)))fail('Проверьте параметры операции');
  const existing=db.prepare('SELECT * FROM rg_finance_entries WHERE source=? AND reference=?').get(source,reference);
  if(existing){if(existing.kind!==kind||existing.amount!==amount||existing.category!==category||existing.related_id!==related||existing.description!==description||existing.occurred_ms!==occurred_ms)fail('Этот идентификатор уже использован для другой операции',409);return {id:existing.id,duplicate:true};}
  if(kind==='refund'||kind==='expense_reverse'){
    const original=get(related);
    if(!original||original.kind!==(kind==='refund'?'payment':'expense')||original.category!==category||occurred_ms<original.occurred_ms)fail('Некорректная исходная операция');
    const used=db.prepare('SELECT COALESCE(SUM(amount),0) n FROM rg_finance_entries WHERE related_id=? AND kind=?').get(related,kind).n;
    if(amount>original.amount-used)fail('Сумма превышает остаток исходной операции',409);
  }else if(related!==null)fail('Лишняя связь с операцией');
  const r=db.prepare('INSERT INTO rg_finance_entries(kind,category,amount,source,reference,related_id,description,actor_id,occurred_ms) VALUES(?,?,?,?,?,?,?,?,?)').run(kind,category,amount,source,reference,related,description,actor,occurred_ms);
  return {id:Number(r.lastInsertRowid),duplicate:false};
 });
 const summarize=()=>{
  const dt=new Date(now()+10800000),y=dt.getUTCFullYear(),m=dt.getUTCMonth(),d=dt.getUTCDate();
  const cut=(y,m,d)=>Date.UTC(y,m,d)-10800000;
  const periods={today:cut(y,m,d),month:cut(y,m,1),year:cut(y,0,1),all:0},result={};
  for(const [k,start] of Object.entries(periods)){
   const r=db.prepare(`SELECT COALESCE(SUM(CASE WHEN kind='payment' THEN amount ELSE 0 END),0) received,COALESCE(SUM(CASE WHEN kind='refund' THEN amount ELSE 0 END),0) refunded,COALESCE(SUM(CASE WHEN kind='expense' THEN amount ELSE 0 END),0)-COALESCE(SUM(CASE WHEN kind='expense_reverse' THEN amount ELSE 0 END),0) expenses,COUNT(CASE WHEN kind IN ('payment','refund') THEN 1 END) payment_entries FROM rg_finance_entries WHERE occurred_ms>=? AND occurred_ms<=?`).get(start,now());
   result[k]={...r,net_revenue:r.received-r.refunded,net_after_expenses:r.received-r.refunded-r.expenses};
  }
  return result;
 };
 const tariffs=()=>db.prepare('SELECT * FROM rg_tariff_drafts ORDER BY id DESC LIMIT 200').all();
 const saveTariff=b=>{
  const title=clean(b.title,200),description=clean(b.description,2000),kind=b.kind,price=b.price_kopecks,duration=b.duration_days;
  if(!title||!['organizer','advertising'].includes(kind)||!(price===null||(Number.isSafeInteger(price)&&price>=0&&price<=10000000000))||!(duration===null||(Number.isInteger(duration)&&duration>=1&&duration<=3650)))fail('Проверьте параметры тарифа');
  if(b.id!=null){if(!Number.isSafeInteger(b.id)||b.id<=0)fail('Некорректный ID');const r=db.prepare('UPDATE rg_tariff_drafts SET title=?,kind=?,description=?,price_kopecks=?,duration_days=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND archived_at IS NULL').run(title,kind,description,price,duration,b.id);if(!r.changes)fail('Черновик не найден',404);return b.id;}
  return Number(db.prepare('INSERT INTO rg_tariff_drafts(title,kind,description,price_kopecks,duration_days) VALUES(?,?,?,?,?)').run(title,kind,description,price,duration).lastInsertRowid);
 };
 return {get,append:(b)=>append.immediate(b),summarize,tariffs,saveTariff};
}

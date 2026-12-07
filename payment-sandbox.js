// Isolated payment simulation. Never writes the real finance ledger or grants services.
export function createPaymentSandbox(db,now=()=>Date.now()){
 db.exec(`CREATE TABLE IF NOT EXISTS rg_payment_test_orders(
 id INTEGER PRIMARY KEY,request_key TEXT NOT NULL UNIQUE,tariff_id INTEGER NOT NULL,
 title TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('organizer','advertising')),
 amount_kopecks INTEGER NOT NULL CHECK(typeof(amount_kopecks)='integer' AND amount_kopecks BETWEEN 1 AND 10000000000),
 duration_days INTEGER,actor_id TEXT NOT NULL,created_ms INTEGER NOT NULL,expires_ms INTEGER NOT NULL,
 CHECK(expires_ms=created_ms+1800000));
 CREATE TABLE IF NOT EXISTS rg_payment_test_results(
 order_id INTEGER PRIMARY KEY REFERENCES rg_payment_test_orders(id),status TEXT NOT NULL CHECK(status IN ('simulated_paid','cancelled')),
 reference TEXT UNIQUE,amount_kopecks INTEGER,currency TEXT,created_ms INTEGER NOT NULL,actor_id TEXT NOT NULL,
 CHECK((status='simulated_paid' AND reference IS NOT NULL AND amount_kopecks>0 AND currency='RUB') OR
 (status='cancelled' AND reference IS NULL AND amount_kopecks IS NULL AND currency IS NULL)));
 CREATE TABLE IF NOT EXISTS rg_payment_test_fulfillments(
 order_id INTEGER PRIMARY KEY REFERENCES rg_payment_test_results(order_id),created_ms INTEGER NOT NULL);
 CREATE TRIGGER IF NOT EXISTS rg_payment_test_result_guard BEFORE INSERT ON rg_payment_test_results
 WHEN NOT EXISTS(SELECT 1 FROM rg_payment_test_orders o WHERE o.id=NEW.order_id
 AND NEW.created_ms>=o.created_ms AND NEW.created_ms<o.expires_ms AND NEW.actor_id=o.actor_id
 AND (NEW.status='cancelled' OR NEW.amount_kopecks=o.amount_kopecks))
 BEGIN SELECT RAISE(ABORT,'invalid_test_payment_result'); END;
 CREATE TRIGGER IF NOT EXISTS rg_payment_test_fulfillment_guard BEFORE INSERT ON rg_payment_test_fulfillments
 WHEN NOT EXISTS(SELECT 1 FROM rg_payment_test_results r WHERE r.order_id=NEW.order_id AND r.status='simulated_paid' AND r.created_ms=NEW.created_ms)
 BEGIN SELECT RAISE(ABORT,'invalid_test_fulfillment'); END;
 `);
 for(const table of ['rg_payment_test_orders','rg_payment_test_results','rg_payment_test_fulfillments']){
  db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'test_payment_history_locked'); END;
 CREATE TRIGGER IF NOT EXISTS ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'test_payment_history_locked'); END;`);
 }
 const fail=(message,status=409)=>{throw Object.assign(Error(message),{status});};
 const idValid=id=>Number.isSafeInteger(id)&&id>0;
 const keyValid=key=>typeof key==='string'&&/^[a-zA-Z0-9_-]{16,100}$/.test(key);
 const priceValid=v=>Number.isSafeInteger(v)&&v>0&&v<=10000000000;
 const order=id=>db.prepare('SELECT * FROM rg_payment_test_orders WHERE id=?').get(id);
 const result=id=>db.prepare('SELECT * FROM rg_payment_test_results WHERE order_id=?').get(id);
 const read=id=>{
  const o=order(id);if(!o)return null;const r=result(id);
  const fulfilled=!!db.prepare('SELECT 1 FROM rg_payment_test_fulfillments WHERE order_id=?').get(id);
  return {...o,currency:'RUB',status:r?.status||(now()>=o.expires_ms?'expired':'pending'),result:r||null,simulated_fulfillment:fulfilled,test_only:true};
 };
 const create=db.transaction((b,actor)=>{
  if(b.confirmed!==true||!idValid(b.tariff_id)||!priceValid(b.expected_amount_kopecks)||!keyValid(b.request_key))fail('Подтвердите тестовый заказ, тариф и стоимость',400);
  const old=db.prepare('SELECT * FROM rg_payment_test_orders WHERE request_key=?').get(b.request_key);
  if(old){if(old.actor_id!==String(actor)||old.tariff_id!==b.tariff_id||old.amount_kopecks!==b.expected_amount_kopecks)fail('Ключ уже использован для другого заказа');return {order:read(old.id),duplicate:true};}
  const tariff=db.prepare('SELECT * FROM rg_tariff_drafts WHERE id=? AND archived_at IS NULL').get(b.tariff_id);
  if(!tariff||!priceValid(tariff.price_kopecks))fail('Платный черновик тарифа недоступен');
  if(tariff.price_kopecks!==b.expected_amount_kopecks)fail('Цена изменилась. Обновите список тарифов');
  const t=now();
  const id=Number(db.prepare('INSERT INTO rg_payment_test_orders(request_key,tariff_id,title,kind,amount_kopecks,duration_days,actor_id,created_ms,expires_ms) VALUES(?,?,?,?,?,?,?,?,?)').run(b.request_key,tariff.id,tariff.title,tariff.kind,tariff.price_kopecks,tariff.duration_days,String(actor),t,t+1800000).lastInsertRowid);
  return {order:read(id),duplicate:false};
 });
 const settle=db.transaction((id,b,actor)=>{
  if(!idValid(id)||b.confirmed!==true||!['simulated_paid','cancelled'].includes(b.status))fail('Подтвердите тестовый результат',400);
  const o=order(id);if(!o||o.actor_id!==String(actor))fail('Тестовый заказ не найден',404);
  const paid=b.status==='simulated_paid';
  if(paid&&(!keyValid(b.reference)||!priceValid(b.amount_kopecks)||b.currency!=='RUB'))fail('Проверьте тестовую сумму, валюту и идентификатор',400);
  const ref=paid?b.reference:null,amount=paid?b.amount_kopecks:null,currency=paid?'RUB':null;
  if(paid&&amount!==o.amount_kopecks)fail('Сумма не соответствует заказу');
  const old=result(id);
  if(old){if(old.status!==b.status||old.reference!==ref||old.amount_kopecks!==amount||old.currency!==currency)fail('Результат заказа уже зафиксирован');return {order:read(id),duplicate:true};}
  const t=now();
  if(t>=o.expires_ms)fail('Срок тестового заказа истёк');
  if(ref&&db.prepare('SELECT 1 FROM rg_payment_test_results WHERE reference=?').get(ref))fail('Идентификатор уже использован');
  db.prepare('INSERT INTO rg_payment_test_results VALUES(?,?,?,?,?,?,?)').run(id,b.status,ref,amount,currency,t,String(actor));
  if(paid)db.prepare('INSERT INTO rg_payment_test_fulfillments VALUES(?,?)').run(id,t);
  return {order:read(id),duplicate:false};
 });
 const list=(before=Number.MAX_SAFE_INTEGER)=>{
  if(!idValid(before))fail('Некорректная страница',400);
  const rows=db.prepare('SELECT id FROM rg_payment_test_orders WHERE id<? ORDER BY id DESC LIMIT 51').all(before);
  const page=rows.slice(0,50);
  return {test_only:true,payments_connected:false,real_services_enabled:false,provider:null,rows:page.map(r=>read(r.id)),next:rows.length>50?page.at(-1).id:null,
   tariffs:db.prepare("SELECT id,title,kind,price_kopecks,duration_days FROM rg_tariff_drafts WHERE archived_at IS NULL AND price_kopecks>0 ORDER BY id").all()};
 };
 return {create:(...a)=>create.immediate(...a),settle:(...a)=>settle.immediate(...a),list};
}

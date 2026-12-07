// Isolated payment simulation. Never writes the real finance ledger or grants services.
// Fixed, provisional product definitions for the six existing paid draft tariffs.
const products=new Map([
 ['Аналитика Старт',{service:'analytics_start',kind:'organizer',units:1,duration_days:7}],
 ['Аналитика PRO',{service:'analytics_pro',kind:'organizer',units:10,duration_days:30}],
 ['Дополнительный канал MAX',{service:'extra_max_channel',kind:'organizer',units:1,duration_days:null}],
 ['Продвижение розыгрыша',{service:'promotion',kind:'advertising',units:1,duration_days:1}],
 ['Реклама в каталоге',{service:'catalog_ad',kind:'advertising',units:1,duration_days:1}],
 ['Баннер на главной',{service:'home_ad',kind:'advertising',units:1,duration_days:1}]
]);
function product(t){const p=products.get(t.title);return p&&t.kind===p.kind&&t.duration_days===p.duration_days?p:null;}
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
 CREATE TABLE IF NOT EXISTS rg_payment_test_service_specs(
 order_id INTEGER PRIMARY KEY REFERENCES rg_payment_test_orders(id),
 service TEXT NOT NULL,units INTEGER NOT NULL,duration_days INTEGER,
 CHECK((service='analytics_start' AND units=1 AND duration_days IS 7)
 OR (service='analytics_pro' AND units=10 AND duration_days IS 30)
 OR (service='extra_max_channel' AND units=1 AND duration_days IS NULL)
 OR (service IN ('promotion','catalog_ad','home_ad') AND units=1 AND duration_days IS 1)));
 CREATE TABLE IF NOT EXISTS rg_payment_test_renewals(
 order_id INTEGER PRIMARY KEY REFERENCES rg_payment_test_orders(id),
 previous_order_id INTEGER NOT NULL REFERENCES rg_payment_test_orders(id),CHECK(order_id<>previous_order_id));
 CREATE TABLE IF NOT EXISTS rg_payment_test_windows(
 order_id INTEGER PRIMARY KEY REFERENCES rg_payment_test_fulfillments(order_id),
 service TEXT NOT NULL,starts_ms INTEGER NOT NULL,ends_ms INTEGER NOT NULL,
 previous_order_id INTEGER UNIQUE REFERENCES rg_payment_test_windows(order_id),
 CHECK(ends_ms>starts_ms));
 CREATE INDEX IF NOT EXISTS rg_payment_test_windows_service ON rg_payment_test_windows(service,starts_ms,ends_ms);
 CREATE TRIGGER IF NOT EXISTS rg_payment_test_renewal_guard BEFORE INSERT ON rg_payment_test_renewals
 WHEN NOT EXISTS(SELECT 1 FROM rg_payment_test_orders o JOIN rg_payment_test_service_specs s ON s.order_id=o.id
 JOIN rg_payment_test_windows w ON w.order_id=NEW.previous_order_id JOIN rg_payment_test_orders prev ON prev.id=w.order_id
 WHERE o.id=NEW.order_id AND o.actor_id=prev.actor_id AND o.tariff_id=prev.tariff_id AND s.service=w.service
 AND s.duration_days IS NOT NULL AND NOT EXISTS(SELECT 1 FROM rg_payment_test_results WHERE order_id=o.id))
 BEGIN SELECT RAISE(ABORT,'invalid_test_renewal'); END;
 CREATE TRIGGER IF NOT EXISTS rg_payment_test_window_guard BEFORE INSERT ON rg_payment_test_windows
 WHEN NOT EXISTS(SELECT 1 FROM rg_payment_test_service_specs s JOIN rg_payment_test_results r ON r.order_id=s.order_id
 JOIN rg_payment_test_fulfillments f ON f.order_id=s.order_id
 WHERE s.order_id=NEW.order_id AND s.service=NEW.service AND s.duration_days IS NOT NULL
 AND r.status='simulated_paid' AND f.created_ms=r.created_ms
 AND NEW.ends_ms=NEW.starts_ms+s.duration_days*86400000
 AND NEW.previous_order_id IS (SELECT previous_order_id FROM rg_payment_test_renewals WHERE order_id=NEW.order_id)
 AND NEW.starts_ms=MAX(r.created_ms,COALESCE((SELECT ends_ms FROM rg_payment_test_windows WHERE order_id=NEW.previous_order_id),r.created_ms)))
 OR (NEW.service IN ('promotion','catalog_ad','home_ad') AND EXISTS(
 SELECT 1 FROM rg_payment_test_service_specs s JOIN rg_payment_test_results r ON r.order_id=s.order_id
 JOIN rg_payment_test_fulfillments f ON f.order_id=s.order_id LEFT JOIN rg_payment_test_windows w ON w.order_id=s.order_id
 WHERE s.order_id<>NEW.order_id AND s.service=NEW.service AND r.status='simulated_paid'
 AND COALESCE(w.starts_ms,r.created_ms)<NEW.ends_ms
 AND COALESCE(w.ends_ms,r.created_ms+s.duration_days*86400000)>NEW.starts_ms))
 BEGIN SELECT RAISE(ABORT,'invalid_or_overlapping_test_window'); END;
 CREATE TRIGGER IF NOT EXISTS rg_payment_test_spec_guard BEFORE INSERT ON rg_payment_test_service_specs
 WHEN NOT EXISTS(SELECT 1 FROM rg_payment_test_orders o WHERE o.id=NEW.order_id
 AND o.duration_days IS NEW.duration_days
 AND NEW.service=CASE o.title WHEN 'Аналитика Старт' THEN 'analytics_start' WHEN 'Аналитика PRO' THEN 'analytics_pro' WHEN 'Дополнительный канал MAX' THEN 'extra_max_channel' WHEN 'Продвижение розыгрыша' THEN 'promotion' WHEN 'Реклама в каталоге' THEN 'catalog_ad' WHEN 'Баннер на главной' THEN 'home_ad' ELSE '' END
 AND ((o.kind='organizer' AND NEW.service IN ('analytics_start','analytics_pro','extra_max_channel'))
 OR (o.kind='advertising' AND NEW.service IN ('promotion','catalog_ad','home_ad'))))
 OR EXISTS(SELECT 1 FROM rg_payment_test_results r WHERE r.order_id=NEW.order_id)
 BEGIN SELECT RAISE(ABORT,'invalid_test_service_spec'); END;
 CREATE TRIGGER IF NOT EXISTS rg_payment_test_result_guard BEFORE INSERT ON rg_payment_test_results
 WHEN NOT EXISTS(SELECT 1 FROM rg_payment_test_orders o WHERE o.id=NEW.order_id
 AND NEW.created_ms>=o.created_ms AND NEW.created_ms<o.expires_ms AND NEW.actor_id=o.actor_id
 AND (NEW.status='cancelled' OR NEW.amount_kopecks=o.amount_kopecks))
 BEGIN SELECT RAISE(ABORT,'invalid_test_payment_result'); END;
 CREATE TRIGGER IF NOT EXISTS rg_payment_test_fulfillment_guard BEFORE INSERT ON rg_payment_test_fulfillments
 WHEN NOT EXISTS(SELECT 1 FROM rg_payment_test_results r WHERE r.order_id=NEW.order_id AND r.status='simulated_paid' AND r.created_ms=NEW.created_ms)
 BEGIN SELECT RAISE(ABORT,'invalid_test_fulfillment'); END;
 `);
 for(const table of ['rg_payment_test_orders','rg_payment_test_results','rg_payment_test_fulfillments','rg_payment_test_service_specs','rg_payment_test_renewals','rg_payment_test_windows']){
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
  const spec=db.prepare('SELECT service,units,duration_days FROM rg_payment_test_service_specs WHERE order_id=?').get(id)||null;
  const w=db.prepare('SELECT * FROM rg_payment_test_windows WHERE order_id=?').get(id);
  const renewal=db.prepare('SELECT previous_order_id FROM rg_payment_test_renewals WHERE order_id=?').get(id);
  const entitlement=fulfilled&&spec?{...spec,starts_ms:w?.starts_ms??r.created_ms,ends_ms:spec.duration_days===null?null:(w?.ends_ms??r.created_ms+spec.duration_days*86400000),test_only:true,live_activation:false}:null;
  const t=now();
  const service_state=!entitlement?null:entitlement.ends_ms===null?'unassigned':t<entitlement.starts_ms?'scheduled':t>=entitlement.ends_ms?'expired':'active';
  const can_renew=!!w&&!db.prepare('SELECT 1 FROM rg_payment_test_windows WHERE previous_order_id=?').get(id);
  return {...o,service_spec:spec,test_entitlement:entitlement,service_state,can_renew,renewal_of:renewal?.previous_order_id??null,currency:'RUB',status:r?.status||(t>=o.expires_ms?'expired':'pending'),result:r||null,simulated_fulfillment:fulfilled,test_only:true};
 };
 const create=db.transaction((b,actor)=>{
  if(b.confirmed!==true||!idValid(b.tariff_id)||!priceValid(b.expected_amount_kopecks)||!keyValid(b.request_key))fail('Подтвердите тестовый заказ, тариф и стоимость',400);
  const renew=b.renewal_of??null;if(renew!==null&&!idValid(renew))fail('Некорректное продление',400);
  const old=db.prepare('SELECT * FROM rg_payment_test_orders WHERE request_key=?').get(b.request_key);
  if(old){if(old.actor_id!==String(actor)||old.tariff_id!==b.tariff_id||old.amount_kopecks!==b.expected_amount_kopecks||read(old.id).renewal_of!==renew)fail('Ключ уже использован для другого заказа');return {order:read(old.id),duplicate:true};}
  const tariff=db.prepare('SELECT * FROM rg_tariff_drafts WHERE id=? AND archived_at IS NULL').get(b.tariff_id);
  if(!tariff||!priceValid(tariff.price_kopecks))fail('Платный черновик тарифа недоступен');
  if(tariff.price_kopecks!==b.expected_amount_kopecks)fail('Цена изменилась. Обновите список тарифов');
  const spec=product(tariff);if(!spec)fail('Для тарифа не настроена тестовая услуга');
  if(renew!==null){
   const prev=read(renew);
   if(!prev||prev.actor_id!==String(actor)||prev.tariff_id!==tariff.id||!prev.can_renew||prev.service_spec?.service!==spec.service||spec.duration_days===null)fail('Продление недоступно');
  }
  const t=now();
  const id=Number(db.prepare('INSERT INTO rg_payment_test_orders(request_key,tariff_id,title,kind,amount_kopecks,duration_days,actor_id,created_ms,expires_ms) VALUES(?,?,?,?,?,?,?,?,?)').run(b.request_key,tariff.id,tariff.title,tariff.kind,tariff.price_kopecks,tariff.duration_days,String(actor),t,t+1800000).lastInsertRowid);
  db.prepare('INSERT INTO rg_payment_test_service_specs VALUES(?,?,?,?)').run(id,spec.service,spec.units,spec.duration_days);
  if(renew!==null)db.prepare('INSERT INTO rg_payment_test_renewals VALUES(?,?)').run(id,renew);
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
  const current=read(id),spec=current.service_spec;
  let window=null;
  if(paid&&spec?.duration_days!==null&&spec){
   const prev=current.renewal_of===null?null:read(current.renewal_of);
   if(current.renewal_of!==null&&(!prev||!prev.can_renew))fail('Предыдущая услуга уже продлена');
   const start=Math.max(t,prev?.test_entitlement?.ends_ms??t),end=start+spec.duration_days*86400000;
   if(['promotion','catalog_ad','home_ad'].includes(spec.service)){
    const conflict=db.prepare(`SELECT 1 FROM rg_payment_test_service_specs s JOIN rg_payment_test_results r ON r.order_id=s.order_id JOIN rg_payment_test_fulfillments f ON f.order_id=s.order_id LEFT JOIN rg_payment_test_windows w ON w.order_id=s.order_id WHERE s.service=? AND r.status='simulated_paid' AND COALESCE(w.starts_ms,r.created_ms)<? AND COALESCE(w.ends_ms,r.created_ms+s.duration_days*86400000)>? LIMIT 1`).get(spec.service,end,start);
    if(conflict)fail('Тестовое рекламное место занято в этот период');
   }
   window=[id,spec.service,start,end,current.renewal_of];
  }
  db.prepare('INSERT INTO rg_payment_test_results VALUES(?,?,?,?,?,?,?)').run(id,b.status,ref,amount,currency,t,String(actor));
  if(paid)db.prepare('INSERT INTO rg_payment_test_fulfillments VALUES(?,?)').run(id,t);
  if(window)db.prepare('INSERT INTO rg_payment_test_windows VALUES(?,?,?,?,?)').run(...window);
  return {order:read(id),duplicate:false};
 });
 // Only mapped, non-archived, unambiguous draft products may appear in the buyer preview.
 const catalog=()=>{
  const rows=db.prepare("SELECT id,title,kind,price_kopecks,duration_days FROM rg_tariff_drafts WHERE archived_at IS NULL AND price_kopecks>0 ORDER BY id").all().filter(t=>priceValid(t.price_kopecks)&&product(t));
  const counts=new Map();
  for(const t of rows){const k=product(t).service;counts.set(k,(counts.get(k)||0)+1);}
  return rows.filter(t=>counts.get(product(t).service)===1).map(t=>({...t,service_spec:product(t)}));
 };
 const list=(before=Number.MAX_SAFE_INTEGER)=>{
  if(!idValid(before))fail('Некорректная страница',400);
  const rows=db.prepare('SELECT id FROM rg_payment_test_orders WHERE id<? ORDER BY id DESC LIMIT 51').all(before);
  const page=rows.slice(0,50);
  const t=now();
  const slots=['promotion','catalog_ad','home_ad'].map(service=>{
   const windows=db.prepare(`SELECT COALESCE(w.starts_ms,r.created_ms) starts_ms,COALESCE(w.ends_ms,r.created_ms+s.duration_days*86400000) ends_ms
    FROM rg_payment_test_service_specs s JOIN rg_payment_test_results r ON r.order_id=s.order_id JOIN rg_payment_test_fulfillments f ON f.order_id=s.order_id LEFT JOIN rg_payment_test_windows w ON w.order_id=s.order_id
    WHERE s.service=? AND r.status='simulated_paid' AND COALESCE(w.ends_ms,r.created_ms+s.duration_days*86400000)>? ORDER BY starts_ms,ends_ms`).all(service,t);
   let earliest=t;for(const w of windows){if(w.starts_ms>=earliest+86400000)break;if(w.ends_ms>earliest)earliest=w.ends_ms;}
   return {service,available_now:earliest===t,earliest_start_ms:earliest,test_only:true};
  });
  return {test_only:true,payments_connected:false,real_services_enabled:false,provider:null,slots,rows:page.map(r=>read(r.id)),next:rows.length>50?page.at(-1).id:null,
   tariffs:db.prepare("SELECT id,title,kind,price_kopecks,duration_days FROM rg_tariff_drafts WHERE archived_at IS NULL AND price_kopecks>0 ORDER BY id").all().filter(t=>priceValid(t.price_kopecks)&&product(t)).map(t=>({...t,service_spec:product(t)}))};
 };
 return {create:(...a)=>create.immediate(...a),settle:(...a)=>settle.immediate(...a),list,catalog};
}

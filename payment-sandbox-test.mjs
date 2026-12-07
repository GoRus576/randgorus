import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {createFinance} from './finance.js';
import {createPaymentSandbox} from './payment-sandbox.js';
const db=new Database(':memory:');
try{
 db.pragma('foreign_keys=ON');db.pragma('recursive_triggers=ON');
 let t=1000000;const now=()=>t;const finance=createFinance(db,now),s=createPaymentSandbox(db,now);
 const tariff=finance.saveTariff({title:'Аналитика Старт',kind:'organizer',description:'QA',price_kopecks:4900,duration_days:7});
 const free=finance.saveTariff({title:'QA free',kind:'organizer',description:'QA',price_kopecks:0,duration_days:null});
 const body={tariff_id:tariff,expected_amount_kopecks:4900,request_key:'qa-order-key-00001',confirmed:true};
 const order=s.create(body,'100').order;assert.equal(order.status,'pending');
 assert.equal(s.create(body,'100').duplicate,true);assert.throws(()=>s.create(body,'200'),{status:409});
 assert.throws(()=>s.create({...body,tariff_id:free,request_key:'qa-order-key-00002'},'100'),{status:409});
 finance.saveTariff({id:tariff,title:'Реклама в каталоге',kind:'advertising',description:'QA changed',price_kopecks:9900,duration_days:1});
 assert.equal(s.create(body,'100').order.title,'Аналитика Старт');
 assert.equal(s.create(body,'100').order.duration_days,7);
 assert.throws(()=>s.create({...body,request_key:'qa-order-key-00003'},'100'),{status:409});
 const paid={status:'simulated_paid',reference:'qa-provider-ref-001',amount_kopecks:4900,currency:'RUB',confirmed:true};
 assert.throws(()=>s.settle(order.id,paid,'200'),{status:404});
 assert.throws(()=>s.settle(order.id,{...paid,amount_kopecks:9900},'100'),{status:409});
 db.exec("CREATE TRIGGER qa_fail_fulfill BEFORE INSERT ON rg_payment_test_fulfillments BEGIN SELECT RAISE(ABORT,'QA rollback'); END;");
 assert.throws(()=>s.settle(order.id,paid,'100'),/QA rollback/);
 assert.equal(s.list().rows[0].status,'pending');
 db.exec('DROP TRIGGER qa_fail_fulfill');
 assert.equal(s.settle(order.id,paid,'100').order.simulated_fulfillment,true);
 assert.equal(s.settle(order.id,paid,'100').duplicate,true);
 assert.throws(()=>s.settle(order.id,{...paid,reference:'qa-provider-ref-002'},'100'),{status:409});
 const b=s.create({...body,expected_amount_kopecks:9900,request_key:'qa-order-key-00004'},'100').order;
 assert.throws(()=>s.settle(b.id,{...paid,amount_kopecks:9900},'100'),{status:409});
 assert.equal(s.settle(b.id,{status:'cancelled',confirmed:true},'100').order.status,'cancelled');
 assert.throws(()=>s.settle(b.id,{...paid,reference:'qa-provider-ref-002',amount_kopecks:9900},'100'),{status:409});
 const c=s.create({...body,expected_amount_kopecks:9900,request_key:'qa-order-key-00005'},'100').order;
 t+=1800000;
 assert.equal(s.list().rows[0].status,'expired');
 assert.throws(()=>s.settle(c.id,{...paid,reference:'qa-provider-ref-003',amount_kopecks:9900},'100'),{status:409});
 assert.equal(s.settle(order.id,paid,'100').duplicate,true);
 assert.throws(()=>db.prepare('UPDATE rg_payment_test_orders SET amount_kopecks=1 WHERE id=?').run(order.id),/test_payment_history_locked/);
 assert.throws(()=>db.prepare('DELETE FROM rg_payment_test_results WHERE order_id=?').run(order.id),/test_payment_history_locked/);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM rg_payment_test_fulfillments').get().n,1);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM rg_finance_entries').get().n,0);
 assert.equal(createPaymentSandbox(db,now).list().rows.length,3);
 const cases=[
 ['Аналитика Старт','organizer',7,'analytics_start',1],
 ['Аналитика PRO','organizer',30,'analytics_pro',10],
 ['Дополнительный канал MAX','organizer',null,'extra_max_channel',1],
 ['Продвижение розыгрыша','advertising',1,'promotion',1],
 ['Реклама в каталоге','advertising',1,'catalog_ad',1],
 ['Баннер на главной','advertising',1,'home_ad',1]
 ];
 for(const [i,[title,kind,days,service,units]] of cases.entries()){
  const tariff_id=finance.saveTariff({title,kind,description:'QA',price_kopecks:5000,duration_days:days});
  const body={tariff_id,expected_amount_kopecks:5000,request_key:'qa-product-order-'+i,confirmed:true};
  const order=s.create(body,'100').order;
  assert.equal(order.service_spec.service,service);
  assert.equal(order.service_spec.units,units);
  assert.equal(order.test_entitlement,null);
  const input={status:'simulated_paid',reference:'qa-product-result-'+i,amount_kopecks:5000,currency:'RUB',confirmed:true};
  const settled=s.settle(order.id,input,'100').order;
  assert.deepEqual(settled.test_entitlement,{service,units,duration_days:days,starts_ms:t,ends_ms:days===null?null:t+days*86400000,test_only:true,live_activation:false});
  assert.equal(s.settle(order.id,input,'100').duplicate,true);
  assert.throws(()=>db.prepare('UPDATE rg_payment_test_service_specs SET units=99 WHERE order_id=?').run(order.id),/test_payment_history_locked/);
 }
 const unknown=finance.saveTariff({title:'QA unmapped',kind:'organizer',description:'QA',price_kopecks:5000,duration_days:7});
 assert.throws(()=>s.create({tariff_id:unknown,expected_amount_kopecks:5000,request_key:'qa-unmapped-order',confirmed:true},'100'),{status:409});
 assert.ok(!s.list().tariffs.some(r=>r.id===unknown));
 assert.equal(db.prepare('SELECT COUNT(*) n FROM rg_payment_test_fulfillments').get().n,7);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM rg_finance_entries').get().n,0);
 console.log('Six mapped service specifications, immutable quotas, duration, rejected unmapped tariff and isolated entitlements OK');
 console.log('Payment sandbox: price snapshot, idempotency, exact amount/currency, reference uniqueness, cancellation, expiry, atomic simulated fulfillment and zero real ledger entries OK');
}finally{db.close();}

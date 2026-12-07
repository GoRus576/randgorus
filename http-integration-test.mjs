import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

// Isolated synthetic identities and a deliberately non-production configuration.
const work=await mkdtemp(path.join(tmpdir(),'rg-http-'));
const synthetic='randgorus-qa-only-synthetic';
const portServer=net.createServer();
await new Promise(r=>portServer.listen(0,'127.0.0.1',r));
const port=portServer.address().port;
await new Promise(r=>portServer.close(r));
const blocker=path.join(work,'block-network.mjs');
await writeFile(blocker,String.raw`globalThis.fetch=async(input,init)=>{
 const u=new URL(String(input)),m=u.pathname.match(/^\/chats\/(-771|-772|-773)(\/members(?:\/me)?)?$/);
 if(m&&init?.method==='GET'){
  const id=Number(m[1]),link='https://max.ru/qa-create-'+Math.abs(id);
  const body=!m[2]?{type:'channel',owner_id:100,title:'QA channel '+id,link}:m[2]==='/members/me'?{is_admin:true}:{members:[{user_id:100,is_owner:true}]};
  return new Response(JSON.stringify(body),{status:200,headers:{'Content-Type':'application/json'}});
 }
 throw new Error('External requests disabled in integration test');
};`);
const child=spawn(process.execPath,['--import',pathToFileURL(blocker).href,'web/server.js'],{env:{PATH:process.env.PATH||'/usr/bin:/bin',HOME:work,RG_PORT:String(port),RG_DB_PATH:path.join(work,'qa.db'),RG_PRIZE_IMAGE_DIR:path.join(work,'images'),RG_BACKUP_STATUS_FILE:path.join(work,'backup.json'),ADMIN_ID:'100',MAX_TOKEN:synthetic,RG_TEST_CHANNEL_ID:''},stdio:['ignore','pipe','pipe']});
let log='',count=0;
child.stdout.on('data',d=>log+=d);
child.stderr.on('data',d=>log+=d);
const exit=once(child,'exit');
function data(id,offset=0){
 const params=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)+offset),user:JSON.stringify({id,first_name:'QA only'}),query_id:'qa'});
 const material=[...params].sort((a,b)=>a[0].localeCompare(b[0])).map(([k,v])=>k+'='+v).join('\n');
 const secret=crypto.createHmac('sha256','WebAppData').update(synthetic).digest();
 params.set('hash',crypto.createHmac('sha256',secret).update(material).digest('hex'));
 return params.toString();
}
async function call(route,status,token,body){
 const headers={};if(token)headers.Authorization='Bearer '+token;
 if(body!==undefined)headers['Content-Type']='application/json';
 const response=await fetch('http://127.0.0.1:'+port+route,{headers,method:body===undefined?'GET':'POST',body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
 if(route.startsWith('/api/'))assert.match(response.headers.get('cache-control')||'',/no-store/);
 const raw=await response.text();
 assert.equal(response.status,status,route+' expected '+status+' got '+response.status+' '+raw.slice(0,200));
 count++;
 try{return JSON.parse(raw);}catch{return raw;}
}
async function login(id,status=200,raw=data(id)){return call('/api/auth/max',status,null,{initData:raw});}
try{
 let started=false;
 for(let i=0;i<60;i++){
  if(child.exitCode!==null)break;
  try{const r=await fetch('http://127.0.0.1:'+port+'/api/health',{signal:AbortSignal.timeout(300)});if(r.ok){started=true;break;}}catch{}
  await sleep(100);
 }
 assert.ok(started,'isolated web startup failed');
 const live=await call('/api/health',200);assert.equal(live.max_api_state,'unavailable');
 await call('/api/admin/summary',401);
 await call('/api/bonuses/progress/1',401);
 await call('/api/organizer/ranking?year=2026&half=2',401);
 await call('/api/admin/bonus-organizer-ranking?year=2026&half=2',401);
 await login(999,403);
 await login(100,401,data(100,-901));
 await login(100,401,data(100,301));
 await login(100,401,data(100).replace('QA+only','changed'));
 await login(100,401,data(100)+'&hash=bad');
 await login(100,401,'');
 // Valid synthetic signatures with ambiguous fields must still fail validation.
 const signed=params=>{params.delete('hash');const secret=crypto.createHmac('sha256','WebAppData').update(synthetic).digest();const material=[...params].sort((a,b)=>a[0].localeCompare(b[0])).map(([k,v])=>k+'='+v).join('\n');params.set('hash',crypto.createHmac('sha256',secret).update(material).digest('hex'));return params.toString();};
 const duplicate=new URLSearchParams(data(100));duplicate.append('user',JSON.stringify({id:100}));await login(100,401,signed(duplicate));
 const fractional=new URLSearchParams(data(100));fractional.set('auth_date',String(Math.floor(Date.now()/1000)+0.5));await login(100,401,signed(fractional));
 await login(0,401);await login('9007199254740993',401);
 await login(100,401,data(100)+'zz');
 const rawPost=async(route,body,status,token)=>{const r=await fetch('http://127.0.0.1:'+port+route,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body});assert.equal(r.status,status,route);assert.match(r.headers.get('cache-control')||'',/no-store/);await r.json();count++;};
 await rawPost('/api/admin/organizer-referral/settings','{bad',401);
 await rawPost('/api/auth/max','{bad',400);
 await rawPost('/api/auth/max',JSON.stringify({initData:'x'.repeat(40000)}),413);
 const owner=(await login(100)).token;
 assert.ok(owner);
 await rawPost('/api/admin/organizer-referral/settings','{bad',400,owner);
 await call('/api/auth/session',401,'not-a-token');
 assert.ok(!log.includes('{bad'));

 await call('/api/prize-growth',401);
 await call('/api/admin/prize-growth',401);
 const growth=await call('/api/prize-growth',200,owner);
 assert.equal(growth.state,'preview');assert.equal(growth.estimated_rub,0);assert.equal(growth.max_rub,10000);assert.equal(growth.payout_enabled,false);assert.equal(growth.funding_confirmed,false);
 assert.deepEqual((await call('/api/stats',200,owner)).growth_preview,growth);
 assert.deepEqual(await call('/api/admin/prize-growth',200,owner),growth);

 await call('/api/organizer-referral/status',401);
 await call('/api/admin/organizer-referral',401);
 assert.equal((await call('/api/organizer-referral/status',200,owner)).enabled,false);
 await call('/api/organizer-referral/invite',409,owner,{});
 await call('/api/admin/organizer-referral/settings',400,owner,{enabled:true});
 await call('/api/admin/organizer-referral/settings',200,owner,{enabled:true,confirmed:true});
 const orgCode=(await call('/api/organizer-referral/invite',200,owner,{})).code;
 assert.match(orgCode,/^[a-f0-9]{32}$/);
 assert.equal((await call('/api/organizer-referral/invite',200,owner,{})).code,orgCode);
 await call('/api/organizer-referral/accept',409,owner,{code:orgCode});
 await call('/api/organizer-referral/accept',400,owner,{code:'invalid'});
 const orgReport=await call('/api/admin/organizer-referral',200,owner);
 assert.equal(orgReport.accepted,0);assert.equal(orgReport.rewards_enabled,false);
 await call('/api/admin/organizer-referral/settings',200,owner,{enabled:false,confirmed:true});
 await call('/api/organizer-referral/invite',409,owner,{});

 await call('/api/bonuses/progress/999999',404,owner);
 await call('/api/bonuses/progress/0',400,owner);
 await call('/api/organizer/ranking?year=2026&half=3',400,owner);
 const emptyRanking=await call('/api/organizer/ranking?year=2026&half=2',200,owner);assert.deepEqual(emptyRanking.rows,[]);assert.equal(emptyRanking.own,null);assert.equal(emptyRanking.rewards_enabled,false);
 await call('/api/admin/bonus-organizer-ranking?year=2026&half=2',200,owner);

 const session=await call('/api/auth/session',200,owner);assert.equal(session.is_admin,true);
 const health=await call('/api/admin/system-health',200,owner);assert.equal(health.max_api.state,'unavailable');assert.ok(health.max_api.checked_at);
 for(const route of ['/api/admin/summary','/api/admin/finance','/api/admin/advertising','/api/admin/maintenance','/api/admin/organizer-access','/api/admin/analytics','/api/admin/notification-health','/api/admin/bonus-campaigns','/api/admin/users','/api/admin/reports','/api/admin/moderators','/api/giveaways','/api/me','/api/profile','/api/maintenance/status'])await call(route,200,owner);
 await call('/api/profile/mode',400,owner,{mode:'invalid'});
 await call('/api/profile/mode',200,owner,{mode:'organizer'});
 assert.equal((await call('/api/profile',200,owner)).app_mode,'organizer');
 const managerRights=['moderator_assign','moderator_edit','moderator_remove','approve','reports'];
 await call('/api/admin/moderators',200,owner,{user_id:'200',permissions:managerRights});
 const manager=(await login(200)).token;
 await call('/api/feedback/mine',401);
 const supportBody={category:'payment',message:'QA private ticket',request_key:'qa-support-open-0001'};
 const ticket=await call('/api/feedback',200,owner,supportBody);
 assert.equal((await call('/api/feedback',200,owner,supportBody)).duplicate,true);
 await call('/api/feedback',409,owner,{...supportBody,message:'QA changed ticket'});
 assert.equal((await call('/api/feedback/mine',200,owner)).rows[0].id,ticket.id);
 await call('/api/admin/feedback',403,manager);
 const detailRoute='/api/feedback/'+ticket.id,staffRoute='/api/admin/feedback/'+ticket.id;
 await call(detailRoute,403,manager);
 await call(staffRoute,403,manager);
 const reply={reply:'QA first answer',request_key:'qa-support-reply-001'};
 await call(staffRoute+'/reply',403,manager,reply);
 await call(staffRoute+'/reply',200,owner,reply);
 assert.equal((await call(staffRoute+'/reply',200,owner,reply)).duplicate,true);
 const follow={message:'QA follow up',request_key:'qa-support-follow-001'};
 await call(detailRoute+'/message',200,owner,follow);
 assert.equal((await call(detailRoute,200,owner)).status,'new');
 await call(staffRoute+'/reply',200,owner,{reply:'QA second answer',request_key:'qa-support-reply-002'});
 const conversation=await call(detailRoute,200,owner);
 assert.deepEqual(conversation.messages.map(x=>x.message),['QA private ticket','QA first answer','QA follow up','QA second answer']);
 assert.ok(!('actor_id' in conversation.messages[1])&&!('user_id' in conversation));
 assert.equal((await call('/api/admin/feedback?status=answered',200,owner)).rows[0].id,ticket.id);
 await call(staffRoute+'/close',400,owner,{});
 await call(staffRoute+'/close',200,owner,{confirmed:true});
 await call(detailRoute+'/message',409,owner,{message:'QA after close',request_key:'qa-support-follow-002'});
 assert.equal((await call('/api/admin/feedback?status=closed',200,owner)).rows[0].id,ticket.id);
 assert.equal((await call(detailRoute+'/close',200,owner,{confirmed:true})).already_closed,true);

 await call('/api/admin/prize-growth',403,manager);
 await call('/api/admin/organizer-referral',403,manager);
 await call('/api/admin/organizer-referral/settings',403,manager,{enabled:true,confirmed:true});
 assert.equal((await call('/api/auth/session',200,manager)).is_admin,false);
 const legal=await call('/api/legal/status',200,manager);
 await call('/api/legal/accept',200,manager,{version:legal.version,documents:['agreement','privacy']});
 const accepted=await call('/api/legal/status',200,manager);
 assert.ok(accepted.accepted.agreement&&accepted.accepted.privacy);
 await call('/api/profile',403,manager);
 await call('/api/giveaways',403,manager);
 await call('/api/admin/legal-profile',403,manager);
 await call('/api/admin/summary',403,manager);
 await call('/api/admin/finance',403,manager);
 await call('/api/admin/advertising',403,manager);
 await call('/api/admin/users',403,manager);
 await call('/api/admin/reports',200,manager);
 await call('/api/admin/giveaways?status=pending',200,manager);
 await call('/api/admin/giveaways?status=active',403,manager);
 await call('/api/admin/moderators',403,manager,{user_id:'300',permissions:['moderator_assign']});
 await call('/api/admin/moderators',403,manager,{user_id:'300',permissions:['users_view']});
 await call('/api/admin/moderators',200,manager,{user_id:'300',permissions:['approve']});
 const reviewer=(await login(300)).token;
 await call('/api/admin/giveaways?status=pending',200,reviewer);
 await call('/api/admin/reports',403,reviewer);
 await call('/api/admin/moderators',403,reviewer);
 await call('/api/admin/moderators',200,manager,{user_id:'300',permissions:['reports']});
 await call('/api/admin/reports',200,reviewer);
 await call('/api/admin/giveaways?status=pending',403,reviewer);
 await call('/api/admin/moderators/remove',403,manager,{user_id:'100'});
 await call('/api/admin/moderators/remove',200,manager,{user_id:'300'});
 await call('/api/auth/session',401,reviewer);
 await login(300,403);
 await call('/api/admin/finance/tariffs',200,owner,{title:'QA draft',kind:'organizer',description:'Synthetic',price_kopecks:null,duration_days:21});
 const finance=await call('/api/admin/finance',200,owner);assert.equal(finance.payments_connected,false);assert.equal(finance.tariffs[0].price_kopecks,null);
 await call('/api/admin/payment-sandbox',401);
 await call('/api/admin/payment-sandbox',403,manager);
 const testTariff=(await call('/api/admin/finance/tariffs',200,owner,{title:'Аналитика Старт',kind:'organizer',description:'Synthetic',price_kopecks:4900,duration_days:7})).id;
 await call('/api/buyer/overview',401);
 const buyer=await call('/api/buyer/overview',200,owner);
 assert.equal(buyer.sales_enabled,false);assert.equal(buyer.payments_connected,false);assert.equal(buyer.renewal_enabled,false);assert.equal(buyer.free_basic,true);assert.equal(buyer.order_history_available,false);
 assert.deepEqual(buyer.tariffs,[{title:'Аналитика Старт',kind:'organizer',price_kopecks:4900,service:'analytics_start',units:1,duration_days:7}]);
 assert.deepEqual(buyer.access,[]);
 await call('/api/buyer/overview?user_id=100',403,manager);
 const duplicateTariff=(await call('/api/admin/finance/tariffs',200,owner,{title:'Аналитика Старт',kind:'organizer',description:'QA duplicate',price_kopecks:5000,duration_days:7})).id;
 assert.deepEqual((await call('/api/buyer/overview',200,owner)).tariffs,[]);
 await call('/api/admin/finance/tariffs/'+duplicateTariff+'/archive',200,owner,{});
 assert.deepEqual((await call('/api/buyer/overview',200,owner)).tariffs,buyer.tariffs);

 const orderBody={tariff_id:testTariff,expected_amount_kopecks:4900,request_key:'qa-payment-order-0001',confirmed:true};
 await call('/api/admin/payment-sandbox/orders',403,manager,orderBody);
 await call('/api/admin/payment-sandbox/orders',409,owner,{...orderBody,expected_amount_kopecks:4901});
 const order=(await call('/api/admin/payment-sandbox/orders',200,owner,orderBody)).order;
 assert.equal(order.status,'pending');assert.equal(order.amount_kopecks,4900);
 assert.equal((await call('/api/admin/payment-sandbox/orders',200,owner,orderBody)).duplicate,true);
 const settle={status:'simulated_paid',reference:'qa-payment-result-001',amount_kopecks:4900,currency:'RUB',confirmed:true};
 const resultRoute='/api/admin/payment-sandbox/orders/'+order.id+'/result';
 await call(resultRoute,403,manager,settle);
 await call(resultRoute,409,owner,{...settle,amount_kopecks:4901});
 await call(resultRoute,400,owner,{...settle,currency:'USD'});
 const paid=await call(resultRoute,200,owner,settle);assert.equal(paid.order.simulated_fulfillment,true);assert.equal(paid.order.test_entitlement.service,'analytics_start');assert.equal(paid.order.test_entitlement.units,1);assert.equal(paid.order.test_entitlement.live_activation,false);
 assert.equal((await call(resultRoute,200,owner,settle)).duplicate,true);
 await call(resultRoute,409,owner,{status:'cancelled',confirmed:true});
 const second=(await call('/api/admin/payment-sandbox/orders',200,owner,{...orderBody,request_key:'qa-payment-order-0002'})).order;
 await call('/api/admin/payment-sandbox/orders/'+second.id+'/result',409,owner,settle);
 await call('/api/admin/payment-sandbox/orders/'+second.id+'/result',200,owner,{status:'cancelled',confirmed:true});
 const sandbox=await call('/api/admin/payment-sandbox',200,owner);assert.equal(sandbox.rows.length,2);assert.equal(sandbox.rows.filter(r=>r.simulated_fulfillment).length,1);assert.equal(sandbox.payments_connected,false);
 const renewBody={...orderBody,request_key:'qa-payment-renew-0001',renewal_of:order.id};
 const renew=(await call('/api/admin/payment-sandbox/orders',200,owner,renewBody)).order;
 assert.equal(renew.renewal_of,order.id);
 const renewResult=await call('/api/admin/payment-sandbox/orders/'+renew.id+'/result',200,owner,{...settle,reference:'qa-payment-renew-result-01'});
 assert.equal(renewResult.order.service_state,'scheduled');
 assert.equal(renewResult.order.test_entitlement.starts_ms,paid.order.test_entitlement.ends_ms);
 await call('/api/admin/payment-sandbox/orders',409,owner,{...renewBody,request_key:'qa-payment-renew-0002'});
 const adTariff=(await call('/api/admin/finance/tariffs',200,owner,{title:'Реклама в каталоге',kind:'advertising',description:'QA',price_kopecks:9900,duration_days:1})).id;
 const adBody={tariff_id:adTariff,expected_amount_kopecks:9900,confirmed:true};
 const ad1=(await call('/api/admin/payment-sandbox/orders',200,owner,{...adBody,request_key:'qa-payment-ad-order-01'})).order;
 const ad2=(await call('/api/admin/payment-sandbox/orders',200,owner,{...adBody,request_key:'qa-payment-ad-order-02'})).order;
 await call('/api/admin/payment-sandbox/orders/'+ad1.id+'/result',200,owner,{...settle,amount_kopecks:9900,reference:'qa-payment-ad-result-01'});
 await call('/api/admin/payment-sandbox/orders/'+ad2.id+'/result',409,owner,{...settle,amount_kopecks:9900,reference:'qa-payment-ad-result-02'});
 const slots=(await call('/api/admin/payment-sandbox',200,owner)).slots;
 assert.equal(slots.find(x=>x.service==='catalog_ad').available_now,false);
 assert.equal(slots.find(x=>x.service==='home_ad').available_now,true);
 await call('/api/admin/finance/tariffs/'+adTariff+'/archive',200,owner,{});
 assert.deepEqual((await call('/api/admin/finance',200,owner)).periods,finance.periods);
 const afterSimulation=await call('/api/buyer/overview',200,owner);
 assert.deepEqual(afterSimulation.access,[]);assert.equal(afterSimulation.order_history_available,false);
 assert.ok(!JSON.stringify(afterSimulation).includes('qa-payment-result-001'));

 await call('/api/admin/finance/tariffs/'+testTariff+'/archive',200,owner,{});

 const today=new Date(Date.now()+10800000).toISOString().slice(0,10);
 await call('/api/admin/advertising',400,owner,{title:'QA ad',placement:'home',price_kopecks:0,starts_at:today,ends_at:today,target_url:'http://example.invalid'});
 const ad=await call('/api/admin/advertising',201,owner,{title:'QA ad',placement:'home',price_kopecks:0,starts_at:today,ends_at:today,target_url:'https://example.invalid'});
 await call('/api/admin/advertising/'+ad.id+'/enabled',404,owner,{enabled:true});
 await call('/api/admin/advertising/'+ad.id+'/archive',200,owner,{});
 await call('/api/admin/advertising',400,owner,{title:'Removed placement',placement:'vk',price_kopecks:0,starts_at:today,ends_at:today,target_url:'https://example.invalid'});
 const catalog=await call('/api/admin/advertising',201,owner,{title:'QA catalog ad',placement:'catalog',price_kopecks:0,starts_at:today,ends_at:today,target_url:'https://example.invalid'});
 const creative={image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aezsAAAAASUVORK5CYII=',advertiser:'QA only',erid:'QA_only'};
 await call('/api/admin/advertising/'+catalog.id+'/creative',200,owner,creative);
 assert.equal((await call('/api/advertising/catalog',200,owner)).ad,null);
 await call('/api/admin/advertising/'+catalog.id+'/enabled',200,owner,{enabled:true});
 await call('/api/advertising/catalog',401);
 await call('/api/advertising/catalog',403,manager);
 assert.equal((await call('/api/advertising/home',200,owner)).ad,null);
 const shown=(await call('/api/advertising/catalog',200,owner)).ad;assert.equal(shown.id,catalog.id);assert.equal(shown.erid,'QA_only');assert.equal(shown.advertiser,'QA only');assert.ok(!('target_url' in shown));
 await call('/api/advertising/'+catalog.id+'/click',404,owner,{});
 await call('/api/advertising/'+catalog.id+'/view',200,owner,{});
 await call('/api/advertising/'+catalog.id+'/view',200,owner,{});
 assert.equal((await call('/api/advertising/'+catalog.id+'/click',200,owner,{})).url,'https://example.invalid');
 await call('/api/advertising/'+catalog.id+'/click',200,owner,{});
 const metrics=(await call('/api/admin/advertising',200,owner)).find(r=>r.id===catalog.id);assert.equal(metrics.views,1);assert.equal(metrics.clicks,1);
 await call('/api/admin/advertising/'+catalog.id+'/enabled',200,owner,{enabled:false});
 assert.equal((await call('/api/advertising/catalog',200,owner)).ad,null);
 await call('/api/advertising/'+catalog.id+'/view',404,owner,{});
 await call('/api/admin/advertising/'+catalog.id+'/enabled',200,owner,{enabled:true});

 // Synthetic fixture in this test's own database only. No external publication or real giveaway.
 const fixture=new Database(path.join(work,'qa.db'));
 let gid;
 try{
  gid=Number(fixture.prepare(`INSERT INTO giveaways(title,description,prize,end_date,end_time,winners_count,status,delivery_type,organizer_id,winner_mode,timezone_offset,channel_url,channel_chat_id)
   VALUES('QA promotion fixture','QA terms','QA prize','2099-01-01','12:00',1,'pending','Доставка','100','auto',180,'https://max.ru/qa-only',123)`).run().lastInsertRowid);
  fixture.prepare("UPDATE giveaways SET image_url=?,image_path=?,image_mime='image/jpeg',image_ai_version='manual-crop-v1',image_ai_processed_at=datetime('now') WHERE id=?").run('/api/giveaways/'+gid+'/image',gid+'.jpg',gid);
 }finally{fixture.close();}
 const extraFixture=new Database(path.join(work,'qa.db'));
 let ownSecond,foreign;
 try{
  ownSecond=Number(extraFixture.prepare("INSERT INTO giveaways(title,status,organizer_id) VALUES('QA second','pending','100')").run().lastInsertRowid);
  foreign=Number(extraFixture.prepare("INSERT INTO giveaways(title,status,organizer_id) VALUES('QA foreign','pending','200')").run().lastInsertRowid);
 }finally{extraFixture.close();}
 const channelFixture=new Database(path.join(work,'qa.db'));
 try{const ins=channelFixture.prepare("INSERT INTO channels(chat_id,owner_user_id,title,link,normalized_link,is_channel,bot_is_admin,active) VALUES(?,?,?,?,?,1,1,1)");
 ins.run(-101,'100','QA extra','https://max.ru/qa-extra','max.ru/qa-extra');
 ins.run(-102,'200','QA foreign channel','https://max.ru/qa-foreign','max.ru/qa-foreign');
 ins.run(-103,'100','QA other','https://max.ru/qa-other','max.ru/qa-other');
 }finally{channelFixture.close();}
 await call('/api/admin/extra-channel-drafts',401);
 await call('/api/admin/extra-channel-drafts',403,manager);
 await call('/api/organizer/extra-channel-drafts',401);
 await call('/api/organizer/extra-channel-drafts',403,manager);
 await call('/api/organizer/extra-channel-drafts/'+gid,403,owner,{channel_ids:[-101],confirmed:true});
 await call('/api/admin/extra-channel-drafts/'+gid+'/grant',400,owner,{slot_limit:4,reason:'QA',confirmed:true});
 await call('/api/admin/extra-channel-drafts/'+gid+'/grant',403,manager,{slot_limit:1,reason:'QA',confirmed:true});
 await call('/api/admin/extra-channel-drafts/'+gid+'/grant',200,owner,{slot_limit:1,reason:'QA',confirmed:true});
 const drafts=await call('/api/organizer/extra-channel-drafts',200,owner);assert.deepEqual(drafts.rows.map(r=>r.id),[gid]);assert.equal(drafts.activation_enabled,false);assert.ok(!drafts.channels.some(r=>r.chat_id===-102));
 await call('/api/organizer/extra-channel-drafts/'+gid,400,owner,{channel_ids:[-101,-103],confirmed:true});
 await call('/api/organizer/extra-channel-drafts/'+gid,409,owner,{channel_ids:[-102],confirmed:true});
 const saved=await call('/api/organizer/extra-channel-drafts/'+gid,200,owner,{channel_ids:[-101],confirmed:true});assert.equal(saved.selected[0].chat_id,-101);
 const guardDb=new Database(path.join(work,'qa.db'));
 try{assert.throws(()=>guardDb.prepare("UPDATE giveaways SET status='active' WHERE id=?").run(gid),/RG_EXTRA_CHANNELS_DRAFT_ONLY/);}finally{guardDb.close();}
 await call('/api/admin/giveaways/'+gid+'/status',409,owner,{status:'active'});
 await call('/api/organizer/extra-channel-drafts/'+gid,200,owner,{channel_ids:[],confirmed:true});
 await call('/api/admin/extra-channel-drafts/'+gid+'/revoke',200,owner,{confirmed:true});
 assert.equal((await call('/api/organizer/extra-channel-drafts',200,owner)).rows.length,0);
 await call('/api/organizer/analytics/giveaways',401);
 await call('/api/organizer/analytics/giveaways',403,manager);
 await call('/api/organizer/analytics/giveaways',403,owner);
 const tariffId=finance.tariffs[0].id;
 const grantBody={user_id:'100',tariff_id:tariffId,draw_limit:1,reason:'QA package',request_key:'qa-organizer-http-001',confirmed:true};
 await call('/api/admin/organizer-access',403,manager,grantBody);
 const grant=await call('/api/admin/organizer-access',200,owner,grantBody);
 const ownBuyer=(await call('/api/buyer/overview',200,owner)).access;
 assert.equal(ownBuyer.length,1);assert.equal(ownBuyer[0].id,grant.id);assert.equal(ownBuyer[0].state,'active');assert.equal(ownBuyer[0].source,'owner_test');assert.equal(ownBuyer[0].remaining_draws,1);
 assert.ok(!('actor_id' in ownBuyer[0])&&!('reason' in ownBuyer[0])&&!('request_key' in ownBuyer[0]));
 const foreignGrant=await call('/api/admin/organizer-access',200,owner,{...grantBody,user_id:'200',request_key:'qa-buyer-other-grant-01'});
 assert.ok(foreignGrant.id!==grant.id);
 assert.deepEqual((await call('/api/buyer/overview?user_id=200',200,owner)).access,ownBuyer);
 await call('/api/admin/organizer-access/'+foreignGrant.id+'/revoke',200,owner,{reason:'QA privacy revoke',confirmed:true});

 await call('/api/buyer/overview?user_id=100',403,manager);

 assert.equal((await call('/api/admin/organizer-access',200,owner,grantBody)).duplicate,true);
 const ownList=await call('/api/organizer/analytics/giveaways',200,owner);
 assert.deepEqual(ownList.rows.map(r=>r.id),[ownSecond,gid]);assert.equal(ownList.used_draws,0);
 await call('/api/organizer/analytics/giveaways?before=0',400,owner);
 await call('/api/organizer/analytics',404,owner,{giveaway_id:foreign,days:7});
 await call('/api/organizer/analytics',400,owner,{giveaway_id:gid,days:8});
 const stat=await call('/api/organizer/analytics',200,owner,{giveaway_id:gid,days:7});assert.equal(stat.daily.length,7);assert.equal(stat.used_draws,1);assert.equal(stat.remaining_draws,0);
 const longer=await call('/api/organizer/analytics',200,owner,{giveaway_id:gid,days:90});assert.equal(longer.daily.length,90);assert.equal(longer.used_draws,1);
 const usedList=await call('/api/organizer/analytics/giveaways',200,owner);assert.deepEqual(usedList.rows.map(r=>[r.id,r.analytics_available]),[[ownSecond,false],[gid,true]]);
 await call('/api/organizer/analytics',409,owner,{giveaway_id:ownSecond,days:30});
 await call('/api/admin/organizer-access/'+grant.id+'/revoke',200,owner,{reason:'QA revoke',confirmed:true});
 assert.equal((await call('/api/buyer/overview',200,owner)).access[0].state,'revoked');
 await call('/api/organizer/analytics/giveaways',403,owner);
 await call('/api/organizer/analytics',403,owner,{giveaway_id:gid,days:7});
 const now=Date.now(),body={giveaway_id:gid,starts_ms:now-1000,ends_ms:now+3600000,advertiser:'QA only',erid:'QA_only',request_key:'qa-promotion-request-001',confirmed:true};
 await call('/api/admin/giveaway-promotion',401);
 await call('/api/admin/giveaway-promotion',403,manager);
 await call('/api/admin/giveaway-promotion',403,manager,body);
 assert.equal((await call('/api/giveaway-promotion',200,owner)).promotion,null);
 await call('/api/admin/giveaway-promotion',409,owner,body);
 const activateFixture=new Database(path.join(work,'qa.db'));
 try{activateFixture.prepare("UPDATE giveaways SET status='active' WHERE id=?").run(gid);}finally{activateFixture.close();}
 const candidate=(await call('/api/admin/giveaway-promotion',200,owner)).candidates.find(r=>r.id===gid);assert.ok(candidate);
 await call('/api/admin/giveaway-promotion',400,owner,{...body,confirmed:false});
 await call('/api/admin/giveaway-promotion',400,owner,{...body,erid:''});
 const organicBefore=await call('/api/giveaways',200,owner);
 const promo=await call('/api/admin/giveaway-promotion',201,owner,body);
 assert.equal((await call('/api/admin/giveaway-promotion',200,owner,body)).duplicate,true);
 await call('/api/admin/giveaway-promotion',409,owner,{...body,request_key:'qa-promotion-request-002'});
 await call('/api/giveaway-promotion',401);
 const promoted=(await call('/api/giveaway-promotion',200,owner)).promotion;
 assert.equal(promoted.giveaway.id,gid);assert.equal(promoted.erid,'QA_only');assert.deepEqual(Object.keys(promoted.giveaway).sort(),['end_date','end_time','id','prize','title']);
 assert.deepEqual(await call('/api/giveaways',200,owner),organicBefore);
 await call('/api/giveaway-promotion/'+promo.id+'/click',404,owner,{});
 await call('/api/giveaway-promotion/'+promo.id+'/view',200,owner,{});
 await call('/api/giveaway-promotion/'+promo.id+'/view',200,owner,{});
 await call('/api/giveaway-promotion/'+promo.id+'/click',200,owner,{});
 await call('/api/giveaway-promotion/'+promo.id+'/click',200,owner,{});
 const stats=(await call('/api/admin/giveaway-promotion',200,owner)).rows.find(r=>r.id===promo.id);assert.equal(stats.views,1);assert.equal(stats.clicks,1);
 const start=Math.floor(Date.now()/1000)*1000-1000;
 const window=await call('/api/admin/maintenance',201,owner,{feature:'ads',reason:'QA',starts_ms:start,ends_ms:start+60000,confirmed:true});
 assert.equal((await call('/api/maintenance/status',200,owner)).active[0].feature,'ads');
 assert.equal((await call('/api/advertising/home',200,owner)).ad,null);
 assert.equal((await call('/api/advertising/catalog',200,owner)).ad,null);
 await call('/api/advertising/'+catalog.id+'/view',503,owner,{});
 assert.equal((await call('/api/giveaway-promotion',200,owner)).promotion,null);
 await call('/api/giveaway-promotion/'+promo.id+'/view',503,owner,{});
 await call('/api/admin/maintenance/'+window.id+'/cancel',200,owner,{confirmed:true});
 assert.equal((await call('/api/maintenance/status',200,owner)).active.length,0);
 assert.equal((await call('/api/giveaway-promotion',200,owner)).promotion.id,promo.id);
 await call('/api/admin/giveaway-promotion/'+promo.id+'/cancel',400,owner,{reason:'QA',confirmed:false});
 await call('/api/admin/giveaway-promotion/'+promo.id+'/cancel',200,owner,{reason:'QA',confirmed:true});
 assert.equal((await call('/api/giveaway-promotion',200,owner)).promotion,null);
 await call('/api/giveaway-promotion/'+promo.id+'/view',404,owner,{});

 assert.equal((await call('/api/advertising/catalog',200,owner)).ad.id,catalog.id);
 await call('/api/admin/advertising/'+catalog.id+'/archive',200,owner,{});
 assert.equal((await call('/api/advertising/catalog',200,owner)).ad,null);
 // Test the actual create route against isolated MAX fixtures, never the live API.
 const cf=new Database(path.join(work,'qa.db'));
 try{const ins=cf.prepare("INSERT INTO channels(chat_id,owner_user_id,title,link,normalized_link,is_channel,bot_is_admin,active) VALUES(?,?,?,?,?,1,1,1)");
 for(const id of [-771,-772,-773])ins.run(id,'100','QA create '+id,'https://max.ru/qa-create-'+Math.abs(id),'max.ru/qa-create-'+Math.abs(id));
 }finally{cf.close();}
 const legalOwner=await call('/api/legal/status',200,owner);
 await call('/api/legal/accept',200,owner,{version:legalOwner.version,documents:['agreement','privacy','giveaway-rules','organizer-terms']});
 const createBody={title:'QA create extra',prize:'QA prize',description:'QA terms',delivery_type:'Доставка',channel_url:'https://max.ru/qa-create-771',end_date:'2099-01-01',end_time:'12:00',winners_count:1,image_url:creative.image,create_request_key:crypto.randomUUID(),winner_mode:'auto',timezone_offset:180,extra_channel_ids:[-772],extra_channels_draft_confirmed:true};
 await call('/api/admin/extra-channel-create-permit',401,null,{});
 await call('/api/admin/extra-channel-create-permit',403,manager,{user_id:'100',slot_limit:1,reason:'QA',confirmed:true});
 await call('/api/giveaways',403,owner,createBody);
 await call('/api/admin/extra-channel-create-permit',400,owner,{user_id:'100',slot_limit:4,reason:'QA',confirmed:true});
 await call('/api/admin/extra-channel-create-permit',200,owner,{user_id:'100',slot_limit:1,reason:'QA',confirmed:true});
 assert.equal((await call('/api/organizer/extra-channel-drafts',200,owner)).create_slot_limit,1);
 await call('/api/giveaways',400,owner,{...createBody,extra_channels_draft_confirmed:false});
 await call('/api/giveaways',409,owner,{...createBody,extra_channel_ids:[-772,-773]});
 await call('/api/giveaways',400,owner,{...createBody,extra_channel_ids:[-771]});
 await call('/api/giveaways',409,owner,{...createBody,extra_channel_ids:[-102]});
 assert.equal((await call('/api/organizer/extra-channel-drafts',200,owner)).create_slot_limit,1);
 const made=await call('/api/giveaways',200,owner,createBody);assert.equal(made.status,'pending');
 const after=await call('/api/organizer/extra-channel-drafts',200,owner);assert.equal(after.create_slot_limit,0);assert.equal(after.rows.find(r=>r.id===made.id).selected[0].chat_id,-772);
 assert.equal((await call('/api/giveaways',200,owner,createBody)).id,made.id);
 await call('/api/giveaways',403,owner,{...createBody,create_request_key:crypto.randomUUID()});
 await call('/api/admin/giveaways/'+made.id+'/status',409,owner,{status:'active'});
 await call('/api/admin/extra-channel-drafts/'+made.id+'/revoke',200,owner,{confirmed:true});
 // A synthetic foreign contest enables the actual complainant routes, without MAX publication.
 const rf=new Database(path.join(work,'qa.db'));let reported;
 try{
  reported=Number(rf.prepare("INSERT INTO giveaways(title,description,prize,end_date,end_time,winners_count,status,delivery_type,organizer_id,winner_mode,timezone_offset,channel_url,channel_chat_id,image_url,image_path,image_mime,image_ai_version,image_ai_processed_at) VALUES('QA report fixture','QA terms','QA prize','2099-01-01','12:00',1,'pending','Доставка','200','auto',180,'https://max.ru/qa-report',-102,'/api/giveaways/qa/image','qa-report.jpg','image/jpeg','manual-crop-v1',datetime('now'))").run().lastInsertRowid);
  rf.prepare("UPDATE giveaways SET image_url=?,image_path=? WHERE id=?").run("/api/giveaways/"+reported+"/image",reported+".jpg",reported);
  rf.prepare("UPDATE giveaways SET status='active' WHERE id=?").run(reported);
 }finally{rf.close();}
 const reportRoute='/api/giveaways/'+reported+'/report';
 await call(reportRoute,401,null,{reason_code:'rules'});
 await call(reportRoute,400,owner,{reason_code:'invalid'});
 await call('/api/giveaways/'+gid+'/report',403,owner,{reason_code:'rules'});
 const complaint=await call(reportRoute,200,owner,{reason_code:'prize_not_received',reason_text:'QA private complaint'});
 assert.equal((await call(reportRoute,200,owner,{reason_code:'rules'})).id,complaint.id);
 const mine=await call('/api/reports/mine',200,owner);assert.equal(mine.rows.length,1);assert.ok(!('organizer_id' in mine.rows[0]));
 await call('/api/reports/mine',403,manager);
 const closeRoute='/api/admin/reports/'+complaint.id+'/close';
 await call(closeRoute,400,manager,{});
 const decision={outcome:'confirmed',explanation:'QA evidence confirmed',confirmed:true};
 await call(closeRoute,200,manager,decision);
 assert.equal((await call(closeRoute,200,manager,decision)).duplicate,true);
 await call(closeRoute,409,manager,{...decision,outcome:'not_confirmed'});
 assert.equal((await call('/api/reports/mine',200,owner)).rows[0].outcome,'confirmed');
 assert.equal((await call('/api/admin/reports?status=closed',200,owner)).rows[0].id,complaint.id);
 assert.equal((await call('/api/giveaways/'+reported,200,owner)).status,'active');
 await call('/api/auth/logout',200,manager,{});
 await call('/api/auth/session',401,manager);
 const another=(await login(100)).token;
 await call('/api/auth/logout-all',200,owner,{});
 await call('/api/auth/session',401,another);
 await call('/api/auth/session',401,owner);
 console.log('HTTP integration: '+count+' requests OK (isolated SQLite, synthetic identities, no external calls)');
}catch(e){console.error(log.slice(-2000));throw e;}
finally{if(child.exitCode===null){child.kill('SIGTERM');await exit;}await rm(work,{recursive:true,force:true});}

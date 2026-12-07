import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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
await writeFile(blocker,"globalThis.fetch=async()=>{throw new Error('External requests disabled in integration test')};\n");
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
 await login(999,403);
 await login(100,401,data(100,-901));
 await login(100,401,data(100,301));
 await login(100,401,data(100).replace('QA+only','changed'));
 await login(100,401,data(100)+'&hash=bad');
 await login(100,401,'');
 const owner=(await login(100)).token;
 assert.ok(owner);
 const session=await call('/api/auth/session',200,owner);assert.equal(session.is_admin,true);
 const health=await call('/api/admin/system-health',200,owner);assert.equal(health.max_api.state,'unavailable');assert.ok(health.max_api.checked_at);
 for(const route of ['/api/admin/summary','/api/admin/finance','/api/admin/advertising','/api/admin/maintenance','/api/admin/organizer-access','/api/admin/analytics','/api/admin/notification-health','/api/admin/bonus-campaigns','/api/admin/users','/api/admin/reports','/api/admin/moderators','/api/giveaways','/api/me','/api/profile','/api/maintenance/status'])await call(route,200,owner);
 await call('/api/profile/mode',400,owner,{mode:'invalid'});
 await call('/api/profile/mode',200,owner,{mode:'organizer'});
 assert.equal((await call('/api/profile',200,owner)).app_mode,'organizer');
 const managerRights=['moderator_assign','moderator_edit','moderator_remove','approve','reports'];
 await call('/api/admin/moderators',200,owner,{user_id:'200',permissions:managerRights});
 const manager=(await login(200)).token;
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
 const today=new Date(Date.now()+10800000).toISOString().slice(0,10);
 await call('/api/admin/advertising',400,owner,{title:'QA ad',placement:'home',price_kopecks:0,starts_at:today,ends_at:today,target_url:'http://example.invalid'});
 const ad=await call('/api/admin/advertising',201,owner,{title:'QA ad',placement:'home',price_kopecks:0,starts_at:today,ends_at:today,target_url:'https://example.invalid'});
 await call('/api/admin/advertising/'+ad.id+'/enabled',404,owner,{enabled:true});
 await call('/api/admin/advertising/'+ad.id+'/archive',200,owner,{});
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

 const start=Math.floor(Date.now()/1000)*1000-1000;
 const window=await call('/api/admin/maintenance',201,owner,{feature:'ads',reason:'QA',starts_ms:start,ends_ms:start+60000,confirmed:true});
 assert.equal((await call('/api/maintenance/status',200,owner)).active[0].feature,'ads');
 assert.equal((await call('/api/advertising/home',200,owner)).ad,null);
 assert.equal((await call('/api/advertising/catalog',200,owner)).ad,null);
 await call('/api/advertising/'+catalog.id+'/view',503,owner,{});
 await call('/api/admin/maintenance/'+window.id+'/cancel',200,owner,{confirmed:true});
 assert.equal((await call('/api/maintenance/status',200,owner)).active.length,0);
 assert.equal((await call('/api/advertising/catalog',200,owner)).ad.id,catalog.id);
 await call('/api/admin/advertising/'+catalog.id+'/archive',200,owner,{});
 assert.equal((await call('/api/advertising/catalog',200,owner)).ad,null);
 await call('/api/auth/logout',200,manager,{});
 await call('/api/auth/session',401,manager);
 const another=(await login(100)).token;
 await call('/api/auth/logout-all',200,owner,{});
 await call('/api/auth/session',401,another);
 await call('/api/auth/session',401,owner);
 console.log('HTTP integration: '+count+' requests OK (isolated SQLite, synthetic identities, no external calls)');
}catch(e){console.error(log.slice(-2000));throw e;}
finally{if(child.exitCode===null){child.kill('SIGTERM');await exit;}await rm(work,{recursive:true,force:true});}

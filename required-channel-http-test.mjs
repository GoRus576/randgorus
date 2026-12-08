import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import {createExtraChannelDrafts} from './extra-channel-drafts.js';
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
await writeFile(blocker,String.raw`import fs from 'node:fs';
const path=${JSON.stringify(path.join(work,"mode.txt"))};
const mode=()=>{try{return fs.readFileSync(path,'utf8')}catch{return 'all'}};
const realNow=Date.now.bind(Date);Date.now=()=>realNow()+(mode().startsWith('draw_')?300000:0);
globalThis.fetch=async(input,init)=>{
 const u=new URL(String(input)),m=u.pathname.match(/^\/chats\/(-881|-882|-883)(\/members(?:\/me)?)?$/);
 if(m&&init?.method==='GET'){
  const id=Number(m[1]),link='https://max.ru/qa-multi-'+Math.abs(id),state=mode();
  let body;
  if(!m[2])body={type:'channel',owner_id:200,title:'QA channel '+id,link};
  else if(m[2]==='/members/me')body={is_admin:!(state==='unconfirmed'&&id===-882)};
  else{
   const ids=String(u.searchParams.get('user_ids')||'').split(',').map(Number);
   if(ids.length===1&&ids[0]===200)body={members:[{user_id:200,is_owner:true}]};
   else if((state==='malformed'||state==='draw_bad')&&id===-882)body={};
   else body={members:ids.filter(uid=>uid===300||uid===100&&!(id!==-881&&['missing','draw_missing'].includes(state))).map(user_id=>({user_id}))};
  }
  return new Response(JSON.stringify(body),{status:200,headers:{'Content-Type':'application/json'}});
 }
 throw new Error('External requests disabled in multi-channel integration test');
};
`);
const child=spawn(process.execPath,['--import',pathToFileURL(blocker).href,'web/server.js'],{env:{PATH:process.env.PATH||'/usr/bin:/bin',HOME:work,RG_PORT:String(port),RG_DB_PATH:path.join(work,'qa.db'),RG_PRIZE_IMAGE_DIR:path.join(work,'images'),RG_BACKUP_STATUS_FILE:path.join(work,'backup.json'),ADMIN_ID:'100',MAX_TOKEN:synthetic,RG_TEST_CHANNEL_ID:'',RG_MULTI_CHANNEL_PUBLICATION:'1'},stdio:['ignore','pipe','pipe']});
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
 for(let i=0;i<60;i++){if(child.exitCode!==null)break;try{const r=await fetch('http://127.0.0.1:'+port+'/api/health',{signal:AbortSignal.timeout(300)});if(r.ok){started=true;break;}}catch{}await sleep(100);}
 assert.ok(started,'isolated multi-channel web startup failed');
 const owner=(await login(100)).token;assert.ok(owner);
 const fixture=new Database(path.join(work,'qa.db'));
 let gid;
 try{
  fixture.prepare("INSERT INTO users(max_user_id,first_name) VALUES('200','QA organizer'),('300','QA participant')").run();
  const ins=fixture.prepare("INSERT INTO channels(chat_id,owner_user_id,title,link,normalized_link,is_channel,bot_is_admin,active) VALUES(?,?,?,?,?,1,1,1)");
  for(const id of [-881,-882,-883])ins.run(id,'200','QA channel '+id,'https://max.ru/qa-multi-'+Math.abs(id),'max.ru/qa-multi-'+Math.abs(id));
  const end=new Date(Date.now()+180000+10800000).toISOString();
  gid=Number(fixture.prepare("INSERT INTO giveaways(title,description,prize,end_date,end_time,winners_count,status,delivery_type,organizer_id,winner_mode,timezone_offset,channel_url,channel_chat_id) VALUES('QA multi','QA terms','QA prize',?,?,1,'pending','Доставка','200','auto',180,'https://max.ru/qa-multi-881',-881)").run(end.slice(0,10),end.slice(11,16)).lastInsertRowid);
  fixture.prepare("UPDATE giveaways SET image_url=?,image_path=?,image_mime='image/jpeg',image_ai_version='manual-crop-v1',image_ai_processed_at=datetime('now') WHERE id=?").run('/api/giveaways/'+gid+'/image',gid+'.jpg',gid);
  const drafts=createExtraChannelDrafts(fixture);drafts.grant(gid,2,'QA','100');const plan=drafts.plan(gid,'200',[-882,-883]);drafts.save(gid,'200',[-882,-883],plan.channels);
  assert.throws(()=>fixture.prepare("UPDATE giveaways SET status='active' WHERE id=?").run(gid),/RG_EXTRA_CHANNELS_DRAFT_ONLY/);
 }finally{fixture.close();}
 const admin=(await call('/api/admin/giveaways?status=pending',200,owner)).find(r=>r.id===gid);assert.equal(admin.extra_channels.length,2);assert.equal(admin.extra_channels_published,false);
 const setMode=mode=>writeFile(path.join(work,'mode.txt'),mode);
 await setMode('unconfirmed');
 await call('/api/admin/giveaways/'+gid+'/status',409,owner,{status:'active'});
 await setMode('all');
 const blocked=await call('/api/admin/blocks',201,owner,{kind:'channel',target_id:'-883',reason:'QA',duration_days:1,request_key:'qa-multichannel-block-001',confirmed:true});
 await call('/api/admin/giveaways/'+gid+'/status',409,owner,{status:'active'});
 const blocks=await call('/api/admin/blocks',200,owner);await call('/api/admin/blocks/'+blocks.rows.find(r=>r.target_id==='-883').id+'/revoke',200,owner,{reason:'QA',confirmed:true});
 await call('/api/admin/giveaways/'+gid+'/status',200,owner,{status:'active'});
 const details=await call('/api/giveaways/'+gid,200,owner);assert.deepEqual(details.required_channels.map(c=>c.link),['https://max.ru/qa-multi-882','https://max.ru/qa-multi-883']);
 const verified=new Database(path.join(work,'qa.db'));
 try{
  assert.equal(verified.prepare('SELECT COUNT(*) n FROM rg_extra_channel_publications').get().n,1);
  assert.throws(()=>verified.prepare("UPDATE rg_extra_channel_drafts SET selected_json='[]' WHERE giveaway_id=?").run(gid),/RG_EXTRA_CHANNELS_LOCKED/);
  assert.throws(()=>verified.prepare("UPDATE giveaways SET channel_url='https://max.ru/other' WHERE id=?").run(gid),/RG_EXTRA_CHANNELS_LOCKED/);
  assert.throws(()=>verified.prepare('DELETE FROM rg_extra_channel_publications WHERE giveaway_id=?').run(gid),/RG_EXTRA_CHANNELS_LOCKED/);
 }finally{verified.close();}
 await setMode('missing');
 const missing=await call('/api/giveaways/'+gid+'/join',403,owner,{});
 assert.deepEqual(missing.missing_channels.map(c=>c.link),['https://max.ru/qa-multi-882','https://max.ru/qa-multi-883']);
 await setMode('malformed');await call('/api/giveaways/'+gid+'/join',503,owner,{});
 await setMode('all');await call('/api/giveaways/'+gid+'/join',200,owner,{});
 const second=new Database(path.join(work,'qa.db'));
 try{second.prepare("INSERT INTO giveaway_participants(giveaway_id,user_id) VALUES(?,'300')").run(gid);}finally{second.close();}
 await setMode('draw_bad');await call('/api/admin/giveaways/'+gid+'/status',503,owner,{status:'completed'});
 const still=await call('/api/giveaways/'+gid,200,owner);assert.equal(still.status,'active');
 await setMode('draw_missing');
 const failing=new Database(path.join(work,'qa.db'));
 try{failing.exec("CREATE TRIGGER qa_fail_draw_queue BEFORE INSERT ON notification_outbox WHEN NEW.event_key LIKE 'draw:%' BEGIN SELECT RAISE(ABORT,'QA outbox failure'); END;");}finally{failing.close();}
 await call('/api/admin/giveaways/'+gid+'/status',500,owner,{status:'completed'});
 const rolledBack=new Database(path.join(work,'qa.db'));
 try{assert.equal(rolledBack.prepare('SELECT status FROM giveaways WHERE id=?').get(gid).status,'active');assert.equal(rolledBack.prepare('SELECT COUNT(*) n FROM giveaway_draws WHERE giveaway_id=?').get(gid).n,0);assert.equal(rolledBack.prepare('SELECT COUNT(*) n FROM giveaway_winners WHERE giveaway_id=?').get(gid).n,0);rolledBack.exec('DROP TRIGGER qa_fail_draw_queue');}finally{rolledBack.close();}
 const draw=await call('/api/admin/giveaways/'+gid+'/status',200,owner,{status:'completed'});
 assert.deepEqual(draw.winners,['300']);assert.equal(draw.eligible_participants,1);assert.equal(draw.ineligible_participants,1);
 const result=await call('/api/giveaways/'+gid,200,owner);assert.equal(result.status,'finished');
 const outbox=new Database(path.join(work,'qa.db'));
 try{const id=outbox.prepare('SELECT draw_uuid FROM giveaway_draws WHERE giveaway_id=?').get(gid).draw_uuid;const queued=outbox.prepare("SELECT user_id,status FROM notification_outbox WHERE event_key LIKE ? ORDER BY user_id").all('draw:'+id+':%');assert.deepEqual(queued,[{user_id:'200',status:'pending'},{user_id:'300',status:'pending'}]);}finally{outbox.close();}
 await call('/api/admin/giveaways/'+gid+'/status',409,owner,{status:'completed'});

 console.log('Multi-channel HTTP flow: '+count+' requests OK; approval, block, immutable rules, missing subscriptions, malformed response, join, delayed draw and eligible winner verified');
}catch(e){console.error(log.slice(-3500));throw e;}
finally{if(child.exitCode===null){child.kill('SIGTERM');await Promise.race([exit,sleep(2000)]);if(child.exitCode===null)child.kill('SIGKILL');}await rm(work,{recursive:true,force:true});}

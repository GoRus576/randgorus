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
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {initializeDatabase} from './db-schema.js';
import {computeDrawOutcome,commitmentForActivation} from './draw-proof.js';
import {createOrganizerRanking} from './organizer-ranking.js';
import {createOrganizerAccess} from './organizer-access.js';
import {createFinance} from './finance.js';
const work=await mkdtemp(path.join(tmpdir(),'rg-perf-'));
const synthetic='randgorus-perf-synthetic-only';
const portServer=net.createServer();await new Promise(r=>portServer.listen(0,'127.0.0.1',r));const port=portServer.address().port;await new Promise(r=>portServer.close(r));
const filename=path.join(work,'qa.db');
let child,exit,db;
const result={fixture:{giveaways:100,participants:30000,metrics:90000},http:{}};
const quant=(a,p)=>Math.round(a.slice().sort((x,y)=>x-y)[Math.min(a.length-1,Math.ceil(a.length*p)-1)]*100)/100;
try{
 db=new Database(filename);initializeDatabase(db);
 const n=10000;
 const proof=commitmentForActivation({protocolVersion:3,participantCount:0});
 const user=db.prepare('INSERT INTO users(max_user_id,first_name) VALUES(?,?)');
 const add=db.prepare("INSERT INTO giveaways(id,title,description,prize,end_date,end_time,winners_count,status,delivery_type,organizer_id,winner_mode,timezone_offset,channel_url,channel_chat_id,image_url,image_path,image_mime,image_ai_version,image_ai_processed_at) VALUES(?,?,'QA terms','QA prize','2099-01-01','12:00',100,'pending','Доставка','100','auto',180,'https://max.ru/qa',-100,?,?,'image/jpeg','manual-crop-v1',datetime('now'))");
 const activate=db.prepare("UPDATE giveaways SET status='active',draw_seed_secret=?,draw_seed_commitment=?,draw_protocol_version=?,draw_seed_committed_at=datetime('now') WHERE id=?");
 const join=db.prepare('INSERT INTO giveaway_participants(giveaway_id,user_id) VALUES(?,?)');
 const metric=db.prepare('INSERT INTO giveaway_metrics(giveaway_id,event_type,user_id) VALUES(?,?,?)');
 db.transaction(()=>{
  user.run('100','QA owner');
  for(let i=0;i<n;i++)user.run(String(1000+i),'QA');
  for(let g=1;g<=100;g++){add.run(g,'QA contest '+g,'/api/giveaways/'+g+'/image',g+'.jpg');activate.run(proof.secret,proof.commitment,proof.protocolVersion,g);}
  for(let k=0;k<30000;k++){const g=k<10000?1:2+Math.floor((k-10000)/203),uid=String(1000+k%n);join.run(g,uid);for(const type of ['view','join_click','join'])metric.run(g,type,uid);}
 }).immediate();
 assert.equal(db.prepare('SELECT COUNT(*) n FROM giveaway_participants').get().n,30000);
 const t=performance.now();
 const ids=Array.from({length:50000},(_,i)=>String(1000+i)),eligible=ids.filter((_,i)=>i%5!==0),bonus=new Map(ids.filter((_,i)=>i%7===0).map(id=>[id,2]));
 const g={id:1,end_date:'2099-01-01',end_time:'12:00',timezone_offset:180,winners_count:100,draw_protocol_version:3,draw_seed_secret:proof.secret,draw_seed_commitment:proof.commitment};
 const draw=computeDrawOutcome({giveaway:g,participants:ids,eligible,bonusWeights:bonus});
 assert.equal(draw.winners.length,100);assert.equal(new Set(draw.winners).size,100);const allowed=new Set(eligible);assert.ok(draw.winners.every(id=>allowed.has(id)));
 result.weighted_draw_50000_ms=Math.round(performance.now()-t);
 const access=createOrganizerAccess(db);createFinance(db);
 // Grant a synthetic analytics package in the isolated database.
 db.prepare("INSERT INTO rg_tariff_drafts(title,kind,description,price_kopecks,duration_days) VALUES('QA analytics','organizer','QA',0,30)").run();
 const tariff=db.prepare("SELECT id FROM rg_tariff_drafts WHERE title='QA analytics'").get().id;
 access.grant({user_id:'100',tariff_id:tariff,draw_limit:1,reason:'QA performance',request_key:'qa-performance-only',confirmed:true},'100');
 let times=[];for(let i=0;i<8;i++){const t=performance.now();const d=access.analytics('100',1,30);assert.equal(d.participants,10000);assert.equal(d.recorded_views,10000);times.push(performance.now()-t);}
 result.analytics_p95_ms=quant(times,.95);
 // Measure participant transaction count cost at 10k entries (no real MAX requests).
 const source=(await import('node:fs')).readFileSync(new URL('./web/server.js',import.meta.url),'utf8');
 const vm=await import('node:vm');const start=source.indexOf('function addParticipantAtomic('),end=source.indexOf('\n}',start)+2;
 const event=db.prepare('INSERT INTO giveaway_events(giveaway_id,event_type,actor_id,details_json) VALUES(?,?,?,?)');
 const c=vm.createContext({db,requiredChannelRuntime:{fingerprint:()=> 'qa'},giveawayExpired:()=>false,recordGiveawayEvent:(gid,type,uid,data)=>event.run(gid,type,uid,JSON.stringify(data)),promotions:{onJoin:()=>{}}});
 vm.runInContext(source.slice(start,end)+'\nglobalThis.join=addParticipantAtomic;',c);
 times=[];for(let i=0;i<500;i++){const uid=String(20000+i);user.run(uid,'QA');const t=performance.now();const r=c.join(1,uid,'qa');assert.equal(r.count,10001+i);assert.equal(r.ok,true);times.push(performance.now()-t);}
 assert.equal(c.join(1,'20000','qa').reason,'duplicate');result.join_transaction_p95_ms=quant(times,.95);
 result.join_transaction_total_ms=Math.round(times.reduce((a,b)=>a+b,0));
 db.close();db=null;
 const blocker=path.join(work,'block.mjs');await writeFile(blocker,"globalThis.fetch=async()=>{throw Error('External requests disabled in performance test')};\n");
 child=spawn(process.execPath,['--import',pathToFileURL(blocker).href,'web/server.js'],{env:{PATH:process.env.PATH||'/usr/bin:/bin',HOME:work,RG_PORT:String(port),RG_DB_PATH:filename,RG_PRIZE_IMAGE_DIR:path.join(work,'images'),RG_BACKUP_STATUS_FILE:path.join(work,'backup.json'),ADMIN_ID:'100',MAX_TOKEN:synthetic,RG_TEST_CHANNEL_ID:''},stdio:['ignore','pipe','pipe']});
 let log='';child.stdout.on('data',d=>log+=d);child.stderr.on('data',d=>log+=d);exit=once(child,'exit');
 const base='http://127.0.0.1:'+port;
 let ready=false;for(let i=0;i<100;i++){if(child.exitCode!==null)break;try{if((await fetch(base+'/api/health',{signal:AbortSignal.timeout(300)})).ok){ready=true;break;}}catch{}await sleep(100);}
 assert.ok(ready,log.slice(-1500));
 const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:100,first_name:'QA'}),query_id:'perf'});
 const secret=crypto.createHmac('sha256','WebAppData').update(synthetic).digest();p.set('hash',crypto.createHmac('sha256',secret).update([...p].sort((a,b)=>a[0].localeCompare(b[0])).map(([k,v])=>k+'='+v).join('\n')).digest('hex'));
 const login=await fetch(base+'/api/auth/max',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({initData:p.toString()})});assert.equal(login.status,200);const token=(await login.json()).token;
 const routes=[['catalog_new','/api/giveaways?sort=new&limit=48'],['catalog_popular','/api/giveaways?sort=popular&limit=48'],['stats','/api/stats'],['detail','/api/giveaways/1']];
 for(const [name,route] of routes){
  const one=async()=>{const t=performance.now();const r=await fetch(base+route,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(8000)});assert.equal(r.status,200);const d=await r.json();if(name==='catalog_popular')assert.equal(d[0].participants,10500);if(name==='stats')assert.equal(d.participants,30500);if(name==='detail')assert.equal(d.participants,10500);return performance.now()-t;};
  await one();const times=[],t=performance.now();
  // 40 total requests, up to 10 concurrent. Strictly local, bounded test.
  for(let i=0;i<4;i++)times.push(...await Promise.all(Array.from({length:10},one)));
  result.http[name]={requests:40,concurrency:10,p50_ms:quant(times,.5),p95_ms:quant(times,.95),max_ms:quant(times,1),requests_per_sec:Math.round(40000/(performance.now()-t))};
 }
 console.log(JSON.stringify(result,null,2));
}finally{if(db)db.close();if(child&&child.exitCode===null){child.kill('SIGTERM');await Promise.race([exit,sleep(2000)]);if(child.exitCode===null)child.kill('SIGKILL');}await rm(work,{recursive:true,force:true});}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Database from 'better-sqlite3';
import {createRequire} from 'node:module';
import {initializeDatabase} from './db-schema.js';
import {validMaxId,inspectOwnedChannel,confirmedChannelOwner} from './channel-ownership.js';
const require=createRequire(import.meta.url);
const {Context}=require('./node_modules/@maxhub/max-bot-api/dist/core/context.js');
const source=fs.readFileSync(new URL('./index.js',import.meta.url),'utf8');
const db=new Database(':memory:');
initializeDatabase(db);
const ADMIN_ID='42', handlers={}, notices=[], pauses=[], delays=[];
let middleware, chat, membership, verifiedOwner=42, failures=0, blocked=false, errorCode=0;
const bot={use:fn=>middleware=fn,on:(name,fn)=>handlers[name]=fn,api:{
 getChat:async()=>chat,
 getChatMembership:async()=>{if(errorCode)throw Object.assign(Error('mock'),{status:errorCode});if(failures>0){failures--;return {is_admin:false};}return membership;},
 getChatMembers:async(id,options)=>({members:[{user_id:verifiedOwner,is_owner:true}]}),
 sendMessageToUser:async id=>notices.push(id)
}};
const ownershipApi={chat:id=>bot.api.getChat(id),membership:id=>bot.api.getChatMembership(id),members:(id,uid)=>bot.api.getChatMembers(id,{user_ids:[uid],count:1})};
const c=vm.createContext({ADMIN_ID,db,bot,ownershipApi,validMaxId,inspectOwnedChannel,confirmedChannelOwner,rgBlocked:()=>blocked,normalizeMaxLink:x=>x,escapeHtml:x=>x,enqueueNotification:()=>{},processNotificationOutbox:async()=>{},pauseGiveawaysForChannel:async id=>pauses.push(id),getUserId:()=>{throw Error('Lifecycle event must not need user')},setTimeout:(fn,delay)=>{delays.push(delay);fn();},console:{error:()=>{}}});
vm.runInContext(source.slice(source.indexOf('bot.use(async'),source.indexOf("bot.on('bot_started'"))+source.slice(source.indexOf('async function syncChannelRecord'),source.indexOf('async function resolveConnectedChannel'))+source.slice(source.indexOf("bot.on('bot_added'"),source.indexOf("bot.action('giveaways_sync'")),c);
const row=id=>db.prepare('SELECT * FROM channels WHERE chat_id=?').get(id);
const event=async(type,id,extra={})=>{const ctx=new Context({update_type:type,chat_id:id,timestamp:Date.now(),...extra},bot.api,{});await middleware(ctx,()=>handlers[type](ctx));};
chat={type:'channel',owner_id:42,title:'QA',link:'https://max.ru/qa'};membership={is_admin:true};
await event('bot_added',-100);assert.equal(row(-100).owner_user_id,'42');assert.equal(row(-100).active,1);
await event('bot_added',-100,{user:{user_id:999}});assert.equal(db.prepare('SELECT COUNT(*) n FROM channels').get().n,1);
chat={type:'channel',title:'QA'};await event('bot_added',-101);assert.equal(row(-101).owner_user_id,'42');
chat={type:'channel',owner_id:999};await event('bot_added',-200);assert.equal(row(-200),undefined);
chat={type:'channel',owner_id:42};verifiedOwner=999;await event('bot_added',-201);assert.equal(row(-201),undefined);
verifiedOwner=42;membership={is_admin:false};await event('bot_added',-202);assert.equal(row(-202),undefined);
membership={is_admin:true};failures=2;delays.length=0;await event('bot_added',-203);assert.equal(row(-203).active,1);assert.deepEqual(delays,[5000,10000]);
blocked=true;await event('bot_added',-204);assert.equal(row(-204),undefined);blocked=false;
await event('bot_added','invalid');assert.equal(row(-205),undefined);
await event('bot_removed',-100);assert.equal(row(-100).active,1);assert.equal(pauses.length,0);
errorCode=500;await event('bot_removed',-100);assert.equal(row(-100).active,1);
errorCode=403;await event('bot_removed',-100);assert.equal(row(-100).active,0);assert.deepEqual(pauses,[-100]);
errorCode=0;membership={is_admin:true};await event('bot_added',-100);assert.equal(row(-100).active,1);
membership={is_admin:false};await event('bot_removed',-100);assert.equal(row(-100).active,0);assert.deepEqual(pauses,[-100,-100]);
await event('bot_removed',-999);assert.equal(pauses.length,2);
db.close();
console.log('MAX channel lifecycle: 15 scenarios OK (real SDK Context, SQLite, mocked API)');

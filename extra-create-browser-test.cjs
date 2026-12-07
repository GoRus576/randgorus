(async()=>{
const {chromium}=require('playwright');
const assert=require('node:assert/strict'), crypto=require('node:crypto'), fs=require('node:fs/promises'), os=require('node:os'), path=require('node:path'), {spawn}=require('node:child_process'), {once}=require('node:events');
const repo=process.env.RG_REPO || __dirname;
const synthetic='randgorus-browser-qa-only';
const work=await fs.mkdtemp(path.join(os.tmpdir(),'rg-browser-test-'));
const net=require('node:net'); const listener=net.createServer(); await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));
const base='http://127.0.0.1:'+port;
await fs.writeFile(path.join(work,'block.mjs'),"globalThis.fetch=async()=>{throw Error('External requests disabled in browser QA')};");
const child=spawn(process.execPath,['--import',path.join(work,'block.mjs'),'web/server.js'],{cwd:repo,env:{PATH:process.env.PATH,HOME:work,RG_PORT:String(port),RG_DB_PATH:path.join(work,'qa.db'),RG_PRIZE_IMAGE_DIR:path.join(work,'images'),ADMIN_ID:'100',MAX_TOKEN:synthetic,RG_TEST_CHANNEL_ID:''},stdio:['ignore','pipe','pipe']});
let log='',browser;child.stdout.on('data',d=>log+=d);child.stderr.on('data',d=>log+=d);const exited=once(child,'exit');
function data(id){const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id,first_name:'QA only'}),query_id:'qa'});const material=[...p].sort((a,b)=>a[0].localeCompare(b[0])).map(([k,v])=>k+'='+v).join('\n');p.set('hash',crypto.createHmac('sha256',crypto.createHmac('sha256','WebAppData').update(synthetic).digest()).update(material).digest('hex'));return p.toString();}
let checks=0; const errors=[],bad=[];
async function pageFor(id,width,height){
 const ctx=await browser.newContext({viewport:{width,height},isMobile:width<600,hasTouch:width<600,deviceScaleFactor:1});
 await ctx.route('**/*',async r=>{const url=r.request().url();if(url.startsWith(base+'/'))return r.continue();if(url.startsWith('https://st.max.ru/js/max-web-app.js'))return r.fulfill({contentType:'application/javascript',body:'window.WebApp={initData:'+JSON.stringify(id?data(id):'')+',ready(){},expand(){},close(){},openLink(){},HapticFeedback:{impactOccurred(){},notificationOccurred(){}}};'});return r.abort();});
 const p=await ctx.newPage();p.setDefaultTimeout(5000);p.on('pageerror',e=>errors.push(String(e.message)));p.on('response',r=>{if(r.status()>=500&&r.url().startsWith(base))bad.push(r.status()+' '+new URL(r.url()).pathname)});p.on('dialog',d=>d.accept());
 await p.goto(base+'/index.html',{waitUntil:'domcontentloaded'});await p.evaluate(()=>window.rgAuthReady);await p.waitForTimeout(500);if(id&&await p.locator('#rgLegalConsent.show').count()){await p.locator('#rgLegalConsentCheck').check();await p.locator('#rgLegalConsentBtn').click();await p.locator('#rgLegalConsent.show').waitFor({state:'detached'});await p.waitForTimeout(400);}if(id&&await p.locator('#rgModeWindow.show').count()){await p.locator('#rgModeWindow .rg-mode-choice').filter({hasText:'Организатор'}).click();await p.locator('#rgModeWindow.show').waitFor({state:'detached'});await p.waitForTimeout(400);}return p;
}
async function check(p,fn,name){assert.ok(await fn(p),name);checks++;console.log('PASS '+name);}
async function geometry(p,name){let r=await p.evaluate(()=>({w:innerWidth,scroll:document.documentElement.scrollWidth,nav:document.querySelector('.bottom')?.getBoundingClientRect().toJSON()}));assert.ok(r.scroll<=r.w+2,name+' horizontal overflow '+JSON.stringify(r));assert.ok(r.nav&&r.nav.bottom<=await p.evaluate(()=>innerHeight)+2,name+' nav clipped');checks++;console.log('PASS '+name+' layout '+r.w+'px');}
try{
 for(let i=0;i<60;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch({headless:true});
 const guest=await pageFor(null,390,844);await check(guest,p=>p.evaluate(()=>!window.RG_AUTH_TOKEN),'guest not authorized');await guest.context().close();
 const owner=await pageFor(100,390,844);
 await check(owner,p=>p.evaluate(()=>window.RG_IS_ADMIN===true),'owner authentication');
 await owner.evaluate(()=>window.rgSetUserMode('organizer'));await owner.waitForTimeout(500);
 await check(owner,p=>p.evaluate(()=>window.RG_APP_MODE==='organizer'),'organizer mode');
 const api=async(path,body)=>owner.evaluate(async({path,body})=>{const r=await fetch(path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};},{path,body});
 const Database=require(path.join(repo,'node_modules','better-sqlite3'));
 const db=new Database(path.join(work,'qa.db'));let gid,second;
 try{
  gid=Number(db.prepare("INSERT INTO giveaways(title,status,organizer_id) VALUES('QA analytics fixture','pending','100')").run().lastInsertRowid);
  second=Number(db.prepare("INSERT INTO giveaways(title,status,organizer_id) VALUES('QA second fixture','pending','100')").run().lastInsertRowid);
  db.prepare("UPDATE giveaways SET channel_chat_id=-100,channel_url='https://max.ru/qa-primary' WHERE id=?").run(gid);
  const channel=db.prepare("INSERT INTO channels(chat_id,owner_user_id,title,link,normalized_link,is_channel,bot_is_admin,active) VALUES(?,?,?,?,?,1,1,1)");
  channel.run(-101,'100','QA extra channel','https://max.ru/qa-extra','max.ru/qa-extra');
  channel.run(-102,'100','QA other channel','https://max.ru/qa-other','max.ru/qa-other');
  db.prepare("INSERT INTO giveaway_metrics(giveaway_id,event_type,user_id) VALUES(?,'view','200')").run(gid);
  db.prepare("INSERT INTO giveaway_metrics(giveaway_id,event_type,user_id) VALUES(?,'join_click','200')").run(gid);
 }finally{db.close();}
 const channelTariff=await api('/api/admin/finance/tariffs',{title:'Дополнительный канал MAX',kind:'organizer',description:'QA',price_kopecks:4900,duration_days:null});assert.equal(channelTariff.status,200);
 const tariff=await api('/api/admin/finance/tariffs',{title:'QA analytics package',kind:'organizer',description:'QA only',price_kopecks:null,duration_days:21});assert.equal(tariff.status,200);
 await owner.locator('#rgNavProfile').click();await owner.locator('#rgOrganizerAnalyticsEntry').click();
 await owner.locator('#profileWindowContent').getByText('Нет активного пакета. Базовые розыгрыши доступны бесплатно.',{exact:true}).waitFor();
 await owner.locator('#profileWindow .close').click();
 await owner.locator('#adminNav').click();await owner.locator('#adminOwnerFinanceBtn').click();
 await owner.locator('#adminWindowContent').getByRole('button',{name:'Тарифы и платные услуги'}).click();
 await owner.locator('#adminWindowContent').getByRole('button',{name:'Управление доступом организаторов'}).click();
 const admin=owner.locator('#adminWindowContent');
 await admin.getByLabel('MAX ID',{exact:true}).fill('100');await admin.locator('select').first().selectOption(String(tariff.data.id));
 await admin.getByLabel('Лимит розыгрышей для аналитики').fill('1');await admin.getByLabel('Причина выдачи тестового доступа').fill('QA browser package');
 await admin.getByRole('button',{name:'Выдать тестовый доступ',exact:true}).click();
 await admin.getByRole('button',{name:'Отозвать доступ',exact:true}).waitFor();
 await admin.getByRole('button',{name:'Дополнительные каналы MAX',exact:true}).click();
 const draftCard=admin.locator('.admin-item').filter({has:owner.getByRole('heading',{name:'QA analytics fixture · №'+gid,exact:true})});
 await draftCard.getByRole('heading').waitFor();
 await draftCard.getByLabel('Причина',{exact:true}).fill('QA draft');
 await draftCard.getByRole('button',{name:'Выдать / изменить тестовый лимит'}).click();
 await draftCard.getByRole('button',{name:'Удалить черновик и отозвать лимит'}).waitFor();
 await owner.locator('#adminWindow .close').click();await owner.locator('#rgNavProfile').click();await owner.locator('#rgExtraChannelDraftsEntry').click();
 const draftPanel=owner.locator('#profileWindowContent');
 await draftPanel.getByText('QA extra channel',{exact:true}).waitFor();
 await draftPanel.getByLabel('QA extra channel',{exact:true}).check();
 await draftPanel.getByText('Выбрано 1 из 1 · ориентир 49 ₽ (не оплачивается)',{exact:true}).waitFor();
 await draftPanel.getByLabel('QA other channel',{exact:true}).click();
 assert.equal(await draftPanel.getByLabel('QA other channel',{exact:true}).isChecked(),false);
 await draftPanel.getByRole('button',{name:'Сохранить черновик'}).click();
 await owner.waitForFunction(()=>document.querySelector('#profileWindowContent input[value="-101"]')?.checked===true);
 assert.equal((await api('/api/organizer/extra-channel-drafts')).data.rows[0].selected.length,1);
 await draftPanel.getByRole('button',{name:'Очистить дополнительные условия'}).click();
 await draftPanel.getByText('Выбрано 0 из 1 · ориентир 0 ₽ (не оплачивается)',{exact:true}).waitFor();
 assert.equal((await api('/api/organizer/extra-channel-drafts')).data.rows[0].selected.length,0);
 await owner.locator('#profileWindow .close').click();
 assert.equal((await api('/api/admin/extra-channel-drafts/'+gid+'/revoke',{confirmed:true})).status,200);
 checks++;console.log('PASS extra MAX channel draft limit, UI selection, price, save, clear and revoke');
 await owner.locator('#adminNav').click();await owner.locator('#adminOwnerFinanceBtn').click();
 await owner.locator('#adminWindowContent').getByRole('button',{name:'Тарифы и платные услуги'}).click();
 await owner.locator('#adminWindowContent').getByRole('button',{name:'Управление доступом организаторов'}).click();
 await admin.getByRole('button',{name:'Отозвать доступ',exact:true}).waitFor();

 await owner.locator('#adminWindow .close').click();await owner.locator('#rgNavProfile').click();await owner.locator('#rgOrganizerAnalyticsEntry').click();
 const panel=owner.locator('#profileWindowContent'),select=panel.locator('#rgAnalyticsGiveaway');
 await select.locator('option').first().waitFor({state:'attached'});
 assert.equal(await select.locator('option').count(),2);await select.selectOption(String(gid));
 await panel.locator('#rgAnalyticsPeriod').selectOption('7');
 await panel.getByRole('button',{name:'Показать аналитику',exact:true}).click();
 await panel.locator('.rg-analytics-result').getByRole('heading',{name:'QA analytics fixture',exact:true}).waitFor();
 assert.equal(await panel.locator('.rg-analytics-day').count(),7);
 assert.equal(await panel.locator('.rg-analytics-metrics > div').count(),4);
 assert.ok(await select.locator('option[value="'+second+'"]').isDisabled());
 await panel.getByText('Доступно новых розыгрышей: 0',{exact:true}).waitFor();
 await panel.locator('#rgAnalyticsPeriod').selectOption('90');
 await panel.getByRole('button',{name:'Показать аналитику',exact:true}).click();
 await owner.waitForFunction(()=>document.querySelectorAll('.rg-analytics-day').length===90);
 const access=(await api('/api/organizer/access')).data.rows[0];assert.equal(access.used_draws,1);
 assert.equal((await api('/api/admin/organizer-access/'+access.id+'/revoke',{confirmed:true,reason:'QA revoke'})).status,200);
 await owner.locator('#profileWindow .close').click();await owner.locator('#rgOrganizerAnalyticsEntry').click();await panel.getByText('Нет активного пакета. Базовые розыгрыши доступны бесплатно.',{exact:true}).waitFor();await owner.locator('#profileWindow .close').click();
 checks++;console.log('PASS package grant via owner UI, no-access state, giveaway selection, period charts, quota, repeat viewing, revocation');
 const legal=(await api('/api/legal/status')).data;assert.equal((await api('/api/legal/accept',{version:legal.version,documents:['agreement','privacy','giveaway-rules','organizer-terms']})).status,200);
 assert.equal((await api('/api/admin/extra-channel-create-permit',{user_id:'100',slot_limit:1,reason:'QA create',confirmed:true})).status,200);
 await owner.route('**/api/channels',r=>r.fulfill({json:[{chat_id:-100,link:'https://max.ru/qa-primary',title:'QA primary'},{chat_id:-101,link:'https://max.ru/qa-extra',title:'QA extra'},{chat_id:-102,link:'https://max.ru/qa-other',title:'QA other'}]}));
 await owner.locator('#rgNavCreate').click();
 await owner.locator('#createView.active').waitFor();
 for(let i=0;i<3;i++)await owner.locator('#wizNext').click();
 const extra=owner.locator('#rgCreateExtraChannels');
 await extra.getByLabel('QA extra',{exact:true}).waitFor();
 await extra.getByLabel('QA extra',{exact:true}).check();
 await extra.getByText('Выбрано 1 из 1 · 49 ₽ (без списания)',{exact:true}).waitFor();
 await extra.getByLabel('QA other',{exact:true}).click();
 assert.equal(await extra.getByLabel('QA other',{exact:true}).isChecked(),false);
 await extra.getByRole('button',{name:'Очистить дополнительные каналы'}).click();
 assert.deepEqual(await owner.evaluate(()=>window.rgExtraCreatePayload()),{});
 await extra.getByLabel('QA extra',{exact:true}).check();
 await owner.evaluate(()=>{for(const [id,value] of Object.entries({ctitle:'QA create wizard',cprize:'QA prize',cdesc:'QA terms',cwinners:'1',cdate:'2099-01-01',ctime:'12:00'}))document.getElementById(id).value=value;const d=document.getElementById('cdelivery');d.selectedIndex=1;window.cropData='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aezsAAAAASUVORK5CYII=';});
 await owner.evaluate(()=>window.previewGiveaway());
 await owner.locator('#modalContent').getByText('Дополнительные каналы (черновик): QA extra',{exact:true}).waitFor();
 await owner.evaluate(()=>closeModal());
 let sent=null;
 await owner.route('**/api/giveaways',r=>{if(r.request().method()==='POST'){sent=r.request().postDataJSON();return r.fulfill({json:{success:true,id:999,status:'pending'}});}return r.continue();});
 await owner.evaluate(()=>window.createGiveaway());
 assert.deepEqual(sent.extra_channel_ids,[-101]);assert.equal(sent.extra_channels_draft_confirmed,true);assert.equal(sent.channel_url,'https://max.ru/qa-primary');

 checks++;console.log('PASS original wizard extra-channel selection, price, limit, preview, submit payload and clear');
 await owner.locator('#rgNavProfile').click();await owner.waitForTimeout(400);
 await check(owner,p=>p.locator('#profileView').evaluate(e=>e.classList.contains('active')),'profile navigation');
 await geometry(owner,'mobile profile');
 await owner.locator('#adminNav').click();await owner.waitForTimeout(500);
 await check(owner,p=>p.locator('#adminView').evaluate(e=>e.classList.contains('active')),'admin navigation');
 await geometry(owner,'mobile admin');
 await owner.locator('#adminOwnerModeratorsBtn').click();await owner.getByRole('heading',{name:'Индивидуальные права модераторов'}).waitFor();
 await check(owner,p=>p.locator('#adminWindowContent input[type=checkbox]').count().then(n=>n===13),'13 individual rights');
 await owner.getByPlaceholder('MAX ID').fill('200');
 for(const k of ['moderator_assign','moderator_remove','moderator_edit','approve','reports'])await owner.locator('input[type=checkbox][value='+k+']').check();
 await owner.getByRole('button',{name:'Назначить модератора',exact:true}).click();
 await owner.getByRole('heading',{name:'MAX ID: 200'}).waitFor();
 checks++;console.log('PASS moderator assigned via UI');
 const mod=await pageFor(200,390,844);await check(mod,p=>p.evaluate(()=>!window.RG_IS_ADMIN&&window.RG_USER_ID==='200'),'moderator authentication');
 await mod.locator('#rgModeratorEntry').click();await mod.getByRole('heading',{name:'Доступные инструменты'}).waitFor();
 await check(mod,p=>p.locator('#adminWindowContent').getByRole('button',{name:'Финансы',exact:true}).count().then(n=>n===0),'finance hidden from moderator');
 await mod.locator('#adminWindowContent').getByRole('button',{name:'Модераторы',exact:true}).click();await mod.getByRole('heading',{name:'Индивидуальные права модераторов'}).waitFor();
 await check(mod,p=>p.locator('#adminWindowContent input[type=checkbox]').count().then(n=>n===2),'delegated rights only');
 await mod.getByPlaceholder('MAX ID').fill('300');await mod.locator('input[type=checkbox][value=approve]').check();await mod.getByRole('button',{name:'Назначить модератора',exact:true}).click();await mod.getByRole('heading',{name:'MAX ID: 300'}).waitFor();checks++;console.log('PASS delegated assignment via UI');
 await mod.getByRole('button',{name:'Снять модератора',exact:true}).click();await mod.getByRole('heading',{name:'MAX ID: 300'}).waitFor({state:'detached'});checks++;console.log('PASS delegated removal via UI');
 const desktop=await pageFor(100,1280,800);await desktop.locator('#adminNav').click();await desktop.waitForTimeout(300);await geometry(desktop,'desktop admin');
 assert.deepEqual(errors,[],'uncaught browser errors');assert.deepEqual(bad,[],'server errors');console.log('Browser QA: '+checks+' checks OK; no uncaught JS errors or HTTP 5xx');
}catch(e){console.error('Browser error:',e.message);console.error('Page errors:',JSON.stringify(errors));console.error('5xx:',JSON.stringify(bad));console.error('Server:',log.slice(-1000));throw e;}
finally{if(browser)await browser.close();if(child.exitCode===null){child.kill('SIGTERM');await exited;}await fs.rm(work,{recursive:true,force:true});}

})().catch(e=>{console.error(e.message);process.exitCode=1;});

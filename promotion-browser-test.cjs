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
 const db=new Database(path.join(work,'qa.db'));
 let gid;
 try{
  gid=Number(db.prepare("INSERT INTO giveaways(title,description,prize,end_date,end_time,winners_count,status,delivery_type,organizer_id,winner_mode,timezone_offset,channel_url,channel_chat_id) VALUES('QA promoted fixture','QA terms','QA prize','2099-01-01','12:00',1,'pending','Доставка','100','auto',180,'https://max.ru/qa-only',123)").run().lastInsertRowid);
  db.prepare("UPDATE giveaways SET image_url=?,image_path=?,image_mime='image/jpeg',image_ai_version='manual-crop-v1',image_ai_processed_at=datetime('now') WHERE id=?").run('/api/giveaways/'+gid+'/image',gid+'.jpg',gid);
  db.prepare("UPDATE giveaways SET status='active' WHERE id=?").run(gid);
 }finally{db.close();}
 const jpg=await owner.evaluate(()=>{const c=document.createElement('canvas');c.width=640;c.height=380;const x=c.getContext('2d');x.fillStyle='#D4AF37';x.fillRect(0,0,640,380);return c.toDataURL('image/jpeg').split(',')[1]});
 await fs.writeFile(path.join(work,'images',gid+'.jpg'),Buffer.from(jpg,'base64'));
 await owner.locator('#adminNav').click();await owner.locator('#adminAdvertisingBtn').click();
 await owner.locator('#adminWindowContent').getByRole('button',{name:/Продвижение розыгрышей/}).click();
 await owner.locator('#adminWindowContent').getByRole('heading',{name:'Запланировать продвижение'}).waitFor();
 await owner.locator('#adminWindowContent').getByLabel('Действующий розыгрыш').selectOption(String(gid));
 await owner.locator('#adminWindowContent').getByLabel('Рекламодатель',{exact:true}).fill('QA advertiser');
 await owner.locator('#adminWindowContent').getByLabel('ERID',{exact:true}).fill('QA_only');
 await owner.locator('#adminWindowContent').getByRole('button',{name:'Запланировать показ',exact:true}).click();
 await owner.locator('#adminWindowContent').getByRole('button',{name:'Остановить',exact:true}).waitFor();
 await owner.locator('#adminWindow .close').click();
 await owner.locator('#rgNavHome').click();await owner.evaluate(()=>window.setSort('new'));
 const promoted=owner.locator('#catalog .rg-promoted-giveaway');await promoted.waitFor();
 assert.equal(await owner.locator('#catalog').evaluate(c=>[...c.children].findIndex(x=>x.classList.contains('rg-promoted-giveaway'))),0);
 assert.ok((await promoted.textContent()).includes('Реклама · QA advertiser · ERID: QA_only'));
 assert.equal(await owner.locator('#catalog article.card').count(),1);
 await owner.waitForFunction(()=>{const img=document.querySelector('#catalog article.card img');return img?.naturalWidth>0&&img.src.startsWith('data:image/jpeg');});
 await promoted.scrollIntoViewIfNeeded();
 const record=(await api('/api/admin/giveaway-promotion')).data.rows[0];
 await owner.waitForFunction(async id=>{const r=await fetch('/api/admin/giveaway-promotion');return (await r.json()).rows.find(x=>x.id===id).views===1;},record.id);
 await promoted.click();await owner.locator('#contestView.active .contest-title').getByText('QA promoted fixture',{exact:true}).waitFor();
 await owner.waitForFunction(()=>{const img=document.querySelector('#contestView.active img.contest-photo');return img?.naturalWidth>0&&img.src.startsWith('data:image/jpeg');});
 const metric=(await api('/api/admin/giveaway-promotion')).data.rows[0];assert.equal(metric.views,1);assert.equal(metric.clicks,1);
 await owner.locator('#contestView .contest-back').click();await promoted.waitFor();
 await owner.evaluate(()=>window.setSort('popular'));await promoted.waitFor({state:'detached'});
 await owner.evaluate(()=>window.setSort('new'));await promoted.waitFor();
 await owner.locator('#search').fill('QA promoted fixture');await promoted.waitFor({state:'detached'});
 await owner.locator('#search').fill('');await promoted.waitFor();
 assert.equal((await api('/api/admin/giveaway-promotion/'+record.id+'/cancel',{reason:'QA stop',confirmed:true})).status,200);
 await owner.evaluate(()=>window.rgRefreshGiveawayPromotion());await promoted.waitFor({state:'detached'});
 checks++;console.log('PASS promotion owner UI, marked first slot, organic listing preserved, click, metrics, sort and search, cancellation');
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

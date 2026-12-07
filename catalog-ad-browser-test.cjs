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
 const today=new Date(Date.now()+10800000).toISOString().slice(0,10);
 const ad=await api('/api/admin/advertising',{title:'QA catalog banner',placement:'catalog',price_kopecks:0,starts_at:today,ends_at:today,target_url:'https://example.invalid'});
 assert.equal(ad.status,201);const adId=ad.data.id;
 const image=await owner.evaluate(()=>{const c=document.createElement('canvas');c.width=640;c.height=200;const x=c.getContext('2d');x.fillStyle='#D4AF37';x.fillRect(0,0,640,200);return c.toDataURL('image/png');});
 assert.equal((await api('/api/admin/advertising/'+adId+'/creative',{image,advertiser:'QA advertiser',erid:'QA_only'})).status,200);
 assert.equal((await api('/api/admin/advertising/'+adId+'/enabled',{enabled:true})).status,200);
 let cards=3;
 await owner.route('**/api/giveaways?**',async r=>r.fulfill({json:Array.from({length:cards},(_,i)=>({id:i+1,title:'QA listing '+(i+1),status:'active',participants:0,end_date:'2099-01-01'}))}));
 await owner.locator('#rgNavHome').click();await owner.evaluate(()=>window.loadCatalog(true));
 const banner=owner.locator('#catalog .rg-catalog-ad');
 await banner.waitFor();await owner.waitForFunction(()=>document.querySelector('.rg-catalog-ad img')?.naturalWidth>0);
 assert.equal(await owner.locator('#catalog').evaluate(c=>[...c.children].findIndex(x=>x.classList.contains('rg-catalog-ad'))),2);
 assert.ok((await banner.textContent()).includes('Реклама · QA advertiser · ERID: QA_only'));
 await banner.scrollIntoViewIfNeeded();
 await owner.waitForFunction(async id=>{const r=await fetch('/api/admin/advertising'),a=(await r.json()).find(x=>x.id===id);return a.views===1;},adId);
 await owner.evaluate(()=>{window.WebApp.openLink=url=>{window.qaOpened=url;};});
 await banner.click();await owner.waitForFunction(()=>window.qaOpened==='https://example.invalid/');
 let row=(await api('/api/admin/advertising')).data.find(x=>x.id===adId);assert.equal(row.views,1);assert.equal(row.clicks,1);
 await owner.evaluate(()=>window.rgRefreshCatalogAd());await banner.waitFor();assert.equal(await banner.count(),1);
 await banner.scrollIntoViewIfNeeded();await banner.click();await owner.waitForTimeout(300);
 row=(await api('/api/admin/advertising')).data.find(x=>x.id===adId);assert.equal(row.views,1);assert.equal(row.clicks,1);
 assert.equal((await api('/api/admin/advertising/'+adId+'/enabled',{enabled:false})).status,200);await owner.evaluate(()=>window.rgRefreshCatalogAd());await banner.waitFor({state:'detached'});
 assert.equal((await api('/api/admin/advertising/'+adId+'/enabled',{enabled:true})).status,200);
 cards=2;await owner.evaluate(()=>window.loadCatalog(true));assert.equal(await banner.count(),0);
 cards=3;await owner.evaluate(()=>window.loadCatalog(true));await banner.waitFor();
 assert.equal((await api('/api/admin/advertising/'+adId+'/archive',{})).status,200);await owner.evaluate(()=>window.rgRefreshCatalogAd());await banner.waitFor({state:'detached'});
 checks++;console.log('PASS catalog ad after second card, image, marking, visible impression, click, deduplication, disable, minimum inventory, archive');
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

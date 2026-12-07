let allGiveaways=[];
let currentSort='new';
let currentQuery='';
let catalogHasMore=false;
let catalogLoading=false;
let catalogRequestSeq=0;
const CATALOG_PAGE_SIZE=48;
let rgInitialDataResolved=false;
let rgResolveInitialData;
window.rgInitialDataReady=new Promise(resolve=>{rgResolveInitialData=resolve;});

function renderCatalogPlaceholder(){
  const c=document.getElementById('catalog');
  if(!c||c.children.length)return;
  c.innerHTML='<div class="card rg-catalog-placeholder"><div class="photo">🎁</div><div><span class="badge">ЗАГРУЗКА</span><h3>Подготавливаем розыгрыши…</h3><div class="meta-line">Данные загружаются</div><button class="join-btn" type="button" disabled>ПОДОЖДИТЕ</button></div></div>';
}

async function loadCatalog(reset=true){
  const c=document.getElementById('catalog');if(!c)return;
  if(catalogLoading&&!reset)return;
  const seq=++catalogRequestSeq;
  catalogLoading=true;
  if(reset){allGiveaways=[];catalogHasMore=false;promotionGeneration++;promotionObserver?.disconnect();promotionObserver=null;c.querySelector('.rg-promoted-giveaway')?.remove();if(!c.children.length)renderCatalogPlaceholder();c.classList.add('rg-catalog-loading');}
  const offset=reset?0:allGiveaways.length;
  const qs=new URLSearchParams({sort:currentSort,q:currentQuery,limit:String(CATALOG_PAGE_SIZE),offset:String(offset)});
  try{
    const r=await fetch('/api/giveaways?'+qs.toString(),{cache:'no-store'});
    const rows=await r.json();
    if(!r.ok||!Array.isArray(rows))throw Error(rows?.error||'Ошибка получения данных');
    if(seq!==catalogRequestSeq)return;
    allGiveaways=reset?rows:allGiveaways.concat(rows);
    catalogHasMore=r.headers.get('X-RandGoRus-Has-More')==='1';
    renderCatalog(allGiveaways);
  }catch(e){
    if(seq!==catalogRequestSeq)return;
    if(reset)c.innerHTML='<div class="empty">'+escapeHtml(e.message||'Ошибка получения розыгрышей')+'</div>';
    else if(typeof showNotice==='function')showNotice(e.message||'Не удалось показать ещё');
  }finally{if(seq===catalogRequestSeq){catalogLoading=false;c.classList.remove('rg-catalog-loading');}}
}

function ensureHotContestStyles(){
  if(document.getElementById('rgHotContestStyles'))return;
  const s=document.createElement('style');s.id='rgHotContestStyles';
  s.textContent='.rg-hot-contest{position:relative!important;border:1px solid rgba(255,196,46,.95)!important;box-shadow:0 0 0 1px rgba(255,196,46,.24),0 0 26px rgba(255,174,0,.22)!important;background:linear-gradient(180deg,rgba(255,184,0,.06),rgba(12,10,8,.98))!important}.rg-hot-contest:before{content:"🔥";position:absolute;z-index:2;right:10px;top:10px;width:34px;height:34px;display:grid;place-items:center;border-radius:50%;background:rgba(20,14,5,.92);border:1px solid rgba(255,196,46,.72);box-shadow:0 0 18px rgba(255,174,0,.35);font-size:18px}.badge.hot-day{background:linear-gradient(90deg,#ffb300,#ffe08a)!important;color:#1b1200!important;border-color:#ffd15a!important;box-shadow:0 0 16px rgba(255,179,0,.28)!important;font-weight:900!important}.rg-growth{margin:9px 0 10px;padding:9px 10px;border-radius:11px;background:rgba(212,175,55,.07);border:1px solid rgba(212,175,55,.28)}.rg-growth-head{display:flex;align-items:center;justify-content:space-between;gap:8px;color:#f2d6a2;font-size:12px;font-weight:900}.rg-growth-track{height:7px;margin:7px 0 5px;border-radius:999px;background:#242018;overflow:hidden;border:1px solid rgba(212,175,55,.18)}.rg-growth-fill{height:100%;border-radius:999px;background:linear-gradient(90deg,#b98413,#ffe08a);box-shadow:0 0 10px rgba(255,196,46,.25)}.rg-growth small{display:block;color:#a8a8a8;font-size:9px;line-height:1.35}';
  document.head.appendChild(s);
}

function renderCatalog(items){
  const c=document.getElementById('catalog');if(!c)return;
  if(!items.length){c.innerHTML='<div class="empty">Розыгрыши пока не найдены</div>';window.rgRefreshCatalogAd?.();window.rgRefreshGiveawayPromotion?.();return;}
  c.innerHTML='';
  items.forEach(g=>{
    const ended=!!g.ended&&g.status==='active';
    const isHot=false;
    const el=document.createElement('article');el.className='card'+(isHot?' rg-hot-contest':'');
    const image=g.image_url?'<img '+rgPrizeImageAttributes(g.image_url)+' alt="Приз" loading="lazy" onerror="rgPrizeImageFallback(this)">':'🎁';
    const badge=ended?'ОЖИДАЕТ ИТОГОВ':currentSort==='popular'?'ПОПУЛЯРНЫЙ':currentSort==='soon'?'РОЗЫГРЫШ ПОДХОДИТ К КОНЦУ':currentSort==='completed'?'РОЗЫГРЫШ ЗАВЕРШЕН':'НОВЫЙ';
    const hot=ended?' soon':currentSort==='new'?' new-blue':currentSort==='popular'?' active-green':currentSort==='soon'?' soon':currentSort==='completed'?' finished':'';
    const action=currentSort==='completed'?'ИНФОРМАЦИЯ':ended?'ИТОГИ СКОРО':'УЧАСТВОВАТЬ';
    const growthNow=Math.max(0,Number(g.growth_prize_rub||0)),growthMax=Math.max(1,Number(g.growth_max_rub||10000)),growthPct=Math.max(0,Math.min(100,Number(g.growth_progress_percent||0)));
    const growth=!ended&&currentSort!=='completed'?'<div class="rg-growth"><div class="rg-growth-head"><span>💰 Приз растёт</span><strong>'+growthNow.toLocaleString('ru-RU')+' ₽ / '+growthMax.toLocaleString('ru-RU')+' ₽</strong></div><div class="rg-growth-track"><div class="rg-growth-fill" style="width:'+growthPct+'%"></div></div><small>+2 ₽ за каждого участника · максимум 10 000 ₽</small></div>':'';
    el.innerHTML='<div class="photo">'+image+'</div><div><span class="badge'+hot+'">'+badge+'</span><h3>'+escapeHtml(g.title||'Без названия')+'</h3><div class="meta-line">👥 <strong>'+Number(g.participants||0).toLocaleString('ru-RU')+'</strong> участников</div>'+growth+'<div class="meta-line">⏳ '+escapeHtml(g.end_date||'Дата уточняется')+(g.end_time?' '+escapeHtml(g.end_time):'')+'</div><button class="join-btn" onclick="openContestPage('+Number(g.id)+')">'+action+'</button></div>';
    c.appendChild(el);
  });
  if(catalogHasMore){
    const more=document.createElement('button');
    more.type='button';more.className='create-btn secondary catalog-more';more.textContent='ПОКАЗАТЬ ЕЩЁ';
    more.onclick=()=>loadCatalog(false);c.appendChild(more);
  }
  rgHydratePrizeImages(c);
  window.rgRefreshCatalogAd?.();
  window.rgRefreshGiveawayPromotion?.();
}

// Private prize-image URLs need the authenticated fetch wrapper, not a bare img request.
const prizeImagePending=new Set();
let prizeImageObserver=null;
function rgPrizeImageAttributes(url){
 const value=String(url||'');
 return /^\/api\/giveaways\/[1-9]\d*\/image$/.test(value)?'data-rg-prize-image="'+escapeHtml(value)+'"':'src="'+escapeHtml(value)+'"';
}
function rgPrizeImageFallback(img){
 if(!img?.isConnected)return;
 if(img.parentElement?.classList.contains('photo')){const p=img.parentElement;p.classList.add('no-image');p.textContent='🎁';}
 else{const replacement=document.createElement('div');replacement.className=img.className+' empty-photo';replacement.textContent='🎁';img.replaceWith(replacement);}
}
async function rgLoadPrizeImage(img){
 if(!img.isConnected)return;
 const url=img.dataset.rgPrizeImage;
 try{
  if(!/^\/api\/giveaways\/[1-9]\d*\/image$/.test(url||''))throw Error();
  const r=await fetch(url,{cache:'no-store'});if(!r.ok)throw Error();
  const blob=await r.blob();if(!['image/jpeg','image/png','image/webp'].includes(blob.type)||!blob.size||blob.size>2621440)throw Error();
  const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);});
  if(img.isConnected&&img.dataset.rgPrizeImage===url)img.src=data;
 }catch{rgPrizeImageFallback(img);}
}
function rgHydratePrizeImages(scope){
 for(const img of prizeImagePending){if(!img.isConnected){prizeImageObserver?.unobserve(img);prizeImagePending.delete(img);}}
 if('IntersectionObserver' in window&&!prizeImageObserver)prizeImageObserver=new IntersectionObserver(entries=>{for(const e of entries){if(e.isIntersecting){prizeImageObserver.unobserve(e.target);prizeImagePending.delete(e.target);void rgLoadPrizeImage(e.target);}}},{rootMargin:'160px'});
 for(const img of scope.querySelectorAll('img[data-rg-prize-image]:not([data-rg-image-started])')){img.dataset.rgImageStarted='1';if(prizeImageObserver){prizeImagePending.add(img);prizeImageObserver.observe(img);}else void rgLoadPrizeImage(img);}
}
function escapeHtml(v){return String(v).replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[s]));}
window.setSort=s=>{currentSort=['new','popular','soon','completed'].includes(String(s))?String(s):'new';loadCatalog(true);};
window.loadMoreCatalog=()=>loadCatalog(false);

document.addEventListener('DOMContentLoaded',async()=>{
  const s=document.getElementById('search');
  let timer=null;
  if(s)s.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(()=>{currentQuery=s.value.trim();loadCatalog(true);},250);});
  try{await Promise.allSettled([loadCatalog(true),loadStats()]);}
  finally{if(!rgInitialDataResolved){rgInitialDataResolved=true;rgResolveInitialData?.(true);}}
});

async function loadStats(){try{const r=await fetch('/api/stats',{cache:'no-store'});const s=await r.json();if(!r.ok)return;document.getElementById('completedCount').textContent=Number(s.completed||0).toLocaleString('ru-RU');document.getElementById('participantsCount').textContent=Number(s.participants||0).toLocaleString('ru-RU');document.getElementById('winnersCount').textContent=Number(s.winners||0).toLocaleString('ru-RU');window.RG_GROWTH_BANNER={prize:Number(s.growth_prize_rub||0),max:Number(s.growth_max_rub||10000),users:Number(s.unique_participants||0),target:Number(s.growth_target_participants||5000)};if(typeof window.rgRefreshGrowthBanner==='function')window.rgRefreshGrowthBanner();}catch(e){}}


// One marked advertising card after the second giveaway, only in a populated catalog.
let catalogAdGeneration=0,catalogAdObserver=null;
window.rgRefreshCatalogAd=async function(){
  const root=document.getElementById('catalog');
  if(!root)return;
  const generation=++catalogAdGeneration;
  catalogAdObserver?.disconnect();catalogAdObserver=null;
  root.querySelector('.rg-catalog-ad')?.remove();
  if(root.querySelectorAll('article.card').length<3)return;
  try{
    await window.rgAuthReady;if(!window.RG_AUTH_TOKEN||generation!==catalogAdGeneration)return;
    const r=await fetch('/api/advertising/catalog',{cache:'no-store'});
    if(!r.ok||generation!==catalogAdGeneration)return;
    const {ad}=await r.json();if(!ad||generation!==catalogAdGeneration)return;
    const cards=root.querySelectorAll('article.card');if(cards.length<3)return;
    const n=document.createElement('button');n.type='button';n.className='rg-catalog-ad';n.setAttribute('aria-label','Реклама: '+ad.title);
    const img=document.createElement('img');img.alt=ad.title;img.decoding='async';
    const mark=document.createElement('span');mark.className='rg-catalog-ad-label';mark.textContent='Реклама · '+ad.advertiser+' · ERID: '+ad.erid;
    const heading=document.createElement('span');heading.className='rg-catalog-ad-title';heading.textContent=ad.title;
    n.append(img,heading,mark);
    let viewed=false,pending=null,clicking=false,loaded=false;
    const current=()=>generation===catalogAdGeneration&&n.isConnected;
    const visible=()=>{const b=n.getBoundingClientRect(),p=root.getBoundingClientRect();return current()&&!document.hidden&&document.getElementById('homeView')?.classList.contains('active')&&b.height>0&&Math.max(0,Math.min(b.bottom,p.bottom,innerHeight)-Math.max(b.top,p.top,0))>=b.height*.5;};
    const view=()=>{if(!current()||!loaded||!visible())return Promise.resolve(false);if(viewed)return Promise.resolve(true);if(pending)return pending;pending=fetch('/api/advertising/'+ad.id+'/view',{method:'POST',cache:'no-store'}).then(r=>{viewed=r.ok;return viewed;}).catch(()=>false).finally(()=>{pending=null;});return pending;};
    img.onload=()=>{if(!current())return;loaded=true;if('IntersectionObserver' in window){catalogAdObserver=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting&&e.intersectionRatio>=.5))void view();},{root,threshold:[.5]});catalogAdObserver.observe(n);}else void view();};
    img.onerror=()=>{if(current()){catalogAdObserver?.disconnect();n.remove();}};
    n.onclick=async()=>{if(clicking||!current())return;clicking=true;try{if(!await view()||!current())throw Error('Размещение недоступно');const r=await fetch('/api/advertising/'+ad.id+'/click',{method:'POST',cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error||'Реклама недоступна');const u=new URL(d.url);if(u.protocol!=='https:'||u.username||u.password)throw Error('Недопустимая ссылка');if(window.WebApp?.openLink)window.WebApp.openLink(u.href);else window.location.assign(u.href);}catch(e){if(typeof showNotice==='function')showNotice(e.message);}finally{clicking=false;}};
    cards[1].after(n);img.src=ad.image;
  }catch{}
};


let promotionGeneration=0,promotionObserver=null;
window.rgRefreshGiveawayPromotion=async function(){
 const root=document.getElementById('catalog');if(!root)return;
 const generation=++promotionGeneration;promotionObserver?.disconnect();promotionObserver=null;root.querySelector('.rg-promoted-giveaway')?.remove();
 if(currentSort!=='new'||currentQuery||!root.querySelector('article.card'))return;
 try{
  await window.rgAuthReady;if(!window.RG_AUTH_TOKEN||generation!==promotionGeneration)return;
  const r=await fetch('/api/giveaway-promotion',{cache:'no-store'});if(!r.ok||generation!==promotionGeneration)return;
  const {promotion:p}=await r.json();if(!p||generation!==promotionGeneration||currentSort!=='new'||currentQuery||!root.querySelector('article.card'))return;
  const gid=Number(p.giveaway?.id);if(!Number.isSafeInteger(gid)||gid<1)return;
  const n=document.createElement('button');n.type='button';n.className='rg-promoted-giveaway';n.setAttribute('aria-label','Реклама: '+p.giveaway.title);
  const add=(t,cls)=>{const s=document.createElement('span');s.className=cls;s.textContent=t;n.append(s);};
  add('📣 Продвижение розыгрыша','rg-promoted-label');add(p.giveaway.title,'rg-promoted-title');add('🎁 '+p.giveaway.prize,'rg-promoted-prize');add('Открыть розыгрыш ›','rg-promoted-action');add('Реклама · '+p.advertiser+' · ERID: '+p.erid,'rg-catalog-ad-label');
  const current=()=>generation===promotionGeneration&&n.isConnected;
  const visible=()=>{const b=n.getBoundingClientRect(),c=root.getBoundingClientRect();return current()&&!document.hidden&&document.getElementById('homeView')?.classList.contains('active')&&b.height>0&&Math.max(0,Math.min(b.bottom,c.bottom,innerHeight)-Math.max(b.top,c.top,0))>=b.height*.5;};
  let viewed=false,pending=null,clicking=false;
  const view=()=>{if(!visible())return Promise.resolve(false);if(viewed)return Promise.resolve(true);if(pending)return pending;pending=fetch('/api/giveaway-promotion/'+p.id+'/view',{method:'POST',cache:'no-store'}).then(r=>{viewed=r.ok;return viewed;}).catch(()=>false).finally(()=>{pending=null;});return pending;};
  root.prepend(n);
  if('IntersectionObserver' in window){promotionObserver=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting&&e.intersectionRatio>=.5))void view();},{root,threshold:[.5]});promotionObserver.observe(n);}else void view();
  n.onclick=async()=>{if(clicking||!current())return;clicking=true;try{if(!await view()||!current())throw Error('Продвижение недоступно');const r=await fetch('/api/giveaway-promotion/'+p.id+'/click',{method:'POST',cache:'no-store'});if(!r.ok)throw Error('Продвижение недоступно');if(current())openContestPage(gid);}catch(e){if(typeof showNotice==='function')showNotice(e.message);}finally{clicking=false;}};
 }catch{}
};

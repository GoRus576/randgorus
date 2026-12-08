(function(){
  const esc=v=>window.escapeHtml?window.escapeHtml(v):String(v??'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
  const statusText=s=>s==='active'?'🟢 Активен':s==='pending'?'⏳ На модерации':s==='suspended'?'⚠️ Временно приостановлен':s==='rejected'?'❌ Отклонён':(s==='completed'||s==='finished')?'🏁 Завершён':String(s||'—');
  async function auth(){await window.rgAuthReady;return !!(window.RG_AUTH_TOKEN&&window.RG_USER_ID);}
  window.rgUserId=()=>String(window.RG_USER_ID||'');

  function profileTarget(){
    const modal=document.getElementById('profileWindow');
    if(modal?.classList.contains('show'))return document.getElementById('profileWindowContent');
    return document.getElementById('myList');
  }
  function profileSectionTitle(kind){
    return kind==='participations'?'🎁 Мои участия':kind==='wins'?'🏆 Мои победы':kind==='giveaways'?'📋 Мои розыгрыши':kind==='messages'?'💬 Мои сообщения':kind==='channels'?'📢 Мои каналы':'Профиль';
  }
  window.openProfileWindow=function(title,section=''){
    const modal=document.getElementById('profileWindow'),box=document.getElementById('profileWindowContent'),heading=document.getElementById('profileWindowTitle');
    if(!modal||!box||!heading)return null;
    heading.textContent=title||'Профиль';
    box.dataset.section=String(section||'');
    box.innerHTML='<p class="profile-empty-message">Загрузка…</p>';
    modal.classList.add('show');
    return box;
  };
  window.closeProfileWindow=function(){
    const modal=document.getElementById('profileWindow'),box=document.getElementById('profileWindowContent');
    if(modal)modal.classList.remove('show');
    if(box){box.innerHTML='';box.dataset.section='';}
  };

  function rgModeValid(mode){return mode==='contestant'||mode==='organizer';}
  function rgShowHome(){
    document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
    document.getElementById('homeView')?.classList.add('active');
    document.querySelectorAll('.nav button').forEach(b=>b.classList.remove('active'));
    document.getElementById('rgNavHome')?.classList.add('active');
  }
  window.rgApplyUserMode=function(mode){
    mode=String(mode||'').toLowerCase();
    if(!rgModeValid(mode))return false;
    window.RG_APP_MODE=mode;
    document.documentElement.dataset.rgMode=mode;

    document.querySelectorAll('[data-rg-role]').forEach(el=>{
      if(el.dataset.rgRole===mode)el.style.setProperty('display','', '');
      else el.style.setProperty('display','none','important');
    });
    document.querySelectorAll('[data-rg-nav-role]').forEach(el=>{
      if(el.dataset.rgNavRole===mode)el.style.setProperty('display','flex','important');
      else el.style.setProperty('display','none','important');
    });

    ['rgNavHome','rgNavProfile'].forEach(id=>document.getElementById(id)?.style.setProperty('display','flex','important'));
    const admin=document.getElementById('adminNav');
    if(admin && window.RG_IS_ADMIN)admin.style.setProperty('display','flex','important');

    const status=document.getElementById('profileStatus'),switchText=document.getElementById('rgModeSwitchText');
    if(status)status.textContent=mode==='organizer'?'📣 Режим организатора':'🎁 Режим участника';
    if(switchText)switchText.textContent=mode==='organizer'?'Сейчас: Организатор':'Сейчас: Участник';

    const active=document.querySelector('.nav button.active');
    if(active && getComputedStyle(active).display==='none')rgShowHome();
    return true;
  };
  window.rgOpenModeChooser=function(canClose=false){
    const modal=document.getElementById('rgModeWindow'),close=document.getElementById('rgModeClose');
    if(!modal)return;
    const allowClose=!!canClose&&rgModeValid(window.RG_APP_MODE);
    if(close)close.style.display=allowClose?'grid':'none';
    modal.dataset.canClose=allowClose?'1':'0';
    modal.classList.add('show');
    modal.setAttribute('aria-hidden','false');
  };
  window.rgCloseModeChooser=function(){
    const modal=document.getElementById('rgModeWindow');if(!modal)return;
    if(modal.dataset.canClose!=='1'&&!rgModeValid(window.RG_APP_MODE))return;
    modal.classList.remove('show');modal.setAttribute('aria-hidden','true');
  };
  window.rgSetUserMode=async function(mode){
    mode=String(mode||'').toLowerCase();if(!rgModeValid(mode))return;
    if(!(await auth()))return showNotice('Откройте приложение через MAX');
    const modal=document.getElementById('rgModeWindow'),buttons=modal?.querySelectorAll('.rg-mode-choice')||[];
    buttons.forEach(b=>b.disabled=true);
    try{
      const r=await fetch('/api/profile/mode',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode}),cache:'no-store'}),d=await r.json().catch(()=>({}));
      if(!r.ok)throw Error(d.error||'Не удалось сохранить режим');
      window.rgApplyUserMode(mode);
      if(modal){modal.dataset.canClose='1';modal.classList.remove('show');modal.setAttribute('aria-hidden','true');}
      try{window.closeProfileWindow();}catch(e){}
      rgShowHome();
      try{await window.loadProfile();}catch(e){}
      showNotice(mode==='organizer'?'📣 Режим организатора включён':'🎁 Режим участника включён');
    }catch(e){showNotice(e.message||'Не удалось сохранить режим');}
    finally{buttons.forEach(b=>b.disabled=false);}
  };
  window.rgOpenOrganizerSection=function(kind,button){
    if(window.RG_APP_MODE!=='organizer')return window.rgOpenModeChooser(true);
    document.querySelectorAll('.nav button').forEach(b=>b.classList.remove('active'));if(button)button.classList.add('active');
    if(kind==='channels')return window.openMyChannels();
    return window.loadMySection('giveaways');
  };

  window.openLegalDocument=function(url,title='Документ RandGoRus'){
    const modal=document.getElementById('legalWindow'),frame=document.getElementById('legalWindowFrame'),heading=document.getElementById('legalWindowTitle'),desc=document.getElementById('legalWindowDescription');
    if(!modal||!frame||!heading)return false;
    const safe=String(url||'');
    if(!safe.startsWith('/legal/'))return false;
    const descriptions={
      '/legal/':'Все официальные документы RandGoRus в одном окне.',
      '/legal/agreement.html':'Условия использования сервиса RandGoRus.',
      '/legal/privacy.html':'Какие данные обрабатываются, зачем они нужны и как запросить удаление.',
      '/legal/giveaway-rules.html':'Общие правила участия, проведения розыгрышей и определения победителей.',
      '/legal/organizer-terms.html':'Обязанности организатора и требования к созданию розыгрышей.'
    };
    heading.textContent=String(title||'Документ RandGoRus');
    if(desc)desc.textContent=descriptions[safe]||'Официальный документ RandGoRus.';
    frame.src=safe;
    modal.classList.add('show');
    return false;
  };
  window.closeLegalWindow=function(){
    const modal=document.getElementById('legalWindow'),frame=document.getElementById('legalWindowFrame');
    if(modal)modal.classList.remove('show');
    if(frame)frame.src='about:blank';
  };
  window.openPromotions=function(){
    const box=window.openProfileWindow('🎁 Акции','promotions');if(!box)return;
    box.innerHTML='<p class="profile-empty-message">Здесь собраны специальные акции RandGoRus.</p><div class="profile-window-links">'+
      '<button type="button" onclick="rgOpenPrizeGrowth()">💰 <b>Приз растёт</b><br><small>Предварительный расчёт · акция не запущена</small></button>'+
      '<button type="button" onclick="rgOpenOrganizerReferral()">🤝 <b>Приведи организатора</b><br><small>Условия и статус приглашений</small></button>'+
      '<button type="button" onclick="rgOpenOrganizerRanking()">🥇 <b>Топ-организатор полугодия</b><br><small>Предварительный рейтинг</small></button>'+
      '</div>';
  };
  window.openHotContest=async function(){
    try{
      const r=await fetch('/api/giveaways?sort=new&limit=100&offset=0',{cache:'no-store'}),rows=await r.json();
      if(!r.ok||!Array.isArray(rows))throw Error(rows?.error||'Не удалось открыть акцию');
      const hot=rows.find(g=>g&&g.is_hot_day);
      if(!hot)return showNotice('Акция отключена.');
      closeProfileWindow();
      await openContestPage(Number(hot.id));
    }catch(e){showNotice(e.message||'Не удалось открыть горячий розыгрыш');}
  };
  window.openFeedback=async function(){
    const box=window.openProfileWindow('💬 Обратная связь','feedback');if(!box)return;
    if(!(await auth())){box.innerHTML='<p class="profile-empty-message">Откройте приложение через MAX.</p>';return;}
    box.innerHTML='<div class="profile-window-edit"><label>Тема<select id="rgFeedbackCategory"><option value="question">❓ Вопрос</option><option value="idea">💡 Предложение</option><option value="bug">🐞 Ошибка</option><option value="other">💬 Другое</option></select></label><label>Сообщение<textarea id="rgFeedbackMessage" maxlength="2000" rows="5" placeholder="Напишите сообщение для RandGoRus"></textarea></label><button type="button" class="create-btn" onclick="submitFeedback()">📨 ОТПРАВИТЬ</button></div><div id="rgFeedbackHistory"><p class="profile-empty-message">Загрузка обращений…</p></div>';
    await loadFeedbackHistory();
  };
  window.loadFeedbackHistory=async function(){
    const target=document.getElementById('rgFeedbackHistory');if(!target)return;
    try{
      const r=await fetch('/api/feedback/mine',{cache:'no-store'}),rows=await r.json();
      if(!r.ok)throw Error(rows.error||'Не удалось загрузить обращения');
      const labels={question:'❓ Вопрос',idea:'💡 Предложение',bug:'🐞 Ошибка',other:'💬 Другое'};
      if(!rows.length){target.innerHTML='<p class="profile-empty-message">У вас пока нет обращений.</p>';return;}
      target.innerHTML='<h3 style="margin:16px 0 8px">Мои обращения</h3>'+rows.map(x=>'<div class="admin-item"><b>'+esc(labels[x.category]||labels.other)+'</b><p>'+esc(x.message||'')+'</p><small>'+esc(x.created_at||'')+' · '+(x.status==='answered'?'✅ Есть ответ':x.status==='closed'?'Закрыто':'⏳ На рассмотрении')+'</small>'+(x.admin_reply?'<div style="margin-top:8px;padding:9px;border:1px solid rgba(212,175,55,.28);border-radius:9px"><b>Ответ RandGoRus</b><p>'+esc(x.admin_reply)+'</p></div>':'')+'</div>').join('');
    }catch(e){target.innerHTML='<p class="profile-empty-message">'+esc(e.message||'Ошибка')+'</p>';}
  };
  window.submitFeedback=async function(){
    const category=String(document.getElementById('rgFeedbackCategory')?.value||'other');
    const message=String(document.getElementById('rgFeedbackMessage')?.value||'').trim();
    if(message.length<5)return showNotice('Напишите сообщение подробнее');
    try{
      const r=await fetch('/api/feedback',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({category,message})}),d=await r.json();
      if(!r.ok)throw Error(d.error||'Не удалось отправить сообщение');
      const input=document.getElementById('rgFeedbackMessage');if(input)input.value='';
      showNotice('Сообщение отправлено ✓');
      await loadFeedbackHistory();
    }catch(e){showNotice(e.message||'Ошибка отправки');}
  };
  window.openProfileDocuments=function(){
    const box=window.openProfileWindow('📄 Документы','documents');if(!box)return;
    box.innerHTML='<div class="profile-window-links">'+
      '<button type="button" onclick="openLegalDocument(\'/legal/agreement.html\',\'Пользовательское соглашение\')">📄 Пользовательское соглашение</button>'+
      '<button type="button" onclick="openLegalDocument(\'/legal/privacy.html\',\'Политика персональных данных\')">🔐 Политика персональных данных</button>'+
      '<button type="button" onclick="openLegalDocument(\'/legal/giveaway-rules.html\',\'Общие правила розыгрышей\')">🎁 Общие правила розыгрышей</button>'+
      '<button type="button" onclick="openLegalDocument(\'/legal/organizer-terms.html\',\'Условия для организаторов\')">👤 Условия для организаторов</button>'+
      '</div>';
  };
  window.openProfileEditWindow=function(){
    const box=window.openProfileWindow('✏️ Редактировать профиль','edit');if(!box)return;
    const name=String(document.getElementById('pname')?.value||'');
    const url=String(document.getElementById('purl')?.value||'');
    box.innerHTML='<div class="profile-window-edit"><label>Имя<input id="rgProfileEditName" maxlength="120" value="'+esc(name)+'" placeholder="Имя"></label><label>Ссылка на профиль MAX<input id="rgProfileEditUrl" maxlength="500" value="'+esc(url)+'" placeholder="Ссылка на профиль MAX"></label><button type="button" class="create-btn" onclick="saveProfileWindow()">💾 СОХРАНИТЬ ПРОФИЛЬ</button></div>';
  };
  window.saveProfileWindow=async function(){
    if(!(await auth()))return showNotice('Откройте приложение через MAX');
    const body={first_name:String(document.getElementById('rgProfileEditName')?.value||'').trim(),max_profile_url:String(document.getElementById('rgProfileEditUrl')?.value||'').trim()};
    try{
      const r=await fetch('/api/profile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),d=await r.json();
      if(!r.ok)throw Error(d.error||'Не удалось сохранить профиль');
      const n=document.getElementById('pname'),u=document.getElementById('purl');if(n)n.value=body.first_name;if(u)u.value=body.max_profile_url;
      await loadProfile();closeProfileWindow();showNotice('Профиль сохранён ✓');
    }catch(e){showNotice(e.message||'Ошибка сохранения');}
  };

  window.openDataDeletionRequest=async function(){
    const box=window.openProfileWindow('🗑️ Удалить аккаунт и данные','deletion');if(!box)return;
    if(!(await auth())){box.innerHTML='<p class="profile-empty-message">Откройте приложение через MAX.</p>';return;}
    try{
      const r=await fetch('/api/me/data-deletion-request',{cache:'no-store'}),d=await r.json();
      if(!r.ok)throw Error(d.error||'Не удалось проверить запрос');
      if(d.status==='pending'){
        box.innerHTML='<div class="rg-deletion-box"><div class="rg-deletion-ok">✅ Запрос уже принят</div><p>Запрос на удаление аккаунта и прекращение обработки данных зарегистрирован.</p><p>Мы обработаем его в срок, предусмотренный законом. Если для отдельных записей есть законное основание хранения, они будут сохранены только на необходимый срок, а остальные данные будут удалены или обезличены.</p><small>Дата запроса: '+esc(d.requested_at||'—')+'</small></div>';
        return;
      }
      box.innerHTML='<div class="rg-deletion-box"><p><b>Что произойдёт?</b></p><p>Вы отправите бесплатный запрос на удаление аккаунта RandGoRus и прекращение обработки ваших персональных данных.</p><p>Данные, которые больше не нужны для работы сервиса или выполнения требований закона, будут удалены или обезличены. Записи, которые оператор обязан хранить по закону или для разрешения спора, могут храниться только необходимый срок.</p><label class="rg-deletion-confirm"><input id="rgDeletionConfirm" type="checkbox" onchange="document.getElementById(\'rgDeletionSubmit\').disabled=!this.checked"><span>Я понимаю, что после обработки запроса доступ к моим данным и аккаунту RandGoRus может быть прекращён.</span></label><button id="rgDeletionSubmit" type="button" class="create-btn" disabled onclick="submitDataDeletionRequest()">🗑️ ОТПРАВИТЬ ЗАПРОС</button><p class="field-note">Также запрос можно направить через e-mail, указанный в Политике персональных данных.</p></div>';
    }catch(e){box.innerHTML='<p class="profile-empty-message">'+esc(e.message||'Ошибка')+'</p>';}
  };

  window.submitDataDeletionRequest=async function(){
    const check=document.getElementById('rgDeletionConfirm'),btn=document.getElementById('rgDeletionSubmit');
    if(!check?.checked)return;
    const old=btn?.textContent||'🗑️ ОТПРАВИТЬ ЗАПРОС';
    try{
      if(btn){btn.disabled=true;btn.textContent='⏳ ОТПРАВЛЯЮ…';}
      const r=await fetch('/api/me/data-deletion-request',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',cache:'no-store'}),d=await r.json();
      if(!r.ok)throw Error(d.error||'Не удалось отправить запрос');
      const box=document.getElementById('profileWindowContent');
      if(box)box.innerHTML='<div class="rg-deletion-box"><div class="rg-deletion-ok">✅ Запрос принят</div><p>Запрос зарегистрирован. После его обработки ненужные персональные данные будут удалены или обезличены.</p><p>Если закон требует сохранить отдельные записи, они будут храниться только в необходимом объёме и на необходимый срок.</p><small>Дата запроса: '+esc(d.requested_at||'—')+'</small></div>';
      showNotice('Запрос на удаление данных принят ✓');
    }catch(e){if(btn){btn.disabled=false;btn.textContent=old;}showNotice(e.message||'Не удалось отправить запрос');}
  };
  let rgCreateRequestKey='';
  let rgCreateBusy=false;
  function rgNewCreateRequestKey(){
    if(globalThis.crypto?.randomUUID)return globalThis.crypto.randomUUID().toLowerCase();
    const b=new Uint8Array(16);globalThis.crypto.getRandomValues(b);b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
    const h=[...b].map(x=>x.toString(16).padStart(2,'0')).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
  }
  function rgEnsureCreateRequestKey(){if(!rgCreateRequestKey)rgCreateRequestKey=rgNewCreateRequestKey();return rgCreateRequestKey;}
  window.rgInvalidateCreateRequestKey=()=>{rgCreateRequestKey='';};
  document.addEventListener('DOMContentLoaded',()=>{
    const createView=document.getElementById('createView');
    if(createView){
      createView.addEventListener('input',()=>window.rgInvalidateCreateRequestKey());
      createView.addEventListener('change',()=>window.rgInvalidateCreateRequestKey());
    }
  });

  window.loadProfile=async function(){
    if(!(await auth())){document.getElementById('profileName').textContent='Пользователь';return;}
    try{
      const [mr,pr]=await Promise.all([fetch('/api/me',{cache:'no-store'}),fetch('/api/profile',{cache:'no-store'})]);
      const d=await mr.json(),p=await pr.json();if(!mr.ok)throw Error(d.error||'Ошибка');if(!pr.ok)throw Error(p.error||'Ошибка');
      const name=p.first_name||'Пользователь',mode=String(p.app_mode||'').toLowerCase();
      document.getElementById('profileName').textContent=name;
      const avatar=document.getElementById('profileAvatar');
      const avatarUrl=String(p.avatar_url||'').trim();
      const fallbackAvatar=name.trim()?name.trim().charAt(0).toUpperCase():'👤';
      if(avatar){
        avatar.textContent='';
        avatar.classList.remove('has-photo');
        if(/^https:\/\//i.test(avatarUrl)){
          const img=document.createElement('img');
          img.src=avatarUrl;
          img.alt='Аватар профиля';
          img.loading='lazy';
          img.referrerPolicy='no-referrer';
          img.onerror=function(){avatar.classList.remove('has-photo');avatar.textContent=fallbackAvatar;};
          avatar.classList.add('has-photo');
          avatar.appendChild(img);
        }else{
          avatar.textContent=fallbackAvatar;
        }
      }
      if(rgModeValid(mode)){
        window.rgApplyUserMode(mode);
        document.getElementById('profileStats').innerHTML=mode==='organizer'
          ?'<div><b>'+Number(d.giveaways_count||0)+'</b><small>📋 Розыгрыши</small></div><div><b>'+Number(d.organizer_active_count||0)+'</b><small>🟢 Активные</small></div><div><b>'+Number(d.organizer_participants_count||0)+'</b><small>👥 Участники</small></div>'
          :'<div><b>'+Number(d.participations_count||0)+'</b><small>🎁 Участия</small></div><div><b>'+Number(d.wins_count||0)+'</b><small>🏆 Победы</small></div>';
      }else{
        document.querySelectorAll('[data-rg-role],[data-rg-nav-role]').forEach(el=>{el.style.display='none';});
        setTimeout(()=>window.rgOpenModeChooser(false),0);
        document.getElementById('profileStats').innerHTML='<div><b>'+Number(d.participations_count||0)+'</b><small>🎁 Участия</small></div><div><b>'+Number(d.giveaways_count||0)+'</b><small>📋 Розыгрыши</small></div>';
      }
      document.getElementById('pname').value=p.first_name||'';document.getElementById('purl').value=p.max_profile_url||'';
    }catch(e){document.getElementById('profileName').textContent='Профиль';}
  };

  function rgParticipationCardHtml(g){
    const st=String(g.status||''),photo=g.image_url?'<img src="'+esc(g.image_url)+'" alt="'+esc(g.title||'Розыгрыш')+'">':'<div class="participation-no-photo">🎁</div>',end=[g.end_date,g.end_time].filter(Boolean).join(' ');
    return '<article class="participation-card" onclick="openContestPage('+Number(g.id)+')">'+photo+'<div class="participation-card-body"><div class="participation-card-top"><span class="participation-status '+esc(st)+'">'+esc(statusText(st))+'</span></div><h3>'+esc(g.title||'Без названия')+'</h3><p class="participation-prize">🎁 '+esc(g.prize||'Приз не указан')+'</p><div class="participation-meta"><span>👥 '+Number(g.participants||0)+' участников</span>'+(end?'<span>📅 '+esc(end)+'</span>':'')+'</div><p>🎟 Номерков: '+Number(g.total_tickets??1)+' (бонусных: '+Number(g.bonus_tickets??0)+')</p>'+(g.referral_available?'<button type="button" class="secondary" onclick="event.stopPropagation();rgBonusInvite('+Number(g.id)+')">ПРИГЛАСИТЬ ДРУГА</button>':'')+(g.active_available?'<button type="button" class="secondary" onclick="event.stopPropagation();rgClaimActive('+Number(g.id)+')">ПРОВЕРИТЬ БОНУС</button>':'')+'<button type="button" class="participation-open">ОТКРЫТЬ РОЗЫГРЫШ</button></div></article>';
  }

  async function rgFetchMyRows(kind,offset=0,limit=24){
    const r=await fetch('/api/me/'+encodeURIComponent(kind)+'?limit='+Number(limit)+'&offset='+Number(offset),{cache:'no-store'}),rows=await r.json();
    if(!r.ok)throw Error(rows.error||'Ошибка');
    return {rows:Array.isArray(rows)?rows:[],hasMore:r.headers.get('X-RandGoRus-Has-More')==='1',nextOffset:Number(r.headers.get('X-RandGoRus-Next-Offset')||0)};
  }

  window.loadParticipationsCards=async function(){
    const box=document.getElementById('participationsData');if(!box)return;
    if(!(await auth())){box.textContent='Откройте приложение через бота MAX.';return;}
    box.innerHTML='<div class="participations-loading"></div>';
    try{
      const page=await rgFetchMyRows('participations',0,48),rows=page.rows;
      if(!rows.length){box.innerHTML='<div class="participations-empty">🎁 Пока нет участий.</div>';return;}
      box.innerHTML='<div class="participations-grid">'+rows.map(rgParticipationCardHtml).join('')+'</div>'+(page.hasMore?'<button id="rgMoreParticipations" type="button" class="create-btn secondary" onclick="loadMoreParticipationsCards('+page.nextOffset+')">ПОКАЗАТЬ ЕЩЁ</button>':'');
    }catch(e){box.innerHTML='<div class="participations-empty">'+esc(e.message||'Не удалось показать участия')+'</div>';}
  };

  window.loadMoreParticipationsCards=async function(offset){
    const box=document.getElementById('participationsData'),grid=box?.querySelector('.participations-grid'),btn=document.getElementById('rgMoreParticipations');if(!box||!grid)return;
    if(btn){btn.disabled=true;btn.textContent='…';}
    try{const page=await rgFetchMyRows('participations',Number(offset)||0,48);grid.insertAdjacentHTML('beforeend',page.rows.map(rgParticipationCardHtml).join(''));if(btn)btn.remove();if(page.hasMore)box.insertAdjacentHTML('beforeend','<button id="rgMoreParticipations" type="button" class="create-btn secondary" onclick="loadMoreParticipationsCards('+page.nextOffset+')">ПОКАЗАТЬ ЕЩЁ</button>');}catch(e){if(btn){btn.disabled=false;btn.textContent='ПОКАЗАТЬ ЕЩЁ';}showNotice(e.message||'Ошибка получения данных');}
  };

  function rgMySectionRowHtml(kind,g){
    const done=g.status==='finished'||g.status==='completed';
    const draw=(kind==='giveaways'&&g.can_draw)?'<button type="button" class="create-btn" style="margin-top:7px" onclick="event.stopPropagation();runManualDraw('+Number(g.id)+')">🏆 ВЫБРАТЬ ПОБЕДИТЕЛЕЙ</button>':'';
    const edit=(kind==='giveaways'&&!done&&Number(g.participants||0)===0)?'<button type="button" class="secondary" style="margin-top:7px" onclick="event.stopPropagation();editMyGiveaway('+Number(g.id)+')">✏️ РЕДАКТИРОВАТЬ</button>':'';
    return '<div class="profile-contest-item" role="button" tabindex="0" onclick="show('+Number(g.id)+')"><b>🎁 '+esc(g.title||'Без названия')+'</b><span>🎁 Приз: '+esc(g.prize||'—')+'</span><span>👥 Участников: '+Number(g.participants||0)+'</span><span>📌 Статус: '+esc(statusText(g.status))+'</span>'+(kind==='participations'?'<span>🎟 Номерков: '+Number(g.total_tickets??1)+' (бонусных: '+Number(g.bonus_tickets??0)+')</span>':'')+edit+draw+'</div>';
  }

  window.loadMySection=async function(kind){
    const modal=document.getElementById('profileWindow');
    let box=profileTarget();
    if(!modal?.classList.contains('show'))box=window.openProfileWindow(profileSectionTitle(kind),kind);
    else{const heading=document.getElementById('profileWindowTitle');if(heading)heading.textContent=profileSectionTitle(kind);box.dataset.section=kind;box.innerHTML='<p class="profile-empty-message">Загрузка…</p>';}
    if(!box)return;
    if(!(await auth())){box.innerHTML='<p class="profile-empty-message">Откройте приложение через бота MAX.</p>';return;}
    try{
      const page=await rgFetchMyRows(kind,0,24);if(box.dataset.section!==kind)return;
      if(!page.rows.length){box.innerHTML='<p class="profile-empty-message">Пока ничего нет.</p>';return;}
      box.innerHTML='<div id="rgMySectionRows">'+page.rows.map(g=>rgMySectionRowHtml(kind,g)).join('')+'</div>'+(page.hasMore?'<button id="rgMoreMySection" type="button" class="create-btn secondary" onclick="loadMoreMySection(\''+esc(kind)+'\','+page.nextOffset+')">ПОКАЗАТЬ ЕЩЁ</button>':'');
    }catch(e){box.innerHTML='<p class="profile-empty-message">'+esc(e.message||'Ошибка получения данных')+'</p>';}
  };

  window.loadMoreMySection=async function(kind,offset){
    const box=profileTarget(),rowsBox=document.getElementById('rgMySectionRows'),btn=document.getElementById('rgMoreMySection');if(!box||!rowsBox||box.dataset.section!==kind)return;
    if(btn){btn.disabled=true;btn.textContent='…';}
    try{const page=await rgFetchMyRows(kind,Number(offset)||0,24);if(box.dataset.section!==kind)return;rowsBox.insertAdjacentHTML('beforeend',page.rows.map(g=>rgMySectionRowHtml(kind,g)).join(''));if(btn)btn.remove();if(page.hasMore)box.insertAdjacentHTML('beforeend','<button id="rgMoreMySection" type="button" class="create-btn secondary" onclick="loadMoreMySection(\''+esc(kind)+'\','+page.nextOffset+')">ПОКАЗАТЬ ЕЩЁ</button>');}catch(e){if(btn){btn.disabled=false;btn.textContent='ПОКАЗАТЬ ЕЩЁ';}showNotice(e.message||'Ошибка получения данных');}
  };

  window.editMyGiveaway=async function(id){
    if(!(await auth()))return showNotice('Откройте приложение через MAX');
    const modal=document.getElementById('modal'),box=document.getElementById('modalContent');if(!modal||!box)return;
    box.innerHTML='<p></p>';modal.classList.add('show');
    try{
      const [gr,channels]=await Promise.all([fetch('/api/giveaways/'+Number(id),{cache:'no-store'}),loadChannelOptions()]);
      const g=await gr.json();if(!gr.ok)throw Error(g.error||'Не удалось открыть розыгрыш');
      const done=g.status==='finished'||g.status==='completed';if(done)throw Error('Завершённый розыгрыш редактировать нельзя');
      const deliveryValues=['Доставка','Личная встреча','Электронный приз'];
      const currentDelivery=String(g.delivery_type||'');
      const deliveryOptions=(currentDelivery&&!deliveryValues.includes(currentDelivery)?'<option selected value="'+esc(currentDelivery)+'">'+esc(currentDelivery)+'</option>':'')+deliveryValues.map(x=>'<option value="'+esc(x)+'"'+(x===currentDelivery?' selected':'')+'>'+esc(x)+'</option>').join('');
      const channelOptions=(channels||[]).map(ch=>'<option value="'+esc(ch.link||'')+'">'+esc(ch.title||'Канал')+'</option>').join('');
      const moderationNote=(g.status==='active'||g.status==='rejected')?'<p class="my-edit-warning">⚠️ После сохранения розыгрыш будет отправлен на повторную модерацию.</p>':'';
      box.innerHTML='<h2>✏️ Редактировать розыгрыш</h2>'+moderationNote+'<div class="my-giveaway-edit">'+
        '<label>Название<input id="myEditTitle" maxlength="200" value="'+esc(g.title||'')+'"></label>'+
        '<label>Приз<input id="myEditPrize" maxlength="300" value="'+esc(g.prize||'')+'"></label>'+
        '<label>Условия<textarea id="myEditDescription" maxlength="4000">'+esc(g.description||'')+'</textarea></label>'+
        '<label>Обязательный канал<input id="myEditChannel" list="myEditChannelList" value="'+esc(g.channel_url||'')+'"><datalist id="myEditChannelList">'+channelOptions+'</datalist></label>'+
        '<label>Дата окончания<input id="myEditDate" type="date" value="'+esc(g.end_date||'')+'"></label>'+
        '<label>Время окончания<input id="myEditTime" type="time" value="'+esc(g.end_time||'')+'"></label>'+
        '<p class="field-note">🕒 Время окончания указывается по МСК</p>'+
        '<label>Победителей<input id="myEditWinners" type="number" min="1" max="100" value="'+Number(g.winners_count||1)+'"></label>'+
        '<label>Получение<select id="myEditDelivery">'+deliveryOptions+'</select></label>'+
        '<label>Выбор победителя<select id="myEditWinnerMode"><option value="auto"'+(g.winner_mode!=='manual'?' selected':'')+'>🤖 Автоматически</option><option value="manual"'+(g.winner_mode==='manual'?' selected':'')+'>👤 Вручную</option></select></label>'+
        '<button type="button" class="create-btn" onclick="saveMyGiveawayEdit('+Number(id)+')">💾 СОХРАНИТЬ</button></div>';
    }catch(e){box.innerHTML='<p>'+esc(e.message||'Ошибка')+'</p>';}
  };

  window.saveMyGiveawayEdit=async function(id){
    if(!(await auth()))return showNotice('Откройте приложение через MAX');
    const body={
      title:document.getElementById('myEditTitle')?.value?.trim()||'',
      prize:document.getElementById('myEditPrize')?.value?.trim()||'',
      description:document.getElementById('myEditDescription')?.value?.trim()||'',
      channel_url:document.getElementById('myEditChannel')?.value?.trim()||'',
      end_date:document.getElementById('myEditDate')?.value||'',
      end_time:document.getElementById('myEditTime')?.value||'',
      winners_count:Number(document.getElementById('myEditWinners')?.value||0),
      delivery_type:document.getElementById('myEditDelivery')?.value||'',
      winner_mode:document.getElementById('myEditWinnerMode')?.value||'auto'
    };
    if(!body.title||!body.prize||!body.description||!body.channel_url||!body.end_date||!body.end_time)return showNotice('Заполните все обязательные поля');
    if(!Number.isInteger(body.winners_count)||body.winners_count<1||body.winners_count>100)return showNotice('Количество победителей: от 1 до 100');
    try{
      const r=await fetch('/api/giveaways/'+Number(id),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),d=await r.json();
      if(!r.ok)throw Error(d.error||'Не удалось сохранить розыгрыш');
      closeModal();
      const list=document.getElementById('myList');if(list){list.dataset.section='';await loadMySection('giveaways');}
      await loadProfile();if(typeof loadCatalog==='function')loadCatalog();
      showNotice(d.remoderation?'✅ Сохранено и отправлено на модерацию':'✅ Розыгрыш сохранён');
    }catch(e){showNotice(e.message||'Ошибка сохранения');}
  };

  window.runManualDraw=async function(id){
    if(!(await auth()))return showNotice('Откройте приложение через MAX');
    if(!confirm('Провести жеребьёвку сейчас? Действие завершит розыгрыш.'))return;
    try{const r=await fetch('/api/giveaways/'+Number(id)+'/draw',{method:'POST'}),d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка');showNotice('🏆 Жеребьёвка проведена. Победителей: '+Number(d.winners?.length||0));await loadMySection('giveaways');await loadProfile();if(typeof loadCatalog==='function')loadCatalog();}catch(e){showNotice(e.message||'Не удалось провести жеребьёвку');}
  };

  window.saveProfile=async function(e){
    if(e)e.preventDefault();if(!(await auth()))return showNotice('Откройте приложение через MAX');
    const body={first_name:document.getElementById('pname')?.value?.trim()||'',max_profile_url:document.getElementById('purl')?.value?.trim()||''};
    try{const r=await fetch('/api/profile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),d=await r.json();if(!r.ok)throw Error(d.error||'Не удалось сохранить профиль');await loadProfile();const edit=document.getElementById('profileEdit');if(edit)edit.style.display='none';showNotice('Профиль сохранён ✓');}catch(err){showNotice(err.message||'Ошибка сохранения');}
  };

  let extraCreateRows=[],extraCreateSelected=new Map(),extraCreateLimit=0,extraCreatePrice=null,extraCreateGeneration=0,extraCreateReady=false;
  function paintExtraCreate(){
    const wrap=document.getElementById('rgCreateChannelWrap');if(!wrap)return;
    let box=document.getElementById('rgCreateExtraChannels');
    if(!box){box=document.createElement('div');box.id='rgCreateExtraChannels';box.className='admin-item';wrap.append(box);}
    box.replaceChildren();
    const add=(t,tag='p')=>{const n=document.createElement(tag);n.textContent=t;box.append(n);return n;};
    add('Дополнительные каналы MAX','b');
    add('Основной канал — бесплатно. Дополнительные условия сохраняются как черновик, без оплаты и публикации.','small');
    if(!extraCreateReady){add('Проверяем тестовый лимит…','small');return;}
    const main=String(document.getElementById('cchannel')?.value||'');
    const options=extraCreateRows.filter(r=>r.link!==main);
    const total=add('','small');
    const repaintTotal=()=>{const clear=box.querySelector('[data-extra-clear]');if(clear)clear.disabled=!extraCreateSelected.size;total.textContent='Выбрано '+extraCreateSelected.size+' из '+extraCreateLimit+(extraCreatePrice==null?' · цена не назначена':' · '+(extraCreatePrice*extraCreateSelected.size/100).toLocaleString('ru-RU')+' ₽ (без списания)');};
    for(const row of options){
      const label=add('','label');label.style.cssText='display:flex;align-items:center;gap:8px;white-space:normal';
      const input=document.createElement('input');input.type='checkbox';input.style.cssText='width:20px!important;height:20px!important;flex:0 0 20px;margin:0!important';input.value=String(row.chat_id);input.checked=extraCreateSelected.has(row.chat_id);input.disabled=!extraCreateLimit&&!input.checked;
      const name=document.createElement('span');name.textContent=row.title||row.link;label.append(input,name);
      input.onchange=()=>{if(input.checked&&extraCreateSelected.size>=extraCreateLimit){input.checked=false;showNotice('Лимит дополнительных каналов исчерпан');return;}if(input.checked)extraCreateSelected.set(row.chat_id,row);else extraCreateSelected.delete(row.chat_id);window.rgInvalidateCreateRequestKey();repaintTotal();};
    }
    const stale=[...extraCreateSelected.values()].filter(r=>!options.some(x=>x.chat_id===r.chat_id&&x.link===r.link));
    if(stale.length)add('Выбранный канал изменился или совпадает с основным. Очистите выбор и выберите каналы заново.','small');
    if(!extraCreateLimit)add('Тестовый лимит выдаёт владелец сервиса.','small');
    if(!options.length)add('Нет других подключённых каналов.','small');
    {const clear=add('Очистить дополнительные каналы','button');clear.type='button';clear.dataset.extraClear='1';clear.className='secondary';clear.onclick=()=>{extraCreateSelected.clear();window.rgInvalidateCreateRequestKey();paintExtraCreate();};}
    repaintTotal();
  }
  window.rgExtraCreatePreview=()=>[...extraCreateSelected.values()].map(r=>r.title||r.link);
  window.rgExtraCreatePayload=()=>{
    if(!extraCreateSelected.size)return {};
    const main=document.getElementById('cchannel')?.value;
    if(!extraCreateReady||extraCreateSelected.size>extraCreateLimit||[...extraCreateSelected.values()].some(r=>r.link===main||!extraCreateRows.some(x=>x.chat_id===r.chat_id&&x.link===r.link)))throw Error('Проверьте выбранные дополнительные каналы и тестовый лимит');
    if(!confirm('Сохранить заявку с дополнительными каналами как черновик? Публикация пока заблокирована. Оплата не списывается.'))throw Error('Отправка отменена');
    return {extra_channel_ids:[...extraCreateSelected.keys()],extra_channels_draft_confirmed:true};
  };
  async function loadExtraCreate(rows){
    extraCreateRows=rows.filter(r=>Number.isSafeInteger(r.chat_id)&&r.chat_id!==0&&r.link);
    const g=++extraCreateGeneration;extraCreateReady=false;paintExtraCreate();
    try{const r=await fetch('/api/organizer/extra-channel-drafts',{cache:'no-store'});const d=await r.json();if(g!==extraCreateGeneration)return;extraCreateLimit=r.ok?Number(d.create_slot_limit||0):0;extraCreatePrice=r.ok?d.price_kopecks:null;}
    catch{if(g!==extraCreateGeneration)return;extraCreateLimit=0;extraCreatePrice=null;}
    if(g===extraCreateGeneration){extraCreateReady=true;paintExtraCreate();}
  }

  window.rgChooseCreateChannel=function(link){
    const input=document.getElementById('cchannel');
    if(input)input.value=String(link||'');
    document.querySelectorAll('.create-channel-option').forEach(btn=>{
      const active=String(btn.dataset.link||'')===String(link||'');
      btn.classList.toggle('selected',active);
      const mark=btn.querySelector('.create-channel-selected');
      if(mark)mark.textContent=active?'✅ Выбран':'Нажмите, чтобы выбрать';
    });
    window.rgInvalidateCreateRequestKey();
    paintExtraCreate();
  };

  function rgRenderCreateChannelList(rows){
    const valid=Array.isArray(rows)?rows.filter(ch=>String(ch?.link||'').trim()):[];
    const old=document.getElementById('cchannel');
    const current=String(old?.value||'').trim();
    let wrap=document.getElementById('rgCreateChannelWrap');
    if(!wrap){
      wrap=document.createElement('div');
      wrap.id='rgCreateChannelWrap';
      wrap.className='create-channel-wrap';
      if(old)old.replaceWith(wrap);
    }
    const selected=(current&&valid.some(ch=>String(ch.link)===current))?current:(valid[0]?.link||'');
    const cards=valid.map(ch=>{
      const link=String(ch.link||'');
      const active=link===selected;
      return '<button type="button" class="create-channel-option '+(active?'selected':'')+'" data-link="'+esc(link)+'"><b>📢 '+esc(ch.title||'Канал')+'</b><small>'+esc(link)+'</small><span class="create-channel-selected">'+(active?'✅ Выбран':'Нажмите, чтобы выбрать')+'</span></button>';
    }).join('');
    wrap.innerHTML='<input id="cchannel" type="hidden" value="'+esc(selected)+'">'+
      '<div class="create-channel-list">'+(cards||'<div class="create-channel-empty"><b>📢 Нет подключённых каналов</b><small>Сначала подключите канал в разделе «Мои каналы», потом обновите список.</small></div>')+'</div>'+ 
      '<div class="create-channel-actions"><button type="button" class="secondary" onclick="openChannelConnect()">＋ Подключить канал</button><button type="button" class="secondary" onclick="loadChannelOptions()">🔄 Обновить список</button></div>';
    wrap.querySelectorAll('.create-channel-option').forEach(btn=>btn.addEventListener('click',()=>window.rgChooseCreateChannel(btn.dataset.link||'')));
  }

  async function loadChannelOptions(){
    if(!(await auth()))return[];
    try{
      const r=await fetch('/api/channels',{cache:'no-store'}),rows=await r.json();if(!r.ok)throw Error(rows.error||'Ошибка');
      rgRenderCreateChannelList(rows);
      void loadExtraCreate(rows);
      return rows;
    }catch{return[];}
  }
  window.loadChannelOptions=loadChannelOptions;

  window.createGiveaway=async function(){
    const submit=document.querySelector('#createView button[onclick="createGiveaway()"]');
    const previousText=submit?.textContent||'';
    try{
      if(rgCreateBusy)return showNotice('Розыгрыш уже отправляется…');
      if(!(await auth()))return showNotice('Откройте приложение через бота RandGoRus');
      if(window.cropPhotoBusy)return showNotice('Фото ещё обрабатывается. Подождите несколько секунд');
      const get=id=>document.getElementById(id);
      const title=String(get('ctitle')?.value||'').trim();
      const prize=String(get('cprize')?.value||'').trim();
      const description=String(get('cdesc')?.value||'').trim();
      const channel=String(get('cchannel')?.value||'').trim();
      const delivery=String(get('cdelivery')?.value||'').trim();
      const date=String(get('cdate')?.value||'').trim();
      const time=String(get('ctime')?.value||'').trim();
      const winners=Number(get('cwinners')?.value||0);
      const image=String(window.cropData||'').trim();
      if(!title)return showNotice('Укажите название розыгрыша');
      if(!prize)return showNotice('Укажите приз');
      if(!image)return showNotice('Добавьте и обрежьте фотографию приза');
      if(!description)return showNotice('Заполните описание и условия');
      if(!channel)return showNotice('Выберите обязательный канал');
      if(!delivery)return showNotice('Укажите способ получения приза');
      if(!date||!time)return showNotice('Укажите дату и время окончания');
      if(!Number.isInteger(winners)||winners<1||winners>100)return showNotice('Количество победителей: от 1 до 100');
      const createKey=rgEnsureCreateRequestKey();
      const body={...window.rgExtraCreatePayload(),title,prize,description,delivery_type:delivery,channel_url:channel,end_date:date,end_time:time,winners_count:winners,image_url:image,create_request_key:createKey,winner_mode:document.querySelector('input[name="winnerMode"]:checked')?.value||'auto',timezone_offset:180};
      rgCreateBusy=true;
      if(submit){submit.disabled=true;submit.textContent='⏳ ОТПРАВЛЯЮ…';}
      const r=await fetch('/api/giveaways',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const d=await r.json().catch(()=>({}));
      if(!r.ok)throw Error(d.error||'Не удалось отправить розыгрыш');
      showNotice(d.idempotent?'✅ Этот розыгрыш уже был отправлен':'🎉 Розыгрыш отправлен на модерацию!');
      if(typeof loadCatalog==='function')loadCatalog();
    }catch(e){
      console.error('createGiveaway:',e);
      showNotice(e.message||'Ошибка создания розыгрыша');
    }finally{
      rgCreateBusy=false;
      if(submit){submit.disabled=false;submit.textContent=previousText||'🚀 ОТПРАВИТЬ НА МОДЕРАЦИЮ';}
    }
  };

  let rgChannelWatchTimer=null;
  let rgChannelWatchBusy=false;
  let rgChannelWatchStarted=0;
  let rgChannelWatchBaseline=new Map();

  window.rgStopChannelWatch=function(){
    if(rgChannelWatchTimer){clearInterval(rgChannelWatchTimer);rgChannelWatchTimer=null;}
    rgChannelWatchBusy=false;
  };

  function rgChannelOpenHtml(ch){
    const link=String(ch?.link||'').trim();
    if(!/^https:\/\/max\.ru\//i.test(link))return '';
    const safe=esc(link).replace(/'/g,'%27');
    return '<button type="button" class="channel-open-btn" onclick="event.stopPropagation();window.open(\''+safe+'\',\'_blank\')">↗️ Открыть канал</button>';
  }

  function rgChannelCard(cls,title,body,ch){
    const link=String(ch?.link||'').trim();
    const canOpen=/^https:\/\/max\.ru\//i.test(link);
    const safe=esc(link).replace(/'/g,'%27');
    const click=canOpen?' onclick="window.open(\''+safe+'\',\'_blank\')"':'';
    const hint=canOpen?'<small>Нажмите на карточку, чтобы открыть канал.</small>':'';
    return '<div class="channel-check-state '+cls+'"'+click+'><b>'+title+'</b><small>'+body+'</small>'+hint+rgChannelOpenHtml(ch)+'</div>';
  }

  function rgChannelStateText(ch){
    const title=esc(ch.title||'Канал');
    if(ch.status==='connected')return rgChannelCard('connected','✅ '+title,'RandGoRus добавлен и подтверждён администратором. Канал готов для розыгрышей.',ch);
    if(ch.status==='added_not_admin')return rgChannelCard('waiting-admin','🟡 '+title,'Бот уже добавлен. Осталось назначить RandGoRus администратором канала.',ch);
    if(ch.status==='temporary_error')return rgChannelCard('temporary','⚠️ '+title,'MAX временно не ответил на проверку. Повторим автоматически.',ch);
    if(ch.status==='wrong_owner')return rgChannelCard('error','🔴 '+title,'Канал принадлежит другому владельцу и не может быть подключён к этому профилю.',ch);
    if(ch.status==='not_channel')return rgChannelCard('error','🔴 '+title,'RandGoRus найден в группе/чате, но для розыгрышей нужен именно канал MAX.',ch);
    return rgChannelCard('waiting','⏳ '+title,'RandGoRus пока не обнаружен в канале.',ch);
  }

  function rgRenderChannelConnection(data, stopped=false){
    const box=document.getElementById('rgChannelConnectionStatus');if(!box)return;
    const channels=Array.isArray(data?.channels)?data.channels:[];
    if(!channels.length){
      box.innerHTML='<div class="channel-check-state waiting"><b>⏳ Ждём добавления бота…</b><small>Сначала добавьте RandGoRus в канал как участника/пользователя, потом назначьте администратором. Как только MAX пришлёт событие, приложение увидит канал автоматически.</small></div>'+(stopped?'<small class="channel-watch-note">Автопроверка приостановлена. Нажмите «Проверить сейчас», чтобы продолжить.</small>':'<small class="channel-watch-note">🔄 Проверяем автоматически, но не чаще одного раза в 10 секунд</small>');
      return;
    }
    box.innerHTML=channels.map(rgChannelStateText).join('')+(stopped?'<small class="channel-watch-note">Автопроверка приостановлена. Нажмите «Проверить сейчас», чтобы продолжить.</small>':'<small class="channel-watch-note">🔄 Проверяем автоматически, но не чаще одного раза в 10 секунд</small>');
  }

  async function rgFetchChannelConnectionStatus(){
    const r=await fetch('/api/channels/connection-status',{cache:'no-store'}),d=await r.json();
    if(!r.ok)throw Error(d.error||'Не удалось проверить подключение');
    return d;
  }

  async function rgCheckChannelConnection(initial=false,manual=false){
    if(rgChannelWatchBusy)return null;
    rgChannelWatchBusy=true;
    try{
      const data=await rgFetchChannelConnectionStatus();
      const channels=Array.isArray(data.channels)?data.channels:[];
      if(initial){rgChannelWatchBaseline=new Map(channels.map(ch=>[String(ch.chat_id),String(ch.status||'')]));}
      rgRenderChannelConnection(data,false);
      if(!initial){
        const connected=channels.find(ch=>ch.status==='connected'&&(!rgChannelWatchBaseline.has(String(ch.chat_id))||rgChannelWatchBaseline.get(String(ch.chat_id))!=='connected'));
        if(connected){
          window.rgStopChannelWatch();
          await loadChannelOptions();
          showNotice('✅ Канал «'+String(connected.title||'Канал')+'» подключён!');
          setTimeout(async()=>{
            const modal=document.getElementById('modal');if(modal){modal.classList.remove('show');delete modal.dataset.rgMode;}
            const box=profileTarget();
            if(box&&box.dataset.section==='channels')await openMyChannels();
          },700);
          return data;
        }
      }
      if(manual){const connected=channels.find(ch=>ch.status==='connected');const pendingAdmin=channels.find(ch=>ch.status==='added_not_admin');const temporary=channels.find(ch=>ch.status==='temporary_error');const notChannel=channels.find(ch=>ch.status==='not_channel');const wrongOwner=channels.find(ch=>ch.status==='wrong_owner');if(connected)showNotice('✅ Канал подключён');else if(pendingAdmin)showNotice('🟡 Бот найден. Назначьте его администратором канала');else if(notChannel)showNotice('🔴 Это группа/чат. Нужен именно канал MAX');else if(wrongOwner)showNotice('🔴 Канал принадлежит другому владельцу');else if(temporary)showNotice('⚠️ MAX временно не ответил. Нажмите ещё раз позже');else showNotice('⏳ Канал пока не найден. Добавьте бота в канал администратором и повторите проверку');}
      return data;
    }catch(e){
      const box=document.getElementById('rgChannelConnectionStatus');
      const msg=String(e.message||'');
      if(box)box.innerHTML='<div class="channel-check-state waiting"><b>⏳ Канал пока не найден</b><small>Проверьте, что RandGoRus добавлен именно в канал и назначен администратором. Потом нажмите «Проверить сейчас» ещё раз.</small></div><small class="channel-watch-note">Если бот уже добавлен, подождите 10–20 секунд: MAX может прислать событие не сразу.</small>';
      if(manual){
        if(/Слишком много/i.test(msg))showNotice('⏳ Проверка уже идёт. Подождите несколько секунд');
        else if(/Откройте приложение через MAX|сесс/i.test(msg))showNotice('Откройте Mini App заново через MAX');
        else showNotice('⏳ Канал пока не найден. Проверьте добавление бота и права администратора');
      }
      return null;
    }finally{rgChannelWatchBusy=false;}
  }

  function rgStartChannelWatch(){
    window.rgStopChannelWatch();
    rgChannelWatchStarted=Date.now();
    rgChannelWatchTimer=setInterval(async()=>{
      if(!document.getElementById('modal')?.classList.contains('show')){window.rgStopChannelWatch();return;}
      if(Date.now()-rgChannelWatchStarted>90000){window.rgStopChannelWatch();const data=await rgFetchChannelConnectionStatus().catch(()=>null);if(data)rgRenderChannelConnection(data,true);return;}
      await rgCheckChannelConnection(false,false);
    },10000);
  }

  window.openMyChannels=async function(){
    const modal=document.getElementById('profileWindow');
    let box=profileTarget();
    if(!modal?.classList.contains('show'))box=window.openProfileWindow('📢 Мои каналы','channels');
    else{const heading=document.getElementById('profileWindowTitle');if(heading)heading.textContent='📢 Мои каналы';box.dataset.section='channels';box.innerHTML='<div class="profile-messages-head"><b>📢 Мои каналы</b><small>Проверяем состояние каналов…</small></div>';}
    if(!box)return;
    if(!(await auth())){box.innerHTML='<p class="profile-empty-message">Откройте приложение через MAX.</p>';return;}
    try{
      const data=await rgFetchChannelConnectionStatus(),rows=Array.isArray(data.channels)?data.channels:[];
      box.innerHTML='<div class="profile-messages-head"><b>📢 Мои каналы</b><small>RandGoRus проверяет наличие бота и права администратора</small></div>'+(rows.length?rows.map(rgChannelStateText).join(''):'<p class="profile-empty-message">📢 Пока нет подключённых или ожидающих каналов.</p>')+'<button type="button" class="create-btn" onclick="openChannelConnect()">＋ ПОДКЛЮЧИТЬ КАНАЛ</button>';
      await loadChannelOptions();
    }catch(e){box.innerHTML='<p class="profile-empty-message">'+esc(e.message||'Ошибка')+'</p>';}
  };

  window.openChannelConnect=async function(){
    if(!(await auth()))return showNotice('Откройте приложение через MAX');
    window.rgStopChannelWatch();
    const modal=document.getElementById('modal'),c=document.getElementById('modalContent');
    if(!modal||!c)return;
    modal.dataset.rgMode='channel-connect';
    c.innerHTML='<div class="channel-connect-screen">'+
      '<h2>📢 Подключить канал</h2>'+
      '<p class="channel-connect-lead">Важно: канал добавляется не из профиля бота. Сначала добавьте RandGoRus в канал как пользователя/участника, потом назначьте его администратором.</p>'+
      '<div class="channel-connect-steps">'+
        '<div class="channel-connect-step"><b>1️⃣ Откройте свой канал MAX</b><p>Откройте именно канал, который хотите подключить к розыгрышам.</p></div>'+
        '<div class="channel-connect-step"><b>2️⃣ Добавьте бота в канал</b><p>В настройках канала найдите добавление участников или ботов и добавьте <strong>RandGoRus</strong>. Сначала просто добавьте его в канал.</p></div>'+
        '<div class="channel-connect-step"><b>3️⃣ Сделайте бота администратором</b><p>После добавления откройте настройки бота и включите ему статус <strong>администратора</strong>.</p></div>'+
        '<div class="channel-connect-step"><b>4️⃣ Снимите все лишние права</b><p>Все отдельные права администратора можно выключить. Боту нужен только сам статус администратора, чтобы MAX разрешил проверить, подписан ли участник на канал. RandGoRus не публикует и не удаляет записи в вашем канале.</p></div>'+
        '<div class="channel-connect-step"><b>5️⃣ Вернитесь в RandGoRus</b><p>Нажмите кнопку «Я ДОБАВИЛ — ПРОВЕРИТЬ». Если всё сделано правильно, канал подключится.</p></div>'+
      '</div>'+
      '<div class="channel-connect-tip"><b>💡 Зачем нужен администратор?</b><span>Только для проверки подписки участников. Никакие другие действия в вашем канале RandGoRus делать не будет.</span></div>'+
      '<div id="rgChannelConnectionStatus"></div>'+
      '<button type="button" class="create-btn channel-connect-check" onclick="rgRefreshChannels()">🔄 Я ДОБАВИЛ — ПРОВЕРИТЬ</button>'+
      '<small class="channel-connect-foot">Если канал не нашёлся сразу, подождите 10–20 секунд и нажмите проверку ещё раз.</small>'+
    '</div>';
    modal.classList.add('show');
    const first=await rgCheckChannelConnection(true,false);
    if(first)rgRenderChannelConnection(first,false);
    rgStartChannelWatch();
  };

  window.rgRefreshChannels=async function(){
    if(!(await auth()))return showNotice('Откройте приложение через MAX');
    rgChannelWatchStarted=Date.now();
    if(!rgChannelWatchTimer)rgStartChannelWatch();
    await rgCheckChannelConnection(false,true);
  };

  function rgConversationHtml(x){const tid=String(x.thread_user_id||'');return '<button type="button" class="profile-contest-item" onclick="openGiveawayChat('+Number(x.id)+',\''+esc(tid)+'\')"><b>💬 '+esc(x.title||'Розыгрыш')+'</b><span>👤 '+esc(x.peer_name||'Собеседник')+'</span><span>'+esc(String(x.last_message||'').slice(0,120))+'</span><span>Сообщений: '+Number(x.messages_count||0)+'</span></button>';}
  async function rgLoadMessagePage(offset=0,append=false){
    const box=profileTarget();if(!box||box.dataset.section!=='messages')return;
    const r=await fetch('/api/messages/conversations?limit=30&offset='+Number(offset),{cache:'no-store'}),rows=await r.json();if(!r.ok)throw Error(rows.error||'Ошибка');
    const hasMore=r.headers.get('X-RandGoRus-Has-More')==='1',nextOffset=Number(r.headers.get('X-RandGoRus-Next-Offset')||0);
    if(!append)box.innerHTML='<div class="profile-messages-head"><b>💬 Мои сообщения</b><small>Переписки по розыгрышам</small></div>'+(rows.length?'<div id="rgConversationRows">'+rows.map(rgConversationHtml).join('')+'</div>':'<p class="profile-empty-message">💬 Пока нет сообщений.</p>');
    else document.getElementById('rgConversationRows')?.insertAdjacentHTML('beforeend',rows.map(rgConversationHtml).join(''));
    document.getElementById('rgMoreConversations')?.remove();
    if(hasMore)box.insertAdjacentHTML('beforeend','<button id="rgMoreConversations" type="button" class="create-btn secondary" onclick="loadMoreConversations('+nextOffset+')">ПОКАЗАТЬ ЕЩЁ</button>');
  }
  window.openMyMessages=async function(){
    const modal=document.getElementById('profileWindow');
    let box=profileTarget();
    if(!modal?.classList.contains('show'))box=window.openProfileWindow('💬 Мои сообщения','messages');
    else{const heading=document.getElementById('profileWindowTitle');if(heading)heading.textContent='💬 Мои сообщения';box.dataset.section='messages';box.innerHTML='<div class="profile-messages-head"><b>💬 Мои сообщения</b><small></small></div>';}
    if(!box)return;
    if(!(await auth())){box.innerHTML='<p class="profile-empty-message">Откройте приложение через MAX.</p>';return;}
    try{await rgLoadMessagePage(0,false);}catch(e){box.innerHTML='<p class="profile-empty-message">'+esc(e.message||'Ошибка')+'</p>';}
  };
  window.loadMoreConversations=async function(offset){const b=document.getElementById('rgMoreConversations');if(b){b.disabled=true;b.textContent='…';}try{await rgLoadMessagePage(Number(offset)||0,true);}catch(e){if(b){b.disabled=false;b.textContent='ПОКАЗАТЬ ЕЩЁ';}showNotice(e.message||'Ошибка получения данных');}};

  window.adminFetch=async function(url,opts={}){await window.rgAuthReady;const r=await fetch(url,opts),d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка');return d;};
  window.adminFetchPage=async function(url,opts={}){await window.rgAuthReady;const r=await fetch(url,opts),d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка');return {rows:Array.isArray(d)?d:[],hasMore:r.headers.get('X-RandGoRus-Has-More')==='1',nextOffset:Number(r.headers.get('X-RandGoRus-Next-Offset')||0)};};
  function adminTarget(){
    const modal=document.getElementById('adminWindow');
    if(modal?.classList.contains('show'))return document.getElementById('adminWindowContent');
    return document.getElementById('adminContent');
  }
  window.closeAdminWindow=function(){
    const modal=document.getElementById('adminWindow'),box=document.getElementById('adminWindowContent');
    if(modal)modal.classList.remove('show');
    if(box){box.innerHTML='';box.dataset.loader='';}
    document.querySelectorAll('#adminView .admin-actions button').forEach(x=>x.classList.remove('admin-tab-active'));
  };
  window.openAdminWindow=async function(title,loader,button){
    const modal=document.getElementById('adminWindow'),box=document.getElementById('adminWindowContent'),heading=document.getElementById('adminWindowTitle');
    if(!modal||!box||!heading)return;
    document.querySelectorAll('#adminView .admin-actions button').forEach(x=>x.classList.remove('admin-tab-active'));
    if(button)button.classList.add('admin-tab-active');
    heading.textContent=title||'Админ-панель';
    box.innerHTML='<p class="profile-empty-message">Загрузка…</p>';
    box.dataset.loader=String(loader||'');
    modal.classList.add('show');
    if(typeof window[loader]==='function')await window[loader]();
  };
  window.rgReloadAdminWindow=async function(){
    const modal=document.getElementById('adminWindow'),box=document.getElementById('adminWindowContent');
    if(!modal?.classList.contains('show')||!box)return;
    const loader=String(box.dataset.loader||'');
    if(loader&&typeof window[loader]==='function')await window[loader]();
  };
  window.loadAdmin=async function(){
    await window.rgAuthReady;if(!window.RG_IS_ADMIN)return;
    const nav=document.getElementById('adminNav');if(nav)nav.style.display='block';
    try{const s=await adminFetch('/api/admin/summary');document.getElementById('adminStats').innerHTML=[['Пользователи',s.users],['На модерации',s.pending],['Активных',s.active],['Приостановлено',s.suspended],['Завершено',s.completed],['Участий',s.participants],['Жалоб',s.reports_open],['Обратная связь',s.feedback_open],['Уведомл. в очереди',s.notifications_pending],['Ошибок уведомлений',s.notifications_failed]].map(x=>'<div class="admin-stat"><b>'+Number(x[1]||0).toLocaleString('ru-RU')+'</b><small>'+x[0]+'</small></div>').join('');const content=document.getElementById('adminContent');if(content)content.innerHTML='<p class="profile-empty-message">Нажмите нужную кнопку — раздел откроется отдельным окном.</p>';}catch(e){const content=document.getElementById('adminContent');if(content)content.innerHTML='<p>Не удалось открыть админ-панель: '+esc(e.message)+'</p>';}
  };

  function adminCard(g){
    const st=String(g.status||''),done=st==='finished'||st==='completed';
    const img=g.image_url?'<img class="rg-admin-photo" data-admin-image-url="'+esc(g.image_url)+'" alt="Приз" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">':'<div class="admin-no-photo">🖼️ Без фото</div>';
    const noHistory=!done&&Number(g.participants||0)===0;
    let actions='<button class="admin-contact" type="button" onclick="openAdminHistory('+Number(g.id)+')">📜 История</button><div class="admin-manage">'+(noHistory?'<button type="button" class="admin-edit" onclick="openAdminEdit('+Number(g.id)+')">✏️ Редактировать</button>':'')+(noHistory?'<button type="button" class="admin-delete" onclick="deleteAdminGiveaway('+Number(g.id)+')">🗑️ Удалить</button>':'')+'</div>';
    if(st==='pending')actions+='<div class="admin-buttons"><button class="ok" onclick="adminSetStatus('+g.id+',\'active\')">✅ Одобрить</button><button class="no" onclick="adminSetStatus('+g.id+',\'rejected\')">❌ Отклонить</button></div>';
    if(st==='active')actions+='<div class="admin-buttons"><button class="no" onclick="adminSetStatus('+g.id+',\'rejected\')">⚠️ Снять с публикации</button>'+(g.ended?'<button class="done" onclick="adminSetStatus('+g.id+',\'completed\')">🏁 Завершить и разыграть</button>':'')+'</div>';
    if(st==='active'&&!g.ended)actions+='<p class="profile-empty-message">⏳ Жеребьёвка станет доступна после окончания розыгрыша.</p>';
    if(st==='suspended')actions+='<p class="profile-empty-message">⚠️ '+esc(g.suspended_reason||'Обязательный канал временно не подтверждён')+'</p><div class="admin-buttons"><button class="no" onclick="adminSetStatus('+g.id+',\'rejected\')">❌ Отклонить окончательно</button></div>';
    return '<div class="admin-item">'+img+'<span class="admin-status '+esc(st)+'">'+esc(statusText(st))+'</span><h4>'+esc(g.title||'Без названия')+'</h4><p>🎁 '+esc(g.prize||'—')+'</p><p>👤 '+esc(g.organizer_name||g.organizer_id||'—')+' · 👥 '+Number(g.participants||0).toLocaleString('ru-RU')+'</p>'+(g.channel_url?'<p>Основной канал: '+esc(g.channel_url)+'</p>':'')+((g.extra_channels||[]).length?'<p>'+ (g.extra_channels_published?'Дополнительные каналы':'Дополнительные каналы (черновик)')+': '+g.extra_channels.map(c=>esc(c.title||c.link)+' — '+esc(c.link)).join('; ')+'</p>':'')+actions+'</div>';
  }

  window.rgLoadAdminPhotos=async function(root){
    const scope=root||document;
    const imgs=[...scope.querySelectorAll('img[data-admin-image-url]:not([data-admin-photo-loaded])')];
    for(const img of imgs){
      img.dataset.adminPhotoLoaded='1';
      const url=String(img.dataset.adminImageUrl||'');
      if(!url)continue;
      try{
        const r=await fetch(url,{cache:'no-store'});
        if(!r.ok)throw new Error('photo '+r.status);
        const blob=await r.blob();
        if(!String(blob.type||'').startsWith('image/'))throw new Error('not image');
        const objectUrl=URL.createObjectURL(blob);
        img.src=objectUrl;
        img.dataset.adminPhotoShown='1';
      }catch(e){
        const div=document.createElement('div');
        div.className='admin-no-photo';
        div.textContent='🖼️ Фото не открылось';
        img.replaceWith(div);
      }
    }
  };

  function adminUserCard(u){return '<button type="button" class="admin-item admin-user" onclick="openAdminUserProfile(\''+esc(u.max_user_id)+'\')" style="text-align:left;color:inherit;width:100%;cursor:pointer"><h4>👤 '+esc(u.first_name||'Без имени')+'</h4><p>🆔 '+esc(u.max_user_id||'—')+'</p><p>🎁 Участий: '+Number(u.participations||0)+' · 🏆 Побед: '+Number(u.wins||0)+' · 📋 Розыгрышей: '+Number(u.giveaways||0)+'</p><p style="color:#d4af37">Открыть профиль →</p></button>';}

  async function loadAdminGiveawayPage(status='',offset=0,append=false){
    const box=adminTarget();if(!box)return;
    const page=await adminFetchPage('/api/admin/giveaways?limit=40&offset='+Number(offset)+(status?'&status='+encodeURIComponent(status):''));
    if(!append){box.innerHTML=(status==='pending'?'<h3 style="grid-column:1/-1">⏳ На модерации</h3>':'')+(page.rows.length?'<div id="rgAdminGiveawayRows">'+page.rows.map(adminCard).join('')+'</div>':'<p>'+(status==='pending'?'Сейчас розыгрышей на модерации нет.':'Розыгрышей пока нет.')+'</p>');}
    else document.getElementById('rgAdminGiveawayRows')?.insertAdjacentHTML('beforeend',page.rows.map(adminCard).join(''));
    if(typeof window.rgLoadAdminPhotos==='function')window.rgLoadAdminPhotos(box);
    document.getElementById('rgMoreAdminGiveaways')?.remove();
    if(page.hasMore)box.insertAdjacentHTML('beforeend','<button id="rgMoreAdminGiveaways" type="button" class="create-btn secondary" onclick="loadMoreAdminGiveaways(\''+esc(status)+'\','+page.nextOffset+')">ПОКАЗАТЬ ЕЩЁ</button>');
  }
  window.loadMoreAdminGiveaways=async function(status,offset){const b=document.getElementById('rgMoreAdminGiveaways');if(b){b.disabled=true;b.textContent='…';}try{await loadAdminGiveawayPage(String(status||''),Number(offset)||0,true);}catch(e){if(b){b.disabled=false;b.textContent='ПОКАЗАТЬ ЕЩЁ';}showNotice(e.message||'Ошибка получения данных');}};
  window.loadAdminGiveaways=async function(){const box=adminTarget();if(!box)return;box.innerHTML='<p></p>';try{await loadAdminGiveawayPage('',0,false);}catch(e){box.innerHTML='<p>Ошибка: '+esc(e.message)+'</p>';}};
  window.loadAdminPending=async function(){const box=adminTarget();if(!box)return;box.innerHTML='<p></p>';try{await loadAdminGiveawayPage('pending',0,false);}catch(e){box.innerHTML='<p>Ошибка: '+esc(e.message)+'</p>';}};

  async function loadAdminUsersPage(offset=0,append=false){
    const box=adminTarget();if(!box)return;
    const page=await adminFetchPage('/api/admin/users?limit=50&offset='+Number(offset));
    if(!append)box.innerHTML='<h3 style="grid-column:1/-1">👥 Пользователи</h3>'+(page.rows.length?'<div id="rgAdminUserRows">'+page.rows.map(adminUserCard).join('')+'</div>':'<p>Пользователей нет.</p>');
    else document.getElementById('rgAdminUserRows')?.insertAdjacentHTML('beforeend',page.rows.map(adminUserCard).join(''));
    document.getElementById('rgMoreAdminUsers')?.remove();
    if(page.hasMore)box.insertAdjacentHTML('beforeend','<button id="rgMoreAdminUsers" type="button" class="create-btn secondary" onclick="loadMoreAdminUsers('+page.nextOffset+')">ПОКАЗАТЬ ЕЩЁ</button>');
  }
  window.loadMoreAdminUsers=async function(offset){const b=document.getElementById('rgMoreAdminUsers');if(b){b.disabled=true;b.textContent='…';}try{await loadAdminUsersPage(Number(offset)||0,true);}catch(e){if(b){b.disabled=false;b.textContent='ПОКАЗАТЬ ЕЩЁ';}showNotice(e.message||'Ошибка получения данных');}};
  window.loadAdminUsers=async function(){const box=adminTarget();if(!box)return;box.innerHTML='<p></p>';try{await loadAdminUsersPage(0,false);}catch(e){box.innerHTML='<p>Ошибка: '+esc(e.message)+'</p>';}};
  window.openAdminUserProfile=async function(userId){const modal=document.getElementById('modal'),box=document.getElementById('modalContent');if(!modal||!box)return;box.innerHTML='<p></p>';modal.classList.add('show');try{const p=await adminFetch('/api/admin/users/'+encodeURIComponent(userId));const link=p.max_profile_url?'<a class="admin-contact" href="'+esc(p.max_profile_url)+'" target="_blank" rel="noopener">Открыть профиль MAX</a>':'';box.innerHTML='<h2>👤 '+esc(p.first_name||'Пользователь')+'</h2><div class="admin-item"><p>🆔 '+esc(p.max_user_id||userId)+'</p><p>🎁 Участий: '+Number(p.participations||0)+'</p><p>🏆 Побед: '+Number(p.wins||0)+'</p><p>📋 Создано розыгрышей: '+Number(p.giveaways||0)+'</p>'+link+'</div>';}catch(e){box.innerHTML='<p>Ошибка: '+esc(e.message)+'</p>';}};
  window.openAdminHistory=async function(id){const modal=document.getElementById('modal'),box=document.getElementById('modalContent');if(!modal||!box)return;box.innerHTML='<p></p>';modal.classList.add('show');try{const rows=await adminFetch('/api/admin/giveaways/'+Number(id)+'/events');const labels={created:'Создан',participant_joined:'Участник присоединился',approved:'Одобрен',republished:'Опубликован повторно',rejected:'Отклонён',removed_from_publication:'Снят с публикации',suspended:'Приостановлен',resumed:'Восстановлен',edited_by_admin:'Изменён администратором',edited_by_organizer:'Изменён организатором',draw_completed:'Жеребьёвка завершена',deleted:'Удалён'};box.innerHTML='<h2>📜 История розыгрыша №'+Number(id)+'</h2>'+(rows.length?rows.map(x=>'<div class="admin-item"><b>'+esc(labels[x.event_type]||x.event_type)+'</b><p>🕒 '+esc(x.created_at||'—')+'</p><p>👤 '+esc(x.actor_id||'system')+'</p>'+(x.details&&Object.keys(x.details).length?'<p>'+esc(JSON.stringify(x.details))+'</p>':'')+'</div>').join(''):'<p>Событий пока нет.</p>');}catch(e){box.innerHTML='<p>Ошибка: '+esc(e.message)+'</p>';}};
  window.loadAdminLegal=async function(){
    const box=adminTarget();if(!box)return;
    box.innerHTML='<p></p>';
    try{
      const p=await adminFetch('/api/admin/legal-profile');
      box.innerHTML='<div class="admin-item rg-legal-admin-form">'+
        '<label><b>ФИО / наименование</b><input id="rgLegalOwnerName" autocomplete="name" placeholder="Введите ФИО полностью"></label>'+
        '<label>ИНН<input id="rgLegalInn" inputmode="numeric" autocomplete="off"></label>'+
        '<label>Статус<input id="rgLegalTaxStatus" autocomplete="off"></label>'+
        '<label>E-mail для обычных обращений<input id="rgLegalSupportEmail" type="email" autocomplete="email"></label>'+
        '<label>E-mail для юридически значимых сообщений<input id="rgLegalEmail" type="email" autocomplete="email"></label>'+
        '<label>Почтовый адрес для корреспонденции <small>(можно оставить пустым до решения)</small><input id="rgLegalPostalAddress" autocomplete="street-address"></label>'+
        '<label>Хостинг-провайдер<input id="rgLegalHostingProvider" autocomplete="off"></label>'+
        '<label>Страна размещения сервера/БД<input id="rgLegalHostingCountry" autocomplete="country-name"></label>'+
        '<button id="rgLegalSaveBtn" type="button" class="create-btn" onclick="saveAdminLegal()">💾 СОХРАНИТЬ РЕКВИЗИТЫ</button>'+
        '<p id="rgLegalSaveStatus" class="field-note">После сохранения эти реквизиты автоматически подставляются в юридические страницы RandGoRus.</p></div>';
      const set=(id,v)=>{const el=document.getElementById(id);if(el)el.value=String(v||'');};
      set('rgLegalOwnerName',p.owner_name);set('rgLegalInn',p.inn);set('rgLegalTaxStatus',p.tax_status);
      set('rgLegalSupportEmail',p.support_email);set('rgLegalEmail',p.legal_email);set('rgLegalPostalAddress',p.postal_address);
      set('rgLegalHostingProvider',p.hosting_provider||'Beget LLC');set('rgLegalHostingCountry',p.hosting_country||'Российская Федерация');
    }catch(e){box.innerHTML='<p>Ошибка: '+esc(e.message||'Не удалось загрузить реквизиты')+'</p>';}
  };
  window.saveAdminLegal=async function(){
    const v=id=>String(document.getElementById(id)?.value||'').trim();
    const btn=document.getElementById('rgLegalSaveBtn');
    const status=document.getElementById('rgLegalSaveStatus');
    const oldText=btn?.textContent||'💾 СОХРАНИТЬ РЕКВИЗИТЫ';
    const body={owner_name:v('rgLegalOwnerName'),inn:v('rgLegalInn'),tax_status:v('rgLegalTaxStatus'),support_email:v('rgLegalSupportEmail'),legal_email:v('rgLegalEmail'),postal_address:v('rgLegalPostalAddress'),hosting_provider:v('rgLegalHostingProvider'),hosting_country:v('rgLegalHostingCountry')};
    try{
      if(btn){btn.disabled=true;btn.textContent='⏳ СОХРАНЯЮ…';}
      if(status){status.textContent='Сохраняю реквизиты…';status.style.color='#f2d6a2';}
      await adminFetch('/api/admin/legal-profile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      if(btn){btn.textContent='✅ СОХРАНЕНО';}
      if(status){status.textContent='✅ Реквизиты сохранены. Юридические документы обновлены.';status.style.color='#9fe3b1';}
      if(typeof showNotice==='function')showNotice('Реквизиты RandGoRus сохранены ✓');
      setTimeout(()=>{if(btn){btn.disabled=false;btn.textContent=oldText;}},1800);
    }catch(e){
      if(btn){btn.disabled=false;btn.textContent=oldText;}
      if(status){status.textContent='❌ '+(e.message||'Не удалось сохранить реквизиты');status.style.color='#ffb3b3';}
      if(typeof showNotice==='function')showNotice(e.message||'Не удалось сохранить реквизиты');
    }
  };

  window.retryAdminNotification=async function(id){try{await adminFetch('/api/admin/notifications/'+Number(id)+'/retry',{method:'POST'});showNotice('Уведомление возвращено в очередь ✓');await loadAdminSystem();}catch(e){showNotice(e.message||'Не удалось повторить отправку');}};
  window.loadAdminSystem=async function(){
    const box=adminTarget();if(!box)return;
    box.innerHTML='<p></p>';
    const bytes=n=>{n=Number(n||0);if(n<1024)return n+' Б';if(n<1024*1024)return (n/1024).toFixed(1)+' КБ';if(n<1024*1024*1024)return (n/1024/1024).toFixed(1)+' МБ';return (n/1024/1024/1024).toFixed(1)+' ГБ';};
    const age=s=>{s=Number(s);if(!Number.isFinite(s))return 'нет данных';if(s<3600)return Math.floor(s/60)+' мин';if(s<86400)return (s/3600).toFixed(1)+' ч';return (s/86400).toFixed(1)+' дн';};
    try{
      const [s,h,failed,pending,deletions]=await Promise.all([adminFetch('/api/admin/summary'),adminFetch('/api/admin/system-health'),adminFetch('/api/admin/notifications?status=failed'),adminFetch('/api/admin/notifications?status=pending'),adminFetch('/api/admin/data-deletion-requests')]);
      const health=h.ok?'✅ Система работает штатно':'⚠️ Требуется проверка';
      const maxStates={ok:'Связь подтверждена',not_checked:'Проверяется',not_configured:'Не настроен',auth_error:'Ошибка авторизации',rate_limited:'Лимит запросов',unavailable:'Нет подтверждённого ответа',unexpected_response:'Некорректный ответ',stale:'Данные устарели'};
      const maxState=maxStates[h.max_api?.state]||'Не проверено';

      const deletionHtml=deletions.length?'<h3>🗑️ Запросы на удаление данных</h3>'+deletions.map(x=>'<div class="admin-item"><b>'+esc(x.first_name||'Пользователь')+'</b><p>MAX ID: '+esc(x.user_id)+'</p><p>Запрос: '+esc(x.requested_at||'—')+'</p><p class="field-note">Требуется проверить связанные розыгрыши и обработать запрос в установленный законом срок.</p></div>').join(''):'<p>✅ Запросов на удаление данных нет.</p>';
      box.innerHTML='<h3>🛡️ Система</h3><div class="admin-item"><b>'+health+'</b><p>MAX API: '+esc(maxState)+'</p><p>База данных: '+esc(h.db_check||'—')+'</p><p>Диск: '+Number(h.disk_used_percent||0)+'% занято · свободно '+bytes(h.disk_free_bytes)+'</p><p>База: '+bytes(h.db_size_bytes)+' · WAL: '+bytes(h.wal_size_bytes)+'</p><p>Фото призов: '+bytes(h.prize_images_bytes)+'</p><p>Последняя резервная копия: '+age(h.latest_backup_age_sec)+' назад</p><p>Web uptime: '+age(h.uptime_sec)+'</p><p>⚠️ Приостановлено розыгрышей: '+Number(s.suspended||0)+'</p><p>📤 Уведомлений в очереди: '+Number(s.notifications_pending||0)+'</p><p>❌ Ошибок уведомлений: '+Number(s.notifications_failed||0)+'</p><p>🗑️ Запросов на удаление данных: '+Number(s.data_deletion_pending||0)+'</p></div>'+deletionHtml+(failed.length?'<h3>Неотправленные уведомления</h3>'+failed.map(n=>'<div class="admin-item"><b>Пользователь '+esc(n.user_id)+'</b><p>Попыток: '+Number(n.attempts||0)+'</p><p>'+esc(n.last_error||'Ошибка отправки')+'</p><button type="button" class="admin-edit" onclick="retryAdminNotification('+Number(n.id)+')">🔄 Повторить</button></div>').join(''):'<p>✅ Неотправленных уведомлений нет.</p>')+(pending.length?'<p>⏳ В очереди ожидают отправки: '+pending.length+'</p>':'');
    }catch(e){box.innerHTML='<p>Ошибка: '+esc(e.message)+'</p>';}
  };
  window.adminSetStatus=async function(id,status){if(status==='completed'&&!confirm('Завершить розыгрыш сейчас и провести жеребьёвку среди текущих участников?'))return;try{await adminFetch('/api/admin/giveaways/'+Number(id)+'/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({status})});showNotice(status==='completed'?'🏆 Розыгрыш завершён, жеребьёвка проведена':'Статус розыгрыша изменён ✓');await loadAdmin();if(typeof loadCatalog==='function')loadCatalog();}catch(e){showNotice(e.message||'Ошибка');}};

  document.addEventListener('DOMContentLoaded',()=>{
    window.rgAuthReady.then(async()=>{
      await loadChannelOptions();
      try{await loadProfile();}catch(e){}
      if(window.RG_IS_ADMIN){const nav=document.getElementById('adminNav');if(nav)nav.style.display='block';}
    });
    const p=document.querySelector('[data-view="participationsView"]');if(p)p.addEventListener('click',()=>loadParticipationsCards());
    const createTab=document.querySelector('[data-view="createView"]');if(createTab)createTab.addEventListener('click',()=>loadChannelOptions());
    const profile=document.querySelector('[data-view="profileView"]');if(profile)profile.addEventListener('click',()=>loadProfile());
    const bindAdminTab=(id,title,loader)=>{const b=document.getElementById(id);if(!b)return;b.addEventListener('click',async e=>{e.preventDefault();e.stopPropagation();await window.openAdminWindow(title,loader,b);},true);};
    bindAdminTab('adminContestsBtn','🎁 Розыгрыши','loadAdminGiveaways');
    bindAdminTab('adminPendingBtn','⏳ На модерации','loadAdminPending');
    bindAdminTab('adminUsersBtn','👥 Пользователи','loadAdminUsers');
    bindAdminTab('adminSystemBtn','🛡️ Система','loadAdminSystem');
    bindAdminTab('adminLegalBtn','📄 Реквизиты RandGoRus','loadAdminLegal');
  });

// RandGoRus notifications tab v30
window.rgNotificationStatusText=function(status){
  status=String(status||'');
  if(status==='sent')return '✅ Отправлено';
  if(status==='pending'||status==='sending')return '⏳ В очереди';
  if(status==='failed')return '⚠️ Не доставлено';
  return status||'Уведомление';
};
window.rgCleanNotificationText=function(text){
  return String(text||'')
    .replace(/<br\s*\/?>/gi,'\n')
    .replace(/<\/p>/gi,'\n')
    .replace(/<[^>]+>/g,'')
    .replace(/&nbsp;/g,' ')
    .trim();
};
window.rgNotificationHtml=function(n){
  const msg=rgCleanNotificationText(n.message||'');
  const when=String(n.sent_at||n.created_at||'');
  const status=rgNotificationStatusText(n.status);
  return '<div class="notification-item"><b>'+esc(status)+'</b><p>'+esc(msg||'Уведомление')+'</p><small>'+esc(when)+'</small></div>';
};
window.loadNotifications=async function(offset=0,append=false){
  const box=document.getElementById('notificationsData');
  if(!box)return;
  if(!(await auth())){box.innerHTML='<div class="notification-empty">Откройте приложение через бота MAX.</div>';return;}
  if(!append)box.innerHTML='';
  try{
    const r=await fetch('/api/me/notifications?limit=40&offset='+Number(offset||0),{cache:'no-store'});
    const rows=await r.json().catch(()=>[]);
    if(!r.ok)throw new Error(rows.error||'Не удалось открыть уведомления');
    const hasMore=r.headers.get('X-RandGoRus-Has-More')==='1';
    const nextOffset=Number(r.headers.get('X-RandGoRus-Next-Offset')||0);
    let list=document.getElementById('rgNotificationsList');
    if(!append){
      if(!Array.isArray(rows)||!rows.length){box.innerHTML='<div class="notification-empty">🔔 Уведомлений пока нет.</div>';return;}
      box.innerHTML='<div id="rgNotificationsList" class="notifications-list">'+rows.map(rgNotificationHtml).join('')+'</div>';
      list=document.getElementById('rgNotificationsList');
    }else if(list){
      list.insertAdjacentHTML('beforeend',(Array.isArray(rows)?rows:[]).map(rgNotificationHtml).join(''));
    }
    document.getElementById('rgMoreNotifications')?.remove();
    if(hasMore)box.insertAdjacentHTML('beforeend','<button id="rgMoreNotifications" type="button" class="create-btn secondary" onclick="loadNotifications('+nextOffset+',true)">ПОКАЗАТЬ ЕЩЁ</button>');
  }catch(e){
    if(!append)box.innerHTML='<div class="notification-empty">'+esc(e.message||'Ошибка')+'</div>';
    else showNotice(e.message||'Ошибка');
  }
};
  (function bindNotificationsTab(){
  function bind(){
    const btn=document.querySelector('[data-view="notificationsView"]');
    if(btn&&!btn.dataset.rgNotificationsBound){
      btn.dataset.rgNotificationsBound='1';
      btn.addEventListener('click',()=>loadNotifications(0,false));
    }
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});else bind();
  setTimeout(bind,500);
  })();

})();


// RandGoRus admin moderation buttons hard fix v32
(function(){
  function notice(t){ if(typeof showNotice==='function')showNotice(t); else alert(t); }
  function getStatusFromButton(btn){
    const raw=String(btn?.getAttribute('onclick')||'');
    const m=/adminSetStatus\((\d+),\\?'(active|rejected|completed)\\?'\)/.exec(raw) || /adminSetStatus\((\d+),'(active|rejected|completed)'\)/.exec(raw);
    if(m)return {id:Number(m[1]),status:m[2]};
    return {id:Number(btn?.dataset?.adminGiveawayId||0),status:String(btn?.dataset?.adminStatus||'')};
  }
  window.adminSetStatus=async function(id,status,btn){
    id=Number(id);status=String(status||'');
    if(!id||!['active','rejected','completed'].includes(status))return notice('Некорректное действие');
    if(status==='completed'&&!confirm('Завершить розыгрыш сейчас и провести жеребьёвку среди текущих участников?'))return;
    const oldText=btn?.textContent||'';
    try{
      if(btn){btn.disabled=true;btn.textContent='⏳';}
      if(typeof window.rgRequireAuth==='function' && !(await window.rgRequireAuth()))return;
      const r=await fetch('/api/admin/giveaways/'+id+'/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({status}),cache:'no-store'});
      const d=await r.json().catch(()=>({}));
      if(!r.ok)throw new Error(d.error||'Не удалось изменить статус');
      notice(status==='active'?'✅ Розыгрыш одобрен':status==='rejected'?'❌ Розыгрыш отклонён':'🏆 Розыгрыш завершён');
      if(typeof window.loadAdmin==='function')await window.loadAdmin();
      if(typeof window.rgReloadAdminWindow==='function')await window.rgReloadAdminWindow();
      if(typeof window.loadCatalog==='function')window.loadCatalog();
    }catch(e){
      console.error('adminSetStatus hard:',e);
      notice(e.message||'Ошибка модерации');
    }finally{
      if(btn){btn.disabled=false;btn.textContent=oldText;}
    }
  };
  document.addEventListener('click',function(e){
    const btn=e.target?.closest?.('.admin-buttons button');
    if(!btn)return;
    const x=getStatusFromButton(btn);
    if(!x.id||!x.status)return;
    e.preventDefault();
    e.stopImmediatePropagation();
    window.adminSetStatus(x.id,x.status,btn);
    return false;
  },true);
})();


// RandGoRus notifications MSK time v33
(function(){
  window.rgFormatMskWhen=function(value){
    const raw=String(value||'').trim();
    if(!raw)return '';
    const m=/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(raw);
    if(m)return m[3]+'.'+m[2]+'.'+m[1]+' '+m[4]+':'+m[5]+' МСК';
    return raw+' МСК';
  };
  window.rgNotificationHtml=function(n){
    const msg=rgCleanNotificationText(n&&n.message||'');
    const when=rgFormatMskWhen((n&&n.sent_at_msk)||(n&&n.created_at_msk)||(n&&n.sent_at)||(n&&n.created_at)||'');
    const status=rgNotificationStatusText(n&&n.status);
    return '<div class="notification-item"><b>'+esc(status)+'</b><p>'+esc(msg||'Уведомление')+'</p><small>'+esc(when)+'</small></div>';
  };
})();


// RandGoRus notifications render fix v34
(function(){
  function htmlEscape(value){
    return String(value ?? '').replace(/[&<>"']/g,function(ch){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch] || ch;
    });
  }
  function cleanText(text){
    if(typeof window.rgCleanNotificationText==='function')return window.rgCleanNotificationText(text);
    return String(text||'').replace(/<br\s*\/?>/gi,'\n').replace(/<\/p>/gi,'\n').replace(/<[^>]+>/g,'').replace(/&nbsp;/g,' ').trim();
  }
  function statusText(status){
    if(typeof window.rgNotificationStatusText==='function')return window.rgNotificationStatusText(status);
    status=String(status||'');
    if(status==='sent')return '✅ Отправлено';
    if(status==='pending'||status==='sending')return '⏳ В очереди';
    if(status==='failed')return '⚠️ Не доставлено';
    return status || 'Уведомление';
  }
  window.rgFormatMskWhen=function(value){
    const raw=String(value||'').trim();
    if(!raw)return '';
    const m=/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(raw);
    if(m)return m[3]+'.'+m[2]+'.'+m[1]+' '+m[4]+':'+m[5]+' МСК';
    return /МСК$/i.test(raw) ? raw : raw+' МСК';
  };
  window.rgNotificationHtml=function(n){
    const msg=cleanText(n && n.message || '');
    const when=window.rgFormatMskWhen((n&&n.sent_at_msk)||(n&&n.created_at_msk)||(n&&n.sent_at)||(n&&n.created_at)||'');
    const st=statusText(n && n.status);
    return '<div class="notification-item"><b>'+htmlEscape(st)+'</b><p>'+htmlEscape(msg || 'Уведомление')+'</p>'+(when?'<small>'+htmlEscape(when)+'</small>':'')+'</div>';
  };
  window.loadNotifications=async function(offset=0,append=false){
    const box=document.getElementById('notificationsData');
    if(!box)return;
    const authed=(typeof window.rgRequireAuth==='function') ? await window.rgRequireAuth() : (typeof auth==='function' ? await auth() : true);
    if(!authed){box.innerHTML='<div class="notification-empty">Откройте приложение через бота MAX.</div>';return;}
    if(!append)box.innerHTML='<div class="notification-empty">🔔 Проверяем уведомления…</div>';
    try{
      const r=await fetch('/api/me/notifications?limit=40&offset='+Number(offset||0),{cache:'no-store'});
      const rows=await r.json().catch(()=>[]);
      if(!r.ok)throw new Error((rows && rows.error) || 'Не удалось открыть уведомления');
      const listRows=Array.isArray(rows)?rows:[];
      const hasMore=r.headers.get('X-RandGoRus-Has-More')==='1';
      const nextOffset=Number(r.headers.get('X-RandGoRus-Next-Offset')||0);
      let list=document.getElementById('rgNotificationsList');
      if(!append){
        if(!listRows.length){box.innerHTML='<div class="notification-empty">🔔 Уведомлений пока нет.</div>';return;}
        box.innerHTML='<div id="rgNotificationsList" class="notifications-list">'+listRows.map(window.rgNotificationHtml).join('')+'</div>';
        list=document.getElementById('rgNotificationsList');
      }else if(list){
        list.insertAdjacentHTML('beforeend',listRows.map(window.rgNotificationHtml).join(''));
      }
      document.getElementById('rgMoreNotifications')?.remove();
      if(hasMore)box.insertAdjacentHTML('beforeend','<button id="rgMoreNotifications" type="button" class="create-btn secondary" onclick="loadNotifications('+nextOffset+',true)">ПОКАЗАТЬ ЕЩЁ</button>');
    }catch(e){
      console.error('loadNotifications v34:',e);
      if(!append)box.innerHTML='<div class="notification-empty">'+htmlEscape(e.message||'Ошибка')+'</div>';
      else if(typeof showNotice==='function')showNotice(e.message||'Ошибка');
    }
  };
  function bind(){
    const btn=document.querySelector('[data-view="notificationsView"]');
    if(btn){
      btn.onclick=function(){setTimeout(function(){window.loadNotifications(0,false);},0);};
    }
    if(document.getElementById('notificationsView')?.classList.contains('active'))window.loadNotifications(0,false);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});else bind();
  setTimeout(bind,500);
})();


// RandGoRus notifications silent open v37
(function(){
  function htmlEscape(value){
    return String(value ?? '').replace(/[&<>"']/g,function(ch){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch] || ch;
    });
  }
  function cleanText(text){
    return String(text||'')
      .replace(/<br\s*\/?>/gi,'\n')
      .replace(/<\/p>/gi,'\n')
      .replace(/<[^>]+>/g,'')
      .replace(/&nbsp;/g,' ')
      .trim();
  }
  function statusText(status){
    status=String(status||'');
    if(status==='sent')return '✅ Отправлено';
    if(status==='pending'||status==='sending')return '⏳ В очереди';
    if(status==='failed')return '⚠️ Не доставлено';
    return status || 'Уведомление';
  }
  window.rgFormatMskWhen=function(value){
    const raw=String(value||'').trim();
    if(!raw)return '';
    const m=/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(raw);
    if(m)return m[3]+'.'+m[2]+'.'+m[1]+' '+m[4]+':'+m[5]+' МСК';
    return /МСК$/i.test(raw) ? raw : raw+' МСК';
  };
  window.rgNotificationHtml=function(n){
    const msg=cleanText(n && n.message || '');
    const when=window.rgFormatMskWhen((n&&n.sent_at_msk)||(n&&n.created_at_msk)||(n&&n.sent_at)||(n&&n.created_at)||'');
    return '<div class="notification-item"><b>'+htmlEscape(statusText(n&&n.status))+'</b><p>'+htmlEscape(msg||'Уведомление')+'</p>'+(when?'<small>'+htmlEscape(when)+'</small>':'')+'</div>';
  };
  window.loadNotifications=async function(offset=0,append=false){
    const box=document.getElementById('notificationsData');
    if(!box)return;
    const authed=(typeof window.rgRequireAuth==='function') ? await window.rgRequireAuth() : (typeof auth==='function' ? await auth() : true);
    if(!authed){box.innerHTML='<div class="notification-empty">Откройте приложение через бота MAX.</div>';return;}
    if(!append)box.innerHTML='';
    try{
      const r=await fetch('/api/me/notifications?limit=40&offset='+Number(offset||0),{cache:'no-store'});
      const rows=await r.json().catch(()=>[]);
      if(!r.ok)throw new Error((rows&&rows.error)||'Не удалось открыть уведомления');
      const listRows=Array.isArray(rows)?rows:[];
      const hasMore=r.headers.get('X-RandGoRus-Has-More')==='1';
      const nextOffset=Number(r.headers.get('X-RandGoRus-Next-Offset')||0);
      let list=document.getElementById('rgNotificationsList');
      if(!append){
        if(!listRows.length){box.innerHTML='<div class="notification-empty">🔔 Уведомлений пока нет.</div>';return;}
        box.innerHTML='<div id="rgNotificationsList" class="notifications-list">'+listRows.map(window.rgNotificationHtml).join('')+'</div>';
      }else if(list){
        list.insertAdjacentHTML('beforeend',listRows.map(window.rgNotificationHtml).join(''));
      }
      document.getElementById('rgMoreNotifications')?.remove();
      if(hasMore)box.insertAdjacentHTML('beforeend','<button id="rgMoreNotifications" type="button" class="create-btn secondary" onclick="loadNotifications('+nextOffset+',true)">ПОКАЗАТЬ ЕЩЁ</button>');
    }catch(e){
      console.error('loadNotifications v37:',e);
      if(!append)box.innerHTML='<div class="notification-empty">'+htmlEscape(e.message||'Ошибка')+'</div>';
      else if(typeof showNotice==='function')showNotice(e.message||'Ошибка');
    }
  };
  function bindSilentNotifications(){
    const btn=document.querySelector('[data-view="notificationsView"]');
    if(!btn)return;
    btn.onclick=function(){
      const box=document.getElementById('notificationsData');
      if(box)box.innerHTML='';
      setTimeout(function(){window.loadNotifications(0,false);},20);
      return true;
    };
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bindSilentNotifications,{once:true});else bindSilentNotifications();
  setTimeout(bindSilentNotifications,300);
  setTimeout(bindSilentNotifications,1200);
})();


// RandGoRus notifications no blink v47
(function(){
  let rgNotifBusy=false;
  let rgNotifToken=0;
  let rgNotifCacheHtml='';

  function htmlEscape(value){
    return String(value ?? '').replace(/[&<>"']/g,function(ch){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch] || ch;
    });
  }
  function cleanText(text){
    return String(text||'')
      .replace(/<br\s*\/?>/gi,'\n')
      .replace(/<\/p>/gi,'\n')
      .replace(/<[^>]+>/g,'')
      .replace(/&nbsp;/g,' ')
      .trim();
  }
  function statusText(status){
    status=String(status||'');
    if(status==='sent')return '✅ Отправлено';
    if(status==='pending'||status==='sending')return '⏳ В очереди';
    if(status==='failed')return '⚠️ Не доставлено';
    return status || 'Уведомление';
  }
  function formatMsk(value){
    const raw=String(value||'').trim();
    if(!raw)return '';
    const m=/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(raw);
    if(m)return m[3]+'.'+m[2]+'.'+m[1]+' '+m[4]+':'+m[5]+' МСК';
    return /МСК$/i.test(raw) ? raw : raw+' МСК';
  }
  function notificationHtml(n){
    const msg=cleanText(n && n.message || '');
    const when=formatMsk((n&&n.sent_at_msk)||(n&&n.created_at_msk)||(n&&n.sent_at)||(n&&n.created_at)||'');
    return '<div class="notification-item"><b>'+htmlEscape(statusText(n&&n.status))+'</b><p>'+htmlEscape(msg||'Уведомление')+'</p>'+(when?'<small>'+htmlEscape(when)+'</small>':'')+'</div>';
  }
  function openView(){
    const view=document.getElementById('notificationsView');
    const btn=document.querySelector('[data-view="notificationsView"]');
    if(!view)return;
    document.querySelectorAll('.nav button').forEach(x=>x.classList.remove('active'));
    if(btn)btn.classList.add('active');
    document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
    view.classList.add('active');
    const box=document.getElementById('notificationsData');
    if(box && !box.innerHTML.trim() && rgNotifCacheHtml)box.innerHTML=rgNotifCacheHtml;
  }

  window.rgNotificationHtml=notificationHtml;
  window.rgFormatMskWhen=formatMsk;
  window.loadNotifications=async function(offset=0,append=false){
    const box=document.getElementById('notificationsData');
    if(!box)return;
    if(rgNotifBusy && !append)return;
    const token=++rgNotifToken;
    rgNotifBusy=true;
    try{
      const authed=(typeof window.rgRequireAuth==='function') ? await window.rgRequireAuth() : (typeof auth==='function' ? await auth() : true);
      if(token!==rgNotifToken && !append)return;
      if(!authed){
        const html='<div class="notification-empty">Откройте приложение через бота MAX.</div>';
        if(box.innerHTML!==html)box.innerHTML=html;
        rgNotifCacheHtml=html;
        return;
      }
      const r=await fetch('/api/me/notifications?limit=40&offset='+Number(offset||0),{cache:'no-store'});
      const rows=await r.json().catch(()=>[]);
      if(token!==rgNotifToken && !append)return;
      if(!r.ok)throw new Error((rows && rows.error) || 'Не удалось открыть уведомления');
      const listRows=Array.isArray(rows)?rows:[];
      const hasMore=r.headers.get('X-RandGoRus-Has-More')==='1';
      const nextOffset=Number(r.headers.get('X-RandGoRus-Next-Offset')||0);
      document.getElementById('rgMoreNotifications')?.remove();
      if(!append){
        const html=listRows.length
          ? '<div id="rgNotificationsList" class="notifications-list">'+listRows.map(notificationHtml).join('')+'</div>'
          : '<div class="notification-empty">🔔 Уведомлений пока нет.</div>';
        if(box.innerHTML!==html)box.innerHTML=html;
        rgNotifCacheHtml=html;
      }else{
        let list=document.getElementById('rgNotificationsList');
        if(!list){
          box.innerHTML='<div id="rgNotificationsList" class="notifications-list"></div>';
          list=document.getElementById('rgNotificationsList');
        }
        list.insertAdjacentHTML('beforeend',listRows.map(notificationHtml).join(''));
        rgNotifCacheHtml=box.innerHTML;
      }
      if(hasMore)box.insertAdjacentHTML('beforeend','<button id="rgMoreNotifications" type="button" class="create-btn secondary" onclick="loadNotifications('+nextOffset+',true)">ПОКАЗАТЬ ЕЩЁ</button>');
    }catch(e){
      console.error('loadNotifications v47:',e);
      if(!append){
        const html='<div class="notification-empty">'+htmlEscape(e.message||'Ошибка')+'</div>';
        if(box.innerHTML!==html)box.innerHTML=html;
      }else if(typeof showNotice==='function')showNotice(e.message||'Ошибка');
    }finally{
      if(token===rgNotifToken)rgNotifBusy=false;
    }
  };

  document.addEventListener('click',function(e){
    const btn=e.target?.closest?.('[data-view="notificationsView"]');
    if(!btn)return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    openView();
    window.loadNotifications(0,false);
    return false;
  },true);

  function boot(){
    const btn=document.querySelector('[data-view="notificationsView"]');
    if(btn)btn.onclick=null;
    if(document.getElementById('notificationsView')?.classList.contains('active'))window.loadNotifications(0,false);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
  setTimeout(boot,600);
})();


// RandGoRus notifications steady screen v48
(function(){
  let busy=false;
  let lastLoadAt=0;
  let lastHtml='';
  let token=0;

  function htmlEscape(value){
    return String(value ?? '').replace(/[&<>"']/g,function(ch){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch] || ch;
    });
  }
  function cleanText(text){
    return String(text||'')
      .replace(/<br\s*\/?>/gi,'\n')
      .replace(/<\/p>/gi,'\n')
      .replace(/<[^>]+>/g,'')
      .replace(/&nbsp;/g,' ')
      .trim();
  }
  function statusText(status){
    status=String(status||'');
    if(status==='sent')return '✅ Отправлено';
    if(status==='pending'||status==='sending')return '⏳ В очереди';
    if(status==='failed')return '⚠️ Не доставлено';
    return status || 'Уведомление';
  }
  function formatMsk(value){
    const raw=String(value||'').trim();
    if(!raw)return '';
    const m=/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(raw);
    if(m)return m[3]+'.'+m[2]+'.'+m[1]+' '+m[4]+':'+m[5]+' МСК';
    return /МСК$/i.test(raw) ? raw : raw+' МСК';
  }
  function card(n){
    const msg=cleanText(n && n.message || '');
    const when=formatMsk((n&&n.sent_at_msk)||(n&&n.created_at_msk)||(n&&n.sent_at)||(n&&n.created_at)||'');
    return '<div class="notification-item"><b>'+htmlEscape(statusText(n&&n.status))+'</b><p>'+htmlEscape(msg||'Уведомление')+'</p>'+(when?'<small>'+htmlEscape(when)+'</small>':'')+'</div>';
  }
  function render(rows,hasMore,nextOffset,append){
    const box=document.getElementById('notificationsData');
    if(!box)return;
    const listRows=Array.isArray(rows)?rows:[];
    if(append){
      let list=document.getElementById('rgNotificationsList');
      if(!list){
        box.innerHTML='<div id="rgNotificationsList" class="notifications-list"></div>';
        list=document.getElementById('rgNotificationsList');
      }
      list.insertAdjacentHTML('beforeend',listRows.map(card).join(''));
      document.getElementById('rgMoreNotifications')?.remove();
      if(hasMore)box.insertAdjacentHTML('beforeend','<button id="rgMoreNotifications" type="button" class="create-btn secondary" onclick="loadNotifications('+Number(nextOffset||0)+',true)">ПОКАЗАТЬ ЕЩЁ</button>');
      lastHtml=box.innerHTML;
      return;
    }
    const html=listRows.length
      ? '<div id="rgNotificationsList" class="notifications-list">'+listRows.map(card).join('')+'</div>'+(hasMore?'<button id="rgMoreNotifications" type="button" class="create-btn secondary" onclick="loadNotifications('+Number(nextOffset||0)+',true)">ПОКАЗАТЬ ЕЩЁ</button>':'')
      : '<div class="notification-empty">🔔 Уведомлений пока нет.</div>';
    if(box.innerHTML.trim()!==html.trim()){
      const hasOldContent=!!box.innerHTML.trim();
      if(!hasOldContent)box.innerHTML=html;
      else window.requestAnimationFrame(function(){
        const active=document.getElementById('notificationsView')?.classList.contains('active');
        if(active && box.innerHTML.trim()!==html.trim())box.innerHTML=html;
      });
    }
    lastHtml=html;
  }
  function openNotificationsView(){
    const view=document.getElementById('notificationsView');
    const btn=document.querySelector('[data-view="notificationsView"]');
    if(!view)return;
    document.querySelectorAll('.nav button').forEach(x=>x.classList.remove('active'));
    if(btn)btn.classList.add('active');
    document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
    view.classList.add('active');
    const box=document.getElementById('notificationsData');
    if(box && !box.innerHTML.trim() && lastHtml)box.innerHTML=lastHtml;
  }

  window.rgNotificationHtml=card;
  window.rgFormatMskWhen=formatMsk;
  window.loadNotifications=async function(offset=0,append=false,force=false){
    const box=document.getElementById('notificationsData');
    if(!box)return;
    if(busy && !append)return;
    if(!append && !force && box.innerHTML.trim() && Date.now()-lastLoadAt<60000)return;
    const myToken=++token;
    busy=true;
    try{
      const authed=(typeof window.rgRequireAuth==='function') ? await window.rgRequireAuth() : (typeof auth==='function' ? await auth() : true);
      if(myToken!==token && !append)return;
      if(!authed){
        const html='<div class="notification-empty">Откройте приложение через бота MAX.</div>';
        if(!box.innerHTML.trim())box.innerHTML=html;
        lastHtml=html;
        return;
      }
      const r=await fetch('/api/me/notifications?limit=40&offset='+Number(offset||0),{cache:'no-store'});
      const rows=await r.json().catch(()=>[]);
      if(myToken!==token && !append)return;
      if(!r.ok)throw new Error((rows&&rows.error)||'Не удалось открыть уведомления');
      const hasMore=r.headers.get('X-RandGoRus-Has-More')==='1';
      const nextOffset=Number(r.headers.get('X-RandGoRus-Next-Offset')||0);
      render(rows,hasMore,nextOffset,append);
      lastLoadAt=Date.now();
    }catch(e){
      console.error('loadNotifications v48:',e);
      if(!append && !box.innerHTML.trim())box.innerHTML='<div class="notification-empty">'+htmlEscape(e.message||'Ошибка')+'</div>';
      else if(append && typeof showNotice==='function')showNotice(e.message||'Ошибка');
    }finally{
      if(myToken===token)busy=false;
    }
  };

  document.addEventListener('click',function(e){
    const btn=e.target?.closest?.('[data-view="notificationsView"]');
    if(!btn)return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    openNotificationsView();
    const box=document.getElementById('notificationsData');
    if(!box || !box.innerHTML.trim())window.loadNotifications(0,false,true);
    else setTimeout(function(){window.loadNotifications(0,false,false);},500);
    return false;
  },true);

  function neutralizeOldHandlers(){
    const btn=document.querySelector('[data-view="notificationsView"]');
    if(btn)btn.onclick=null;
    const box=document.getElementById('notificationsData');
    if(box && box.innerHTML.trim())lastHtml=box.innerHTML;
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',neutralizeOldHandlers,{once:true});else neutralizeOldHandlers();
  setTimeout(neutralizeOldHandlers,600);
  setTimeout(neutralizeOldHandlers,1500);
  setTimeout(neutralizeOldHandlers,3000);
})();


// RandGoRus five product features v56
(function(){
  function notice(t){ if(typeof showNotice==='function')showNotice(t); else alert(t); }
  function esc(v){return String(v??'').replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  window.openGiveawayStats=async function(id){
    id=Number(id);
    const modal=document.getElementById('modal'),box=document.getElementById('modalContent');
    if(!modal||!box)return;
    try{
      if(typeof window.rgRequireAuth==='function' && !(await window.rgRequireAuth()))return;
      box.innerHTML='<p class="profile-empty-message">Загрузка…</p>';modal.classList.add('show');
      const r=await fetch('/api/giveaways/'+id+'/stats',{cache:'no-store'});
      const d=await r.json().catch(()=>({}));
      if(!r.ok)throw Error(d.error||'Не удалось открыть статистику');
      const g=d.giveaway||{},s=d.stats||{};
      box.innerHTML='<h2>📊 Статистика розыгрыша</h2><div class="admin-item"><b>🎁 '+esc(g.title||'Розыгрыш')+'</b><p>📌 Статус: '+esc(g.status||'—')+'</p><p>👀 Просмотры: '+Number(s.views||0)+'</p><p>👤 Уникальные просмотры: '+Number(s.unique_views||0)+'</p><p>🎉 Участников: '+Number(s.participants||0)+'</p><p>✅ Нажатий участия: '+Number(s.join_clicks||0)+'</p><p>🏆 Победителей: '+Number(s.winners||0)+'</p><p>💬 Сообщений: '+Number(s.messages||0)+'</p><p>⚠️ Жалоб: '+Number(s.reports||0)+'</p><p>📢 Канал RandGoRus: '+(g.main_channel_published_at?'✅ опубликовано '+esc(g.main_channel_published_at):'—')+'</p>'+(g.rejection_reason?'<p>❌ Причина отклонения: '+esc(g.rejection_reason)+'</p>':'')+'</div>';
    }catch(e){box.innerHTML='<p class="profile-empty-message">'+esc(e.message||'Ошибка')+'</p>';}
  };

  const oldAdminSetStatus=window.adminSetStatus;
  window.adminSetStatus=async function(id,status,btn){
    id=Number(id);status=String(status||'');
    if(status==='rejected'){
      const reason=prompt('Укажите причину отклонения/снятия с публикации','Непонятные условия розыгрыша');
      if(!String(reason||'').trim())return notice('Причина обязательна');
      const oldText=btn?.textContent||'';
      try{
        if(btn){btn.disabled=true;btn.textContent='⏳';}
        if(typeof window.rgRequireAuth==='function' && !(await window.rgRequireAuth()))return;
        const r=await fetch('/api/admin/giveaways/'+id+'/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({status,reason:String(reason).trim()}),cache:'no-store'});
        const d=await r.json().catch(()=>({}));
        if(!r.ok)throw Error(d.error||'Не удалось изменить статус');
        notice('❌ Розыгрыш отклонён');
        if(typeof window.loadAdmin==='function')await window.loadAdmin();
        if(typeof window.rgReloadAdminWindow==='function')await window.rgReloadAdminWindow();
        if(typeof window.loadCatalog==='function')window.loadCatalog();
      }catch(e){notice(e.message||'Ошибка модерации');}
      finally{if(btn){btn.disabled=false;btn.textContent=oldText;}}
      return;
    }
    if(typeof oldAdminSetStatus==='function')return oldAdminSetStatus(id,status,btn);
  };

  function addStatsButtons(){
    document.querySelectorAll('.profile-contest-item').forEach(function(card){
      if(card.dataset.rgStatsButton==='1')return;
      const m=String(card.getAttribute('onclick')||'').match(/show\((\d+)\)/);
      if(!m)return;
      card.dataset.rgStatsButton='1';
      card.insertAdjacentHTML('beforeend','<button type="button" class="secondary" style="margin-top:7px" onclick="event.stopPropagation();openGiveawayStats('+Number(m[1])+')">📊 СТАТИСТИКА</button>');
    });
  }
  document.addEventListener('click',function(){setTimeout(addStatsButtons,250);},true);
  setInterval(addStatsButtons,1200).unref?.();
})();



// RandGoRus stable view switching without vertical jumps v65
(function(){
  function freezeRootScroll(){
    try{document.documentElement.scrollTop=0;document.body.scrollTop=0;}catch{}
  }
  function setActiveView(id){
    const view=document.getElementById(id);
    if(!view)return false;
    document.querySelectorAll('.view').forEach(function(v){v.classList.remove('active');});
    view.classList.add('active');
    document.querySelectorAll('.nav button').forEach(function(b){b.classList.remove('active');});
    document.querySelector('.nav button[data-view="'+id+'"]')?.classList.add('active');
    freezeRootScroll();
    return true;
  }
  window.rgStableSwitchView=setActiveView;
  document.addEventListener('click',function(e){
    const btn=e.target?.closest?.('.nav button[data-view]');
    if(!btn)return;
    const id=String(btn.getAttribute('data-view')||'');
    if(!id || !document.getElementById(id))return;
    if(id==='createView')return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    setActiveView(id);
    if(id==='homeView' && typeof window.loadCatalog==='function')window.loadCatalog();
    if(id==='participationsView' && typeof window.loadParticipationsCards==='function')window.loadParticipationsCards();
    if(id==='notificationsView' && typeof window.loadNotifications==='function')window.loadNotifications(0,false,false);
    if(id==='profileView' && typeof window.loadProfile==='function')window.loadProfile();
    if(id==='adminView' && typeof window.loadAdmin==='function')window.loadAdmin();
    if(id==='createView' && typeof window.loadChannelOptions==='function')window.loadChannelOptions();
    freezeRootScroll();
    return false;
  },true);
  const nativeScrollTo=window.scrollTo ? window.scrollTo.bind(window) : null;
  window.scrollTo=function(){
    if(nativeScrollTo)nativeScrollTo(0,0);
    freezeRootScroll();
  };
  window.addEventListener('resize',freezeRootScroll,{passive:true});
  window.addEventListener('orientationchange',function(){setTimeout(freezeRootScroll,80);setTimeout(freezeRootScroll,300);},{passive:true});
  setInterval(freezeRootScroll,1000).unref?.();
  freezeRootScroll();
})();


// RandGoRus legal back to documents list v71
(function(){
  function reopenDocumentsList(){
    try{
      if(typeof window.closeLegalWindow==='function')window.closeLegalWindow();
      else{
        const win=document.getElementById('legalWindow');
        const frame=document.getElementById('legalWindowFrame');
        if(win)win.classList.remove('show');
        if(frame)frame.src='about:blank';
      }
      setTimeout(function(){
        if(typeof window.openProfileDocuments==='function')window.openProfileDocuments();
        const profile=document.getElementById('profileWindow');
        if(profile){profile.classList.add('show');profile.style.display='flex';profile.setAttribute('aria-hidden','false');}
      },30);
    }catch(e){
      if(typeof window.openProfileDocuments==='function')window.openProfileDocuments();
    }
  }
  window.rgBackToDocumentsList=reopenDocumentsList;
  function wireLegalBackButton(){
    const win=document.getElementById('legalWindow');
    const box=win?.querySelector?.('.rg-legal-window-box') || win?.querySelector?.('.modalbox');
    const frame=document.getElementById('legalWindowFrame');
    if(!win||!box||!frame)return;
    let btn=document.getElementById('rgLegalBackToDocs');
    if(!btn){
      btn=document.createElement('button');
      btn.id='rgLegalBackToDocs';
      btn.type='button';
      btn.className='rg-legal-back-btn';
      btn.textContent='← Назад к документам';
      box.insertBefore(btn,frame);
    }
    btn.onclick=function(e){
      e?.preventDefault?.();
      e?.stopPropagation?.();
      reopenDocumentsList();
      return false;
    };
    btn.style.display='block';
  }
  const prevOpen=window.openLegalDocument;
  window.openLegalDocument=function(){
    const result=typeof prevOpen==='function' ? prevOpen.apply(this,arguments) : false;
    setTimeout(wireLegalBackButton,0);
    setTimeout(wireLegalBackButton,120);
    return result;
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',wireLegalBackButton,{once:true});else wireLegalBackButton();
})();

// RandGoRus admin reports, stable create nav, clean stats v72
(function(){
  const esc=v=>window.escapeHtml?window.escapeHtml(v):String(v??'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
  function setView(id){
    const view=document.getElementById(id); if(!view)return false;
    document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
    view.classList.add('active');
    document.querySelectorAll('.nav button').forEach(b=>b.classList.remove('active'));
    document.querySelector('.nav button[data-view="'+id+'"]')?.classList.add('active');
    try{document.documentElement.scrollTop=0;document.body.scrollTop=0;}catch{}
    return true;
  }
  document.addEventListener('click',async function(e){
    const btn=e.target?.closest?.('.nav button[data-view]');
    if(!btn)return;
    const id=String(btn.getAttribute('data-view')||'');
    if(!id||!document.getElementById(id))return;
    e.preventDefault();e.stopPropagation();e.stopImmediatePropagation();
    if(id==='createView'){
      if(typeof window.rgRequireAuth==='function' && !(await window.rgRequireAuth()))return false;
      let accepted=false;
      try{
        if(typeof window.rgOrganizerLegalAccepted==='function')accepted=await window.rgOrganizerLegalAccepted();
        else{
          await window.rgAuthReady;
          const r=await fetch('/api/legal/status',{cache:'no-store'});
          const d=await r.json().catch(()=>({}));
          accepted=!!(r.ok&&d.version==='2026-09-12-r3'&&d.accepted?.['giveaway-rules']&&d.accepted?.['organizer-terms']);
        }
      }catch{accepted=false;}
      if(!accepted){
        if(typeof window.rgOpenOrganizerLegalGate==='function')window.rgOpenOrganizerLegalGate(btn);
        else if(typeof showNotice==='function')showNotice('Перед созданием розыгрыша примите правила организатора');
        return false;
      }
    }
    setView(id);
    if(id==='homeView'&&typeof window.loadCatalog==='function')window.loadCatalog();
    if(id==='createView'&&typeof window.loadChannelOptions==='function')window.loadChannelOptions();
    if(id==='participationsView'&&typeof window.loadParticipationsCards==='function')window.loadParticipationsCards();
    if(id==='notificationsView'&&typeof window.loadNotifications==='function')window.loadNotifications(0,false,false);
    if(id==='profileView'&&typeof window.loadProfile==='function')window.loadProfile();
    if(id==='adminView'&&typeof window.loadAdmin==='function')window.loadAdmin();
    return false;
  },true);

  function ensureAdminReportsButton(){
    const actions=document.querySelector('#adminView .admin-actions'); if(!actions)return;
    let btn=document.getElementById('adminReportsBtn');
    if(!btn){
      btn=document.createElement('button');
      btn.id='adminReportsBtn';
      btn.type='button';
      btn.className='create-btn secondary';
      btn.textContent='⚠️ Жалобы';
      actions.insertBefore(btn,document.getElementById('adminSystemBtn')||null);
    }
    if(btn.dataset.boundReports==='1')return;
    btn.dataset.boundReports='1';
    btn.addEventListener('click',async function(e){
      e.preventDefault();e.stopPropagation();
      if(typeof window.openAdminWindow==='function')await window.openAdminWindow('⚠️ Жалобы','loadAdminReports',btn);
      else if(typeof window.loadAdminReports==='function')await window.loadAdminReports();
    },true);
  }

  function ensureAdminFeedbackButton(){
    const actions=document.querySelector('#adminView .admin-actions'); if(!actions)return;
    let btn=document.getElementById('adminFeedbackBtn');
    if(!btn){
      btn=document.createElement('button');btn.id='adminFeedbackBtn';btn.type='button';btn.className='create-btn secondary';btn.textContent='💬 Обратная связь';
      actions.insertBefore(btn,document.getElementById('adminSystemBtn')||null);
    }
    if(btn.dataset.boundFeedback==='1')return;
    btn.dataset.boundFeedback='1';
    btn.addEventListener('click',async function(e){e.preventDefault();e.stopPropagation();if(typeof window.openAdminWindow==='function')await window.openAdminWindow('💬 Обратная связь','loadAdminFeedback',btn);else await window.loadAdminFeedback();},true);
  }

  function reportCard(r){
    const profile=r.reporter_profile_url?'<a class="admin-contact" href="'+esc(r.reporter_profile_url)+'" target="_blank" rel="noopener">👤 Открыть профиль жалобщика</a>':'';
    return '<div class="admin-item">'+
      '<span class="admin-status rejected">⚠️ Жалоба</span>'+ 
      '<h4>'+esc(r.title||'Розыгрыш удалён или не найден')+'</h4>'+ 
      '<p>🎁 '+esc(r.prize||'—')+'</p>'+ 
      '<p>📌 Статус розыгрыша: '+esc(r.giveaway_status||'—')+'</p>'+ 
      '<p>👤 Жалоба от: '+esc(r.reporter_name||r.user_id||'—')+'</p>'+ 
      '<p>🕒 '+esc(r.created_at||'—')+'</p>'+ 
      '<p>📋 Причина: '+esc(r.reason_text||r.reason_code||'—')+'</p>'+ 
      profile+
      '<div class="admin-buttons"><button class="admin-edit" type="button" onclick="openContestPage('+Number(r.giveaway_id)+')">👀 Открыть розыгрыш</button><button class="done" type="button" onclick="closeAdminReport('+Number(r.id)+')">✅ Закрыть жалобу</button><button class="no" type="button" onclick="adminSetStatus('+Number(r.giveaway_id)+',\'rejected\')">❌ Отклонить розыгрыш</button></div>'+ 
      '</div>';
  }
  async function loadAdminReportsPage(offset=0,append=false){
    const box=(document.getElementById('adminWindow')?.classList.contains('show')?document.getElementById('adminWindowContent'):document.getElementById('adminContent'));
    if(!box)return;
    await window.rgAuthReady;
    const r=await fetch('/api/admin/reports?limit=50&offset='+Number(offset),{cache:'no-store'});
    const rows=await r.json().catch(()=>[]);
    if(!r.ok)throw Error(rows.error||'Не удалось загрузить жалобы');
    const hasMore=r.headers.get('X-RandGoRus-Has-More')==='1';
    const next=Number(r.headers.get('X-RandGoRus-Next-Offset')||0);
    if(!append)box.innerHTML='<h3 style="grid-column:1/-1">⚠️ Жалобы пользователей</h3>'+(rows.length?'<div id="rgAdminReportRows">'+rows.map(reportCard).join('')+'</div>':'<p class="profile-empty-message">✅ Открытых жалоб нет.</p>');
    else document.getElementById('rgAdminReportRows')?.insertAdjacentHTML('beforeend',rows.map(reportCard).join(''));
    document.getElementById('rgMoreAdminReports')?.remove();
    if(hasMore)box.insertAdjacentHTML('beforeend','<button id="rgMoreAdminReports" type="button" class="create-btn secondary" onclick="loadMoreAdminReports('+next+')">ПОКАЗАТЬ ЕЩЁ</button>');
  }
  window.loadAdminReports=async function(){try{await loadAdminReportsPage(0,false);}catch(e){const box=document.getElementById('adminWindowContent')||document.getElementById('adminContent');if(box)box.innerHTML='<p>Ошибка: '+esc(e.message)+'</p>';}};
  window.loadMoreAdminReports=async function(offset){const b=document.getElementById('rgMoreAdminReports');if(b){b.disabled=true;b.textContent='…';}try{await loadAdminReportsPage(Number(offset)||0,true);}catch(e){if(b){b.disabled=false;b.textContent='ПОКАЗАТЬ ЕЩЁ';}showNotice(e.message||'Ошибка');}};
  window.closeAdminReport=async function(id){
    try{await window.rgAuthReady;const r=await fetch('/api/admin/reports/'+Number(id)+'/close',{method:'POST',cache:'no-store'});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Не удалось закрыть жалобу');showNotice('Жалоба закрыта ✓');await window.loadAdminReports();if(typeof window.loadAdmin==='function')window.loadAdmin();}catch(e){showNotice(e.message||'Ошибка');}
  };

  function feedbackAdminCard(r){
    const labels={question:'❓ Вопрос',idea:'💡 Предложение',bug:'🐞 Ошибка',other:'💬 Другое'};
    const profile=r.user_profile_url?'<a class="admin-contact" href="'+esc(r.user_profile_url)+'" target="_blank" rel="noopener">👤 Открыть профиль пользователя</a>':'';
    const reply=r.admin_reply?'<div style="margin-top:8px;padding:9px;border:1px solid rgba(212,175,55,.28);border-radius:9px"><b>Ваш ответ</b><p>'+esc(r.admin_reply)+'</p></div>':'';
    return '<div class="admin-item"><span class="admin-status active">💬 Обращение</span><h4>'+esc(labels[r.category]||labels.other)+'</h4><p>👤 '+esc(r.user_name||r.user_id||'—')+'</p><p>🕒 '+esc(r.created_at||'—')+'</p><p>'+esc(r.message||'')+'</p>'+profile+reply+'<div class="admin-buttons"><button class="admin-edit" type="button" onclick="adminReplyFeedback('+Number(r.id)+')">✍️ Ответить</button><button class="done" type="button" onclick="closeAdminFeedback('+Number(r.id)+')">✅ Закрыть</button></div></div>';
  }
  async function loadAdminFeedbackPage(offset=0,append=false){
    const box=(document.getElementById('adminWindow')?.classList.contains('show')?document.getElementById('adminWindowContent'):document.getElementById('adminContent'));if(!box)return;
    await window.rgAuthReady;
    const r=await fetch('/api/admin/feedback?limit=50&offset='+Number(offset),{cache:'no-store'}),rows=await r.json().catch(()=>[]);
    if(!r.ok)throw Error(rows.error||'Не удалось загрузить обращения');
    const hasMore=r.headers.get('X-RandGoRus-Has-More')==='1',next=Number(r.headers.get('X-RandGoRus-Next-Offset')||0);
    if(!append)box.innerHTML='<h3 style="grid-column:1/-1">💬 Обратная связь</h3>'+(rows.length?'<div id="rgAdminFeedbackRows">'+rows.map(feedbackAdminCard).join('')+'</div>':'<p class="profile-empty-message">Новых обращений нет.</p>');
    else document.getElementById('rgAdminFeedbackRows')?.insertAdjacentHTML('beforeend',rows.map(feedbackAdminCard).join(''));
    document.getElementById('rgMoreAdminFeedback')?.remove();
    if(hasMore)box.insertAdjacentHTML('beforeend','<button id="rgMoreAdminFeedback" type="button" class="create-btn secondary" onclick="loadMoreAdminFeedback('+next+')">ПОКАЗАТЬ ЕЩЁ</button>');
  }
  window.loadAdminFeedback=async function(){try{await loadAdminFeedbackPage(0,false);}catch(e){const box=document.getElementById('adminWindowContent')||document.getElementById('adminContent');if(box)box.innerHTML='<p>Ошибка: '+esc(e.message)+'</p>';}};
  window.loadMoreAdminFeedback=async function(offset){try{await loadAdminFeedbackPage(Number(offset)||0,true);}catch(e){showNotice(e.message||'Ошибка');}};
  window.adminReplyFeedback=async function(id){
    const reply=String(prompt('Ответ пользователю:')||'').trim();if(!reply)return;
    try{const r=await fetch('/api/admin/feedback/'+Number(id)+'/reply',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reply}),cache:'no-store'}),d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Не удалось отправить ответ');showNotice('Ответ отправлен ✓');await window.loadAdminFeedback();}catch(e){showNotice(e.message||'Ошибка');}
  };
  window.closeAdminFeedback=async function(id){
    try{const r=await fetch('/api/admin/feedback/'+Number(id)+'/close',{method:'POST',cache:'no-store'}),d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Не удалось закрыть обращение');showNotice('Обращение закрыто ✓');await window.loadAdminFeedback();if(typeof window.loadAdmin==='function')window.loadAdmin();}catch(e){showNotice(e.message||'Ошибка');}
  };

  const oldStats=window.openGiveawayStats;
  window.openGiveawayStats=async function(id){
    try{
      const box=window.openProfileWindow?window.openProfileWindow('📊 Статистика розыгрыша','stats'):null;if(!box)return oldStats?oldStats(id):undefined;
      await window.rgAuthReady;
      const r=await fetch('/api/giveaways/'+Number(id)+'/stats',{cache:'no-store'}),d=await r.json().catch(()=>({}));
      if(!r.ok)throw Error(d.error||'Не удалось открыть статистику');
      const g=d.giveaway||{},s=d.stats||{};
      box.innerHTML='<h2>📊 Статистика розыгрыша</h2><div class="admin-item"><b>🎁 '+esc(g.title||'Розыгрыш')+'</b><p>📌 Статус: '+esc(g.status||'—')+'</p><p>👀 Просмотры: '+Number(s.views||0)+'</p><p>👤 Уникальные просмотры: '+Number(s.unique_views||0)+'</p><p>✅ Нажали участвовать: '+Number(s.join_clicks||0)+'</p><p>🎟️ Успешных участий: '+Number(s.successful_joins||0)+'</p><p>🎉 Участников сейчас: '+Number(s.participants||0)+'</p><p>🏆 Победителей: '+Number(s.winners||0)+'</p><p>💬 Сообщений: '+Number(s.messages||0)+'</p><p>⚠️ Жалоб: '+Number(s.reports||0)+'</p><p>📢 Канал RandGoRus: '+(g.main_channel_published_at?'✅ опубликовано '+esc(g.main_channel_published_at):'—')+'</p>'+(g.rejection_reason?'<p>❌ Причина отклонения: '+esc(g.rejection_reason)+'</p>':'')+'</div>';
    }catch(e){showNotice(e.message||'Ошибка статистики');}
  };

  function ensureAdminExtraButtons(){ensureAdminReportsButton();ensureAdminFeedbackButton();}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ensureAdminExtraButtons,{once:true});else ensureAdminExtraButtons();
  setTimeout(ensureAdminExtraButtons,500);
})();


// RandGoRus legal back source fix v72
(function(){
  const oldProfileDocs=window.openProfileDocuments;
  window.openProfileDocuments=function(){
    window.rgLegalBackSource='profile';
    return typeof oldProfileDocs==='function' ? oldProfileDocs.apply(this,arguments) : undefined;
  };
  function closeLegalOnly(){
    const win=document.getElementById('legalWindow');
    const frame=document.getElementById('legalWindowFrame');
    if(win)win.classList.remove('show');
    if(frame)frame.src='about:blank';
  }
  function currentLegalPath(){
    const frame=document.getElementById('legalWindowFrame');
    const src=String(frame?.getAttribute('src')||'');
    try{return new URL(src,location.origin).pathname;}catch{return src;}
  }
  function wireBack(){
    const win=document.getElementById('legalWindow');
    const box=win?.querySelector?.('.rg-legal-window-box')||win?.querySelector?.('.modalbox');
    const frame=document.getElementById('legalWindowFrame');
    if(!win||!box||!frame)return;
    let btn=document.getElementById('rgLegalBackToDocs');
    if(!btn){
      btn=document.createElement('button');
      btn.id='rgLegalBackToDocs';btn.type='button';btn.className='rg-legal-back-btn';btn.textContent='← Назад к документам';
      box.insertBefore(btn,frame);
    }
    const path=currentLegalPath();
    if(path==='/legal/'||path==='/legal') { btn.style.display='none'; return; }
    btn.style.display='block';
    btn.onclick=function(e){
      e?.preventDefault?.();e?.stopPropagation?.();
      const source=String(window.rgLegalBackSource||'profile');
      closeLegalOnly();
      setTimeout(function(){
        if(source==='public'){
          window.rgLegalBackSource='public';
          if(typeof window.openLegalDocument==='function')window.openLegalDocument('/legal/','Документы RandGoRus');
        }else if(typeof window.openProfileDocuments==='function')window.openProfileDocuments();
      },30);
      return false;
    };
  }
  const previousOpen=window.openLegalDocument;
  window.openLegalDocument=function(url,title){
    const safe=String(url||'');
    const profileOpen=document.getElementById('profileWindow')?.classList.contains('show');
    if(safe==='/legal/'||safe==='/legal')window.rgLegalBackSource='public';
    else if(!profileOpen && window.rgLegalBackSource!=='profile')window.rgLegalBackSource='public';
    const result=typeof previousOpen==='function'?previousOpen.apply(this,arguments):false;
    setTimeout(wireBack,0);setTimeout(wireBack,120);
    return result;
  };
})();


// RandGoRus close floating windows on every menu navigation v73
(function(){
  function closeFloatingWindows(){
    try{
      const main=document.getElementById('modal');
      if(main){main.classList.remove('show');delete main.dataset.rgMode;}
      const profile=document.getElementById('profileWindow');
      if(profile)profile.classList.remove('show');
      const admin=document.getElementById('adminWindow');
      if(admin)admin.classList.remove('show');
      const legal=document.getElementById('legalWindow');
      if(legal)legal.classList.remove('show');
      const frame=document.getElementById('legalWindowFrame');
      if(frame)frame.src='about:blank';
      const photo=document.getElementById('photoEditor');
      if(photo)photo.classList.remove('show');
      const mode=document.getElementById('rgModeWindow');
      if(mode){mode.classList.remove('show');mode.setAttribute('aria-hidden','true');mode.dataset.canClose='1';}
      document.querySelectorAll('.modal.show,.photo-editor.show').forEach(function(el){el.classList.remove('show');});
    }catch(e){}
  }
  window.rgCloseFloatingWindows=closeFloatingWindows;

  function isBottomMenuTarget(target){
    return !!target?.closest?.('.bottom .nav button');
  }
  ['pointerdown','touchstart','mousedown'].forEach(function(type){
    document.addEventListener(type,function(e){
      if(isBottomMenuTarget(e.target))closeFloatingWindows();
    },true);
  });

  const oldStable=window.rgStableSwitchView;
  window.rgStableSwitchView=function(id){
    closeFloatingWindows();
    return typeof oldStable==='function' ? oldStable.apply(this,arguments) : false;
  };

  const oldOrganizer=window.rgOpenOrganizerSection;
  window.rgOpenOrganizerSection=function(){
    closeFloatingWindows();
    return typeof oldOrganizer==='function' ? oldOrganizer.apply(this,arguments) : undefined;
  };

  const oldBackToHome=window.backToHome;
  if(typeof oldBackToHome==='function'){
    window.backToHome=function(){
      closeFloatingWindows();
      return oldBackToHome.apply(this,arguments);
    };
  }

  const oldOpenContestPage=window.openContestPage;
  if(typeof oldOpenContestPage==='function'){
    window.openContestPage=function(){
      closeFloatingWindows();
      return oldOpenContestPage.apply(this,arguments);
    };
  }
})();

// RandGoRus participation privacy notice style v74
(function(){
  const css = `
.rg-participation-legal{
  margin:8px 0 10px!important;
  padding:9px 10px!important;
  border:1px solid rgba(212,175,55,.22)!important;
  border-radius:10px!important;
  background:rgba(212,175,55,.07)!important;
  color:#cbbf9a!important;
  font-size:10.5px!important;
  line-height:1.35!important;
  text-align:left!important;
}`;
  let s=document.getElementById('rg-participation-privacy-notice-v74');
  if(!s){s=document.createElement('style');s.id='rg-participation-privacy-notice-v74';s.textContent=css;document.head.appendChild(s);}
})();


// RandGoRus organizer legal submit guard v75
(function(){
  async function organizerLegalAccepted(){
    try{
      if(typeof window.rgOrganizerLegalAccepted==='function')return !!(await window.rgOrganizerLegalAccepted());
      await window.rgAuthReady;
      const r=await fetch('/api/legal/status',{cache:'no-store'});
      const d=await r.json().catch(()=>({}));
      return !!(r.ok&&d.version==='2026-09-12-r3'&&d.accepted?.['giveaway-rules']&&d.accepted?.['organizer-terms']);
    }catch{return false;}
  }
  const previousCreate=window.createGiveaway;
  window.createGiveaway=async function(){
    if(typeof window.rgRequireAuth==='function' && !(await window.rgRequireAuth()))return false;
    if(!(await organizerLegalAccepted())){
      const btn=document.querySelector('#rgNavCreate')||document.querySelector('.nav button[data-view="createView"]');
      if(typeof window.rgOpenOrganizerLegalGate==='function')window.rgOpenOrganizerLegalGate(btn);
      else if(typeof showNotice==='function')showNotice('Перед созданием розыгрыша примите правила организатора');
      return false;
    }
    return typeof previousCreate==='function' ? previousCreate.apply(this,arguments) : false;
  };
})();


// RandGoRus profile avatar photo v76
(function(){
  function addStyle(){
    if(document.getElementById('rg-profile-avatar-photo-v76'))return;
    const s=document.createElement('style');
    s.id='rg-profile-avatar-photo-v76';
    s.textContent='.profile-avatar.has-photo{background:#111!important;border:1px solid rgba(212,175,55,.45)!important;box-shadow:0 0 18px rgba(212,175,55,.18)!important}.profile-avatar.has-photo img{display:block!important;width:100%!important;height:100%!important;object-fit:cover!important;border-radius:50%!important}';
    document.head.appendChild(s);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',addStyle,{once:true});else addStyle();
})();


// RandGoRus profile avatar no distortion v77
(function(){
  function ensureAvatarNoDistortionStyle(){
    if(document.getElementById('rg-profile-avatar-no-distortion-v77'))return;
    const s=document.createElement('style');
    s.id='rg-profile-avatar-no-distortion-v77';
    s.textContent='.profile-avatar{width:68px!important;height:68px!important;min-width:68px!important;min-height:68px!important;max-width:68px!important;max-height:68px!important;aspect-ratio:1/1!important;border-radius:50%!important;overflow:hidden!important;display:flex!important;align-items:center!important;justify-content:center!important}.profile-avatar.has-photo{background:#050505!important;border:1px solid rgba(212,175,55,.55)!important;box-shadow:0 0 18px rgba(212,175,55,.18)!important;padding:0!important}.profile-avatar.has-photo img{display:block!important;width:100%!important;height:100%!important;min-width:100%!important;min-height:100%!important;max-width:none!important;max-height:none!important;aspect-ratio:1/1!important;object-fit:contain!important;object-position:center center!important;border-radius:50%!important;background:#050505!important;transform:none!important}';
    document.head.appendChild(s);
  }
  function fixAvatarImage(){
    ensureAvatarNoDistortionStyle();
    const avatar=document.getElementById('profileAvatar');
    const img=avatar?.querySelector?.('img');
    if(!avatar||!img)return;
    avatar.classList.add('has-photo');
    img.style.width='100%';
    img.style.height='100%';
    img.style.objectFit='contain';
    img.style.objectPosition='center center';
    img.style.borderRadius='50%';
    img.style.background='#050505';
    img.style.transform='none';
  }
  const oldLoadProfile=window.loadProfile;
  window.loadProfile=async function(){
    const r=typeof oldLoadProfile==='function'?await oldLoadProfile.apply(this,arguments):undefined;
    fixAvatarImage();
    setTimeout(fixAvatarImage,50);
    setTimeout(fixAvatarImage,250);
    return r;
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){ensureAvatarNoDistortionStyle();setTimeout(fixAvatarImage,200);},{once:true});
  else{ensureAvatarNoDistortionStyle();setTimeout(fixAvatarImage,200);}
})();

// RandGoRus profile avatar full circle no stretch v78
(function(){
  function ensureAvatarFullCircleStyle(){
    let s=document.getElementById('rg-profile-avatar-full-circle-v78');
    if(!s){
      s=document.createElement('style');
      s.id='rg-profile-avatar-full-circle-v78';
      document.head.appendChild(s);
    }
    s.textContent='.profile-avatar{width:68px!important;height:68px!important;min-width:68px!important;min-height:68px!important;max-width:68px!important;max-height:68px!important;aspect-ratio:1/1!important;border-radius:50%!important;overflow:hidden!important;display:flex!important;align-items:center!important;justify-content:center!important}.profile-avatar.has-photo{background:#050505!important;border:1px solid rgba(212,175,55,.55)!important;box-shadow:0 0 18px rgba(212,175,55,.18)!important;padding:0!important}.profile-avatar.has-photo img{display:block!important;width:100%!important;height:100%!important;min-width:100%!important;min-height:100%!important;max-width:100%!important;max-height:100%!important;object-fit:cover!important;object-position:center center!important;border-radius:50%!important;background:#050505!important;transform:none!important}';
  }
  function applyAvatarFullCircle(){
    ensureAvatarFullCircleStyle();
    const avatar=document.getElementById('profileAvatar');
    const img=avatar?.querySelector?.('img');
    if(!avatar||!img)return;
    avatar.classList.add('has-photo');
    img.style.setProperty('width','100%','important');
    img.style.setProperty('height','100%','important');
    img.style.setProperty('object-fit','cover','important');
    img.style.setProperty('object-position','center center','important');
    img.style.setProperty('border-radius','50%','important');
    img.style.setProperty('transform','none','important');
  }
  const oldLoadProfile=window.loadProfile;
  if(typeof oldLoadProfile==='function'){
    window.loadProfile=async function(){
      const result=await oldLoadProfile.apply(this,arguments);
      setTimeout(applyAvatarFullCircle,0);
      setTimeout(applyAvatarFullCircle,120);
      return result;
    };
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>{ensureAvatarFullCircleStyle();setTimeout(applyAvatarFullCircle,100);},{once:true});
  else{ensureAvatarFullCircleStyle();setTimeout(applyAvatarFullCircle,100);}
})();


// RandGoRus giveaway photos fill window without distortion v79
(function(){
  function addGiveawayPhotoFillStyle(){
    if(document.getElementById('rg-giveaway-photo-fill-v79'))return;
    const s=document.createElement('style');
    s.id='rg-giveaway-photo-fill-v79';
    s.textContent=`
      #catalog .photo,
      .card .photo,
      .modal-photo:not(.empty-photo),
      .contest-photo,
      .photo-review img,
      #photoPreview,
      .participation-card>img,
      .rg-admin-photo,
      .admin-photo-btn img{
        overflow:hidden!important;
        background:#050505!important;
      }
      #catalog .photo img,
      .card .photo img,
      .modal-photo:not(.empty-photo),
      .contest-photo,
      .photo-review img,
      #photoPreview,
      .participation-card>img,
      .rg-admin-photo,
      .admin-photo-btn img{
        display:block!important;
        width:100%!important;
        height:100%!important;
        max-width:none!important;
        max-height:none!important;
        object-fit:cover!important;
        object-position:center center!important;
        transform:none!important;
      }
      #catalog .photo img,
      .card .photo img{
        min-width:100%!important;
        min-height:100%!important;
      }
    `;
    document.head.appendChild(s);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',addGiveawayPhotoFillStyle,{once:true});else addGiveawayPhotoFillStyle();
})();


// RandGoRus contest photo full image no crop v80
(function(){
  function addContestPhotoNoCropStyle(){
    if(document.getElementById('rg-contest-photo-no-crop-v80'))return;
    const s=document.createElement('style');
    s.id='rg-contest-photo-no-crop-v80';
    s.textContent=[
      '#catalog .photo,.photo,.modal-photo,.contest-photo,.photo-review img,#photoPreview,.participation-card>img,.participation-no-photo,.admin-photo-btn img,.rg-admin-photo{background:linear-gradient(135deg,#050505,#141006)!important;}',
      '#catalog .photo img,.photo img,.modal-photo:not(.empty-photo),.contest-photo,.photo-review img,#photoPreview,.participation-card>img,.admin-photo-btn img,.rg-admin-photo{object-fit:contain!important;object-position:center center!important;width:100%!important;height:100%!important;max-width:100%!important;max-height:100%!important;transform:none!important;}',
      '.modal-photo:not(.empty-photo),.contest-photo{background:#050505!important;}'
    ].join('');
    document.head.appendChild(s);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',addContestPhotoNoCropStyle,{once:true});else addContestPhotoNoCropStyle();
})();

// RandGoRus prize photos stretch to full window v81
(function(){
  function addPrizePhotoStretchStyle(){
    var old=document.getElementById('rg-prize-photo-stretch-fill-v81');
    if(old)old.remove();
    var s=document.createElement('style');
    s.id='rg-prize-photo-stretch-fill-v81';
    s.textContent=[
      '#catalog .photo,.photo,.modal-photo,.contest-photo,.photo-review img,#photoPreview,.participation-card>img,.participation-no-photo,.admin-photo-btn img,.rg-admin-photo{background:transparent!important;overflow:hidden!important}',
      '#catalog .photo img,.photo img,.modal-photo:not(.empty-photo),.contest-photo,.photo-review img,#photoPreview,.participation-card>img,.admin-photo-btn img,.rg-admin-photo{display:block!important;width:100%!important;height:100%!important;min-width:100%!important;min-height:100%!important;max-width:100%!important;max-height:100%!important;object-fit:fill!important;object-position:center center!important;transform:none!important}'
    ].join('');
    document.head.appendChild(s);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',addPrizePhotoStretchStyle,{once:true});else addPrizePhotoStretchStyle();
  window.addEventListener('load',addPrizePhotoStretchStyle,{once:true});
  setTimeout(addPrizePhotoStretchStyle,500);
  setTimeout(addPrizePhotoStretchStyle,1500);
})();


// RandGoRus create photo upload buttons layout v85
(function(){
  function addCreatePhotoButtonsStyle(){
    if(document.getElementById('rg-create-photo-buttons-v85'))return;
    const s=document.createElement('style');
    s.id='rg-create-photo-buttons-v85';
    s.textContent=[
      '#createView .photo-upload,#createView #photoEditBtn,#createView #photoReady,#createView #photoReview{position:relative!important;width:100%!important;max-width:100%!important;box-sizing:border-box!important;margin:8px 0!important;clear:both!important;float:none!important;transform:none!important;left:auto!important;right:auto!important;top:auto!important;bottom:auto!important;}',
      '#createView .photo-upload{display:flex!important;align-items:center!important;justify-content:center!important;min-height:48px!important;padding:0 14px!important;}',
      '#createView #photoReady{min-height:42px!important;padding:10px 12px!important;line-height:1.25!important;}',
      '#createView #photoReview{padding:10px!important;overflow:visible!important;}',
      '#createView #photoReview .photo-actions{display:grid!important;grid-template-columns:1fr!important;gap:8px!important;width:100%!important;margin:10px 0 0!important;align-items:stretch!important;position:relative!important;}',
      '#createView #photoReview .photo-actions button{position:static!important;display:flex!important;align-items:center!important;justify-content:center!important;width:100%!important;min-width:0!important;max-width:100%!important;min-height:44px!important;height:auto!important;margin:0!important;padding:10px 12px!important;box-sizing:border-box!important;white-space:normal!important;line-height:1.2!important;transform:none!important;z-index:auto!important;}',
      '#createView #photoReview small{display:block!important;margin-top:9px!important;clear:both!important;}',
      '@media(min-width:520px){#createView #photoReview .photo-actions{grid-template-columns:1fr 1fr!important;}}'
    ].join('');
    document.head.appendChild(s);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',addCreatePhotoButtonsStyle,{once:true});else addCreatePhotoButtonsStyle();
})();


// RandGoRus create photo step buttons separated v86
(function(){
  function addCreatePhotoStepSeparatedStyle(){
    var old=document.getElementById('rg-create-photo-step-separated-v86');
    if(old)old.remove();
    var s=document.createElement('style');
    s.id='rg-create-photo-step-separated-v86';
    s.textContent=[
      '#createView .create-wizard{overflow:visible!important;}',
      '#createView .wizard-step{position:relative!important;overflow:visible!important;}',
      '#createView .wizard-step.active{display:flex!important;flex-direction:column!important;align-items:stretch!important;gap:0!important;}',
      '#createView #photoReview{display:flex!important;flex-direction:column!important;align-items:stretch!important;gap:0!important;position:relative!important;z-index:1!important;overflow:visible!important;margin:12px 0 24px!important;padding:10px!important;}',
      '#createView #photoReview[style*="display: none"],#createView #photoReview[style*="display:none"]{display:none!important;}',
      '#createView #photoReview .photo-actions{display:grid!important;grid-template-columns:1fr!important;gap:12px!important;position:relative!important;z-index:3!important;width:100%!important;margin:14px 0 12px!important;padding:0!important;clear:both!important;}',
      '#createView #photoReview .photo-actions button{position:relative!important;z-index:4!important;width:100%!important;min-height:52px!important;height:auto!important;margin:0!important;padding:13px 12px!important;border-radius:12px!important;box-sizing:border-box!important;display:flex!important;align-items:center!important;justify-content:center!important;text-align:center!important;line-height:1.25!important;white-space:normal!important;transform:none!important;}',
      '#createView .wizard-nav{position:relative!important;z-index:2!important;display:grid!important;grid-template-columns:1fr 1fr!important;gap:14px!important;width:100%!important;margin:28px 0 4px!important;padding-top:14px!important;clear:both!important;border-top:1px solid rgba(212,175,55,.18)!important;}',
      '#createView .wizard-nav button{position:relative!important;z-index:2!important;min-height:52px!important;height:auto!important;margin:0!important;padding:12px 10px!important;border-radius:12px!important;box-sizing:border-box!important;display:flex!important;align-items:center!important;justify-content:center!important;line-height:1.2!important;white-space:normal!important;transform:none!important;}',
      '#createView .wizard-nav #wizBack[style*="hidden"]{pointer-events:none!important;}',
      '@media(max-width:430px){#createView .wizard-nav{gap:10px!important;margin-top:32px!important}#createView #photoReview .photo-actions{gap:10px!important;margin-bottom:16px!important}#createView #photoReview .photo-actions button,#createView .wizard-nav button{min-height:54px!important;font-size:13px!important}}'
    ].join('');
    document.head.appendChild(s);
  }
  function fixPhotoStepButtons(){
    addCreatePhotoStepSeparatedStyle();
    var review=document.getElementById('photoReview');
    var actions=review&&review.querySelector('.photo-actions');
    var nav=document.querySelector('#createView .wizard-nav');
    if(actions){
      actions.style.setProperty('position','relative','important');
      actions.style.setProperty('z-index','3','important');
      actions.style.setProperty('margin-bottom','16px','important');
    }
    if(nav){
      nav.style.setProperty('position','relative','important');
      nav.style.setProperty('z-index','2','important');
      nav.style.setProperty('margin-top','32px','important');
      nav.style.setProperty('clear','both','important');
    }
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',fixPhotoStepButtons,{once:true});else fixPhotoStepButtons();
  window.addEventListener('load',fixPhotoStepButtons,{once:true});
  document.addEventListener('change',function(e){if(e.target&&e.target.id==='cimage')setTimeout(fixPhotoStepButtons,250);},true);
  document.addEventListener('click',function(e){if(e.target&&e.target.closest&&e.target.closest('#photoReview,.wizard-nav,#photoEditBtn,.photo-upload'))setTimeout(fixPhotoStepButtons,80);},true);
  setTimeout(fixPhotoStepButtons,500);
  setTimeout(fixPhotoStepButtons,1500);
})();


// RandGoRus final photo step no-overlap v89
(function(){
  function ensurePhotoStepNoOverlapStyle(){
    var old=document.getElementById('rg-photo-step-no-overlap-v89');
    if(old)old.remove();
    var s=document.createElement('style');
    s.id='rg-photo-step-no-overlap-v89';
    s.textContent=[
      '#createView .create-wizard{display:flex!important;flex-direction:column!important;overflow:visible!important;}',
      '#createView .wizard-step{position:static!important;width:100%!important;max-width:100%!important;overflow:visible!important;transform:none!important;}',
      '#createView .wizard-step.active{display:flex!important;flex-direction:column!important;align-items:stretch!important;gap:10px!important;padding-bottom:20px!important;}',
      '#createView .wizard-step:not(.active){display:none!important;}',
      '#createView .photo-upload,#createView #photoEditBtn,#createView #photoReady,#createView #photoReview,#createView #photoReview img,#createView #photoReview small{position:static!important;left:auto!important;right:auto!important;top:auto!important;bottom:auto!important;float:none!important;clear:both!important;transform:none!important;width:100%!important;max-width:100%!important;box-sizing:border-box!important;}',
      '#createView #photoEditBtn{display:block;min-height:46px!important;margin:10px 0!important;padding:12px!important;}',
      '#createView #photoReady{min-height:42px!important;margin:10px 0!important;padding:11px 12px!important;text-align:center!important;}',
      '#createView #photoReview{margin:10px 0 18px!important;padding:10px!important;overflow:visible!important;z-index:auto!important;}',
      '#createView #photoReview .photo-actions{display:none!important;visibility:hidden!important;height:0!important;min-height:0!important;max-height:0!important;margin:0!important;padding:0!important;overflow:hidden!important;}',
      '#createView #photoReview .rg-photo-ready-note,#createView #photoReview small{display:block!important;margin:10px 0 0!important;color:#aeb9bf!important;line-height:1.35!important;text-align:center!important;font-size:11px!important;}',
      '#createView .wizard-nav{position:static!important;display:grid!important;grid-template-columns:1fr 1fr!important;gap:12px!important;width:100%!important;max-width:100%!important;margin:22px 0 6px!important;padding-top:14px!important;border-top:1px solid rgba(212,175,55,.22)!important;clear:both!important;z-index:auto!important;transform:none!important;box-sizing:border-box!important;}',
      '#createView .wizard-nav button{position:static!important;display:flex!important;align-items:center!important;justify-content:center!important;width:100%!important;min-width:0!important;min-height:50px!important;height:auto!important;margin:0!important;padding:12px 8px!important;box-sizing:border-box!important;white-space:normal!important;line-height:1.2!important;transform:none!important;z-index:auto!important;}',
      '@media(max-width:430px){#createView .wizard-nav{gap:10px!important;margin-top:24px!important}#createView .wizard-nav button{min-height:52px!important;font-size:13px!important}}'
    ].join('');
    document.head.appendChild(s);
  }
  function removeOldPhotoActionButtons(){
    ensurePhotoStepNoOverlapStyle();
    document.querySelectorAll('#createView #photoReview .photo-actions').forEach(function(el){el.remove();});
    var review=document.getElementById('photoReview');
    if(review && !review.querySelector('.rg-photo-ready-note')){
      var small=review.querySelector('small');
      if(small){small.classList.add('rg-photo-ready-note');small.textContent='Фото добавлено. Для изменения нажмите «Настроить фото» или выберите другое фото выше.';}
    }
    var nav=document.querySelector('#createView .wizard-nav');
    if(nav){
      nav.style.setProperty('position','static','important');
      nav.style.setProperty('display','grid','important');
      nav.style.setProperty('grid-template-columns','1fr 1fr','important');
      nav.style.setProperty('margin-top','24px','important');
      nav.style.setProperty('clear','both','important');
      nav.style.setProperty('transform','none','important');
    }
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',removeOldPhotoActionButtons,{once:true});else removeOldPhotoActionButtons();
  window.addEventListener('load',removeOldPhotoActionButtons,{once:true});
  document.addEventListener('change',function(e){if(e.target&&e.target.id==='cimage')setTimeout(removeOldPhotoActionButtons,250);},true);
  document.addEventListener('click',function(e){if(e.target&&e.target.closest&&e.target.closest('#createView'))setTimeout(removeOldPhotoActionButtons,80);},true);
  setTimeout(removeOldPhotoActionButtons,500);
  setTimeout(removeOldPhotoActionButtons,1500);
})();

window.loadAdminAdvertising=async function(){
 const box=document.getElementById('adminWindowContent');if(!box)return;
 const places={home:'Главная',catalog:'Каталог',promotion:'Продвижение розыгрышей',max:'MAX',site:'Сайт'};
 try{
 const rows=await window.adminFetch('/api/admin/advertising');
 box.replaceChildren();
 const note=document.createElement('p');note.textContent='Черновики размещений. Публикация и оплата пока не подключены.';box.append(note);
 const form=document.createElement('form');form.className='admin-item';
 const fields=[['title','Название','text'],['price','Стоимость, ₽','number'],['starts_at','Начало','date'],['ends_at','Окончание','date'],['region','Регион','text'],['target_url','HTTPS-ссылка','url']];
 for(const [name,label,type] of fields){const l=document.createElement('label');l.textContent=label;const i=document.createElement('input');i.name=name;i.type=type;i.required=['title','price','starts_at','ends_at'].includes(name);if(name==='price'){i.min='0';i.step='0.01';}l.append(i);form.append(l);}
 const l=document.createElement('label');l.textContent='Рекламное место';const select=document.createElement('select');select.name='placement';for(const [k,v] of Object.entries(places)){const o=document.createElement('option');o.value=k;o.textContent=v;select.append(o);}l.append(select);form.append(l);
 const submit=document.createElement('button');submit.type='submit';submit.className='create-btn';submit.textContent='Создать черновик';form.append(submit);box.append(form);
 form.addEventListener('submit',async e=>{e.preventDefault();submit.disabled=true;try{const d=Object.fromEntries(new FormData(form));d.price_kopecks=Math.round(Number(d.price)*100);await window.adminFetch('/api/admin/advertising',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)});await window.loadAdminAdvertising();}catch(e){alert(e.message);submit.disabled=false;}});
 for(const r of rows){const card=document.createElement('div');card.className='admin-item';const title=document.createElement('h4');title.textContent=r.title;card.append(title);const detail=document.createElement('p');detail.textContent=(places[r.placement]||r.placement)+' · '+(r.price_kopecks/100).toLocaleString('ru-RU')+' ₽ · '+r.starts_at+' — '+r.ends_at+' · '+(r.status==='archived'?'Архив':'Черновик');card.append(detail);if(r.status==='draft'){const b=document.createElement('button');b.type='button';b.textContent='В архив';b.addEventListener('click',async()=>{if(!confirm('Перенести размещение в архив?'))return;b.disabled=true;try{await window.adminFetch('/api/admin/advertising/'+r.id+'/archive',{method:'POST'});await window.loadAdminAdvertising();}catch(e){alert(e.message);b.disabled=false;}});card.append(b);}box.append(card);}
 }catch(e){box.textContent='Ошибка: '+e.message;}
};

(function(){
 const labels={organizers:{id:'MAX ID',giveaways:'Розыгрыши',channels:'Активные каналы'},channels:{id:'ID канала',owner_user_id:'Владелец',active:'Подключён',bot_is_admin:'Бот — администратор'},winners:{user_id:'MAX ID',giveaway_id:'ID розыгрыша',giveaway:'Розыгрыш',selected_at:'Дата выбора'},history:{giveaway_id:'ID розыгрыша',giveaway:'Розыгрыш',event_type:'Событие',actor_id:'Автор действия',created_at:'Дата'}};
 const target=()=>document.getElementById('adminWindowContent');
 function line(box,t,tag='p'){const e=document.createElement(tag);e.textContent=t;box.append(e);return e;}
 async function directory(kind,offset=0){
 const box=target();if(!box)return;const loader=box.dataset.loader;
 try{const d=await window.adminFetch('/api/admin/owner-directory/'+kind+'?offset='+offset);if(box.dataset.loader!==loader)return;if(!offset)box.replaceChildren();
 if(!d.rows.length&&!offset)line(box,'Записей пока нет.');
 for(const r of d.rows){const card=document.createElement('div');card.className='admin-item';line(card,r.name||r.giveaway||'Запись №'+r.id,'h4');for(const [k,v] of Object.entries(labels[kind]))line(card,v+': '+(['active','bot_is_admin'].includes(k)?(r[k]?'Да':'Нет'):(r[k]??'—')));if(kind==='organizers'){const b=line(card,'Открыть профиль','button');b.type='button';b.onclick=()=>window.openAdminUserProfile(String(r.id));}box.append(card);}
 if(d.hasMore){const b=line(box,'Показать ещё','button');b.type='button';b.onclick=()=>{b.remove();directory(kind,d.nextOffset);};}
 }catch(e){if(box.dataset.loader===loader)line(box,'Ошибка: '+e.message);}
 }
 window.loadOwnerOrganizers=()=>directory('organizers');window.loadOwnerChannels=()=>directory('channels');window.loadOwnerWinners=()=>directory('winners');window.loadOwnerHistory=()=>directory('history');
 window.loadOwnerAnalytics=async()=>{const box=target();if(!box)return;try{const d=await window.adminFetch('/api/admin/summary');if(box.dataset.loader!=='loadOwnerAnalytics')return;box.replaceChildren();for(const [k,v] of Object.entries({users:'Пользователи',total:'Всего розыгрышей',pending:'На модерации',active:'Активные',completed:'Завершённые',suspended:'Приостановленные',participants:'Участия',reports_open:'Открытые жалобы',feedback_open:'Открытые обращения'})){const c=document.createElement('div');c.className='admin-item';line(c,v);line(c,String(d[k]??'—'),'h3');box.append(c);}}catch(e){line(box,'Ошибка: '+e.message);}};
 window.loadOwnerSupport=()=>{const box=target();if(!box)return;box.replaceChildren();for(const [title,loader] of [['Обратная связь','loadAdminFeedback'],['Жалобы','loadAdminReports']]){const b=line(box,title,'button');b.type='button';b.className='create-btn';b.onclick=()=>window.openAdminWindow(title,loader);}};
})();

(function(){
 const box=()=>document.getElementById('adminWindowContent');
 function add(p,t,tag='p'){const n=document.createElement(tag);n.textContent=t;p.append(n);return n;}
 function input(p,label){const l=add(p,label,'label'),i=document.createElement('input');i.required=true;l.append(i);return i;}
 function button(p,t,fn){const n=add(p,t,'button');n.type='button';n.onclick=async()=>{n.disabled=true;try{await fn();}catch(e){alert(e.message);}finally{n.disabled=false;}};return n;}
 const post=(url,data)=>window.adminFetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 window.loadOwnerBlocks=async()=>{const p=box();try{const rows=await window.adminFetch('/api/admin/blocks');if(p.dataset.loader!=='loadOwnerBlocks')return;p.replaceChildren();add(p,'MAX: запрет создания и новой публикации. Действующие розыгрыши не изменяются.');const l=add(p,'Тип ограничения','label'),sel=document.createElement('select');for(const [v,t] of [['organizer','Организатор'],['channel','Канал']]){const o=add(sel,t,'option');o.value=v;}l.append(sel);const id=input(p,'Неизменяемый ID'),reason=input(p,'Причина');button(p,'Добавить ограничение',async()=>{if(!confirm('Запретить новые розыгрыши для этого ID?'))return;await post('/api/admin/blocks',{kind:sel.value,target_id:id.value,reason:reason.value});await window.loadOwnerBlocks();});for(const r of rows){const c=add(p,'','div');c.className='admin-item';add(c,r.platform+' · '+r.kind+' · '+r.target_id,'h4');add(c,r.reason);add(c,r.created_at+' · '+(r.revoked_at?'Снято: '+r.revoke_reason:'Действует'));if(!r.revoked_at)button(c,'Снять ограничение',async()=>{const reason=prompt('Причина снятия ограничения');if(!reason)return;await post('/api/admin/blocks/'+r.id+'/revoke',{reason});await window.loadOwnerBlocks();});}}catch(e){add(p,'Ошибка: '+e.message);}};
 window.loadOwnerModerators=async()=>{const p=box();try{const rows=await window.adminFetch('/api/admin/moderator-drafts');if(p.dataset.loader!=='loadOwnerModerators')return;p.replaceChildren();add(p,'Черновики прав. Доступ модераторам ещё не предоставляется.');const id=input(p,'MAX ID');const checks=[];for(const [v,t] of [['review','Модерация розыгрышей'],['reports','Жалобы'],['support','Поддержка']]){const l=add(p,t,'label'),i=document.createElement('input');i.type='checkbox';i.value=v;l.prepend(i);checks.push(i);}button(p,'Сохранить черновик прав',async()=>{await post('/api/admin/moderator-drafts',{user_id:id.value,permissions:checks.filter(i=>i.checked).map(i=>i.value)});await window.loadOwnerModerators();});for(const r of rows)add(p,r.user_id+' · '+r.permissions);}catch(e){add(p,'Ошибка: '+e.message);}};
 window.loadOwnerSecurity=()=>{const p=box();p.replaceChildren();for(const [t,l] of [['Чёрный список','loadOwnerBlocks'],['Жалобы','loadAdminReports'],['Состояние сервера','loadAdminSystem'],['История действий','loadOwnerHistory']])button(p,t,()=>window.openAdminWindow(t,l));};
})();

(function(){
 const target=()=>document.getElementById('adminWindowContent');
 function add(p,t,tag='p'){const n=document.createElement(tag);n.textContent=t;p.append(n);return n;}
 const post=(url,data)=>window.adminFetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 async function plans(kind,loader){const p=target();try{const url='/api/admin/owner-plans/'+kind,rows=await window.adminFetch(url);if(p.dataset.loader!==loader)return;p.replaceChildren();add(p,kind==='promotion'?'Черновики акций. Бонусы и номерки пока не начисляются.':'План технических работ. Сохранение не отключает сервис.');const f=document.createElement('form');f.className='admin-item';for(const [k,t,type] of [['title','Название','text'],['description','Описание','text'],['starts_at','Начало','date'],['ends_at','Окончание','date']]){const l=add(f,t,'label'),i=document.createElement('input');i.name=k;i.type=type;i.required=k!=='description';l.append(i);}const b=add(f,'Сохранить черновик','button');b.type='submit';p.append(f);f.onsubmit=async ev=>{ev.preventDefault();b.disabled=true;try{await post(url,Object.fromEntries(new FormData(f)));await plans(kind,loader);}catch(e){alert(e.message);b.disabled=false;}};for(const r of rows){const c=add(p,'','div');c.className='admin-item';add(c,r.title,'h4');add(c,r.description);add(c,r.starts_at+' — '+r.ends_at+' · '+(r.archived_at?'Архив':'Черновик'));if(!r.archived_at){const x=add(c,'В архив','button');x.type='button';x.onclick=async()=>{if(!confirm('Перенести в архив?'))return;try{await post(url+'/'+r.id+'/archive',{});await plans(kind,loader);}catch(e){alert(e.message);}};}}}catch(e){add(p,'Ошибка: '+e.message);}}
 window.loadOwnerPromotions=()=>plans('promotion','loadOwnerPromotionPlans');window.loadOwnerMaintenance=()=>plans('maintenance','loadOwnerMaintenancePlans');
 window.loadOwnerFinance=async()=>{const p=target();try{const r=await window.adminFetch('/api/admin/finance-preview');if(p.dataset.loader!=='loadOwnerFinance')return;p.replaceChildren();add(p,'Подтверждённый доход: нет данных');add(p,'Платежи не подключены');add(p,'Черновики рекламы: '+r.drafts);add(p,'Плановая стоимость черновиков: '+(r.planned_kopecks/100).toLocaleString('ru-RU')+' ₽');add(p,'Плановая стоимость не является доходом.');}catch(e){add(p,'Ошибка: '+e.message);}};
 window.loadOwnerBackups=async()=>{const p=target();try{const r=await window.adminFetch('/api/admin/system-health');if(p.dataset.loader!=='loadOwnerBackups')return;p.replaceChildren();add(p,'Последняя локальная копия приложения: '+(r.latest_backup_at||'Нет доступных данных'));add(p,'Проверка базы: '+r.db_check);add(p,'Размер базы: '+r.db_size_bytes+' байт');add(p,'Общие серверные архивы и восстановление пока не подключены к этому окну.');}catch(e){add(p,'Ошибка: '+e.message);}};
 window.loadOwnerAssistants=()=>{const p=target();p.replaceChildren();add(p,'Управление ИИ-помощниками из приложения не подключено.');add(p,'Автоматический запуск не предусмотрен в этом разделе.');for(const t of ['Координатор','Разработчик','Дизайнер','Аналитик','Маркетолог'])add(p,t+' — статус не проверен');};
})();


(function(){
 const root=()=>document.getElementById('adminWindowContent');
 const labels={approve:'Одобрение розыгрышей',reject:'Отклонение розыгрышей',unpublish:'Снятие розыгрышей с публикации',delete_empty:'Удаление заявок без истории',users_view:'Просмотр пользователей',stats_view:'Просмотр статистики',blocks_add:'Добавление в чёрный список',blocks_revoke:'Снятие ограничений',reports:'Рассмотрение жалоб',support:'Ответы на обращения',moderator_assign:'Назначение модераторов',moderator_remove:'Снятие модераторов',moderator_edit:'Изменение прав модераторов'};
 const add=(p,t,tag='p')=>{const n=document.createElement(tag);n.textContent=t;p.append(n);return n;};
 const btn=(p,t,fn)=>{const n=add(p,t,'button');n.type='button';n.className='create-btn';n.onclick=async()=>{n.disabled=true;try{await fn();}catch(e){alert(e.message);}finally{n.disabled=false;}};return n;};
 const post=(path,data)=>window.adminFetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 window.loadOwnerModerators=async function(){
  const p=root();if(!p)return;
  try{
   const d=await window.adminFetch('/api/admin/moderators');
   if(p.dataset.loader!=='loadOwnerModerators')return;
   p.replaceChildren();const rights=new Set(d.rights);
   add(p,'Индивидуальные права модераторов','h3');
   const editor=add(p,'','div');editor.className='admin-item';
   function form(row){
    editor.replaceChildren();
    add(editor,row?'Изменить права':'Назначить модератора','h4');
    const id=document.createElement('input');id.placeholder='MAX ID';id.inputMode='numeric';id.value=row?.user_id||'';id.readOnly=!!row;editor.append(id);
    const checks=[];
    for(const [k,t] of Object.entries(labels)){
     if(!rights.has(k)||(!d.owner&&k.startsWith('moderator_')))continue;
     const l=add(editor,'','label');l.style.cssText='display:flex;align-items:center;gap:8px;padding:5px 0';
     const c=document.createElement('input');c.type='checkbox';c.style.cssText='width:20px;height:20px;flex:none';c.value=k;c.checked=!!row?.permissions.includes(k);l.append(c,document.createTextNode(t));checks.push(c);
    }
    btn(editor,row?'Сохранить права':'Назначить модератора',async()=>{
     const permissions=checks.filter(c=>c.checked).map(c=>c.value);
     if(!permissions.length)throw Error('Выберите права');
     if(!confirm((row?'Изменить права':'Назначить модератора')+' MAX ID '+id.value+'?'))return;
     await post('/api/admin/moderators',{user_id:id.value,permissions});await window.loadOwnerModerators();
    });
   }
   if(rights.has('moderator_assign'))form(null);else editor.hidden=true;
   for(const row of d.rows){
    const c=add(p,'','div');c.className='admin-item';add(c,'MAX ID: '+row.user_id,'h4');
    add(c,row.permissions.map(k=>labels[k]||k).join(' · '));
    if(rights.has('moderator_edit'))btn(c,'Изменить права',()=>{editor.hidden=false;form(row);editor.scrollIntoView({block:'start'});});
    if(rights.has('moderator_remove'))btn(c,'Снять модератора',async()=>{if(!confirm('Снять модератора '+row.user_id+'?'))return;await post('/api/admin/moderators/remove',{user_id:row.user_id});await window.loadOwnerModerators();});
   }
   if(!d.rows.length)add(p,'Назначенных модераторов пока нет.');
   if(d.owner)btn(p,'Журнал действий',async()=>{const rows=await window.adminFetch('/api/admin/moderators/audit');const j=add(p,'','div');add(j,'Последние действия','h4');for(const r of rows)add(j,r.created_at+' UTC · '+r.actor_id+' · '+({assign:'Назначение',edit:'Изменение прав',remove:'Снятие',report_close:'Закрытие жалобы',feedback_reply:'Ответ',feedback_close:'Закрытие обращения'}[r.action]||r.action)+' · '+r.target_id);if(!rows.length)add(j,'Записей пока нет.');});
  }catch(e){p.textContent='Ошибка: '+e.message;}
 };
 window.loadModeratorReview=async function(status='pending',offset=0){
  const p=root();try{const session=await window.adminFetch('/api/auth/session');const rights=session.moderator_permissions||[];const has=k=>rights.includes(k);const allowed=[];if(has('approve')||has('reject')||has('delete_empty'))allowed.push('pending');if(has('delete_empty'))allowed.push('rejected');if(has('unpublish'))allowed.push('active','suspended');if(!allowed.includes(status))status=allowed[0];if(!status)throw Error('Нет доступа');const page=await window.adminFetchPage('/api/admin/giveaways?status='+status+'&offset='+offset);if(p.dataset.loader!=='loadModeratorReview')return;p.replaceChildren();const names={pending:'Новые заявки',rejected:'Отклонённые',active:'Активные',suspended:'Приостановленные'};for(const k of allowed)btn(p,names[k],()=>window.loadModeratorReview(k));for(const r of page.rows){const c=add(p,'','div');c.className='admin-item';add(c,r.title||'Без названия','h4');add(c,'Приз: '+(r.prize||'—'));add(c,'Условия: '+(r.description||'—'));add(c,'Победителей: '+r.winners_count);add(c,'Организатор: '+r.organizer_id);if(r.channel_url)add(c,'Канал: '+r.channel_url);for(const ch of r.extra_channels||[])add(c,(r.extra_channels_published?'Дополнительный канал: ':'Черновик дополнительного канала: ')+(ch.title||ch.link)+' — '+ch.link);add(c,'Окончание: '+r.end_date+' '+r.end_time);if(status==='pending'&&has('approve'))btn(c,'Одобрить',async()=>{if(confirm('Одобрить розыгрыш?')){await post('/api/admin/giveaways/'+r.id+'/status',{status:'active'});await window.loadModeratorReview(status,offset);}});if((status==='pending'&&has('reject'))||(['active','suspended'].includes(status)&&has('unpublish')))btn(c,status==='pending'?'Отклонить':'Снять с публикации',async()=>{const reason=prompt('Укажите причину');if(!reason)return;await post('/api/admin/giveaways/'+r.id+'/status',{status:'rejected',reason});await window.loadModeratorReview(status,offset);});if(['pending','rejected'].includes(status)&&has('delete_empty')&&Number(r.participants)===0)btn(c,'Удалить заявку',async()=>{if(!confirm('Удалить заявку без истории?'))return;await window.adminFetch('/api/admin/giveaways/'+r.id,{method:'DELETE'});await window.loadModeratorReview(status,offset);});}if(!page.rows.length)add(p,'Записей нет.');if(offset)btn(p,'К началу',()=>window.loadModeratorReview(status));if(page.hasMore)btn(p,'Следующая страница',()=>window.loadModeratorReview(status,page.nextOffset));}catch(e){p.textContent='Ошибка: '+e.message;}
 };
 window.loadModeratorStats=async()=>{const p=root();try{const d=await window.adminFetch('/api/admin/moderator-stats');if(p.dataset.loader!=='loadModeratorStats')return;p.replaceChildren();for(const [k,t] of Object.entries({users:'Пользователи',pending:'На модерации',active:'Активные розыгрыши',completed:'Завершённые',participants:'Участия'}))add(p,t+': '+d[k]);}catch(e){p.textContent=e.message;}};
 window.loadModeratorBlocks=async()=>{const p=root();try{const s=await window.adminFetch('/api/auth/session'),r=s.moderator_permissions||[],rows=await window.adminFetch('/api/admin/blocks');if(p.dataset.loader!=='loadModeratorBlocks')return;p.replaceChildren();if(r.includes('blocks_add')){const kind=document.createElement('select');for(const [v,t] of [['organizer','Организатор'],['channel','Канал']]){const o=add(kind,t,'option');o.value=v;}const id=document.createElement('input'),reason=document.createElement('input');id.placeholder='ID';reason.placeholder='Причина';p.append(kind,id,reason);btn(p,'Добавить ограничение',async()=>{if(!confirm('Добавить ограничение?'))return;await post('/api/admin/blocks',{kind:kind.value,target_id:id.value,reason:reason.value});await window.loadModeratorBlocks();});}for(const b of rows){const c=add(p,'','div');c.className='admin-item';add(c,b.platform+' · '+b.kind+' · '+b.target_id);add(c,b.reason);add(c,b.revoked_at?'Снято':'Действует');if(!b.revoked_at&&r.includes('blocks_revoke'))btn(c,'Снять ограничение',async()=>{const reason=prompt('Причина снятия');if(!reason)return;await post('/api/admin/blocks/'+b.id+'/revoke',{reason});await window.loadModeratorBlocks();});}if(!rows.length)add(p,'Ограничений нет.');}catch(e){p.textContent=e.message;}};
 window.loadModeratorPanel=async function(){
  const p=root();try{const s=await window.adminFetch('/api/auth/session');const r=s.moderator_permissions||[];if(p.dataset.loader!=='loadModeratorPanel')return;p.replaceChildren();add(p,'Доступные инструменты','h3');if(r.some(x=>['approve','reject','unpublish','delete_empty'].includes(x)))btn(p,'Розыгрыши',()=>window.openAdminWindow('Розыгрыши','loadModeratorReview'));if(r.includes('reports'))btn(p,'Жалобы',()=>window.openAdminWindow('Жалобы','loadAdminReports'));if(r.includes('support'))btn(p,'Обращения',()=>window.openAdminWindow('Обращения','loadAdminFeedback'));if(r.includes('users_view'))btn(p,'Пользователи',()=>window.openAdminWindow('Пользователи','loadAdminUsers'));if(r.includes('stats_view'))btn(p,'Статистика',()=>window.openAdminWindow('Статистика','loadModeratorStats'));if(r.some(x=>['blocks_add','blocks_revoke'].includes(x)))btn(p,'Чёрный список',()=>window.openAdminWindow('Чёрный список','loadModeratorBlocks'));if(r.some(x=>x.startsWith('moderator_')))btn(p,'Модераторы',()=>window.openAdminWindow('Модераторы','loadOwnerModerators'));}catch(e){p.textContent='Ошибка: '+e.message;}
 };
 async function init(){try{await window.rgAuthReady;if(window.RG_IS_ADMIN||!window.RG_AUTH_TOKEN)return;const s=await window.adminFetch('/api/auth/session');if(!s.moderator_permissions?.length)return;if(document.getElementById('rgModeratorEntry'))return;const b=document.createElement('button');b.id='rgModeratorEntry';b.type='button';b.textContent='Панель модератора';b.style.cssText='position:fixed;top:12px;right:12px;z-index:1000;background:#191919;color:#e5c27c;border:1px solid #b78a43;border-radius:12px;padding:10px;font-size:13px';b.onclick=()=>window.openAdminWindow('Панель модератора','loadModeratorPanel');document.body.append(b);}catch{}}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();


(function(){
 const places={home:'Главная Mini App',catalog:'Каталог',promotion:'Продвижение розыгрышей',max:'MAX',site:'Сайт'};
 const add=(p,t,tag='p')=>{const n=document.createElement(tag);n.textContent=t;p.append(n);return n;};
 const post=(url,data)=>window.adminFetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 const btn=(p,t,fn)=>{const b=add(p,t,'button');b.type='button';b.className='create-btn';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){alert(e.message);}finally{b.disabled=false;}};return b;};
 const field=(p,k,t,type='text',value='')=>{const l=add(p,t,'label'),i=document.createElement('input');i.name=k;i.type=type;if(type!=='file')i.value=value;l.append(i);return i;};
 const fileData=f=>new Promise((resolve,reject)=>{if(!f||!['image/jpeg','image/png','image/webp'].includes(f.type)||f.size>2621440){reject(Error('Выберите JPG, PNG или WebP до 2,5 МБ'));return;}const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error('Не удалось прочитать изображение'));r.readAsDataURL(f);});
 window.loadAdminAdvertising=async function(){
 const box=document.getElementById('adminWindowContent');if(!box)return;
 try{
 const rows=await window.adminFetch('/api/admin/advertising');if(box.dataset.loader!=='loadAdminAdvertising')return;box.replaceChildren();
 add(box,'Главная Mini App и Каталог — рабочие рекламные места. Остальные площадки — черновики. Оплата не подключена.');
 btn(box,'📣 Продвижение розыгрышей',()=>window.openAdminWindow('Продвижение розыгрышей','loadOwnerGiveawayPromotion'));
 const form=add(box,'','form');form.className='admin-item';add(form,'Новое размещение','h4');
 for(const [k,t,type] of [['title','Название','text'],['price','Стоимость, ₽','number'],['starts_at','Начало (МСК)','date'],['ends_at','Окончание (МСК)','date'],['region','Регион (пусто — все)','text'],['target_url','HTTPS-ссылка','url']]){const i=field(form,k,t,type);i.required=['title','price','starts_at','ends_at'].includes(k);if(k==='price'){i.min='0';i.step='0.01';i.value='0';}}
 const label=add(form,'Рекламное место','label'),select=document.createElement('select');select.name='placement';for(const [k,v] of Object.entries(places)){if(k==='promotion')continue;const o=add(select,v,'option');o.value=k;}label.append(select);
 const submit=add(form,'Создать размещение','button');submit.type='submit';submit.className='create-btn';
 form.onsubmit=async e=>{e.preventDefault();submit.disabled=true;try{const d=Object.fromEntries(new FormData(form));d.price_kopecks=Math.round(Number(d.price)*100);await post('/api/admin/advertising',d);await window.loadAdminAdvertising();}catch(e){alert(e.message);submit.disabled=false;}};
 const today=new Date(Date.now()+10800000).toISOString().slice(0,10);
 for(const r of rows){
 const c=add(box,'','div');c.className='admin-item';add(c,r.title,'h4');
 const state=r.status==='archived'?'Архив':r.enabled?(r.starts_at>today?'Запланировано':r.ends_at<today?'Завершено':'Показ разрешён'):'Черновик / выключено';
 add(c,(places[r.placement]||r.placement)+' · '+state);
 add(c,r.starts_at+' — '+r.ends_at+' · '+(r.region||'Все регионы'));add(c,'Стоимость: '+(r.price_kopecks/100).toLocaleString('ru-RU')+' ₽');
 add(c,'Показы: '+r.views+' · Переходы: '+r.clicks+' · CTR: '+(r.views?(100*r.clicks/r.views).toFixed(1):'0')+'%');
 if(r.advertiser)add(c,'Рекламодатель: '+r.advertiser);if(r.erid)add(c,'ERID: '+r.erid);
 if(r.status==='archived')continue;
 const details=add(c,'','details');add(details,r.has_image?'Заменить баннер':'Загрузить баннер','summary');
 const advertiser=field(details,'advertiser','Рекламодатель','text',r.advertiser||''),erid=field(details,'erid','ERID','text',r.erid||'');
 const image=field(details,'image','Изображение JPG, PNG, WebP до 2,5 МБ','file');image.accept='image/jpeg,image/png,image/webp';
 const preview=document.createElement('img');preview.style.cssText='max-width:100%;max-height:120px;object-fit:contain;display:none';details.append(preview);image.onchange=async()=>{try{preview.src=await fileData(image.files[0]);preview.style.display='block';}catch(e){preview.style.display='none';alert(e.message);}};
 btn(details,'Сохранить баннер',async()=>{if(r.enabled&&!confirm('Замена баннера остановит показ до повторного включения. Продолжить?'))return;await post('/api/admin/advertising/'+r.id+'/creative',{image:await fileData(image.files[0]),advertiser:advertiser.value,erid:erid.value});await window.loadAdminAdvertising();});
 if(r.has_image&&['home','catalog'].includes(r.placement))btn(c,r.enabled?'Остановить показ':'Включить показ',async()=>{if(!confirm(r.enabled?'Остановить показ?':'Разрешить показ в выбранные даты и регионе?'))return;await post('/api/admin/advertising/'+r.id+'/enabled',{enabled:!r.enabled});await window.loadAdminAdvertising();window.rgRefreshCommercialBanner?.();});
 btn(c,'В архив',async()=>{if(!confirm('Перенести размещение в архив?'))return;await post('/api/admin/advertising/'+r.id+'/archive',{});await window.loadAdminAdvertising();window.rgRefreshCommercialBanner?.();});
 }
 }catch(e){box.textContent='Ошибка: '+e.message;}
 };
 let original=null,observer=null,seq=0;
 window.rgRefreshCommercialBanner=async function(){
  window.rgRefreshCatalogAd?.();
  window.rgRefreshGiveawayPromotion?.();
  const n=document.getElementById('rgCommercialBanner');if(!n)return;
  if(!original)original=n.innerHTML;
  const generation=++seq;observer?.disconnect();n.onclick=null;n.removeAttribute('role');n.removeAttribute('tabindex');n.onkeydown=null;n.innerHTML=original;
  try{
   await window.rgAuthReady;if(!window.RG_AUTH_TOKEN)return;
   const response=await fetch('/api/advertising/home',{cache:'no-store'});if(!response.ok)return;const {ad}=await response.json();if(generation!==seq||!ad)return;
   n.replaceChildren();n.style.position='relative';n.setAttribute('role','button');n.setAttribute('tabindex','0');n.setAttribute('aria-label','Реклама: '+ad.title);
   const img=document.createElement('img');img.alt=ad.title;img.style.cssText='position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#191919';n.append(img);
   const mark=add(n,'Реклама · '+ad.advertiser+' · ERID: '+ad.erid,'span');mark.style.cssText='position:absolute;bottom:0;left:0;right:0;background:#000c;color:white;font:9px/12px sans-serif;padding:1px 5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;z-index:1';mark.title=mark.textContent;
   let viewed=false,pending=null;
   const view=()=>{if(viewed)return Promise.resolve(true);if(pending)return pending;pending=fetch('/api/advertising/'+ad.id+'/view',{method:'POST',cache:'no-store'}).then(r=>{viewed=r.ok;return viewed;}).catch(()=>false).finally(()=>{pending=null;});return pending;};
   img.onload=()=>{if(generation!==seq)return;if('IntersectionObserver' in window){observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting&&e.intersectionRatio>=0.5)&&!document.hidden)view();},{threshold:[0.5]});observer.observe(n);}else if(n.getBoundingClientRect().height>0&&!document.hidden)view();};
   img.onerror=()=>{if(generation===seq){n.innerHTML=original;n.onclick=null;n.removeAttribute('role');n.removeAttribute('tabindex');n.onkeydown=null;}};
   img.src=ad.image;
   let clicking=false;
   n.onclick=async()=>{if(clicking)return;clicking=true;try{if(!await view())throw Error('Размещение недоступно');const r=await fetch('/api/advertising/'+ad.id+'/click',{method:'POST',cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error||'Реклама недоступна');const u=new URL(d.url);if(u.protocol!=='https:')throw Error('Недопустимая ссылка');if(window.WebApp?.openLink)window.WebApp.openLink(u.href);else window.location.assign(u.href);}catch(e){alert(e.message);}finally{clicking=false;}};
   n.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();n.click();}};
  }catch{}
 };
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>window.rgRefreshCommercialBanner(),{once:true});else window.rgRefreshCommercialBanner();
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)window.rgRefreshCommercialBanner();});
})();


(function(){
 const root=()=>document.getElementById('adminWindowContent');
 const add=(p,t,tag='p')=>{const n=document.createElement(tag);n.textContent=t;p.append(n);return n;};
 const post=(url,data)=>window.adminFetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 const btn=(p,t,fn)=>{const b=add(p,t,'button');b.type='button';b.className='create-btn';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){alert(e.message);}finally{b.disabled=false;}};return b;};
 const input=(p,name,type,val='')=>{const l=add(p,name,'label'),i=document.createElement('input');i.type=type;i.value=val;l.append(i);return i;};
 const asMsk=v=>Date.parse(v+'+03:00');
 const format=v=>new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'});
 const oldPlans=window.loadOwnerPromotions;
 window.loadOwnerPromotionPlans=oldPlans;
 window.loadOwnerPromotions=async function(){
  const p=root();try{const d=await window.adminFetch('/api/admin/bonus-campaigns');if(p.dataset.loader!=='loadOwnerPromotions')return;p.replaceChildren();
  add(p,'Акции и бонусные номерки','h3');
  add(p,'Акции утверждаются владельцем до публикации розыгрыша. Утверждение фиксирует сроки, лимиты и условия. Начисления начинаются только в установленный период в опубликованном розыгрыше.');
  const form=add(p,'','div');form.className='admin-item';add(form,'Новая акция','h4');
  const label=add(form,'Механика','label'),kind=document.createElement('select');for(const [v,t] of [['referral','Приглашение друга (+1 номерок)'],['active','⭐ Активный участник (+2 номерка)']]){const o=add(kind,t,'option');o.value=v;}label.append(kind);
  const title=input(form,'Название','text','Приглашение друга'),id=input(form,'ID целевого розыгрыша','number'),start=input(form,'Начало (МСК)','datetime-local'),finish=input(form,'Окончание (МСК)','datetime-local'),cap=input(form,'Лимит номерков на участника','number','2'),threshold=input(form,'Участие в завершённых розыгрышах за период (пилотный критерий)','number','1');
  threshold.parentElement.hidden=true;
  kind.onchange=()=>{title.value=kind.value==='active'?'⭐ Активный участник':'Приглашение друга';threshold.parentElement.hidden=kind.value!=='active';};
  btn(form,'Сохранить черновик акции',async()=>{const body={kind:kind.value,title:title.value,giveaway_id:Number(id.value),starts_ms:asMsk(start.value),ends_ms:asMsk(finish.value),cap:Number(cap.value),threshold:Number(threshold.value)};if(!confirm('Сохранить условия акции без запуска начислений?'))return;await post('/api/admin/bonus-campaigns',body);await window.loadOwnerPromotions();});
  for(const r of d.rows){const c=add(p,'','div');c.className='admin-item';add(c,r.title,'h4');add(c,'Розыгрыш: '+(r.giveaway_title||'—')+' · ID '+r.giveaway_id);add(c,format(r.starts_ms)+' — '+format(r.ends_ms)+' МСК');add(c,'+'+r.reward+' номерка · лимит '+r.cap+' · '+({finished:'Архив',draft:'Черновик',scheduled:'Утверждено',paused:'Приостановлено'}[r.state]||r.state));if(r.kind==='active')add(c,'Порог: '+r.threshold+' завершённых розыгрышей');add(c,'Начислено в журнале: '+r.recorded_bonus);if(r.state==='draft')btn(c,'Утвердить акцию',async()=>{if(confirm('Подтвердить условия, сроки и лимит акции? Розыгрыш не будет опубликован автоматически.')){await post('/api/admin/bonus-campaigns/'+r.id+'/schedule',{confirmed:true});await window.loadOwnerPromotions();}});if(['draft','scheduled'].includes(r.state))btn(c,'В архив',async()=>{if(confirm('Архивировать акцию? После публикации изменение невозможно.')){await post('/api/admin/bonus-campaigns/'+r.id+'/archive',{confirmed:true});await window.loadOwnerPromotions();}});}
  if(!d.rows.length)add(p,'Черновиков бонусных акций пока нет.');
  btn(p,'💰 Приз растёт',()=>window.openAdminWindow('Приз растёт','loadOwnerPrizeGrowth'));
  btn(p,'🤝 Приведи организатора',()=>window.openAdminWindow('Приведи организатора','loadOwnerOrganizerReferral'));
  btn(p,'🥇 Топ-организатор полугодия',()=>window.openAdminWindow('Топ-организатор полугодия','loadOwnerBonusRanking'));
  if(typeof oldPlans==='function')btn(p,'Дополнительные и временные акции',()=>window.openAdminWindow('Дополнительные и временные акции','loadOwnerPromotionPlans'));
  }catch(e){p.textContent='Ошибка: '+e.message;}
 };
 window.loadOwnerBonusRanking=async function(){await window.rgRenderOrganizerRanking(root(),true);};
 window.rgOpenOrganizerRanking=async function(){
  const p=window.openProfileWindow('Топ-организатор полугодия','organizer_ranking');
  if(p)await window.rgRenderOrganizerRanking(p,false);
 };
 window.rgRenderOrganizerRanking=async function(p,admin){
  if(!p)return;
  p.replaceChildren();add(p,'Предварительный рейтинг','h3');
  add(p,'Награды не назначаются автоматически. '+(admin?'Виден только владельцу.':'Данные других организаторов обезличены.'));
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'numeric'}).formatToParts(new Date());
  const currentYear=parts.find(x=>x.type==='year').value,currentMonth=Number(parts.find(x=>x.type==='month').value);
  const year=input(p,'Год','number',currentYear);year.min=2020;year.max=2100;
  const l=add(p,'Полугодие','label'),half=document.createElement('select');
  for(const [v,t] of [['1','Январь — июнь'],['2','Июль — декабрь']]){const o=add(half,t,'option');o.value=v;}
  half.value=currentMonth<=6?'1':'2';l.append(half);
  const results=add(p,'','div');let generation=0;
  const current=()=>results.isConnected&&(admin?p.dataset.loader==='loadOwnerBonusRanking':p.dataset.section==='organizer_ranking');
  async function load(){
   const g=++generation;
   results.textContent='Загрузка…';
   try{
    const url=(admin?'/api/admin/bonus-organizer-ranking':'/api/organizer/ranking')+'?year='+encodeURIComponent(year.value)+'&half='+half.value;
    let d;if(admin)d=await window.adminFetch(url);else{const r=await fetch(url,{cache:'no-store'});d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка');}
    if(!current()||g!==generation)return;
    results.replaceChildren();
    add(results,({current:'Полугодие продолжается',ended:'Полугодие завершено',future:'Полугодие ещё не началось'})[d.period.state]);
    add(results,d.criterion);
    if(!admin){const own=add(results,'','div');own.className='admin-item';add(own,'Ваш результат','h4');add(own,d.own?'Место: '+d.own.place+' · Розыгрышей: '+d.own.completed+' · Уникальных допущенных: '+d.own.eligible_users:'Пока нет результата в рейтинге.');}
    for(const r of d.rows){const c=add(results,'','div');c.className='admin-item';add(c,r.place+'. '+(admin?(r.first_name||'Организатор'):r.is_me?'Вы':'Организатор'),'h4');if(admin)add(c,'MAX ID: '+r.organizer_id);add(c,'Завершено: '+r.completed+' · Уникальных допущенных: '+r.eligible_users);}
    if(!d.rows.length)add(results,'За выбранный период нет подходящих розыгрышей.');
   }catch(e){if(current()&&g===generation)results.textContent=e.message;}
  }
  btn(p,'Показать рейтинг',load);await load();
 };

})();


(function(){
 const root=()=>document.getElementById('adminWindowContent');
 const add=(p,t,tag='p')=>{const n=document.createElement(tag);n.textContent=t;p.append(n);return n;};
 const post=(url,data)=>window.adminFetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 const btn=(p,t,fn)=>{const b=add(p,t,'button');b.type='button';b.className='create-btn';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){alert(e.message);}finally{b.disabled=false;}};return b;};
 const field=(p,title,type,value='')=>{const l=add(p,title,'label'),i=document.createElement('input');i.type=type;i.value=value;l.append(i);return i;};
 const select=(p,title,options,value)=>{const l=add(p,title,'label'),s=document.createElement('select');for(const [v,t] of Object.entries(options)){const o=add(s,t,'option');o.value=v;}if(value)s.value=value;l.append(s);return s;};
 const rub=n=>(Number(n)/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
 const kopecks=v=>{if(!/^\d{1,9}([.,]\d{1,2})?$/.test(v.trim()))throw Error('Введите сумму в рублях, не более двух знаков после запятой');const [a,b='']=v.trim().replace(',','.').split('.');const n=Number(a)*100+Number(b.padEnd(2,'0'));if(!Number.isSafeInteger(n)||n>10000000000)throw Error('Сумма превышает допустимую');return n;};
 const categories={hosting:'Сервер и хостинг',domain:'Домены',advertising:'Реклама',services:'Услуги',other:'Прочее',organizer:'Инструменты организаторов'};
 const time=v=>new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК';
 const nowMsk=()=>new Date(Date.now()+10800000).toISOString().slice(0,16);
 window.loadOwnerFinance=async function(){
  const p=root();try{const d=await window.adminFetch('/api/admin/finance');if(p.dataset.loader!=='loadOwnerFinance')return;p.replaceChildren();add(p,'Финансы','h3');add(p,'Платежи не подключены. Доходы показываются только по зарегистрированным подтверждённым платежам. Расходы — по внесённым владельцем операциям.');
  const period=select(p,'Период (МСК)',{today:'Сегодня',month:'Текущий месяц',year:'Текущий год',all:'Всё время'},'month');
  const stats=add(p,'','div');stats.className='admin-item';
  function render(){stats.replaceChildren();const r=d.periods[period.value];add(stats,'Получено: '+(r.payment_entries?rub(r.received):'Нет подтверждённых операций'));add(stats,'Возвраты: '+(r.payment_entries?rub(r.refunded):'Нет подтверждённых операций'));add(stats,'Доход за вычетом возвратов: '+(r.payment_entries?rub(r.net_revenue):'—'));add(stats,'Учтённые расходы: '+rub(r.expenses));add(stats,'Сальдо зарегистрированных операций: '+rub(r.net_after_expenses));}
  period.onchange=render;render();
  const plan=add(p,'','div');plan.className='admin-item';add(plan,'Плановые рекламные размещения','h4');add(plan,'Неархивированных записей: '+d.planned.count);add(plan,'Плановая стоимость: '+rub(d.planned.amount));add(plan,'Не входит в подтверждённый доход.');
  btn(p,'Добавить оплаченный расход',()=>window.openAdminWindow('Учёт расходов','loadOwnerExpense'));
  btn(p,'История операций',()=>window.openAdminWindow('История операций','loadOwnerFinanceEntries'));
  btn(p,'Тарифы и платные услуги',()=>window.openAdminWindow('Тарифы и платные услуги','loadOwnerTariffs'));
  btn(p,'Тестовые платежи',()=>window.openAdminWindow('Тестовые платежи','loadOwnerPaymentSandbox'));
  }catch(e){p.textContent='Ошибка: '+e.message;}
 };
 window.loadOwnerExpense=async function(){
  const p=root();p.replaceChildren();add(p,'Указывайте только фактически оплаченные расходы. Запись не выполняет денежный перевод.');
  const category=select(p,'Категория',{hosting:categories.hosting,domain:categories.domain,advertising:categories.advertising,services:categories.services,other:categories.other});
  const amount=field(p,'Сумма, ₽','text'),date=field(p,'Дата и время оплаты (МСК)','datetime-local',nowMsk()),reference=field(p,'Номер операции / чека','text'),desc=field(p,'Назначение расхода','text');
  amount.inputMode='decimal';reference.maxLength=200;desc.maxLength=1000;
  btn(p,'Записать оплаченный расход',async()=>{const n=kopecks(amount.value),occurred=Date.parse(date.value+'+03:00');if(n<=0||!Number.isFinite(occurred)||!reference.value.trim()||!desc.value.trim())throw Error('Заполните все поля');if(!confirm('Подтверждаете фактическую оплату '+rub(n)+'?'))return;await post('/api/admin/finance/expense',{category:category.value,amount_kopecks:n,occurred_ms:occurred,reference:reference.value,description:desc.value,confirmed:true});await window.openAdminWindow('Финансы','loadOwnerFinance');});
 };
 window.loadOwnerFinanceEntries=async function(before){
  const p=root();try{const d=await window.adminFetch('/api/admin/finance/entries'+(before?'?before='+encodeURIComponent(before):''));if(p.dataset.loader!=='loadOwnerFinanceEntries')return;p.replaceChildren();add(p,'История зарегистрированных операций','h3');if(!d.rows.length)add(p,'Операций пока нет.');
  const types={payment:'Оплата',refund:'Возврат',expense:'Расход',expense_reverse:'Исправление расхода'};
  for(const r of d.rows){const c=add(p,'','div');c.className='admin-item';add(c,(types[r.kind]||r.kind)+' · '+rub(r.amount),'h4');add(c,(categories[r.category]||r.category)+' · '+time(r.occurred_ms));add(c,r.description);add(c,'№ '+r.id+' · '+r.reference);if(r.related_id)add(c,'Исходная операция № '+r.related_id);if(r.kind==='expense')btn(c,'Исправить ошибочную запись',async()=>{const reason=prompt('Причина исправления записи');if(!reason||!confirm('Добавить компенсирующую запись? Исходный расход сохранится.'))return;await post('/api/admin/finance/expense-reverse',{id:r.id,description:reason,confirmed:true});await window.loadOwnerFinanceEntries();});}
  if(before)btn(p,'К началу',()=>window.loadOwnerFinanceEntries());if(d.next)btn(p,'Следующая страница',()=>window.loadOwnerFinanceEntries(d.next));
  }catch(e){p.textContent='Ошибка: '+e.message;}
 };
 window.loadOwnerTariffs=async function(editId){
  const p=root();try{const d=await window.adminFetch('/api/admin/finance');if(p.dataset.loader!=='loadOwnerTariffs')return;p.replaceChildren();add(p,'Базовые розыгрыши — бесплатно. Расширенные инструменты и реклама — черновики тарифов. Сохранение не включает продажи.');
  const edit=d.tariffs.find(r=>r.id===editId&&!r.archived_at),form=add(p,'','div');form.className='admin-item';add(form,edit?'Редактирование тарифа':'Новый черновик','h4');
  const title=field(form,'Название','text',edit?.title||''),kind=select(form,'Категория',{organizer:'Инструменты организаторов',advertising:'Рекламные размещения'},edit?.kind),desc=field(form,'Описание','text',edit?.description||''),price=field(form,'Цена, ₽ (пусто — не утверждена)','text',edit?.price_kopecks!=null?String(edit.price_kopecks/100):''),days=field(form,'Срок, дней (необязательно)','number',edit?.duration_days??'');
  price.inputMode='decimal';days.min='1';days.max='3650';title.maxLength=200;desc.maxLength=2000;
  btn(form,'Сохранить черновик',async()=>{await post('/api/admin/finance/tariffs',{id:edit?.id,title:title.value,kind:kind.value,description:desc.value,price_kopecks:price.value.trim()?kopecks(price.value):null,duration_days:days.value?Number(days.value):null});await window.loadOwnerTariffs();});
  if(edit)btn(form,'Отменить редактирование',()=>window.loadOwnerTariffs());
  for(const r of d.tariffs){const c=add(p,'','div');c.className='admin-item';add(c,r.title,'h4');add(c,r.archived_at?'Архив':'Черновик');add(c,r.price_kopecks==null?'Цена не утверждена':rub(r.price_kopecks));if(r.duration_days)add(c,'Срок: '+r.duration_days+' дн.');if(r.description)add(c,r.description);if(!r.archived_at){btn(c,'Редактировать',()=>window.loadOwnerTariffs(r.id));btn(c,'В архив',async()=>{if(confirm('Архивировать черновик?')){await post('/api/admin/finance/tariffs/'+r.id+'/archive',{});await window.loadOwnerTariffs();}});}}
  }catch(e){p.textContent='Ошибка: '+e.message;}
 };
})();


(function(){
 const root=()=>document.getElementById('adminWindowContent');
 const add=(p,t,tag='p')=>{const n=document.createElement(tag);n.textContent=t;p.append(n);return n;};
 const post=(url,data)=>window.adminFetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 const btn=(p,t,fn)=>{const b=add(p,t,'button');b.type='button';b.className='create-btn';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){alert(e.message);}finally{b.disabled=false;}};return b;};
 const field=(p,t,type,value='')=>{const l=add(p,t,'label'),i=document.createElement('input');i.type=type;i.value=value;l.append(i);return i;};
 const labels={create:'Создание новых розыгрышей',ads:'Рекламные показы'};
 const fmt=v=>new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК';
 const local=v=>new Date(v+10800000).toISOString().slice(0,16);
 const old=window.loadOwnerMaintenance;
 window.loadOwnerMaintenancePlans=old;
 window.loadOwnerMaintenance=async function(){
  const p=root();try{const d=await window.adminFetch('/api/admin/maintenance');if(p.dataset.loader!=='loadOwnerMaintenance')return;p.replaceChildren();add(p,'Технические работы','h3');add(p,'Ограничения включаются и заканчиваются автоматически. Действующие розыгрыши, участие, жеребьёвка и история сохраняются.');
  const summary=add(p,'','div');summary.className='admin-item';add(summary,'Активные розыгрыши: '+d.active_draws);add(summary,'Заявки на модерации: '+d.pending_draws);add(summary,'Разрешённые рекламные размещения: '+d.enabled_ads);
  for(const [k,t] of Object.entries(labels)){const r=d.rows.find(x=>x.feature===k&&!x.cancelled_at&&x.starts_ms<=d.now_ms&&x.ends_ms>d.now_ms);add(summary,t+': '+(r?'Приостановлено до '+fmt(r.ends_ms):'Доступно'));}
  const form=add(p,'','div');form.className='admin-item';add(form,'Запланировать ограничение','h4');
  const l=add(form,'Функция','label'),select=document.createElement('select');for(const [v,t] of Object.entries(labels)){const o=add(select,t,'option');o.value=v;}l.append(select);
  const reason=field(form,'Причина для пользователей','text'),start=field(form,'Начало (МСК)','datetime-local',local(d.now_ms)),end=field(form,'Окончание (МСК)','datetime-local',local(d.now_ms+3600000));reason.maxLength=300;
  const preview=add(form,'');const update=()=>{preview.textContent=select.value==='create'?'Новые заявки временно не принимаются в боте и Mini App. Участие в действующих розыгрышах и их завершение продолжаются.':'Показ баннеров и переходы временно отключаются. Рекламные записи и ранее накопленная статистика сохраняются.';};select.onchange=update;update();
  btn(form,'Запланировать технические работы',async()=>{const a=Date.parse(start.value+'+03:00'),b=Date.parse(end.value+'+03:00');if(!reason.value.trim()||!Number.isFinite(a)||!Number.isFinite(b)||b<=a)throw Error('Проверьте причину и сроки');if(!confirm(labels[select.value]+': '+fmt(a)+' — '+fmt(b)+'?'))return;await post('/api/admin/maintenance',{feature:select.value,reason:reason.value,starts_ms:a,ends_ms:b,confirmed:true});await window.loadOwnerMaintenance();window.rgRefreshMaintenanceNotice?.();});
  add(p,'История и расписание','h4');for(const r of d.rows){const c=add(p,'','div');c.className='admin-item';add(c,labels[r.feature],'h4');add(c,r.reason);add(c,fmt(r.starts_ms)+' — '+fmt(r.ends_ms));add(c,r.cancelled_at?'Отменено':r.ends_ms<=d.now_ms?'Завершено':r.starts_ms>d.now_ms?'Запланировано':'Активно');add(c,'Автор: '+r.actor_id);if(!r.cancelled_at&&r.ends_ms>d.now_ms)btn(c,'Отменить ограничение',async()=>{if(confirm('Отменить ограничение и восстановить функцию?')){await post('/api/admin/maintenance/'+r.id+'/cancel',{confirmed:true});await window.loadOwnerMaintenance();window.rgRefreshMaintenanceNotice?.();}});}
  if(!d.rows.length)add(p,'Запланированных ограничений нет.');
  add(p,'Участие, регистрация и платные инструменты: отдельные переключатели пока недоступны.');
  btn(p,'Черновики планов обслуживания',()=>window.openAdminWindow('Планы обслуживания','loadOwnerMaintenancePlans'));
  }catch(e){p.textContent='Ошибка: '+e.message;}
 };
 window.rgRefreshMaintenanceNotice=async function(){
  try{await window.rgAuthReady;if(!window.RG_AUTH_TOKEN)return;const r=await fetch('/api/maintenance/status',{cache:'no-store'});if(!r.ok)return;const d=await r.json();let n=document.getElementById('rgMaintenanceNotice');if(!d.active?.length){n?.remove();return;}const banner=document.getElementById('rgCommercialBanner');if(!banner)return;if(!n){n=document.createElement('div');n.id='rgMaintenanceNotice';n.style.cssText='padding:8px;margin:0 0 7px;border:1px solid #ad8a43;border-radius:8px;font-size:12px;color:#e5cc91';banner.before(n);}n.textContent=d.active.map(x=>'Технические работы: '+labels[x.feature]+'. '+x.reason+' До '+fmt(x.ends_ms)).join(' • ');if(d.active.some(x=>x.feature==='ads'))window.rgRefreshCommercialBanner?.();}catch{}
 };
 const refresh=()=>window.rgRefreshMaintenanceNotice();
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',refresh,{once:true});else refresh();
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){refresh();window.rgRefreshCommercialBanner?.();}});
 setInterval(()=>{if(!document.hidden){refresh();window.rgRefreshCommercialBanner?.();}},60000);
})();


(function(){
 window.loadOwnerBackups=async function(){
  const p=document.getElementById('adminWindowContent');if(!p)return;
  const add=(t,tag='p')=>{const n=document.createElement(tag);n.textContent=t;p.append(n);return n;};
  const date=v=>v?new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК':'Нет данных';
  try{const d=await window.adminFetch('/api/admin/backup-status');if(p.dataset.loader!=='loadOwnerBackups')return;p.replaceChildren();add('Резервные копии','h3');add(d.ok?'Последняя проверка: успешно':'Последняя проверка: не подтверждена');add('Тестовый контур · ежедневно 03:15 МСК');add('Последняя успешная копия: '+date(d.latest));add('Размер: '+(d.bytes==null?'—':(d.bytes/1048576).toFixed(2)+' МиБ'));add('Архивов: '+(d.count??'—'));add('Хранение: '+(d.retention_days??14)+' суток');add('Проверено файлов: '+(d.files_verified??'—'));add('Проверка восстановления: '+(d.restore_verified?'Архив распакован, контрольные суммы и SQLite проверены':'Нет подтверждения'));if(d.failed_at)add('Последняя ошибка: '+date(d.failed_at));add('Архив содержит код, зависимости, тестовую базу и изображения. Токены и внешняя инфраструктура в этот архив не включены.');add('Автоматическое восстановление работающего сервиса из Mini App отключено.');add('Копии находятся на том же VPS. Внешнее хранилище не подключено.');}catch(e){p.textContent='Ошибка: '+e.message;}
 };
})();

(function(){
 async function request(url,body){const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка');return d;}
 window.rgOpenBonusProgress=async function(id){
  const p=window.openProfileWindow('Мои бонусные номерки','bonus_progress');if(!p)return;
  p.dataset.bonusGiveaway=String(id);
  const current=()=>p.dataset.section==='bonus_progress'&&p.dataset.bonusGiveaway===String(id)&&document.getElementById('profileWindow')?.classList.contains('show');
  const add=(parent,t,tag='p')=>{const el=document.createElement(tag);el.textContent=t;parent.append(el);return el;};
  const btn=(parent,t,fn)=>{const b=add(parent,t,'button');b.type='button';b.className='secondary';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){showNotice(e.message);}finally{b.disabled=false;}};return b;};
  try{
   const r=await fetch('/api/bonuses/progress/'+Number(id),{cache:'no-store'}),d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка');
   if(!current())return;document.querySelectorAll('[data-rg-bonus-count="'+Number(id)+'"]').forEach(el=>{el.textContent='Ваших номерков: '+d.total_tickets;});p.replaceChildren();add(p,'Всего номерков: '+d.total_tickets,'h3');add(p,'Основной: '+d.base_tickets+' · бонусных: '+d.bonus_tickets);
   add(p,'Бонус увеличивает шанс, но не гарантирует выигрыш. Один участник может победить только один раз. Перед жеребьёвкой проверяются обязательные подписки.','small');
   for(const c of d.campaigns){
    const card=add(p,'','div');card.className='admin-item';add(card,c.title,'h4');add(card,'Начислено: '+c.earned+' · '+(c.available?'Акция действует':'Начисление недоступно'));
    if(c.kind==='referral'){
     add(card,'Приняли приглашение: '+c.invited+' · вступили в розыгрыш: '+c.joined);add(card,'Доступно бонусных номерков: '+c.remaining);
     if(c.can_invite)btn(card,'Получить код приглашения',async()=>{
      const v=await request('/api/bonuses/invite',{giveaway_id:Number(id)});if(!current())return;card.querySelector('[data-invite-code]')?.remove();
      const codeBox=add(card,'','div');codeBox.dataset.inviteCode='1';add(codeBox,'Передайте код другу. Он должен ввести его до участия и выполнить условия розыгрыша.','small');
      const code=document.createElement('input');code.type='text';code.readOnly=true;code.value=v.code;code.setAttribute('aria-label','Код приглашения');code.style.width='100%';codeBox.append(code);
      btn(codeBox,'Копировать код',async()=>{try{if(!navigator.clipboard?.writeText)throw Error();await navigator.clipboard.writeText(code.value);showNotice('Код скопирован');}catch{code.focus();code.select();showNotice('Выделен код. Скопируйте его вручную.');}});
     });
    }else{
     add(card,'Подтверждённых завершённых розыгрышей: '+c.completed+' из '+c.threshold);
     add(card,c.earned?'Бонус уже получен':'Бонус +'+c.reward+' начисляется один раз за акцию');
     if(c.can_claim)btn(card,'Получить +'+c.reward+' номерка',async()=>{const v=await request('/api/bonuses/claim-active',{giveaway_id:Number(id)});showNotice(v.awarded?'Начислено номерков: '+v.awarded:'Нового бонуса нет');if(current())await window.rgOpenBonusProgress(id);});
    }
   }
   if(!d.campaigns.length)add(p,'Для этого розыгрыша нет бонусных акций.');
   btn(p,'Обновить',()=>window.rgOpenBonusProgress(id));
  }catch(e){if(current())p.textContent='Ошибка: '+e.message;}
 };
 window.rgBonusInvite=async id=>window.rgOpenBonusProgress(id);
 window.rgClaimActive=async id=>{try{const d=await request('/api/bonuses/claim-active',{giveaway_id:id});showNotice(d.awarded?'Начислено номерков: '+d.awarded:'Пока нет нового бонуса');await window.loadParticipationsCards?.();}catch(e){showNotice(e.message);}};
 window.rgAcceptBonusInvite=async()=>{const code=prompt('Введите код приглашения');if(!code)return;try{const d=await request('/api/bonuses/accept',{code});showNotice('Приглашение принято. Вступите в розыгрыш.');if(typeof window.openContestPage==='function')window.openContestPage(d.giveaway_id);}catch(e){showNotice(e.message);}};
})();

(function(){
 const previous=window.loadProfile;
 if(typeof previous!=='function')return;
 window.loadProfile=async function(...args){
  await previous.apply(this,args);
  const stats=document.getElementById('profileStats');
  document.getElementById('rgAcceptReferralButton')?.remove();
  if(!stats||!window.RG_AUTH_TOKEN||window.RG_APP_MODE!=='contestant')return;
  try{
   const r=await fetch('/api/bonuses/status',{cache:'no-store'});if(!r.ok)return;const d=await r.json();if(!d.referral_available||document.getElementById('rgAcceptReferralButton'))return;
   const b=document.createElement('button');b.id='rgAcceptReferralButton';b.type='button';b.className='secondary';b.textContent='Ввести код приглашения';b.onclick=()=>window.rgAcceptBonusInvite();stats.after(b);
  }catch{}
 };
})();


(function(){
 const root=()=>document.getElementById('adminWindowContent');
 const add=(p,t,tag='p')=>{const n=document.createElement(tag);n.textContent=t;p.append(n);return n;};
 const btn=(p,t,fn)=>{const b=add(p,t,'button');b.type='button';b.className='create-btn secondary';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){alert(e.message);}finally{b.disabled=false;}};return b;};
 const field=(p,t,type='text')=>{const l=add(p,t,'label'),i=document.createElement('input');i.type=type;l.append(i);return i;};
 const post=(path,b)=>window.adminFetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
 const date=v=>new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК';
 window.loadOwnerOrganizerAccess=async function(){
  const p=root();try{const d=await window.adminFetch('/api/admin/organizer-access');if(p.dataset.loader!=='loadOwnerOrganizerAccess')return;p.replaceChildren();add(p,'Доступ к инструментам организаторов','h3');add(p,'Пока доступна расширенная аналитика. Выдача тестового доступа не является оплатой и не увеличивает выручку.');
  const tariffs=d.tariffs.filter(t=>Number.isInteger(t.duration_days)&&t.duration_days>0);
  if(tariffs.length){
   const f=add(p,'','div');f.className='admin-item';const uid=field(f,'MAX ID');uid.inputMode='numeric';
   const l=add(f,'Тариф','label'),select=document.createElement('select');l.append(select);for(const t of tariffs){const o=add(select,t.title+' · '+t.duration_days+' дн.','option');o.value=t.id;}
   const limit=field(f,'Лимит розыгрышей для аналитики','number');limit.min='1';limit.max='1000';const reason=field(f,'Причина выдачи тестового доступа');reason.maxLength=300;
   let key=crypto.randomUUID();
   btn(f,'Выдать тестовый доступ',async()=>{if(!confirm('Выдать доступ без оплаты?'))return;await post('/api/admin/organizer-access',{user_id:uid.value.trim(),tariff_id:Number(select.value),draw_limit:Number(limit.value),reason:reason.value,request_key:key,confirmed:true});await window.loadOwnerOrganizerAccess();});
  }else add(p,'Сначала создайте черновик тарифа организатора с указанным сроком действия.');
  for(const a of d.rows){const c=add(p,'','div');c.className='admin-item';const active=!a.revoked_ms&&a.ends_ms>Date.now();add(c,a.title+' · MAX ID '+a.user_id,'h4');add(c,a.revoked_ms?'Отозван':active?'Действует':'Истёк');add(c,date(a.starts_ms)+' — '+date(a.ends_ms));add(c,'Использовано розыгрышей: '+a.used_draws+' / '+a.draw_limit);add(c,a.reason);if(active)btn(c,'Отозвать доступ',async()=>{const reason=prompt('Причина отзыва');if(!reason||!confirm('Отозвать расширенный доступ? Базовые розыгрыши сохранятся.'))return;await post('/api/admin/organizer-access/'+a.id+'/revoke',{reason,confirmed:true});await window.loadOwnerOrganizerAccess();});}
  if(!d.rows.length)add(p,'Выданных доступов пока нет.');
  }catch(e){p.textContent='Ошибка: '+e.message;}
 };
 const originalTariffs=window.loadOwnerTariffs;
 window.loadOwnerTariffs=async function(...args){await originalTariffs.apply(this,args);const p=root();if(p?.dataset.loader==='loadOwnerTariffs')btn(p,'Управление доступом организаторов',()=>window.openAdminWindow('Доступ организаторов','loadOwnerOrganizerAccess'));};
 async function api(url,body){const r=await fetch(url,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка');return d;}
 window.rgOpenOrganizerAnalytics=async function(){
  const p=window.openProfileWindow('Расширенная аналитика','organizer_analytics');if(!p)return;
  const generation=String((Number(p.dataset.analyticsGeneration)||0)+1);p.dataset.analyticsGeneration=generation;
  const current=()=>p.dataset.section==='organizer_analytics'&&p.dataset.analyticsGeneration===generation;
  try{
   const d=await api('/api/organizer/access');if(!current())return;p.replaceChildren();
   const a=d.rows.find(x=>!x.revoked_ms&&x.starts_ms<=d.now_ms&&x.ends_ms>d.now_ms);
   const summary=add(p,'','div');summary.className='admin-item rg-analytics-summary';
   add(summary,a?a.title:'Расширенные инструменты','h3');
   if(!a){add(summary,'Нет активного пакета. Базовые розыгрыши доступны бесплатно.');if(d.rows.length){const latest=d.rows[0];add(summary,'Последний пакет: '+latest.title+' · '+(latest.revoked_ms?'Отозван':'Истёк'));}add(summary,'Продажи пока не подключены.');return;}
   add(summary,'Тестовый доступ · до '+date(a.ends_ms));
   const remaining=add(summary,'','b'),usage=add(summary,'');
   const showLimit=(used,limit)=>{remaining.textContent='Доступно новых розыгрышей: '+Math.max(0,limit-used);usage.textContent='Использовано: '+used+' / '+limit;};
   showLimit(a.used_draws,a.draw_limit);
   const label=add(p,'Ваш розыгрыш','label'),select=document.createElement('select');select.id='rgAnalyticsGiveaway';label.append(select);
   const periodLabel=add(p,'Период (МСК)','label'),period=document.createElement('select');period.id='rgAnalyticsPeriod';for(const days of [7,30,90]){const opt=add(period,days+' дней','option');opt.value=days;}period.value='30';periodLabel.append(period);
   const note=add(p,'','p');note.className='field-note';
   const records=new Map();let cursor=null,loadedGrant=null,used=a.used_draws,limit=a.draw_limit;
   const refreshOptions=()=>{const prev=select.value;select.replaceChildren();for(const r of records.values()){const opt=add(select,r.title+' · №'+r.id+(r.analytics_unlocked?' · Открыт':r.analytics_available?'':' · Лимит исчерпан'),'option');opt.value=r.id;opt.disabled=!r.analytics_available;}if([...select.options].some(o=>o.value===prev&&!o.disabled))select.value=prev;else select.selectedIndex=[...select.options].findIndex(o=>!o.disabled);updateNote();};
   const result=add(p,'','div');result.className='rg-analytics-result';
   const loadMore=btn(p,'Показать ещё розыгрыши',async()=>{if(cursor)await loadPage(cursor);});
   const show=btn(p,'Показать аналитику',async()=>{
    const row=records.get(Number(select.value));if(!row||!row.analytics_available)return;
    const days=Number(period.value);
    if(!row.analytics_unlocked&&!confirm('Открыть аналитику этого розыгрыша? Будет использована одна единица лимита.'))return;
    const x=await api('/api/organizer/analytics',{giveaway_id:row.id,days});if(!current())return;
    used=x.used_draws;limit=x.draw_limit;row.analytics_unlocked=true;
    for(const r of records.values())r.analytics_available=r.analytics_unlocked||used<limit;
    showLimit(used,limit);refreshOptions();
    result.replaceChildren();add(result,x.giveaway.title,'h4');
    const m=x.period;add(result,m.start_day+' — '+m.end_day+' МСК');
    const metrics=add(result,'','div');metrics.className='rg-analytics-metrics';
    for(const [t,v] of [['Просмотры',m.views],['Уникальные зрители',m.unique_viewers],['Нажатия «Участвовать»',m.join_clicks],['Новые участники',m.registered_joins]]){const c=add(metrics,'','div');add(c,String(v),'b');add(c,t,'small');}
    add(result,'Участников за всё время: '+x.participants);
    add(result,'Динамика просмотров и участий','h4');
    const chart=add(result,'','div');chart.className='rg-analytics-days';const max=Math.max(1,...x.daily.map(r=>Math.max(r.views,r.joins)));
    for(const r of [...x.daily].reverse()){const c=add(chart,'','div');c.className='rg-analytics-day';add(c,r.day.slice(8,10)+'.'+r.day.slice(5,7),'small');const bars=add(c,'','div');for(const [v,k] of [[r.views,'views'],[r.joins,'joins']]){const bar=add(bars,'','span');bar.className='rg-analytics-bar '+k;bar.style.width=(100*v/max)+'%';}add(c,r.views+' / '+r.joins,'small');}
    add(result,'Золото — просмотры, зелёный — новые участники. Текущий день ещё не завершён.');
    if(!m.views&&!m.join_clicks&&!m.registered_joins)add(result,'За выбранный период события не зарегистрированы.');
   });
   function updateNote(){const r=records.get(Number(select.value));show.disabled=!r?.analytics_available;note.textContent=!r?'Нет доступных розыгрышей':r.analytics_unlocked?'Аналитика уже открыта. Повторный просмотр не расходует лимит.':'При первом открытии используется 1 единица лимита.';}
   async function loadPage(before){
    const data=await api('/api/organizer/analytics/giveaways'+(before?'?before='+encodeURIComponent(before):''));if(!current())return;
    if(loadedGrant!==null&&loadedGrant!==data.grant_id){throw Error('Пакет изменился. Откройте раздел заново.');}
    loadedGrant=data.grant_id;used=data.used_draws;limit=data.draw_limit;cursor=data.next;
    for(const r of data.rows)records.set(r.id,r);for(const r of records.values())r.analytics_available=r.analytics_unlocked||used<limit;
    showLimit(used,limit);refreshOptions();loadMore.hidden=!cursor;loadMore.style.display=cursor?'':'none';
   }
   select.onchange=()=>{result.replaceChildren();updateNote();};period.onchange=()=>result.replaceChildren();
   p.append(loadMore,show,result);
   await loadPage();
  }catch(e){if(current())p.textContent='Ошибка: '+e.message;}
 };
 const previous=window.loadProfile;
 if(typeof previous==='function')window.loadProfile=async function(...args){await previous.apply(this,args);document.getElementById('rgOrganizerAnalyticsEntry')?.remove();const s=document.getElementById('profileStats');if(!s||!window.RG_AUTH_TOKEN||window.RG_APP_MODE!=='organizer')return;const b=document.createElement('button');b.type='button';b.id='rgOrganizerAnalyticsEntry';b.className='secondary';b.textContent='Расширенная аналитика';b.onclick=()=>window.rgOpenOrganizerAnalytics();s.after(b);};
})();


(function(){
 const root=()=>document.getElementById('adminWindowContent');
 const add=(p,t,tag='p')=>{const n=document.createElement(tag);n.textContent=t;p.append(n);return n;};
 const btn=(p,t,fn)=>{const b=add(p,t,'button');b.type='button';b.className='create-btn secondary';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){alert(e.message);}finally{b.disabled=false;}};return b;};
 const post=(path,b)=>window.adminFetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
 const num=v=>Number(v||0).toLocaleString('ru-RU');
 const oldAnalytics=window.loadOwnerAnalytics;
 window.loadOwnerAnalytics=async function(){
  await oldAnalytics();const p=root();if(!p||p.dataset.loader!=='loadOwnerAnalytics')return;
  btn(p,'Динамика активности',()=>window.openAdminWindow('Динамика активности','loadOwnerAnalyticsPeriods'));
 };
 window.loadOwnerAnalyticsPeriods=async function(days=30){
  const p=root();try{const d=await window.adminFetch('/api/admin/analytics?days='+days);if(p.dataset.loader!=='loadOwnerAnalyticsPeriods')return;p.replaceChildren();add(p,'Динамика активности','h3');add(p,'События, зарегистрированные сервисом. Текущий день ещё не завершён. Часовой пояс — МСК.');
  for(const n of [7,30,90])btn(p,n+' дней',()=>window.loadOwnerAnalyticsPeriods(n));
  const c=add(p,'','div');c.className='admin-item';add(c,'Просмотры: '+num(d.current.views));add(c,'Уникальные зрители: '+num(d.current.unique_viewers));add(c,'Нажатия «Участвовать»: '+num(d.current.join_clicks));add(c,'Зарегистрированные участия: '+num(d.actual_joins));add(c,'Просмотры за предыдущий период: '+num(d.previous.views));add(c,'Уникальные зрители за предыдущий период: '+num(d.previous.unique_viewers));
  for(const r of [...d.daily].reverse()){const row=add(p,'','div');row.className='admin-item';add(row,r.day,'b');add(row,'Просмотры: '+num(r.views)+' · Нажатия: '+num(r.join_clicks)+' · Участия: '+num(r.joins));}
  }catch(e){p.textContent='Ошибка: '+e.message;}
 };
 const originalSystem=window.loadAdminSystem;
 window.loadAdminSystem=async function(...args){
  await originalSystem.apply(this,args);const p=root();if(!p||p.dataset.loader!=='loadAdminSystem')return;
  btn(p,'Очередь уведомлений',()=>window.openAdminWindow('Очередь уведомлений','loadOwnerNotificationQueue'));
 };
 window.loadOwnerNotificationQueue=async function(status='uncertain'){
  const p=root();try{const [h,rows]=await Promise.all([window.adminFetch('/api/admin/notification-health'),window.adminFetch('/api/admin/notifications?status='+encodeURIComponent(status))]);if(p.dataset.loader!=='loadOwnerNotificationQueue')return;p.replaceChildren();
  add(p,h.worker_recent?'Обработчик очереди отвечает':'Нет свежего подтверждения работы обработчика','h3');if(h.last_tick_ms)add(p,'Последняя проверка: '+new Date(h.last_tick_ms).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК');
  add(p,'Принято MAX — не означает, что сообщение прочитано. При неизвестном результате повтор автоматически не выполняется.');
  add(p,'Готово к отправке: '+num(h.ready_count));
  if(h.oldest_pending)add(p,'Старейшая запись в очереди: '+h.oldest_pending+' UTC');
  if(h.next_send_ms>Date.now())add(p,'Следующая отправка не ранее: '+new Date(h.next_send_ms).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК');
  btn(p,'Обновить',()=>window.loadOwnerNotificationQueue(status));
  const labels={pending:'Ожидают',sending:'Отправляются',sent:'Принято MAX',failed:'Отказ',uncertain:'Доставка не подтверждена',dismissed:'Закрыты без повтора'};
  for(const k of Object.keys(labels))btn(p,labels[k]+' · '+num(h.counts[k]),()=>window.loadOwnerNotificationQueue(k));
  add(p,'Выбрано: '+labels[status],'h4');
  if(!rows.length)add(p,'Нет записей.');
  for(const r of rows){const c=add(p,'','div');c.className='admin-item';add(c,'№ '+r.id+' · MAX ID '+r.user_id,'b');add(c,r.created_at+' UTC · попыток: '+r.attempts);add(c,'Событие: '+r.event_key);if(r.next_attempt_at&&status==='pending')add(c,'Повтор не ранее: '+new Date(r.next_attempt_at*1000).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК');if(r.last_error)add(c,r.last_error);if(status==='failed'&&r.attempts<20)btn(c,'Повторить после отказа',async()=>{if(confirm('Вернуть уведомление в очередь?')){await post('/api/admin/notifications/'+r.id+'/retry',{});await window.loadOwnerNotificationQueue(status);}});if(status==='uncertain')btn(c,'Закрыть без повторной отправки',async()=>{if(confirm('Закрыть запись? Доставка останется неподтверждённой.')){await post('/api/admin/notifications/'+r.id+'/dismiss',{confirmed:true});await window.loadOwnerNotificationQueue(status);}});}
  }catch(e){p.textContent='Ошибка: '+e.message;}
 };
})();


(function(){
 const root=()=>document.getElementById('adminWindowContent');
 const add=(p,t,tag='p')=>{const n=document.createElement(tag);n.textContent=t;p.append(n);return n;};
 const field=(p,t,type,value='')=>{const l=add(p,t,'label'),i=document.createElement('input');i.type=type;i.value=value;l.append(i);return i;};
 const post=(path,data)=>window.adminFetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 const btn=(p,t,fn)=>{const b=add(p,t,'button');b.type='button';b.className='create-btn';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){alert(e.message);}finally{b.disabled=false;}};return b;};
 const fmt=t=>new Date(t).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК';
 const local=t=>new Date(t+10800000).toISOString().slice(0,16);
 window.loadOwnerGiveawayPromotion=async function(){
  const p=root();try{const d=await window.adminFetch('/api/admin/giveaway-promotion');if(p.dataset.loader!=='loadOwnerGiveawayPromotion')return;p.replaceChildren();
  add(p,'Продвижение розыгрышей','h3');add(p,'Отдельное рекламное место перед обычным каталогом. Один розыгрыш на период. Тестовое управление владельцем — без оплаты. Номерки, условия и итоги не меняются.');
  if(d.paused)add(p,'Рекламные показы приостановлены техническими работами.');
  if(d.candidates.length){
   const f=add(p,'','div');f.className='admin-item';add(f,'Запланировать продвижение','h4');
   const label=add(f,'Действующий розыгрыш','label'),select=document.createElement('select');for(const r of d.candidates){const o=add(select,r.title+' · №'+r.id,'option');o.value=r.id;}label.append(select);
   const start=field(f,'Начало (МСК)','datetime-local',local(d.now_ms)),end=field(f,'Окончание (МСК)','datetime-local');
   const setEnd=()=>{const g=d.candidates.find(r=>String(r.id)===select.value);const limit=Date.parse(g.end_date+'T'+g.end_time+':00+03:00');end.value=local(Math.min(d.now_ms+86400000,limit));};select.onchange=setEnd;setEnd();
   const advertiser=field(f,'Рекламодатель','text'),erid=field(f,'ERID','text');
   const key=crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
   btn(f,'Запланировать показ',async()=>{const a=Date.parse(start.value+'+03:00'),b=Date.parse(end.value+'+03:00');if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a||!advertiser.value.trim()||!erid.value.trim())throw Error('Заполните сроки и маркировку');if(!confirm('Подтвердить показ с '+fmt(a)+' до '+fmt(b)+'? Оплата не списывается.'))return;await post('/api/admin/giveaway-promotion',{giveaway_id:Number(select.value),starts_ms:a,ends_ms:b,advertiser:advertiser.value,erid:erid.value,request_key:key,confirmed:true});await window.loadOwnerGiveawayPromotion();window.rgRefreshGiveawayPromotion?.();});
  }else add(p,'Нет действующих опубликованных розыгрышей, доступных для продвижения.');
  add(p,'История размещений','h4');
  for(const r of d.rows){const c=add(p,'','div');c.className='admin-item';add(c,(r.giveaway_title||'Розыгрыш')+' · №'+r.giveaway_id,'h4');add(c,fmt(r.starts_ms)+' — '+fmt(r.ends_ms));add(c,r.cancelled_ms?'Остановлено':r.ends_ms<=d.now_ms?'Завершено':r.starts_ms>d.now_ms?'Запланировано':r.active&&!d.paused?'Показ разрешён':'Не показывается');add(c,'Реклама · '+r.advertiser+' · ERID: '+r.erid);add(c,'Уникальные показы по дням: '+r.views+' · Переходы: '+r.clicks);if(!r.cancelled_ms&&r.ends_ms>d.now_ms)btn(c,'Остановить',async()=>{const reason=prompt('Причина остановки');if(!reason||!confirm('Остановить продвижение?'))return;await post('/api/admin/giveaway-promotion/'+r.id+'/cancel',{reason,confirmed:true});await window.loadOwnerGiveawayPromotion();window.rgRefreshGiveawayPromotion?.();});}
  if(!d.rows.length)add(p,'Размещений пока нет.');
  }catch(e){p.textContent='Ошибка: '+e.message;}
 };
})();


(function(){
 const add=(p,t,tag='p')=>{const n=document.createElement(tag);n.textContent=t;p.append(n);return n;};
 const request=async(url,body)=>{const r=await fetch(url,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка');return d;};
 const button=(p,t,fn)=>{const b=add(p,t,'button');b.type='button';b.className='create-btn secondary';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){alert(e.message);}finally{b.disabled=false;}};return b;};
 const field=(p,t,type,value)=>{const l=add(p,t,'label'),i=document.createElement('input');i.type=type;i.value=value;l.append(i);return i;};
 window.loadOwnerExtraChannelDrafts=async function(){
  const p=document.getElementById('adminWindowContent');try{
   const d=await request('/api/admin/extra-channel-drafts');if(p.dataset.loader!=='loadOwnerExtraChannelDrafts')return;p.replaceChildren();add(p,'Дополнительные каналы MAX','h3');add(p,'Тестовые лимиты для заявок на модерации. Оплата и многоканальная публикация выключены. При сохранении дополнительных каналов публикация заявки блокируется до удаления черновика.');
   add(p,d.price_kopecks==null?'Цена пока не назначена.':'Черновая цена за канал: '+(d.price_kopecks/100).toLocaleString('ru-RU')+' ₽');
   const f=add(p,'','div');f.className='admin-item';add(f,'Разрешение на создание одной заявки','h4');
   const uid=field(f,'MAX ID организатора','text',''),limit=field(f,'Дополнительных каналов (1–3)','number',1),why=field(f,'Причина выдачи','text','');limit.min=1;limit.max=3;uid.inputMode='numeric';
   button(f,'Выдать разрешение на создание',async()=>{if(!confirm('Разрешить сохранить одну новую заявку с дополнительными каналами без оплаты?'))return;await request('/api/admin/extra-channel-create-permit',{user_id:uid.value.trim(),slot_limit:Number(limit.value),reason:why.value,confirmed:true});await window.loadOwnerExtraChannelDrafts();});
   for(const r of d.permits||[]){const c=add(p,'','div');c.className='admin-item';add(c,'MAX ID '+r.organizer_id+' · лимит '+r.slot_limit);add(c,r.reason);button(c,'Отозвать разрешение',async()=>{if(!confirm('Отозвать неиспользованное разрешение?'))return;await request('/api/admin/extra-channel-create-permit',{user_id:r.organizer_id,revoke:true,confirmed:true});await window.loadOwnerExtraChannelDrafts();});}
   if(!d.rows.length)add(p,'Нет заявок на модерации без участников.');
   for(const g of d.rows){const c=add(p,'','div');c.className='admin-item';add(c,g.title+' · №'+g.id,'h4');add(c,'MAX ID организатора: '+g.organizer_id);const n=field(c,'Тестовый лимит (1–3)','number',g.slot_limit||1);n.min=1;n.max=3;const reason=field(c,'Причина','text',g.reason||'');reason.maxLength=300;
    add(c,'Выбрано: '+g.selected.length);for(const x of g.selected)add(c,x.title+' — '+x.link);button(c,'Выдать / изменить тестовый лимит',async()=>{if(!confirm('Выдать тестовый лимит без оплаты?'))return;await request('/api/admin/extra-channel-drafts/'+g.id+'/grant',{slot_limit:Number(n.value),reason:reason.value,confirmed:true});await window.loadOwnerExtraChannelDrafts();});
    if(g.slot_limit)button(c,'Удалить черновик и отозвать лимит',async()=>{if(!confirm('Удалить дополнительные условия из черновика? Основной канал сохранится.'))return;await request('/api/admin/extra-channel-drafts/'+g.id+'/revoke',{confirmed:true});await window.loadOwnerExtraChannelDrafts();});
   }
  }catch(e){p.textContent='Ошибка: '+e.message;}
 };
 const oldAccess=window.loadOwnerOrganizerAccess;
 window.loadOwnerOrganizerAccess=async function(...args){await oldAccess.apply(this,args);const p=document.getElementById('adminWindowContent');if(p?.dataset.loader==='loadOwnerOrganizerAccess')button(p,'Дополнительные каналы MAX',()=>window.openAdminWindow('Дополнительные каналы MAX','loadOwnerExtraChannelDrafts'));};
 window.rgOpenExtraChannelDrafts=async function(){
  const p=window.openProfileWindow('Дополнительные каналы MAX','extra_channel_drafts');if(!p)return;
  try{const d=await request('/api/organizer/extra-channel-drafts');if(p.dataset.section!=='extra_channel_drafts')return;p.replaceChildren();add(p,'Черновики дополнительных подписок','h3');add(p,'Основной канал бесплатный. Здесь можно подготовить дополнительные каналы для заявки на модерации после выдачи тестового лимита владельцем. Списаний нет. Сохранённые условия пока не публикуются.');
   if(!d.rows.length)add(p,'Нет заявок с выданным тестовым лимитом.');
   for(const g of d.rows){const c=add(p,'','div');c.className='admin-item';add(c,g.title+' · №'+g.id,'h4');add(c,'Основной канал: '+g.channel_url);add(c,'Лимит: '+g.slot_limit);const available=d.channels.filter(x=>x.chat_id!==g.channel_chat_id),checks=[];
    const selected=new Set(g.selected.map(x=>x.chat_id));
    for(const x of available){const l=add(c,x.title||x.link,'label'),i=document.createElement('input');i.type='checkbox';i.checked=selected.has(x.chat_id);i.value=String(x.chat_id);l.prepend(i);checks.push(i);}
    if(!available.length)add(c,'Нет других подключённых каналов MAX.');
    if(g.selected.some(x=>!available.some(y=>y.chat_id===x.chat_id)))add(c,'Некоторые ранее выбранные каналы больше не доступны. Сохраните актуальный список.');
    const total=add(c,'','b');const count=()=>{const n=checks.filter(i=>i.checked).length;total.textContent='Выбрано '+n+' из '+g.slot_limit+(d.price_kopecks==null?' · цена не назначена':' · ориентир '+(n*d.price_kopecks/100).toLocaleString('ru-RU')+' ₽')+' (не оплачивается)';};checks.forEach(i=>i.onchange=()=>{if(checks.filter(j=>j.checked).length>g.slot_limit){i.checked=false;alert('Лимит исчерпан');}count();});count();
    button(c,'Сохранить черновик',async()=>{if(!confirm('Сохранить список? Пока выбраны дополнительные каналы, заявка не может быть опубликована.'))return;await request('/api/organizer/extra-channel-drafts/'+g.id,{channel_ids:checks.filter(i=>i.checked).map(i=>Number(i.value)),confirmed:true});await window.rgOpenExtraChannelDrafts();});
    button(c,'Очистить дополнительные условия',async()=>{if(!confirm('Вернуться к одному основному каналу?'))return;await request('/api/organizer/extra-channel-drafts/'+g.id,{channel_ids:[],confirmed:true});await window.rgOpenExtraChannelDrafts();});
   }
  }catch(e){if(p.dataset.section==='extra_channel_drafts')p.textContent='Ошибка: '+e.message;}
 };
 const oldProfile=window.loadProfile;
 if(typeof oldProfile==='function')window.loadProfile=async function(...args){await oldProfile.apply(this,args);document.getElementById('rgExtraChannelDraftsEntry')?.remove();const s=document.getElementById('rgOrganizerAnalyticsEntry');if(!s||!window.RG_AUTH_TOKEN||window.RG_APP_MODE!=='organizer')return;const b=document.createElement('button');b.id='rgExtraChannelDraftsEntry';b.type='button';b.className='secondary';b.textContent='Дополнительные каналы MAX';b.onclick=()=>window.rgOpenExtraChannelDrafts();s.after(b);};
})();

(function(){
 const add=(p,t,tag='p')=>{const el=document.createElement(tag);el.textContent=t;p.append(el);return el;};
 const request=async(url,body)=>{const r=await fetch(url,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка акции');return d;};
 const button=(p,t,fn)=>{const b=add(p,t,'button');b.type='button';b.className='secondary';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){showNotice(e.message);}finally{b.disabled=false;}};return b;};
 const rules='Передайте код новому организатору. Он должен принять приглашение до создания первой заявки на розыгрыш. Зачёт — после первого завершённого розыгрыша с проверенными подписками и победителем. Один организатор засчитывается один раз. Награда пока не назначена.';
 window.rgOpenOrganizerReferral=async()=>{
  const p=window.openProfileWindow('Приведи организатора','organizer_referral');if(!p)return;
  const marker=document.createElement('span');p.replaceChildren(marker);marker.textContent='Загрузка…';const current=()=>marker.isConnected&&p.dataset.section==='organizer_referral';
  try{const d=await request('/api/organizer-referral/status');if(!current())return;marker.replaceChildren();p.replaceChildren(marker);add(marker,rules);add(marker,d.enabled?'Тестовый приём приглашений открыт':'Приём приглашений пока закрыт','h4');
   add(marker,'Приняли приглашение: '+d.accepted);add(marker,'Подтверждённые организаторы: '+d.qualified);add(marker,'Ожидают подтверждения: '+d.pending);
   if(d.incoming)add(marker,d.incoming==='qualified'?'Ваше приглашение подтверждено':'Ваше приглашение принято. Создайте и завершите розыгрыш.');
   if(d.enabled){
    button(marker,'Получить код приглашения',async()=>{const v=await request('/api/organizer-referral/invite',{});if(!current())return;marker.querySelector('[data-org-code]')?.remove();const c=add(marker,'','div');c.dataset.orgCode='1';const input=document.createElement('input');input.type='text';input.readOnly=true;input.setAttribute('aria-label','Код приглашения организатора');input.value=v.code;input.style.width='100%';c.append(input);button(c,'Копировать код',async()=>{try{await navigator.clipboard.writeText(input.value);showNotice('Код скопирован');}catch{input.focus();input.select();showNotice('Код выделен. Скопируйте вручную.');}});});
    if(d.can_accept){const label=add(marker,'Код приглашения','label'),input=document.createElement('input');input.type='text';input.maxLength=32;input.autocomplete='off';label.append(input);button(marker,'Принять приглашение',async()=>{if(!confirm('Привязать приглашение? Выбрать другого пригласившего после этого нельзя.'))return;await request('/api/organizer-referral/accept',{code:input.value});if(current())await window.rgOpenOrganizerReferral();});}
   }
   button(marker,'Обновить',()=>window.rgOpenOrganizerReferral());
  }catch(e){if(current())marker.textContent=e.message;}
 };
 window.loadOwnerOrganizerReferral=async(before)=>{
  const p=document.getElementById('adminWindowContent');if(!p)return;
  try{const d=await request('/api/admin/organizer-referral'+(before?'?before='+Number(before):''));if(p.dataset.loader!=='loadOwnerOrganizerReferral')return;p.replaceChildren();add(p,rules);add(p,'Тестовый режим. Начислений и выплат нет.');
   add(p,d.enabled?'Приём приглашений открыт':'Приём приглашений закрыт','h4');
   button(p,d.enabled?'Закрыть приём приглашений':'Открыть тестовый приём приглашений',async()=>{if(!confirm(d.enabled?'Остановить новые приглашения? Уже принятые сохранятся.':'Открыть тестовый приём приглашений без обещания награды?'))return;await request('/api/admin/organizer-referral/settings',{enabled:!d.enabled,confirmed:true});await window.loadOwnerOrganizerReferral();});
   add(p,'Принято: '+d.accepted+' · Подтверждено: '+d.qualified+' · Ожидают: '+d.pending);
   for(const r of d.rows){const c=add(p,'','div');c.className='admin-item';add(c,'Приглашение №'+r.id,'h4');add(c,'Пригласивший: '+r.inviter+' · Приглашённый: '+r.invitee);add(c,r.qualified_giveaway_id?'Подтверждено · розыгрыш №'+r.qualified_giveaway_id:'Ожидает подтверждённой жеребьёвки');}
   if(!d.rows.length)add(p,'Приглашений пока нет.');
   if(before)button(p,'К началу',()=>window.loadOwnerOrganizerReferral());
   if(d.next_before)button(p,'Следующая страница',()=>window.loadOwnerOrganizerReferral(d.next_before));
  }catch(e){p.textContent=e.message;}
 };
})();

(function(){
 const add=(p,t,tag='p')=>{const el=document.createElement(tag);el.textContent=t;p.append(el);return el;};
 const money=v=>Number(v).toLocaleString('ru-RU')+' ₽';
 async function render(p,admin){
  if(!p)return;
  const panel=document.createElement('div');p.replaceChildren(panel);panel.textContent='Загрузка…';
  const current=()=>panel.isConnected&&(admin?p.dataset.loader==='loadOwnerPrizeGrowth':p.dataset.section==='prize_growth');
  try{
   const r=await fetch(admin?'/api/admin/prize-growth':'/api/prize-growth',{cache:'no-store'}),d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка расчёта');
   if(!current())return;panel.replaceChildren();
   add(panel,'Акция готовится','h3');
   add(panel,'Расчётная сумма: '+money(d.estimated_rub)+' из '+money(d.max_rub),'h4');
   const bar=document.createElement('progress');bar.max=100;bar.value=d.progress_percent;bar.setAttribute('aria-label','Прогресс предварительного расчёта');bar.style.cssText='width:100%;accent-color:var(--gold,#d4af37)';panel.append(bar);
   add(panel,'Учтено: '+Number(d.counted_participants).toLocaleString('ru-RU')+' из '+Number(d.target_participants).toLocaleString('ru-RU')+' уникальных участников');
   add(panel,'До максимума: '+Number(d.remaining_participants).toLocaleString('ru-RU')+' участников');
   add(panel,'Предварительная механика: '+money(d.rate_rub)+' за одного уникального участника всего RandGoRus. Участие в нескольких розыгрышах не увеличивает расчёт повторно.');
   add(panel,'Это расчёт, а не денежный баланс или гарантированный приз. Финансирование и правила выплаты не утверждены. Выплат нет.');
   if(admin)add(panel,'Учитываются уникальные участники доступных активных и завершённых розыгрышей. При изменении доступности розыгрышей расчёт может измениться. Запуск и выбор получателя приза пока заблокированы.');
   const b=add(panel,'Обновить','button');b.type='button';b.className='secondary';b.onclick=()=>render(p,admin);
  }catch(e){if(current())panel.textContent=e.message;}
 }
 window.rgOpenPrizeGrowth=()=>render(window.openProfileWindow('Приз растёт','prize_growth'),false);
 window.loadOwnerPrizeGrowth=()=>render(document.getElementById('adminWindowContent'),true);
})();

(function(){
 const add=(p,t,tag='p')=>{const el=document.createElement(tag);el.textContent=t;p.append(el);return el;};
 const money=v=>(Number(v)/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
 const key=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
 const req=async(url,body)=>{const r=await fetch(url,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка тестового заказа');return d;};
 const btn=(p,t,fn)=>{const b=add(p,t,'button');b.type='button';b.className='secondary';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){showNotice(e.message);}finally{b.disabled=false;}};return b;};
 window.loadOwnerPaymentSandbox=async function(before){
  const p=document.getElementById('adminWindowContent');if(!p)return;
  const panel=document.createElement('div');p.replaceChildren(panel);panel.textContent='Загрузка…';
  const current=()=>panel.isConnected&&p.dataset.loader==='loadOwnerPaymentSandbox';
  try{
   const d=await req('/api/admin/payment-sandbox'+(before?'?before='+Number(before):''));if(!current())return;panel.replaceChildren();
   add(panel,'Только тестовый контур','h3');add(panel,'Провайдер не подключён. Деньги не списываются, доходы и реальные услуги не начисляются. Срок тестового заказа — 30 минут.');
   const form=add(panel,'','div');form.className='admin-item';add(form,'Создать тестовый заказ','h4');
   const label=add(form,'Черновик платного тарифа','label'),select=document.createElement('select');label.append(select);
   for(const t of d.tariffs){const opt=add(select,t.title+' · '+money(t.price_kopecks),'option');opt.value=String(t.id);}
   let requestKey=key();select.onchange=()=>{requestKey=key();};
   const create=btn(form,'Создать тестовый заказ',async()=>{
    const t=d.tariffs.find(t=>String(t.id)===select.value);if(!t)throw Error('Нет платного тарифа');
    if(!confirm('Создать тестовый заказ на '+money(t.price_kopecks)+'? Реальной оплаты не будет.'))return;
    select.disabled=true;try{await req('/api/admin/payment-sandbox/orders',{tariff_id:t.id,expected_amount_kopecks:t.price_kopecks,request_key:requestKey,confirmed:true});if(current())await window.loadOwnerPaymentSandbox();}finally{select.disabled=false;}
   });create.disabled=!d.tariffs.length;
   const serviceLabels={analytics_start:'Аналитика Старт',analytics_pro:'Аналитика PRO',extra_max_channel:'Дополнительный канал MAX',promotion:'Продвижение розыгрыша',catalog_ad:'Реклама в каталоге',home_ad:'Баннер на главной'};
   const date=v=>new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК';
   const slots=add(panel,'','div');slots.className='admin-item';add(slots,'Тестовые рекламные места','h4');
   add(slots,'По одному месту каждого вида. Бронирование только после имитации оплаты; настоящая реклама не запускается.');
   for(const slot of d.slots||[])add(slots,serviceLabels[slot.service]+': '+(slot.available_now?'Свободно на ближайшие 24 часа':'Первый свободный период с '+date(slot.earliest_start_ms)));
   const states={active:'Действует в тесте',scheduled:'Запланировано',expired:'Срок услуги истёк',unassigned:'Тестовое право не привязано к розыгрышу'};

   const labels={pending:'Ожидает тестового результата',simulated_paid:'Оплата смоделирована',cancelled:'Отменён',expired:'Срок истёк'};
   for(const o of d.rows){
    const c=add(panel,'','div');c.className='admin-item';add(c,'№ '+o.id+' · '+o.title,'h4');add(c,money(o.amount_kopecks)+' · '+labels[o.status]);add(c,'Действителен до: '+new Date(o.expires_ms).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК');
    if(o.simulated_fulfillment)add(c,'Тестовая выдача зафиксирована один раз. Реальный доступ не изменён.');
    if(o.service_spec)add(c,'Услуга: '+serviceLabels[o.service_spec.service]+' · лимит: '+o.service_spec.units+(o.service_spec.duration_days?' · срок: '+o.service_spec.duration_days+' дн.':' · на один розыгрыш'));
    if(o.test_entitlement)add(c,'Тестовое право создано. '+(o.test_entitlement.ends_ms?'Расчётный срок до '+new Date(o.test_entitlement.ends_ms).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК.':'Один дополнительный канал.')+' Реальная активация выключена.');
    if(o.service_state)add(c,states[o.service_state]||'Тестовый статус');
    if(o.test_entitlement?.ends_ms)add(c,'Период: '+date(o.test_entitlement.starts_ms)+' — '+date(o.test_entitlement.ends_ms));
    if(o.renewal_of)add(c,'Продление заказа № '+o.renewal_of);
    const tariff=d.tariffs.find(t=>t.id===o.tariff_id&&t.service_spec.service===o.service_spec?.service);
    if(o.can_renew&&tariff){
     const renewalKey=key();
     btn(c,'Создать заказ на продление',async()=>{
      if(!confirm('Продлить тестовую услугу за '+money(tariff.price_kopecks)+'? Реальной оплаты не будет.'))return;
      await req('/api/admin/payment-sandbox/orders',{tariff_id:tariff.id,expected_amount_kopecks:tariff.price_kopecks,request_key:renewalKey,renewal_of:o.id,confirmed:true});
      if(current())await window.loadOwnerPaymentSandbox();
     });
    }


    if(o.status==='pending'){
     const reference=key();
     const settle=async status=>{if(!confirm(status==='simulated_paid'?'Смоделировать успешную оплату? Деньги не поступят.':'Отменить тестовый заказ?'))return;
      await req('/api/admin/payment-sandbox/orders/'+o.id+'/result',{status,reference,amount_kopecks:o.amount_kopecks,currency:'RUB',confirmed:true});if(current())await window.loadOwnerPaymentSandbox(before);};
     btn(c,'Смоделировать оплату',()=>settle('simulated_paid'));btn(c,'Отменить заказ',()=>settle('cancelled'));
    }
   }
   if(!d.rows.length)add(panel,'Тестовых заказов пока нет.');
   btn(panel,'Обновить',()=>window.loadOwnerPaymentSandbox(before));if(before)btn(panel,'К началу',()=>window.loadOwnerPaymentSandbox());if(d.next)btn(panel,'Следующая страница',()=>window.loadOwnerPaymentSandbox(d.next));
  }catch(e){if(current())panel.textContent=e.message;}
 };
})();

(function(){
 const add=(p,t,tag='p')=>{const el=document.createElement(tag);el.textContent=t;p.append(el);return el;};
 const money=v=>(Number(v)/100).toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';
 const date=v=>new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК';
 const button=(p,t,fn)=>{const b=add(p,t,'button');b.type='button';b.className='secondary';b.onclick=fn;return b;};
 const descriptions={analytics_start:'Расширенная аналитика одного розыгрыша',analytics_pro:'Расширенная аналитика до 10 розыгрышей',extra_max_channel:'Один дополнительный канал MAX для одного розыгрыша',promotion:'Продвижение одного розыгрыша',catalog_ad:'Одно рекламное размещение в каталоге',home_ad:'Один баннер на главной'};
 window.rgOpenBuyer=async function(section='tariffs'){
  const p=window.openProfileWindow('Мои услуги и заказы','buyer');if(!p)return;
  const panel=document.createElement('div');p.replaceChildren(panel);panel.textContent='Загрузка…';
  const uid=String(window.RG_USER_ID||'');
  const current=()=>panel.isConnected&&p.dataset.section==='buyer'&&uid===String(window.RG_USER_ID||'');
  try{
   const r=await fetch('/api/buyer/overview',{cache:'no-store'}),d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка загрузки');
   if(!current())return;panel.replaceChildren();
   add(panel,'Продажи пока закрыты','h3');add(panel,'Базовые розыгрыши бесплатны. Цены и условия ниже предварительные. Оплата и платное продление пока недоступны.');
   const tabs=add(panel,'','div');tabs.className='admin-item';
   const content=add(panel,'','div');
   function render(tab){
    section=tab;content.replaceChildren();
    for(const b of tabs.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.tab===tab));
    if(tab==='tariffs'){
     add(content,'Тарифы','h3');
     for(const kind of ['organizer','advertising']){
      add(content,kind==='organizer'?'Инструменты организаторов':'Реклама','h4');
      const items=d.tariffs.filter(t=>t.kind===kind);
      if(!items.length)add(content,'Тарифы готовятся.');
      for(const t of items){
       const c=add(content,'','div');c.className='admin-item';add(c,t.title,'h4');add(c,money(t.price_kopecks)+' · предварительная цена');add(c,descriptions[t.service]||'Условия готовятся');
       if(t.duration_days)add(c,'Срок: '+t.duration_days+' дн.');add(c,'Покупка пока недоступна.');
      }
     }
    }else if(tab==='access'){
     add(content,'Мои услуги','h3');add(content,'Здесь отображается выданный владельцем тестовый доступ. Это не оплаченные покупки.');
     const labels={active:'Действует',scheduled:'Запланирован',expired:'Срок истёк',revoked:'Отозван'};
     if(!d.access.length)add(content,'У вас пока нет выданных тестовых услуг.');
     for(const a of d.access){
      const c=add(content,'','div');c.className='admin-item';add(c,a.title,'h4');add(c,'Тестовый доступ · '+labels[a.state]);add(c,'Период: '+date(a.starts_ms)+' — '+date(a.ends_ms));add(c,'Использовано розыгрышей: '+a.used_draws+' из '+a.draw_limit);add(c,a.state==='active'?'Доступно новых розыгрышей: '+a.remaining_draws:'Доступ не активен.');
      if(a.state==='active'&&a.feature==='analytics')button(c,'Открыть аналитику',()=>window.rgOpenOrganizerAnalytics());
      add(c,'Платное продление пока недоступно.');
     }
    }else{
     add(content,'История заказов','h3');add(content,'Реальные заказы ещё недоступны. Тестовые операции админки здесь не отображаются.');add(content,'Оплата и возвраты не выполняются.');
    }
   }
   for(const [id,title] of [['tariffs','Тарифы'],['access','Мои услуги'],['orders','История заказов']]){const b=button(tabs,title,()=>render(id));b.dataset.tab=id;}
   render(section);button(panel,'Обновить',()=>window.rgOpenBuyer(section));
  }catch(e){if(current())panel.textContent='Ошибка: '+e.message;}
 };
 const previous=window.loadProfile;
 if(typeof previous==='function')window.loadProfile=async function(...args){
  await previous.apply(this,args);document.getElementById('rgBuyerEntry')?.remove();
  const anchor=document.getElementById('rgExtraChannelDraftsEntry')||document.getElementById('profileStats');
  if(!anchor||!window.RG_AUTH_TOKEN||window.RG_APP_MODE!=='organizer')return;
  const b=document.createElement('button');b.type='button';b.id='rgBuyerEntry';b.className='secondary';b.textContent='Мои услуги и заказы';b.onclick=()=>window.rgOpenBuyer();anchor.after(b);
 };
})();

(function(){
 const add=(p,t,tag='p')=>{const el=document.createElement(tag);el.textContent=t;p.append(el);return el;};
 const key=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
 const req=async(url,body)=>{const r=await fetch(url,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка обращения');return d;};
 const btn=(p,t,fn)=>{const b=add(p,t,'button');b.type='button';b.className='secondary';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){showNotice(e.message);}finally{b.disabled=false;}};return b;};
 const categories={question:'Вопрос',idea:'Предложение',bug:'Ошибка',payment:'Оплата и услуги',other:'Другое'};
 const statuses={new:'Ожидает ответа',answered:'Есть ответ',closed:'Закрыто'};
 const active=(p,staff)=>staff?p.dataset.loader==='loadAdminFeedback':p.dataset.section==='feedback';
 const base=staff=>staff?'/api/admin/feedback':'/api/feedback';
 const text=(p,v)=>{const el=add(p,v);el.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';return el;};
 const time=v=>new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК';
 async function thread(p,staff,id,filter,before){
  const panel=document.createElement('div');p.replaceChildren(panel);panel.textContent='Загрузка…';
  const current=()=>panel.isConnected&&active(p,staff);
  try{
   const d=await req(base(staff)+'/'+id+(before?'?before='+before:''));if(!current())return;panel.replaceChildren();
   btn(panel,'К обращениям',()=>list(p,staff,filter));add(panel,'Обращение №'+d.id,'h3');add(panel,categories[d.category]+' · '+statuses[d.status]);
   if(staff)add(panel,'ID пользователя: '+d.user_id);
   if(d.next_before)btn(panel,'Более ранние сообщения',()=>thread(p,staff,id,filter,d.next_before));
   if(before)btn(panel,'К последним сообщениям',()=>thread(p,staff,id,filter));
   for(const m of d.messages){const c=add(panel,'','div');c.className='admin-item';add(c,m.role==='support'?'Поддержка RandGoRus':'Пользователь','h4');text(c,m.message);add(c,time(m.created_ms),'small');}
   if(d.status!=='closed'&&!before){
    const l=add(panel,staff?'Ответ':'Дополнение','label'),input=document.createElement('textarea');input.maxLength=2000;input.rows=4;l.append(input);
    let requestKey=key();input.oninput=()=>{requestKey=key();};
    btn(panel,staff?'Отправить ответ':'Отправить сообщение',async()=>{if(!input.value.trim())throw Error('Введите сообщение');input.disabled=true;try{await req(base(staff)+'/'+id+(staff?'/reply':'/message'),{[staff?'reply':'message']:input.value,request_key:requestKey});if(current())await thread(p,staff,id,filter);}finally{input.disabled=false;}});
    btn(panel,'Закрыть обращение',async()=>{if(!confirm('Закрыть обращение? Продолжить переписку после закрытия нельзя.'))return;await req(base(staff)+'/'+id+'/close',{confirmed:true});if(current())await thread(p,staff,id,filter);});
   }
   btn(panel,'Обновить',()=>thread(p,staff,id,filter,before));
  }catch(e){if(current())panel.textContent=e.message;}
 }
 async function list(p,staff,filter=staff?'open':'all',before){
  if(!p)return;const panel=document.createElement('div');p.replaceChildren(panel);panel.textContent='Загрузка…';
  const current=()=>panel.isConnected&&active(p,staff);
  try{
   const d=await req(base(staff)+(staff?'':'/mine')+'?status='+filter+(before?'&before='+before:''));if(!current())return;panel.replaceChildren();
   add(panel,staff?'Поддержка пользователей':'Мои обращения','h3');
   if(!staff){const form=add(panel,'','div');form.className='admin-item';add(form,'Новое обращение','h4');const label=add(form,'Тема','label'),select=document.createElement('select');select.setAttribute('aria-label','Тема');label.append(select);for(const [v,t] of Object.entries(categories)){const o=add(select,t,'option');o.value=v;}
    const l=add(form,'Сообщение','label'),input=document.createElement('textarea');input.rows=4;input.maxLength=2000;l.append(input);add(form,'Не отправляйте пароли, коды доступа или реквизиты банковских карт.');
    let requestKey=key();input.oninput=select.onchange=()=>{requestKey=key();};
    btn(form,'Создать обращение',async()=>{if(input.value.trim().length<5)throw Error('Напишите сообщение подробнее');input.disabled=select.disabled=true;try{const r=await req('/api/feedback',{category:select.value,message:input.value,request_key:requestKey});if(current())await thread(p,false,r.id,filter);}finally{input.disabled=select.disabled=false;}});
   }
   const filters=add(panel,'','div');for(const [v,t] of [['open','Открытые'],['new','Без ответа'],['answered','С ответом'],['closed','Закрытые'],['all','Все']]){const b=btn(filters,t,()=>list(p,staff,v));b.setAttribute('aria-pressed',String(filter===v));}
   if(!d.rows.length)add(panel,'Обращений нет.');
   for(const r of d.rows){const c=add(panel,'','div');c.className='admin-item';add(c,'№ '+r.id+' · '+(categories[r.category]||'Другое'),'h4');add(c,statuses[r.status]+' · сообщений: '+r.message_count);text(c,r.message.slice(0,200));btn(c,'Открыть обращение № '+r.id,()=>thread(p,staff,r.id,filter));}
   if(before)btn(panel,'К началу',()=>list(p,staff,filter));if(d.next_before)btn(panel,'Следующая страница',()=>list(p,staff,filter,d.next_before));
   btn(panel,'Обновить',()=>list(p,staff,filter,before));
  }catch(e){if(current())panel.textContent=e.message;}
 }
 window.openFeedback=()=>list(window.openProfileWindow('Обратная связь','feedback'),false);
 window.loadAdminFeedback=()=>list(document.getElementById('adminWindowContent'),true);
})();

(function(){
 const add=(p,t,tag='p')=>{const el=document.createElement(tag);el.textContent=t;p.append(el);return el;};
 const req=async(url,body)=>{const r=await fetch(url,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка жалобы');return d;};
 const btn=(p,t,fn)=>{const b=add(p,t,'button');b.type='button';b.className='secondary';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){showNotice(e.message);}finally{b.disabled=false;}};return b;};
 const reasons={scam:'Похоже на обман',forbidden:'Запрещённый приз',rules:'Нарушены условия',channel:'Проблема с каналом',prize_not_received:'Приз не получен',other:'Другая причина',web:'Жалоба из Mini App'};
 const outcomes={confirmed:'Нарушение подтверждено',not_confirmed:'Нарушение не подтверждено',insufficient:'Недостаточно сведений'};
 const text=(p,v)=>{const el=add(p,v);el.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';return el;};
 function selectField(p,title,options){const l=add(p,title,'label'),el=document.createElement('select');el.setAttribute('aria-label',title);l.append(el);for(const [v,t] of Object.entries(options)){const o=add(el,t,'option');o.value=v;}return el;}
 window.reportGiveaway=async id=>{
  await window.rgAuthReady;if(!window.RG_AUTH_TOKEN)return showNotice('Откройте приложение через MAX');
  document.getElementById('modal')?.classList.remove('show');
  const p=window.openProfileWindow('Жалоба на розыгрыш','report_form');if(!p)return;p.replaceChildren();
  add(p,'Розыгрыш №'+Number(id),'h3');add(p,'Укажите причину. Жалоба не блокирует организатора автоматически.');
  const select=selectField(p,'Причина',Object.fromEntries(Object.entries(reasons).filter(([k])=>k!=='web')));
  const l=add(p,'Описание','label'),input=document.createElement('textarea');input.maxLength=1000;input.rows=4;l.append(input);
  add(p,'Не указывайте пароли, банковские реквизиты или лишние персональные данные.');
  btn(p,'Отправить жалобу',async()=>{
   if(!confirm('Отправить жалобу на проверку?'))return;
   input.disabled=select.disabled=true;
   try{const r=await req('/api/giveaways/'+Number(id)+'/report',{reason_code:select.value,reason_text:input.value});if(p.dataset.section==='report_form'){p.replaceChildren();add(p,r.message,'h3');add(p,'Номер жалобы: '+r.id);btn(p,'Мои жалобы',()=>window.rgOpenMyReports());}}finally{input.disabled=select.disabled=false;}
  });
 };
 async function list(p,staff,filter=staff?'open':'all',before){
  if(!p)return;const panel=document.createElement('div');p.replaceChildren(panel);panel.textContent='Загрузка…';
  const current=()=>panel.isConnected&&(staff?p.dataset.loader==='loadAdminReports':p.dataset.section==='my_reports');
  try{
   const d=await req((staff?'/api/admin/reports':'/api/reports/mine')+'?status='+filter+(before?'&before='+before:''));if(!current())return;panel.replaceChildren();
   add(panel,staff?'Жалобы пользователей':'Мои жалобы','h3');if(staff)add(panel,'Решение по жалобе не снимает розыгрыш с публикации и не блокирует организатора. Для санкций требуются отдельные права.');
   const filters=add(panel,'','div');for(const [v,t] of [['open','Открытые'],['closed','Рассмотренные'],['all','Все']]){const b=btn(filters,t,()=>list(p,staff,v));b.setAttribute('aria-pressed',String(filter===v));}
   if(!d.rows.length)add(panel,'Жалоб нет.');
   for(const r of d.rows){
    const c=add(panel,'','div');c.className='admin-item';add(c,'№ '+r.id+' · '+(r.title||'Розыгрыш №'+r.giveaway_id),'h4');add(c,reasons[r.reason_code]||r.reason_code);text(c,r.reason_text);add(c,r.created_at+' UTC · '+(r.status==='closed'?'Рассмотрена':'Ожидает проверки'));
    if(staff){add(c,'Розыгрыш №'+r.giveaway_id+' · организатор '+r.organizer_id);add(c,'Автор жалобы: '+r.user_id);}
    if(r.status==='closed'){add(c,r.outcome?outcomes[r.outcome]:'Закрыта до введения журнала решений','b');if(r.explanation)text(c,r.explanation);}
    if(staff&&r.status!=='closed'){
     const choice=selectField(c,'Решение по жалобе № '+r.id,outcomes),l=add(c,'Пояснение (видно автору жалобы)','label'),input=document.createElement('textarea');input.maxLength=1000;input.rows=3;l.append(input);
     btn(c,'Зафиксировать решение',async()=>{if(input.value.trim().length<5)throw Error('Укажите пояснение');if(!confirm('Зафиксировать решение и закрыть жалобу? Изменить его после этого нельзя.'))return;await req('/api/admin/reports/'+r.id+'/close',{outcome:choice.value,explanation:input.value,confirmed:true});if(current())await list(p,true,filter);});
    }
   }
   if(before)btn(panel,'К началу',()=>list(p,staff,filter));if(d.next_before)btn(panel,'Следующая страница',()=>list(p,staff,filter,d.next_before));btn(panel,'Обновить',()=>list(p,staff,filter,before));
  }catch(e){if(current())panel.textContent=e.message;}
 }
 window.loadAdminReports=()=>list(document.getElementById('adminWindowContent'),true);
 window.rgOpenMyReports=()=>list(window.openProfileWindow('Мои жалобы','my_reports'),false);
 const previous=window.loadProfile;
 if(typeof previous==='function')window.loadProfile=async function(...args){
  await previous.apply(this,args);document.getElementById('rgMyReportsEntry')?.remove();
  const anchor=document.getElementById('profileStats');if(!anchor||!window.RG_AUTH_TOKEN)return;
  const b=document.createElement('button');b.type='button';b.id='rgMyReportsEntry';b.className='secondary';b.textContent='Мои жалобы';b.onclick=()=>window.rgOpenMyReports();anchor.after(b);
 };
})();

(function(){
 const add=(p,t,tag='p')=>{const el=document.createElement(tag);el.textContent=t;p.append(el);return el;};
 const key=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
 const req=async(url,body)=>{const r=await fetch(url,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка ограничения');return d;};
 const btn=(p,t,fn)=>{const b=add(p,t,'button');b.type='button';b.className='secondary';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){showNotice(e.message);}finally{b.disabled=false;}};return b;};
 const input=(p,t)=>{const l=add(p,t,'label'),i=document.createElement('input');i.setAttribute('aria-label',t);l.append(i);return i;};
 const select=(p,t,options)=>{const l=add(p,t,'label'),i=document.createElement('select');i.setAttribute('aria-label',t);l.append(i);for(const [v,label] of options){const o=add(i,label,'option');o.value=v;}return i;};
 const date=v=>new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК';
 const kindName=k=>k==='organizer'?'Организатор':'Канал MAX';
 const states={active:'Действует',expired:'Срок истёк',revoked:'Снято'};
 async function list(loader,filter='active',before){
  const p=document.getElementById('adminWindowContent');if(!p)return;
  const panel=document.createElement('div');p.replaceChildren(panel);panel.textContent='Загрузка…';
  const current=()=>panel.isConnected&&p.dataset.loader===loader;
  try{
   const a=await req('/api/auth/session'),d=await req('/api/admin/blocks?status='+filter+(before?'&before='+before:''));if(!current())return;panel.replaceChildren();
   const rights=a.moderator_permissions||[],has=k=>a.is_admin||rights.includes(k);
   add(panel,'Ограничения организаторов и каналов','h3');add(panel,'Запрет создания и новой публикации. Действующие розыгрыши и их результаты не изменяются.');
   if(has('blocks_add')){
    const form=add(panel,'','div');form.className='admin-item';add(form,'Добавить ограничение','h4');
    const kind=select(form,'Тип ограничения',[['organizer','Организатор'],['channel','Канал MAX']]),id=input(form,'MAX ID'),duration=select(form,'Срок',[['1','1 сутки'],['7','7 суток'],['30','30 суток'],...(a.is_admin?[['90','90 суток'],['forever','Бессрочно']]:[])]),reason=input(form,'Причина (видна пользователю)');
    reason.maxLength=500;const report=has('reports')?input(form,'Номер подтверждённой жалобы (необязательно)'):null;
    let requestKey=key();for(const f of [kind,id,duration,reason,report].filter(Boolean))f.oninput=()=>{requestKey=key();};
    btn(form,'Добавить ограничение',async()=>{
     if(!id.value.trim()||!reason.value.trim())throw Error('Укажите ID и причину');
     if(!confirm('Ограничить создание и новую публикацию розыгрышей? Причина будет видна пользователю.'))return;
     const fields=[kind,id,duration,reason,report].filter(Boolean);for(const f of fields)f.disabled=true;
     try{await req('/api/admin/blocks',{kind:kind.value,target_id:id.value.trim(),reason:reason.value,duration_days:duration.value==='forever'?null:Number(duration.value),request_key:requestKey,report_id:report?.value.trim()?Number(report.value):null,confirmed:true});if(current())await list(loader,filter);}finally{for(const f of fields)f.disabled=false;}
    });
   }
   const filters=add(panel,'','div');for(const [v,t] of [['active','Действующие'],['expired','Истёкшие'],['revoked','Снятые'],['all','Все']]){const b=btn(filters,t,()=>list(loader,v));b.setAttribute('aria-pressed',String(filter===v));}
   if(!d.rows.length)add(panel,'Ограничений нет.');
   for(const r of d.rows){const c=add(panel,'','div');c.className='admin-item';add(c,'№ '+r.id+' · '+kindName(r.kind)+' · '+r.target_id,'h4');add(c,states[r.state]);add(c,r.reason);add(c,'Создано: '+r.created_at+' UTC');add(c,r.expires_ms===null?'Бессрочно':'До: '+date(r.expires_ms));if(r.created_by)add(c,'Установил: '+r.created_by);if(r.report_id)add(c,'Подтверждённая жалоба № '+r.report_id);if(r.revoked_at)add(c,'Снято: '+r.revoked_at+' UTC · '+r.revoke_reason);
    if(r.can_revoke){const reason=input(c,'Причина снятия № '+r.id);reason.maxLength=500;btn(c,'Снять ограничение',async()=>{if(!reason.value.trim())throw Error('Укажите причину');if(!confirm('Снять ограничение?'))return;await req('/api/admin/blocks/'+r.id+'/revoke',{reason:reason.value,confirmed:true});if(current())await list(loader,filter);});}
   }
   if(before)btn(panel,'К началу',()=>list(loader,filter));if(d.next_before)btn(panel,'Следующая страница',()=>list(loader,filter,d.next_before));btn(panel,'Обновить',()=>list(loader,filter,before));
  }catch(e){if(current())panel.textContent=e.message;}
 }
 window.loadOwnerBlocks=()=>list('loadOwnerBlocks');
 window.loadModeratorBlocks=()=>list('loadModeratorBlocks');
 window.rgOpenRestrictions=async()=>{
  const p=window.openProfileWindow('Мои ограничения','my_restrictions');if(!p)return;
  const panel=document.createElement('div');p.replaceChildren(panel);panel.textContent='Загрузка…';
  const current=()=>panel.isConnected&&p.dataset.section==='my_restrictions';
  try{const d=await req('/api/restrictions/mine');if(!current())return;panel.replaceChildren();add(panel,'Ограничения на новые розыгрыши','h3');add(panel,'Действующие розыгрыши не изменяются. Если вы не согласны с ограничением, обратитесь в поддержку.');
   if(!d.rows.length)add(panel,'Действующих ограничений нет.');
   for(const r of d.rows){const c=add(panel,'','div');c.className='admin-item';add(c,kindName(r.kind)+' · '+r.target_id,'h4');add(c,r.reason);add(c,r.expires_ms===null?'Бессрочно':'До: '+date(r.expires_ms));}
   btn(panel,'Обратная связь',()=>window.openFeedback());btn(panel,'Обновить',()=>window.rgOpenRestrictions());
  }catch(e){if(current())panel.textContent=e.message;}
 };
 const previous=window.loadProfile;
 if(typeof previous==='function')window.loadProfile=async function(...args){
  await previous.apply(this,args);document.getElementById('rgRestrictionsEntry')?.remove();
  const anchor=document.getElementById('profileStats');if(!anchor||!window.RG_AUTH_TOKEN||window.RG_APP_MODE!=='organizer')return;
  const b=document.createElement('button');b.type='button';b.id='rgRestrictionsEntry';b.className='secondary';b.textContent='Мои ограничения';b.onclick=()=>window.rgOpenRestrictions();anchor.after(b);
 };
})();

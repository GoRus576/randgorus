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
    return kind==='participations'?'🎁 Мои участия':kind==='wins'?'🏆 Мои победы':kind==='giveaways'?'📋 Мои конкурсы':kind==='messages'?'💬 Мои сообщения':kind==='channels'?'📢 Мои каналы':'Профиль';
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
    if(status)status.textContent=mode==='organizer'?'📣 Режим организатора':'🎁 Режим конкурсанта';
    if(switchText)switchText.textContent=mode==='organizer'?'Сейчас: Организатор':'Сейчас: Конкурсант';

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
      showNotice(mode==='organizer'?'📣 Режим организатора включён':'🎁 Режим конкурсанта включён');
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
      '<button type="button" onclick="showNotice(\'💰 «Приз растёт» активна: каждый участник добавляет 2 ₽. Максимум — 10 000 ₽ при 5 000 участниках.\')">💰 <b>Приз растёт</b><br><small style="display:block;margin-top:5px;color:#e8c56b;font-weight:700">АКТИВНА · +2 ₽ за участника · максимум 10 000 ₽</small></button>'+ 
      '<button type="button" onclick="showNotice(\'🤝 Акция «Приведи организатора» пока закрыта. Скоро откроем.\')">🤝 <b>Приведи организатора</b><br><small style="display:block;margin-top:5px;color:#8f8f8f;font-weight:700">🔒 СКОРО · акция видна, но участие пока закрыто</small></button>'+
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
    }catch(e){showNotice(e.message||'Не удалось открыть горячий конкурс');}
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
          ?'<div><b>'+Number(d.giveaways_count||0)+'</b><small>📋 Конкурсы</small></div><div><b>'+Number(d.organizer_active_count||0)+'</b><small>🟢 Активные</small></div><div><b>'+Number(d.organizer_participants_count||0)+'</b><small>👥 Участники</small></div>'
          :'<div><b>'+Number(d.participations_count||0)+'</b><small>🎁 Участия</small></div><div><b>'+Number(d.wins_count||0)+'</b><small>🏆 Победы</small></div>';
      }else{
        document.querySelectorAll('[data-rg-role],[data-rg-nav-role]').forEach(el=>{el.style.display='none';});
        setTimeout(()=>window.rgOpenModeChooser(false),0);
        document.getElementById('profileStats').innerHTML='<div><b>'+Number(d.participations_count||0)+'</b><small>🎁 Участия</small></div><div><b>'+Number(d.giveaways_count||0)+'</b><small>📋 Конкурсы</small></div>';
      }
      document.getElementById('pname').value=p.first_name||'';document.getElementById('purl').value=p.max_profile_url||'';
    }catch(e){document.getElementById('profileName').textContent='Профиль';}
  };

  function rgParticipationCardHtml(g){
    const st=String(g.status||''),photo=g.image_url?'<img src="'+esc(g.image_url)+'" alt="'+esc(g.title||'Розыгрыш')+'">':'<div class="participation-no-photo">🎁</div>',end=[g.end_date,g.end_time].filter(Boolean).join(' ');
    return '<article class="participation-card" onclick="openContestPage('+Number(g.id)+')">'+photo+'<div class="participation-card-body"><div class="participation-card-top"><span class="participation-status '+esc(st)+'">'+esc(statusText(st))+'</span></div><h3>'+esc(g.title||'Без названия')+'</h3><p class="participation-prize">🎁 '+esc(g.prize||'Приз не указан')+'</p><div class="participation-meta"><span>👥 '+Number(g.participants||0)+' участников</span>'+(end?'<span>📅 '+esc(end)+'</span>':'')+'</div><button type="button" class="participation-open">ОТКРЫТЬ КОНКУРС</button></div></article>';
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
    return '<div class="profile-contest-item" role="button" tabindex="0" onclick="show('+Number(g.id)+')"><b>🎁 '+esc(g.title||'Без названия')+'</b><span>🎁 Приз: '+esc(g.prize||'—')+'</span><span>👥 Участников: '+Number(g.participants||0)+'</span><span>📌 Статус: '+esc(statusText(g.status))+'</span>'+edit+draw+'</div>';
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
      const g=await gr.json();if(!gr.ok)throw Error(g.error||'Не удалось открыть конкурс');
      const done=g.status==='finished'||g.status==='completed';if(done)throw Error('Завершённый конкурс редактировать нельзя');
      const deliveryValues=['Доставка','Личная встреча','Электронный приз'];
      const currentDelivery=String(g.delivery_type||'');
      const deliveryOptions=(currentDelivery&&!deliveryValues.includes(currentDelivery)?'<option selected value="'+esc(currentDelivery)+'">'+esc(currentDelivery)+'</option>':'')+deliveryValues.map(x=>'<option value="'+esc(x)+'"'+(x===currentDelivery?' selected':'')+'>'+esc(x)+'</option>').join('');
      const channelOptions=(channels||[]).map(ch=>'<option value="'+esc(ch.link||'')+'">'+esc(ch.title||'Канал')+'</option>').join('');
      const moderationNote=(g.status==='active'||g.status==='rejected')?'<p class="my-edit-warning">⚠️ После сохранения конкурс будет отправлен на повторную модерацию.</p>':'';
      box.innerHTML='<h2>✏️ Редактировать конкурс</h2>'+moderationNote+'<div class="my-giveaway-edit">'+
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
      if(!r.ok)throw Error(d.error||'Не удалось сохранить конкурс');
      closeModal();
      const list=document.getElementById('myList');if(list){list.dataset.section='';await loadMySection('giveaways');}
      await loadProfile();if(typeof loadCatalog==='function')loadCatalog();
      showNotice(d.remoderation?'✅ Сохранено и отправлено на модерацию':'✅ Конкурс сохранён');
    }catch(e){showNotice(e.message||'Ошибка сохранения');}
  };

  window.runManualDraw=async function(id){
    if(!(await auth()))return showNotice('Откройте приложение через MAX');
    if(!confirm('Провести жеребьёвку сейчас? Действие завершит конкурс.'))return;
    try{const r=await fetch('/api/giveaways/'+Number(id)+'/draw',{method:'POST'}),d=await r.json();if(!r.ok)throw Error(d.error||'Ошибка');showNotice('🏆 Жеребьёвка проведена. Победителей: '+Number(d.winners?.length||0));await loadMySection('giveaways');await loadProfile();if(typeof loadCatalog==='function')loadCatalog();}catch(e){showNotice(e.message||'Не удалось провести жеребьёвку');}
  };

  window.saveProfile=async function(e){
    if(e)e.preventDefault();if(!(await auth()))return showNotice('Откройте приложение через MAX');
    const body={first_name:document.getElementById('pname')?.value?.trim()||'',max_profile_url:document.getElementById('purl')?.value?.trim()||''};
    try{const r=await fetch('/api/profile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),d=await r.json();if(!r.ok)throw Error(d.error||'Не удалось сохранить профиль');await loadProfile();const edit=document.getElementById('profileEdit');if(edit)edit.style.display='none';showNotice('Профиль сохранён ✓');}catch(err){showNotice(err.message||'Ошибка сохранения');}
  };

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
      return rows;
    }catch{return[];}
  }
  window.loadChannelOptions=loadChannelOptions;

  window.createGiveaway=async function(){
    const submit=document.querySelector('#createView button[onclick="createGiveaway()"]');
    const previousText=submit?.textContent||'';
    try{
      if(rgCreateBusy)return showNotice('Конкурс уже отправляется…');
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
      if(!title)return showNotice('Укажите название конкурса');
      if(!prize)return showNotice('Укажите приз');
      if(!image)return showNotice('Добавьте и обрежьте фотографию приза');
      if(!description)return showNotice('Заполните описание и условия');
      if(!channel)return showNotice('Выберите обязательный канал');
      if(!delivery)return showNotice('Укажите способ получения приза');
      if(!date||!time)return showNotice('Укажите дату и время окончания');
      if(!Number.isInteger(winners)||winners<1||winners>100)return showNotice('Количество победителей: от 1 до 100');
      const createKey=rgEnsureCreateRequestKey();
      const body={title,prize,description,delivery_type:delivery,channel_url:channel,end_date:date,end_time:time,winners_count:winners,image_url:image,create_request_key:createKey,winner_mode:document.querySelector('input[name="winnerMode"]:checked')?.value||'auto',timezone_offset:180};
      rgCreateBusy=true;
      if(submit){submit.disabled=true;submit.textContent='⏳ ОТПРАВЛЯЮ…';}
      const r=await fetch('/api/giveaways',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const d=await r.json().catch(()=>({}));
      if(!r.ok)throw Error(d.error||'Не удалось отправить конкурс');
      showNotice(d.idempotent?'✅ Этот конкурс уже был отправлен':'🎉 Розыгрыш отправлен на модерацию!');
      if(typeof loadCatalog==='function')loadCatalog();
    }catch(e){
      console.error('createGiveaway:',e);
      showNotice(e.message||'Ошибка создания конкурса');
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
    if(ch.status==='connected')return rgChannelCard('connected','✅ '+title,'RandGoRus добавлен и подтверждён администратором. Канал готов для конкурсов.',ch);
    if(ch.status==='added_not_admin')return rgChannelCard('waiting-admin','🟡 '+title,'Бот уже добавлен. Осталось назначить RandGoRus администратором канала.',ch);
    if(ch.status==='temporary_error')return rgChannelCard('temporary','⚠️ '+title,'MAX временно не ответил на проверку. Повторим автоматически.',ch);
    if(ch.status==='wrong_owner')return rgChannelCard('error','🔴 '+title,'Канал принадлежит другому владельцу и не может быть подключён к этому профилю.',ch);
    if(ch.status==='not_channel')return rgChannelCard('error','🔴 '+title,'RandGoRus найден в группе/чате, но для конкурсов нужен именно канал MAX.',ch);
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
        '<div class="channel-connect-step"><b>2️⃣ Добавьте бота в канал</b><p>В настройках канала найдите добавление участников или ботов и добавьте <strong>@se14170608_bot</strong>. Сначала просто добавьте его в канал.</p></div>'+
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

  function rgConversationHtml(x){const tid=String(x.thread_user_id||'');return '<button type="button" class="profile-contest-item" onclick="openGiveawayChat('+Number(x.id)+',\''+esc(tid)+'\')"><b>💬 '+esc(x.title||'Конкурс')+'</b><span>👤 '+esc(x.peer_name||'Собеседник')+'</span><span>'+esc(String(x.last_message||'').slice(0,120))+'</span><span>Сообщений: '+Number(x.messages_count||0)+'</span></button>';}
  async function rgLoadMessagePage(offset=0,append=false){
    const box=profileTarget();if(!box||box.dataset.section!=='messages')return;
    const r=await fetch('/api/messages/conversations?limit=30&offset='+Number(offset),{cache:'no-store'}),rows=await r.json();if(!r.ok)throw Error(rows.error||'Ошибка');
    const hasMore=r.headers.get('X-RandGoRus-Has-More')==='1',nextOffset=Number(r.headers.get('X-RandGoRus-Next-Offset')||0);
    if(!append)box.innerHTML='<div class="profile-messages-head"><b>💬 Мои сообщения</b><small>Переписки по конкурсам</small></div>'+(rows.length?'<div id="rgConversationRows">'+rows.map(rgConversationHtml).join('')+'</div>':'<p class="profile-empty-message">💬 Пока нет сообщений.</p>');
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
    if(st==='active'&&!g.ended)actions+='<p class="profile-empty-message">⏳ Жеребьёвка станет доступна после окончания конкурса.</p>';
    if(st==='suspended')actions+='<p class="profile-empty-message">⚠️ '+esc(g.suspended_reason||'Обязательный канал временно не подтверждён')+'</p><div class="admin-buttons"><button class="no" onclick="adminSetStatus('+g.id+',\'rejected\')">❌ Отклонить окончательно</button></div>';
    return '<div class="admin-item">'+img+'<span class="admin-status '+esc(st)+'">'+esc(statusText(st))+'</span><h4>'+esc(g.title||'Без названия')+'</h4><p>🎁 '+esc(g.prize||'—')+'</p><p>👤 '+esc(g.organizer_name||g.organizer_id||'—')+' · 👥 '+Number(g.participants||0).toLocaleString('ru-RU')+'</p>'+actions+'</div>';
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

  function adminUserCard(u){return '<button type="button" class="admin-item admin-user" onclick="openAdminUserProfile(\''+esc(u.max_user_id)+'\')" style="text-align:left;color:inherit;width:100%;cursor:pointer"><h4>👤 '+esc(u.first_name||'Без имени')+'</h4><p>🆔 '+esc(u.max_user_id||'—')+'</p><p>🎁 Участий: '+Number(u.participations||0)+' · 🏆 Побед: '+Number(u.wins||0)+' · 📋 Конкурсов: '+Number(u.giveaways||0)+'</p><p style="color:#d4af37">Открыть профиль →</p></button>';}

  async function loadAdminGiveawayPage(status='',offset=0,append=false){
    const box=adminTarget();if(!box)return;
    const page=await adminFetchPage('/api/admin/giveaways?limit=40&offset='+Number(offset)+(status?'&status='+encodeURIComponent(status):''));
    if(!append){box.innerHTML=(status==='pending'?'<h3 style="grid-column:1/-1">⏳ На модерации</h3>':'')+(page.rows.length?'<div id="rgAdminGiveawayRows">'+page.rows.map(adminCard).join('')+'</div>':'<p>'+(status==='pending'?'Сейчас конкурсов на модерации нет.':'Конкурсов пока нет.')+'</p>');}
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
  window.openAdminUserProfile=async function(userId){const modal=document.getElementById('modal'),box=document.getElementById('modalContent');if(!modal||!box)return;box.innerHTML='<p></p>';modal.classList.add('show');try{const p=await adminFetch('/api/admin/users/'+encodeURIComponent(userId));const link=p.max_profile_url?'<a class="admin-contact" href="'+esc(p.max_profile_url)+'" target="_blank" rel="noopener">Открыть профиль MAX</a>':'';box.innerHTML='<h2>👤 '+esc(p.first_name||'Пользователь')+'</h2><div class="admin-item"><p>🆔 '+esc(p.max_user_id||userId)+'</p><p>🎁 Участий: '+Number(p.participations||0)+'</p><p>🏆 Побед: '+Number(p.wins||0)+'</p><p>📋 Создано конкурсов: '+Number(p.giveaways||0)+'</p>'+link+'</div>';}catch(e){box.innerHTML='<p>Ошибка: '+esc(e.message)+'</p>';}};
  window.openAdminHistory=async function(id){const modal=document.getElementById('modal'),box=document.getElementById('modalContent');if(!modal||!box)return;box.innerHTML='<p></p>';modal.classList.add('show');try{const rows=await adminFetch('/api/admin/giveaways/'+Number(id)+'/events');const labels={created:'Создан',participant_joined:'Участник присоединился',approved:'Одобрен',republished:'Опубликован повторно',rejected:'Отклонён',removed_from_publication:'Снят с публикации',suspended:'Приостановлен',resumed:'Восстановлен',edited_by_admin:'Изменён администратором',edited_by_organizer:'Изменён организатором',draw_completed:'Жеребьёвка завершена',deleted:'Удалён'};box.innerHTML='<h2>📜 История конкурса №'+Number(id)+'</h2>'+(rows.length?rows.map(x=>'<div class="admin-item"><b>'+esc(labels[x.event_type]||x.event_type)+'</b><p>🕒 '+esc(x.created_at||'—')+'</p><p>👤 '+esc(x.actor_id||'system')+'</p>'+(x.details&&Object.keys(x.details).length?'<p>'+esc(JSON.stringify(x.details))+'</p>':'')+'</div>').join(''):'<p>Событий пока нет.</p>');}catch(e){box.innerHTML='<p>Ошибка: '+esc(e.message)+'</p>';}};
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
      const deletionHtml=deletions.length?'<h3>🗑️ Запросы на удаление данных</h3>'+deletions.map(x=>'<div class="admin-item"><b>'+esc(x.first_name||'Пользователь')+'</b><p>MAX ID: '+esc(x.user_id)+'</p><p>Запрос: '+esc(x.requested_at||'—')+'</p><p class="field-note">Требуется проверить связанные розыгрыши и обработать запрос в установленный законом срок.</p></div>').join(''):'<p>✅ Запросов на удаление данных нет.</p>';
      box.innerHTML='<h3>🛡️ Система</h3><div class="admin-item"><b>'+health+'</b><p>База данных: '+esc(h.db_check||'—')+'</p><p>Диск: '+Number(h.disk_used_percent||0)+'% занято · свободно '+bytes(h.disk_free_bytes)+'</p><p>База: '+bytes(h.db_size_bytes)+' · WAL: '+bytes(h.wal_size_bytes)+'</p><p>Фото призов: '+bytes(h.prize_images_bytes)+'</p><p>Последняя резервная копия: '+age(h.latest_backup_age_sec)+' назад</p><p>Web uptime: '+age(h.uptime_sec)+'</p><p>⚠️ Приостановлено конкурсов: '+Number(s.suspended||0)+'</p><p>📤 Уведомлений в очереди: '+Number(s.notifications_pending||0)+'</p><p>❌ Ошибок уведомлений: '+Number(s.notifications_failed||0)+'</p><p>🗑️ Запросов на удаление данных: '+Number(s.data_deletion_pending||0)+'</p></div>'+deletionHtml+(failed.length?'<h3>Неотправленные уведомления</h3>'+failed.map(n=>'<div class="admin-item"><b>Пользователь '+esc(n.user_id)+'</b><p>Попыток: '+Number(n.attempts||0)+'</p><p>'+esc(n.last_error||'Ошибка отправки')+'</p><button type="button" class="admin-edit" onclick="retryAdminNotification('+Number(n.id)+')">🔄 Повторить</button></div>').join(''):'<p>✅ Неотправленных уведомлений нет.</p>')+(pending.length?'<p>⏳ В очереди ожидают отправки: '+pending.length+'</p>':'');
    }catch(e){box.innerHTML='<p>Ошибка: '+esc(e.message)+'</p>';}
  };
  window.adminSetStatus=async function(id,status){if(status==='completed'&&!confirm('Завершить конкурс сейчас и провести жеребьёвку среди текущих участников?'))return;try{await adminFetch('/api/admin/giveaways/'+Number(id)+'/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({status})});showNotice(status==='completed'?'🏆 Конкурс завершён, жеребьёвка проведена':'Статус конкурса изменён ✓');await loadAdmin();if(typeof loadCatalog==='function')loadCatalog();}catch(e){showNotice(e.message||'Ошибка');}};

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
    bindAdminTab('adminContestsBtn','🎁 Конкурсы','loadAdminGiveaways');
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
    if(status==='completed'&&!confirm('Завершить конкурс сейчас и провести жеребьёвку среди текущих участников?'))return;
    const oldText=btn?.textContent||'';
    try{
      if(btn){btn.disabled=true;btn.textContent='⏳';}
      if(typeof window.rgRequireAuth==='function' && !(await window.rgRequireAuth()))return;
      const r=await fetch('/api/admin/giveaways/'+id+'/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({status}),cache:'no-store'});
      const d=await r.json().catch(()=>({}));
      if(!r.ok)throw new Error(d.error||'Не удалось изменить статус');
      notice(status==='active'?'✅ Конкурс одобрен':status==='rejected'?'❌ Конкурс отклонён':'🏆 Конкурс завершён');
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
      box.innerHTML='<h2>📊 Статистика конкурса</h2><div class="admin-item"><b>🎁 '+esc(g.title||'Конкурс')+'</b><p>📌 Статус: '+esc(g.status||'—')+'</p><p>👀 Просмотры: '+Number(s.views||0)+'</p><p>👤 Уникальные просмотры: '+Number(s.unique_views||0)+'</p><p>🎉 Участников: '+Number(s.participants||0)+'</p><p>✅ Нажатий участия: '+Number(s.join_clicks||0)+'</p><p>🏆 Победителей: '+Number(s.winners||0)+'</p><p>💬 Сообщений: '+Number(s.messages||0)+'</p><p>⚠️ Жалоб: '+Number(s.reports||0)+'</p><p>📢 Канал RandGoRus: '+(g.main_channel_published_at?'✅ опубликовано '+esc(g.main_channel_published_at):'—')+'</p>'+(g.rejection_reason?'<p>❌ Причина отклонения: '+esc(g.rejection_reason)+'</p>':'')+'</div>';
    }catch(e){box.innerHTML='<p class="profile-empty-message">'+esc(e.message||'Ошибка')+'</p>';}
  };

  const oldAdminSetStatus=window.adminSetStatus;
  window.adminSetStatus=async function(id,status,btn){
    id=Number(id);status=String(status||'');
    if(status==='rejected'){
      const reason=prompt('Укажите причину отклонения/снятия с публикации','Непонятные условия конкурса');
      if(!String(reason||'').trim())return notice('Причина обязательна');
      const oldText=btn?.textContent||'';
      try{
        if(btn){btn.disabled=true;btn.textContent='⏳';}
        if(typeof window.rgRequireAuth==='function' && !(await window.rgRequireAuth()))return;
        const r=await fetch('/api/admin/giveaways/'+id+'/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({status,reason:String(reason).trim()}),cache:'no-store'});
        const d=await r.json().catch(()=>({}));
        if(!r.ok)throw Error(d.error||'Не удалось изменить статус');
        notice('❌ Конкурс отклонён');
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
      '<h4>'+esc(r.title||'Конкурс удалён или не найден')+'</h4>'+ 
      '<p>🎁 '+esc(r.prize||'—')+'</p>'+ 
      '<p>📌 Статус конкурса: '+esc(r.giveaway_status||'—')+'</p>'+ 
      '<p>👤 Жалоба от: '+esc(r.reporter_name||r.user_id||'—')+'</p>'+ 
      '<p>🕒 '+esc(r.created_at||'—')+'</p>'+ 
      '<p>📋 Причина: '+esc(r.reason_text||r.reason_code||'—')+'</p>'+ 
      profile+
      '<div class="admin-buttons"><button class="admin-edit" type="button" onclick="openContestPage('+Number(r.giveaway_id)+')">👀 Открыть конкурс</button><button class="done" type="button" onclick="closeAdminReport('+Number(r.id)+')">✅ Закрыть жалобу</button><button class="no" type="button" onclick="adminSetStatus('+Number(r.giveaway_id)+',\'rejected\')">❌ Отклонить конкурс</button></div>'+ 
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
      const box=window.openProfileWindow?window.openProfileWindow('📊 Статистика конкурса','stats'):null;if(!box)return oldStats?oldStats(id):undefined;
      await window.rgAuthReady;
      const r=await fetch('/api/giveaways/'+Number(id)+'/stats',{cache:'no-store'}),d=await r.json().catch(()=>({}));
      if(!r.ok)throw Error(d.error||'Не удалось открыть статистику');
      const g=d.giveaway||{},s=d.stats||{};
      box.innerHTML='<h2>📊 Статистика конкурса</h2><div class="admin-item"><b>🎁 '+esc(g.title||'Конкурс')+'</b><p>📌 Статус: '+esc(g.status||'—')+'</p><p>👀 Просмотры: '+Number(s.views||0)+'</p><p>👤 Уникальные просмотры: '+Number(s.unique_views||0)+'</p><p>✅ Нажали участвовать: '+Number(s.join_clicks||0)+'</p><p>🎟️ Успешных участий: '+Number(s.successful_joins||0)+'</p><p>🎉 Участников сейчас: '+Number(s.participants||0)+'</p><p>🏆 Победителей: '+Number(s.winners||0)+'</p><p>💬 Сообщений: '+Number(s.messages||0)+'</p><p>⚠️ Жалоб: '+Number(s.reports||0)+'</p><p>📢 Канал RandGoRus: '+(g.main_channel_published_at?'✅ опубликовано '+esc(g.main_channel_published_at):'—')+'</p>'+(g.rejection_reason?'<p>❌ Причина отклонения: '+esc(g.rejection_reason)+'</p>':'')+'</div>';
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

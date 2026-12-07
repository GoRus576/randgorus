let rgChatStream = null;
let rgChatGiveawayId = null;
let rgChatThreadUserId = '';
let rgChatUserId = '';
let rgChatLastId = 0;
const rgChatSeen = new Set();

function rgGiveawayPhoto(g, cls='modal-photo') {
  return g.image_url ? '<img class="'+cls+'" '+rgPrizeImageAttributes(g.image_url)+' alt="Приз" onerror="rgPrizeImageFallback(this)">' : '<div class="'+cls+' empty-photo">🎁</div>';
}

function rgTimezoneLabel() {
  return ' МСК';
}

function rgParticipationLegalNotice() {
  return '<div class="rg-participation-legal">⚠️ Нажимая «Участвовать», вы соглашаетесь с Политикой конфиденциальности RandGoRus и передачей публичных данных вашего профиля организатору розыгрыша.</div>';
}

function rgRequiredChannelsBlock(g){
  if(!Array.isArray(g.required_channels)||!g.required_channels.length)return '';
  const channels=[{link:g.channel_url,title:'Основной канал'},...g.required_channels];
  const links=channels.map((c,i)=>{const url=rgSafeMaxChannelLink(c.link);return url?'<p><a target="_blank" rel="noopener noreferrer" href="'+escapeHtml(url)+'" style="color:var(--gold);overflow-wrap:anywhere">'+(i+1)+'. '+escapeHtml(c.title||url)+'</a></p>':'';}).join('');
  return '<div class="conditions"><b>📢 Обязательные каналы</b><p>Для участия и допуска к жеребьёвке необходимо быть подписанным на все каналы.</p>'+links+'</div>';
}
function rgParticipationAction(g) {
  const completed = g.status === 'completed' || g.status === 'finished';
  if (g.status === 'suspended') return '<div class="completed-info">⚠️ КОНКУРС ВРЕМЕННО ПРИОСТАНОВЛЕН<br><small>Участие возобновится после восстановления обязательного канала</small></div>';
  if (completed) return '<div class="completed-info">🏁 РОЗЫГРЫШ ЗАВЕРШЕН<br><small>Участие больше недоступно</small></div>';
  if (g.ended) return '<div class="completed-info">⏳ УЧАСТИЕ ЗАВЕРШЕНО<br><small>Ожидаем подведения итогов</small></div>';
  if (g.is_organizer) return '<div class="completed-info">👤 ВЫ ОРГАНИЗАТОР<br><small>В собственном конкурсе участвовать нельзя</small></div>';
  if (g.is_participant) return '<button class="mainjoin" type="button" disabled>✅ ВЫ УЧАСТВУЕТЕ</button>';
  return '<button class="mainjoin" onclick="join('+Number(g.id)+')">УЧАСТВОВАТЬ</button>' + rgParticipationLegalNotice();
}

function rgReportAction(g) {
  if (!g || g.is_organizer || g.status === 'suspended') return '';
  if (!['active','finished','completed'].includes(String(g.status))) return '';
  return '<button class="secondary" type="button" onclick="reportGiveaway('+Number(g.id)+')">⚠️ ПОЖАЛОВАТЬСЯ</button>';
}

async function reportGiveaway(id) {
  try {
    await window.rgAuthReady;
    if (!window.RG_AUTH_TOKEN) return showNotice('Откройте приложение через MAX');
    const variants = ['Похоже на обман','Запрещённый приз','Нарушены условия','Проблема с каналом','Другая причина'];
    let text = prompt('Причина жалобы:\n1. Похоже на обман\n2. Запрещённый приз\n3. Нарушены условия\n4. Проблема с каналом\n5. Другая причина', variants[0]);
    text = String(text || '').trim();
    if (!text) return;
    const r = await fetch('/api/giveaways/'+Number(id)+'/report',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason:text}),cache:'no-store'});
    const d = await r.json().catch(()=>({}));
    if (!r.ok) throw Error(d.error || 'Не удалось отправить жалобу');
    showNotice(d.message || 'Жалоба принята');
  } catch(e) { showNotice(e.message || 'Ошибка жалобы'); }
}

function rgBonusRulesBlock(g){
 const rules=Array.isArray(g.bonus_rules)?g.bonus_rules:[];
 if(!rules.length)return '';
 const fmt=v=>new Date(Number(v)).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'});
 return '<div class="conditions"><b>🎟 Дополнительные номерки</b><p>Один основной номерок на участника. Один человек может выиграть только один раз.</p>'+rules.map(r=>'<p><b>'+escapeHtml(r.title)+'</b> · +'+Number(r.reward)+' за '+(r.kind==='referral'?'подтверждённое участие приглашённого друга':'участие в '+Number(r.threshold)+' завершённых розыгрышах за период акции')+' · лимит '+Number(r.cap)+'<br>'+escapeHtml(fmt(r.starts_ms))+' — '+escapeHtml(fmt(r.ends_ms))+' МСК</p>').join('')+(g.is_participant?'<p data-rg-bonus-count="'+Number(g.id)+'">Ваших номерков: '+Number(g.total_tickets??1)+'</p><button type="button" class="secondary" onclick="rgOpenBonusProgress('+Number(g.id)+')">Мои бонусные номерки</button>':g.status==='active'&&!g.ended&&!g.is_organizer&&rules.some(r=>r.kind==='referral'&&Date.now()>=r.starts_ms&&Date.now()<r.ends_ms)?'<button type="button" class="secondary" onclick="rgAcceptBonusInvite()">Ввести код приглашения</button>':'')+'</div>';
}
function rgFairnessCommitmentBlock(g) {
  if (![2,3].includes(Number(g.draw_protocol_version || 1)) || !g.draw_seed_commitment) return '';
  const when = g.draw_seed_committed_at ? '<br><small>Зафиксирован: '+escapeHtml(g.draw_seed_committed_at)+'</small>' : '';
  return '<div class="fairness-proof"><b>🔐 Код честности розыгрыша</b><p>Commitment заранее зафиксирован до участия и не меняется после появления участников.</p><code>'+escapeHtml(g.draw_seed_commitment)+'</code>'+when+'</div>';
}

function rgResultsBlock(g) {
  if (!(g.status === 'completed' || g.status === 'finished')) return '';
  const results=g.results||{},winners=Array.isArray(results.winners)?results.winners:[];
  const winnerHtml=winners.length?winners.map(w=>'<div class="result-winner">🏆 '+Number(w.place||1)+'. '+(w.profile_url?'<a href="'+escapeHtml(w.profile_url)+'" target="_blank" rel="noopener">'+escapeHtml(w.name||'Победитель')+'</a>':escapeHtml(w.name||'Победитель'))+'</div>').join(''):'<div class="result-empty">Победители не зафиксированы.</div>';
  const audit=results.audit;
  const auditHtml=audit?'<small class="result-audit">Протокол: '+escapeHtml(audit.draw_uuid||'—')+' · всего участников: '+Number(audit.participants_count||0)+(audit.eligibility_verified?' · допущено после проверки подписки: '+Number(audit.eligible_participants_count||0)+' · не допущено: '+Number(audit.ineligible_participants_count||0):' · исторический формат: повторная проверка подписки при жеребьёвке ещё не применялась')+'</small>':'<small class="result-audit">Исторический конкурс: электронный протокол жеребьёвки не сохранён.</small>';
  let proofHtml='';
  if(audit&&[2,3].includes(Number(audit.protocol_version||1))&&audit.draw_commitment&&audit.draw_seed_reveal){
    proofHtml='<details class="fairness-proof"><summary>🔎 Проверка честности</summary><p><b>Алгоритм:</b> '+escapeHtml(audit.algorithm||'—')+'</p><p><b>Commitment:</b><br><code>'+escapeHtml(audit.draw_commitment)+'</code></p><p><b>Reveal seed:</b><br><code>'+escapeHtml(audit.draw_seed_reveal)+'</code></p><p><b>Хэш всех участников:</b><br><code>'+escapeHtml(audit.participants_hash||'—')+'</code></p><p><b>Хэш допущенных:</b><br><code>'+escapeHtml(audit.eligible_participants_hash||'—')+'</code></p><p><b>Итоговая случайность:</b><br><code>'+escapeHtml(audit.draw_randomness_hash||'—')+'</code></p><p><b>Хэш входных данных:</b><br><code>'+escapeHtml(audit.draw_material_hash||'—')+'</code></p></details>';
  }
  const bonusProof=Number(audit?.protocol_version)===3?'<p>Номерков: '+Number(audit.total_ticket_count)+' · допущено: '+Number(audit.eligible_ticket_count)+'</p><p>Хэш распределения номерков: <code>'+escapeHtml(audit.bonus_weights_hash||'')+'</code></p>':'';
  return '<div class="giveaway-results"><b>🏆 Результаты</b>'+winnerHtml+auditHtml+proofHtml+bonusProof+'</div>';
}

function rgGrowthPrizeBlock(g) {
  const current=Math.max(0,Number(g?.growth_prize_rub||0));
  const max=Math.max(1,Number(g?.growth_max_rub||10000));
  const pct=Math.max(0,Math.min(100,Number(g?.growth_progress_percent||0)));
  const participants=Math.max(0,Number(g?.participants||0));
  return '<div style="margin:12px 0;padding:12px;border:1px solid rgba(212,175,55,.35);border-radius:12px;background:rgba(212,175,55,.07)"><div style="display:flex;justify-content:space-between;gap:10px;color:#f2d6a2;font-weight:900"><span>💰 Приз растёт</span><strong>'+current.toLocaleString('ru-RU')+' ₽ / '+max.toLocaleString('ru-RU')+' ₽</strong></div><div style="height:8px;margin:8px 0 6px;border-radius:999px;background:#242018;overflow:hidden;border:1px solid rgba(212,175,55,.2)"><div style="height:100%;width:'+pct+'%;border-radius:999px;background:linear-gradient(90deg,#b98413,#ffe08a)"></div></div><small style="color:#aaa">'+participants.toLocaleString('ru-RU')+' участников × 2 ₽ · максимум 10 000 ₽ при 5 000 участниках</small></div>';
}

async function show(id) {
  try {
    const r = await fetch('/api/giveaways/' + Number(id));
    const g = await r.json();
    if (!r.ok) return showNotice(g.error || 'Ошибка получения данных');
    await window.rgAuthReady;
    const chatBtn = g.is_participant ? '<button class="chat-organizer-btn" onclick="openGiveawayChat('+Number(g.id)+')">💬 НАПИСАТЬ ОРГАНИЗАТОРУ</button>' : '';
    document.getElementById('modalContent').innerHTML = rgGiveawayPhoto(g) +

      '<div class="modaltitle">'+escapeHtml(g.title||'Без названия')+'</div>'+
      '<div class="modalmeta"><div>🎁 Приз: <strong>'+escapeHtml(g.prize||'Не указан')+'</strong></div><div>🏆 Победителей: <strong>'+Number(g.winners_count||1)+'</strong></div><div>👥 Участников: <strong>'+Number(g.participants||0).toLocaleString('ru-RU')+'</strong></div><div>⏳ Окончание: <strong>'+escapeHtml(g.end_date||'—')+(g.end_time?' '+escapeHtml(g.end_time)+rgTimezoneLabel(g):'')+'</strong></div></div>'+rgGrowthPrizeBlock(g)+
      '<div class="conditions"><b>📋 Условия участия</b><br>'+escapeHtml(g.description||'Условия участия не указаны.')+'</div>'+
      rgRequiredChannelsBlock(g) + rgBonusRulesBlock(g) + rgFairnessCommitmentBlock(g) + rgResultsBlock(g) + rgParticipationAction(g) + rgReportAction(g) + chatBtn;
    document.getElementById('modal').classList.add('show');
    rgHydratePrizeImages(document.getElementById('modalContent'));
  } catch (e) { showNotice('Ошибка соединения с сервером'); }
}

function closeModal() {
  if (typeof window.rgStopChannelWatch === 'function') window.rgStopChannelWatch();
  if (window.rgChannelInfoOpen) {
    window.rgChannelInfoOpen = false;
    if (typeof openChannelConnect === 'function') { openChannelConnect(); return; }
  }
  if (rgChatStream) { rgChatStream.close(); rgChatStream = null; }
  rgChatGiveawayId = null;
  rgChatThreadUserId = '';
  const modal=document.getElementById('modal');
  if(modal){modal.classList.remove('show');delete modal.dataset.rgMode;}
}

async function openGiveawayChat(giveawayId, threadUserId='') {
  await window.rgAuthReady;
  if (!window.RG_USER_ID || !window.RG_AUTH_TOKEN) return showNotice('Откройте приложение через бота MAX');
  if (rgChatStream) { rgChatStream.close(); rgChatStream = null; }
  rgChatGiveawayId = Number(giveawayId);
  rgChatThreadUserId = String(threadUserId || '');
  rgChatUserId = String(window.RG_USER_ID);
  rgChatLastId = 0;
  rgChatSeen.clear();
  const c = document.getElementById('modalContent');
  c.innerHTML = '<div class="chat-head"><button type="button" class="chat-back" onclick="show('+Number(giveawayId)+')">← Назад</button><b>💬 Приватный чат</b></div><div id="chatMessages" class="chat-messages"><div class="chat-loading"></div></div><form class="chat-form" onsubmit="sendChatMessage(event)"><input id="chatInput" maxlength="2000" autocomplete="off" placeholder="Введите сообщение…"><button type="submit">➤</button></form>';
  document.getElementById('modal').classList.add('show');
  try {
    const qs = rgChatThreadUserId ? '?thread_user_id='+encodeURIComponent(rgChatThreadUserId) : '';
    const r = await fetch('/api/chat/'+Number(giveawayId)+'/messages'+qs, {cache:'no-store'});
    const rows = await r.json();
    if (!r.ok) throw Error(rows.error || 'Ошибка');
    rgChatThreadUserId = String(r.headers.get('X-RandGoRus-Chat-Thread') || rgChatThreadUserId || '');
    if (!rgChatThreadUserId) throw Error('Не удалось определить приватный диалог');
    renderChatMessages(rows);
    startChatStream(Number(giveawayId));
  } catch (e) {
    document.getElementById('chatMessages').innerHTML = '<div class="chat-loading">'+escapeHtml(e.message)+'</div>';
  }
}

function renderChatMessage(m) {
  const id = Number(m.id || 0);
  const mine = String(m.sender_id) === String(rgChatUserId);
  return '<div class="chat-row '+(mine?'mine':'other')+'" data-id="'+id+'"><div class="chat-bubble"><small>'+escapeHtml(mine?'Вы':(m.sender_name||'Пользователь'))+'</small><div>'+escapeHtml(m.message)+'</div><time>'+escapeHtml(String(m.created_at||'').slice(11,16))+'</time></div></div>';
}

function renderChatMessages(rows) {
  const box = document.getElementById('chatMessages'); if (!box) return;
  rgChatSeen.clear(); rgChatLastId = 0;
  for (const m of rows) { const id=Number(m.id||0); if(id){rgChatSeen.add(id); rgChatLastId=Math.max(rgChatLastId,id);} }
  box.innerHTML = rows.length ? rows.map(renderChatMessage).join('') : '<div class="chat-empty">Пока сообщений нет. Напишите первым.</div>';
  box.scrollTop = box.scrollHeight;
}

function addChatMessages(rows) {
  const box = document.getElementById('chatMessages'); if (!box) return;
  const fresh = rows.filter(m => { const id=Number(m.id||0); if(id && rgChatSeen.has(id)) return false; if(id){rgChatSeen.add(id);rgChatLastId=Math.max(rgChatLastId,id);} return true; });
  if (!fresh.length) return;
  box.querySelector('.chat-empty')?.remove();
  fresh.forEach(r => box.insertAdjacentHTML('beforeend', renderChatMessage(r)));
  box.scrollTop = box.scrollHeight;
}

async function startChatStream(giveawayId) {
  if (rgChatStream) rgChatStream.close();
  if (!window.RG_AUTH_TOKEN || rgChatGiveawayId !== Number(giveawayId)) return;
  try {
    const tr = await fetch('/api/chat/'+Number(giveawayId)+'/stream-token',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({thread_user_id:rgChatThreadUserId})});
    const td = await tr.json();
    if (!tr.ok || !td.token) throw Error(td.error || 'Не удалось открыть поток чата');
    if (String(td.thread_user_id||'') !== String(rgChatThreadUserId||'')) throw Error('Приватная ветка чата изменилась');
    if (rgChatGiveawayId !== Number(giveawayId)) return;
    const url = '/api/chat/'+Number(giveawayId)+'/stream?after='+encodeURIComponent(rgChatLastId)+'&stream_token='+encodeURIComponent(td.token);
    rgChatStream = new EventSource(url);
    rgChatStream.onmessage = e => { try { const rows=JSON.parse(e.data); if(Array.isArray(rows)) addChatMessages(rows); } catch {} };
    rgChatStream.onerror = () => {
      rgChatStream?.close(); rgChatStream = null;
      if (rgChatGiveawayId === Number(giveawayId)) setTimeout(() => { if (rgChatGiveawayId === Number(giveawayId)) startChatStream(giveawayId); }, 3000);
    };
  } catch (e) {
    if (rgChatGiveawayId === Number(giveawayId)) setTimeout(() => { if (rgChatGiveawayId === Number(giveawayId)) startChatStream(giveawayId); }, 3000);
  }
}

async function sendChatMessage(e) {
  e.preventDefault();
  const input = document.getElementById('chatInput');
  const message = String(input?.value || '').trim();
  if (!message || !rgChatGiveawayId) return;
  try {
    const r = await fetch('/api/chat/'+rgChatGiveawayId+'/messages', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message,thread_user_id:rgChatThreadUserId})});
    const d = await r.json();
    if (!r.ok) return showNotice(d.error || 'Не удалось отправить');
    input.value = '';
    addChatMessages([d]);
  } catch { showNotice('Ошибка отправки сообщения'); }
}

async function openContestPage(id) {
  document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
  document.getElementById('contestView')?.classList.add('active');
  document.querySelectorAll('.nav button').forEach(x=>x.classList.remove('active'));
  const back=document.querySelector('#contestView .contest-back');if(back){back.textContent='← Назад';back.onclick=backToHome;}
  const box=document.getElementById('contestPageContent'); if(!box)return;
  box.innerHTML='';
  try {
    const r=await fetch('/api/giveaways/'+Number(id)), g=await r.json(); if(!r.ok)throw Error(g.error||'Ошибка получения данных');
    await window.rgAuthReady;
    box.innerHTML=rgGiveawayPhoto(g,'contest-photo')+'<h1 class="contest-title">'+escapeHtml(g.title||'Без названия')+'</h1><div class="contest-meta"><div>🎁 Приз<strong>'+escapeHtml(g.prize||'Не указан')+'</strong></div><div>🏆 Победителей<strong>'+Number(g.winners_count||1)+'</strong></div><div>👥 Участников<strong>'+Number(g.participants||0).toLocaleString('ru-RU')+'</strong></div><div>⏳ Окончание<strong>'+escapeHtml(g.end_date||'Дата уточняется')+(g.end_time?' '+escapeHtml(g.end_time)+rgTimezoneLabel(g):'')+'</strong></div></div><div class="contest-description"><b>📋 Условия участия</b><p>'+escapeHtml(g.description||'Условия участия не указаны.')+'</p></div>'+rgRequiredChannelsBlock(g)+rgBonusRulesBlock(g)+rgFairnessCommitmentBlock(g)+rgResultsBlock(g)+rgParticipationAction(g)+rgReportAction(g)+(g.is_participant?'<button class="chat-organizer-btn" onclick="openGiveawayChat('+Number(g.id)+')">💬 НАПИСАТЬ ОРГАНИЗАТОРУ</button>':'');
    rgHydratePrizeImages(box);
    window.scrollTo(0,0);
  } catch(e){ box.innerHTML='<div class="contest-loading">'+escapeHtml(e.message||'Не удалось открыть конкурс')+'</div>'; }
}

function backToHome(){document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));document.getElementById('homeView')?.classList.add('active');document.querySelectorAll('.nav button').forEach(x=>x.classList.remove('active'));document.querySelector('.nav button[data-view="homeView"]')?.classList.add('active');if(typeof loadCatalog==='function')loadCatalog();}
function backToProfile(){document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));document.getElementById('profileView')?.classList.add('active');document.querySelectorAll('.nav button').forEach(x=>x.classList.remove('active'));document.querySelector('.nav button[data-view="profileView"]')?.classList.add('active');if(typeof loadProfile==='function')loadProfile();}

function rgSafeMaxChannelLink(value){
  try{const raw=String(value||'').trim();if(!raw)return null;const u=new URL(/^https?:\/\//i.test(raw)?raw:'https://'+raw);if(!['http:','https:'].includes(u.protocol)||!['max.ru','www.max.ru'].includes(u.hostname.toLowerCase())||u.username||u.password||u.port)return null;u.protocol='https:';return u.href;}catch{return null;}
}
async function join(giveawayId) {
  await window.rgAuthReady;
  if (!window.RG_AUTH_TOKEN || !window.RG_USER_ID) {
    showNotice('Откройте RandGoRus через бота MAX');
    return;
  }
  try {
    const response = await fetch('/api/giveaways/' + Number(giveawayId) + '/join', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: '{}'
    });
    const data = await response.json();
    if (response.ok) {
      showNotice('Вы успешно участвуете в розыгрыше! 🎉');
      if (typeof loadCatalog === 'function') loadCatalog();
      if (document.getElementById('contestView')?.classList.contains('active') && typeof openContestPage === 'function') await openContestPage(giveawayId);
      else if (document.getElementById('modal')?.classList.contains('show') && typeof show === 'function') await show(giveawayId);
      return;
    }
    if(data.subscription_required){
      const modal=document.getElementById('modal'),box=document.getElementById('modalContent');
      const channels=(Array.isArray(data.missing_channels)?data.missing_channels:[{link:data.channel_url}]).map(c=>rgSafeMaxChannelLink(c.link)).filter(Boolean);
      if(modal&&box&&channels.length){
        box.replaceChildren();const title=document.createElement('h2');title.textContent='📢 Нужна подписка';const note=document.createElement('p');note.textContent=data.error||'Подпишитесь на обязательные каналы.';box.append(title,note);
        channels.forEach((url,i)=>{const b=document.createElement('button');b.type='button';b.className='create-btn';b.textContent='📢 Открыть канал '+(i+1);b.onclick=()=>window.open(url,'_blank','noopener,noreferrer');box.append(b);});
        const retry=document.createElement('button');retry.type='button';retry.className='create-btn secondary';retry.textContent='✅ ПРОВЕРИТЬ И УЧАСТВОВАТЬ';retry.onclick=()=>join(Number(giveawayId));box.append(retry);modal.classList.add('show');return;
      }
    }
    showNotice(data.error || 'Ошибка участия');
  } catch (error) {
    showNotice('Ошибка соединения с сервером');
  }
}

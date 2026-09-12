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
    if (data.subscription_required && data.channel_url) {
      const modal = document.getElementById('modal');
      const box = document.getElementById('modalContent');
      if (modal && box) {
        const link = escapeHtml(String(data.channel_url));
        box.innerHTML = '<h2>📢 Нужна подписка</h2><p>' + escapeHtml(data.error || 'Сначала подпишитесь на обязательный канал.') + '</p><button type="button" class="create-btn" onclick="window.open(\'' + link.replace(/'/g, '%27') + '\',\'_blank\')">📢 ОТКРЫТЬ КАНАЛ</button><button type="button" class="create-btn secondary" onclick="join(' + Number(giveawayId) + ')">✅ ПРОВЕРИТЬ И УЧАСТВОВАТЬ</button>';
        modal.classList.add('show');
        return;
      }
    }
    showNotice(data.error || 'Ошибка участия');
  } catch (error) {
    showNotice('Ошибка соединения с сервером');
  }
}

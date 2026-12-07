// Critical notifications are inserted in the same SQLite transaction as their event.
// Plain text is deliberately bounded; MAX identities and full winner lists stay in the app.
const clean=(v,n)=>Array.from(String(v??'')).slice(0,n).join('');
export function queueDrawNotifications(db,enqueue,g,drawUuid,winners,counts){
 if(!db.inTransaction)throw Error('draw notification transaction required');
 const title=clean(g.title||'Розыгрыш',200),prize=clean(g.prize||'Не указан',300);
 for(const uid of winners){
  enqueue('draw:'+drawUuid+':winner:'+uid,uid,'🎉 ПОЗДРАВЛЯЕМ! ВЫ ПОБЕДИЛИ!\n\n🎁 '+title+'\n🎁 Приз: '+prize+'\n📦 Получение: '+clean(g.delivery_type||'Уточняйте у организатора',100)+'\n\nРезультат сохранён в разделе «Мои победы».','plain');
 }
 if(g.organizer_id)enqueue('draw:'+drawUuid+':organizer:'+g.organizer_id,g.organizer_id,'🏁 РОЗЫГРЫШ ЗАВЕРШЁН\n\n🎁 '+title+'\n👥 Всего участников: '+counts.total+'\n✅ Допущено: '+counts.eligible+'\n🚫 Не допущено: '+counts.ineligible+'\n🏆 Победителей: '+winners.length+'\n\nПолный список победителей и протокол доступны в разделе «Мои розыгрыши».','plain');
}
export function queueManualDrawReminder(db,enqueue,id){
 return db.transaction(()=>{
  const g=db.prepare("SELECT id,title,organizer_id FROM giveaways WHERE id=? AND status='active' AND winner_mode='manual' AND manual_draw_notified_at IS NULL AND (CAST(strftime('%s',end_date||' '||end_time) AS INTEGER)-180*60)<=unixepoch()").get(id);
  if(!g||!/^\d+$/.test(String(g.organizer_id||'')))return false;
  enqueue('giveaway:'+g.id+':manual-draw-reminder',g.organizer_id,'⏰ РОЗЫГРЫШ ЗАВЕРШЁН ПО ВРЕМЕНИ\n\n🎁 '+clean(g.title||'Розыгрыш',200)+'\nВы выбрали ручное определение победителей. Откройте «Мои розыгрыши» и проведите жеребьёвку.','plain');
  db.prepare("UPDATE giveaways SET manual_draw_notified_at=datetime('now') WHERE id=?").run(id);return true;
 }).immediate();
}

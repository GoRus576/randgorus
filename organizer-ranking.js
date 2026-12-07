export const RANKING_RULE='Учитываются розыгрыши с завершённой жеребьёвкой, подтверждённой проверкой подписок и хотя бы одним допущенным участником и победителем. Сначала — число таких розыгрышей, затем — число уникальных допущенных участников. При равенстве показателей место общее. Период определяется датой фактической жеребьёвки по московскому времени.';
export function rankingPeriod(year,half,now=Date.now()){
 if(!Number.isInteger(year)||year<2020||year>2100||![1,2].includes(half))throw Object.assign(Error('Укажите год и полугодие'),{status:400});
 const start=Date.UTC(year,half===1?0:6,1)-10800000;
 const finish=Date.UTC(year,half===1?6:12,1)-10800000;
 return {year,half,start_ms:start,end_ms:finish,state:now<start?'future':now<finish?'current':'ended'};
}
export function createOrganizerRanking(db,now=()=>Date.now()){
 const sql=`WITH valid AS (
 SELECT g.id,g.organizer_id FROM giveaway_draws d JOIN giveaways g ON g.id=d.giveaway_id
 WHERE g.status IN ('finished','completed') AND d.eligibility_verified=1 AND d.eligible_participants_count>0
 AND unixepoch(d.drawn_at)>=? AND unixepoch(d.drawn_at)<? AND unixepoch(d.drawn_at)<=?
 AND COALESCE(g.organizer_id,'')<>''
 AND EXISTS(SELECT 1 FROM giveaway_winners w JOIN giveaway_participants p ON p.giveaway_id=w.giveaway_id AND p.user_id=w.user_id WHERE w.giveaway_id=g.id AND p.eligible_at_draw=1 AND w.user_id<>g.organizer_id)
 ), scores AS (
 SELECT v.organizer_id,COUNT(DISTINCT v.id) completed,COUNT(DISTINCT p.user_id) eligible_users
 FROM valid v JOIN giveaway_participants p ON p.giveaway_id=v.id AND p.eligible_at_draw=1 AND p.user_id<>v.organizer_id GROUP BY v.organizer_id
 ), ranked AS (
 SELECT s.*,RANK() OVER (ORDER BY completed DESC,eligible_users DESC) place FROM scores s
 )
 SELECT r.*,COALESCE(NULLIF(u.first_name,''),'Организатор') first_name FROM ranked r LEFT JOIN users u ON u.max_user_id=r.organizer_id`;
 const rows=db.prepare(sql+' ORDER BY place,organizer_id LIMIT ?');
 const own=db.prepare(sql+' WHERE organizer_id=?');
 const params=p=>[p.start_ms/1000,p.end_ms/1000,Math.floor(now()/1000)];
 const get=(year,half,userId=null,admin=false)=>{
  const period=rankingPeriod(year,half,now());
  // One read snapshot for the leaderboard and own rank, including positions outside the top.
  return db.transaction(()=>{
   const args=params(period);
   const top=period.state==='future'?[]:rows.all(...args,admin?100:20);
   const me=period.state==='future'||userId===null?null:own.get(...args,String(userId))||null;
   const safe=r=>({place:r.place,completed:r.completed,eligible_users:r.eligible_users,is_me:r.organizer_id===String(userId)});
   return {period,criterion:RANKING_RULE,provisional:true,rewards_enabled:false,
    rows:admin?top:top.map(safe),own:me?safe(me):null};
  })();
 };
 return {get};
}

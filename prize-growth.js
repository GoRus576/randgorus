// Preview only. No prize liability, finance entry, payment or giveaway is created.
export const GROWTH_RATE_RUB=2;
export const GROWTH_TARGET=5000;
export const GROWTH_MAX_RUB=GROWTH_RATE_RUB*GROWTH_TARGET;
export function calculateGrowthPreview(uniqueParticipants){
 if(!Number.isSafeInteger(uniqueParticipants)||uniqueParticipants<0)throw Error('invalid_growth_participant_count');
 const counted=Math.min(uniqueParticipants,GROWTH_TARGET);
 return {state:'preview',payout_enabled:false,funding_confirmed:false,scope:'service_unique_participants',unique_participants:uniqueParticipants,
  counted_participants:counted,remaining_participants:GROWTH_TARGET-counted,rate_rub:GROWTH_RATE_RUB,max_rub:GROWTH_MAX_RUB,
  target_participants:GROWTH_TARGET,estimated_rub:counted*GROWTH_RATE_RUB,progress_percent:Math.round(counted/GROWTH_TARGET*10000)/100};
}
export function createPrizeGrowthPreview(db,publicGiveawaySql){
 // Only the server's own fixed SQL predicate is used, never a request parameter.
 const count=db.prepare(`SELECT COUNT(DISTINCT p.user_id) n FROM giveaway_participants p JOIN giveaways g ON g.id=p.giveaway_id
 WHERE (${publicGiveawaySql}) AND g.status IN ('active','completed','finished')`);
 return ()=>calculateGrowthPreview(count.get().n);
}

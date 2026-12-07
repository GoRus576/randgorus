import crypto from 'node:crypto';
export const WEIGHTED_PROTOCOL=3;
export const WEIGHTED_ALGORITHM='hmac-sha256-weighted-without-replacement-v3';
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
export function weightedOutcome({giveaway,participants,eligible,bonusWeights,verifyCommitment}){
 if(!verifyCommitment(giveaway.draw_seed_secret,giveaway.draw_seed_commitment))throw Error('draw_commitment_mismatch');
 const all=participants.map(String),allowed=eligible.map(String),allSet=new Set(all),allowedSet=new Set(allowed);
 if(allSet.size!==all.length||allowedSet.size!==allowed.length||allowed.some(id=>!allSet.has(id))||all.some(id=>!/^\d+$/.test(id)))throw Error('invalid_participant_snapshot');
 if(!(bonusWeights instanceof Map)||[...bonusWeights.keys()].some(id=>!allSet.has(id)))throw Error('invalid_bonus_snapshot');
 const snapshot=all.map(id=>{const bonus=bonusWeights.get(id)??0;if(!Number.isSafeInteger(bonus)||bonus<0||bonus>200)throw Error('invalid_bonus_weight');return [id,1+bonus,allowedSet.has(id)?1:0];});
 const weightsJson=JSON.stringify(snapshot),weightsHash=hash(weightsJson);
 const participantsHash=hash(all.join('\n')),eligibleHash=hash(allowed.join('\n'));
 const material=['RandGoRus:v3',String(giveaway.id),participantsHash,eligibleHash,weightsHash,String(giveaway.end_date||''),String(giveaway.end_time||''),String(giveaway.timezone_offset??'')].join('|');
 const key=Buffer.from(giveaway.draw_seed_secret,'hex');
 const randomnessHash=crypto.createHmac('sha256',key).update(material).digest('hex');
 const materialHash=hash(material),randomKey=Buffer.from(randomnessHash,'hex');
 const pool=snapshot.filter(r=>r[2]===1).map(r=>[r[0],r[1]]);
 const totalTickets=snapshot.reduce((s,r)=>s+r[1],0),eligibleTickets=pool.reduce((s,r)=>s+r[1],0);
 if(!Number.isSafeInteger(totalTickets))throw Error('invalid_ticket_total');
 const requested=Number(giveaway.winners_count);if(!Number.isInteger(requested)||requested<1||requested>100)throw Error('invalid_winner_count');
 const winners=[];let counter=0,total=eligibleTickets;
 const randBelow=n=>{const range=BigInt(n),limit=(1n<<64n)-((1n<<64n)%range);while(true){const x=crypto.createHmac('sha256',randomKey).update('pick:'+counter++).digest().readBigUInt64BE(0);if(x<limit)return Number(x%range);}};
 while(winners.length<Math.min(requested,allowed.length)){
   let point=randBelow(total),idx=0;
   while(point>=pool[idx][1]){point-=pool[idx][1];idx++;}
   const [id,weight]=pool.splice(idx,1)[0];winners.push(id);total-=weight;
 }
 return {winners,participantsHash,eligibleHash,protocolVersion:3,seedReveal:String(giveaway.draw_seed_secret),commitment:String(giveaway.draw_seed_commitment),randomnessHash,materialHash,algorithm:WEIGHTED_ALGORITHM,weightsJson,weightsHash,totalTickets,eligibleTickets};
}
export function readBonusWeights(db,giveawayId){
 const rows=db.prepare('SELECT user_id,SUM(amount) bonus FROM rg_bonus_awards WHERE giveaway_id=? GROUP BY user_id').all(giveawayId);
 return new Map(rows.map(r=>[String(r.user_id),Number(r.bonus)]));
}

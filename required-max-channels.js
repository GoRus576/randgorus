// Shared MAX subscription checks for the bot and Mini App.
// Multi-channel activation is intentionally not exposed by this module.
export const MAX_EXTRA_CHANNELS=3;
const validId=v=>{const n=Number(v);return (typeof v==='number'||typeof v==='string'&&/^-?[1-9]\d*$/.test(v))&&Number.isSafeInteger(n)&&n!==0;};
const validUser=v=>/^[1-9]\d{0,15}$/.test(String(v))&&Number.isSafeInteger(Number(v));
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
export function normalizeRequiredMaxChannels(primary,extras=[]){
 if(!primary||!Array.isArray(extras)||extras.length>MAX_EXTRA_CHANNELS)fail('invalid_channels','Некорректный список обязательных каналов');
 const seen=new Set(),links=new Set();
 return [primary,...extras].map(c=>{
  const id=Number(c?.chat_id),link=String(c?.link||'').trim();
  if(!validId(c?.chat_id)||link.length>500||!link)fail('invalid_channel','Некорректный обязательный канал');
  let u;try{u=new URL(link);}catch{fail('invalid_channel','Некорректная ссылка MAX');}
  if(u.protocol!=='https:'||u.hostname!=='max.ru'||u.username||u.password||u.port||u.search||u.hash||!/^\/[A-Za-z0-9_/-]+$/.test(u.pathname))fail('invalid_channel','Некорректная ссылка MAX');
  const key=u.pathname.replace(/\/+$/,'').toLowerCase();
  if(seen.has(id)||links.has(key))fail('duplicate_channel','Канал уже указан');
  seen.add(id);links.add(key);return {chat_id:id,link};
 });
}
export async function verifyRequiredMaxChannels(channels,verifyBinding){
 if(!Array.isArray(channels)||channels.length<1||channels.length>MAX_EXTRA_CHANNELS+1)fail('invalid_channels','Некорректный список обязательных каналов');
 normalizeRequiredMaxChannels(channels[0],channels.slice(1));
 for(const channel of channels){
  if(!await verifyBinding(channel))fail('channel_unconfirmed','Один из обязательных каналов не подтверждён');
 }
}
export function confirmedMemberIds(response,requestedIds){
 if(!Array.isArray(response?.members))fail('subscription_unavailable','MAX не подтвердил результат проверки подписки');
 const requested=new Set(requestedIds.map(String)),confirmed=new Set();
 for(const member of response.members){
  const id=String(member?.user_id??'');
  if(!validUser(id)||!requested.has(id)||confirmed.has(id))fail('subscription_unavailable','Некорректный ответ MAX о подписках');
  confirmed.add(id);
 }
 // If the API signals an incomplete page, don't interpret absent users as unsubscribed.
 if(confirmed.size<requested.size&&response.marker!=null&&response.marker!==0&&response.marker!=='0'&&response.marker!=='')fail('subscription_unavailable','MAX вернул неполный список подписок');
 return confirmed;
}
export async function missingMaxSubscriptions(channels,userId,{verifyBinding,isMember}){
 if(!validUser(userId))fail('invalid_user','Некорректный пользователь');
 await verifyRequiredMaxChannels(channels,verifyBinding);
 const missing=[];
 for(const channel of channels){
  const member=await isMember(channel,String(userId));
  if(typeof member!=='boolean')fail('subscription_unavailable','MAX не подтвердил результат проверки подписки');
  if(!member)missing.push(channel);
 }
 return missing;
}
export async function eligibleMaxParticipants(channels,participants,{verifyBinding,members}){
 await verifyRequiredMaxChannels(channels,verifyBinding);
 if(!Array.isArray(participants)||participants.some(x=>!validUser(x))||new Set(participants.map(String)).size!==participants.length)fail('invalid_participants','Некорректный список участников');
 const original=participants.map(String);let eligible=original;
 for(const channel of channels){
  const next=[];
  // All remaining candidates must be confirmed on each required channel.
  for(let i=0;i<eligible.length;i+=100){
   const batch=eligible.slice(i,i+100);
   const confirmed=confirmedMemberIds(await members(channel,batch),batch);
   for(const id of batch)if(confirmed.has(id))next.push(id);
  }
  eligible=next;
 }
 const included=new Set(eligible);
 return {participants:original,eligible,ineligible:original.filter(id=>!included.has(id))};
}

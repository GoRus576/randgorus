export function validMaxId(value,positive=false){
 const n=Number(value);return Number.isSafeInteger(n)&&n!==0&&(!positive||n>0);
}
export async function confirmedChannelOwner(api,chatId,chat,expectedOwner){
 if(!validMaxId(chatId)||String(chat?.type||'').toLowerCase()!=='channel'||!validMaxId(expectedOwner,true))return false;
 const owner=String(expectedOwner);
 if(chat.owner_id!=null&&String(chat.owner_id)!==owner)return false;
 const result=await api.members(Number(chatId),Number(owner));
 return Array.isArray(result?.members)&&result.members.some(m=>String(m.user_id)===owner&&m.is_owner===true);
}
export async function inspectOwnedChannel(api,chatId,expectedOwner){
 if(!validMaxId(chatId)||!validMaxId(expectedOwner,true))return null;
 const chat=await api.chat(Number(chatId));
 if(String(chat?.type||'').toLowerCase()!=='channel')return null;
 const membership=await api.membership(Number(chatId));
 if(!membership?.is_admin&&!membership?.is_owner)return null;
 if(!await confirmedChannelOwner(api,chatId,chat,expectedOwner))return null;
 return {chat,owner:String(expectedOwner)};
}

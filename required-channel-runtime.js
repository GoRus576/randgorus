import {normalizeRequiredMaxChannels,missingMaxSubscriptions,eligibleMaxParticipants,confirmedMemberIds} from './required-max-channels.js';
// No release switch in the live API. The rollout flag must be set on BOTH services
// after end-to-end testing in MAX. Existing published rules are always enforced.
export function createRequiredChannelRuntime(db,{publicationEnabled=false}={}){
 const fail=(message,code='channel_unconfirmed')=>{throw Object.assign(Error(message),{code,status:409});};
 db.transaction(()=>{
  db.exec(`CREATE TABLE IF NOT EXISTS rg_extra_channel_publications(
   giveaway_id INTEGER PRIMARY KEY,organizer_id TEXT NOT NULL,primary_chat_id INTEGER NOT NULL,primary_link TEXT NOT NULL,
   selected_json TEXT NOT NULL CHECK(json_valid(selected_json) AND json_type(selected_json)='array' AND json_array_length(selected_json) BETWEEN 1 AND 3),
   verified_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
   DROP TRIGGER IF EXISTS rg_extra_channel_drafts_publication_guard;
   CREATE TRIGGER rg_extra_channel_drafts_publication_guard BEFORE UPDATE OF status ON giveaways
   WHEN NEW.status='active' AND EXISTS(SELECT 1 FROM rg_extra_channel_drafts d WHERE d.giveaway_id=NEW.id AND json_array_length(d.selected_json)>0 AND NOT EXISTS(
    SELECT 1 FROM rg_extra_channel_publications p WHERE p.giveaway_id=NEW.id AND p.organizer_id=NEW.organizer_id AND p.primary_chat_id=NEW.channel_chat_id AND p.primary_link=NEW.channel_url AND p.selected_json=d.selected_json))
   BEGIN SELECT RAISE(ABORT,'RG_EXTRA_CHANNELS_DRAFT_ONLY'); END;
   CREATE TRIGGER IF NOT EXISTS rg_extra_pub_insert_guard BEFORE INSERT ON rg_extra_channel_publications
   WHEN NOT EXISTS(SELECT 1 FROM giveaways g JOIN rg_extra_channel_drafts d ON d.giveaway_id=g.id WHERE g.id=NEW.giveaway_id AND g.status IN ('pending','rejected') AND g.organizer_id=NEW.organizer_id AND g.channel_chat_id=NEW.primary_chat_id AND g.channel_url=NEW.primary_link AND d.organizer_id=NEW.organizer_id AND d.selected_json=NEW.selected_json AND NOT EXISTS(SELECT 1 FROM giveaway_participants t WHERE t.giveaway_id=g.id))
   BEGIN SELECT RAISE(ABORT,'RG_EXTRA_CHANNELS_INVALID_SEAL'); END;
   CREATE TRIGGER IF NOT EXISTS rg_extra_pub_no_update BEFORE UPDATE ON rg_extra_channel_publications
   BEGIN SELECT RAISE(ABORT,'RG_EXTRA_CHANNELS_LOCKED'); END;
   CREATE TRIGGER IF NOT EXISTS rg_extra_pub_no_delete BEFORE DELETE ON rg_extra_channel_publications
   WHEN EXISTS(SELECT 1 FROM giveaways WHERE id=OLD.giveaway_id)
   BEGIN SELECT RAISE(ABORT,'RG_EXTRA_CHANNELS_LOCKED'); END;
   CREATE TRIGGER IF NOT EXISTS rg_extra_pub_draft_update BEFORE UPDATE ON rg_extra_channel_drafts
   WHEN EXISTS(SELECT 1 FROM rg_extra_channel_publications WHERE giveaway_id=OLD.giveaway_id)
   BEGIN SELECT RAISE(ABORT,'RG_EXTRA_CHANNELS_LOCKED'); END;
   CREATE TRIGGER IF NOT EXISTS rg_extra_pub_draft_delete BEFORE DELETE ON rg_extra_channel_drafts
   WHEN EXISTS(SELECT 1 FROM giveaways WHERE id=OLD.giveaway_id) AND EXISTS(SELECT 1 FROM rg_extra_channel_publications WHERE giveaway_id=OLD.giveaway_id)
   BEGIN SELECT RAISE(ABORT,'RG_EXTRA_CHANNELS_LOCKED'); END;
   CREATE TRIGGER IF NOT EXISTS rg_extra_pub_primary_lock BEFORE UPDATE OF organizer_id,channel_chat_id,channel_url ON giveaways
   WHEN EXISTS(SELECT 1 FROM rg_extra_channel_publications WHERE giveaway_id=OLD.id) AND (NEW.organizer_id IS NOT OLD.organizer_id OR NEW.channel_chat_id IS NOT OLD.channel_chat_id OR NEW.channel_url IS NOT OLD.channel_url)
   BEGIN SELECT RAISE(ABORT,'RG_EXTRA_CHANNELS_LOCKED'); END;
   CREATE TRIGGER IF NOT EXISTS rg_extra_pub_cleanup AFTER DELETE ON giveaways
   BEGIN DELETE FROM rg_extra_channel_publications WHERE giveaway_id=OLD.id; END;`);
 }).immediate();
 const draft=id=>db.prepare('SELECT organizer_id,selected_json FROM rg_extra_channel_drafts WHERE giveaway_id=?').get(id);
 const published=id=>db.prepare('SELECT * FROM rg_extra_channel_publications WHERE giveaway_id=?').get(id);
 const primary=g=>({chat_id:Number(g.channel_chat_id),link:String(g.channel_url||'')});
 const extrasFor=g=>{
  const p=published(g.id),d=draft(g.id);
  if(!p){
   if(['active','suspended','finished','completed'].includes(g.status)&&d&&JSON.parse(d.selected_json).length)fail('Обязательные каналы не подтверждены','invalid_channels');
   return [];
  }
  if(p.organizer_id!==String(g.organizer_id)||p.primary_chat_id!==Number(g.channel_chat_id)||p.primary_link!==String(g.channel_url||'')||!d||d.selected_json!==p.selected_json)fail('Нарушена целостность обязательных каналов','invalid_channels');
  return JSON.parse(p.selected_json);
 };
 const channelList=(g,extras=extrasFor(g))=>extras.length?normalizeRequiredMaxChannels(primary(g),extras):[primary(g)];
 const fingerprint=g=>JSON.stringify([String(g.organizer_id),Number(g.channel_chat_id),String(g.channel_url||''),draft(g.id)?.selected_json||'[]',published(g.id)?.selected_json||null]);
 const prepareApproval=g=>{
  const p=published(g.id),d=draft(g.id),extras=p?extrasFor(g):JSON.parse(d?.selected_json||'[]');
  if(extras.length&&!p&&!publicationEnabled)fail('Многоканальная публикация пока недоступна','draft_only');
  if(extras.length&&(!d||d.organizer_id!==String(g.organizer_id)))fail('Организатор черновика изменился','invalid_channels');
  return {channels:channelList(g,extras),extras,selected_json:d?.selected_json||'[]',fingerprint:fingerprint(g)};
 };
 const sealApproval=(g,plan)=>{
  if(!db.inTransaction)throw Error('Approval transaction required');
  const current=db.prepare('SELECT * FROM giveaways WHERE id=?').get(g.id);
  if(!current||JSON.stringify(current)!==JSON.stringify(g)||fingerprint(current)!==plan.fingerprint)fail('Условия изменились. Повторите модерацию','stale');
  // Recheck local moderation blocks atomically, including all extra channels.
  if(plan.extras.length&&plan.channels.some(c=>db.prepare("SELECT 1 FROM rg_blocks WHERE platform='MAX' AND revoked_at IS NULL AND ((kind='organizer' AND target_id=?) OR (kind='channel' AND target_id=?))").get(String(current.organizer_id),String(c.chat_id))))fail('Организатор или канал ограничен администратором','blocked');
  if(plan.extras.length&&!published(g.id)){
   if(!publicationEnabled)fail('Многоканальная публикация пока недоступна','draft_only');
   db.prepare('INSERT INTO rg_extra_channel_publications(giveaway_id,organizer_id,primary_chat_id,primary_link,selected_json) VALUES(?,?,?,?,?)').run(g.id,String(g.organizer_id),Number(g.channel_chat_id),g.channel_url,plan.selected_json);
  }
 };
 const missing=async(g,userId,api)=>{
  const channels=channelList(g);
  if(channels.length===1){
   if(!await api.verifyBinding(channels[0]))fail('Обязательный канал не подтверждён');
   const result=await api.isMember(channels[0],String(userId));if(typeof result!=='boolean')fail('MAX не подтвердил подписку','subscription_unavailable');return result?[]:channels;
  }
  return missingMaxSubscriptions(channels,userId,api);
 };
 const eligible=async(g,participants,api)=>{
  const channels=channelList(g);
  if(channels.length===1){
   if(!participants.length)return {participants,eligible:[],ineligible:[]};
   // Keep compatibility with existing single-channel link forms.
   if(!await api.verifyBinding(channels[0]))fail('Обязательный канал не подтверждён');
   const included=new Set();
   for(let i=0;i<participants.length;i+=100){
    const batch=participants.slice(i,i+100);
    for(const id of confirmedMemberIds(await api.members(channels[0],batch),batch))included.add(id);
   }
   return {participants,eligible:participants.filter(id=>included.has(id)),ineligible:participants.filter(id=>!included.has(id))};
  }
  return eligibleMaxParticipants(channels,participants,api);
 };
 const reviewDisplay=id=>{
  const d=draft(id);
  return {extra_channels:JSON.parse(d?.selected_json||'[]').map(c=>({title:String(c.title||c.link),link:c.link})),extra_channels_published:!!published(id)};
 };
 const display=id=>{
  const g=db.prepare('SELECT * FROM giveaways WHERE id=?').get(id);if(!g)return [];
  const p=published(id);
  if(!p)return [];
  return extrasFor(g).map(c=>({title:String(c.title||c.link),link:c.link}));
 };
 return {publicationEnabled,published,extrasFor,channelList,fingerprint,prepareApproval,sealApproval,missing,eligible,display,reviewDisplay};
}

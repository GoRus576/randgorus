
export const RIGHTS = Object.freeze(['approve','reject','unpublish','delete_empty','users_view','stats_view','blocks_add','blocks_revoke','reports','support','moderator_assign','moderator_remove','moderator_edit']);
const delegation = ['moderator_assign','moderator_remove','moderator_edit'];
export function createModerators(db, owner) {
 db.exec(`CREATE TABLE IF NOT EXISTS rg_moderators(user_id TEXT PRIMARY KEY,permissions TEXT NOT NULL,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS rg_moderator_audit(id INTEGER PRIMARY KEY,actor_id TEXT NOT NULL,target_id TEXT NOT NULL,action TEXT NOT NULL,before_json TEXT NOT NULL,after_json TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE TRIGGER IF NOT EXISTS rg_moderator_audit_no_update BEFORE UPDATE ON rg_moderator_audit BEGIN SELECT RAISE(ABORT,'moderator_audit_immutable'); END;
 CREATE TRIGGER IF NOT EXISTS rg_moderator_audit_no_delete BEFORE DELETE ON rg_moderator_audit BEGIN SELECT RAISE(ABORT,'moderator_audit_immutable'); END;`);
 const parse = row => {try {const a=JSON.parse(row?.permissions||'[]');return Array.isArray(a)&&a.every(x=>RIGHTS.includes(x))?[...new Set(a)]:[];}catch{return [];}};
 const rights = id => String(id)===owner?[...RIGHTS]:parse(db.prepare('SELECT permissions FROM rg_moderators WHERE user_id=?').get(String(id)));
 const has = (id,right)=>rights(id).includes(right);
 const canManage = id=>delegation.some(x=>has(id,x));
 const allowedTarget = (actor,target,old)=>actor===owner || (actor!==target && !old.some(x=>delegation.includes(x)) && old.every(x=>has(actor,x)));
 const list = actor=>db.prepare('SELECT * FROM rg_moderators ORDER BY updated_at DESC LIMIT 200').all().map(r=>({...r,permissions:parse(r)})).filter(r=>r.permissions.length&&allowedTarget(actor,r.user_id,r.permissions));
 function audit(actor,target,action,before=[],after=[]){db.prepare('INSERT INTO rg_moderator_audit(actor_id,target_id,action,before_json,after_json) VALUES(?,?,?,?,?)').run(actor,target,action,JSON.stringify(before),JSON.stringify(after));}
 const update = db.transaction((actor,target,requested,remove=false)=>{
 actor=String(actor);target=String(target);
 const fail=(message,status=403)=>{throw Object.assign(new Error(message),{status});};
 if(!/^[1-9]\d{0,15}$/.test(target)||!Number.isSafeInteger(Number(target)))fail('Некорректный MAX ID',400);
 if(target===owner||target===actor)fail('Нельзя изменить владельца или собственные права');
 const before=rights(target);
 if(!allowedTarget(actor,target,before))fail('Недостаточно полномочий для управления этим модератором');
 if(remove){if(!has(actor,'moderator_remove'))fail('Нет права снятия модераторов');if(!before.length)fail('Модератор не найден',404);db.prepare('DELETE FROM rg_moderators WHERE user_id=?').run(target);db.prepare('DELETE FROM web_sessions WHERE user_id=?').run(target);audit(actor,target,'remove',before,[]);return;}
 if(!Array.isArray(requested)||!requested.length||requested.some(x=>!RIGHTS.includes(x)))fail('Выберите допустимые права',400);
 const after=[...new Set(requested)];
 if(!has(actor,before.length?'moderator_edit':'moderator_assign'))fail('Недостаточно прав для назначения или изменения');
 if(actor!==owner&&after.some(x=>delegation.includes(x)||!has(actor,x)))fail('Нельзя передавать эти полномочия');
 db.prepare('INSERT INTO rg_moderators(user_id,permissions) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET permissions=excluded.permissions,updated_at=CURRENT_TIMESTAMP').run(target,JSON.stringify(after));
 audit(actor,target,before.length?'edit':'assign',before,after);
 });
 return {rights,has,canManage,list,update:(...a)=>update.immediate(...a),audit};
}

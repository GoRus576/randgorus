import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {initializeDatabase} from './db-schema.js';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
const work=mkdtempSync(path.join(tmpdir(),'rg-counter-'));let db,other;
try{
 const file=path.join(work,'qa.db');db=new Database(file);initializeDatabase(db);
 for(const id of ['100','200','300','400'])db.prepare('INSERT INTO users(max_user_id,first_name) VALUES(?,?)').run(id,'QA');
 const make=id=>{db.prepare("INSERT INTO giveaways(id,title,description,prize,end_date,end_time,winners_count,status,delivery_type,organizer_id,winner_mode,timezone_offset,channel_url,channel_chat_id,image_url,image_path,image_mime,image_ai_version,image_ai_processed_at) VALUES(?,'QA','QA terms','QA','2099-01-01','12:00',1,'pending','Доставка','100','auto',180,'https://max.ru/qa',-100,?,?,'image/jpeg','manual-crop-v1',datetime('now'))").run(id,'/api/giveaways/'+id+'/image',id+'.jpg');db.prepare("UPDATE giveaways SET status='active' WHERE id=?").run(id);};
 make(1);make(2);
 const verify=()=>{const mismatch=db.prepare("SELECT g.id FROM giveaways g WHERE COALESCE((SELECT participant_count FROM rg_participant_counts c WHERE c.giveaway_id=g.id),0)<>(SELECT COUNT(*) FROM giveaway_participants p WHERE p.giveaway_id=g.id)").all();assert.deepEqual(mismatch,[]);};
 const join=db.prepare('INSERT INTO giveaway_participants(giveaway_id,user_id) VALUES(?,?)');join.run(1,'200');join.run(1,'300');join.run(2,'200');verify();
 db.prepare('INSERT OR IGNORE INTO giveaway_participants(giveaway_id,user_id) VALUES(?,?)').run(1,'200');verify();
 assert.throws(()=>db.transaction(()=>{join.run(1,'400');throw Error('rollback');}).immediate(),/rollback/);verify();
 assert.throws(()=>db.prepare('INSERT OR REPLACE INTO giveaway_participants(giveaway_id,user_id) VALUES(?,?)').run(1,'200'),/participant_history_locked/);verify();
 assert.throws(()=>db.prepare("DELETE FROM giveaway_participants WHERE giveaway_id=2 AND user_id='200'").run(),/participant_history_locked/);verify();
 assert.equal(db.prepare('SELECT participant_count n FROM rg_participant_counts WHERE giveaway_id=2').get().n,1);
 // Simulate older database and initialize on a second connection.
 db.exec('DROP TRIGGER rg_participant_count_insert; DROP TRIGGER rg_participant_count_delete; DROP TABLE rg_participant_counts;');
 other=new Database(file);initializeDatabase(other);verify();
 other.prepare('INSERT INTO giveaway_participants(giveaway_id,user_id) VALUES(?,?)').run(2,'400');verify();
 initializeDatabase(db);verify();
 assert.equal(db.prepare('SELECT SUM(participant_count) n FROM rg_participant_counts').get().n,4);
 assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
 console.log('Participant counters: migration, duplicate, blocked replace, rollback, blocked delete, two connections and restart verified');
}finally{other?.close();db?.close();rmSync(work,{recursive:true,force:true});}

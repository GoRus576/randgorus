import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {calculateGrowthPreview,createPrizeGrowthPreview} from './prize-growth.js';
const db=new Database(':memory:');
try{
 db.exec("CREATE TABLE giveaways(id INTEGER PRIMARY KEY,status TEXT,visible INTEGER); CREATE TABLE giveaway_participants(giveaway_id INTEGER,user_id TEXT);");
 const add=db.prepare('INSERT INTO giveaways VALUES(?,?,?)');
 add.run(1,'active',1);add.run(2,'finished',1);add.run(3,'pending',1);add.run(4,'suspended',1);add.run(5,'active',0);
 const ins=db.prepare('INSERT INTO giveaway_participants VALUES(?,?)');
 ins.run(1,'100');ins.run(2,'100');ins.run(2,'200');ins.run(3,'300');ins.run(4,'400');ins.run(5,'500');
 const read=createPrizeGrowthPreview(db,'g.visible=1');
 assert.equal(read().unique_participants,2);assert.equal(read().estimated_rub,4);
 assert.equal(read().remaining_participants,4998);
 assert.equal(read().state,'preview');assert.equal(read().payout_enabled,false);assert.equal(read().funding_confirmed,false);
 assert.equal(calculateGrowthPreview(0).estimated_rub,0);
 assert.equal(calculateGrowthPreview(4999).estimated_rub,9998);
 assert.equal(calculateGrowthPreview(5000).estimated_rub,10000);
 assert.equal(calculateGrowthPreview(5001).estimated_rub,10000);
 assert.equal(calculateGrowthPreview(Number.MAX_SAFE_INTEGER).estimated_rub,10000);
 assert.equal(calculateGrowthPreview(6000).progress_percent,100);
 assert.equal(calculateGrowthPreview(6000).remaining_participants,0);
 assert.throws(()=>calculateGrowthPreview(-1));assert.throws(()=>calculateGrowthPreview(1.5));
 db.prepare("UPDATE giveaways SET status='suspended' WHERE id=2").run();
 assert.equal(read().estimated_rub,2);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM giveaway_participants').get().n,6);
 console.log('Growth preview: global distinct participants, visibility, cap, zero state, no payout, no data mutations OK');
}finally{db.close();}

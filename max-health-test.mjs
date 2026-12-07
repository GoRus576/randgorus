import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {validMaxId} from './channel-ownership.js';
const source=fs.readFileSync(new URL('./web/server.js',import.meta.url),'utf8');
const body=source.slice(source.indexOf('let maxProbe='),source.indexOf('const MAIN_PROMO_CHANNEL_LINK'));
let result={user_id:42,is_bot:true},error=null,now=Date.now(),requests=0;
class Clock extends Date{constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}}
const context=vm.createContext({MAX_TOKEN:'synthetic',Date:Clock,validMaxId,maxApi:async p=>{assert.equal(p,'/me');requests++;if(error)throw error;return result;}});
vm.runInContext(body,context);
const state=()=>vm.runInContext('maxProbeStatus()',context);
const refresh=()=>vm.runInContext('refreshMaxProbe()',context);
assert.equal(state().state,'not_checked');
await refresh();assert.equal(state().state,'ok');const success=state().last_success_at;assert.ok(success);
for(const [status,expected] of [[401,'auth_error'],[403,'auth_error'],[429,'rate_limited'],[500,'unavailable']]){
 error=Object.assign(new Error('synthetic'),{status});now+=1000;await refresh();assert.equal(state().state,expected);assert.equal(state().last_success_at,success);
}
error=null;result={user_id:42,is_bot:false};await refresh();assert.equal(state().state,'unexpected_response');
result={user_id:42,is_bot:true};await refresh();assert.equal(state().state,'ok');
now+=181000;assert.equal(state().state,'stale');
await Promise.all([refresh(),refresh()]);assert.equal(requests,8);assert.equal(state().state,'ok');
const unconfigured=vm.createContext({MAX_TOKEN:'',Date:Clock,validMaxId,maxApi:()=>{throw Error('must not call')}});
vm.runInContext(body,unconfigured);await vm.runInContext('refreshMaxProbe()',unconfigured);assert.equal(vm.runInContext('maxProbeStatus().state',unconfigured),'not_configured');
console.log('MAX health probe: success, auth failure, rate limit, outage, invalid response, stale state, concurrency and no configuration OK');

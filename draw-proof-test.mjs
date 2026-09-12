import { createDrawCommitment, commitmentMatches, commitmentForActivation, computeDrawOutcome, DRAW_PROTOCOL_VERSION, DRAW_ALGORITHM } from './draw-proof.js';

const c = createDrawCommitment();
if (c.protocolVersion !== DRAW_PROTOCOL_VERSION) throw new Error('wrong protocol version');
if (!commitmentMatches(c.secret, c.commitment)) throw new Error('commitment does not verify');
if (commitmentMatches('00'.repeat(32), c.commitment)) throw new Error('wrong secret unexpectedly verifies');

const fresh = commitmentForActivation({ secret: '', commitment: '', protocolVersion: 1, participantCount: 0 });
if (fresh.protocolVersion !== 2 || !fresh.created || !commitmentMatches(fresh.secret, fresh.commitment)) throw new Error('activation commitment not created');
const preserved = commitmentForActivation({ secret: fresh.secret, commitment: fresh.commitment, protocolVersion: 2, participantCount: 10 });
if (preserved.secret !== fresh.secret || preserved.commitment !== fresh.commitment || preserved.created) throw new Error('existing commitment not preserved');
const legacy = commitmentForActivation({ secret: '', commitment: '', protocolVersion: 1, participantCount: 1 });
if (legacy.protocolVersion !== 1 || legacy.secret || legacy.commitment) throw new Error('legacy fallback incorrect');

const giveaway = {
  id: 77,
  winners_count: 2,
  draw_protocol_version: 2,
  draw_seed_secret: c.secret,
  draw_seed_commitment: c.commitment,
  end_date: '2099-12-31',
  end_time: '20:00',
  timezone_offset: 180
};
const participants = ['101','102','103','104','105'];
const eligible = ['101','103','104','105'];
const a = computeDrawOutcome({ giveaway, participants, eligible });
const b = computeDrawOutcome({ giveaway, participants, eligible });
if (JSON.stringify(a.winners) !== JSON.stringify(b.winners)) throw new Error('deterministic winners mismatch');
if (a.randomnessHash !== b.randomnessHash || a.materialHash !== b.materialHash) throw new Error('deterministic proof mismatch');
if (a.protocolVersion !== 2 || a.algorithm !== DRAW_ALGORITHM || a.commitment !== c.commitment || a.seedReveal !== c.secret) throw new Error('proof metadata incorrect');
if (a.winners.length !== 2 || a.winners.some(x => !eligible.includes(x))) throw new Error('winner outside eligible set');
const changed = computeDrawOutcome({ giveaway, participants, eligible: ['101','103','104'] });
if (changed.randomnessHash === a.randomnessHash) throw new Error('changed eligible set did not change randomness');

console.log('RandGoRus draw proof test: OK');

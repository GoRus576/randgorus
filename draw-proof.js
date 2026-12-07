import crypto from 'crypto';
import { weightedOutcome } from './weighted-draw.js';

export const DRAW_PROTOCOL_VERSION = 2;
export const DRAW_ALGORITHM = 'hmac-sha256-fisher-yates-v2';

export function createDrawCommitment(protocolVersion = DRAW_PROTOCOL_VERSION) {
  if(![2,3].includes(protocolVersion))throw Error('invalid_draw_protocol');
  const secret = crypto.randomBytes(32).toString('hex');
  const commitment = crypto.createHash('sha256').update(Buffer.from(secret, 'hex')).digest('hex');
  return { secret, commitment, protocolVersion };
}

export function commitmentMatches(secretHex, commitmentHex) {
  const secret = String(secretHex || '').toLowerCase();
  const expected = String(commitmentHex || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(secret) || !/^[0-9a-f]{64}$/.test(expected)) return false;
  const actual = crypto.createHash('sha256').update(Buffer.from(secret, 'hex')).digest('hex');
  const a = Buffer.from(actual, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function buildDrawRandomness({ secret, commitment, giveawayId, participantsHash, eligibleHash, endDate, endTime, timezoneOffset }) {
  if (!commitmentMatches(secret, commitment)) throw new Error('draw_commitment_mismatch');
  const material = [
    'RandGoRus:v2',
    String(giveawayId),
    String(participantsHash || ''),
    String(eligibleHash || ''),
    String(endDate || ''),
    String(endTime || ''),
    String(timezoneOffset ?? '')
  ].join('|');
  const key = Buffer.from(String(secret), 'hex');
  const randomnessHash = crypto.createHmac('sha256', key).update(material).digest('hex');
  const materialHash = crypto.createHash('sha256').update(material).digest('hex');
  return { randomnessHash, materialHash, algorithm: DRAW_ALGORITHM, material };
}

export function deterministicShuffle(values, randomnessHash) {
  const seed = String(randomnessHash || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(seed)) throw new Error('invalid_draw_randomness');
  const out = [...values];
  const key = Buffer.from(seed, 'hex');
  let counter = 0;
  const nextIndex = range => {
    if (!Number.isInteger(range) || range < 1 || range > 0x100000000) throw new Error('invalid_shuffle_range');
    const limit = Math.floor(0x100000000 / range) * range;
    while (true) {
      const digest = crypto.createHmac('sha256', key).update(`pick:${counter++}`).digest();
      const value = digest.readUInt32BE(0);
      if (value < limit) return value % range;
    }
  };
  for (let i = out.length - 1; i > 0; i--) {
    const j = nextIndex(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function commitmentForActivation({ secret, commitment, protocolVersion, participantCount = 0 }) {
  const currentVersion = Number(protocolVersion || 1);
  if ([2,3].includes(currentVersion) && commitmentMatches(secret, commitment)) {
    return { secret: String(secret), commitment: String(commitment), protocolVersion: currentVersion, created: false };
  }
  if (Number(participantCount || 0) === 0) {
    const fresh = createDrawCommitment(currentVersion===3?3:DRAW_PROTOCOL_VERSION);
    return { ...fresh, created: true };
  }
  if(currentVersion===3)throw Error('draw_commitment_mismatch');
  return { secret: '', commitment: '', protocolVersion: 1, created: false };
}

function cryptoShuffle(values) {
  const out = [...values];
  for (let i = out.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function computeDrawOutcome({ giveaway, participants, eligible, bonusWeights }) {
  if(Number(giveaway?.draw_protocol_version)===3)return weightedOutcome({giveaway,participants,eligible,bonusWeights,verifyCommitment:commitmentMatches});
  const all = [...participants].map(String);
  const allowed = [...eligible].map(String);
  const participantsHash = crypto.createHash('sha256').update(all.join('\n')).digest('hex');
  const eligibleHash = crypto.createHash('sha256').update(allowed.join('\n')).digest('hex');
  const requested = Math.max(1, Number(giveaway?.winners_count) || 1);
  const count = Math.min(requested, allowed.length);

  let shuffled = [];
  let protocolVersion = 1;
  let seedReveal = '';
  let commitment = '';
  let randomnessHash = '';
  let materialHash = '';
  let algorithm = 'crypto-random-int-v1';

  if (Number(giveaway?.draw_protocol_version || 1) === DRAW_PROTOCOL_VERSION && commitmentMatches(giveaway?.draw_seed_secret, giveaway?.draw_seed_commitment)) {
    const proof = buildDrawRandomness({
      secret: giveaway.draw_seed_secret,
      commitment: giveaway.draw_seed_commitment,
      giveawayId: giveaway.id,
      participantsHash,
      eligibleHash,
      endDate: giveaway.end_date,
      endTime: giveaway.end_time,
      timezoneOffset: giveaway.timezone_offset
    });
    shuffled = deterministicShuffle(allowed, proof.randomnessHash);
    protocolVersion = DRAW_PROTOCOL_VERSION;
    seedReveal = String(giveaway.draw_seed_secret);
    commitment = String(giveaway.draw_seed_commitment);
    randomnessHash = proof.randomnessHash;
    materialHash = proof.materialHash;
    algorithm = proof.algorithm;
  } else {
    shuffled = cryptoShuffle(allowed);
  }

  return {
    winners: shuffled.slice(0, count),
    participantsHash,
    eligibleHash,
    protocolVersion,
    seedReveal,
    commitment,
    randomnessHash,
    materialHash,
    algorithm
  };
}

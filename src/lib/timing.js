const crypto = require('crypto');

// Holds a response until at least `minMs` (+ random jitter) have passed since
// `startedAt`, so "account exists" (DB writes) and "no such account" answer in
// about the same time. Work that already took longer is not delayed further.
async function padResponseTime(startedAt, { minMs, jitterMs } = {}) {
  const min = minMs != null ? minMs : Number(process.env.FORGOT_PASSWORD_MIN_MS ?? 400);
  const jitter = jitterMs != null ? jitterMs : Math.floor(min / 4);
  const target = min + (jitter > 0 ? crypto.randomInt(0, jitter + 1) : 0);
  const wait = target - (Date.now() - startedAt);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}

module.exports = { padResponseTime };

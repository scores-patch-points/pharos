// durability: is what I wrote actually safe? Portable (core + carrier). Lessons of the AB app (docs/LESSONS-AB.md).
// There is no in-memory queue to lose: a weave is appended to the local stream before anything else happens, and "has it left this
// device?" is DERIVED each time from what the carriers hold (a writer's segment names carry how many entries they contain).
import * as core from './core.mjs';
import { parseName, ownEntries } from './carrier.mjs';

function ownCount(h) { try { return ownEntries(h).length; } catch (err) { return 0; } }
async function onCarrier(h, carrier) { let n = 0; for (const name of await carrier.list()) { const p = parseName(name); if (p && p.writer === h.writer) n += p.count; } return n; }

/**
 * Per own entry, how many places hold it: this device (always) plus each carrier whose segments already cover it.
 * @returns { total, durable, unreplicated, replicas:{local, perCarrier:[n,...]}, minReplicas }
 *   durable = entries held at >= minReplicas places (this device counts as one); unreplicated = entries held on no carrier at all
 */
export async function replication(h, carriers, { minReplicas = 2 } = {}) {
  const total = ownCount(h);
  const per = []; for (const c of carriers) per.push(Math.min(total, await onCarrier(h, c)));
  let durable = 0, unreplicated = 0;
  for (let i = 0; i < total; i++) { const places = 1 + per.filter((d) => d > i).length; if (places >= minReplicas) durable++; if (places === 1) unreplicated++; }
  return { total, durable, unreplicated, replicas: { local: total, perCarrier: per }, minReplicas };
}

const errInfo = (e) => ({ message: String(e && e.message || e), status: e && e.status, code: e && e.code });
const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

/**
 * Publish to every carrier. Never throws, never forgets: each carrier gets { ok, published, attempts, error? }. A refusal is retried
 * (`retries` more times, `wait` ms times the attempt number between tries) and, if it persists, reported with its status. What was not sent is
 * still listed by replication() afterwards, across restarts, because that is computed from the carrier, not remembered.
 */
export async function publishAll(h, carriers, { retries = 0, wait = 250, publish } = {}) {
  const { publish: pub } = publish ? { publish } : await import('./carrier.mjs');
  const out = [];
  for (const c of carriers) {
    let attempts = 0, error = null, published = 0, ok = false;
    for (; attempts <= retries;) {
      attempts++;
      try { published = (await pub(h, c)).published; ok = true; error = null; break; } catch (e) { error = errInfo(e); if (attempts <= retries) await sleep(wait * attempts); }
    }
    out.push(ok ? { ok, published, attempts } : { ok, published: 0, attempts, error });
  }
  return { carriers: out };
}

/** may this device's local copy be destroyed (sign-out, "start fresh", clear site data)? Not while any entry exists only here. */
export async function canWipe(h, carriers) {
  const r = await replication(h, carriers);
  if (r.unreplicated === 0) return { ok: true, atRisk: 0, reason: null };
  return { ok: false, atRisk: r.unreplicated, reason: `${r.unreplicated} of ${r.total} entries exist only on this device: wiping it would destroy the only copy` };
}

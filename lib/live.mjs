// live: a low-latency lane for chat over any CHANNEL. Portable (core + sync). See docs/LIVE.md.
// A channel is { send(frame), onmessage } that may drop, duplicate and reorder frames (WebRTC data channel, WebSocket, a tab-to-tab
// BroadcastChannel, an in-memory pair in tests). Entries stay the unit of truth: this only moves them faster than a carrier can.
//
//   frames   { t:'entries', ents, hop?, fill? }  entries pushed live, or sent in answer to a want / hello (fill: a backfill, which is bounded by its
//                                        limit and so chases only `of`, never the whole `seen` chain)
//            { t:'want', ids, hop }        "send me these": the predecessors (seen) of an entry I received but could not place
//            { t:'hello', have, limit }    "these are my newest ids; send what I lack, newest first"; answered by a hello back, once
//            { t:'sig', data }             ephemeral (typing, presence): delivered to onSignal, never appended anywhere
import * as core from './core.mjs';
import { heldMap } from './sync.mjs';
import { intake } from './intake.mjs';
import { signIds } from './identity.mjs';

const MAX_HOP = 16, HAVE = 50;

/**
 * @param policy  (lib/gate.mjs) when given, entries from the channel enter the log only if they count; others wait in quarantine until their authority arrives
 * @param sign    a { pub, priv } key: every message woven through this lane is signed and the signature travels in the SAME frame
 */
export function attach(h, channel, { policy = null, sign = null } = {}) {
  const lane = { h, channel, onEntry: null, onSignal: null, policy, sign };
  const send = (frame) => lane.channel.send(frame);
  const newestFirst = () => core.entries(h).slice().reverse();

  /** weave locally (durable at once), then push; no send queue exists to lose */
  lane.weave = (spec) => { const e = core.weave(h, spec); const ents = [e]; if (lane.sign) ents.push(signIds(h, lane.sign, [e.id]).entry); send({ t: 'entries', ents }); return e; };
  lane.signal = (data) => send({ t: 'sig', data });
  /** introduce myself: send my newest ids and ask for what I lack; the peer answers and says hello back */
  lane.resync = async ({ limit = 50 } = {}) => { send({ t: 'hello', have: newestFirst().slice(0, HAVE).map((e) => e.id), limit }); };

  const take = (ents, hop, fill) => {
    const r = intake(h, ents, { policy: lane.policy }); const fresh = r.accepted;     // the one door: unsigned or unauthorised entries wait, they are not appended
    if (!fresh.length) return;
    const have = heldMap(h), missing = new Set();
    for (const e of fresh) { if (lane.onEntry) lane.onEntry(e); for (const id of (fill ? e.of : [...e.seen, ...e.of])) if (!have.has(id)) missing.add(id); }
    if (missing.size && hop < MAX_HOP) send({ t: 'want', ids: [...missing].slice(0, 64), hop: hop + 1 }); // a dropped frame heals from what the next one saw
  };

  lane.receive = (f) => {
    if (!f || typeof f !== 'object') return;
    if (f.t === 'entries') take(f.ents, f.hop || 0, !!f.fill);
    else if (f.t === 'want') { const have = heldMap(h); const ents = (f.ids || []).map((id) => have.get(id)).filter(Boolean); if (ents.length) send({ t: 'entries', ents, hop: f.hop || 0 }); }
    else if (f.t === 'hello') {
      const theirs = new Set(f.have || []); const ents = [];
      for (const e of newestFirst()) { if (ents.length >= (f.limit || 50)) break; if (!theirs.has(e.id)) ents.push(e); }
      if (ents.length) send({ t: 'entries', ents: ents.reverse(), hop: 0, fill: true }); // oldest first inside the batch, so causes land before effects
      if (!f.reply) send({ t: 'hello', have: newestFirst().slice(0, HAVE).map((e) => e.id), limit: f.limit || 50, reply: true });
    } else if (f.t === 'sig') { if (lane.onSignal) lane.onSignal(f.data); }
  };
  channel.onmessage = (f) => lane.receive(f);
  return lane;
}

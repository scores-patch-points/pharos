// status: who is up to date, who has not opened an invite, and a truthful headline. Portable (core + access + durability).
// A member vouches for what they hold by publishing an ack entry (the heads of what they have, signed like any entry). A reader trusts an
// ack only if it counts (lib/access.mjs) when roots are given; an unsigned or unauthorised ack proves nothing.
import * as core from './core.mjs';
import { verifyAccess } from './access.mjs';
import { replication } from './durability.mjs';

export function ensureKinds(h) {
  if (!core.entries(h).some((e) => e.kind === 'kind' && e.body && e.body.name === 'ack')) core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:ack', body: { name: 'ack', cell: 'EVA·Pattern' } });
}
// heads among everything except acks: entries nothing else (that is not an ack) cites
function headsAndGraph(all) {
  const real = all.filter((e) => e.kind !== 'ack'); const ids = new Set(real.map((e) => e.id)); const cited = new Set();
  for (const e of real) for (const id of [...e.of, ...e.seen]) if (ids.has(id)) cited.add(id);
  return { real, heads: real.filter((e) => !cited.has(e.id)).map((e) => e.id), byId: new Map(real.map((e) => [e.id, e])) };
}
/** weave an acknowledgement of everything this replica currently holds (sign it with signNew/signIds as for any entry) */
export function ack(h) {
  ensureKinds(h);
  const { heads, real } = headsAndGraph(core.entries(h));
  return core.weave(h, { cell: 'EVA·Pattern', kind: 'ack', addr: `ack:${h.writer}`, body: { writer: h.writer, heads, count: real.length } });
}
const closure = (byId, heads) => { const seen = new Set(), stack = [...heads]; while (stack.length) { const id = stack.pop(); if (seen.has(id) || !byId.has(id)) continue; seen.add(id); const e = byId.get(id); for (const x of [...e.of, ...e.seen]) stack.push(x); } return seen; };

/** @param members [{writer, name?}]  @param roots when given, only acks that count are believed. @returns { members:[{writer, state, behindBy?}], upToDate:n, total:n } */
export function status(h, { members = [], roots = null } = {}) {
  const all = core.entries(h); const { real, heads, byId } = headsAndGraph(all);
  const ok = roots ? verifyAccess(h, { roots }).counted : null;
  const out = members.map((m) => {
    const acks = all.filter((e) => e.kind === 'ack' && e.by === m.writer && (!ok || ok.has(e.id)));
    const last = acks.at(-1);
    if (!last) return { ...m, state: real.some((e) => e.by === m.writer) ? 'not confirmed' : 'not heard from' };
    const covered = closure(byId, last.body.heads || []);
    const missing = real.filter((e) => !covered.has(e.id) && e.by !== m.writer).length; // what they could not have seen yet
    const behind = heads.some((id) => !covered.has(id) && byId.get(id).by !== m.writer);
    return behind ? { ...m, state: 'behind', behindBy: missing } : { ...m, state: 'up to date', behindBy: 0 };
  });
  return { members: out, upToDate: out.filter((m) => m.state === 'up to date').length, total: out.length };
}

/** invitation links issued (an invite key holds a valid grant-capability for a prefix writer, whoever issued it) and who redeemed them */
export function invitations(h, { roots = {} } = {}) {
  const { caps } = verifyAccess(h, { roots });
  return caps.filter((c) => c.writer.endsWith('*') && c.rights.includes('grant'))
    .map((c) => { const joined = caps.filter((d) => d.grantedBy === c.subject).map((d) => d.writer); return { pub: c.subject, writer: c.writer, scope: c.scope, until: c.until, state: joined.length ? 'joined' : 'not opened', joined }; });
}

/** the one-line truth for the Status screen */
export async function summary(h, { members = [], carriers = [], roots = null, minReplicas = 2 } = {}) {
  const st = status(h, { members, roots }); const rep = await replication(h, carriers, { minReplicas });
  const safeCopyCount = rep.replicas.perCarrier.filter((n) => n >= rep.total && rep.total > 0).length;
  let headline;
  if (!carriers.length || safeCopyCount === 0) headline = 'Only on this device so far';
  else if (st.total && st.upToDate < st.total) { const n = st.total - st.upToDate; headline = `${n} ${n === 1 ? 'person is' : 'people are'} not up to date`; }
  else headline = 'Everyone is up to date';
  return { headline, members: st.members, safeCopyCount, unreplicated: rep.unreplicated };
}

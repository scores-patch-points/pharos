// members-run — ONE TURN OF THE MEMBERS ON ONE LOG.   node lib/members-run.mjs <log dir> [name] [since]
// A member is a module handed in by the roster (members.mjs) that exports:
//   does                      one line: what it does here
//   kinds                     the entry kinds it answers
//   accepts(entry)?           narrows them
//   react(entry, { P, h, dir, log }) → { wrote: [entries], said } | { quiet: why } | { wait: why }
// What keeps a turn honest and finite:
//   - an entry is answered ONCE by a member: its `member.reply` names it, and says what was written or why there was nothing to say;
//   - a member never answers its own entry, nor anything that descends from an answer of its own (`via` on the reply), so no two can feed each other;
//   - only entries made since the members first joined this log are answered: an old log is not read back over;
//   - `wait` (what it needs is not there yet) is not an answer; left over at the end of the turn it is a `member.gap`.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { MEMBERS } from './members.mjs';
import { chatter } from './chatter.mjs';

const KINDS = { 'member.present': 'SIG·Figure', 'member.reply': 'CON·Figure', 'member.gap': 'NUL·Figure' };
const [dir, log = 'default', since = new Date().toISOString()] = process.argv.slice(2);
process.env.PHAROS_MEMBERS_CHILD = '1';
const lock = path.join(dir, '.members.lock'), again = path.join(dir, '.members.again');

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
function take() {
  for (let i = 0; i < 3; i++) {
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); return true; }
    catch { const pid = Number((() => { try { return fs.readFileSync(lock, 'utf8'); } catch { return ''; } })()); if (pid && alive(pid)) return false; fs.rmSync(lock, { force: true }); }
  }
  return false;
}

async function main() {
  const lib = new URL('./pharos.mjs', import.meta.url);
  let roster = {}, noRoster = null;
  try { roster = JSON.parse(fs.readFileSync(process.env.PHAROS_MEMBERS, 'utf8')); }
  catch (e) { noRoster = `the roster PHAROS_MEMBERS=${process.env.PHAROS_MEMBERS} cannot be read: ${e.message}`; }
  Object.assign(process.env, { PHAROS: dir, PHAROS_LIB: lib.href, PHAROS_HOME: fileURLToPath(new URL('..', import.meta.url)) }, roster.env ?? {});
  const P = await import(lib.href);
  const handle = (writer) => P.open(log, { dir, writer, members: false });
  const mine = handle('pharos-members');
  for (const [kind, cell] of Object.entries(KINDS)) if (!P.hasKind(mine, kind)) P.weave(mine, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${kind}`, body: { name: kind, cell } });
  const put = (h, kind, addr, body, of = []) => P.weaveUnchained(h, { cell: KINDS[kind], kind, addr, body, of });
  const gap = (member, why) => {
    const addr = `gap:${member}:${crypto.createHash('sha256').update(why).digest('hex').slice(0, 16)}`;
    process.stderr.write(`pharos: member_gap: ${member}: ${why}\n`);
    chatter({ level: 'error', where: 'pharos', what: 'member_gap', detail: { member, why } }, { writer: 'pharos-members', ...(process.env.PHAROS_CHATTER ? {} : { dir: path.join(dir, 'chatter') }) });
    if (!P.recent(mine, { kinds: ['member.gap'] }).some((e) => e.addr === addr)) put(mine, 'member.gap', addr, { member, why });
  };

  const loaded = [];
  for (const name of MEMBERS) {
    const at = roster.members?.[name];
    if (noRoster) { gap(name, noRoster); continue; }
    if (!at) { gap(name, 'not handed in: the roster names no module for it'); continue; }
    try {
      const m = await import(pathToFileURL(path.resolve(at)).href);
      if (typeof m.react !== 'function' || !Array.isArray(m.kinds)) throw new Error('it exports no react and kinds');
      loaded.push({ name, m, h: handle(name) });
    } catch (e) { gap(name, `could not be loaded from ${at}: ${String(e?.message ?? e).slice(0, 300)}`); }
  }

  const present = P.recent(mine, { kinds: ['member.present'] });
  const joined = present.reduce((a, e) => (e.body.since < a ? e.body.since : a), since);
  for (const { name, m, h } of loaded) if (!present.some((e) => e.by === name)) put(h, 'member.present', `present:${name}`, { member: name, does: m.does ?? null, answers: m.kinds, since: joined });

  const waiting = new Map(), failed = new Set();
  for (let progressed = true; progressed;) {
    progressed = false;
    for (const { name, m, h } of loaded) {
      const replies = P.recent(h, { kinds: ['member.reply'] });
      const answered = new Set(replies.filter((e) => e.by === name).map((e) => e.body.on));
      const viaOf = new Map(replies.flatMap((r) => (r.body.wrote ?? []).map((id) => [id, r.body.via])));
      const inputs = P.recent(h, { kinds: m.kinds, since: joined }).reverse();
      for (const e of inputs) {
        const via = (e.kind === 'member.reply' ? e.body.via : viaOf.get(e.id)) ?? [];
        const key = `${name}|${e.id}`;
        if (e.by === name || answered.has(e.id) || via.includes(name) || failed.has(key) || (m.accepts && !m.accepts(e))) continue;
        try {
          const out = await m.react(e, { P, h, dir, log });
          if (out?.wait) { waiting.set(key, [name, out.wait]); continue; }
          waiting.delete(key);
          const wrote = (out?.wrote ?? []).map((x) => x.id);
          put(h, 'member.reply', `reply:${name}:${e.id}`, { member: name, on: e.id, onKind: e.kind, from: e.by, wrote, said: out?.said ?? null, quiet: out?.quiet ?? (wrote.length || out?.said ? null : 'nothing to say'), via: [...via, name] }, [e.id, ...wrote]);
          progressed = true;
        } catch (err) { failed.add(key); gap(name, `failed on a ${e.kind} entry: ${String(err?.message ?? err).slice(0, 300)}`); }
      }
    }
  }
  for (const [name, why] of waiting.values()) gap(name, `still waiting: ${why}`);
}

while (dir && fs.existsSync(dir)) {
  if (!take()) { fs.writeFileSync(again, ''); break; }
  try { do { fs.rmSync(again, { force: true }); await main(); } while (fs.existsSync(again)); }
  catch (e) { process.stderr.write(`pharos: members_turn_failed: ${e?.stack ?? e}\n`); chatter({ level: 'error', where: 'pharos', what: 'members_turn_failed', detail: String(e?.message ?? e) }, { writer: 'pharos-members', ...(process.env.PHAROS_CHATTER ? {} : { dir: path.join(dir, 'chatter') }) }); }
  finally { fs.rmSync(lock, { force: true }); }
  if (!fs.existsSync(again)) break;
}

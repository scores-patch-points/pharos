// members.test.mjs — the members are woken by use of a log, answer each other once, and a missing one is said. Stand-in members: pharos holds no real one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as P from '../lib/pharos.mjs';

const LIB = new URL('../lib/pharos.mjs', import.meta.url).href;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'members-'));
// each stand-in answers one kind and writes the next; penelope writes `text` again, which would go round for ever if nothing stopped it
const stand = (dir, name, kind, next) => {
  const f = path.join(dir, `${name}.mjs`);
  fs.writeFileSync(f, `export const kinds = [${JSON.stringify(kind)}];
export async function react(e, { P, h }) {
  if (!P.hasKind(h, ${JSON.stringify(next)})) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:${next}', body: { name: '${next}', cell: 'INS·Figure' } });
  return { wrote: [P.weave(h, { cell: 'INS·Figure', kind: '${next}', addr: '${name}:' + e.id, of: [e.id], body: { n: 1 } })], said: '${name} answered' };
}
`);
  return f;
};

function run(roster, extra = {}) {
  const dir = tmp(), env = { ...process.env, PHAROS_MEMBERS_WAIT: '1', PHAROS_CHATTER: path.join(dir, 'chatter'), ...extra };
  delete env.PHAROS_MEMBERS_CHILD;
  if (roster) { const f = path.join(tmp(), 'roster.json'); fs.writeFileSync(f, JSON.stringify(roster)); env.PHAROS_MEMBERS = f; } else delete env.PHAROS_MEMBERS;
  const tool = `const P = await import(${JSON.stringify(LIB)}); const h = P.open('t', { dir: ${JSON.stringify(dir)}, writer: 'tool' });
P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:text', body: { name: 'text', cell: 'INS·Figure' } });
P.weave(h, { cell: 'INS·Figure', kind: 'text', addr: 't:1', body: { text: 'x' } });`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', tool], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const es = P.entries(P.open('t', { dir, writer: 'look', members: false }));
  return { dir, es, stderr: r.stderr, of: (kind) => es.filter((e) => e.kind === kind) };
}

test('a log in use wakes all four; they answer each other once and the round stops', () => {
  const d = tmp();
  const members = { panini: stand(d, 'panini', 'text', 'a'), khora: stand(d, 'khora', 'a', 'b'), janus: stand(d, 'janus', 'b', 'c'), penelope: stand(d, 'penelope', 'c', 'text') };
  const r = run({ members });
  assert.deepEqual(r.of('member.present').map((e) => e.by).sort(), ['janus', 'khora', 'panini', 'penelope']);
  assert.deepEqual(r.of('member.reply').map((e) => e.body.member), ['panini', 'khora', 'janus', 'penelope']);
  assert.equal(r.of('text').length, 2, "penelope's text is not read again: it descends from an answer of panini's");
  assert.equal(r.of('member.gap').length, 0);
});

test('a member not handed in, or that cannot load, is a gap in the log and the others still answer', () => {
  const d = tmp();
  const r = run({ members: { panini: stand(d, 'panini', 'text', 'a'), khora: path.join(d, 'absent.mjs') } });
  assert.deepEqual(r.of('member.gap').map((e) => e.body.member).sort(), ['janus', 'khora', 'penelope']);
  assert.equal(r.of('member.reply').length, 1);
  assert.match(r.stderr, /member_gap/);
});

test('with no roster it is said, and nothing is added to the log', () => {
  const r = run(null);
  assert.match(r.stderr, /members_not_given/);
  assert.equal(r.of('member.present').length, 0);
});

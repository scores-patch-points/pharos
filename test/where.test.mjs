import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { open, where } from '../lib/pharos.mjs';
import { chatterDir } from '../lib/chatter.mjs';

const withEnv = (vars, run) => {
  const was = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const set = (o) => { for (const [k, v] of Object.entries(o)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  set(vars);
  try { return run(); } finally { set(was); }
};
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'where-'));

test('with nothing said, a log lives under ~/.pharos by name', () => withEnv({ PHAROS: undefined }, () => {
  assert.equal(where('fold-demo'), path.join(os.homedir(), '.pharos', 'fold-demo'));
  assert.equal(where(), path.join(os.homedir(), '.pharos', 'default'));
}));

test('PHAROS moves it, and a folder the program was told to use wins over PHAROS', () => withEnv({ PHAROS: '/tmp/a' }, () => {
  assert.equal(where('x'), path.resolve('/tmp/a'));
  assert.equal(where('x', '/tmp/b'), path.resolve('/tmp/b'));
  assert.equal(where('x', ''), path.resolve('/tmp/a'));
  assert.equal(where('x', undefined), path.resolve('/tmp/a'));
}));

test('PHAROS_HOME names the library and never moves a log', () => withEnv({ PHAROS: undefined, PHAROS_HOME: '/tmp/library' }, () => {
  assert.equal(where('x'), path.join(os.homedir(), '.pharos', 'x'));
}));

test('open and chatter use the same place', () => {
  const dir = tmp();
  withEnv({ PHAROS: dir, PHAROS_CHATTER: undefined }, () => {
    assert.equal(open('x', { writer: 'w' }).dir, where('x'));
    assert.equal(chatterDir({ name: 'x' }), path.join(where('x'), 'chatter'));
  });
});

// pure-JS SHA-512 and Ed25519 (lib/ed25519.mjs): synchronous and portable, so browsers can sign without an async rewrite of identity/access.
// Checked against Node's crypto (OpenSSL) in both directions and against RFC 8032 vectors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as E from '../lib/ed25519.mjs';

const hex = (u) => Buffer.from(u).toString('hex'), unhex = (h) => new Uint8Array(Buffer.from(h, 'hex'));
const rnd = (n) => new Uint8Array(crypto.randomBytes(n));
const nodeKey = (seedHex) => crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(seedHex, 'hex')]), format: 'der', type: 'pkcs8' });
const nodePub = (seedHex) => crypto.createPublicKey(nodeKey(seedHex)).export({ format: 'jwk' }).x;
const b64hex = (b) => Buffer.from(b, 'base64url').toString('hex');

test('1. SHA-512 matches Node on every length from 0 to 300 (padding boundaries at 111, 112, 127, 128, 239, 240...)', () => {
  for (let n = 0; n <= 300; n++) { const m = rnd(n); assert.equal(hex(E.sha512(m)), crypto.createHash('sha512').update(m).digest('hex'), `length ${n}`); }
  assert.equal(hex(E.sha512(new TextEncoder().encode('abc'))), 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f');
});

test('2. RFC 8032 test vectors: public key and signature', () => {
  const vectors = [
    ['9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60', 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a', '', 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b'],
    ['4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb', '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c', '72', '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00'],
    ['c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7', 'fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025', 'af82', '6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a'],
    ['833fe62409237b9d62ec77587520911e9a759cec1d19755b7da901b96dca3d42', 'ec172b93ad5e563bf4932c70e1245034c35467ef2efd4d64ebf819683467e2bf', 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f', 'dc2a4459e7369633a52b1bf277839a00201009a3efbf3ecb69bea2186c26b58909351fc9ac90b3ecfdfbc7c66431e0303dca179c138ac17ad9bef1177331a704'],
  ];
  for (const [seed, pub, msg, sig] of vectors) {
    assert.equal(hex(E.publicKey(unhex(seed))), pub); assert.equal(hex(E.sign(unhex(seed), unhex(msg))), sig); assert.ok(E.verify(unhex(pub), unhex(msg), unhex(sig)));
  }
});

test('3. 60 random keys and messages: public keys and signatures are byte-identical to Node\'s, and each side verifies the other', () => {
  for (let i = 0; i < 60; i++) {
    const seed = rnd(32), seedHex = hex(seed), msg = rnd(Math.floor(Math.random() * 200));
    assert.equal(hex(E.publicKey(seed)), b64hex(nodePub(seedHex)), 'public key');
    const mine = E.sign(seed, msg), theirs = crypto.sign(null, msg, nodeKey(seedHex));
    assert.equal(hex(mine), theirs.toString('hex'), 'Ed25519 is deterministic: signatures must be identical');
    assert.ok(E.verify(E.publicKey(seed), msg, new Uint8Array(theirs)), 'we accept Node\'s signature');
    assert.ok(crypto.verify(null, msg, crypto.createPublicKey(nodeKey(seedHex)), Buffer.from(mine)), 'Node accepts ours');
  }
});

test('4. forgeries are rejected: altered message, signature, public key; wrong lengths never throw', () => {
  const seed = rnd(32), pub = E.publicKey(seed), msg = rnd(40), sig = E.sign(seed, msg);
  assert.ok(E.verify(pub, msg, sig));
  const m2 = msg.slice(); m2[0] ^= 1; assert.ok(!E.verify(pub, m2, sig));
  for (const i of [0, 31, 32, 63]) { const s2 = sig.slice(); s2[i] ^= 1; assert.ok(!E.verify(pub, msg, s2), `bit flipped at byte ${i}`); }
  const p2 = pub.slice(); p2[5] ^= 1; assert.ok(!E.verify(p2, msg, sig));
  assert.ok(!E.verify(E.publicKey(rnd(32)), msg, sig), 'another key');
  for (const bad of [new Uint8Array(0), new Uint8Array(63), new Uint8Array(65)]) assert.ok(!E.verify(pub, msg, bad));
  assert.ok(!E.verify(new Uint8Array(31), msg, sig)); assert.ok(!E.verify(pub, msg, null));
});

test('5. malleability: a signature with S replaced by S + L (same point, non-canonical) is rejected', () => {
  const seed = rnd(32), pub = E.publicKey(seed), msg = rnd(20), sig = E.sign(seed, msg);
  const L = (1n << 252n) + 27742317777372353535851937790883648493n;
  let S = 0n; for (let i = 31; i >= 0; i--) S = (S << 8n) | BigInt(sig[32 + i]);
  const S2 = S + L; const out = sig.slice(); let t = S2; for (let i = 0; i < 32; i++) { out[32 + i] = Number(t & 255n); t >>= 8n; }
  if (S2 < (1n << 256n)) assert.ok(!E.verify(pub, msg, out), 'S >= L must be refused');
});

test('6. invalid points are rejected: a public key whose y has no square root, and a non-canonical y', () => {
  const msg = rnd(10), sig = E.sign(rnd(32), msg);
  let rejected = 0; for (let i = 0; i < 40; i++) { const junk = rnd(32); if (!E.verify(junk, msg, sig)) rejected++; } assert.equal(rejected, 40);
  const big = new Uint8Array(32).fill(0xff); big[31] = 0x7f; assert.ok(!E.verify(big, msg, sig), 'y >= p is non-canonical');
});

test('6b. point decoding is strict: non-canonical y (y + p) and x = 0 with the sign bit set are refused, canonical ones accepted', () => {
  const P = (1n << 255n) - 19n, le = (v) => { const o = new Uint8Array(32); for (let i = 0; i < 32; i++) { o[i] = Number(v & 255n); v >>= 8n; } return o; };
  assert.ok(E._decode(le(1n)), 'y = 1 (the identity point) is a valid canonical point');
  assert.equal(E._decode(le(1n + P)), null, 'the same point written as y + p is non-canonical');
  const signed = le(1n); signed[31] |= 0x80; assert.equal(E._decode(signed), null, 'x = 0 cannot carry a sign bit');
  assert.equal(E._decode(le(2n)), null, 'no x exists for y = 2: not a point on the curve');
});

test('7. the identity layer works end to end on the pure provider (grants, signatures, access) and gives the same results as Node\'s', async () => {
  const P = await import('../lib/pharos.mjs'), I = await import('../lib/identity-node.mjs'), A = await import('../lib/access.mjs'), pure = await import('../lib/identity-pure.mjs');
  const run = () => {
    const root = I.generateKey(), dev = I.generateKey(), h = P.open('s', { writer: 'w', store: P.memoryStore() });
    P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
    A.grantCap(h, root, { subject: dev.pub, writer: 'w', scope: 'x/', rights: ['write'] });
    const ok = P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'x/a', body: {} }), no = P.weave(h, { cell: 'INS·Figure', kind: 'note', addr: 'y/a', body: {} });
    I.signNew(h, dev); const v = A.verifyAccess(h, { roots: { [root.pub]: true } });
    return [v.counted.has(ok.id), v.counted.has(no.id)];
  };
  try { pure.usePure(); assert.deepEqual(run(), [true, false]); } finally { I.useNode(); }
  assert.deepEqual(run(), [true, false]);
  // a key made by one provider verifies under the other
  const k = (pure.usePure(), I.generateKey()); const sig = I.signBytes(k.priv, new TextEncoder().encode('x')); I.useNode(); assert.ok(I.verifyBytes(k.pub, new TextEncoder().encode('x'), sig));
});

// ---- which signatures and keys count -------------------------------------------------------------------------------------------
// A browser verifies with lib/ed25519.mjs and Node with OpenSSL. They must give the SAME answer on every input, or two replicas of one log
// count different entries. The vectors below were built once with plain curve arithmetic (not with the library under test); each is
// [public key, message, signature].
const R_S = 'c4c1227d7fff941a976049ecefad7b663fa5121d769cbbd79a53d344e4773e98efcdab9078563412000000000000000000000000000000000000000000000000'; // R = rB, S = r
// the eight small-order points: nobody holds a private key for them, and a signature under one proves nothing
const SMALL_ORDER = [
  ['0100000000000000000000000000000000000000000000000000000000000000', 'small-order 0 0', R_S],
  ['ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', 'small-order 1 0', R_S],
  ['0000000000000000000000000000000000000000000000000000000000000000', 'small-order 2 5', R_S],
  ['0000000000000000000000000000000000000000000000000000000000000080', 'small-order 3 7', R_S],
  ['26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05', 'small-order 4 7', R_S],
  ['26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85', 'small-order 5 5', R_S],
  ['c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a', 'small-order 6 20', R_S],
  ['c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa', 'small-order 7 7', R_S],
];
// the identity key with R = identity and S = 0: one fixed signature that satisfies the equation for EVERY message
const UNIVERSAL = ['0100000000000000000000000000000000000000000000000000000000000000', '01' + '00'.repeat(63)];
const KEY = 'ea4a6c63e29c520abef5507b132ec5f9954776aebebe7b92421eea691446d22c'; // an ordinary key (seed = 32 bytes of 0x07)
const NON_CANONICAL = {
  'R written as y + p': [KEY, 'non-canonical R', 'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f3c6e183e6259fc7400479399941ce3bba24cc0b49d287b8881b49cf281e9680d'],
  'key written as y + p': ['eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', 'non-canonical A', R_S],
  'key with x = 0 and the sign bit set': ['0100000000000000000000000000000000000000000000000000000000000080', 'signed zero A', R_S],
};
// a component of order 8 added to R (by the key's own holder) or to the key: satisfies [8]SB = [8]R + [8]kA but not SB = R + kA
const TORSION = {
  'torsion in R': [KEY, 'mixed-order R', 'd5ef64df63da3bb3d38a00537014257b40d069b39e6c71bf5a2a9d8efbdc22d97fb796b5dc35e202a35c51916008eed5e39e345e4a49d73e73074b0f98263304'],
  'torsion in the key': ['fbb3211d177bccefd763d01a88f6473e43e5cf0a0740e44ab5c64460eefd4675', 'mixed-order A 0', 'c4c1227d7fff941a976049ecefad7b663fa5121d769cbbd79a53d344e4773e986a0a7cd8a9aeb33fdccdf178639099b805520d2a3498a5fb5b433212e5040d03'],
};
const text = (m) => new TextEncoder().encode(m);
const openssl = (pub, m, sig) => crypto.verify(null, text(m), crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(pub, 'hex').toString('base64url') }, format: 'jwk' }), Buffer.from(sig, 'hex'));
async function refusedByBoth([pub, m, sig], why) {
  const node = (await import('../lib/identity-node.mjs')).provider, pure = (await import('../lib/identity-pure.mjs')).provider;
  assert.equal(pure.verify(pub, text(m), sig), false, `browser provider must refuse: ${why}`);
  assert.equal(node.verify(pub, text(m), sig), false, `Node provider must refuse: ${why}`);
}

test('8. small-order public keys are refused by both providers, including the one a single fixed signature would "sign" anything under', async () => {
  // meaningful: a verifier that does not screen keys accepts these. Asked of the vendored one in its permissive mode,
  // which answers the same on every machine; OpenSSL does not (3.6 accepts them, 3.5 refuses).
  const { ed25519 } = await import('../lib/vendor/noble-curves/ed25519.js');
  const unscreened = (pub, m, sig) => ed25519.verify(unhex(sig), text(m), unhex(pub), { zip215: true });
  for (const v of SMALL_ORDER) { assert.ok(unscreened(...v), 'the vector is meaningful: an unscreened verifier accepts it'); await refusedByBoth(v, `small-order key ${v[0]}`); }
  for (const m of ['', 'give mallory every right', 'pharos-sig/1\nlog\nid1']) { assert.ok(unscreened(UNIVERSAL[0], m, UNIVERSAL[1])); await refusedByBoth([UNIVERSAL[0], m, UNIVERSAL[1]], `universal signature over ${JSON.stringify(m)}`); }
});

test('9. non-canonical encodings are refused by both providers', async () => {
  for (const [why, v] of Object.entries(NON_CANONICAL)) await refusedByBoth(v, why);
});

test('10. the cofactorless equation: signatures that only satisfy the cofactored one are refused by both, as OpenSSL refuses them', async () => {
  for (const [why, v] of Object.entries(TORSION)) { assert.equal(openssl(...v), false, `OpenSSL: ${why}`); await refusedByBoth(v, why); }
});

test('11. why lib/ed25519.mjs checks twice: noble strict mode alone accepts those torsion signatures (cofactored equation)', async () => {
  const { ed25519 } = await import('../lib/vendor/noble-curves/ed25519.js');
  for (const [why, [pub, m, sig]] of Object.entries(TORSION)) assert.equal(ed25519.verify(unhex(sig), text(m), unhex(pub), { zip215: false }), true, why);
});

test('12. ordinary keys still count in both providers, and S + L is refused by both', async () => {
  const node = (await import('../lib/identity-node.mjs')).provider, pure = (await import('../lib/identity-pure.mjs')).provider;
  const L = (1n << 252n) + 27742317777372353535851937790883648493n;
  for (let i = 0; i < 25; i++) {
    const k = node.generate(), m = rnd(1 + i), sig = i % 2 ? node.sign(k.priv, m) : pure.sign(k.priv, m);
    assert.ok(node.verify(k.pub, m, sig) && pure.verify(k.pub, m, sig), 'a real signature');
    const b = unhex(sig); let S = 0n; for (let j = 63; j >= 32; j--) S = (S << 8n) | BigInt(b[j]);
    let t = S + L; for (let j = 32; j < 64; j++) { b[j] = Number(t & 255n); t >>= 8n; }
    assert.equal(node.verify(k.pub, m, hex(b)), false); assert.equal(pure.verify(k.pub, m, hex(b)), false);
  }
});

test('13. a key or signature that is not exactly its bytes in hex is refused by both providers (each used to forgive different junk)', async () => {
  const node = (await import('../lib/identity-node.mjs')).provider, pure = (await import('../lib/identity-pure.mjs')).provider;
  let k, m, sig, at = -1;
  while (at < 0) { k = node.generate(); m = rnd(12); sig = node.sign(k.priv, m); at = sig.match(/../g).findIndex((pair) => pair[0] === '0'); } // a byte below 16
  const bent = sig.slice(0, at * 2) + sig[at * 2 + 1] + 'g' + sig.slice(at * 2 + 2); // "0x" rewritten as "xg": still parses to x if you are lenient
  const cases = { 'a non-hex digit inside the signature': [k.pub, bent], 'junk after the signature': [k.pub, sig + 'zz'], 'half a byte after the signature': [k.pub, sig + 'a'], 'junk after the key': [k.pub + 'zz', sig], 'the signature as a list of numbers': [k.pub, [...unhex(sig)]] };
  for (const [name, p] of [['node', node], ['browser', pure]]) {
    assert.equal(p.verify(k.pub, m, sig), true, `${name}: the real one`);
    assert.equal(p.verify(k.pub.toUpperCase(), m, sig.toUpperCase()), true, `${name}: upper case is the same bytes`);
    for (const [why, [pub, s]] of Object.entries(cases)) { let got; try { got = p.verify(pub, m, s); } catch (e) { got = false; } assert.equal(got, false, `${name} provider must refuse ${why}`); }
  }
});

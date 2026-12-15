// identity-node: Ed25519 for lib/identity.mjs from node:crypto. Keys and signatures are hex strings (32-byte keys, 64-byte signatures).
// What counts must match the browser provider exactly (see lib/ed25519.mjs): OpenSSL alone accepts small-order and non-canonical public keys.
import crypto from 'node:crypto';
import { useCrypto } from './identity.mjs';
import { isHex, strictPublicKey } from './ed25519.mjs';

const b64u = (hex) => Buffer.from(hex, 'hex').toString('base64url');
const hex = (b64) => Buffer.from(b64, 'base64url').toString('hex');
const pubKey = (pub) => crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: b64u(pub) }, format: 'jwk' });
const privKey = (priv, pub) => crypto.createPrivateKey({ key: { kty: 'OKP', crv: 'Ed25519', x: b64u(pub), d: b64u(priv.slice(0, 64)) }, format: 'jwk' });

const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex'); // PKCS#8 prefix for a 32-byte Ed25519 seed
export const provider = {
  fromSeed(seedHex) { const k = crypto.createPrivateKey({ key: Buffer.concat([PKCS8, Buffer.from(seedHex, 'hex')]), format: 'der', type: 'pkcs8' }); const pub = hex(crypto.createPublicKey(k).export({ format: 'jwk' }).x); return { pub, priv: seedHex + pub }; },
  generate() { const k = crypto.generateKeyPairSync('ed25519'); const j = k.privateKey.export({ format: 'jwk' }); return { pub: hex(j.x), priv: hex(j.d) + hex(j.x) }; }, // priv = seed + pub, so sign() needs nothing else
  sign(priv, bytes) { return crypto.sign(null, bytes, privKey(priv, priv.slice(64))).toString('hex'); },
  verify(pub, bytes, sig) { return isHex(pub, 32) && isHex(sig, 64) && strictPublicKey(Buffer.from(pub, 'hex')) && crypto.verify(null, bytes, pubKey(pub), Buffer.from(sig, 'hex')); },
};
useCrypto(provider);
export const useNode = () => useCrypto(provider);
export * from './identity.mjs';

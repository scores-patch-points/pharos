// ground.mjs: WHAT EVERYTHING ELSE IS BUILT UP FROM, LAID ONE ON ANOTHER, AND THE FIRST IS THE UNIVERSAL DECLARATION OF HUMAN RIGHTS (the owner, 2026-12-29).
//   groundOf(P, h) -> { lay(name, bytes, about), open(name), about(name), list, stop }
//   ground.laid { n, name, bytes, plain, about }      one entry for one thing: a text, a reading of it, a count, a belief. `of`: the thing laid before it. Any part may lay; all lay on the one stack.
//   THE FIRST must be the Declaration, letter for letter (FIRST; lib/first/), or it is refused.
//   TAKE OUT ANYTHING LOWER AND WHAT IS ABOVE IT CANNOT BE OPENED. Each thing is locked with a key made from all that lies under it. The key is kept nowhere: it is worked out by going up from the bottom, each time it is asked.
//     So it is not a check that could be cut out of the code: without what is below there is no key. Each entry also names the one before, so changing one changes the name of all above.
//     To take one out, all that was above has to be laid again, on a new log. What is new goes on top; nothing below is changed in place.
//   WHAT IT DOES NOT MEAN. It is no secret: who has all of it can open all of it. It does not make anyone act on the Declaration: that is for whoever judges. Who has the code can build another stack on something else;
//     they cannot pass it off as this one, for every name in it differs.
//   ONLY FOR WHAT IS THE SAME FOR EVERYONE. What someone brings to their own device rests on this and must not be put IN it: they have a right to have it forgotten (Article 12), and here nothing can be forgotten alone.
import { createCipheriv, createHash } from "node:crypto"; import { readFileSync } from "node:fs";
export const KIND = "ground.laid", CELL = "SIG·Ground";
/** the English edition as the library holds it, without the library's own heading; and the root that the library's 516 editions share, which no one language owns (Zenodotus scripts/udhr-core) */
export const FIRST = { name: "udhr", sha256: "2a61695dd4a69e064069281e353edef51e062c3d22b379525e0d0e96207e9e87", edition: "fa8f02cc4a4e45b284aa3fccae3f9c6218b1b2cf9efa22f22a6ffc1121fc723d", charter: "18aa32ed202156bb6132c954091dfb5c", bytes: () => readFileSync(new URL("./first/udhr-eng.txt", import.meta.url)) };
const sha = (b) => createHash("sha256").update(b).digest("hex"), lock = (key, b) => { const c = createCipheriv("aes-256-ctr", key, Buffer.alloc(16)); return Buffer.concat([c.update(b), c.final()]); }, up = (key, name, b) => createHash("sha256").update(key).update(sha(Buffer.from(name))).update(sha(b)).digest();
/** the entries as they lie, first to last; it throws where they do not make one stack */
export function laid(P, h) {
  const all = P.entries(h), gone = P.takenBack(all), K = all.filter((e) => e.kind === KIND), next = new Map(); for (const e of K) { const p = e.of?.[0] ?? "first"; if (next.has(p)) throw new Error(`two things lie on the same one: ${next.get(p).body.name} and ${e.body.name}`); next.set(p, e); }
  const L = []; for (let e = next.get("first"); e; e = next.get(e.id)) { if (e.body.n !== L.length) throw new Error(`out of order at ${e.body.name}`); L.push({ id: e.id, body: e.body, gone: gone.has(e.id) }); }
  if (L.length !== K.length) throw new Error(`${K.length - L.length} things lie on one that is not here`); if (L.length && L[0].body.plain !== FIRST.sha256) throw new Error("the first thing is not the Declaration: refused"); return L;
}
/** it goes up from the first once; where one is missing it stops, and says at which */
export function groundOf(P, h) {
  const list = laid(P, h), at = new Map(); let key = Buffer.alloc(32), stop = null; const add = (e, b) => { at.set(e.body.name, { e, b }); key = up(key, e.body.name, b); };
  for (const e of list) { try { if (e.gone) throw new Error("taken back"); const b = lock(key, P.getBlob(h, e.body.bytes)); if (sha(b) !== e.body.plain) throw new Error("not what was laid"); add(e, b); } catch (x) { stop = `${e.body.name}: ${x.message}`; break; } }
  const find = (name) => { const x = at.get(name); if (!x) throw new Error(stop ? `cannot be opened: something under it is missing (${stop})` : `not laid: ${name}`); return x; };
  return { list, stop, has: (name) => at.has(name), open: (name) => Buffer.from(find(name).b), about: (name) => find(name).e.body.about ?? null,
    /** the same thing under the same name adds nothing; another thing under it is refused */
    lay(name, bytes, about = null) {
      if (stop) throw new Error(`nothing can be laid on top while something under it is missing (${stop})`); const b = Buffer.from(bytes), plain = sha(b), was = at.get(name); if (was) { if (was.e.body.plain === plain) return { id: was.e.id, added: 0 }; throw new Error(`laid already, and not the same: ${name}`); }
      if (!list.length && (name !== FIRST.name || plain !== FIRST.sha256)) throw new Error("nothing is laid before the Declaration: refused"); if (!P.hasKind(h, KIND)) P.weave(h, { cell: "DEF·Figure", kind: "kind", addr: `kind:${KIND}`, body: { name: KIND, cell: CELL } });
      const body = { n: list.length, name, bytes: P.putBlob(h, lock(key, b)), plain, about: list.length ? about : { charter: FIRST.charter, edition: FIRST.edition, ...about } }, e = { id: P.weave(h, { cell: CELL, kind: KIND, addr: `ground:${name}`, body, of: list.length ? [list.at(-1).id] : [] }).id, body, gone: false }; list.push(e); add(e, b); return { id: e.id, added: 1 };
    } };
}

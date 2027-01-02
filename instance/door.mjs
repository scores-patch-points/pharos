// door.mjs — ONE SAYING GOES THROUGH AN INSTANCE'S PARTS, BY THE ONE LOG (owner, 2026-12-23: "through an instance's shared pharos log only"). Nothing here reads, reasons or
// believes, and no part is named or imported: each is a process of its own (tenders.mjs) that reads the one log and writes its own entries to it. Which entry holds the reply,
// the language, the reader's rows and a part's gaps is declared by the part that writes it (its instance.json, `door`). One log for every talk: what one asker said is a
// premise only for that asker.
import fs from "node:fs"; import path from "node:path";
import { RUN, config, holdings, parts } from "./place.mjs"; import { envFor, noted, tendersFor } from "./tenders.mjs"; import { openStanding, standingSteps } from "./standing.mjs";

// A SAYING BY THE LOG ALONE, WITH NO DIRECTOR (owner, 2026-12-25). This door writes what was said as an entry of the instance's own (`instance.saying`, `by_log: true`,
// resting on `instance.record`: what this instance is, which a part reads when she is asked about herself), waits until every stage the parts themselves declared is
// settled, and reads the reply off the log . It names no order: who does what when is in each part's own declaration (its step file, STAGES).
// AN EARLIER TALK (owner, 2026-12-24 and 2026-12-26; instance.config.json `earlierTalk`, on only when it is true). The saying then says `earlier: true`, and `whose`
//   when the door knows; Penelope's stage `earlier` is asked for only of such a saying. IT IS OFF as it ships. Measured once, 2026-12-26, talks drawn by seed from the
//   library in seven languages: in 20 of 137 talks (14.6%) the answering was handed a talk that was not the one (Penelope's to mend, organs/meets.mjs).
//   Also open: a yes/no question that nothing answers still gets the wrong words.
// WHAT A DOING USUALLY HAS, AND WHERE A SAYING ASKS: written by the reader's and janus's own optional stages; NOTHING IN A REPLY READS THEM YET.
// AN OPTIONAL STAGE REFUSED ONCE is named as a gap, once, and not asked for again while this door is open: the saying says so (`not`).
// WHOEVER ASKED IS GONE: the saying names this process (`asker`); if it ends before the saying does, nobody finishes it later.
// WHAT WAS HELD WHEN IT WAS SAID (owner, 2026-12-31): each thing a part says it holds (place.mjs `holdings`) has an entry of its own, `instance.held`, written again only when its state has changed and resting on the one before.
// The saying rests on those that stood as it arrived and names them (`held`), so that what was inferred from it can be looked at again once one of them has moved on.
const KINDS = { "instance.record": "INS·Figure", "instance.saying": "INS·Figure", "instance.held": "INS·Figure" };
/** heldBy(P, h, all, now) → { name: entry id }: what is held as it stands on the log, each state written down once */
export function heldBy(P, h, all, now) {
  const out = {};
  for (const { name, state } of now) { const addr = `held:${name}`, last = all.findLast((e) => e.kind === "instance.held" && e.addr === addr), body = { name, state }; out[name] = (last && P.canonical(last.body) === P.canonical(body) ? last : P.weave(h, { cell: KINDS["instance.held"], kind: "instance.held", addr, body, ...(last ? { of: [last.id] } : {}) })).id; }
  return out;
}
// WHEN A SAYING IS HEARD IS AN OBSERVATION, written on its entry as it arrives, with the machine's offset from UTC (minutes east) and zone: an answer about the time is worked
// from this record and never from the clock at answer time, so the same log gives the same answer.
const observed = (at) => ({ at: at.toISOString(), offset: -at.getTimezoneOffset(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? null });
// THE ASKER'S LOCALE is recorded with the saying too: the device's, when the page or the desk sends it, else this machine's, and marked as which. The reader falls back on it
// for a saying too short to tell, when the talk has none yet; it is a fact on the log, so a replay reads the same.
const localeOf = (sent) => { try { if (sent) return { tag: new Intl.Locale(String(sent)).toString(), from: "device" }; } catch { /* no such tag: not the device's locale */ } return { tag: Intl.DateTimeFormat().resolvedOptions().locale, from: "host" }; };

// WHAT THE PARTS DO BETWEEN SAYINGS (standing.mjs) stands on the instance's own log while a door is open; on another log (`hub`, a test's) only where `standing: true` is said.
/** openElinor({ hub, earlierTalk, standing }) → { hear(text, who, whose, locale), gaps, dir, parts(), close() }. Refuses unless this instance started whole, with every part's saying step (start.mjs stops the start when one lacks it).
 *  `hub`: the folder of the log it talks on (her own, unless a test names another). `now`: when a saying arrives (the machine's clock, unless a test names another). `earlierTalk`: the instance's own setting unless a test names another. */
export async function openDoor({ language = null, can = null, hub = path.join(RUN, "hub"), earlierTalk = config().earlierTalk === true, now = () => new Date(), standing = config().standing !== false && path.resolve(hub) === path.join(RUN, "hub") } = {}) {
  if (!fs.existsSync(path.join(RUN, "instance.json"))) throw new Error("refused: this instance has not started whole (start.mjs)");
  const door = Object.assign({}, ...parts().map((p) => p.door ?? {}));
  if (!door.reply) throw new Error("refused: no repo here declares where a reply is read from");
  const started = JSON.parse(fs.readFileSync(path.join(RUN, "instance.json"), "utf8")), dir = path.join(hub, "talk"), steps = await tendersFor(dir, hub), P = steps.P, stand = standing ? openStanding({ dir: hub, steps: standingSteps(), envFor: (s) => envFor(s, hub), note: noted }) : null;
  const last = (what, sid) => (door[what] ? P.fileEntries(path.join(dir, door[what].log)).entries.findLast((e) => e.kind === door[what].kind && (sid === null || e.body.saying === sid)) ?? null : null);
  const declared = parts().flatMap((p) => p.can ?? []); // what can be asked of her is what her parts say they do (instance.json `can`), unless this door's own keeper says otherwise
  const how = parts().map((p) => p.how).find(Boolean) ?? null; // how a thing is given to her, as the part that keeps the door says it
  const own = { ...(how ? { how } : {}), name: config().name ?? null, id: started.id ?? null, started: started.at ?? null, parts: Object.fromEntries(Object.entries(started.parts ?? {}).filter(([k]) => !k.includes("."))), ...(started.edition ? { edition: started.edition, versions: started.versions } : {}), can: can ?? (declared.length ? declared.map((x) => `- ${x}`).join("\n") : null), language };
  const open = () => { const h = P.open("khora", { dir, writer: "elinor", members: false }); for (const [name, cell] of Object.entries(KINDS)) if (!P.hasKind(h, name)) P.weave(h, { cell: "DEF·Figure", kind: "kind", addr: `kind:${name}`, body: { name, cell } }); return h; };
  const record = (h, all) => { const last = all.findLast((e) => e.kind === "instance.record"); return last && P.canonical(last.body) === P.canonical(own) ? last : P.weave(h, { cell: KINDS["instance.record"], kind: "instance.record", addr: `record:${own.id}`, body: own, ...(last ? { of: [last.id] } : {}) }); };
  { const h = open(); record(h, P.entries(h)); }
  const standsAt = holdings();
  const gaps = [], off = new Set(); let line = Promise.resolve(), read = false;
  /** hear(text, who, whose, locale) → { said: [ { text, act, ... } ], read, gaps, recall? } — one at a time: the log is one. `whose`: the person this talk belongs to, if the door knows; used only where `earlierTalk` is on */
  // A TALK BETWEEN OTHERS (owner, 2026-12-31): `between` { talk, to: [who] } says that this was said to somebody else, in which talk, and to whom. It is what the one who hands it over knows (a direct message names both), never
  // read out of the words. It stands on the saying as `talk` and `to`; the parts listen and nobody replies: `said` is then empty.
  const hear = (text, who = "someone", whose = null, locale = null, between = null) => (line = line.then(() => turn(text, who, whose, locale, between), () => turn(text, who, whose, locale, between)));
  async function turn(...a) { const over = P.speaking?.(hub); try { return await taken(...a); } finally { over?.(); } } // what is learnt between sayings gives way to this
  async function taken(text, who, whose, sent, between) {
    if (between && !(typeof between.talk === "string" && between.talk && Array.isArray(between.to ?? []))) throw new Error("refused: a saying between others names its talk, and whom it was said to as a list");
    await steps.ready();
    const clock = observed(now()), h = open(), all = P.entries(h), source = `asker:${who}`, held = heldBy(P, h, all, standsAt());
    const s = P.weave(h, { cell: KINDS["instance.saying"], kind: "instance.saying", addr: `saying:${source}:${all.filter((e) => !e.kind.startsWith("step.")).length}`, of: [record(h, all).id, ...Object.values(held)],
      body: { source, who, text, language, clock, locale: localeOf(sent), by_log: true, asker: process.pid, ...(Object.keys(held).length ? { held } : {}), ...(between ? { talk: between.talk, to: between.to ?? [] } : {}), ...(off.size ? { not: [...off].sort() } : {}), ...(earlierTalk ? { earlier: true } : {}), ...(earlierTalk && whose !== null ? { whose } : {}) } });
    const { stages, refused } = await steps.settle(h, s);
    // what a part's instruments could not do, as it wrote it
    if (!read) { read = true; gaps.push(...(last("gaps", null)?.body.gaps ?? [])); }
    for (const x of stages) if (x.optional && x.state === "refused") { const g = `${x.optional} ${`${x.part} refused "${x.stage}": ${refused(x)}`.slice(0, 200)}`; if (!gaps.some((y) => y.startsWith(x.optional))) gaps.push(g); for (const y of stages) if (y.optional === x.optional) off.add(`${y.part}.${y.stage}`); }
    const said = last("reply", s.id); if (!said) throw new Error("no reply: every stage is settled and there is none on the log");
    // A TEXT FOUND INSIDE THE SAYING (a part declares where it writes one: `door.inside`) is said to them all as a saying of its own, once, so that it can be asked about. It says which saying it was in, rests on the entry that
    // found it (how, and how sure), and what is made of it stands inside the reply, apart from what was said openly
    let within = null; const inner = last("inside", s.id); if (inner?.body.text) { const { language: _, ...b } = s.body, t = P.weave(h, { cell: KINDS["instance.saying"], kind: "instance.saying", addr: `inside:${s.id}`, of: [s.id, inner.id], body: { ...b, language: inner.body.language ?? language, text: inner.body.text, inside: s.id } }); try { await steps.settle(h, t); const r = last("reply", t.id); if (r) within = { language: last("language", t.id)?.body.language ?? null, text: inner.body.text, said: r.body.said, read: r.body.read, gaps: r.body.gaps }; } catch (e) { gaps.push(`what was found inside could not be taken up: ${e.message}`.slice(0, 200)); } }
    const tongue = language ?? within?.language ?? last("language", s.id)?.body.language ?? null; // as given, else as the reader told it: of what was found inside, whose cover may look like another tongue
    // what she said is the entry as it stands; which language it was in rides beside it, for the frame (words), and is on the log already
    // the rows of what was said, from the one reader, by the log: the door asks what a saying is without a reader of its own. A reader that gives none leaves the door to read for itself
    const e = last("rows", s.id), rows = e ? JSON.parse(P.getBlob(h, e.body.rows).toString("utf8")) : null;
    const heard = Object.defineProperty({ said: said.body.said, read: said.body.read, gaps: said.body.gaps, ...(said.body.recall ? { recall: said.body.recall } : {}), ...(within ? { inside: within } : {}) }, "language", { value: tongue }); if (rows) Object.defineProperty(heard, "rows", { value: rows }); if (rows && typeof e.body.typed === "string") Object.defineProperty(heard, "meant", { value: e.body.text }); /* the rows are of these words, which the saying was taken for; what was typed stays on the log */ /* beside what was heard, not part of it */ return heard;
  }
  return { hear, gaps, dir, parts: steps.pids, /* the steps between sayings: which run now, and whether they have anything left to do (within ms) */ standing: () => stand?.running() ?? {}, settled: (ms = 0) => stand?.wait(ms) ?? Promise.resolve(true), close: () => { stand?.close(); steps.close(); } };
}


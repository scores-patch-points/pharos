// read-edges.mjs — relations from the CODEC's rows (EOT marks), never surface spans.
// nsubj/obj/obl from the dependency tree; proper-name surfaces; pronouns resolve to
// the prior subject; kind predicates drop their determiners to the head noun.
const NP_DEPS = new Set(["compound", "flat", "name", "amod", "det", "nummod", "fixed", "appos"]);
const subtree = (rows, headId) => {
  const ids = new Set([headId]); let ch = true;
  while (ch) { ch = false; for (const r of rows) if (ids.has(r.head) && !ids.has(r.id) && NP_DEPS.has(r.deprel)) { ids.add(r.id); ch = true; } }
  return ids;
};
export const np = (rows, headId) => {
  const ids = subtree(rows, headId);
  const toks = rows.filter((r) => ids.has(r.id)).sort((a, b) => a.id - b.id);
  const propns = toks.filter((r) => r.upos === "PROPN");
  if (propns.length) return propns.map((r) => r.form).join(" ");          // "Jane Eyre", "Currer Bell"
  return rows.find((r) => r.id === headId)?.form ?? "";                   // kind: the head noun ("novelist")
};
const hasPropn = (rows, headId) => { const ids = subtree(rows, headId); return rows.some((r) => ids.has(r.id) && r.upos === "PROPN"); };

export function edgesFromRead(w) {
  const out = []; let prevSubj = null;
  for (const p of (w.parse ?? [])) {
    const rows = p.rows ?? []; if (!rows.length) continue;
    const root = rows.find((r) => r.deprel === "root"); if (!root) continue;
    const kids = (id) => rows.filter((r) => r.head === id);
    const kid = (deps) => kids(root.id).find((r) => deps.includes(r.deprel)) ?? null;

    const subjRow = kid(["nsubj", "nsubj:pass"]);
    let subjFace = subjRow ? np(rows, subjRow.id) : null;
    if (subjRow && /PRON/.test(subjRow.upos) && prevSubj) subjFace = prevSubj;   // "She" -> Charlotte Brontë

    let verb, objFace = null, prep = null;
    if (/VERB/.test(root.upos) && !/AUX/.test(root.upos)) {
      verb = root.lemma;
      const direct = kids(root.id).filter((r) => ["obj", "iobj", "xcomp", "ccomp"].includes(r.deprel));
      const obls = kids(root.id).filter((r) => r.deprel === "obl");
      const pool = direct.length ? direct : obls;
      const objRow = pool.find((r) => hasPropn(rows, r.id)) ?? pool[0] ?? null;
      if (objRow) {
        objFace = np(rows, objRow.id);
        if (!direct.length) { const pc = kids(objRow.id).find((r) => r.deprel === "case"); if (pc) prep = pc.lemma; }
      }
    } else { verb = "be"; objFace = np(rows, root.id); }   // copular: "Charlotte ... was an English novelist" -> novelist

    if (subjFace && objFace && subjFace.toLowerCase() !== objFace.toLowerCase()) {
      out.push({ s: subjFace.toLowerCase(), rel: (verb + (prep ? "_" + prep : "")).toLowerCase(), o: objFace.toLowerCase() });
    }
    if (subjFace) prevSubj = subjFace;
  }
  return out;
}
export default { edgesFromRead };

// ── richer facts: verbal + nominal (possessive) + temporal attributes ──────────
// Still the codec's rows. A fact is { s, rel, o, type } where type is
// relation | attribute | time. Values are kept as normalized surfaces.
const YEAR = /^(1[0-9]{3}|20[0-9]{2})$/;

export function factsFromRead(w) {
  const facts = []; let prevSubj = null;
  for (const p of (w.parse ?? [])) {
    const rows = p.rows ?? []; if (!rows.length) continue;
    const root = rows.find((r) => r.deprel === "root"); if (!root) continue;
    const kids = (id) => rows.filter((r) => r.head === id);
    const kid = (deps) => kids(root.id).find((r) => deps.includes(r.deprel)) ?? null;
    const resolve = (row) => (/PRON/.test(row.upos) && prevSubj) ? prevSubj : np(rows, row.id);
    const subjRow = kid(["nsubj", "nsubj:pass"]);
    const subjFace = subjRow ? resolve(subjRow) : null;

    // verbal relation
    if (/VERB/.test(root.upos) && !/AUX/.test(root.upos)) {
      const verb = root.lemma;
      const direct = kids(root.id).filter((r) => ["obj", "iobj", "xcomp", "ccomp"].includes(r.deprel));
      const obls = kids(root.id).filter((r) => r.deprel === "obl");
      const pool = direct.length ? direct : obls;
      const objRow = pool.find((r) => hasPropn(rows, r.id)) ?? pool[0] ?? null;
      if (objRow && subjFace) {
        let prep = null; if (!direct.length) { const pc = kids(objRow.id).find((r) => r.deprel === "case"); if (pc) prep = pc.lemma; }
        const o = np(rows, objRow.id);
        if (o && o.toLowerCase() !== subjFace.toLowerCase()) facts.push({ s: subjFace.toLowerCase(), rel: (verb + (prep ? "_" + prep : "")).toLowerCase(), o: o.toLowerCase(), type: "relation", family: relationFamily(verb + (prep ? "_" + prep : "")) });
      }
    } else if (subjFace) {
      const o = np(rows, root.id);
      if (o && o.toLowerCase() !== subjFace.toLowerCase()) facts.push({ s: subjFace.toLowerCase(), rel: "be", o: o.toLowerCase(), type: "relation", family: "kind" });
    }

    // nominal: possessive ("her/Charlotte's novel X" -> (possessor, have_<headNoun>, X))
    for (const r of rows) {
      if (!(r.deprel === "nmod:poss" || r.deprel === "poss")) continue;
      const poss = resolve(r);
      const headRow = rows.find((x) => x.id === r.head);
      if (!poss || !headRow) continue;
      const possessed = np(rows, headRow.id);   // the full possessed NP ("Jane Eyre")
      const inSub = rows.filter((x) => subtree(rows, headRow.id).has(x.id));
      const relNoun = (inSub.find((x) => x.upos === "NOUN") ?? headRow).lemma;   // "novel", not "Eyre"
      if (possessed && possessed.toLowerCase() !== poss.toLowerCase()) facts.push({ s: poss.toLowerCase(), rel: "have_" + relNoun.toLowerCase(), o: possessed.toLowerCase(), type: "relation", family: relationFamily("have_" + relNoun.toLowerCase()) });
    }

    // temporal attribute: a year attached in the clause -> (subject, in, YYYY)
    for (const r of rows) if (YEAR.test(r.form) && subjFace) facts.push({ s: subjFace.toLowerCase(), rel: "in", o: r.form, type: "time", family: "date" });
    if (subjFace) prevSubj = subjFace;
  }
  const seen = new Set();
  return facts.filter((f) => { const k = f.s + "|" + f.rel + "|" + f.o; if (seen.has(k)) return false; seen.add(k); return true; });
}

// ── relation families: collapse surface labels to a small ontology so a question's
//    verb ("wrote") matches the fact however it was phrased ("have_novel", "authored").
const FAMILIES = [
  [/^(write|wrote|written|writing|author|authored|compose|composed|pen|penned|script)/, "author_of"],
  [/^(publish|published|print|issued|release|pseudonym|alias|aka|pen.?name|nickname)/, "alias_of"],
  [/^(be|is|was|were|am|become|became)/, "kind"],
  [/^(locate|located|situated|based|live|lived|reside|resides)/, "located_in"],
];
const WORK_NOUN = /^(novel|book|work|poem|play|story|essay|song|film|tale|volume|text)/;
export function relationFamily(rel) {
  const r = String(rel ?? "").toLowerCase();
  if (r === "in" || /^in_/.test(r) || /^date/.test(r)) return "date";
  if (/^have_/.test(r)) return WORK_NOUN.test(r.slice(5)) ? "author_of" : "has";
  for (const [re, fam] of FAMILIES) if (re.test(r)) return fam;
  return r; // unknown relation: its own family
}

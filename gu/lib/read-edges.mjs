// read-edges.mjs — relations from the CODEC's rows (EOT marks), never surface spans.
// nsubj/obj/obl from the dependency tree; proper-name surfaces; pronouns resolve to
// the prior subject; kind predicates drop their determiners to the head noun.
const NP_DEPS = new Set(["compound", "flat", "name", "amod", "det", "nummod", "fixed", "appos"]);
const subtree = (rows, headId) => {
  const ids = new Set([headId]); let ch = true;
  while (ch) { ch = false; for (const r of rows) if (ids.has(r.head) && !ids.has(r.id) && NP_DEPS.has(r.deprel)) { ids.add(r.id); ch = true; } }
  return ids;
};
const np = (rows, headId) => {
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

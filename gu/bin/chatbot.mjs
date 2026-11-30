#!/usr/bin/env node
// chatbot.mjs — a local chat that ANSWERS AND SHOWS ITS WORK. One session per conversation
// (history preserved): each message is a turn (sentences -> turns): resilient search -> read ->
// janus facts -> penelope candidates -> verify (scoped falsification) -> verdict. All work is shown.
//   node gu/bin/chatbot.mjs [--port 7420] [--dir ~/.pharos/chat]
import http from 'node:http'; import path from 'node:path'; import os from 'node:os';
import { openSession } from '../lib/session.mjs';

const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1] ?? null; };
const PORT = Number(flag('--port') ?? 7420);
const DIR = flag('--dir') ?? path.join(os.homedir(), '.pharos', 'chat');
const sessions = new Map();

async function turn(id, text) {
  let conv = sessions.get(id);
  if (!conv) { conv = { s: await openSession({ dir: DIR, writer: 'chat', minSupport: 1 }), work: [] }; sessions.set(id, conv); }
  const { s } = conv;
  const sentences = String(text).split(/(?<=[.?!;])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  const parts = sentences.length ? sentences : [String(text)];
  for (const part of parts) {
    const r = await Promise.race([s.clue(part), new Promise((res) => setTimeout(() => res({ turn: -1, pages: [], facts: [], timeout: true }), 45000))]);
    if (r.timeout) { conv.work.push({ turn: conv.work.length + 1, text: part, sources: [], facts: [], timeout: true }); continue; }
    conv.work.push({
      turn: r.turn, text: part,
      sources: r.pages.slice(0, 4).map((p) => ({ title: p.title, url: p.url, source: p.source, excerpt: String(p.text).replace(/\s+/g, ' ').slice(0, 320) })),
      facts: r.facts.slice(0, 24),
    });
  }
  const falsified = await s.verify().catch(() => []);
  const v = s.verdict();
  return { answer: v.answer, verdict: { ...v }, claim: claimOf(s, v), work: conv.work, attempts: falsified };
}
function claimOf(s, v) {
  const c = s.candidates().find((x) => x.exemplar) || null;
  return c ? { name: c.name, ...c.exemplar, support: c.turns?.size ?? c.support ?? null } : null;
}
const html = `<!doctype html><meta charset=utf-8><title>The Fold — chat</title>
<style>
 body{font:15px/1.5 ui-sans-serif,system-ui;max-width:820px;margin:0 auto;padding:16px;background:#0d1117;color:#e6edf3}
 h1{font-size:15px;color:#8b949e;font-weight:600;margin:0 0 12px}
 .msg{margin:10px 0;padding:10px 12px;border-radius:10px;white-space:pre-wrap}
 .u{background:#1f6feb22;border:1px solid #1f6feb55;margin-left:20%}
 .a{background:#161b22;border:1px solid #30363d}
 .ans{font-weight:600;color:#7ee787}
 .none{color:#d29922}
 details{margin-top:8px;font-size:13px;color:#9da7b3}
 summary{cursor:pointer;color:#8b949e}
 .src,.fact,.cand{border-left:2px solid #30363d;padding-left:8px;margin:4px 0}
 .k{color:#58a6ff}.r{color:#d29922}.x{color:#f85149}.ok{color:#7ee787}
 form{display:flex;gap:8px;margin-top:16px;position:sticky;bottom:0;background:#0d1117;padding-top:8px}
 input{flex:1;padding:10px;border-radius:8px;border:1px solid #30363d;background:#161b22;color:#e6edf3}
 button{padding:10px 14px;border-radius:8px;border:1px solid #30363d;background:#238636;color:#fff;cursor:pointer}
</style>
<h1>The Fold · answers include their work · coherent_only (not correspondence)</h1>
<div id=log></div>
<form id=f><input id=q placeholder="Ask, or paste a riddle / a clue…" autocomplete=off><button>Send</button></form>
<script>
const id = 'c' + Math.random().toString(36).slice(2);
const log = document.getElementById('log');
function el(t,c,h){const e=document.createElement(t);if(c)e.className=c;if(h!=null)e.innerHTML=h;return e;}
function esc(s){return String(s??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));}
function render(d){
  const a=el('div','msg a');
  a.appendChild(el('div', d.answer? 'ans':'none', d.answer? 'Answer: '+esc(d.answer) : 'No answer yet — ' + esc(d.verdict.why)));
  if(d.claim && d.claim.s) a.appendChild(el('div','', '<span class=k>claim</span> '+esc(d.claim.s)+' —'+esc(d.claim.rel)+'→ '+esc(d.claim.o)));
  const det=el('details'); det.appendChild(el('summary',null,'show work ('+d.work.length+' turn(s), '+d.verdict.ranked.length+' candidate(s))'));
  for(const w of d.work){
    const box=el('div','src'); box.appendChild(el('div',null,'<span class=k>turn '+w.turn+'</span> — “'+esc(w.text.slice(0,90))+'”'));
    for(const s of w.sources) box.appendChild(el('div',null,'↳ <a href="'+esc(s.url)+'" target=_blank style=color:#58a6ff>'+esc(s.title)+'</a> <span class=k>['+esc(s.source)+']</span><br><span style=color:#6e7681>'+esc(s.excerpt)+'…</span>'));
    if(!w.sources.length) box.appendChild(el('div','x','(no sources retrieved)'));
    for(const f of w.facts) box.appendChild(el('div','fact',esc(f.s)+' <span class=r>—'+esc(f.rel)+'→</span> '+esc(f.o)));
    det.appendChild(box);
  }
  const cands=el('div','cand','<span class=k>candidates</span> '+d.verdict.ranked.slice(0,10).map(c=>esc(c.name)+'('+c.support+(c.refuted?'✗':'')+')').join(', '));
  det.appendChild(cands);
  for(const t of d.attempts) det.appendChild(el('div','fact', (t.refuted?'✗ REFUTED ':'✓ unfalsified ')+esc(t.name)+' — '+esc(t.why)));
  det.appendChild(el('div',null,'<span class=k>verdict</span> coherent_only='+d.verdict.coherent_only+', minSupport='+d.verdict.minSupport));
  a.appendChild(det); log.appendChild(a); a.scrollIntoView({behavior:'smooth'});
}
document.getElementById('f').onsubmit = async (e)=>{
  e.preventDefault(); const q=document.getElementById('q'); const text=q.value.trim(); if(!text) return; q.value='';
  log.appendChild(el('div','msg u', esc(text)));
  const a=el('div','msg a', '<span style=color:#8b949e>thinking… (search → read → facts → candidates → falsify)</span>'); log.appendChild(a); a.scrollIntoView({behavior:'smooth'});
  try{ const r=await fetch('/turn',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id,text})}); const d=await r.json(); log.removeChild(a); render(d); }
  catch(err){ a.innerHTML='<span class=x>error: '+esc(err.message)+'</span>'; }
};
</script>`;

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/?'))) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(html); }
    if (req.method === 'POST' && req.url === '/turn') {
      let body = ''; for await (const c of req) body += c;
      const { id = 'anon', text = '' } = JSON.parse(body || '{}');
      const d = await turn(id, text);
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(d));
    }
    res.writeHead(404); res.end('not found');
  } catch (e) { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: e.message })); }
});
server.listen(PORT, '127.0.0.1', () => console.log(`chatbot on http://127.0.0.1:${PORT}  (log dir ${DIR})`));

#!/usr/bin/env python3
# cut-core-texts.py <plan.json> <out.json>: WHERE EACH PLACE OF A CORE TEXT STANDS IN EACH OF ITS EDITIONS (lib/first/core-texts.json; lib/core-texts.mjs opens it).
# An edition is cut by how its page is laid out, never by a word of any language: a run of openings 1, 2, 3 … in whatever numerals the edition uses, the lettered items beneath each, and nothing else.
# What cannot be placed is left out and counted, never guessed: a gap in the run drops the place before it too, whose end is then unknown, and a place whose length is far from what the
# others lead one to expect is dropped. A text that numbers nothing is cut by the first and last words of each place, given in the plan and found once and only once.
# Where a file has set letters apart from what they open, the place is cut in a copy laid out as printed (`laid`) and each of its lines found again in the file (carry).
# Lines that stand on every page (three times or more, page numbers aside) are cut out of the middle of a place. Positions count characters (code points), and are checked by whoever opens them.
import sys, re, json, hashlib, unicodedata as U, os, statistics as st
BIDI = '\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069\ufeff'
def num(s):
    if all(U.category(c) == 'Nd' for c in s): return int(''.join(str(U.decimal(c)) for c in s))
    v = cur = 0
    for c in s:
        n = U.numeric(c, None)
        if n is None or n > 10: return None
        if n == 10: v += (cur or 1) * 10; cur = 0
        else: cur = int(n)
    return v + cur
def lines(t, a=0, b=None):
    p, out = a, []
    for l in t[a:b].split('\n'): out.append((p, l)); p += len(l) + 1
    return out
EDGE = ' \t\xa0\f' + BIDI
def lead(l): return len(l) - len(l.lstrip(EDGE))
def run(L, N, whole=False):
    """the longest run upward of 1..N in the order of the page, neighbours one apart wherever that can be (`whole`: always); of equals, the one that takes up most of the page"""
    L = [x for x in L if x[0] is not None and 1 <= x[0] <= N]; best = [None] * len(L)
    for i, (n, *_ ) in enumerate(L):
        b = ((1, 0, 0), None)
        for j in range(i):
            if (L[j][0] == n - 1 if whole else L[j][0] < n) and best[j]:
                s = best[j][0]; c = ((s[0] + 1, s[1] + (L[j][0] == n - 1), s[2] + min(L[i][1] - L[j][1], 4000)), j)
                if c[0] > b[0]: b = c
        best[i] = b
    if not L: return []
    i = max(range(len(L)), key=lambda k: best[k][0]); out = []
    while i is not None: out.append(L[i]); i = best[i][1]
    return out[::-1]
def openings(t, how, a=0, b=None):
    out = []
    for p, l in lines(t, a, b):
        k = lead(l); s = l[k:]
        if how == 'number':
            m = re.match(r'[(\[.]?\s*[%s]*\s*(\d{1,2})(?!\d)[\s.\-–)\]、:։।،·%s]*' % (BIDI, BIDI), s)
            if m and (len(s) > m.end() or not s[m.end(1):].strip(EDGE + '.')): out.append((num(m.group(1)), p, p + k + m.end()))
        else:
            z = s.strip(EDGE)
            if not z or len(z) > how: continue
            r = re.findall(r'\d+', z) or re.findall('[一二三四五六七八九十]+', z)
            if len(r) == 1: out.append((num(r[0]), p, p + len(l)))
    return out
def letters(t, a, b):
    out = []
    for p, l in lines(t, a, b):
        m = re.match(r'[%s]*[(\[.]?\s*[%s]*([^\W\d_][^\W\d_]?)[%s]*\s*[.)\]։\-–][.\s%s]*' % (EDGE, BIDI, BIDI, BIDI), l)
        if m: out.append((m.group(1).casefold(), p, p + m.end()))
    return out
def furniture(t):
    n = {}; key = lambda l: re.sub(r'[\d\W]+', '', l)
    for _, l in lines(t):
        if key(l): n[key(l)] = n.get(key(l), 0) + 1
    return lambda l: (not key(l) and len(l.strip(EDGE)) < 8 and any(c.isdigit() for c in l)) or (n.get(key(l), 0) >= 3 and len(key(l)) > 3)
END = lambda s: bool(s) and (U.category(s[-1]) in ('Po', 'Pe', 'Pf'))
def spans(t, a, b, page):
    """the pieces of a place: page lines out, a heading left hanging at its end out, and white space at the ends"""
    blocks, cur = [], []
    for p, l in lines(t, a, b):
        if page(l) and p != a: continue
        if l.strip(EDGE): cur.append((p, l))
        elif cur: blocks.append(cur); cur = []
    if cur: blocks.append(cur)
    while len(blocks) > 1 and len(blocks[-1]) <= 3 and not END(blocks[-1][-1][1].strip(EDGE)): blocks.pop()
    out = []
    for p, l in (x for k in blocks for x in k):
        i = p + lead(l); j = p + len(l.rstrip(EDGE))
        if out and not t[out[-1][1]:i].strip(EDGE + '\n'): out[-1][1] = j
        else: out.append([i, j])
    return out
def lay(t, plan):
    page = furniture(t); out = {}
    def places(R, end, name):
        for i, (n, p, q) in enumerate(R):
            nxt = R[i + 1] if i + 1 < len(R) else None
            if nxt and nxt[0] != n + 1: continue
            yield n, name(n), q, (nxt[1] if nxt else end)
    if plan['cut'] == 'principles':      # 1 … 16, each with so many lettered items under it
        R = run(openings(t, 'number'), plan['n']); ks = plan['items']
        P = {n: (a, b) for n, _, a, b in places(R, len(t), str)}; got = {n: letters(t, a, b) for n, (a, b) in P.items()}
        order = [st.mode(x) if (x := [g[j][0] for n, g in got.items() if len(g) == ks[n - 1] and j < len(g)]) else None for j in range(max(ks))]
        for n, (a, b) in P.items():
            g, k, pick, i = got[n], ks[n - 1], [], 0
            for want in order[:k]:
                while i < len(g) and g[i][0] != want: i += 1
                if i < len(g): pick.append(g[i]); i += 1
            if len(pick) != k and len(g) == k: pick = g
            if len(pick) != k: out[str(n)] = spans(t, a, b, page) if not g else spans(t, a, g[0][1], page); continue
            tail = next((x[1] for x in g if x[1] > pick[-1][1]), b); stop = re.search(r'\n[%s]*\n' % EDGE, t[pick[-1][2] + 40:tail]); tail = pick[-1][2] + 40 + stop.start() if stop else tail
            out[str(n)] = spans(t, a, pick[0][1], page)
            for j, x in enumerate(pick): out[f'{n}.{"abcdefgh"[j]}'] = spans(t, x[2], pick[j + 1][1] if j + 1 < k else tail, page)
    elif plan['cut'] in ('articles', 'paragraphs'):   # headings that hold a number, or numbered paragraphs; numbered paragraphs within an article are places of their own
        O = openings(t, 'number' if plan['cut'] == 'paragraphs' else plan.get('heading', 24)); R = run(O, plan['n']); end = len(t); bare = lambda x: not re.search(r'[^\W\d_]', t[x[1]:x[2]])
        if plan['cut'] == 'articles' and any(map(bare, R)) and sum(map(bare, R)) * 2 < len(R): R = run([x for x in O if not bare(x)], plan['n'])   # a page's own number is no heading, where headings have a word beside theirs
        if R and R[-1][0] == plan['n']:
            z = plan.get('last', 1200); stop = [m.start() for m in re.finditer(r'\n[%s]*\n' % EDGE, t[R[-1][2]:R[-1][2] + z])]; stop = [s for s in stop if len(t[R[-1][2]:R[-1][2] + s].strip(EDGE + '\n')) > 40]; end = R[-1][2] + (stop[0] if stop else z) if R[-1][2] + z < len(t) else len(t)
        for n, name, a, b in places(R, end, str):
            S = run(openings(t, 'number', a, b), 12, whole=True) if plan['cut'] == 'articles' else []
            if len(S) > 1 and S[0][0] == 1 and S[0][1] - a < 30:
                for m, sub, c, d in places(S, b, lambda m: f'{n}.{m}'): out[sub] = spans(t, c, d, page)
            else: out[name] = spans(t, a, b, page)
    elif plan['cut'] == 'codes':      # each place opens with its own sign on a line, the same in every edition
        L = lines(t); at = {}
        for i, (p, l) in enumerate(L):
            z = l.strip(EDGE); c = next((c for c in plan['codes'] if z == c or z.startswith(c + ' ')), None)
            if c and c not in at: at[c] = (p + lead(l) + len(c), i)
        first = sorted(x[0] for x in at.values())
        for c, (p, i) in at.items():
            nxt = min([x - 2 for x in first if x > p], default=len(t)); sp = spans(t, p, nxt, page); stop = re.search(r'\n[%s]*\n' % EDGE, t[p + 90:nxt])
            sp = spans(t, p, p + 90 + stop.start() if stop else nxt, page) or sp
            head = t.find('\n', sp[0][0]) if sp else -1; out[c] = [x for x in ([max(a, head + 1), b] for a, b in sp) if x[1] - x[0] > 2] or sp   # the first line is the place's name
    elif plan['cut'] == 'words':
        flat, at = [], []
        for i, c in enumerate(t):
            if c == '\u00ad' or c in BIDI: continue
            if c.isspace():
                if flat and flat[-1] != ' ': flat.append(' '); at.append(i)
            else: flat.append(c); at.append(i)
        F = ''.join(flat)
        for name, (first, last) in plan['places'].items():
            if F.count(first) != 1: raise SystemExit(f'{name}: "{first}" stands {F.count(first)} times')
            i = F.index(first); j = F.find(last, i)
            if j < 0 or j - i > 2500: raise SystemExit(f'{name}: "{last}" does not follow')
            out[name] = spans(t, at[i], at[j + len(last) - 1] + 1, page)
    if plan.get('also'): out.update(lay(t, {'cut': 'words', 'places': plan['also']}))   # a place whose number the page's letters lost, given by its words
    return {k: v for k, v in out.items() if v}
def carry(P, u, t):
    """a page whose letters the file set apart from their items is cut in a copy laid out as printed, and each line of a place is found again in the file itself: the same letters, once and only once"""
    pack = lambda x: ([(i, c) for i, c in enumerate(x) if not c.isspace()]); T = pack(t); S = ''.join(c for _, c in T); out = {}
    for k, sp in P.items():
        got = []
        for a, b in sp:
            for p, l in lines(u, a, b):
                z = ''.join(l.split())
                if not z: continue
                if S.count(z) != 1: got = None; break
                i = S.index(z); got.append([T[i][0], T[i + len(z) - 1][0] + 1])
            if got is None: break
        if got: out[k] = got
    return out
size = lambda sp: sum(b - a for a, b in sp)
def main(planf, outf):
    plan = json.load(open(planf, encoding='utf8')); out = []
    for T in plan['texts']:
        E = []
        for e in T['editions']:
            b = open(os.path.join(plan['folders'][e['folder']], e['file']), 'rb').read(); t = b.decode('utf8'); how = e.get('how', {}); u = open(os.path.join(plan['folders']['texts'], how['laid']), encoding='utf8').read() if 'laid' in how else None; P = carry(lay(u, {**T, **how}), u, t) if u else lay(t, {**T, **how}); E.append({**e, 'sha256': hashlib.sha256(b).hexdigest(), 'P': P})
        base = E[0]['P']
        for e in E:   # a place far longer or shorter than the English leads one to expect, by this edition's own middle ratio, is not the place it seems
            r = {k: size(v) / size(base[k]) for k, v in e['P'].items() if k in base and size(base[k])}; mid = st.median(r.values()) if r else 1
            off = [k for k, x in r.items() if not 0.4 < x / mid < 2.5] + [k for k in e['P'] if k not in base]
            e['P'] = {k: v for k, v in e['P'].items() if k not in off}; print(f"{T['id']:20} {e['language']} {len(e['P']):4} of {len(base)}  {'dropped ' + ' '.join(off) if off else ''}")
        out.append({k: v for k, v in T.items() if k not in ('cut', 'n', 'items', 'places', 'heading', 'last', 'codes', 'editions')} | {'editions': [{**{k: v for k, v in e.items() if k not in ('P', 'how')}, 'places': e['P']} for e in E]})
    json.dump({'texts': out}, open(outf, 'w', encoding='utf8'), ensure_ascii=False)
if __name__ == '__main__': main(*sys.argv[1:3])

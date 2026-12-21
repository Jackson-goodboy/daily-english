"""Verify candidates verbatim against cached pages, dedupe, and write days/DATE.json.

Usage: python3 assemble.py DATE
Reads runs/DATE/picked.json (list of items from agents, each with source_url, quote, dict_choice...)
and runs/DATE/dict.json (from dict.py). Writes days/DATE.json, updates days/index.json, data/sent.json,
and runs/DATE/report.txt with every dropped item and why.
"""
import json, os, re, sys, unicodedata
sys.path.insert(0, os.path.dirname(__file__))
from fetch import CACHE, cid

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TR = str.maketrans({'‘': "'", '’': "'", '“': '"', '”': '"', '—': '-', '–': '-', '…': '...', '\xa0': ' '})


def normmap(s):
    """Normalize quotes/dashes/whitespace/case; return (norm, idx) where idx[i] = original index."""
    out, idx, prev_space = [], [], False
    for i, ch in enumerate(s):
        t = unicodedata.normalize('NFKC', ch).translate(TR)
        for c in t:
            if c.isspace():
                if prev_space: continue
                c, prev_space = ' ', True
            else:
                prev_space = False
            out.append(c.lower()); idx.append(i)
    return ''.join(out), idx


def find_verbatim(needle, hay):
    """Return the original substring of hay matching needle (quote/space-insensitive), or None."""
    hn, hi = normmap(hay)
    nn, _ = normmap(needle.strip())
    if not nn: return None
    p = hn.find(nn)
    if p < 0: return None
    return hay[hi[p]:hi[p + len(nn) - 1] + 1]


def page_text(url):
    f = os.path.join(CACHE, cid(url) + '.txt')
    return open(f).read() if os.path.exists(f) else None


def main(date, slot='morning', run_dir=None):
    run = run_dir or os.path.join(ROOT, 'runs', date)
    picked = json.load(open(os.path.join(run, 'picked.json')))
    dicts = json.load(open(os.path.join(run, 'dict.json')))
    sent_p = os.path.join(ROOT, 'data', 'sent.json')
    sent = json.load(open(sent_p)) if os.path.exists(sent_p) else {}
    report, keep, per_src = [], {'spoken': [], 'written': []}, {}

    for it in picked:
        key = it['expr'].strip().lower()
        why = None
        txt = page_text(it['source_url'])
        q = find_verbatim(it['quote'], txt) if txt else None
        if not txt: why = 'source page not cached'
        elif not q: why = 'quote not found verbatim'
        elif key in sent: why = f'already sent {sent[key]}'
        elif per_src.get(it['source_url'], 0) >= 3: why = 'more than 3 from one source'
        elif any(k['expr'].lower() == key for v in keep.values() for k in v): why = 'duplicate in batch'
        if why:
            report.append(f"DROP [{why}] {it['expr']} :: {it['quote'][:80]}")
            continue
        dict_obj, dict_url = None, None
        ch = it.get('dict_choice')  # {"query": str, "index": int} or None
        if ch:
            cands = dicts.get(ch['query']) or []
            if 0 <= ch['index'] < len(cands):
                c = cands[ch['index']]
                ptxt = page_text_for_dict(c)
                en = find_verbatim(c['en'], ptxt) if ptxt else None
                if en:
                    zh = c['zh'] or it.get('dict_zh_ai', '')
                    src = c['dict'] if c['zh'] else f"{c['dict']} · AI译"
                    dict_obj, dict_url = {'en': en, 'zh': zh, 'src': src}, c['url']
                else:
                    report.append(f"DICT-DROP [example not verbatim] {it['expr']}")
        per_src[it['source_url']] = per_src.get(it['source_url'], 0) + 1
        item = {
            'id': f"{date}-{re.sub(r'[^a-z0-9]+', '-', key).strip('-')[:60]}",
            'expr': it['expr'].strip(), 'core': it.get('core') or it['expr'].strip(),
            'def': it['def'], 'quote': q, 'quote_zh': it.get('quote_zh', ''),
            'source': it['source_label'], 'note': it.get('note', ''), 'scene': it.get('scene', ''),
            'synonyms': it.get('synonyms', [])[:3], 'dict': dict_obj,
            'links': {'source': it['source_url'], **({'dict': dict_url} if dict_url else {})},
        }
        keep[it['type']].append(item)
        sent[key] = date

    day_p = os.path.join(ROOT, 'days', f'{date}.json')
    existing = []
    if os.path.exists(day_p):
        prev = json.load(open(day_p))
        existing = [b for b in prev.get('batches', []) if b.get('slot', 'morning') != slot]
    new_batches = [{'type': t, 'slot': slot, 'items': v} for t, v in keep.items() if v]
    day = {'date': date, 'batches': existing + new_batches}
    json.dump(day, open(day_p, 'w'), ensure_ascii=False, indent=1)
    idx_p = os.path.join(ROOT, 'days', 'index.json')
    idx = json.load(open(idx_p)) if os.path.exists(idx_p) else []
    if date not in idx: idx.append(date)
    json.dump(sorted(idx), open(idx_p, 'w'))
    os.makedirs(os.path.dirname(sent_p), exist_ok=True)
    json.dump(sent, open(sent_p, 'w'), ensure_ascii=False, indent=0)
    summary = f"slot={slot} kept spoken={len(keep['spoken'])} written={len(keep['written'])} dropped={sum(1 for r in report if r.startswith('DROP'))} sources={len(per_src)}"
    open(os.path.join(run, 'report.txt'), 'w').write(summary + '\n' + '\n'.join(report))
    print(summary); print('\n'.join(report))


def page_text_for_dict(c):
    if c.get('cache_id'):
        f = os.path.join(CACHE, c['cache_id'] + '.txt')
        if os.path.exists(f):
            return open(f).read()
    url = c['url']
    for f in os.listdir(CACHE):
        if f.endswith('.json'):
            meta = json.load(open(os.path.join(CACHE, f)))
            if 'q=' in meta['url'] and url_canon(f[:-5]) == url:
                return open(os.path.join(CACHE, f[:-5] + '.txt')).read()
    return None


_canon = {}
def url_canon(base_id):
    if base_id not in _canon:
        raw = open(os.path.join(CACHE, base_id + '.html')).read()
        m = re.search(r'rel="canonical" href="([^"]+)"', raw)
        _canon[base_id] = m.group(1) if m else None
    return _canon[base_id]


if __name__ == '__main__':
    date = sys.argv[1]
    slot = sys.argv[2] if len(sys.argv) > 2 else 'morning'
    run_dir = sys.argv[3] if len(sys.argv) > 3 else os.path.join(ROOT, 'runs', date)
    main(date, slot, run_dir)

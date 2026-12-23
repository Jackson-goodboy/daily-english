"""Look up expressions in Cambridge (EN-CN), Oxford Learner's, Longman; extract examples verbatim.

Usage: python3 dict.py headwords.json out.json
headwords.json: ["take something with a pinch of salt", ...]
out.json: {headword: [{dict, url, hw, def, en, zh}]}
"""
import concurrent.futures, json, os, re, sys, threading
from html.parser import HTMLParser
from urllib.parse import quote_plus
sys.path.insert(0, os.path.dirname(__file__))
from fetch import fetch

DICTS = [
    ('Cambridge', 'https://dictionary.cambridge.org/search/direct/?datasetsearch=english-chinese-simplified&q={q}',
     dict(block='examp', en='eg', zh='trans', defn='ddef_d', hw='headword')),
    ("Oxford Learner's", 'https://www.oxfordlearnersdictionaries.com/search/english/direct/?q={q}',
     dict(block='x', en='x', zh=None, defn='def', hw='idm')),
    ('Longman', 'https://www.ldoceonline.com/search/english/direct/?q={q}',
     dict(block='EXAMPLE', en='EXAMPLE', zh=None, defn='DEF', hw='HWD')),
]
VOID = {'br', 'img', 'input', 'meta', 'link', 'hr', 'source', 'wbr'}


class Ex(HTMLParser):
    def __init__(self, cfg):
        super().__init__(convert_charrefs=True)
        self.cfg, self.stack, self.out = cfg, [], []
        self.cur = {'hw': '', 'def': ''}
        self.buf = {}  # role -> list of text

    def roles(self, attrs):
        cls = (dict(attrs).get('class') or '').split()
        return [r for r in ('block', 'en', 'zh', 'defn', 'hw') if self.cfg.get(r) and self.cfg[r] in cls]

    def handle_starttag(self, tag, attrs):
        if tag in VOID: return
        rs = self.roles(attrs)
        if 'block' in rs: self.ex = {'en': [], 'zh': []}
        for r in rs:
            if r != 'block': self.buf[r] = []
        self.stack.append((tag, rs))

    def handle_endtag(self, tag):
        while self.stack:
            t, rs = self.stack.pop()
            for r in sorted(rs, key=lambda r: r == 'block'):  # flush en/zh before closing block
                if r == 'block':
                    en = norm(''.join(self.ex['en']))
                    if en: self.out.append({'hw': self.cur['hw'], 'def': self.cur['def'], 'en': en, 'zh': norm(''.join(self.ex['zh']))})
                    self.ex = None
                elif r in ('defn', 'hw'):
                    self.cur['def' if r == 'defn' else 'hw'] = norm(''.join(self.buf.pop(r, [])))
                    if r == 'hw': self.cur['def'] = ''
                else:
                    txt = self.buf.pop(r, [])
                    if getattr(self, 'ex', None) is not None: self.ex[r] += txt
            if t == tag: break

    def handle_data(self, d):
        for k in self.buf: self.buf[k].append(d)


def norm(s):
    return re.sub(r'\s+', ' ', s).strip()


def clean_variants(phrase):
    """Generate cleaned query variants for idioms/frames with placeholders."""
    variants = [phrase.strip()]
    p = phrase.strip()
    # Strip trailing '+ adj.' / 'X' / '...' patterns
    p1 = re.sub(r'\s*\+\s*adj\.?', '', p, flags=re.I)
    p1 = re.sub(r'\b(?:someone|somebody|something|oneself)\b', '', p1, flags=re.I)
    p1 = re.sub(r"\bone's\b|\btheir own\b|\byour own\b|\bhis or her\b", '', p1, flags=re.I)
    p1 = re.sub(r'\bdoing\b', '', p1, flags=re.I)
    p1 = re.sub(r'\s*\.\.\.\s*', ' ', p1)
    p1 = re.sub(r'\s+', ' ', p1).strip(' ,.')
    if p1 and p1.lower() != p.lower():
        variants.append(p1)
    # Strip leading 'be '
    if p1.lower().startswith('be '):
        variants.append(p1[3:].strip())
    # Deduplicate preserving order
    seen = set()
    out = []
    for v in variants:
        vl = v.lower()
        if vl and vl not in seen and len(v) >= 2:
            seen.add(vl)
            out.append(v)
    return out


def core_word(phrase):
    """Pick the most distinctive content word from an idiom/phrase for fallback lookup."""
    stop = {
        'a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'for', 'by', 'with', 'from',
        'up', 'out', 'off', 'down', 'into', 'over', 'about', 'against', 'not', 'no',
        'be', 'is', 'are', 'was', 'were', 'been', 'have', 'has', 'had', 'do', 'does',
        'doing', 'get', 'got', 'make', 'take', 'give', 'go', 'come', 'it', 'its',
        'one', "one's", 'own', 'someone', "someone's", 'somebody', 'something',
        'their', 'your', 'my', 'his', 'her', 'our', 'that', 'this', 'those', 'these',
        'as', 'if', 'and', 'or', 'but', 'all', 'any', 'more', 'most', 'none', 'than',
        'many', 'much', 'such', 'other', 'x', 'y', 'adj', 'way', 'end', 'point',
        'least', 'which', 'what', 'where', 'when', 'how', 'who', 'will', 'would',
    }
    words = re.findall(r"[a-zA-Z]+", phrase.lower())
    cands = [w for w in words if w not in stop and len(w) >= 3]
    if not cands:
        return None
    # Prefer longest/rarest-looking word near the end (idiom anchor)
    return sorted(cands, key=lambda w: (len(w), words.index(w)), reverse=True)[0]


def lookup_url(name, tpl, cfg, query):
    s, base = fetch(tpl.format(q=quote_plus(query)))
    if not base:
        return []
    raw = open(base + '.html').read()
    m = re.search(r'rel="canonical" href="([^"]+)"', raw)
    url = m.group(1) if m else tpl.format(q=quote_plus(query))
    if 'spellcheck' in url or '/search/' in url:
        return []
    p = Ex(cfg)
    p.feed(raw)
    cid_str = os.path.basename(base)
    return [{'dict': name, 'url': url, 'cache_id': cid_str, **e} for e in p.out[:80]]


def lookup(phrase):
    res = []
    # Tier 1 & 2: direct lookup with exact phrase and cleaned variants
    for v in clean_variants(phrase):
        for name, tpl, cfg in DICTS:
            hits = lookup_url(name, tpl, cfg, v)
            if hits:
                res.extend(hits[:40])
        if res:
            return res

    # Tier 3: core word fallback, filtering examples that share >=2 distinctive words or the core word + another word
    cw = core_word(phrase)
    if cw:
        stop = {'a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'for', 'by', 'with', 'from', 'be', 'is', 'are', 'have', 'do', 'it', 'one', 'someone', 'something', 'their', 'your', 'his', 'her', 'own'}
        key_words = [w for w in re.findall(r"[a-zA-Z]+", phrase.lower()) if w not in stop and len(w) >= 2]
        for name, tpl, cfg in DICTS:
            hits = lookup_url(name, tpl, cfg, cw)
            if not hits:
                continue
            scored = []
            for h in hits:
                en_l = h['en'].lower()
                def_l = (h.get('def') or '').lower()
                hw_l = (h.get('hw') or '').lower()
                blob = f"{en_l} {def_l} {hw_l}"
                matches = sum(1 for w in key_words if w in blob)
                # Require at least 2 key words matching (or exact phrase match in en)
                if matches >= min(2, len(key_words)) and cw in en_l:
                    scored.append((matches, h))
            scored.sort(key=lambda x: x[0], reverse=True)
            res.extend([h for _, h in scored[:15]])
    return res


if __name__ == '__main__':
    heads = json.load(open(sys.argv[1]))
    out = json.load(open(sys.argv[2])) if os.path.exists(sys.argv[2]) else {}
    todo = [h for h in heads if h not in out]
    lock = threading.Lock()

    def work(h):
        res = lookup(h)
        with lock:
            out[h] = res
            print(len(res), h, flush=True)

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        list(ex.map(work, todo))
    json.dump(out, open(sys.argv[2], 'w'), ensure_ascii=False, indent=1)

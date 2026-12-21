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


def lookup(phrase):
    res = []
    for name, tpl, cfg in DICTS:
        s, base = fetch(tpl.format(q=quote_plus(phrase)))
        if not base: continue
        raw = open(base + '.html').read()
        m = re.search(r'rel="canonical" href="([^"]+)"', raw)
        url = m.group(1) if m else tpl.format(q=quote_plus(phrase))
        if 'spellcheck' in url or '/search/' in url: continue  # not found
        p = Ex(cfg); p.feed(raw)
        cid_str = os.path.basename(base)
        for e in p.out[:40]:
            res.append({'dict': name, 'url': url, 'cache_id': cid_str, **e})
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

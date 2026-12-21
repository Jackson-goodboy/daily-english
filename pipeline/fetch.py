"""Fetch a URL (honest UA, no paywall/bot bypass) and cache raw HTML + plain text.

Usage: python3 fetch.py URL [URL ...]   -> prints "<status> <cache-id> <url>" per line
"""
import hashlib, html, json, os, re, sys, urllib.request
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, 'cache')
UA = 'Mozilla/5.0 (compatible; daily-english-verifier/0.1; personal study)'
SKIP = {'script', 'style', 'noscript', 'svg', 'head', 'template'}
BLOCK = {'p', 'div', 'br', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'section', 'article', 'blockquote', 'dd', 'dt'}


class Text(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in SKIP: self.skip += 1
        elif tag in BLOCK: self.out.append('\n')

    def handle_endtag(self, tag):
        if tag in SKIP: self.skip = max(0, self.skip - 1)
        elif tag in BLOCK: self.out.append('\n')

    def handle_data(self, d):
        if not self.skip: self.out.append(d)


def to_text(raw):
    p = Text(); p.feed(raw)
    t = ''.join(p.out)
    t = re.sub(r'[ \t\r\f\v\xa0]+', ' ', t)
    return re.sub(r'\n\s*\n+', '\n\n', t).strip()


def cid(url):
    return hashlib.sha1(url.encode()).hexdigest()[:12]


def fetch(url, force=False):
    os.makedirs(CACHE, exist_ok=True)
    base = os.path.join(CACHE, cid(url))
    if not force and os.path.exists(base + '.txt'):
        return 200, base
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept-Language': 'en'})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read().decode(r.headers.get_content_charset() or 'utf-8', 'replace')
            status = r.status
    except urllib.error.HTTPError as e:
        return e.code, None
    except Exception as e:  # network error
        return f'ERR:{type(e).__name__}', None
    with open(base + '.html', 'w') as f: f.write(raw)
    with open(base + '.txt', 'w') as f: f.write(to_text(raw))
    with open(base + '.json', 'w') as f: json.dump({'url': url}, f)
    return status, base


if __name__ == '__main__':
    for u in sys.argv[1:]:
        s, b = fetch(u)
        print(s, os.path.basename(b) if b else '-', u, flush=True)

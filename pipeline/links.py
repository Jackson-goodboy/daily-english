"""Dump links from cached listing pages so we can see URL patterns. Usage: python3 links.py URL PATTERN"""
import re, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from fetch import fetch
from urllib.parse import urljoin

url, pat = sys.argv[1], sys.argv[2]
s, base = fetch(url)
raw = open(base + '.html').read()
seen = []
for h in re.findall(r'href="([^"#]+)"', raw):
    u = urljoin(url, h)
    if re.search(pat, u) and u not in seen:
        seen.append(u)
print('\n'.join(seen[:int(sys.argv[3]) if len(sys.argv) > 3 else 15]))

const SLOTS = { morning: '早上', noon: '中午', evening: '晚上' };
const MARKS = [['learned', '学会了'], ['easy', '太简单'], ['notint', '不感兴趣'], ['star', '★ 精选']];
// shortcut: marks live in localStorage (per device); next step syncs them to a cloud store.
const KEY = 'de-marks';
const marks = JSON.parse(localStorage.getItem(KEY) || '{}');
const state = { dates: [], date: null, data: null, tab: 'spoken', starOnly: false };
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const enc = encodeURIComponent;

function queryLinks(it) {
  const core = it.core || it.expr;
  return {
    YouGlish: `https://youglish.com/pronounce/${enc(it.expr)}/english`,
    PlayPhrase: `https://www.playphrase.me/#/search?q=${enc(core)}`,
    Google: `https://www.google.com/search?q=${enc(it.expr)}%20${enc('用法')}`,
  };
}

function card(it, n) {
  const m = marks[it.id] || {};
  const q = queryLinks(it);
  const dict = it.dict
    ? `📖 ${esc(it.dict.en)} ${esc(it.dict.zh || '')}<span class="ds">（${esc(it.dict.src)}）</span>`
    : '📖 词典未单独收录';
  return `<article class="card${it.placeholder ? ' placeholder' : ''}" data-id="${esc(it.id)}">
    <p class="expr">${n}. ${esc(it.expr)}</p>
    <p class="def">${esc(it.def)}</p>
    <blockquote>${esc(it.quote)}<span class="src">— ${esc(it.source)}</span></blockquote>
    ${it.note ? `<p>💡 ${esc(it.note)}</p>` : ''}
    ${it.scene ? `<p>🎯 ${esc(it.scene)}</p>` : ''}
    ${it.synonyms?.length ? `<p>🔁 ${it.synonyms.map(esc).join(' · ')}</p>` : ''}
    <p class="dict">${dict}</p>
    <div class="marks">${MARKS.map(([k, l]) => `<button class="mark ${k}${m[k] ? ' on' : ''}" data-k="${k}">${l}</button>`).join('')}</div>
    <div class="q">${Object.entries(q).map(([k, u]) => `<a href="${u}" target="_blank" rel="noopener">${k}</a>`).join('')}</div>
  </article>`;
}

function render() {
  const d = state.data;
  $('#date').textContent = state.date || '暂无内容';
  const i = state.dates.indexOf(state.date);
  $('#prev').disabled = i <= 0;
  $('#next').disabled = i < 0 || i >= state.dates.length - 1;
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
  if (!d) { $('#main').innerHTML = '<p class="empty">还没有内容</p>'; $('#sources').innerHTML = ''; return; }

  let n = 0, html = '';
  const src = [];
  for (const slot of Object.keys(SLOTS)) {
    const items = d.batches.filter(b => b.type === state.tab && b.slot === slot).flatMap(b => b.items);
    if (!items.length) continue;
    let block = '';
    for (const it of items) {
      n++;
      src.push([n, it]);
      if (state.starOnly && !marks[it.id]?.star) continue;
      block += card(it, n);
    }
    if (block) html += `<h2 class="slot">${SLOTS[slot]}</h2>${block}`;
  }
  if (html) html += '<p class="hint">学会了、太简单、不感兴趣、精选，随手点就行。不点也没关系。</p>';
  $('#main').innerHTML = html || `<p class="empty">${state.starOnly ? '这一页还没有精选' : '这一部分今天还没有内容'}</p>`;

  $('#sources').innerHTML = src.length ? `<h2>来源</h2><ol>${src.map(([k, it]) => {
    const q = queryLinks(it);
    const parts = [];
    if (it.links?.source) parts.push(`<a href="${esc(it.links.source)}" target="_blank" rel="noopener">原句</a>`);
    if (it.links?.dict) parts.push(`<a href="${esc(it.links.dict)}" target="_blank" rel="noopener">词典</a>`);
    for (const [name, u] of Object.entries(q)) parts.push(`<a href="${u}" target="_blank" rel="noopener">${name}</a>`);
    return `<li value="${k}">${parts.join(' · ')}</li>`;
  }).join('')}</ol>` : '';
}

async function load(date) {
  state.date = date;
  state.data = null;
  if (date) {
    const r = await fetch(`days/${date}.json`, { cache: 'no-cache' });
    if (r.ok) state.data = await r.json();
    history.replaceState(null, '', `#${date}`);
  }
  render();
  scrollTo(0, 0);
}

document.addEventListener('click', e => {
  const t = e.target.closest('.tab');
  if (t) { state.tab = t.dataset.tab; render(); return; }
  const m = e.target.closest('.mark');
  if (m) {
    const id = m.closest('.card').dataset.id, k = m.dataset.k;
    const cur = marks[id] || (marks[id] = {});
    cur[k] = !cur[k];
    if (!cur[k]) delete cur[k];
    if (!Object.keys(cur).length) delete marks[id];
    localStorage.setItem(KEY, JSON.stringify(marks));
    m.classList.toggle('on', !!cur[k]);
    if (state.starOnly && k === 'star') render();
  }
});
$('#starOnly').addEventListener('change', e => { state.starOnly = e.target.checked; render(); });
$('#prev').onclick = () => load(state.dates[state.dates.indexOf(state.date) - 1]);
$('#next').onclick = () => load(state.dates[state.dates.indexOf(state.date) + 1]);

(async () => {
  const r = await fetch('days/index.json', { cache: 'no-cache' });
  state.dates = r.ok ? (await r.json()).sort() : [];
  const want = location.hash.slice(1);
  load(state.dates.includes(want) ? want : state.dates.at(-1));
})();

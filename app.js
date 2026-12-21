const SLOTS = { morning: '早上', noon: '中午', evening: '晚上' };
const MARKS = [['learned', '学会了'], ['easy', '太简单'], ['notint', '不感兴趣'], ['star', '★ 精选']];
// shortcut: marks/favs live in localStorage (per device); cloud sync is a later step.
const load_ = k => JSON.parse(localStorage.getItem(k) || '{}');
const marks = load_('de-marks');
const favs = load_('de-favs'); // id -> {item, date}
const save = () => { localStorage.setItem('de-marks', JSON.stringify(marks)); localStorage.setItem('de-favs', JSON.stringify(favs)); };
const state = { dates: [], date: null, data: null, tab: 'spoken', starOnly: false, sel: new Set(), shown: {} };
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const enc = encodeURIComponent;

function queryLinks(it) {
  return {
    YouGlish: `https://youglish.com/pronounce/${enc(it.expr)}/english`,
    PlayPhrase: `https://www.playphrase.me/#/search?q=${enc(it.core || it.expr)}`,
    Google: `https://www.google.com/search?q=${enc(it.expr)}%20${enc('用法')}`,
  };
}

function card(it, n, extra = '') {
  const m = marks[it.id] || {};
  const q = queryLinks(it);
  const d = it.dict;
  const dict = d ? `📖 ${esc(d.en)} ${esc(d.zh || '')}<span class="ds">（${esc(d.src)}）</span>` : '📖 词典未单独收录';
  const fav = favs[it.id];
  return `<article class="card${it.placeholder ? ' placeholder' : ''}${state.sel.has(it.id) ? ' selected' : ''}" data-id="${esc(it.id)}">
    <div class="head"><p class="expr">${n}. ${esc(it.expr)}</p>
      ${state.tab === 'favs' ? '' : `<label class="pick" title="选中"><input type="checkbox" ${state.sel.has(it.id) ? 'checked' : ''}>${fav ? '<span class="faved">已收藏</span>' : ''}</label>`}</div>
    <p class="def">${esc(it.def)}</p>
    <blockquote>${esc(it.quote)}${it.quote_zh ? `<span class="zh">${esc(it.quote_zh)}<span class="ds">（AI译）</span></span>` : ''}<span class="src">— ${esc(it.source)}</span></blockquote>
    ${it.note ? `<p>💡 ${esc(it.note)}</p>` : ''}
    ${it.scene ? `<p>🎯 ${esc(it.scene)}</p>` : ''}
    ${it.synonyms?.length ? `<p>🔁 ${it.synonyms.map(esc).join(' · ')}</p>` : ''}
    <p class="dict">${dict}</p>
    <div class="marks">${MARKS.map(([k, l]) => `<button class="mark ${k}${m[k] ? ' on' : ''}" data-k="${k}">${l}</button>`).join('')}</div>
    <div class="q">${Object.entries(q).map(([k, u]) => `<a href="${u}" target="_blank" rel="noopener">${k}</a>`).join('')}${extra}</div>
  </article>`;
}

function sourcesHtml(list) {
  if (!list.length) return '';
  return `<h2>来源</h2><ol>${list.map(([k, it]) => {
    const parts = [];
    if (it.links?.source) parts.push(`<a href="${esc(it.links.source)}" target="_blank" rel="noopener">原句</a>`);
    if (it.links?.dict) parts.push(`<a href="${esc(it.links.dict)}" target="_blank" rel="noopener">词典</a>`);
    for (const [name, u] of Object.entries(queryLinks(it))) parts.push(`<a href="${u}" target="_blank" rel="noopener">${name}</a>`);
    return `<li value="${k}">${parts.join(' · ')}</li>`;
  }).join('')}</ol>`;
}

function renderFavs() {
  const list = Object.values(favs).sort((a, b) => (b.at || 0) - (a.at || 0));
  if (!list.length) { $('#main').innerHTML = '<p class="empty">收藏夹是空的。<br>在口语或书面里勾选不会的表达，点底部「收藏」。</p>'; $('#sources').innerHTML = ''; return; }
  const items = list.filter(f => !state.starOnly || marks[f.item.id]?.star);
  $('#main').innerHTML = `<div class="favbar"><span>共 ${list.length} 条</span><button id="copyFavs" class="mark">复制全部（抄本子用）</button></div>` +
    (items.map((f, i) => card(f.item, i + 1, `<span class="from">${esc(f.date)}</span><button class="unfav mark">移出收藏</button>`)).join('') || '<p class="empty">收藏里还没有精选</p>');
  $('#sources').innerHTML = sourcesHtml(items.map((f, i) => [i + 1, f.item]));
}

function render() {
  const i = state.dates.indexOf(state.date);
  $('#date').textContent = state.tab === 'favs' ? '收藏夹' : (state.date || '暂无内容');
  $('#prev').disabled = state.tab === 'favs' || i <= 0;
  $('#next').disabled = state.tab === 'favs' || i < 0 || i >= state.dates.length - 1;
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
  updateBar();
  if (state.tab === 'favs') return renderFavs();
  const d = state.data;
  if (!d) { $('#main').innerHTML = '<p class="empty">还没有内容</p>'; $('#sources').innerHTML = ''; return; }

  let n = 0, html = '';
  const src = [];
  state.shown = {};
  for (const slot of Object.keys(SLOTS)) {
    const items = d.batches.filter(b => b.type === state.tab && b.slot === slot).flatMap(b => b.items);
    if (!items.length) continue;
    let block = '';
    for (const it of items) {
      n++;
      src.push([n, it]);
      state.shown[it.id] = it;
      if (state.starOnly && !marks[it.id]?.star) continue;
      block += card(it, n);
    }
    if (block) html += `<h2 class="slot">${SLOTS[slot]} · ${items.length} 条</h2>${block}`;
  }
  if (html) html += '<p class="hint">学会了、太简单、不感兴趣、精选，随手点就行。不点也没关系。</p>';
  $('#main').innerHTML = html || `<p class="empty">${state.starOnly ? '这一页还没有精选' : '这一部分今天还没有内容'}</p>`;
  $('#sources').innerHTML = sourcesHtml(src);
}

function updateBar() {
  const n = state.sel.size;
  $('#selbar').hidden = n === 0 || state.tab === 'favs';
  $('#selcount').textContent = n;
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
  if (t) { state.tab = t.dataset.tab; render(); scrollTo(0, 0); return; }
  const c = e.target.closest('.card');
  if (e.target.matches('.pick input')) {
    const id = c.dataset.id;
    e.target.checked ? state.sel.add(id) : state.sel.delete(id);
    c.classList.toggle('selected', e.target.checked);
    return updateBar();
  }
  if (e.target.closest('.unfav')) { delete favs[c.dataset.id]; save(); return render(); }
  const m = e.target.closest('.mark[data-k]');
  if (m) {
    const id = c.dataset.id, k = m.dataset.k;
    const cur = marks[id] || (marks[id] = {});
    cur[k] = !cur[k];
    if (!cur[k]) delete cur[k];
    if (!Object.keys(cur).length) delete marks[id];
    save();
    m.classList.toggle('on', !!cur[k]);
    if (state.starOnly && k === 'star') render();
  }
});
$('#favSel').onclick = () => {
  const now = Date.now();
  for (const id of state.sel) if (state.shown[id] && !favs[id]) favs[id] = { item: state.shown[id], date: state.date, at: now };
  const n = state.sel.size;
  state.sel.clear(); save(); render();
  toast(`已收藏 ${n} 条，在「收藏夹」里查看`);
};
$('#clearSel').onclick = () => { state.sel.clear(); render(); };
document.addEventListener('click', async e => {
  if (e.target.id !== 'copyFavs') return;
  const text = Object.values(favs).map(f => `${f.item.expr} — ${f.item.def}\n${f.item.quote}\n${f.item.quote_zh || ''}`).join('\n\n');
  try { await navigator.clipboard.writeText(text); toast('已复制'); } catch { toast('复制失败，请长按选择文字'); }
});
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 2200); }
$('#starOnly').addEventListener('change', e => { state.starOnly = e.target.checked; render(); });
$('#prev').onclick = () => load(state.dates[state.dates.indexOf(state.date) - 1]);
$('#next').onclick = () => load(state.dates[state.dates.indexOf(state.date) + 1]);

(async () => {
  const r = await fetch('days/index.json', { cache: 'no-cache' });
  state.dates = r.ok ? (await r.json()).sort() : [];
  const want = location.hash.slice(1);
  load(state.dates.includes(want) ? want : state.dates.at(-1));
})();

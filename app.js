const SLOTS = { morning: 'Morning', noon: 'Noon', evening: 'Evening' };
const SLOT_ICONS = { all: '◷', morning: '☀', noon: '◐', evening: '☾' };
const MARKS = [['learned', '学会了'], ['easy', '太简单'], ['notint', '不感兴趣'], ['star', '★ 精选']];
const RATES = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5];
// shortcut: marks/favs live in localStorage (per device); cloud sync is a later step.
const loadStore = k => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch { return {}; } };
const marks = loadStore('de-marks');
const favs = loadStore('de-favs'); // id -> {item, date, at}
const save = () => {
  localStorage.setItem('de-marks', JSON.stringify(marks));
  localStorage.setItem('de-favs', JSON.stringify(favs));
};

const savedRate = parseFloat(localStorage.getItem('de-rate'));
const state = {
  dates: [],
  date: null,
  data: null,
  view: 'today',    // 'today' | 'archive' | 'focus' | 'sources'
  tab: 'spoken',    // 'spoken' | 'written'
  slot: null,       // null (newest) | 'all' | 'morning' | 'noon' | 'evening'
  rate: RATES.includes(savedRate) ? savedRate : 1.0,
  starOnly: false,
  shuffled: false,
  shuffleOrder: [],
  sel: new Set(),
  shown: {},
};

const player = new Audio();
player.preload = 'none';
let playingSrc = null;

function setPlayerRate(rate) {
  player.playbackRate = rate;
  if ('preservesPitch' in player) player.preservesPitch = true;
  if ('webkitPreservesPitch' in player) player.webkitPreservesPitch = true;
}

function syncPlayButtons() {
  document.querySelectorAll('.play-btn').forEach(b => {
    const on = Boolean(playingSrc && b.dataset.src === playingSrc && !player.paused);
    b.classList.toggle('playing', on);
    b.textContent = on ? '❚❚' : '🔊';
  });
}

player.addEventListener('loadedmetadata', () => setPlayerRate(state.rate));
player.addEventListener('play', () => { setPlayerRate(state.rate); syncPlayButtons(); });
player.addEventListener('pause', syncPlayButtons);
player.addEventListener('ended', () => { playingSrc = null; syncPlayButtons(); });
player.addEventListener('error', () => {
  if (!playingSrc) return;
  playingSrc = null;
  syncPlayButtons();
  toast('音频加载失败');
});

function toggleAudio(src) {
  if (playingSrc === src && !player.paused) {
    player.pause();
    return;
  }
  if (playingSrc !== src) {
    player.pause();
    playingSrc = src;
    player.src = src;
  }
  setPlayerRate(state.rate);
  player.play().catch(() => {
    playingSrc = null;
    syncPlayButtons();
    toast('播放失败，请再点一次');
  });
}

function playBtn(src, label) {
  if (!src) return '';
  const on = Boolean(playingSrc && src === playingSrc && !player.paused);
  return `<button type="button" class="play-btn${on ? ' playing' : ''}" data-src="${esc(src)}" aria-label="${esc(label)}" title="${esc(label)}">${on ? '❚❚' : '🔊'}</button>`;
}

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const enc = encodeURIComponent;

function formatDateHeading(iso) {
  if (!iso) return 'Daily English';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

function queryLinks(it) {
  return {
    YouGlish: `https://youglish.com/pronounce/${enc(it.expr)}/english`,
    PlayPhrase: `https://www.playphrase.me/#/search?q=${enc(it.core || it.expr)}`,
    Google: `https://www.google.com/search?q=${enc(it.expr)}%20${enc('用法')}`,
  };
}

function normSearch(s) {
  // Strictly length-preserving normalization for verbatim index slicing.
  return s
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/licence/g, 'license');
}

function findHighlightSpan(quote, expr, core) {
  if (!quote) return null;
  const h = normSearch(quote);
  const candidates = [];
  const push = p => {
    const t = String(p || '').trim();
    if (t.length >= 2) candidates.push(t);
  };
  push(core);
  push(expr);
  // Add cleaned phrase versions without placeholder tokens
  for (const raw of [core, expr]) {
    if (!raw) continue;
    const cleaned = raw
      .replace(/\b(someone|somebody|something|one's|sb|sth|yourself|oneself|your|their)\b/gi, ' ')
      .replace(/\.{2,}|…/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned && cleaned !== raw) push(cleaned);
  }
  for (const c of candidates) {
    const n = normSearch(c);
    const idx = h.indexOf(n);
    if (idx >= 0) return [idx, idx + n.length];
    // Loose regex: allow flexible whitespace/hyphens between words
    const words = n.split(/[\s-]+/).filter(Boolean).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (words.length >= 2) {
      const re = new RegExp(words.join('[\\s\\-,]+'));
      const m = re.exec(h);
      if (m) return [m.index, m.index + m[0].length];
    }
  }
  // Fallback: longest contiguous 2+ word span from expr/core found in quote
  const srcWords = normSearch(String(expr || core || ''))
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .split(/\s+/)
    .filter(w => w && !/^(someone|somebody|something|one's|sb|sth|x|y)$/.test(w));
  for (let len = Math.min(srcWords.length, 6); len >= 2; len--) {
    for (let i = 0; i <= srcWords.length - len; i++) {
      const seq = srcWords.slice(i, i + len).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const re = new RegExp('\\b' + seq.join('[\\s\\-,]+') + '\\b');
      const m = re.exec(h);
      if (m) return [m.index, m.index + m[0].length];
    }
  }
  return null;
}

function highlightQuote(quote, expr, core) {
  const s = String(quote ?? '');
  const span = findHighlightSpan(s, expr, core);
  if (!span) return esc(s);
  const [a, b] = span;
  return `${esc(s.slice(0, a))}<mark class="hl">${esc(s.slice(a, b))}</mark>${esc(s.slice(b))}`;
}

function starCount() {
  return Object.values(marks).filter(m => m && m.star).length;
}

function updateChrome() {
  document.querySelectorAll('.vtab').forEach(b => b.classList.toggle('active', b.dataset.view === state.view));
  const titles = {
    today: formatDateHeading(state.date),
    archive: 'Archive',
    focus: 'Focus',
    sources: 'Sources',
  };
  $('#pageTitle').textContent = titles[state.view] || 'Daily English';
  const showControls = state.view === 'today' || state.view === 'focus';
  $('#controls').hidden = !showControls;
  $('.seg').style.visibility = state.view === 'today' ? 'visible' : 'hidden';
  document.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));

  const sp = $('#speedPill');
  sp.textContent = `${state.rate}x`;
  sp.classList.toggle('fast', state.rate !== 1.0);

  const sc = starCount();
  $('#starCount').textContent = sc;
  const pill = $('#starPill');
  pill.classList.toggle('active', state.starOnly);
  pill.setAttribute('aria-pressed', String(state.starOnly));
  pill.querySelector('.star-ico').textContent = state.starOnly ? '★' : '☆';
  pill.querySelector('.dot').hidden = sc === 0;

  $('#subbar').hidden = state.view !== 'today';
  updateBar();
}

function updateSlotSelect(itemsBySlot) {
  const sel = $('#slotSelect');
  const total = Object.values(itemsBySlot).reduce((a, b) => a + b.length, 0);
  const opts = [];
  for (const k of Object.keys(SLOTS).reverse()) {
    if (itemsBySlot[k]?.length) opts.push([k, `${SLOTS[k]} ${itemsBySlot[k].length}`]);
  }
  if (opts.length > 1) opts.push(['all', `All ${total}`]);
  if (!opts.length) opts.push(['all', 'All 0']);
  if (!state.slot || !opts.some(([k]) => k === state.slot)) state.slot = opts[0][0];
  sel.innerHTML = opts.map(([k, l]) => `<option value="${k}"${k === state.slot ? ' selected' : ''}>${esc(l)}</option>`).join('');
  $('#slotIco').textContent = SLOT_ICONS[state.slot] || '◷';

  const sb = $('#shuffleBtn');
  sb.textContent = state.shuffled || state.starOnly ? '⇄ Show all' : '⇄ Shuffle';
  sb.classList.toggle('active', state.shuffled);
}

function cardHtml(it, n, isFirst, extra = '') {
  const m = marks[it.id] || {};
  const q = queryLinks(it);
  const noteIco = it._type === 'written' ? '📰' : '🎙️';
  const d = it.dict;
  const a = it.audio || {};
  const dictBox = d
    ? `<div class="dict-box">
        <div class="den">📖 ${esc(d.en)}${playBtn(a.dict, '朗读词典例句')}</div>
        ${d.zh ? `<div class="dzh">${esc(d.zh)}</div>` : ''}
        <span class="ds">— ${esc(d.src)}</span>
      </div>`
    : `<div class="dict-box none">📖 词典未单独收录</div>`;
  const fav = favs[it.id];
  const pick = state.view === 'focus'
    ? ''
    : `<label class="pick" title="选中批量收藏">${fav ? '<span class="faved">已收藏</span>' : ''}<input type="checkbox" ${state.sel.has(it.id) ? 'checked' : ''}></label>`;
  return `<article class="card${isFirst ? ' first' : ''}${it.placeholder ? ' placeholder' : ''}${state.sel.has(it.id) ? ' selected' : ''}" data-id="${esc(it.id)}">
    <div class="head">
      <p class="expr"><span class="num">${n}.</span>${esc(it.expr)}${playBtn(a.expr, '朗读表达')}</p>
      ${pick}
    </div>
    <p class="def">${esc(it.def)}</p>
    <blockquote>
      <span class="qen">${highlightQuote(it.quote, it.expr, it.core)}${playBtn(a.quote, '朗读原句')}</span>
      ${it.quote_zh ? `<span class="zh">${esc(it.quote_zh)}<span class="ds">（AI译）</span></span>` : ''}
      <span class="src">${esc(it.source)}</span>
    </blockquote>
    ${it.note ? `<p class="note-line">${noteIco} ${esc(it.note)}</p>` : ''}
    ${it.scene ? `<p class="note-line">📌 ${esc(it.scene)}</p>` : ''}
    ${it.synonyms?.length ? `<p class="syn-line">🔗 ${it.synonyms.map(esc).join(' · ')}</p>` : ''}
    ${dictBox}
    <div class="marks">${MARKS.map(([k, l]) => `<button type="button" class="mark ${k}${m[k] ? ' on' : ''}" data-k="${k}">${l}</button>`).join('')}</div>
    <div class="q">${Object.entries(q).map(([k, u]) => `<a href="${u}" target="_blank" rel="noopener">${k} ↗</a>`).join('')}${extra}</div>
  </article>`;
}

function footerSourcesHtml(list) {
  if (!list.length) return '';
  return `<h2>来源</h2><ol>${list.map(([k, it]) => {
    const parts = [];
    if (it.links?.source) parts.push(`<a href="${esc(it.links.source)}" target="_blank" rel="noopener">原句</a>`);
    if (it.links?.dict) parts.push(`<a href="${esc(it.links.dict)}" target="_blank" rel="noopener">词典</a>`);
    for (const [name, u] of Object.entries(queryLinks(it))) {
      parts.push(`<a href="${u}" target="_blank" rel="noopener">${name}</a>`);
    }
    return `<li value="${k}">${parts.join(' · ')}</li>`;
  }).join('')}</ol>`;
}

function getTodayItemsBySlot() {
  const bySlot = {};
  const d = state.data;
  if (!d) return bySlot;
  for (const s of Object.keys(SLOTS)) {
    const items = d.batches
      .filter(b => b.type === state.tab && b.slot === s)
      .flatMap(b => b.items.map(it => ({ ...it, _type: b.type })));
    if (items.length) bySlot[s] = items;
  }
  return bySlot;
}

function renderToday() {
  const d = state.data;
  if (!d) {
    updateSlotSelect({});
    $('#main').innerHTML = '<p class="empty">这一天还没有内容</p>';
    $('#sources').innerHTML = '';
    return;
  }
  const bySlot = getTodayItemsBySlot();
  updateSlotSelect(bySlot);
  const rawList = state.slot === 'all'
    ? Object.values(bySlot).flat()
    : (bySlot[state.slot] || []);

  state.shown = {};
  const numbered = rawList.map((it, i) => {
    state.shown[it.id] = it;
    return [i + 1, it];
  });
  let display = numbered.filter(([, it]) => !state.starOnly || marks[it.id]?.star);
  if (state.shuffled && state.shuffleOrder.length) {
    const pos = new Map(state.shuffleOrder.map((id, i) => [id, i]));
    display = [...display].sort((a, b) => (pos.get(a[1].id) ?? 9999) - (pos.get(b[1].id) ?? 9999));
  }

  if (!display.length) {
    $('#main').innerHTML = `<p class="empty">${state.starOnly ? '这一页还没有精选' : '这一部分今天还没有内容'}</p>`;
  } else {
    $('#main').innerHTML =
      display.map(([n, it], idx) => cardHtml(it, n, idx === 0)).join('') +
      '<p class="hint">学会了、太简单、不感兴趣、精选，随手点就行。勾选不会的表达可一键收进 Focus。</p>';
  }
  $('#sources').innerHTML = footerSourcesHtml(numbered);
}

function renderArchive() {
  $('#sources').innerHTML = '';
  if (!state.dates.length) {
    $('#main').innerHTML = '<p class="empty">暂无往期归档</p>';
    return;
  }
  const list = [...state.dates].sort().reverse();
  $('#main').innerHTML = `<ul class="archive-list">${list.map(dt => `
    <li><button type="button" class="archive-item" data-date="${esc(dt)}">
      <span>${esc(formatDateHeading(dt))}</span>
      <span class="meta">${esc(dt)} ›</span>
    </button></li>`).join('')}</ul>`;
}

function renderFocus() {
  const favList = Object.values(favs).sort((a, b) => (b.at || 0) - (a.at || 0));
  const favIds = new Set(favList.map(f => f.item.id));
  // Also surface starred items from currently loaded day that aren't in favs yet
  const extraStarred = [];
  if (state.data) {
    for (const b of state.data.batches) {
      for (const it of b.items) {
        if (marks[it.id]?.star && !favIds.has(it.id)) {
          extraStarred.push({ item: { ...it, _type: b.type }, date: state.date, _starOnly: true });
        }
      }
    }
  }
  const combined = [...favList, ...extraStarred].filter(f => !state.starOnly || marks[f.item.id]?.star);
  if (!favList.length && !extraStarred.length) {
    $('#main').innerHTML = '<p class="empty">Focus 是空的。<br>在 Today 里勾选不会的表达批量收藏，或点「★ 精选」。</p>';
    $('#sources').innerHTML = '';
    return;
  }
  const bar = `<div class="favbar"><span>已收藏 ${favList.length} 条${extraStarred.length ? ` · 精选未收藏 ${extraStarred.length} 条` : ''}</span><button id="copyFavs" type="button" class="mark">复制全部（抄本子用）</button></div>`;
  const body = combined.length
    ? combined.map((f, i) => cardHtml(
        f.item,
        i + 1,
        i === 0,
        f._starOnly
          ? `<span class="from">${esc(f.date || '')} · 精选</span>`
          : `<span class="from">${esc(f.date || '')}</span><button type="button" class="unfav mark">移出收藏</button>`
      )).join('')
    : '<p class="empty">当前筛选下还没有精选</p>';
  $('#main').innerHTML = bar + body;
  $('#sources').innerHTML = footerSourcesHtml(combined.map((f, i) => [i + 1, f.item]));
}

function renderSources() {
  $('#sources').innerHTML = '';
  const d = state.data;
  if (!d) {
    $('#main').innerHTML = '<p class="empty">暂无来源</p>';
    return;
  }
  let html = '';
  for (const [typ, title] of [['spoken', '🎙 Spoken'], ['written', '📰 Written']]) {
    const items = d.batches.filter(b => b.type === typ).flatMap(b => b.items);
    if (!items.length) continue;
    html += `<h2 class="sec-h">${title} · ${items.length}</h2><ol class="src-list">${items.map(it => {
      const parts = [];
      if (it.links?.source) parts.push(`<a href="${esc(it.links.source)}" target="_blank" rel="noopener">原句</a>`);
      if (it.links?.dict) parts.push(`<a href="${esc(it.links.dict)}" target="_blank" rel="noopener">词典</a>`);
      for (const [name, u] of Object.entries(queryLinks(it))) {
        parts.push(`<a href="${u}" target="_blank" rel="noopener">${name}</a>`);
      }
      return `<li><span class="sexpr">${esc(it.expr)}</span>${parts.join(' · ')}</li>`;
    }).join('')}</ol>`;
  }
  $('#main').innerHTML = html || '<p class="empty">暂无来源</p>';
}

function render() {
  updateChrome();
  if (state.view === 'today') return renderToday();
  if (state.view === 'archive') return renderArchive();
  if (state.view === 'focus') return renderFocus();
  if (state.view === 'sources') return renderSources();
}

function updateBar() {
  const n = state.sel.size;
  $('#selbar').hidden = n === 0 || state.view !== 'today';
  $('#selcount').textContent = n;
}

function shuffleIds(ids) {
  const a = [...ids];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function load(date) {
  state.date = date;
  state.data = null;
  state.slot = null;
  state.shuffled = false;
  state.shuffleOrder = [];
  state.sel.clear();
  if (date) {
    const r = await fetch(`days/${date}.json?v=${Date.now()}`, { cache: 'no-store' });
    if (r.ok) state.data = await r.json();
    history.replaceState(null, '', `#${date}`);
  }
  render();
  scrollTo(0, 0);
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.hidden = true; }, 2200);
}

document.addEventListener('click', async e => {
  const vt = e.target.closest('.vtab');
  if (vt) {
    state.view = vt.dataset.view;
    render();
    scrollTo(0, 0);
    return;
  }
  const sb = e.target.closest('.seg-btn');
  if (sb) {
    state.tab = sb.dataset.tab;
    state.slot = null;
    state.shuffled = false;
    state.shuffleOrder = [];
    render();
    scrollTo(0, 0);
    return;
  }
  const arch = e.target.closest('.archive-item');
  if (arch) {
    state.view = 'today';
    await load(arch.dataset.date);
    return;
  }
  if (e.target.id === 'copyFavs') {
    const text = Object.values(favs)
      .map(f => `${f.item.expr} — ${f.item.def}\n${f.item.quote}\n${f.item.quote_zh || ''}`)
      .join('\n\n');
    try { await navigator.clipboard.writeText(text); toast('已复制'); }
    catch { toast('复制失败，请长按选择文字'); }
    return;
  }
  const pb = e.target.closest('.play-btn[data-src]');
  if (pb) {
    toggleAudio(pb.dataset.src);
    return;
  }
  const c = e.target.closest('.card');
  if (!c) return;
  if (e.target.matches('.pick input')) {
    const id = c.dataset.id;
    e.target.checked ? state.sel.add(id) : state.sel.delete(id);
    c.classList.toggle('selected', e.target.checked);
    updateBar();
    return;
  }
  if (e.target.closest('.unfav')) {
    delete favs[c.dataset.id];
    save();
    render();
    return;
  }
  const m = e.target.closest('.mark[data-k]');
  if (m) {
    const id = c.dataset.id, k = m.dataset.k;
    const cur = marks[id] || (marks[id] = {});
    cur[k] = !cur[k];
    if (!cur[k]) delete cur[k];
    if (!Object.keys(cur).length) delete marks[id];
    save();
    m.classList.toggle('on', !!cur[k]);
    updateChrome();
    if (state.starOnly && k === 'star') render();
  }
});

$('#speedPill').onclick = () => {
  const nextIdx = (RATES.indexOf(state.rate) + 1) % RATES.length;
  state.rate = RATES[nextIdx];
  localStorage.setItem('de-rate', String(state.rate));
  setPlayerRate(state.rate);
  updateChrome();
  toast(`朗读语速 ${state.rate}x`);
};

$('#starPill').onclick = () => {
  state.starOnly = !state.starOnly;
  render();
};

$('#slotSelect').addEventListener('change', e => {
  state.slot = e.target.value;
  state.shuffled = false;
  state.shuffleOrder = [];
  render();
});

$('#shuffleBtn').onclick = () => {
  if (state.shuffled || state.starOnly) {
    state.shuffled = false;
    state.shuffleOrder = [];
    state.starOnly = false;
  } else {
    state.shuffled = true;
    state.shuffleOrder = shuffleIds(Object.keys(state.shown));
  }
  render();
  scrollTo(0, 0);
};

$('#favSel').onclick = () => {
  const now = Date.now();
  let added = 0;
  for (const id of state.sel) {
    if (state.shown[id] && !favs[id]) {
      favs[id] = { item: state.shown[id], date: state.date, at: now };
      added++;
    }
  }
  const n = state.sel.size;
  state.sel.clear();
  save();
  render();
  toast(added ? `已收藏 ${added} 条，在 Focus 中查看` : `选中的 ${n} 条已在收藏夹中`);
};

$('#clearSel').onclick = () => { state.sel.clear(); render(); };

(async () => {
  const r = await fetch(`days/index.json?v=${Date.now()}`, { cache: 'no-store' });
  state.dates = r.ok ? (await r.json()).sort() : [];
  const want = location.hash.slice(1);
  load(state.dates.includes(want) ? want : state.dates.at(-1));
})();

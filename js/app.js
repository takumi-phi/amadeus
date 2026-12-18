import * as store from './store.js';
import * as backup from './backup.js';
import * as bib from './biblioscope.js';
import {DOC_KINDS, newDocument} from './schema.js';
import {SPLASH, BRANCH} from './config.js';
import {search, split} from './search.js';

const $ = id => document.getElementById(id);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const wait = ms => new Promise(r => setTimeout(r, ms));
const status = (s, warn = false) => { $('status').textContent = s; $('status').className = 'status' + (warn ? ' warn' : ''); };
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
// 入力に合わせて高さを伸ばす（iPhoneで欄の中だけスクロールする窮屈さを避ける）
const grow = ta => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 2 + 'px'; };
const count = s => [...s.replace(/\s/g, '')].length; // 空白を除いた文字数（サロゲートペアは1字）

// ---- 画面切り替え ------------------------------------------------------
function show(name) {
  for (const s of document.querySelectorAll('.screen')) {
    const on = s.dataset.screen === name;
    if (on && s.hidden) { s.hidden = false; s.classList.remove('entering'); void s.offsetWidth; s.classList.add('entering'); }
    else if (!on) s.hidden = true;
  }
}

async function route() {
  const [name, arg, sub] = location.hash.slice(1).split('/');
  resetBranches();
  switch (name) {
    case 'write': await renderDocList(); show('write'); break;
    case 'doc': if (await renderDoc(arg)) { show('doc'); if (sub) focusSection(sub); } else location.hash = '#write'; break;
    case 'compose': case 'check': show(name); break;
    case 'export': await renderBackup(); show('export'); break;
    case 'settings': await renderSettings(); show('settings'); break;
    default: show('menu'); if ($('q').value) await runSearch(); else $('branches').querySelector('.branch')?.focus({preventScroll: true});
  }
  await renderAlert();
}

// ---- A-UI-02 Branch Resolve ---------------------------------------------
let resolving = false;
function resetBranches() {
  resolving = false;
  const b = $('branches'); b.classList.remove('resolving');
  for (const x of b.children) { x.classList.remove('chosen'); x.style.removeProperty('--dx'); x.style.removeProperty('--dy'); }
}
async function resolveBranch(btn) {
  if (resolving) return;                 // 連打・二重遷移を防ぐ
  resolving = true;
  const box = $('branches').getBoundingClientRect(), r = btn.getBoundingClientRect();
  if (!reduced.matches) {                // 選んだ項目を中央へ寄せる
    btn.style.setProperty('--dx', (box.left + box.width / 2 - (r.left + r.width / 2)) + 'px');
    btn.style.setProperty('--dy', (box.top + box.height / 2 - (r.top + r.height / 2)) + 'px');
  }
  btn.classList.add('chosen');
  $('branches').classList.add('resolving');
  await wait(reduced.matches ? 80 : BRANCH.fadeMs + 120); // ほかが消えきってから遷移
  location.hash = '#' + btn.dataset.to;
}
$('branches').addEventListener('click', e => { const b = e.target.closest('.branch'); if (b) resolveBranch(b); });
$('branches').addEventListener('keydown', e => {       // 矢印キーで選択肢を移動
  const list = [...$('branches').children], i = list.indexOf(document.activeElement);
  const step = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[e.key];
  if (i < 0 || !step || resolving) return;
  e.preventDefault(); list[(i + step + list.length) % list.length].focus();
});

// ---- 全体検索 -----------------------------------------------------------
let searchTimer = 0, searchSeq = 0;
async function runSearch() {
  const q = $('q').value, seq = ++searchSeq;
  const on = q.trim() !== '';
  $('results').hidden = !on; $('branches').hidden = on; $('lead').hidden = on;
  if (!on) return;
  const data = {documents: await store.getAll('documents'), parts: await store.getAll('parts'), versions: await store.getAll('versions')};
  if (seq !== searchSeq) return;                // 入力が進んでいたら古い結果は捨てる
  const r = search(data, q), box = $('results'); box.replaceChildren();
  if (!r.total) { box.append(el('div', '見つかりません', 'none')); return; }
  const mark = (text, cls) => { const e = el('span', null, cls); for (const p of split(text, r.terms)) e.append(p.hit ? el('mark', p.text) : document.createTextNode(p.text)); return e; };
  for (const x of r.results) {
    const a = el('a'); a.href = x.href;
    a.append(el('span', x.kind, 'k'), mark(x.label, 'l'));
    if (x.kind !== 'DOC') a.append(mark(x.snippet, 's'));
    box.append(a);
  }
  if (r.total > r.results.length) box.append(el('div', 'ほか ' + (r.total - r.results.length) + '件。語を足して絞り込んでください。', 'none'));
}
$('q').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 120); });
$('q').addEventListener('keydown', e => {
  if (e.key === 'Escape') { $('q').value = ''; runSearch(); }
  else if (e.key === 'Enter') { const a = $('results').querySelector('a'); if (a) { e.preventDefault(); a.click(); } }
  else if (e.key === 'ArrowDown') { const a = $('results').querySelector('a'); if (a) { e.preventDefault(); a.focus(); } }
});
$('results').addEventListener('keydown', e => {
  const list = [...$('results').querySelectorAll('a')], i = list.indexOf(document.activeElement);
  if (i < 0) return;
  if (e.key === 'ArrowDown' && list[i + 1]) { e.preventDefault(); list[i + 1].focus(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); (list[i - 1] || $('q')).focus(); }
});
// 検索結果から開いた節へ移り、少しの間だけ枠を光らせる
function focusSection(id) {
  const ta = document.getElementById('sec-' + id);
  if (!ta) return;
  const box = ta.closest('.section');
  box.scrollIntoView({block: 'center', behavior: reduced.matches ? 'auto' : 'smooth'});
  box.classList.add('flash'); setTimeout(() => box.classList.remove('flash'), 1600);
}

// ---- 書く：文書一覧 -----------------------------------------------------
for (const [k, v] of Object.entries(DOC_KINDS)) $('newKind').append(new Option(v, k, false, k === 'abstract'));

async function renderDocList() {
  const docs = (await store.getAll('documents')).sort((a, b) => b.updated.localeCompare(a.updated));
  const ul = $('docList'); ul.replaceChildren();
  for (const d of docs) {
    const li = el('li'), a = el('a', d.title || '（無題）');
    a.href = '#doc/' + d.id;
    const total = d.sections.reduce((n, s) => n + count(s.body), 0);
    li.append(a, el('small', DOC_KINDS[d.kind] + ' · ' + total + '字 · 更新 ' + new Date(d.updated).toLocaleString('ja-JP')));
    ul.append(li);
  }
  $('docEmpty').hidden = docs.length > 0;
}
$('newDoc').onclick = async () => {
  const d = newDocument($('newKind').value, $('newTitle').value.trim());
  await store.put('documents', d, {touch: false});
  await backup.markChanged();
  $('newTitle').value = '';
  location.hash = '#doc/' + d.id;
};

// ---- 書く：本文（F6の最小形：節ごとの入力・自動保存・文字数） ----------
let current = null, saveTimer = 0, lastField = null;
async function renderDoc(id) {
  current = await store.get('documents', id);
  if (!current) return false;
  lastField = null;
  await renderSources();
  $('docTitle').value = current.title;
  $('docThesis').value = current.thesis;
  const box = $('sections'); box.replaceChildren();
  for (const s of current.sections) {
    const wrap = el('div', null, 'section'), lab = el('label'), c = el('span', '', 'count'), ta = el('textarea');
    lab.htmlFor = ta.id = 'sec-' + s.id;
    lab.append(document.createTextNode(s.title), c);
    ta.value = s.body;
    const upd = () => { c.textContent = count(ta.value) + '字' + (s.target ? ' / 目安 ' + s.target + '字' : ''); };
    // 保存のたびに current は読み直した新しいオブジェクトになるので、節はIDで引き直す（古い節に書いて変更を失わない）
    ta.oninput = () => { const sec = current.sections.find(x => x.id === s.id); if (sec) sec.body = ta.value; upd(); grow(ta); scheduleSave(); };
    ta.onfocus = () => { lastField = ta; };
    upd();
    wrap.append(lab, ta); box.append(wrap);
  }
  requestAnimationFrame(() => { for (const ta of document.querySelectorAll('[data-screen=doc] textarea')) grow(ta); });
  return true;
}
$('docTitle').oninput = () => { current.title = $('docTitle').value; scheduleSave(); };
$('docThesis').oninput = () => { current.thesis = $('docThesis').value; grow($('docThesis')); scheduleSave(); };
function scheduleSave() { clearTimeout(saveTimer); status('未保存…'); saveTimer = setTimeout(saveDoc, 600); }
async function saveDoc() {
  clearTimeout(saveTimer);
  if (!current) return;
  try {
    const okWrite = await store.put('documents', current);
    current = await store.get('documents', current.id) || current;
    await backup.markChanged();
    status(okWrite ? '保存済み · ' + new Date().toLocaleTimeString('ja-JP', {hour: '2-digit', minute: '2-digit'}) : '別のタブの新しい変更があるため保存しませんでした。開き直してください。', !okWrite);
  } catch (e) { status('保存に失敗しました。JSONバックアップを出力してください。', true); }
}
addEventListener('pagehide', () => { if (saveTimer) saveDoc(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) saveDoc(); });
$('deleteDoc').onclick = async () => {
  if (!current || !confirm('「' + (current.title || '無題') + '」を削除しますか？')) return;
  clearTimeout(saveTimer); saveTimer = 0;
  await store.remove('documents', current.id);
  await backup.markChanged();
  current = null; location.hash = '#write';
};

// ---- 書く：文献メモ（Biblioscopeの写し）から引用を挿入 --------------------
let sources = [];
async function renderSources() {
  sources = await store.getAll('sources');
  $('srcCount').textContent = '(' + sources.length + ')';
  renderSourceList();
}
function renderSourceList() {
  const ul = $('srcList'); ul.replaceChildren();
  const hits = bib.search(sources, $('srcQuery').value).slice(0, 100);
  for (const n of hits) {
    const li = el('li'), box = el('div', null, 'src'), head = el('b');
    if (n.priority) head.append(el('span', '★ ', 'star'));
    head.append(document.createTextNode(n.book + (n.author ? ' · ' + n.author : '')));
    box.append(head);
    const where = [n.volume, n.page, n.topic].filter(Boolean).join(' · ');
    if (where) box.append(el('p', where));
    const gist = n.quote || n.claim || n.concept;
    if (gist) box.append(el('p', gist.length > 90 ? gist.slice(0, 90) + '…' : gist));
    const btn = el('button', '引用を挿入');
    btn.onclick = () => insertSource(n);
    li.append(box, btn); ul.append(li);
  }
  if (!hits.length) ul.append(el('li', sources.length ? '該当するメモがありません。' : 'まだ同期していません。「EXPORT」の「Biblioscopeから同期」で取り込めます。', 'muted'));
}
$('srcQuery').oninput = renderSourceList;
// 最後に触れた節のカーソル位置へ入れる。まだどこにも触れていなければ「論点」の末尾
function insertSource(n) {
  const fields = [...document.querySelectorAll('#sections textarea')];
  const ta = fields.includes(lastField) ? lastField : fields[current.sections.findIndex(s => s.role === 'issues')] || fields[0];
  if (!ta) return;
  const text = bib.insertion(n), at = lastField === ta ? ta.selectionEnd : ta.value.length;
  ta.value = ta.value.slice(0, at) + text + ta.value.slice(at);
  ta.dispatchEvent(new Event('input'));
  ta.focus({preventScroll: false}); ta.setSelectionRange(at + text.length, at + text.length);
  lastField = ta;
}

// ---- 書き出す：JSONバックアップ・復元 -----------------------------------
async function renderBackup() {
  const last = await bib.lastSync(), n = (await store.getAll('sources')).length;
  $('syncInfo').textContent = last ? '最終同期：' + new Date(last).toLocaleString('ja-JP') + ' · 文献メモ ' + n + '件' : 'Biblioscopeとはまだ同期していません。';
  const s = await backup.backupState();
  $('backupInfo').textContent = s.last ? '最終バックアップ：' + new Date(s.last).toLocaleString('ja-JP') + '（' + (s.days ? s.days + '日前' : '今日') + '）' : 'JSONバックアップはまだありません。';
  $('backupInfo').className = s.warn ? 'status warn' : 'muted';
}
$('json').onclick = async () => { await backup.exportJSON(); await renderBackup(); await renderAlert(); };
$('import').onclick = () => $('file').click();
$('file').onchange = async () => {
  const f = $('file').files[0];
  $('file').value = '';
  if (!f) return;
  let plan;
  try { plan = await backup.planImport(await f.text()); }
  catch (e) { alert('JSONを読み込めませんでした。Amadeusのバックアップ形式を確認してください。\n' + e.message); return; }
  const names = {documents: '文書', parts: '論証部品', versions: '版', sources: '文献メモ'};
  let msg = plan.total + '件を読み込みます。';
  for (const [s, p] of Object.entries(plan.stores)) {
    if (!p.records.length && !p.removed) continue;
    msg += '\n' + names[s] + '：新規 ' + p.added + ' · 更新 ' + p.updated + (p.removed ? ' · 削除 ' + p.removed : '') + (p.blocked ? ' · 削除済みのため復活させない ' + p.blocked : '');
  }
  if (plan.bad) msg += '\n壊れていて読めない項目 ' + plan.bad + '件（スキップ）';
  if (!confirm(msg + '\n\n取り込みますか？')) return;
  await backup.applyImport(plan);
  status('復元しました');
  await route();
};

// ---- 書き出す：Biblioscopeから同期（片方向） -------------------------------
async function syncFrom(src) {
  const p = await bib.plan(src);
  const s = p.stores.sources;
  if (!s.added && !s.updated && !s.removed) {
    await bib.apply(p);   // 変化なしでも最終同期日時は残す
    status('Biblioscopeと同期済み（変更なし）');
    return renderBackup();
  }
  if (!confirm(bib.describe(p) + '\n\n同期しますか？')) return;
  await bib.apply(p);
  status('Biblioscopeから同期しました');
  await renderBackup(); await renderAlert();
}
$('syncLocal').onclick = async () => {
  let src;
  try { src = bib.readLocal(); } catch (e) { alert(e.message); return; }
  if (!src) { alert('この端末（このブラウザ）にはBiblioscopeのメモが見つかりません。\nホーム画面のアプリや別の端末で使っている場合は、Biblioscopeで「JSONバックアップ」を出力し、「BiblioscopeのJSONを読む」で取り込んでください。'); return; }
  await syncFrom(src);
};
$('syncFile').onclick = () => $('bibFile').click();
$('bibFile').onchange = async () => {
  const f = $('bibFile').files[0];
  $('bibFile').value = '';
  if (!f) return;
  let src;
  try { src = bib.parseJSON(await f.text()); }
  catch (e) { alert('JSONを読み込めませんでした。BiblioscopeのJSONバックアップを選んでください。\n' + e.message); return; }
  await syncFrom(src);
};

// ---- 設定・警告 ---------------------------------------------------------
async function renderSettings() {
  $('setStorage').textContent = store.storageOK ? 'この端末のブラウザ内（IndexedDB）' : '使えません（一時保存のみ）';
  const p = await navigator.storage?.persisted?.().catch(() => false);
  $('setPersist').textContent = p ? '許可済み（自動削除されにくい）' : '未許可（Safariではホーム画面に追加すると通りやすい）';
  $('setMotion').textContent = reduced.matches ? '視差効果を減らす：オン（簡易遷移）' : '通常';
}
async function renderAlert() {
  const msgs = [];
  if (!store.storageOK) msgs.push('端末内に保存できません。ページを閉じる前に「EXPORT」からJSONバックアップを出力してください。');
  else {
    const s = await backup.backupState();
    if (s.warn) msgs.push(s.last ? s.days + '日以上バックアップしていません。「EXPORT」からJSONバックアップを出力してください。' : 'まだJSONバックアップがありません。ブラウザのデータが消えると復元できません。');
  }
  $('alert').textContent = msgs.join(' ');
  $('alert').hidden = !msgs.length;
}

// ---- A-UI-01 起動演出（?splash=1 で必ず表示） ------------------------------
const SPLASH_SEEN = 'amadeus.splashShown';
async function splash() {
  const force = new URLSearchParams(location.search).has('splash');
  let seen = false; try { seen = sessionStorage.getItem(SPLASH_SEEN) === '1'; } catch {}
  if (!force && (!SPLASH.enabled || (SPLASH.oncePerLaunch && seen))) return;
  try { sessionStorage.setItem(SPLASH_SEEN, '1'); } catch {}
  const s = $('splash'); s.hidden = false;
  let skip;
  const skipped = new Promise(r => { skip = r; });
  s.addEventListener('pointerdown', skip, {once: true});
  addEventListener('keydown', skip, {once: true});
  await Promise.race([wait(reduced.matches ? 400 : SPLASH.ms), skipped]);
  removeEventListener('keydown', skip);
  s.classList.add('out'); await wait(reduced.matches ? 0 : 350); s.hidden = true;
}

// ---- 起動 ---------------------------------------------------------------
document.documentElement.style.setProperty('--fade', BRANCH.fadeMs + 'ms');
document.documentElement.style.setProperty('--enter', BRANCH.enterMs + 'ms');
document.documentElement.style.setProperty('--scale', BRANCH.scale);
addEventListener('hashchange', route);
store.onChange(async m => {
  if (!location.hash.startsWith('#doc/')) await route();
  else if (m?.store === 'sources') await renderSources(); // 文献メモの同期は本文に影響しない
  else status('別のタブで変更がありました', true);
});

await store.open();
status(store.storageOK ? '端末内保存が利用できます' : '端末内保存を確認できません。一時保存のみです', !store.storageOK);
await Promise.all([splash(), route()]); // 演出の裏で画面を用意しておく

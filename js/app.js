import * as store from './store.js';
import * as backup from './backup.js';
import {DOC_KINDS, newDocument, now} from './schema.js';
import {SPLASH, BRANCH, NEWS} from './config.js';
import {DEFAULT_KEYWORDS, parseKeywords, normalize as normalizeNews, rank} from './news.js';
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
  if (current && !(name === 'doc' && arg === current.id)) { await flushDoc(); current = null; } // 移る前に書き切る
  resetBranches();
  switch (name) {
    case 'write': await renderDocList(); show('write'); break;
    case 'doc': if (await renderDoc(arg)) { show('doc'); if (sub) focusSection(sub); } else location.hash = '#write'; break;
    case 'compose': case 'check': show(name); break;
    case 'export': await renderBackup(); show('export'); break;
    case 'settings': await renderSettings(); show('settings'); break;
    case 'news': show('news'); await renderNews(); break;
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
  $('results').hidden = !on; $('branches').hidden = on; $('lead').hidden = on; $('newsLink').hidden = on;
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
// 紅莉栖班レビュー A-R01・A-R02 を受けた保存の規則：
// - 編集中の文書オブジェクト current は保存後も差し替えない（入力欄と保存対象を同じものに保つ）
// - 入力ごとに edits を進め、保存は「その時点の写し」を書く。保存中に入力があれば続けてもう一度保存する
// - 保存は開いたときの版 base と保存先の版を照合する。別のタブが先に保存・削除していたら書かずに競合を知らせる
let current = null, base = '', edits = 0, savedEdits = 0, saving = null, saveTimer = 0, conflict = null;
const dirty = () => edits !== savedEdits;
async function renderDoc(id) {
  const d = await store.get('documents', id);
  if (!d) return false;
  current = d; base = d.updated; edits = savedEdits = 0; conflict = null;
  $('conflict').hidden = true;
  $('docTitle').value = current.title;
  $('docThesis').value = current.thesis;
  const box = $('sections'); box.replaceChildren();
  for (const s of current.sections) {
    const wrap = el('div', null, 'section'), lab = el('label'), c = el('span', '', 'count'), ta = el('textarea');
    lab.htmlFor = ta.id = 'sec-' + s.id;
    lab.append(document.createTextNode(s.title), c);
    ta.value = s.body;
    const upd = () => { c.textContent = count(ta.value) + '字' + (s.target ? ' / 目安 ' + s.target + '字' : ''); };
    ta.oninput = () => { s.body = ta.value; upd(); grow(ta); scheduleSave(); };
    upd();
    wrap.append(lab, ta); box.append(wrap);
  }
  requestAnimationFrame(() => { for (const ta of document.querySelectorAll('[data-screen=doc] textarea')) grow(ta); });
  return true;
}
$('docTitle').oninput = () => { current.title = $('docTitle').value; scheduleSave(); };
$('docThesis').oninput = () => { current.thesis = $('docThesis').value; grow($('docThesis')); scheduleSave(); };
function scheduleSave() {
  edits++;
  clearTimeout(saveTimer);
  if (conflict) return;                        // 競合中は自動保存しない（入力は画面に残る）
  status('未保存…');
  saveTimer = setTimeout(saveDoc, 600);
}
async function saveDoc() {
  clearTimeout(saveTimer); saveTimer = 0;
  if (!current || conflict || !dirty()) return;
  if (saving) { await saving; return saveDoc(); } // 保存中なら終わってから最新の入力を保存する
  const doc = current, snapEdits = edits, snap = structuredClone(doc);
  saving = (async () => {
    try {
      if (self.__slow) await wait(self.__slow);   // 試験用：保存中の入力を再現する
      const r = await store.putIfUnchanged('documents', snap, base);
      if (doc !== current) return;               // 保存中に別の文書へ移った
      if (r.ok) {
        base = doc.updated = r.updated; savedEdits = snapEdits;
        await backup.markChanged();
        if (dirty()) { status('未保存…'); clearTimeout(saveTimer); saveTimer = setTimeout(saveDoc, 600); }
        else status('保存済み · ' + new Date().toLocaleTimeString('ja-JP', {hour: '2-digit', minute: '2-digit'}));
      } else showConflict(r.reason);
    } catch (e) { status('保存に失敗しました。入力は画面に残っています。JSONバックアップを出力してください。', true); }
  })();
  try { await saving; } finally { saving = null; }
}
// 画面を離れる前に、保存待ち・保存中のものを書き切る
async function flushDoc() { if (saving) await saving; if (current && dirty() && !conflict) await saveDoc(); }
function showConflict(reason) {
  conflict = reason;
  $('conflictMsg').textContent = reason === 'deleted'
    ? 'この文書は別のタブで削除されました。この画面の入力は保存していません。'
    : 'この文書は別のタブで先に保存されました。上書きを防ぐため、この画面の入力は保存していません。';
  $('conflict').hidden = false;
  status('競合のため保存していません', true);
}
$('conflictCopy').onclick = async () => {        // 退避：この画面の内容を別の文書として保存する
  const t = now(), copy = {...structuredClone(current), id: crypto.randomUUID(), created: t, updated: t,
    title: (current.title || '無題') + '（競合コピー ' + new Date().toLocaleTimeString('ja-JP', {hour: '2-digit', minute: '2-digit'}) + '）'};
  await store.put('documents', copy, {touch: false});
  await backup.markChanged();
  savedEdits = edits; conflict = null; current = null;
  location.hash = '#doc/' + copy.id;
};
$('conflictReload').onclick = async () => {
  if (dirty() && !confirm('この画面の保存していない入力は消えます。最新を開き直しますか？\n（残したいときは「別の文書として保存」）')) return;
  const id = current.id; current = null;
  if (await renderDoc(id)) status('最新を開き直しました'); else location.hash = '#write';
};
// 別のタブで保存・削除されたとき：入力していなければ最新に追従し、入力中なら保存時に競合として扱う
async function onOtherTab(msg) {
  if (!location.hash.startsWith('#doc/') || !current) { await route(); return; }
  if (msg?.store !== 'documents') return;
  if (msg.id && msg.id !== current.id && !(msg.ids || []).includes(current.id)) return;
  const latest = await store.get('documents', current.id);
  if (latest && latest.updated === base) return;
  if (dirty() || saving) { if (!latest) showConflict('deleted'); else if (!saving) showConflict('changed'); return; }
  if (!latest) { showConflict('deleted'); return; }
  await renderDoc(current.id); status('別のタブの変更を反映しました');
}
addEventListener('pagehide', () => { flushDoc(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) flushDoc(); });
$('deleteDoc').onclick = async () => {
  if (!current || !confirm('「' + (current.title || '無題') + '」を削除しますか？')) return;
  clearTimeout(saveTimer); saveTimer = 0;
  if (saving) await saving;
  await store.remove('documents', current.id);
  await backup.markChanged();
  savedEdits = edits; current = null; location.hash = '#write';
};

// ---- 書き出す：JSONバックアップ・復元 -----------------------------------
async function renderBackup() {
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
  const names = {documents: '文書', parts: '論証部品', versions: '版'};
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

// ---- 哲学ニュース：研究分野の関心語で関連する記事を選ぶ ------------------
let news = null, newsAll = false, newsSeq = 0;
const kwText = async () => (await store.getMeta('newsKeywords')) ?? DEFAULT_KEYWORDS;
async function loadNews(force) {
  if (news && !force) return news;
  const r = await fetch(NEWS.url, {cache: force ? 'reload' : 'no-cache', credentials: 'omit', referrerPolicy: 'no-referrer'});
  if (!r.ok) throw Error('HTTP ' + r.status);
  return news = normalizeNews(await r.json());
}
async function renderNews(force = false) {
  const seq = ++newsSeq, list = $('newsList');
  const ta = $('newsKeywords'); if (!ta.dataset.loaded) { ta.value = await kwText(); ta.dataset.loaded = '1'; }
  $('newsRel').setAttribute('aria-pressed', String(!newsAll)); $('newsAll').setAttribute('aria-pressed', String(newsAll));
  if (!news || force) { $('newsInfo').textContent = '読み込み中…'; list.replaceChildren(); }
  let data;
  try { data = await loadNews(force); }
  catch (e) { if (seq === newsSeq) $('newsInfo').textContent = 'ニュースを読み込めませんでした（オフライン、または初回の取得前）。'; return; }
  if (seq !== newsSeq) return;
  const kws = parseKeywords(await kwText());
  const ranked = rank(data.items, kws, newsAll), relCount = newsAll ? rank(data.items, kws).length : ranked.length;
  const ok = data.sources.filter(s => s.ok).length;
  $('newsInfo').textContent = (data.generated ? new Date(data.generated).toLocaleString('ja-JP', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'}) + ' 取得 · ' : '')
    + (data.sources.length ? data.sources.length + '誌中' + ok + '誌 · ' : '') + '関連 ' + relCount + '件 / 全 ' + data.items.length + '件';
  list.replaceChildren();
  for (const x of ranked.slice(0, NEWS.shown)) {
    const li = el('li'), a = el('a', x.title);
    a.href = x.link; a.target = '_blank'; a.rel = 'noopener noreferrer';
    const meta = el('small', [x.source, x.date && new Date(x.date).toLocaleDateString('ja-JP')].filter(Boolean).join(' · '));
    li.append(a, meta);
    if (x.hits.length) { const h = el('div'); for (const t of x.hits) h.append(el('span', t, 'hit')); li.append(h); }
    if (x.summary) li.append(el('p', x.summary.length > 160 ? x.summary.slice(0, 160) + '…' : x.summary, 's'));
    list.append(li);
  }
  if (!ranked.length) list.append(el('li', newsAll ? '記事がありません。' : '関心語に当たる記事はありません。「すべて」で全件を見られます。', 'muted'));
}
$('newsRel').onclick = () => { newsAll = false; renderNews(); };
$('newsAll').onclick = () => { newsAll = true; renderNews(); };
$('newsReload').onclick = () => renderNews(true);
$('newsKwSave').onclick = async () => { await store.setMeta('newsKeywords', $('newsKeywords').value); status('関心語を保存しました'); renderNews(); };
$('newsKwReset').onclick = async () => { $('newsKeywords').value = DEFAULT_KEYWORDS; await store.setMeta('newsKeywords', null); status('関心語を既定に戻しました'); renderNews(); };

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
store.onChange(onOtherTab);

await store.open();
status(store.storageOK ? '端末内保存が利用できます' : '端末内保存を確認できません。一時保存のみです', !store.storageOK);
await Promise.all([splash(), route()]); // 演出の裏で画面を用意しておく

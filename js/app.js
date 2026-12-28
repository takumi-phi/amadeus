import * as store from './store.js';
import * as backup from './backup.js';
import {DOC_KINDS, PART_TYPES, PART_STATUSES, RELATIONS, newDocument, uid, now, parseTags} from './schema.js';
import {buildTree, partName, EDGE} from './tree.js';
import {SPLASH, BRANCH, NEWS} from './config.js';
import {DEFAULT_KEYWORDS, parseKeywords, normalize as normalizeNews, rank, usedTags, splitIdea} from './news.js';
import * as aws from './cards.js';
import {search, split, memoTitle} from './search.js';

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

// A-R04：移動を取り消して元の編集画面に戻す。行き先は pendingMove に覚え、「入力を破棄して移動」で続けられる
let pendingMove = '';
function holdMove(kind, id, show) {
  pendingMove = location.hash || '#';
  history.replaceState(null, '', '#' + kind + '/' + id); // hashchange を起こさずに元の画面のURLへ戻す
  show(null, true);
}
async function route() {
  const [name, arg, sub] = location.hash.slice(1).split('/');
  // 移る前に書き切る。競合・保存失敗で書けない入力が残るときは移動を取り消し、編集画面と入力を保つ（A-R04）
  if (current && !(name === 'doc' && arg === current.id)) {
    if (await flushDoc() !== 'ok') { holdMove('doc', current.id, showConflict); return; }
    current = null;
  }
  if (part && !(name === 'part' && arg === part.id)) {
    if (await flushPart() !== 'ok') { holdMove('part', part.id, showPartConflict); return; }
    part = null;
  }
  if (memo && !(name === 'memo' && arg === memo.id)) {
    if (await flushMemo() !== 'ok') { holdMove('memo', memo.id, showMemoConflict); return; }
    memo = null;
  }
  pendingMove = '';
  resetBranches();
  switch (name) {
    case 'write': await renderDocList(); show('write'); break;
    case 'doc': if (await renderDoc(arg)) { show('doc'); if (sub) focusSection(sub); } else location.hash = '#write'; break;
    case 'compose': await renderBuild(arg); show('compose'); break;
    case 'cards': if (await renderCards(arg)) show('cards'); else location.hash = '#compose'; break;
    case 'part': if (await renderPart(arg)) show('part'); else location.hash = '#compose'; break;
    case 'check': show(name); break;
    case 'export': await renderBackup(); show('export'); break;
    case 'settings': await renderSettings(); show('settings'); break;
    case 'news': show('news'); await renderNews(); break;
    case 'memo':
      if (!arg) { await renderMemoList(); show('memo'); }
      else if (await renderMemo(arg)) show('memoedit'); else location.hash = '#memo';
      break;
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
  $('results').hidden = !on; $('branches').hidden = on; $('lead').hidden = on; $('subLinks').hidden = on;
  if (!on) return;
  const data = {documents: await store.getAll('documents'), parts: await store.getAll('parts'), versions: await store.getAll('versions'), memos: await store.getAll('memos')};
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
  current = d; base = d.updated; edits = savedEdits = 0;
  hideConflict();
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
  if (conflict && conflict !== 'error') return; // 競合中は自動保存しない（入力は画面に残る）。保存失敗なら入力のたびに再試行する
  status('未保存…');
  saveTimer = setTimeout(saveDoc, 600);
}
async function saveDoc() {
  clearTimeout(saveTimer); saveTimer = 0;
  if (!current || (conflict && conflict !== 'error') || !dirty()) return;
  if (saving) { await saving; return saveDoc(); } // 保存中なら終わってから最新の入力を保存する
  const doc = current, snapEdits = edits, snap = structuredClone(doc);
  saving = (async () => {
    try {
      if (self.__slow) await wait(self.__slow);   // 試験用：保存中の入力を再現する
      const r = await store.putIfUnchanged('documents', snap, base);
      if (doc !== current) return;               // 保存中に別の文書へ移った
      if (r.ok) {
        base = doc.updated = r.updated; savedEdits = snapEdits;
        if (conflict === 'error') hideConflict();
        await backup.markChanged();
        if (dirty()) { status('未保存…'); clearTimeout(saveTimer); saveTimer = setTimeout(saveDoc, 600); }
        else status('保存済み · ' + new Date().toLocaleTimeString('ja-JP', {hour: '2-digit', minute: '2-digit'}));
      } else showConflict(r.reason);
    } catch (e) { if (doc === current) showConflict('error'); }
  })();
  try { await saving; } finally { saving = null; }
}
// 画面を離れる前に、保存待ち・保存中のものを書き切る。結果を返す：'ok' か、書けずに残った理由（A-R04）
async function flushDoc() {
  if (saving) await saving;
  if (current && dirty() && (!conflict || conflict === 'error')) await saveDoc();
  return !current || !dirty() ? 'ok' : (conflict || 'error');
}
const MSG = {
  deleted: 'は別のタブで削除されました。この画面の入力は保存していません。',
  changed: 'は別のタブで先に保存されました。上書きを防ぐため、この画面の入力は保存していません。',
  error: 'を保存できませんでした（端末の保存領域を確認してください）。入力は画面に残っています。',
};
const HELD = ' 保存していない入力があるため、移動を止めました。';
// reason を省くと今の理由のまま。held なら移動を止めたことを添え、「入力を破棄して移動」を出す
function showConflict(reason, held = false) {
  if (reason) conflict = reason;
  $('conflictMsg').textContent = 'この文書' + MSG[conflict] + (held ? HELD : '');
  $('conflictRetry').hidden = conflict !== 'error';
  $('conflictLeave').hidden = !held;
  $('conflict').hidden = false;
  status(conflict === 'error' ? '保存に失敗しました' : '競合のため保存していません', true);
}
function hideConflict() { conflict = null; $('conflict').hidden = true; $('conflictLeave').hidden = true; }
// 移動を止めていたら、片づいたあとで元の行き先へ進む
function resumeMove() { const to = pendingMove; pendingMove = ''; if (to && to !== location.hash) location.hash = to; }
$('conflictRetry').onclick = async () => {
  await saveDoc();
  if (!dirty()) { hideConflict(); resumeMove(); }
};
$('conflictLeave').onclick = () => {
  if (!confirm('この画面の保存していない入力を破棄して移動しますか？\n（残したいときは「別の文書として保存」）')) return;
  clearTimeout(saveTimer); savedEdits = edits; hideConflict(); current = null; resumeMove();
};
$('conflictCopy').onclick = async () => {        // 退避：この画面の内容を別の文書として保存する
  const t = now(), copy = {...structuredClone(current), id: crypto.randomUUID(), created: t, updated: t,
    title: (current.title || '無題') + '（競合コピー ' + new Date().toLocaleTimeString('ja-JP', {hour: '2-digit', minute: '2-digit'}) + '）'};
  try { if (!(await store.put('documents', copy, {touch: false}))) throw Error('書けない'); }
  catch { status('退避に失敗しました。入力は画面に残っています。', true); return; } // 退避できなければ何も捨てない
  await backup.markChanged();
  pendingMove = '';
  savedEdits = edits; hideConflict(); current = null;
  location.hash = '#doc/' + copy.id;
};
$('conflictReload').onclick = async () => {
  if (dirty() && !confirm('この画面の保存していない入力は消えます。最新を開き直しますか？\n（残したいときは「別の文書として保存」）')) return;
  const id = current.id; current = null; pendingMove = '';
  if (await renderDoc(id)) status('最新を開き直しました'); else location.hash = '#write';
};
// 別のタブで保存・削除されたとき：入力していなければ最新に追従し、入力中なら保存時に競合として扱う
async function onOtherTab(msg) {
  if (location.hash.startsWith('#part/') && part) { await onOtherTabPart(msg); return; }
  if (location.hash.startsWith('#memo/') && memo) { await onOtherTabMemo(msg); return; }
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
// 書けない入力が残ったまま閉じようとしたら止める（A-R04）
addEventListener('beforeunload', e => {
  if ((current && dirty() && conflict) || (part && partDirty() && partConflict) || (memo && memoDirty() && memoConflict)) { e.preventDefault(); e.returnValue = ''; }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) flushDoc(); });
$('deleteDoc').onclick = async () => {
  if (!current || !confirm('「' + (current.title || '無題') + '」を削除しますか？')) return;
  clearTimeout(saveTimer); saveTimer = 0;
  if (saving) await saving;
  await store.remove('documents', current.id);
  const parts = (await store.getAll('parts')).filter(p => p.docId === current.id); // 文書の論証部品も消す
  await store.removeMany('parts', Object.fromEntries(parts.map(p => [p.id, now()])));
  await backup.markChanged();
  savedEdits = edits; current = null; location.hash = '#write';
};

// ---- 組む：論証部品と論証マップ（F2） ---------------------------------
// 部品の関係は schema の RELATIONS（依る・定義する・反論する・応答する）で、関係を持つ側の部品に保存する。
// 追加フォームの「根拠になる」だけは向きが逆で、つなぐ先の部品に「依る」を足す。
const REL_HINT = {依る: 'この部品が依る先', 定義する: 'この部品が定義するもの', 反論する: 'この部品が反論する先', 応答する: 'この部品が応答する先'};
const SUPPORTS = '根拠になる';
const DEFAULT_REL = {定義: '定義する', 公理: SUPPORTS, 前提: SUPPORTS, 命題: SUPPORTS, 論証: SUPPORTS, 想定反論: '反論する', 応答: '応答する'};
for (const t of PART_TYPES) { $('newPartType').append(new Option(t, t)); $('partType').append(new Option(t, t)); }
for (const s of PART_STATUSES) $('partStatus').append(new Option(s, s));
$('newPartRel').append(new Option('（つながない）', ''), new Option('根拠になる：つなぐ先がこの部品に依る', SUPPORTS));
for (const r of RELATIONS) { $('newPartRel').append(new Option(r + '：' + REL_HINT[r], r)); $('relType').append(new Option(r, r)); }

let buildDocId = '', buildParts = [];
const docParts = async docId => (await store.getAll('parts')).filter(p => p.docId === docId);
const partOptions = (sel, parts, except = '') => {
  const keep = sel.value; sel.replaceChildren();
  for (const p of parts) if (p.id !== except) sel.append(new Option('〔' + p.type + '〕' + partName(p, 24), p.id));
  if ([...sel.options].some(o => o.value === keep)) sel.value = keep;
  sel.disabled = !sel.options.length;
};

async function renderBuild(docId) {
  const docs = (await store.getAll('documents')).sort((a, b) => b.updated.localeCompare(a.updated));
  $('buildEmpty').hidden = docs.length > 0; $('buildBody').hidden = !docs.length;
  if (!docs.length) return;
  buildDocId = docs.some(d => d.id === docId) ? docId : docs.some(d => d.id === buildDocId) ? buildDocId : docs[0].id;
  const sel = $('buildDoc'); sel.replaceChildren();
  for (const d of docs) sel.append(new Option(d.title || '（無題）', d.id, false, d.id === buildDocId));
  sel.value = buildDocId;
  buildParts = await docParts(buildDocId);
  renderTree(buildParts);
  partOptions($('newPartTo'), buildParts);
  $('toCards').href = '#cards/' + buildDocId;
}
$('buildDoc').onchange = () => { location.hash = '#compose/' + $('buildDoc').value; };

function renderTree(parts) {
  const {roots, orphans, cycles} = buildTree(parts);
  const box = $('tree'); box.replaceChildren();
  $('treeEmpty').hidden = parts.length > 0;
  $('treeCycle').hidden = !cycles;
  $('treeCycle').textContent = cycles ? '循環している関係が' + cycles + '箇所あります（↻ の印）。' : '';
  if (roots.length) box.append(treeList(roots));
  else if (parts.length) box.append(el('p', 'テーゼがまだありません。種類「テーゼ」の部品を作ると、そこから枝が伸びる。', 'muted small'));
  if (orphans.length) {
    box.append(el('h3', 'テーゼにつながっていない部品', 'orphan-head'));
    box.append(treeList(orphans));
  }
}
function treeList(nodes) {
  const ul = el('ul', null, 'branchlist');
  for (const n of nodes) ul.append(treeNode(n));
  return ul;
}
function treeNode(n) {
  const li = el('li', null, 'node');
  li.dataset.status = n.part.status;
  li.dataset.type = n.part.type;
  const row = el('span', null, 'node-row');
  const sameAsType = {定義する: '定義', 反論する: '想定反論', 応答する: '応答'}[n.rel] === n.part.type; // 「定義 定義」のような重複は出さない
  if (n.rel && !sameAsType) row.append(el('span', EDGE[n.rel], 'rel rel-' + EDGE[n.rel]));
  else if (n.rel) row.classList.add('rel-' + EDGE[n.rel]);
  row.append(el('span', n.part.type, 'ptype'));
  const a = el('a', partName(n.part)); a.href = '#part/' + n.part.id;
  row.append(a);
  if (n.part.status !== '種') row.append(el('span', n.part.status, 'pstatus'));
  if (n.cycle) row.append(el('span', '↻ 循環', 'mark-cycle'));
  else if (n.repeat) row.append(el('span', '既出', 'mark-repeat'));
  if (n.children.length) {
    const d = el('details'); d.open = true;
    const s = el('summary'); s.append(row, el('span', String(n.children.length), 'kids'));
    d.append(s, treeList(n.children));
    li.append(d);
  } else { row.classList.add('leaf'); li.append(row); }
  return li;
}
$('treeOpen').onclick = () => { for (const d of $('tree').querySelectorAll('details')) d.open = true; };
$('treeClose').onclick = () => { for (const d of $('tree').querySelectorAll('details')) d.open = false; };
$('newPartType').onchange = () => { $('newPartRel').value = DEFAULT_REL[$('newPartType').value] || ''; };
$('newPartRel').value = '';

$('newPart').onclick = async () => {
  const text = $('newPartText').value.trim(), label = $('newPartLabel').value.trim();
  if (!text && !label) { status('見出しか内容を入れてください', true); $('newPartText').focus(); return; }
  const t = now(), rel = $('newPartRel').value, to = $('newPartTo').value;
  const p = {id: uid(), created: t, updated: t, docId: buildDocId, type: $('newPartType').value, status: '種', label, text, sectionId: '', relations: []};
  if (rel && to && rel !== SUPPORTS) p.relations.push({type: rel, to});
  await store.put('parts', p, {touch: false});
  if (rel === SUPPORTS && to) await updatePart(to, x => { x.relations.push({type: '依る', to: p.id}); });
  await backup.markChanged();
  $('newPartText').value = ''; $('newPartLabel').value = '';
  status('部品を追加しました');
  await renderBuild(buildDocId);
  $('newPartTo').value = rel ? to : p.id; // 続けて同じ先に足しやすくする
};

// ---- 組む：AWS のカードから部品を作る ----------------------------------
// カードは写しとして取り込む。元のカードのIDを部品の card に残し、同じ文書に二度入れない
const PICK_STEP = 30;
let pickDoc = '', picks = new Map(), pickShown = PICK_STEP, pickSeq = 0;
async function renderCards(docId) {
  const doc = docId && await store.get('documents', docId); if (!doc) return false;
  if (pickDoc !== docId) { picks = new Map(); $('cardsQ').value = ''; }
  pickDoc = docId; pickShown = PICK_STEP;
  $('cardsBack').href = '#compose/' + docId; $('cardsDoc').textContent = '取り込み先：' + (doc.title || '（無題）');
  await drawCards();
  if (await aws.getLink()) refreshCards();   // 控えを先に見せ、裏で読み直す
  return true;
}
async function refreshCards() {
  const seq = ++pickSeq; let bad = '';
  $('cardsInfo').textContent = 'カードを読み直しています…';
  try { await aws.refresh(); } catch (e) { bad = e.message; }
  if (seq === pickSeq && location.hash === '#cards/' + pickDoc) await drawCards(bad);
}
const cardsAt = t => t ? new Date(t).toLocaleString('ja-JP', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'}) : '';
async function drawCards(bad = '') {
  const link = await aws.getLink(), {cards, at} = await aws.cached(), info = $('cardsInfo');
  info.className = bad ? 'status warn' : 'muted'; $('cardsBody').hidden = !link || !cards.length;
  if (!link) { const a = el('a', 'SETTINGS の「AWS とつなぐ」'); a.href = '#settings'; info.replaceChildren('まだ AWS とつないでいない。', a, 'から始める。'); return; }
  info.textContent = bad ? bad + (at ? '（' + cardsAt(at) + ' に読んだカードを出している）' : '') : cards.length ? 'カード ' + cards.length + '枚（' + cardsAt(at) + '）' : 'AWS にカードがまだない。';
  const byCard = new Map(cards.map(c => [c.id, c])), done = new Map((await docParts(pickDoc)).filter(p => p.card).map(p => [p.card, p]));
  for (const id of picks.keys()) if (!byCard.has(id) || done.has(id)) picks.delete(id);
  const hit = aws.filterCards(cards, $('cardsQ').value), ul = $('cardsList'); ul.replaceChildren();
  for (const c of hit.slice(0, pickShown)) ul.append(pickItem(c, byCard, done.get(c.id)));
  if (!hit.length) ul.append(el('li', '当てはまるカードがない。', 'muted'));
  $('cardsMore').hidden = hit.length <= pickShown;
  pickCount();
}
function pickItem(c, byCard, made) {
  const li = el('li'), lab = el('label'), box = el('span'), src = aws.sourceText(c.source);
  const against = c.counter.map(id => byCard.get(id)).filter(Boolean).map(x => '「' + memoTitle(x, 20) + '」への反論');
  box.append(el('span', c.text, 'ptext'), el('small', [aws.kindName(c), src, ...against].filter(Boolean).join(' · ')));
  if (made) { const a = el('a', '取り込み済み', 'small'); a.href = '#part/' + made.id; li.className = 'made'; li.append(box, a); return li; }
  const ck = el('input'), sel = el('select'); ck.type = 'checkbox'; ck.checked = picks.has(c.id);
  for (const t of PART_TYPES) sel.append(new Option(t, t));
  sel.value = picks.get(c.id) || aws.suggest(c); sel.hidden = !ck.checked; sel.setAttribute('aria-label', '部品の種類');
  ck.onchange = () => { ck.checked ? picks.set(c.id, sel.value) : picks.delete(c.id); sel.hidden = !ck.checked; pickCount(); };
  sel.onchange = () => picks.set(c.id, sel.value);
  lab.append(ck, box); li.append(lab, sel); return li;
}
const pickCount = () => { $('cardsAdd').disabled = !picks.size; $('cardsAdd').textContent = picks.size ? picks.size + '枚を部品にする' : 'カードを選ぶ'; };
$('cardsQ').oninput = () => { pickShown = PICK_STEP; drawCards(); };
$('cardsMore').onclick = () => { pickShown += PICK_STEP; drawCards(); };
$('cardsAdd').onclick = async () => {
  $('cardsAdd').disabled = true;
  const {cards} = await aws.cached(), byCard = new Map(cards.map(c => [c.id, c]));
  const chosen = [...picks].filter(([id]) => byCard.has(id)).map(([id, type]) => ({card: byCard.get(id), type}));
  const {add, link} = aws.plan(chosen, await docParts(pickDoc), cards, pickDoc, now(), uid);
  try { if (await store.putMany('parts', add) !== add.length) throw Error('書けない'); }
  catch { status('部品を作れませんでした', true); await drawCards(); return; }
  for (const l of link) await updatePart(l.id, p => { if (!p.relations.some(r => r.type === '反論する' && r.to === l.to)) p.relations.push({type: '反論する', to: l.to}); });
  await backup.markChanged(); picks = new Map();
  status(add.length + '枚を部品にしました'); location.hash = '#compose/' + pickDoc;
};
async function renderPartCard() {
  const id = part.card; $('partCard').hidden = !id; $('partCard').open = false; if (!id) return;
  const c = (await aws.cached()).cards.find(x => x.id === id);
  $('partCardText').textContent = c ? c.text : 'この端末に控えがない。AWS で消したか、つながりを解除している。';
  $('partCardMeta').textContent = c ? [aws.kindName(c), aws.sourceText(c.source), c.created && memoDate(c.created)].filter(Boolean).join(' · ') : '';
}

// ---- 組む：部品の編集 ---------------------------------------------------
// 文書の本文と同じ保存の規則（A-R01・A-R02）：編集中の部品 part は保存後も差し替えず、
// 開いたときの版 partBase と保存先の版を照合して書く。別のタブが先に保存・削除していたら書かずに知らせる。
let part = null, partBase = '', partEdits = 0, partSavedEdits = 0, partSaving = null, partTimer = 0, partConflict = null;
const partDirty = () => partEdits !== partSavedEdits;

// 開いていない部品の関係だけを書き換える（読む→変える→版を照合して書く。別のタブと重なったら読み直してやり直す）
async function updatePart(id, fn) {
  for (let i = 0; i < 3; i++) {
    const p = await store.get('parts', id);
    if (!p) return false;
    fn(p);
    const r = await store.putIfUnchanged('parts', p, p.updated);
    if (r.ok) return true;
    if (r.reason === 'deleted') return false;
  }
  return false;
}

async function renderPart(id) {
  const p = await store.get('parts', id);
  if (!p) return false;
  part = p; partBase = p.updated; partEdits = partSavedEdits = 0;
  hidePartConflict();
  buildDocId = part.docId;
  $('partBack').href = '#compose/' + part.docId;
  $('partType').value = part.type; $('partStatus').value = part.status;
  $('partLabel').value = part.label; $('partText').value = part.text;
  const doc = await store.get('documents', part.docId);
  const sec = $('partSection'); sec.replaceChildren(new Option('（割り当てない）', ''));
  for (const s of doc?.sections || []) sec.append(new Option(s.title, s.id));
  sec.value = (doc?.sections || []).some(s => s.id === part.sectionId) ? part.sectionId : '';
  await renderPartCard(); await renderPartRels();
  requestAnimationFrame(() => grow($('partText')));
  return true;
}
// 関係の一覧だけを描き直す（編集中の入力には触れない）
async function renderPartRels() {
  if (!part) return;
  const me = part, parts = await docParts(me.docId), byId = new Map(parts.map(p => [p.id, p]));
  partOptions($('relTo'), parts, me.id);
  $('addRel').disabled = $('relTo').disabled;
  const out = $('partRels'); out.replaceChildren();
  me.relations.forEach((r, i) => {
    if (!byId.has(r.to)) return;
    out.append(relItem(r.type + ' → ', byId.get(r.to), () => { me.relations.splice(i, 1); changePart(true); renderPartRels(); }));
  });
  if (!out.children.length) out.append(el('li', 'まだ関係はありません。', 'muted'));
  const inc = $('partIncoming'); inc.replaceChildren();
  for (const p of parts) for (const r of p.relations) {
    if (r.to !== me.id || p.id === me.id) continue;
    inc.append(relItem('', p, async () => {
      await updatePart(p.id, x => { x.relations = x.relations.filter(y => !(y.type === r.type && y.to === me.id)); });
      await backup.markChanged(); await renderPartRels();
    }, ' が ' + r.type));
  }
  if (!inc.children.length) inc.append(el('li', 'ありません。', 'muted'));
}
function relItem(before, target, onRemove, after = '') {
  const li = el('li'), a = el('a', '〔' + target.type + '〕' + partName(target, 30)), x = el('button', '外す', 'small-btn');
  a.href = '#part/' + target.id;
  li.append(document.createTextNode(before), a, document.createTextNode(after), x);
  x.onclick = onRemove;
  return li;
}
for (const [id, key] of [['partType', 'type'], ['partStatus', 'status'], ['partSection', 'sectionId']]) $(id).onchange = () => { part[key] = $(id).value; changePart(true); };
$('partLabel').oninput = () => { part.label = $('partLabel').value; changePart(); };
$('partText').oninput = () => { part.text = $('partText').value; grow($('partText')); changePart(); };
$('addRel').onclick = () => {
  const r = {type: $('relType').value, to: $('relTo').value};
  if (!r.to || part.relations.some(x => x.type === r.type && x.to === r.to)) return;
  part.relations.push(r); changePart(true); renderPartRels();
};
// 入力ごとに呼ぶ。選択肢・関係の変更はすぐ、文字の入力は少し待ってから保存する
function changePart(immediate = false) {
  partEdits++;
  clearTimeout(partTimer);
  if (partConflict && partConflict !== 'error') return; // 競合中は自動保存しない。保存失敗なら入力のたびに再試行する
  status('未保存…');
  if (immediate) savePart(); else partTimer = setTimeout(savePart, 600);
}
async function savePart() {
  clearTimeout(partTimer); partTimer = 0;
  if (!part || (partConflict && partConflict !== 'error') || !partDirty()) return;
  if (partSaving) { await partSaving; return savePart(); } // 保存中なら終わってから最新の入力を保存する
  const p = part, snapEdits = partEdits, snap = structuredClone(p);
  partSaving = (async () => {
    try {
      if (self.__slow) await wait(self.__slow);   // 試験用：保存中の入力を再現する
      const r = await store.putIfUnchanged('parts', snap, partBase);
      if (p !== part) return;                     // 保存中に別の画面へ移った
      if (r.ok) {
        partBase = p.updated = r.updated; partSavedEdits = snapEdits;
        if (partConflict === 'error') hidePartConflict();
        await backup.markChanged();
        if (partDirty()) { status('未保存…'); clearTimeout(partTimer); partTimer = setTimeout(savePart, 600); }
        else status('保存済み · ' + new Date().toLocaleTimeString('ja-JP', {hour: '2-digit', minute: '2-digit'}));
      } else showPartConflict(r.reason);
    } catch (e) { if (p === part) showPartConflict('error'); }
  })();
  try { await partSaving; } finally { partSaving = null; }
}
async function flushPart() {
  if (partSaving) await partSaving;
  if (part && partDirty() && (!partConflict || partConflict === 'error')) await savePart();
  return !part || !partDirty() ? 'ok' : (partConflict || 'error');
}
function showPartConflict(reason, held = false) {
  if (reason) partConflict = reason;
  $('partConflictMsg').textContent = 'この部品' + MSG[partConflict] + (held ? HELD : '');
  $('partConflictRetry').hidden = partConflict !== 'error';
  $('partConflictLeave').hidden = !held;
  $('partConflict').hidden = false;
  status(partConflict === 'error' ? '保存に失敗しました' : '競合のため保存していません', true);
}
function hidePartConflict() { partConflict = null; $('partConflict').hidden = true; $('partConflictLeave').hidden = true; }
$('partConflictRetry').onclick = async () => {
  await savePart();
  if (!partDirty()) { hidePartConflict(); resumeMove(); }
};
$('partConflictLeave').onclick = () => {
  if (!confirm('この画面の保存していない入力を破棄して移動しますか？\n（残したいときは「別の部品として保存」）')) return;
  clearTimeout(partTimer); partSavedEdits = partEdits; hidePartConflict(); part = null; resumeMove();
};
$('partConflictCopy').onclick = async () => {    // 退避：この画面の内容を別の部品として保存する
  const t = now(), copy = {...structuredClone(part), id: uid(), created: t, updated: t,
    label: (part.label || partName(part, 16)) + '（競合コピー ' + new Date().toLocaleTimeString('ja-JP', {hour: '2-digit', minute: '2-digit'}) + '）'};
  try { if (!(await store.put('parts', copy, {touch: false}))) throw Error('書けない'); }
  catch { status('退避に失敗しました。入力は画面に残っています。', true); return; }
  await backup.markChanged();
  pendingMove = '';
  partSavedEdits = partEdits; hidePartConflict(); part = null;
  location.hash = '#part/' + copy.id;
};
$('partConflictReload').onclick = async () => {
  if (partDirty() && !confirm('この画面の保存していない入力は消えます。最新を開き直しますか？\n（残したいときは「別の部品として保存」）')) return;
  const id = part.id, docId = part.docId; part = null; pendingMove = '';
  if (await renderPart(id)) status('最新を開き直しました'); else location.hash = '#compose/' + docId;
};
// 別のタブで部品が保存・削除されたとき：この部品なら文書と同じ扱い、ほかの部品なら関係の一覧だけ描き直す
async function onOtherTabPart(msg) {
  if (msg?.store !== 'parts') return;
  const mine = (!msg.id && !msg.ids) || msg.id === part.id || (msg.ids || []).includes(part.id);
  if (!mine) { await renderPartRels(); return; }
  const latest = await store.get('parts', part.id);
  if (latest && latest.updated === partBase) return;
  if (partDirty() || partSaving) { if (!latest) showPartConflict('deleted'); else if (!partSaving) showPartConflict('changed'); return; }
  if (!latest) { showPartConflict('deleted'); return; }
  await renderPart(part.id); status('別のタブの変更を反映しました');
}
addEventListener('pagehide', () => { flushPart(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) flushPart(); });
$('deletePart').onclick = async () => {
  if (!part || !confirm('「' + partName(part) + '」を削除しますか？ この部品への関係も外れます。')) return;
  clearTimeout(partTimer); partTimer = 0;
  if (partSaving) await partSaving;
  const id = part.id, docId = part.docId;
  for (const p of await docParts(docId)) if (p.id !== id && p.relations.some(r => r.to === id)) await updatePart(p.id, x => { x.relations = x.relations.filter(r => r.to !== id); });
  await store.remove('parts', id);
  await backup.markChanged();
  partSavedEdits = partEdits; part = null; location.hash = '#compose/' + docId;
};

// ---- 哲学メモ：思考の断片をすぐ書き留め、あとで文書・論証部品へつなぐ ------------
// 編集画面の保存は本文・論証部品と同じ規則（A-R01・A-R02・A-R04）：編集中のメモ memo は保存後も差し替えず、
// 開いたときの版 memoBase を照合して書く。競合・保存失敗で書けない入力が残るときは移動を止める。
let memoFilter = '';
const memoDate = t => new Date(t).toLocaleString('ja-JP', {year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'});
const memoRest = m => { const lines = m.text.split('\n'), i = lines.findIndex(l => l.trim()); return lines.slice(i + 1).join(' ').replace(/\s+/g, ' ').trim(); };

async function renderMemoList() {
  const memos = (await store.getAll('memos')).sort((a, b) => b.created.localeCompare(a.created));
  const docs = new Map((await store.getAll('documents')).map(d => [d.id, d.title || '（無題）']));
  const tags = [...new Set(memos.flatMap(m => m.tags))].sort((a, b) => a.localeCompare(b, 'ja'));
  if (!tags.includes(memoFilter)) memoFilter = '';
  const tb = $('memoTags'); tb.replaceChildren();
  for (const t of tags) { const b = el('button', '#' + t, 'tag'); b.dataset.tag = t; b.setAttribute('aria-pressed', String(t === memoFilter)); tb.append(b); }
  tb.hidden = !tags.length;
  const shown = memoFilter ? memos.filter(m => m.tags.includes(memoFilter)) : memos;
  const ul = $('memoList'); ul.replaceChildren();
  for (const m of shown) {
    const li = el('li'), a = el('a', memoTitle(m, 60));
    a.href = '#memo/' + m.id;
    li.append(a);
    const rest = memoRest(m);
    if (rest) li.append(el('p', TeXText.cut(rest, 120), 's'));
    const meta = [memoDate(m.created)];
    if (m.tags.length) meta.push(m.tags.map(t => '#' + t).join(' '));
    if (docs.has(m.docId)) meta.push('→ ' + docs.get(m.docId));
    if (m.partId) meta.push('部品化済み');
    li.append(el('small', meta.join(' · ')));
    ul.append(li);
  }
  $('memoEmpty').hidden = memos.length > 0;
}
$('memoTags').addEventListener('click', e => { const b = e.target.closest('.tag'); if (b) { memoFilter = memoFilter === b.dataset.tag ? '' : b.dataset.tag; renderMemoList(); } });
async function addMemo() {
  const text = $('memoNew').value;
  if (!text.trim()) { status('メモが空です', true); $('memoNew').focus(); return; }
  const t = now(), m = {id: uid(), created: t, updated: t, text: text.trim(), tags: parseTags($('memoNewTags').value), docId: '', partId: ''};
  try { if (!(await store.put('memos', m, {touch: false}))) throw Error('書けない'); }
  catch { status('メモを保存できませんでした。入力は残っています。', true); return; } // 書けなければ入力を消さない
  await backup.markChanged();
  $('memoNew').value = ''; grow($('memoNew'));
  status('メモを保存しました');
  await renderMemoList();
  $('memoNew').focus({preventScroll: true});
}
$('memoAdd').onclick = addMemo;
$('memoNew').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); addMemo(); } });
$('memoNew').oninput = () => grow($('memoNew'));

let memo = null, memoBase = '', memoEdits = 0, memoSavedEdits = 0, memoSaving = null, memoTimer = 0, memoConflict = null;
const memoDirty = () => memoEdits !== memoSavedEdits;
for (const t of PART_TYPES) $('memoPartType').append(new Option(t, t, false, t === '問い'));

async function renderMemo(id) {
  const m = await store.get('memos', id);
  if (!m) return false;
  memo = m; memoBase = m.updated; memoEdits = memoSavedEdits = 0;
  hideMemoConflict();
  $('memoText').value = memo.text;
  $('memoTagInput').value = memo.tags.join(' ');
  const docs = (await store.getAll('documents')).sort((a, b) => b.updated.localeCompare(a.updated));
  const sel = $('memoDoc'); sel.replaceChildren(new Option('（結びつけない）', ''));
  for (const d of docs) sel.append(new Option(d.title || '（無題）', d.id));
  sel.value = docs.some(d => d.id === memo.docId) ? memo.docId : '';
  await renderMemoPart();
  requestAnimationFrame(() => grow($('memoText')));
  return true;
}
// 「論証部品にする」の欄：文書が選ばれていなければ押せない。部品にした先が残っていればリンクを出す
async function renderMemoPart() {
  if (!memo) return;
  const p = memo.partId ? await store.get('parts', memo.partId) : null;
  $('memoPartLink').hidden = !p;
  if (p) { $('memoPartA').textContent = '〔' + p.type + '〕' + partName(p, 30); $('memoPartA').href = '#part/' + p.id; }
  const noDoc = !$('memoDoc').value;
  $('memoToPart').disabled = noDoc;
  $('memoPartHint').textContent = noDoc ? '先に「関係する文書」を選ぶと、その文書の論証部品にできる。' : '関係する文書の論証部品（状態「種」）として BUILD に加える。メモはそのまま残る。';
  $('memoMeta').textContent = '作成 ' + memoDate(memo.created) + ' · 更新 ' + memoDate(memo.updated);
}
$('memoText').oninput = () => { memo.text = $('memoText').value; grow($('memoText')); changeMemo(); };
$('memoTagInput').oninput = () => { memo.tags = parseTags($('memoTagInput').value); changeMemo(); };
$('memoDoc').onchange = () => { memo.docId = $('memoDoc').value; changeMemo(true); renderMemoPart(); };
$('memoToPart').onclick = async () => {
  if (!memo || !memo.docId) return;
  const lines = memo.text.trim().split('\n'), multi = lines.length > 1;
  const t = now(), p = {id: uid(), created: t, updated: t, docId: memo.docId, type: $('memoPartType').value, status: '種',
    label: multi ? [...lines[0].trim()].slice(0, 40).join('') : '', text: multi ? lines.slice(1).join('\n').trim() : memo.text.trim(), sectionId: '', relations: []};
  try { if (!(await store.put('parts', p, {touch: false}))) throw Error('書けない'); }
  catch { status('部品を作れませんでした', true); return; }
  memo.partId = p.id; changeMemo(true);
  await backup.markChanged();
  status('論証部品にしました');
  await renderMemoPart();
};
function changeMemo(immediate = false) {
  memoEdits++;
  clearTimeout(memoTimer);
  if (memoConflict && memoConflict !== 'error') return; // 競合中は自動保存しない。保存失敗なら入力のたびに再試行する
  status('未保存…');
  if (immediate) saveMemo(); else memoTimer = setTimeout(saveMemo, 600);
}
async function saveMemo() {
  clearTimeout(memoTimer); memoTimer = 0;
  if (!memo || (memoConflict && memoConflict !== 'error') || !memoDirty()) return;
  if (memoSaving) { await memoSaving; return saveMemo(); } // 保存中なら終わってから最新の入力を保存する
  const m = memo, snapEdits = memoEdits, snap = structuredClone(m);
  memoSaving = (async () => {
    try {
      if (self.__slow) await wait(self.__slow);   // 試験用：保存中の入力を再現する
      const r = await store.putIfUnchanged('memos', snap, memoBase);
      if (m !== memo) return;                     // 保存中に別の画面へ移った
      if (r.ok) {
        memoBase = m.updated = r.updated; memoSavedEdits = snapEdits;
        if (memoConflict === 'error') hideMemoConflict();
        await backup.markChanged();
        if (memoDirty()) { status('未保存…'); clearTimeout(memoTimer); memoTimer = setTimeout(saveMemo, 600); }
        else status('保存済み · ' + new Date().toLocaleTimeString('ja-JP', {hour: '2-digit', minute: '2-digit'}));
      } else showMemoConflict(r.reason);
    } catch (e) { if (m === memo) showMemoConflict('error'); }
  })();
  try { await memoSaving; } finally { memoSaving = null; }
}
async function flushMemo() {
  if (memoSaving) await memoSaving;
  if (memo && memoDirty() && (!memoConflict || memoConflict === 'error')) await saveMemo();
  return !memo || !memoDirty() ? 'ok' : (memoConflict || 'error');
}
function showMemoConflict(reason, held = false) {
  if (reason) memoConflict = reason;
  $('memoConflictMsg').textContent = 'このメモ' + MSG[memoConflict] + (held ? HELD : '');
  $('memoConflictRetry').hidden = memoConflict !== 'error';
  $('memoConflictLeave').hidden = !held;
  $('memoConflict').hidden = false;
  status(memoConflict === 'error' ? '保存に失敗しました' : '競合のため保存していません', true);
}
function hideMemoConflict() { memoConflict = null; $('memoConflict').hidden = true; $('memoConflictLeave').hidden = true; }
$('memoConflictRetry').onclick = async () => {
  await saveMemo();
  if (!memoDirty()) { hideMemoConflict(); resumeMove(); }
};
$('memoConflictLeave').onclick = () => {
  if (!confirm('この画面の保存していない入力を破棄して移動しますか？\n（残したいときは「別のメモとして保存」）')) return;
  clearTimeout(memoTimer); memoSavedEdits = memoEdits; hideMemoConflict(); memo = null; resumeMove();
};
$('memoConflictCopy').onclick = async () => {    // 退避：この画面の内容を別のメモとして保存する
  const t = now(), copy = {...structuredClone(memo), id: uid(), created: t, updated: t, partId: '',
    text: memo.text + '\n（競合コピー ' + new Date().toLocaleTimeString('ja-JP', {hour: '2-digit', minute: '2-digit'}) + '）'};
  try { if (!(await store.put('memos', copy, {touch: false}))) throw Error('書けない'); }
  catch { status('退避に失敗しました。入力は画面に残っています。', true); return; }
  await backup.markChanged();
  pendingMove = '';
  memoSavedEdits = memoEdits; hideMemoConflict(); memo = null;
  location.hash = '#memo/' + copy.id;
};
$('memoConflictReload').onclick = async () => {
  if (memoDirty() && !confirm('この画面の保存していない入力は消えます。最新を開き直しますか？\n（残したいときは「別のメモとして保存」）')) return;
  const id = memo.id; memo = null; pendingMove = '';
  if (await renderMemo(id)) status('最新を開き直しました'); else location.hash = '#memo';
};
// 別のタブでメモが保存・削除されたとき：入力していなければ最新に追従し、入力中なら競合として扱う
async function onOtherTabMemo(msg) {
  if (msg?.store === 'documents' || msg?.store === 'parts') { if (!memoDirty() && !memoSaving) await renderMemoPart(); return; }
  if (msg?.store !== 'memos') return;
  const mine = (!msg.id && !msg.ids) || msg.id === memo.id || (msg.ids || []).includes(memo.id);
  if (!mine) return;
  const latest = await store.get('memos', memo.id);
  if (latest && latest.updated === memoBase) return;
  if (memoDirty() || memoSaving) { if (!latest) showMemoConflict('deleted'); else if (!memoSaving) showMemoConflict('changed'); return; }
  if (!latest) { showMemoConflict('deleted'); return; }
  await renderMemo(memo.id); status('別のタブの変更を反映しました');
}
addEventListener('pagehide', () => { flushMemo(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) flushMemo(); });
$('deleteMemo').onclick = async () => {
  if (!memo || !confirm('「' + memoTitle(memo) + '」を削除しますか？' + (memo.partId ? '\n（作った論証部品は残る）' : ''))) return;
  clearTimeout(memoTimer); memoTimer = 0;
  if (memoSaving) await memoSaving;
  await store.remove('memos', memo.id);
  await backup.markChanged();
  memoSavedEdits = memoEdits; memo = null; location.hash = '#memo';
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
  catch (e) { alert('JSONを読み込めませんでした。Amadeus Thesisのバックアップ形式を確認してください。\n' + e.message); return; }
  const names = {documents: '文書', parts: '論証部品', versions: '版', memos: '哲学メモ'};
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
let news = null, newsAll = false, newsTag = '', newsSeq = 0;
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
  const tags = usedTags(data.items), sel = $('newsTag');
  if (!tags.includes(newsTag)) newsTag = '';
  sel.replaceChildren(new Option('すべての分野', ''), ...tags.map(t => new Option(t, t)));
  sel.value = newsTag; sel.hidden = !tags.length;
  const ranked = rank(data.items, kws, newsAll, newsTag), relCount = newsAll ? rank(data.items, kws, false, newsTag).length : ranked.length;
  const ok = data.sources.filter(s => s.ok).length;
  $('newsInfo').textContent = (data.generated ? new Date(data.generated).toLocaleString('ja-JP', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'}) + ' 取得 · ' : '')
    + (data.sources.length ? data.sources.length + '誌中' + ok + '誌 · ' : '') + '関連 ' + relCount + '件 / 全 ' + data.items.length + '件';
  list.replaceChildren();
  for (const x of ranked.slice(0, NEWS.shown)) {
    const li = el('li'), a = el('a', x.title_ja || x.title);
    a.href = x.link; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.lang = x.title_ja ? 'ja' : 'en';
    li.append(a);
    if (x.title_ja) { const o = el('span', x.title, 'orig'); o.lang = 'en'; li.append(o); }
    li.append(el('small', [x.source, x.date && new Date(x.date).toLocaleDateString('ja-JP')].filter(Boolean).join(' · ')));
    if (x.tags.length) { const h = el('div'); for (const t of x.tags) { const b = el('button', t, 'tag'); b.dataset.tag = t; b.setAttribute('aria-pressed', String(t === newsTag)); h.append(b); } li.append(h); }
    if (x.hits.length) { const h = el('div'); for (const t of x.hits) h.append(el('span', t, 'hit')); li.append(h); }
    if (x.summary_ja) {               // 日本語の要約は全文、【応用案】は要約と分けて示す
      const {summary, idea} = splitIdea(x.summary_ja);
      if (summary) li.append(el('p', summary, 's'));
      if (idea) { const p = el('p', null, 's idea'); p.append(el('b', '応用案'), document.createTextNode(idea)); li.append(p); }
    } else if (x.summary) li.append(el('p', x.summary.length > 160 ? x.summary.slice(0, 160) + '…' : x.summary, 's'));
    list.append(li);
  }
  if (!ranked.length) list.append(el('li', newsAll ? '記事がありません。' : '関心語に当たる記事はありません。「すべて」で全件を見られます。', 'muted'));
}
$('newsRel').onclick = () => { newsAll = false; renderNews(); };
$('newsAll').onclick = () => { newsAll = true; renderNews(); };
$('newsReload').onclick = () => renderNews(true);
$('newsTag').onchange = () => { newsTag = $('newsTag').value; renderNews(); };
$('newsList').addEventListener('click', e => { const b = e.target.closest('.tag'); if (b) { newsTag = newsTag === b.dataset.tag ? '' : b.dataset.tag; renderNews(); } });
$('newsKwSave').onclick = async () => { await store.setMeta('newsKeywords', $('newsKeywords').value); status('関心語を保存しました'); renderNews(); };
$('newsKwReset').onclick = async () => { $('newsKeywords').value = DEFAULT_KEYWORDS; await store.setMeta('newsKeywords', null); status('関心語を既定に戻しました'); renderNews(); };

// ---- 設定・警告 ---------------------------------------------------------
async function renderSettings() {
  $('setStorage').textContent = store.storageOK ? 'この端末のブラウザ内（IndexedDB）' : '使えません（一時保存のみ）';
  const p = await navigator.storage?.persisted?.().catch(() => false);
  $('setPersist').textContent = p ? '許可済み（自動削除されにくい）' : '未許可（Safariではホーム画面に追加すると通りやすい）';
  $('setMotion').textContent = reduced.matches ? '視差効果を減らす：オン（簡易遷移）' : '通常';
  await renderAws();
}
async function renderAws(bad = '') {
  const l = await aws.getLink(), {cards} = await aws.cached();
  $('awsForm').hidden = !!l; $('awsOn').hidden = !l;
  $('awsInfo').className = bad ? 'status warn' : 'muted';
  $('awsInfo').textContent = bad || (l ? l.repo + '：カード ' + cards.length + '枚' : 'まだつないでいない。');
  if (!l && !$('awsRepo').value) $('awsRepo').value = aws.guess();
}
$('awsForm').onsubmit = async e => {
  e.preventDefault(); const b = $('awsForm').querySelector('button'); b.disabled = true;
  $('awsInfo').className = 'muted'; $('awsInfo').textContent = '確かめています…';
  try { await aws.connect($('awsRepo').value, $('awsToken').value); $('awsToken').value = ''; await renderAws(); status('AWS とつなぎました'); }
  catch (x) { await renderAws(x.message); }
  b.disabled = false;
};
$('awsNow').onclick = async () => {
  $('awsNow').disabled = true; let bad = '';
  try { await aws.refresh(); status('カードを読み直しました'); } catch (x) { bad = x.message; }
  await renderAws(bad); $('awsNow').disabled = false;
};
$('awsOff').onclick = async () => { if (confirm('AWS とのつながりを解除しますか？\n（取り込んだ部品は残る。鍵はこの端末から消える）')) { await aws.disconnect(); await renderAws(); status('AWS とのつながりを解除しました'); } };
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

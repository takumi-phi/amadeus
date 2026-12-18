import * as store from './store.js';
import * as backup from './backup.js';
import {DOC_KINDS, PART_TYPES, PART_STATUSES, RELATIONS, newDocument, uid, now} from './schema.js';
import {buildTree, partName, EDGE} from './tree.js';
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
  if (saveTimer) await saveDoc();        // 別の画面へ移る前に書きかけを保存する
  if (partTimer) await savePart();
  resetBranches();
  switch (name) {
    case 'write': await renderDocList(); show('write'); break;
    case 'doc': if (await renderDoc(arg)) { show('doc'); if (sub) focusSection(sub); } else location.hash = '#write'; break;
    case 'compose': await renderBuild(arg); show('compose'); break;
    case 'part': if (await renderPart(arg)) show('part'); else location.hash = '#compose'; break;
    case 'check': show(name); break;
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
let current = null, saveTimer = 0;
async function renderDoc(id) {
  current = await store.get('documents', id);
  if (!current) return false;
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
function scheduleSave() { clearTimeout(saveTimer); status('未保存…'); saveTimer = setTimeout(saveDoc, 600); }
async function saveDoc() {
  clearTimeout(saveTimer); saveTimer = 0;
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
  const parts = (await store.getAll('parts')).filter(p => p.docId === current.id); // 文書の論証部品も消す
  await store.removeMany('parts', Object.fromEntries(parts.map(p => [p.id, now()])));
  await backup.markChanged();
  current = null; location.hash = '#write';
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
  if (rel === SUPPORTS && to) {
    const target = await store.get('parts', to);
    if (target) await store.put('parts', {...target, relations: [...target.relations, {type: '依る', to: p.id}]});
  }
  await backup.markChanged();
  $('newPartText').value = ''; $('newPartLabel').value = '';
  status('部品を追加しました');
  await renderBuild(buildDocId);
  $('newPartTo').value = rel ? to : p.id; // 続けて同じ先に足しやすくする
};

// ---- 組む：部品の編集 ---------------------------------------------------
let part = null, partTimer = 0;
async function renderPart(id) {
  part = await store.get('parts', id);
  if (!part) return false;
  buildDocId = part.docId;
  $('partBack').href = '#compose/' + part.docId;
  $('partType').value = part.type; $('partStatus').value = part.status;
  $('partLabel').value = part.label; $('partText').value = part.text;
  const doc = await store.get('documents', part.docId);
  const sec = $('partSection'); sec.replaceChildren(new Option('（割り当てない）', ''));
  for (const s of doc?.sections || []) sec.append(new Option(s.title, s.id));
  sec.value = (doc?.sections || []).some(s => s.id === part.sectionId) ? part.sectionId : '';
  const parts = await docParts(part.docId), byId = new Map(parts.map(p => [p.id, p]));
  partOptions($('relTo'), parts, part.id);
  $('addRel').disabled = $('relTo').disabled;
  const out = $('partRels'); out.replaceChildren();
  part.relations.forEach((r, i) => {
    if (!byId.has(r.to)) return;
    out.append(relItem(r.type + ' → ', byId.get(r.to), async () => { part.relations.splice(i, 1); await savePart(); await renderPart(part.id); }));
  });
  if (!out.children.length) out.append(el('li', 'まだ関係はありません。', 'muted'));
  const inc = $('partIncoming'); inc.replaceChildren();
  for (const p of parts) p.relations.forEach((r, i) => {
    if (r.to !== part.id) return;
    inc.append(relItem('', p, async () => {
      const rels = p.relations.filter((_, j) => j !== i);
      await store.put('parts', {...p, relations: rels}); await backup.markChanged(); await renderPart(part.id);
    }, ' が ' + r.type));
  });
  if (!inc.children.length) inc.append(el('li', 'ありません。', 'muted'));
  requestAnimationFrame(() => grow($('partText')));
  return true;
}
function relItem(before, target, onRemove, after = '') {
  const li = el('li'), a = el('a', '〔' + target.type + '〕' + partName(target, 30)), x = el('button', '外す', 'small-btn');
  a.href = '#part/' + target.id;
  li.append(document.createTextNode(before), a, document.createTextNode(after), x);
  x.onclick = onRemove;
  return li;
}
for (const [id, key] of [['partType', 'type'], ['partStatus', 'status'], ['partSection', 'sectionId']]) $(id).onchange = () => { part[key] = $(id).value; savePart(); };
$('partLabel').oninput = () => { part.label = $('partLabel').value; schedulePart(); };
$('partText').oninput = () => { part.text = $('partText').value; grow($('partText')); schedulePart(); };
$('addRel').onclick = async () => {
  const r = {type: $('relType').value, to: $('relTo').value};
  if (!r.to || part.relations.some(x => x.type === r.type && x.to === r.to)) return;
  part.relations.push(r); await savePart(); await renderPart(part.id);
};
function schedulePart() { clearTimeout(partTimer); status('未保存…'); partTimer = setTimeout(savePart, 600); }
async function savePart() {
  clearTimeout(partTimer); partTimer = 0;
  if (!part) return;
  try {
    const saving = part, okWrite = await store.put('parts', saving);
    // 編集中の部品は差し替えない（保存中の入力を失わない：A-R01）。保存した版の日時だけ反映する
    if (okWrite) { const stored = await store.get('parts', saving.id); if (stored) { saving.updated = stored.updated; saving.created = stored.created; } }
    await backup.markChanged();
    status(okWrite ? '保存済み · ' + new Date().toLocaleTimeString('ja-JP', {hour: '2-digit', minute: '2-digit'}) : '別のタブの新しい変更があるため保存しませんでした。開き直してください。', !okWrite);
  } catch (e) { status('保存に失敗しました。JSONバックアップを出力してください。', true); }
}
addEventListener('pagehide', () => { if (partTimer) savePart(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && partTimer) savePart(); });
$('deletePart').onclick = async () => {
  if (!part || !confirm('「' + partName(part) + '」を削除しますか？ この部品への関係も外れます。')) return;
  clearTimeout(partTimer); partTimer = 0;
  const id = part.id, docId = part.docId;
  for (const p of await docParts(docId)) if (p.id !== id && p.relations.some(r => r.to === id)) await store.put('parts', {...p, relations: p.relations.filter(r => r.to !== id)});
  await store.remove('parts', id);
  await backup.markChanged();
  part = null; location.hash = '#compose/' + docId;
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
store.onChange(async () => { if (!/^#(doc|part)\//.test(location.hash)) await route(); else status('別のタブで変更がありました', true); });

await store.open();
status(store.storageOK ? '端末内保存が利用できます' : '端末内保存を確認できません。一時保存のみです', !store.storageOK);
await Promise.all([splash(), route()]); // 演出の裏で画面を用意しておく

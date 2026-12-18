// Biblioscope（点検読書メモ）からの同期。片方向：Biblioscope → Amadeus。
// - メモの正本はBiblioscope。Amadeusは写し（sources ストア）を持ち、本文への引用に使う。Amadeus側では編集しない
// - 読み込み元は2つ：BiblioscopeのJSONバックアップ（v1/v2）と、同じ端末・同じブラウザのBiblioscope（localStorage）。
//   どちらも takumi-phi.github.io の同じオリジンなので、Safariの同じタブ環境なら直接読める。
//   ホーム画面アプリ・iPhoneとiPadは保存場所が別なので、そのときはJSONを使う
// - 統合規則は他のストアと同じ：同じIDは更新日時が新しい方、Biblioscopeで削除したメモは削除記録で消し、復活させない
// - 外部通信はしない
import * as store from './store.js';
import {planStore, applyImport} from './backup.js';
import {normalizeSource, now} from './schema.js';
import {isRecord, isDate} from './merge.js';

const NOTES_KEY = 'biblioscope.notes.v1';
const DELETED_KEY = 'biblioscope.deleted.v1';
const LAST_SYNC = 'lastBiblioscopeSync';

// Biblioscopeの削除記録：JSON v2 は配列 [{id, deleted}]、localStorage は {id: 日時}
function readDeleted(x) {
  const d = {};
  if (Array.isArray(x)) { for (const t of x) if (t && typeof t.id === 'string' && isDate(t.deleted)) d[t.id] = t.deleted; }
  else if (x && typeof x === 'object') { for (const [id, t] of Object.entries(x)) if (isDate(t)) d[id] = t; }
  return d;
}

// メモを写しの形にそろえる。更新日時のない古いメモは作成日時で代える。壊れたものは数えて除く
function readNotes(arr) {
  const ok = []; let bad = 0;
  for (const x of arr) {
    try {
      const n = normalizeSource(x);
      if (!n.updated) n.updated = n.created;
      if (!isRecord(n)) throw Error();
      ok.push(n);
    } catch { bad++; }
  }
  return {ok, bad};
}

// BiblioscopeのJSONバックアップ（version 1 または 2）を読む
export function parseJSON(text) {
  const data = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!data || data.app === 'amadeus' || (data.version !== 1 && data.version !== 2) || !Array.isArray(data.notes)) throw Error('BiblioscopeのJSONバックアップではありません');
  const {ok, bad} = readNotes(data.notes);
  return {notes: ok, deleted: data.version === 2 ? readDeleted(data.deleted) : {}, bad, from: 'json'};
}

// 同じ端末・同じブラウザのBiblioscopeを読む。Biblioscopeを使っていなければ null
export function readLocal() {
  let raw;
  try { raw = localStorage.getItem(NOTES_KEY); } catch { return null; }
  if (raw == null) return null;
  let arr, del = {};
  try { arr = JSON.parse(raw); } catch { arr = null; }
  if (!Array.isArray(arr)) throw Error('この端末のBiblioscopeの保存データを読めませんでした');
  try { del = readDeleted(JSON.parse(localStorage.getItem(DELETED_KEY) || '{}')); } catch {}
  const {ok, bad} = readNotes(arr);
  return {notes: ok, deleted: del, bad, from: 'local'};
}

// 取り込み計画（件数）を作る。applyImport にそのまま渡せる形
export async function plan(src) {
  const cur = await store.getDeleted();
  const p = await planStore('sources', src.notes, src.deleted, cur.sources);
  return {stores: {sources: p}, bad: src.bad, total: src.notes.length, from: src.from};
}

export async function apply(p) {
  await applyImport(p);
  await store.setMeta(LAST_SYNC, now());
}
export const lastSync = () => store.getMeta(LAST_SYNC);

export const describe = p => {
  const s = p.stores.sources;
  return 'Biblioscopeのメモ ' + p.total + '件：新規 ' + s.added + ' · 更新 ' + s.updated + (s.removed ? ' · 削除 ' + s.removed : '') +
    (s.blocked ? ' · 削除済みのため復活させない ' + s.blocked : '') + (p.bad ? '\n壊れていて読めないメモ ' + p.bad + '件（スキップ）' : '');
};

// 本文に入れる出典表記：（著者『書名』訳者訳、版、巻、頁）
export function cite(n) {
  const head = (n.author ? n.author : '') + '『' + n.book + '』';
  const rest = [n.translator && n.translator + '訳', n.edition, n.volume, n.page].filter(Boolean);
  return '（' + [head, ...rest].join('、') + '）';
}

// 引用があれば「引用」＋出典、なければ出典のみ
export const insertion = n => n.quote ? '「' + n.quote.trim() + '」' + cite(n) : cite(n);

// 検索：書名・著者・訳者・主題・主張・引用・概念・疑問・接続を対象に、全角半角・大小を無視して全語を含むもの
const fold = s => s.normalize('NFKC').toLowerCase();
export function search(list, q) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  const hay = n => fold([n.book, n.author, n.translator, n.page, n.topic, n.claim, n.quote, n.concept, n.question, n.connection].join(' '));
  return list.filter(n => words.every(w => hay(n).includes(w)))
    .sort((a, b) => (b.priority - a.priority) || a.book.localeCompare(b.book, 'ja') || (a.volume || '').localeCompare(b.volume || '', 'ja') || a.created.localeCompare(b.created));
}

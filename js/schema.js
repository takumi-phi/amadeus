// データの形。JSONバックアップの schema 版番号もここで管理する。
// 原稿データはリポジトリに入れない（端末のIndexedDBとJSONバックアップだけに置く）。
import {isDate} from './merge.js';

export const APP = 'amadeus';
export const SCHEMA = 2;            // JSONバックアップの形式版。形を変えたら上げ、migrate() に変換を足す（2：sources を追加）
export const DB_NAME = 'amadeus';
export const DB_VERSION = 2;        // IndexedDBの版。ストアを増やしたら上げる（2：sources）
export const STORES = ['documents', 'parts', 'versions', 'sources']; // バックアップ・統合の対象
// sources：Biblioscopeから同期した点検読書メモの写し。正本はBiblioscope側で、Amadeusでは編集しない
export const BACKUP_WARN_DAYS = 7;  // 最終書き出しからこの日数を超えたら警告（Biblioscopeと同じ）

// F1：文書種別と節の骨格（問題提起→基本の立場→論点→展望→想定反論と応答→結論）
export const DOC_KINDS = {
  abstract: '学会発表の要旨',
  script: '発表原稿',
  paper: '投稿論文',
  plan: '研究計画書',
};
export const SECTION_ROLES = [
  {role: 'problem', title: '問題提起'},
  {role: 'stance', title: '基本の立場'},
  {role: 'issues', title: '論点'},
  {role: 'outlook', title: '展望'},
  {role: 'objections', title: '想定反論と応答'},
  {role: 'conclusion', title: '結論'},
];

// F2：論証部品の種類と状態（状態は理論ノートDBと同じ）
export const PART_TYPES = ['テーゼ', '定義', '公理', '前提', '命題', '論証', '想定反論', '応答', '問い'];
export const PART_STATUSES = ['種', '検討中', '暫定採用', '確立', '保留', '棄却']; // 理論ノートDBの「状態」と同じ選択肢
export const RELATIONS = ['依る', '反論する', '応答する', '定義する'];

export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

const str = v => typeof v === 'string' ? v : '';
const base = x => {
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !x.id) throw Error('IDがない');
  return {id: x.id, created: isDate(x.created) ? x.created : '', updated: isDate(x.updated) ? x.updated : ''};
};

function normalizeDocument(x) {
  const d = base(x);
  d.kind = DOC_KINDS[x.kind] ? x.kind : 'paper';
  d.title = str(x.title);
  d.thesis = str(x.thesis);
  d.sections = Array.isArray(x.sections) ? x.sections.filter(s => s && typeof s.id === 'string').map(s => ({
    id: s.id, role: str(s.role), title: str(s.title), target: Number.isFinite(s.target) ? s.target : 0, body: str(s.body),
  })) : [];
  return d;
}

function normalizePart(x) {
  const p = base(x);
  p.docId = str(x.docId);
  p.type = PART_TYPES.includes(x.type) ? x.type : '命題';
  p.status = PART_STATUSES.includes(x.status) ? x.status : '種';
  p.label = str(x.label);
  p.text = str(x.text);
  p.sectionId = str(x.sectionId);
  p.relations = Array.isArray(x.relations) ? x.relations.filter(r => r && RELATIONS.includes(r.type) && typeof r.to === 'string').map(r => ({type: r.type, to: r.to})) : [];
  return p;
}

function normalizeVersion(x) {
  const v = base(x);
  v.docId = str(x.docId);
  v.name = str(x.name);
  v.snapshot = x.snapshot && typeof x.snapshot === 'object' ? x.snapshot : null;
  return v;
}

// Biblioscopeのメモ（JSON v1/v2・localStorage）と同じ欄。IDもBiblioscopeのものをそのまま使う
export const SOURCE_FIELDS = ['book', 'author', 'translator', 'edition', 'volume', 'page', 'topic', 'claim', 'quote', 'concept', 'question', 'connection'];
export function normalizeSource(x) {
  const n = base(x);
  if (typeof x.book !== 'string' || !x.book.trim()) throw Error('書名がない');
  for (const f of SOURCE_FIELDS) n[f] = str(x[f]);
  n.priority = x.priority === true;
  return n;
}

export const NORMALIZE = {documents: normalizeDocument, parts: normalizePart, versions: normalizeVersion, sources: normalizeSource};

// 新規文書：F1の骨格を入れて作る
export function newDocument(kind = 'paper', title = '') {
  const t = now();
  return {
    id: uid(), created: t, updated: t, kind, title, thesis: '',
    sections: SECTION_ROLES.map(s => ({id: uid(), role: s.role, title: s.title, target: 0, body: ''})),
  };
}

// 古い schema のバックアップを現在の形へ変換する
export function migrate(data) {
  if (data.schema === 1) data = {...data, schema: 2, data: {...data.data, sources: []}, deleted: {...data.deleted, sources: []}}; // 1→2：sources なし
  if (data.schema === SCHEMA) return data;
  throw Error('対応していない形式版です（schema ' + data.schema + '）');
}

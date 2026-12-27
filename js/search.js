// 全体検索：文書（題目・テーゼ・節の本文）、論証部品、哲学メモ、版の名前をまとめて探す。DOMに依存しない純粋関数。
// - 全角半角・大文字小文字を区別しない（NFKC＋小文字化）
// - 空白で区切った語はすべてを含むものだけ（AND）
// - 題目・ラベル一致を本文一致より上に並べる

export const fold = s => s.normalize('NFKC').toLowerCase();
export const terms = q => fold(q).split(/\s+/).filter(Boolean);

// 本文中の最初の一致の前後を切り出す
export function snippet(text, ts, width = 48) {
  const f = fold(text);
  let at = -1;
  for (const t of ts) { const i = f.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; }
  if (at < 0) return text.slice(0, width * 2);
  const start = Math.max(0, at - width / 2);
  return (start > 0 ? '…' : '') + text.slice(start, start + width * 2).replace(/\s+/g, ' ') + (start + width * 2 < text.length ? '…' : '');
}

// テキストを一致部分とそれ以外に分ける（ハイライト表示用）。NFKCで長さが変わる文字があってもずれないよう1字ずつ畳む
export function split(text, ts) {
  if (!ts.length) return [{text, hit: false}];
  const chars = [...text], folded = chars.map(c => fold(c));
  const hit = new Array(chars.length).fill(false);
  const joined = folded.join('');
  const starts = []; let pos = 0;
  for (const c of folded) { starts.push(pos); pos += c.length; }
  for (const t of ts) {
    for (let i = joined.indexOf(t); i >= 0; i = joined.indexOf(t, i + 1)) {
      for (let k = 0; k < chars.length; k++) if (starts[k] < i + t.length && starts[k] + folded[k].length > i) hit[k] = true;
    }
  }
  const out = [];
  chars.forEach((c, k) => { const last = out[out.length - 1]; if (last && last.hit === hit[k]) last.text += c; else out.push({text: c, hit: hit[k]}); });
  return out;
}

// メモの見出し：本文の最初の空でない行
export const memoTitle = (m, max = 40) => {
  const line = (m.text.split('\n').find(l => l.trim()) || '').trim();
  if (!line) return '（空のメモ）';
  const cut = globalThis.TeXText?.cut; if (cut) return cut(line, max); // 数式の途中では切らない
  const c = [...line]; return c.length > max ? c.slice(0, max).join('') + '…' : line;
};

const has = (text, ts) => { const f = fold(text); return ts.every(t => f.includes(t)); };

// 検索対象を一列に並べる：{kind, label, text, href, score}
function entries({documents = [], parts = [], versions = [], memos = []}) {
  const docTitle = new Map(documents.map(d => [d.id, d.title || '（無題）']));
  const out = [];
  for (const d of documents) {
    const t = d.title || '（無題）';
    out.push({kind: 'DOC', label: t, text: t, href: '#doc/' + d.id, rank: 0, updated: d.updated});
    if (d.thesis) out.push({kind: 'THESIS', label: t, text: d.thesis, href: '#doc/' + d.id, rank: 1, updated: d.updated});
    for (const s of d.sections) if (s.body) out.push({kind: 'TEXT', label: t + ' › ' + s.title, text: s.body, href: '#doc/' + d.id + '/' + s.id, rank: 3, updated: d.updated});
  }
  for (const p of parts) {
    out.push({kind: 'PART', label: p.type + (p.label ? '：' + p.label : '') + ' · ' + p.status + (p.docId && docTitle.has(p.docId) ? ' · ' + docTitle.get(p.docId) : ''),
      text: [p.label, p.text].filter(Boolean).join('　'), href: '#part/' + p.id, rank: 2, updated: p.updated});
  }
  for (const m of memos) {
    out.push({kind: 'MEMO', label: memoTitle(m) + (m.tags.length ? ' · ' + m.tags.map(t => '#' + t).join(' ') : ''),
      text: [m.text, ...m.tags].join('　'), href: '#memo/' + m.id, rank: 2, updated: m.updated});
  }
  for (const v of versions) out.push({kind: 'VERSION', label: (docTitle.get(v.docId) || '') + ' › 版', text: v.name, href: '#doc/' + v.docId, rank: 4, updated: v.updated});
  return out;
}

export function search(data, q, limit = 30) {
  const ts = terms(q);
  if (!ts.length) return {terms: ts, results: [], total: 0};
  const hits = entries(data).filter(e => has(e.text, ts));
  hits.sort((a, b) => a.rank - b.rank || (b.updated || '').localeCompare(a.updated || ''));
  return {terms: ts, total: hits.length, results: hits.slice(0, limit).map(e => ({...e, snippet: snippet(e.text, ts)}))};
}

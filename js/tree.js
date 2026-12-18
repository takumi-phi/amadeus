// F2 論証マップ：論証部品の関係をツリーにする（純粋関数。DOMを触らない）
//
// 親子の決め方（親から見て「この主張を支える・揺さぶるもの」を子に置く）
//   A 依る X     → X は A の子（根拠）
//   X 定義する A → X は A の子（定義）
//   X 反論する A → X は A の子（反論）
//   X 応答する A → X は A の子（応答）
// 根：テーゼ。テーゼから辿れない部品は「テーゼにつながっていない部品」として別の根に並べる。
// 同じ部品が二度目に出たら展開せず「既出」とし、祖先に戻る関係は「循環」として止める。

export const EDGE = {依る: '根拠', 定義する: '定義', 反論する: '反論', 応答する: '応答'};
const ORDER = ['定義する', '依る', '反論する', '応答する'];

// 部品ID → 子の一覧 [{id, rel}]（存在しない部品への関係は無視する）
export function childrenMap(parts) {
  const byId = new Map(parts.map(p => [p.id, p]));
  const kids = new Map(parts.map(p => [p.id, []]));
  const add = (parent, child, rel) => {
    if (!byId.has(parent) || !byId.has(child) || parent === child) return;
    const list = kids.get(parent);
    if (!list.some(k => k.id === child && k.rel === rel)) list.push({id: child, rel});
  };
  for (const p of parts) for (const r of p.relations || []) {
    if (r.type === '依る') add(p.id, r.to, r.type);
    else add(r.to, p.id, r.type);
  }
  for (const list of kids.values()) list.sort((a, b) => ORDER.indexOf(a.rel) - ORDER.indexOf(b.rel));
  return kids;
}

// ツリーを作る。返り値：{roots: [節点], orphans: [節点], cycles: 件数}
// 節点：{part, rel, children, repeat, cycle}
export function buildTree(parts) {
  const byId = new Map(parts.map(p => [p.id, p]));
  const kids = childrenMap(parts);
  const seen = new Set();
  let cycles = 0;
  const grow = (id, rel, path) => {
    const node = {part: byId.get(id), rel, children: [], repeat: false, cycle: false};
    if (path.has(id)) { node.cycle = true; cycles++; return node; }
    if (seen.has(id)) { node.repeat = true; return node; }
    seen.add(id);
    const next = new Set(path).add(id);
    node.children = kids.get(id).map(k => grow(k.id, k.rel, next));
    return node;
  };
  const created = (a, b) => (a.created || '').localeCompare(b.created || '');
  const roots = parts.filter(p => p.type === 'テーゼ').sort(created).map(p => grow(p.id, '', new Set()));
  // テーゼから辿れなかった部品：誰の子でもないものを先に根にし、残り（循環だけでつながるもの）も拾う
  const hasParent = new Set([...kids.values()].flat().map(k => k.id));
  const rest = parts.filter(p => !seen.has(p.id)).sort(created);
  const orphans = [];
  for (const p of [...rest.filter(p => !hasParent.has(p.id)), ...rest.filter(p => hasParent.has(p.id))]) {
    if (!seen.has(p.id)) orphans.push(grow(p.id, '', new Set()));
  }
  return {roots, orphans, cycles};
}

// 一覧・ツリーに出す短い名前
export function partName(p, max = 40) {
  if (p.label) return p.label;
  const t = p.text.replace(/\s+/g, ' ').trim();
  if (!t) return '（無題）';
  const chars = [...t];
  return chars.length > max ? chars.slice(0, max).join('') + '…' : t;
}

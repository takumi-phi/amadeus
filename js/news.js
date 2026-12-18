// 哲学ニュースの採点：関心語（研究分野）と照らして関連する記事を選ぶ。DOMに依存しない純粋関数。
// 関心語は端末内だけに置き、採点もここで行う（外へは送らない）。
import {fold as nfkc} from './search.js';
// 全角半角・大文字小文字に加えて、アクセント記号も区別しない（différance → differance）
const fold = s => nfkc(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');

// 既定の関心語：哲学研究OSの理論ノート（差異論・DTP・規定・様相/時相論理・退屈論・ショーペンハウアー）から
export const DEFAULT_KEYWORDS = `# 1行に1語。後ろの数字は重み（既定1）。末尾 * は前方一致（logic* → logical）
difference 3
differance 3
Deleuze 3
identity 2
determination 2
individuation 2
ontology* 2
metaphysic* 1
philosophy of time 3
time 1
temporal* 2
tense 2
becoming 2
process philosophy 2
modal logic 3
temporal logic 3
tense logic 3
modal* 2
possible world 2
formal ontology 2
paraconsistent 1
logic* 1
Schopenhauer 3
Bergson 2
Heidegger 1
boredom 3
meaning 1
pragmatics 2
phenomenolog* 1
差異 3
規定 2
時間 2
様相 2
存在論 2`;

// 分野タグ（scripts/translate.mjs の TAGS と同じ並び）
export const TAGS = ['分析哲学', '大陸哲学', '形而上学', '存在論', '認識論', '論理学', '言語哲学', '心の哲学', '現象学', '倫理学',
  '政治哲学', '美学', '科学哲学', '数学の哲学', '宗教哲学', '時間論', '哲学史', '古代哲学', '中世哲学', '近世哲学', 'ドイツ観念論', '東洋哲学', '日本哲学', '業界・学会'];

const ASCII = /^[a-z0-9 '\-]+$/;
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 関心語の文字列を [{term, weight, test}] にする
export function parseKeywords(text) {
  const out = [], seen = new Set();
  for (const raw of String(text || '').split('\n')) {
    let line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    let weight = 1;
    const m = line.match(/^(.*?)\s+(\d+(?:\.\d+)?)$/);
    if (m) { line = m[1].trim(); weight = Math.min(10, Number(m[2])); }
    const prefix = line.endsWith('*');
    const term = fold(prefix ? line.slice(0, -1) : line).trim().replace(/\s+/g, ' ');
    if (!term || seen.has(term) || !weight) continue;
    seen.add(term);
    let test;
    if (ASCII.test(term)) {    // 英語は語の境目で照合する（tense が tension に当たらない）。複数形 s/es は許す
      const re = new RegExp('(^|[^a-z0-9])' + reEsc(term).replace(/ /g, '[\\s\\-]+') + (prefix ? '' : '(s|es)?(?![a-z0-9])'));
      test = s => re.test(s);
    } else test = s => s.includes(term);   // 日本語は含むかどうか
    out.push({term: line, weight, test});
  }
  return out;
}

// 記事1件の点：題名（原題・日本語訳）の一致は2倍。語ごとに一度だけ数える
export function score(item, kws) {
  const t = fold((item.title || '') + '\n' + (item.title_ja || '')), s = fold((item.summary || '') + '\n' + (item.summary_ja || ''));
  let total = 0; const hits = [];
  for (const k of kws) {
    const p = k.test(t) ? k.weight * 2 : k.test(s) ? k.weight : 0;
    if (p) { total += p; hits.push(k.term); }
  }
  return {score: total, hits};
}

// news.json の中身を確かめて整える（壊れた項目・http(s)以外のリンクは捨てる）
const str = v => typeof v === 'string' ? v : '';
export const safeLink = u => { try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : ''; } catch { return ''; } };
export function normalize(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.items)) throw Error('形式が違います');
  const names = new Map((Array.isArray(data.sources) ? data.sources : []).filter(s => s && typeof s.id === 'string').map(s => [s.id, str(s.name) || s.id]));
  const items = data.items.filter(x => x && typeof x === 'object').map(x => ({
    source: names.get(x.source) || str(x.source), title: str(x.title).slice(0, 300), link: safeLink(str(x.link)),
    date: Number.isFinite(Date.parse(x.date)) ? str(x.date) : '', summary: str(x.summary).slice(0, 600),
    title_ja: str(x.title_ja).slice(0, 300), summary_ja: str(x.summary_ja).slice(0, 600),
    tags: Array.isArray(x.tags) ? [...new Set(x.tags.filter(t => TAGS.includes(t)))] : [],
  })).filter(x => x.title && x.link);
  const sources = (Array.isArray(data.sources) ? data.sources : []).filter(s => s && typeof s === 'object').map(s => ({name: str(s.name) || str(s.id), ok: s.ok === true}));
  return {generated: Number.isFinite(Date.parse(data.generated)) ? data.generated : '', sources, items};
}

// 日本語の要約と紅莉栖班の【応用案】を分ける（応用案は著者の主張ではないので別に表示する）
export function splitIdea(s) {
  const i = (s || '').indexOf('【応用案】');
  if (i < 0) return {summary: (s || '').trim(), idea: ''};
  return {summary: s.slice(0, i).trim(), idea: s.slice(i + 5).trim()};
}

// 記事に付いているタグを一覧の順で返す（絞り込みの選択肢）
export const usedTags = items => TAGS.filter(t => items.some(x => x.tags?.includes(t)));

// 並べ替え：関連のみなら点の高い順（同点は新しい順）、すべてなら新しい順。tag を渡すとその分野だけ
export function rank(items, kws, all = false, tag = '') {
  const scored = items.filter(x => !tag || x.tags?.includes(tag)).map(x => ({...x, ...score(x, kws)}));
  const byDate = (a, b) => (b.date || '').localeCompare(a.date || '');
  if (all) return scored.sort(byDate);
  return scored.filter(x => x.score > 0).sort((a, b) => b.score - a.score || byDate(a, b));
}

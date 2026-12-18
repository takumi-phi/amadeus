// 哲学ニュースを集めて news.json を作る。GitHub Actions（.github/workflows/news.yml）が毎朝実行する。
//   node scripts/fetch-news.mjs news.json
// 研究分野との照合はここではしない。関心語は端末の中だけに置き、アプリ側で採点する。
// ANTHROPIC_API_KEY があれば日本語の題名・要約を足す（PREV_NEWS に前回の news.json を渡すと訳済みの記事は使い回す）。
import {readFile, writeFile} from 'node:fs/promises';
import {parseFeed} from './feed.mjs';

const KEEP_DAYS = 45, PER_FEED = 40, TOTAL = 400;
const feeds = JSON.parse(await readFile(new URL('./news-feeds.json', import.meta.url), 'utf8'));
const out = process.argv[2] || 'news.json';
const since = Date.now() - KEEP_DAYS * 864e5;

async function get1(url) {
  const r = await fetch(url, {headers: {'user-agent': 'Amadeus-news/1.0', accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*'}, signal: AbortSignal.timeout(20000)});
  if (!r.ok) throw Error('HTTP ' + r.status + ' ' + url);
  return r.text();
}
// url が配列なら順に試し、記事が読めた最初のものを使う
async function get(urls) {
  let last;
  for (const u of [].concat(urls)) {
    try { const xml = await get1(u); if (parseFeed(xml, 1).length) return xml; last = Error('記事なし ' + u + ' ' + xml.slice(0, 80).replace(/\s+/g, ' ')); }
    catch (e) { last = e; }
  }
  throw last;
}
const sources = [], items = [], seen = new Set();
for (const f of feeds) {
  try {
    const got = parseFeed(await get(f.url), PER_FEED).filter(x => !x.date || Date.parse(x.date) >= since);
    let n = 0;
    if (!got.length) console.log('     ' + f.name + '：直近' + KEEP_DAYS + '日の記事なし');
    for (const x of got) { if (seen.has(x.link)) continue; seen.add(x.link); items.push({source: f.id, ...x}); n++; }
    sources.push({id: f.id, name: f.name, ok: true, count: n});
  } catch (e) { sources.push({id: f.id, name: f.name, ok: false, count: 0, error: String(e.message || e).slice(0, 120)}); }
}
items.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
const kept = items.slice(0, TOTAL);
let prev = null;
try { if (process.env.PREV_NEWS) prev = JSON.parse(await readFile(process.env.PREV_NEWS, 'utf8')); } catch {}
const {translate, carryOver} = await import('./translate.mjs');
// 前回の news.json にある日本語の題名・要約・タグは、APIキーの有無にかかわらず引き継ぐ（外部で訳を書き足す運用にも対応）
const carried = carryOver(kept, prev);
if (process.env.ANTHROPIC_API_KEY) {
  const {default: Anthropic} = await import('@anthropic-ai/sdk');
  const names = new Map(feeds.map(f => [f.id, f.name]));
  for (const x of kept) x.sourceName = names.get(x.source);
  const r = await translate(kept, null, new Anthropic(), m => console.log('     ' + m));
  console.log('日本語化：新規 ' + r.made + '件・前回から ' + carried + '件・失敗 ' + r.failed + '件');
} else console.log('ANTHROPIC_API_KEY がないため新しくは訳さない（前回からの引き継ぎ ' + carried + '件）');
for (const x of kept) { delete x.text; delete x.sourceName; }
const data = {generated: new Date().toISOString(), sources, items: kept};
await writeFile(out, JSON.stringify(data));
for (const s of sources) console.log((s.ok ? 'ok   ' : 'NG   ') + s.name + (s.ok ? '  ' + s.count + '件' : '  ' + s.error));
console.log('合計 ' + data.items.length + '件 → ' + out);
process.exit(sources.some(s => s.ok) ? 0 : 1);

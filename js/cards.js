// AWS（Amadeus Writing System）のカードを、論証部品の材料として読む。
// AWS が GitHub の非公開リポジトリに置いた amadeus-writing.json を読むだけ（GET のみ）。原稿・部品・関心語は送らない。
// トークンとカードの控えは meta にだけ置き、JSONバックアップに入れない
import * as store from './store.js';

const API = 'https://api.github.com/repos/', FILE = 'amadeus-writing.json', CONF = 'aws', CACHE = 'awsCards';
const NOTES = {概念: '定義', 疑問: '問い'};
const str = v => typeof v === 'string' ? v.trim() : '';

// ---- 純粋関数（tests/cards.js） ----
export const repoName = s => (/^(?:https:\/\/github\.com\/)?([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(String(s).trim()) || [])[1] || '';
export function parse(text) {
  let d; try { d = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw Error('AWS の記録を読めない'); }
  if (d?.app !== 'amadeus-writing' || !Array.isArray(d.data?.cards)) throw Error('AWS の記録ではない');
  return d.data.cards.filter(c => c && str(c.id) && str(c.text)).map(c => ({
    id: c.id, created: str(c.created), text: str(c.text), kind: ['quote', 'reading'].includes(c.kind) ? c.kind : 'thought', note: str(c.note),
    source: Object.fromEntries(['author', 'title', 'publisher', 'locator'].map(k => [k, str(c.source?.[k])])),
    counter: (Array.isArray(c.links) ? c.links : []).filter(l => l?.type === '反論' && str(l.to) && l.to !== c.id).map(l => l.to),
  })).sort((a, b) => b.created.localeCompare(a.created));
}
export const sourceText = s => [s.author + (s.title ? '『' + s.title + '』' : '') + (s.publisher ? '（' + s.publisher + '）' : ''), s.locator].filter(Boolean).join('、');
export const kindName = c => c.kind === 'quote' ? '引用' : c.kind === 'reading' ? '点検読書' + (c.note ? '・' + c.note : '') : '思索';
// 部品の種類の候補。反論の関係を持つカードは想定反論、引用は前提とする。取り込む前に選び直せる
export const suggest = c => c.counter.length ? '想定反論' : c.kind === 'quote' ? '前提' : c.kind === 'reading' && NOTES[c.note] || '命題';
// 部品の内容。引用と点検読書には出典を付ける
export function bodyOf(c) {
  const src = c.kind === 'thought' ? '' : sourceText(c.source);
  return (c.kind === 'quote' && !/^[「『“"]/.test(c.text) ? '「' + c.text + '」' : c.text) + (src ? '\n（' + src + '）' : '');
}
export function filterCards(cards, q) {
  const f = s => s.normalize('NFKC').toLowerCase(), words = f(q).split(/\s+/).filter(Boolean);
  return cards.filter(c => { const t = f([c.text, sourceText(c.source), kindName(c)].join(' ')); return words.every(w => t.includes(w)); });
}
// 選んだカードから新しい部品を作り、「反論」の関係を部品どうしの「反論する」に写す。
// chosen: [{card, type}]、parts: その文書の部品、cards: 全カード。返り値：{add: 新しい部品, link: 既にある部品へ足す関係 [{id, to}]}
export function plan(chosen, parts, cards, docId, at, uid) {
  const at0 = Date.parse(at), have = new Map(parts.filter(p => p.card).map(p => [p.card, p.id]));
  const add = [...chosen].filter(x => !have.has(x.card.id)).sort((a, b) => a.card.created.localeCompare(b.card.created)).map(({card, type}, i) => {
    const t = new Date(at0 + i).toISOString();   // 書いた順に並ぶよう、1ミリ秒ずつずらす
    return {id: uid(), created: t, updated: t, docId, type, status: '種', label: '', text: bodyOf(card), sectionId: '', relations: [], card: card.id};
  });
  const fresh = new Map(add.map(p => [p.card, p.id])), all = new Map([...have, ...fresh]), byId = new Map(cards.map(c => [c.id, c])), link = [];
  for (const p of add) for (const to of byId.get(p.card)?.counter || []) if (all.has(to)) p.relations.push({type: '反論する', to: all.get(to)});
  for (const p of parts) for (const to of byId.get(p.card)?.counter || []) if (fresh.has(to)) link.push({id: p.id, to: fresh.get(to)});
  return {add, link};
}

// ---- 読み込み ----
export const getLink = async () => { const c = await store.getMeta(CONF); return c ? {repo: c.repo} : null; };   // トークンは渡さない
export const cached = async () => await store.getMeta(CACHE) || {sha: '', at: '', cards: []};
export const guess = () => /\.github\.io$/.test(location.hostname) ? location.hostname.split('.')[0] + '/amadeus-writing-data' : '';

async function call({repo, token}, path) {
  let r;
  try { r = await fetch(API + repo + path, {credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(20000), headers: {authorization: 'Bearer ' + token, accept: 'application/vnd.github+json'}}); }
  catch { throw Error('GitHub につながらない'); }
  if (r.ok) { try { return await r.json(); } catch { throw Error('通信が途中で切れた'); } }
  if (r.status === 401) throw Error('鍵が無効か、期限が切れている');
  if (r.status === 404) throw Error('AWS の記録が見つからない。リポジトリの名前と、鍵の対象を確かめる');
  if (r.status === 429 || (r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0')) throw Error('GitHub の回数制限中。しばらく待つ');
  if (r.status === 403) throw Error('鍵に Contents を読む権限がない');
  throw Error('GitHub の応答 ' + r.status);
}
async function read(conf, known) {
  const f = await call(conf, '/contents/' + FILE);
  if (known && f.sha === known) return null;
  const b = f.encoding === 'base64' ? f.content : (await call(conf, '/git/blobs/' + f.sha)).content;   // 1MB を超えると中身が省かれる
  return {sha: f.sha, cards: parse(new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\s/g, '')), c => c.charCodeAt(0))))};
}
const same = (a, b) => a && a.repo === b.repo && a.token === b.token;
// 読み直す。つながらないときは例外（前の控えは残る）。待つ間に解除・つなぎ直しがあれば書かない
export async function refresh() {
  const conf = await store.getMeta(CONF); if (!conf) return;
  const old = await cached(), r = await read(conf, old.sha);
  if (same(await store.getMeta(CONF), conf)) await store.setMeta(CACHE, {...(r || old), at: new Date().toISOString()});
}
export async function connect(repo, token) {
  const conf = {repo: repoName(repo), token: String(token).trim()};
  if (!conf.repo) throw Error('リポジトリは「利用者名/リポジトリ名」で入れる');
  if (!conf.token.startsWith('github_pat_')) throw Error('鍵は github_pat_ で始まるもの（リポジトリを絞れる種類）を使う');
  if ((await call(conf, '')).private !== true) throw Error('このリポジトリは公開されている。非公開の保存先を選ぶ');
  const r = await read(conf);
  await store.setMeta(CACHE, {...r, at: new Date().toISOString()}); await store.setMeta(CONF, conf);
}
export async function disconnect() { await store.setMeta(CONF, null); await store.setMeta(CACHE, null); }

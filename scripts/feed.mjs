// RSS 2.0 / RSS 1.0 (RDF) / Atom を読む。外部ライブラリなし・DOMなしの純粋関数（Node と試験で使う）。
const NAMED = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', middot: '·', eacute: 'é', egrave: 'è', uuml: 'ü', ouml: 'ö', auml: 'ä'};
export const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(n); } catch { return ''; } }
  return NAMED[e.toLowerCase()] ?? m;
});
// 平文にする。CDATAの中は生のHTML、それ以外はエスケープされたHTMLとして扱い、タグを除いてから実体参照を戻す
export function plain(s) {
  const html = s.includes('<![CDATA[') ? s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1') : decode(s);
  return decode(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}
const esc = t => t.replace(/[:.]/g, m => '\\' + m);
function tag(block, names) {
  for (const n of names) {
    const m = block.match(new RegExp('<' + esc(n) + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + esc(n) + '>', 'i'));
    if (m && m[1].trim()) return m[1];
  }
  return '';
}
function atomLink(block) {
  let first = '';
  for (const m of block.matchAll(/<link\b([^>]*)\/?>/gi)) {
    const href = m[1].match(/href\s*=\s*["']([^"']+)["']/i), rel = m[1].match(/rel\s*=\s*["']([^"']+)["']/i);
    if (!href) continue;
    if (!rel || rel[1] === 'alternate') return decode(href[1]);
    first ||= decode(href[1]);
  }
  return first;
}
const iso = s => { const t = Date.parse(s.trim()); return Number.isFinite(t) ? new Date(t).toISOString() : ''; };
export const safeLink = u => { try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : ''; } catch { return ''; } };

export function parseFeed(xml, max = 60) {
  const out = [];
  const blocks = [...xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(m => m[2]);
  for (const b of blocks.slice(0, max)) {
    const title = plain(tag(b, ['title']));
    const link = safeLink(plain(tag(b, ['link'])) || atomLink(b) || plain(tag(b, ['guid', 'id'])));
    if (!title || !link) continue;
    const date = iso(plain(tag(b, ['pubDate', 'dc:date', 'published', 'updated'])));
    const full = plain(tag(b, ['content:encoded', 'content'])), desc = plain(tag(b, ['description', 'summary']));
    let summary = desc || full;
    if (summary.length > 400) summary = summary.slice(0, 400).replace(/\s\S*$/, '') + '…';
    // text は要約・翻訳の材料（news.json には書かない）。本文があれば本文、なければ説明
    out.push({title: title.slice(0, 300), link, date, summary, text: (full.length > desc.length ? full : desc).slice(0, 2000)});
  }
  return out;
}

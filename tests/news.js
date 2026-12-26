// 哲学ニュースの試験: node tests/news.js
// 前半はブラウザ不要（RSS/Atomの読み取り・関心語の採点）、後半は NEWS 画面（Playwright + Chromium）
const path = require('path'), {pathToFileURL} = require('url');
const {serve, launch, ok, finish, watch, noSplash, NEWS_URL, routeNews} = require('./helpers.js');
const imp = f => import(pathToFileURL(path.join(__dirname, '..', f)).href);

(async () => {
  const {parseFeed} = await imp('scripts/feed.mjs');
  const {parseKeywords, score, rank, normalize, DEFAULT_KEYWORDS, TAGS, usedTags, splitIdea} = await imp('js/news.js');
  const tr = await imp('scripts/translate.mjs');

  // ---- RSS / Atom の読み取り ----
  const rss = `<?xml version="1.0"?><rss><channel><title>Feed</title>
    <item><title><![CDATA[Différance & Time: a <i>new</i> book]]></title><link>https://ex.org/a?x=1&amp;y=2</link>
      <pubDate>Tue, 15 Dec 2026 10:00:00 +0000</pubDate><description>&lt;p&gt;On Derrida&amp;#8217;s temporal logic&lt;/p&gt;</description></item>
    <item><title>Bad link</title><link>javascript:alert(1)</link></item>
    <item><title>No date</title><link>https://ex.org/b</link><description><![CDATA[<script>x()</script><b>bold</b> text]]></description></item>
  </channel></rss>`;
  const r = parseFeed(rss);
  ok(r.length === 2, 'RSS：javascript: のリンクは捨てる（' + r.length + '件）');
  ok(r[0].title === 'Différance & Time: a new book', 'RSS：CDATAとタグを平文に（' + r[0].title + '）');
  ok(r[0].link === 'https://ex.org/a?x=1&y=2', 'RSS：リンクの実体参照を戻す');
  ok(r[0].date === '2026-12-15T10:00:00.000Z', 'RSS：日付をISOに');
  ok(r[0].summary === 'On Derrida’s temporal logic', 'RSS：二重にエスケープされた説明を平文に（' + r[0].summary + '）');
  ok(r[1].summary === 'bold text' && r[1].date === '', 'RSS：script を除く・日付なしは空');
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title type="html">Modal &amp;amp; Tense Logic</title>
    <link rel="replies" href="https://ex.org/c#comments"/><link rel="alternate" href="https://ex.org/c"/>
    <updated>2026-12-10T00:00:00Z</updated><summary>Possible worlds</summary></entry></feed>`;
  const a = parseFeed(atom);
  ok(a.length === 1 && a[0].link === 'https://ex.org/c' && a[0].title === 'Modal & Tense Logic', 'Atom：alternate のリンクと題名');

  // ---- 関心語と採点 ----
  const kws = parseKeywords('# comment\ntense 2\nlogic* \n差異 3\nDifferance 3\nmodal logic\n\nbad 0');
  ok(kws.map(k => k.term).join('|') === 'tense|logic*|差異|Differance|modal logic', '関心語：コメント・空行・重み0を除く');
  const t = s => score({title: s, summary: ''}, kws).score;
  ok(t('Tension in the field') === 0, '英語は語の境目で照合（tense ≠ tension）');
  ok(t('Two tenses') === 4, '複数形は当たる・題名は2倍');
  ok(t('Logical pluralism') === 2, '* で前方一致（logic* → logical）');
  ok(t('Derrida on différance') === 6, 'アクセント記号を区別しない');
  ok(t('差異と反復') === 6, '日本語は含むかどうか');
  ok(t('Modal-logic and modal  logic') > 0, '複数語は空白・ハイフンをまたいで当たる');
  ok(score({title: 'x', summary: 'tense'}, kws).score === 2, '説明での一致は等倍');
  const items = [
    {title: 'Faculty news', summary: 'jobs', date: '2026-12-17'},
    {title: 'Tense logic today', summary: '', date: '2026-12-01'},
    {title: 'Notes', summary: 'a tense moment', date: '2026-12-16'},
  ];
  const rel = rank(items, kws);
  ok(rel.length === 2 && rel[0].title === 'Tense logic today', '関連のみ：点の高い順、無関係は除く');
  ok(rank(items, kws, true)[0].title === 'Faculty news', 'すべて：新しい順');
  ok(parseKeywords(DEFAULT_KEYWORDS).length > 20, '既定の関心語が読める');
  const n = normalize({generated: 'x', sources: [{id: 's', name: 'SEP', ok: true}], items: [{source: 's', title: 'T', link: 'javascript:1'}, {source: 's', title: 'U', link: 'https://e.org', date: 'bad'}, null]});
  ok(n.items.length === 1 && n.items[0].source === 'SEP' && n.items[0].date === '' && n.generated === '', 'news.json の検査：危険なリンク・壊れた項目を捨てる');
  let threw = false; try { normalize({}); } catch { threw = true; }
  ok(threw, 'news.json の形が違えば読み込まない');

  // ---- 日本語化・タグ（Claude は偽物に差し替える） ----
  ok(JSON.stringify(TAGS) === JSON.stringify(tr.TAGS), 'タグの一覧がアプリとスクリプトで同じ');
  const calls = [];
  const fake = reply => ({beta: {messages: {create: async req => { calls.push(req); return reply(req); }}}});
  const echo = req => {
    const input = JSON.parse(req.messages[0].content.split('\n\n')[1]);
    return {stop_reason: 'end_turn', content: [{type: 'text', text: JSON.stringify({items: input.map(x => ({id: x.id, title_ja: '訳：' + x.title, summary_ja: '要約：' + x.text.slice(0, 10), tags: ['形而上学', '存在しないタグ', '形而上学']}))})}]};
  };
  const arts = Array.from({length: 17}, (_, i) => ({source: 'dn', title: 'T' + i, link: 'https://e.org/' + i, text: 'body ' + i, summary: 's'}));
  const prevNews = {items: [{link: 'https://e.org/0', title: 'T0', title_ja: '前の訳', summary_ja: '前の要約', tags: ['論理学']}, {link: 'https://e.org/1', title: '題名が変わった', title_ja: '古い'}]};
  const res = await tr.translate(arts, prevNews, fake(echo));
  ok(res.reused === 1 && res.made === 16 && res.failed === 0, '訳済みは使い回し、残りを訳す（' + JSON.stringify(res) + '）');
  ok(calls.length === 2, '15件ずつまとめて頼む（' + calls.length + '回）');
  ok(arts[0].title_ja === '前の訳' && arts[0].tags.join() === '論理学', '同じリンク・同じ題名なら前の訳とタグ');
  ok(arts[1].title_ja === '訳：T1', '題名が変わった記事は訳し直す');
  ok(arts[2].tags.join() === '形而上学', 'タグは一覧にあるものだけ・重複なし');
  ok(calls[0].model === 'claude-opus-5-5' && calls[0].output_config.format.type === 'json_schema' && calls[0].fallbacks === 'default', 'モデル・構造化出力・フォールバックの指定');
  ok(!JSON.stringify(calls[0].messages).includes('差異 3'), '関心語は送らない');
  const arts2 = [{source: 'x', title: 'A', link: 'https://e.org/a', text: ''}];
  const r2 = await tr.translate(arts2, null, fake(() => ({stop_reason: 'refusal', content: []})), () => {});
  ok(r2.failed === 1 && !arts2[0].title_ja, '断られたら英語のまま');
  const keep = [{title: 'X', link: 'https://e.org/x'}, {title: 'Y', link: 'https://e.org/y'}];
  ok(tr.carryOver(keep, {items: [{link: 'https://e.org/x', title: 'X', title_ja: '外で訳した題名', summary_ja: '要約', tags: ['現象学', 'zz']}]}) === 1 && keep[0].title_ja === '外で訳した題名' && keep[0].tags.join() === '現象学' && !keep[1].title_ja,
    'APIなしでも前回の訳とタグを引き継ぐ（外部で書き足した訳を翌朝消さない）');
  const r3 = await tr.translate([{source: 'x', title: 'B', link: 'https://e.org/b'}], null, fake(() => { throw Error('net'); }), () => {});
  ok(r3.failed === 1, '通信に失敗しても止まらない');

  const ja = normalize({items: [{title: 'On Time', title_ja: '時間について', summary_ja: '差異と時間', link: 'https://e.org/t', tags: ['時間論', 'xx']}, {title: 'Jobs', link: 'https://e.org/j', tags: ['業界・学会']}]});
  ok(ja.items[0].tags.join() === '時間論', 'news.json のタグは一覧にあるものだけ');
  ok(score(ja.items[0], kws).score === 3, '日本語の要約でも関心語に当たる（差異）');
  ok(rank(ja.items, kws, true, '業界・学会').map(x => x.title).join() === 'Jobs', 'タグで絞り込める');
  ok(usedTags(ja.items).join() === '時間論,業界・学会', '使われているタグを一覧の順で');

  const sp = splitIdea('要約です。\n【応用案】試してみる。');
  ok(sp.summary === '要約です。' && sp.idea === '試してみる。' && splitIdea('要約だけ').idea === '', '要約と【応用案】を分ける');

  // ---- NEWS 画面 ----
  const {server, url} = await serve();
  const origin = url.replace(/\/$/, '');
  const b = await launch();
  const ctx = await b.newContext(); await noSplash(ctx);
  let hits = 0;
  await routeNews(ctx, {generated: '2026-12-18T21:00:00Z', sources: [{id: 'dn', name: 'Daily Nous', ok: true}, {id: 'sep', name: 'SEP', ok: true}, {id: 'x', name: 'X', ok: false}],
    items: [
      {source: 'dn', title: 'Hiring roundup', link: 'https://ex.org/1', date: '2026-12-18T00:00:00Z', summary: 'jobs'},
      {source: 'sep', title: 'Temporal Logic (revised)', link: 'https://ex.org/2', date: '2026-12-10T00:00:00Z', summary: 'tense, modality and time', title_ja: '時相論理（改訂）', summary_ja: '時制・様相・時間を扱う項目の改訂。' + 'あ'.repeat(200) + '\n【応用案】DTPの順序と比べる。', tags: ['論理学', '時間論']},
      {source: 'dn', title: '<img src=x onerror=alert(1)>', link: 'https://ex.org/3', date: '2026-12-11T00:00:00Z', summary: 'difference <script>alert(1)</script>'},
      {source: 'dn', title: 'Evil', link: 'javascript:alert(1)', date: '2026-12-12T00:00:00Z', summary: 'difference'},
    ]});
  ctx.on('request', q => { if (q.url() === NEWS_URL) hits++; });
  const p = await ctx.newPage();
  const errs = [], dialogs = []; watch(p, origin, errs, dialogs, [NEWS_URL]);
  await p.goto(url); await p.waitForSelector('#newsLink');
  ok(hits === 0, 'メニューを開いただけではニュースを取りに行かない');
  await p.click('#newsLink');
  await p.waitForSelector('#newsList li a');
  const titles = await p.$$eval('#newsList li a', as => as.map(a => a.textContent));
  ok(titles[0] === '時相論理（改訂）' && (await p.textContent('#newsList li .orig')) === 'Temporal Logic (revised)', '日本語の題名を出し、原題も添える');
  ok((await p.textContent('#newsList li .s')).startsWith('時制・様相・時間を扱う項目の改訂。') && (await p.textContent('#newsList li .s')).length > 200, '日本語の要約は160字で切らずに全文');
  ok((await p.textContent('#newsList li .idea')) === '応用案DTPの順序と比べる。', '【応用案】は要約と分けて表示');
  ok((await p.$$eval('#newsList li:first-child .tag', b => b.map(x => x.textContent))).join() === '論理学,時間論', '分野タグを出す');
  ok(await p.evaluate(() => { const b = [...document.querySelectorAll('#newsList .tag')]; return b.length > 0 && b.every(x => x.offsetHeight >= 44); }), '分野タグの高さは44px以上');
  ok(!titles.includes('Hiring roundup'), '関連のみ：研究分野に当たる記事が上、無関係は出ない（' + titles.join(' / ') + '）');
  ok(!titles.includes('Evil'), 'javascript: のリンクは出さない');
  ok(await p.$eval('#newsList', e => !e.querySelector('img,script')), '題名・説明のHTMLは文字として表示');
  const link = await p.$eval('#newsList li a', a => ({t: a.target, r: a.rel}));
  ok(link.t === '_blank' && link.r.includes('noreferrer'), '記事は別タブ・参照元を送らない');
  const info = await p.textContent('#newsInfo');
  ok(info.includes('3誌中2誌') && info.includes('関連 2件 / 全 3件'), '取得状況の表示（' + info + '）');
  ok((await p.$$eval('#newsList .hit', e => e.map(x => x.textContent))).includes('temporal logic'), '当たった関心語を示す');

  await p.click('#newsList .tag'); await p.waitForTimeout(50);
  ok((await p.$$eval('#newsList li a', as => as.length)) === 1 && (await p.inputValue('#newsTag')) === '論理学', 'タグを押すとその分野だけ');
  await p.click('#newsList .tag'); await p.waitForTimeout(50);
  ok((await p.inputValue('#newsTag')) === '', 'もう一度押すと解除');

  await p.click('#newsAll'); await p.waitForTimeout(50);
  ok((await p.$$eval('#newsList li a', as => as.map(a => a.textContent)))[0] === 'Hiring roundup', 'すべて：新しい順に全件');
  await p.click('#newsRel');

  // 関心語を変えると並びが変わり、再読込後も残る
  await p.click('.kw summary');
  await p.fill('#newsKeywords', 'hiring 5');
  await p.click('#newsKwSave'); await p.waitForTimeout(100);
  ok((await p.$$eval('#newsList li a', as => as.map(a => a.textContent))).join() === 'Hiring roundup', '関心語を変えると選び直す');
  await p.reload(); await p.waitForSelector('#newsList li a');
  ok((await p.inputValue('#newsKeywords')) === 'hiring 5', '関心語は端末内に保存される');
  await p.click('.kw summary'); await p.click('#newsKwReset'); await p.waitForTimeout(100);
  ok((await p.$$eval('#newsList li a', as => as.map(a => a.textContent)))[0] === '時相論理（改訂）', '既定に戻せる');

  // 取得できないとき
  const ctx2 = await b.newContext(); await noSplash(ctx2);
  await ctx2.route(NEWS_URL, r => r.fulfill({status: 404, body: '', headers: {'access-control-allow-origin': '*'}}));
  const p2 = await ctx2.newPage(); const errs2 = []; watch(p2, origin, errs2, [], [NEWS_URL]);
  await p2.goto(url + '#news'); await p2.waitForFunction(() => document.getElementById('newsInfo').textContent.includes('読み込めません'));
  ok(true, '取得できないときは知らせる');
  ok(errs2.filter(e => !e.includes('404')).length === 0, '取得失敗でも例外なし' + (errs2.length ? '：' + errs2.join(' | ') : ''));

  ok(errs.length === 0 && dialogs.length === 0, 'エラー・CSP違反・news.json以外の外部通信なし' + (errs.length ? '：' + errs.join(' | ') : ''));
  await b.close(); server.close(); finish();
})().catch(e => { console.log('FAIL ' + e.stack); process.exit(1); });

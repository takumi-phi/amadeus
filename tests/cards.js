// AWS のカードの取り込み: node tests/cards.js （要 Playwright + Chromium）。カードは架空、GitHub は模擬
const fs = require('fs'), os = require('os'), path = require('path');
const {serve, launch, ok, finish, watch, freshPage} = require('./helpers.js');
const TOKEN = 'github_pat_TESTONLY', REPO = 'someone/cards-test', API = 'https://api.github.com/';
const card = (id, day, text, x = {}) => ({id, created: `2026-12-0${day}T00:00:00.000Z`, updated: `2026-12-0${day}T00:00:00.000Z`, text, kind: 'thought', source: {}, folders: [], links: [], ...x});
const CARDS = [
  card('c1', 1, '架空の主張。規則は使用のなかにある。'),
  card('c2', 2, '使用だけでは規則を外れることを説明できない。', {links: [{type: '反論', to: 'c1', at: ''}, {type: '補足', to: 'c3', at: ''}]}),
  card('c3', 3, '規則に従うことは実践である', {kind: 'quote', source: {author: '架空太郎', title: '架空の本', publisher: '架空書房', locator: 'p. 12'}}),
  card('c4', 4, '実践とは何か', {kind: 'reading', note: '疑問', source: {title: '架空の本'}}),
];
(async () => {
  globalThis.self ??= globalThis;   // store.js はブラウザを前提にしている
  const m = await import('../js/cards.js');
  const {server, url} = await serve(), origin = url.replace(/\/$/, '');
  const b = await launch(), errs = [], dialogs = [], calls = [];
  let mode = 'ok', priv = true, cards = CARDS;
  ok(m.repoName('https://github.com/a-b/c.d.git') === 'a-b/c.d' && m.repoName('だめ') === '', 'リポジトリ名の読み取り');
  let bad = 0; for (const t of ['{', '{"app":"amadeus","data":{"cards":[]}}', 'null']) try { m.parse(t); } catch { bad++; }
  ok(bad === 3, 'AWS の記録でないものは断る');
  const cs = m.parse(JSON.stringify({app: 'amadeus-writing', data: {cards: [...CARDS, null, {id: 'x'}, {id: 'y', text: '欄が欠けた'}]}})), by = id => cs.find(c => c.id === id);
  ok(cs.length === 5 && by('y').source.title === '', '壊れたカードは飛ばし、欠けた欄は空にする');
  ok(['c1', 'c2', 'c3', 'c4'].map(i => m.suggest(by(i))).join() === '命題,想定反論,前提,問い', '部品の種類の候補');
  ok(m.bodyOf(by('c3')) === '「規則に従うことは実践である」\n（架空太郎『架空の本』（架空書房）、p. 12）', '引用に著者・書名・頁が付く');
  let n = 0; const mk = (ids, parts) => m.plan(ids.map(i => ({card: by(i), type: '命題'})), parts, cs, 'd', '2026-12-28T00:00:00.000Z', () => 'p' + ++n);
  const first = mk(['c2'], []), second = mk(['c1', 'c2'], first.add);
  ok(first.add[0].relations.length === 0 && second.add.length === 1 && second.link[0].id === 'p1' && second.link[0].to === second.add[0].id, '後から相手を取り込んでも反論がつながり、二重には入らない');

  const ctxOpts = {viewport: {width: 375, height: 667}, acceptDownloads: true};
  const p = await freshPage(b, ctxOpts); watch(p, origin, errs, dialogs, [API]);
  await p.context().route(API + '**', r => {
    const q = r.request(); calls.push({method: q.method(), url: q.url(), auth: q.headers().authorization, body: q.postData()});
    const send = (status, o) => r.fulfill({status, contentType: 'application/json', headers: {'access-control-allow-origin': '*'}, body: JSON.stringify(o)});
    if (q.method() === 'OPTIONS') return r.fulfill({status: 204, headers: {'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization'}});
    if (mode === 'down') return r.abort();
    if (mode === '401') return send(401, {});
    if (!q.url().includes('/contents/')) return send(200, {private: priv});
    return send(200, {sha: 's' + cards.length, encoding: 'base64', content: Buffer.from(JSON.stringify({app: 'amadeus-writing', schema: 5, data: {cards}})).toString('base64')});
  });
  const dump = s => p.evaluate(s => new Promise(res => { const r = indexedDB.open('amadeus'); r.onsuccess = () => { const q = r.result.transaction(s).objectStore(s).getAll(); q.onsuccess = () => { r.result.close(); res(q.result); }; }; }), s);
  const go = async (h, s) => { await p.goto(url + h); await p.waitForSelector(`[data-screen=${s}]:not([hidden])`); };
  await go('#write', 'write'); await p.fill('#newTitle', '架空の論文'); await p.click('#newDoc'); await p.waitForSelector('[data-screen=doc]:not([hidden])');
  await go('#compose', 'compose'); await p.click('#toCards'); await p.waitForSelector('[data-screen=cards]:not([hidden])');
  ok(await p.isHidden('#cardsBody') && (await p.textContent('#cardsInfo')).includes('SETTINGS') && !calls.length, 'つなぐ前は案内だけで、通信しない');

  await go('#settings', 'settings');
  const connect = async (t = TOKEN) => { await p.fill('#awsRepo', REPO); await p.fill('#awsToken', t); await p.click('#awsForm button'); await p.waitForFunction(() => !document.querySelector('#awsForm button').disabled); return p.textContent('#awsInfo'); };
  ok((await connect('ghp_x')).includes('github_pat_') && !calls.length, '広い権限の鍵は送る前に断る');
  mode = '401'; ok((await connect()).includes('鍵が無効'), '無効な鍵の知らせ');
  mode = 'ok'; priv = false; ok((await connect()).includes('公開されている'), '公開リポジトリにはつながない');
  priv = true; ok((await connect()).includes('カード 4枚') && await p.isHidden('#awsForm') && await p.inputValue('#awsToken') === '', 'つながり、鍵の欄は空になる');

  await go('#compose', 'compose'); await p.click('#toCards'); await p.waitForSelector('#cardsList input');
  await p.waitForFunction(() => document.getElementById('cardsInfo').textContent.startsWith('カード 4枚'));
  ok(await p.locator('#cardsList li').count() === 4 && (await p.textContent('#cardsList')).includes('への反論') && await p.isDisabled('#cardsAdd'), 'カードが並び、反論の相手が見える');
  await p.fill('#cardsQ', '架空太郎'); await p.waitForFunction(() => document.querySelectorAll('#cardsList li').length === 1);
  await p.check('#cardsList input'); await p.fill('#cardsQ', ''); await p.waitForFunction(() => document.querySelectorAll('#cardsList li').length === 4);
  ok(await p.textContent('#cardsAdd') === '1枚を部品にする', '検索を変えても選んだカードが残る');
  const li = t => p.locator('#cardsList li').filter({has: p.locator('.ptext', {hasText: t})});
  await li('架空の主張').locator('input').check(); await li('架空の主張').locator('select').selectOption('テーゼ');
  await li('説明できない').locator('input').check();
  ok(await li('説明できない').locator('select').inputValue() === '想定反論', '反論のカードは想定反論が候補になる');
  for (const w of [320, 375, 430, 820]) { await p.setViewportSize({width: w, height: 667}); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), w + 'px で横にはみ出さない'); }
  ok(await p.evaluate(() => [...document.querySelectorAll('#cardsQ,#cardsList select')].every(e => parseFloat(getComputedStyle(e).fontSize) >= 16)), '入力欄が16px以上');
  if (process.env.SHOT) for (const [w, h] of [[375, 667], [820, 1100]]) for (const c of ['dark', 'light']) { await p.setViewportSize({width: w, height: h}); await p.emulateMedia({colorScheme: c}); await p.waitForTimeout(400); await p.screenshot({path: `${process.env.SHOT}/cards-${w}-${c}.png`}); }
  await p.click('#cardsAdd'); await p.waitForSelector('[data-screen=compose]:not([hidden]) #tree li');
  let parts = await dump('parts'); const of = id => parts.find(x => x.card === id);
  ok(parts.length === 3 && of('c1').type === 'テーゼ' && of('c2').relations.length === 1 && of('c2').relations[0].type === '反論する' && of('c2').relations[0].to === of('c1').id, '部品になり、反論だけが線になる');
  ok(await p.locator('#tree .rel-反論').count() === 1, '論証マップに反論が出る');

  await go('#part/' + of('c3').id, 'part');
  await p.click('#partCard summary');
  ok((await p.textContent('#partCard')).includes('規則に従うことは実践である'), '部品から元のカードを読める');
  await p.fill('#partText', '論文用に書き直した'); await p.waitForTimeout(900);
  parts = await dump('parts'); ok(of('c3').text === '論文用に書き直した' && of('c3').card === 'c3', '書き直しても元のカードがたどれる');

  cards = [...CARDS, card('c5', 5, '新しい架空のカード')];
  await go('#cards/' + of('c1').docId, 'cards'); await p.waitForFunction(() => document.getElementById('cardsInfo').textContent.startsWith('カード 5枚'));
  ok(await p.locator('#cardsList li.made').count() === 3 && await p.locator('#cardsList input').count() === 2, '開くと新しいカードが加わり、取り込み済みは選べない');
  mode = 'down'; await p.reload(); await p.waitForFunction(() => document.getElementById('cardsInfo').textContent.includes('つながらない'));
  ok(await p.locator('#cardsList li').count() === 5, 'オフラインでも控えから選べる'); mode = 'ok';

  await go('#export', 'export');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#json')]), raw = fs.readFileSync(await dl.path(), 'utf8');
  ok(!raw.includes('github_pat_') && !raw.includes(REPO) && !raw.includes('新しい架空のカード') && raw.includes('"card"'), 'バックアップに鍵と控えが入らず、元のカードのIDは入る');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'amadeus-cards-')), f = path.join(tmp, 'b.json'), f2 = path.join(tmp, 'v2.json'); fs.writeFileSync(f, raw);
  const v2 = JSON.parse(raw.slice(1)); v2.schema = 2; v2.data.parts = [{...v2.data.parts[0], id: 'old'}]; delete v2.data.parts[0].card; v2.data.documents = []; fs.writeFileSync(f2, JSON.stringify(v2));
  const B = await freshPage(b); watch(B, origin, errs, dialogs); await B.goto(url + '#export'); await B.waitForSelector('[data-screen=export]:not([hidden])');
  for (const x of [f, f2]) { await B.setInputFiles('#file', x); await B.waitForTimeout(500); }
  const back = await B.evaluate(() => new Promise(res => { const r = indexedDB.open('amadeus'); r.onsuccess = () => { const q = r.result.transaction('parts').objectStore('parts').getAll(); q.onsuccess = () => res(q.result); }; }));
  ok(back.length === 4 && back.filter(x => x.card).length === 3 && back.find(x => x.id === 'old').card === '', '復元で元のカードのIDが残り、schema 2 のJSONも読める');

  await go('#settings', 'settings'); await p.click('#awsOff'); await p.waitForSelector('#awsForm:not([hidden])');
  const meta = JSON.stringify(await dump('meta')); ok(!meta.includes('github_pat_') && !meta.includes('架空') && (await dump('parts')).length === 3, '解除で鍵と控えが消え、部品は残る');
  ok(calls.length > 3 && calls.every(c => (c.method === 'GET' || c.method === 'OPTIONS') && !c.body && c.url.startsWith(API + 'repos/' + REPO) && !c.url.includes('github_pat_')), 'GitHub へは GET だけで、何も送らない');
  const real = errs.filter(e => !/Failed to load resource|ERR_FAILED/.test(e)); ok(!real.length, '例外・CSP違反・想定外の通信なし ' + real.join(' / '));
  await b.close(); server.close(); finish();
})().catch(e => { console.error(e); process.exit(1); });

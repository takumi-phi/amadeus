// Biblioscopeからの同期: node tests/sync.js （要 Playwright + Chromium）
// BiblioscopeのJSON（v2）と同じ端末のlocalStorageから文献メモを写し、本文に引用を挿入する。データはすべてダミー
const fs = require('fs'), os = require('os'), path = require('path');
const {serve, launch, ok, finish, watch, freshPage} = require('./helpers.js');

const T = d => '2026-12-' + d + 'T09:00:00.000Z';
const note = (id, o) => ({id, book: '', author: '', translator: '', edition: '', volume: '', page: '', topic: '', claim: '', quote: '', concept: '', question: '', connection: '', priority: false, created: T(10), updated: T(10), ...o});
const N1 = note('n-1', {book: '差異と反復', author: 'ドゥルーズ', translator: '財津理', volume: '上', page: 'p.12', topic: '序論', quote: '反復は一般性ではない', concept: '差異', priority: true});
const N2 = note('n-2', {book: '存在と時間', author: 'ハイデガー', translator: '中山元', volume: '1', page: 'p.40', claim: '現存在の分析'});
const N3 = note('n-3', {book: '純粋理性批判', author: 'カント', claim: '超越論的'});
const bib = (notes, deleted = []) => JSON.stringify({version: 2, exported: T(18), notes, deleted, books: []});

(async () => {
  const {server, url} = await serve();
  const origin = url.replace(/\/$/, '');
  const b = await launch();
  const errs = [], dialogs = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'amadeus-sync-'));
  const file = (name, s) => { const f = path.join(tmp, name); fs.writeFileSync(f, '\uFEFF' + s); return f; };
  const sources = pg => pg.evaluate(() => new Promise(res => {
    const r = indexedDB.open('amadeus'); r.onsuccess = () => { const q = r.result.transaction('sources').objectStore('sources').getAll(); q.onsuccess = () => res(q.result.sort((a, b) => a.id < b.id ? -1 : 1)); };
  }));
  const toExport = async pg => { await pg.goto(url + '#export'); await pg.waitForSelector('[data-screen=export]:not([hidden])'); };
  const readBib = async (pg, f) => { dialogs.length = 0; await pg.setInputFiles('#bibFile', f); await pg.waitForTimeout(400); };

  const A = await freshPage(b, {acceptDownloads: true}); watch(A, origin, errs, dialogs);
  await toExport(A);
  ok((await A.textContent('#syncInfo')).includes('まだ同期していません'), '未同期の表示');

  // 1. JSON v2 から初回同期
  const v1 = file('bib1.json', bib([N1, N2, N3]));
  await readBib(A, v1);
  ok(dialogs.some(m => m.startsWith('Biblioscopeのメモ 3件：新規 3')), '確認に件数が出る');
  let s = await sources(A);
  ok(s.length === 3 && s.find(x => x.id === 'n-1').quote === '反復は一般性ではない' && s.find(x => x.id === 'n-1').priority === true, '3件が全欄そのまま写る');
  ok((await A.textContent('#syncInfo')).includes('文献メモ 3件'), '最終同期日時と件数');

  // 2. 同じJSONをもう一度：重複しない・確認も出ない
  await readBib(A, v1);
  ok(dialogs.length === 0 && (await sources(A)).length === 3 && (await A.textContent('#status')).includes('変更なし'), '再同期で重複しない');

  // 3. Biblioscopeで1件を直し、1件を消したJSON
  const v2 = file('bib2.json', bib([{...N1, claim: '直した主張', updated: T(17)}, N3], [{id: 'n-2', deleted: T(17)}]));
  await readBib(A, v2);
  ok(dialogs.some(m => m.includes('更新 1') && m.includes('削除 1')), '更新・削除の件数が出る');
  s = await sources(A);
  ok(s.length === 2 && s.find(x => x.id === 'n-1').claim === '直した主張' && !s.some(x => x.id === 'n-2'), '編集と削除が反映される');

  // 4. 古いJSONを読んでも、消したメモは復活せず、直したメモも戻らない
  await readBib(A, v1);
  s = await sources(A);
  ok(s.length === 2 && s.find(x => x.id === 'n-1').claim === '直した主張', '古いJSONで巻き戻らない・復活しない');

  // 5. 別アプリのJSONは拒否
  await readBib(A, file('am.json', JSON.stringify({app: 'amadeus', schema: 2, data: {}})));
  ok(dialogs.some(m => m.startsWith('JSONを読み込めませんでした')), 'AmadeusのJSONをBiblioscopeとして読まない');

  // 6. 同じ端末のBiblioscope（localStorage）がないとき
  dialogs.length = 0; await A.click('#syncLocal'); await A.waitForTimeout(200);
  ok(dialogs.some(m => m.includes('Biblioscopeのメモが見つかりません')), 'この端末にBiblioscopeがなければ案内');

  // 7. 同じ端末のBiblioscope（同じオリジンの localStorage）から
  const N4 = note('n-4', {book: 'エチカ', author: 'スピノザ', updated: T(18), created: T(18)});
  await A.evaluate(([notes, del]) => { localStorage.setItem('biblioscope.notes.v1', JSON.stringify(notes)); localStorage.setItem('biblioscope.deleted.v1', JSON.stringify(del)); },
    [[{...N1, claim: '直した主張', updated: T(17)}, N3, N4], {'n-2': T(17)}]);
  dialogs.length = 0; await A.click('#syncLocal'); await A.waitForTimeout(400);
  ok(dialogs.some(m => m.includes('新規 1')) && (await sources(A)).length === 3, 'この端末のBiblioscopeから新しいメモを取り込む');
  ok(await A.evaluate(() => localStorage.getItem('biblioscope.notes.v1').includes('エチカ')), 'Biblioscope側のデータは書き換えない');

  // 8. 本文へ引用を挿入
  await A.goto(url + '#write'); await A.waitForSelector('[data-screen=write]:not([hidden])');
  await A.fill('#newTitle', '差異論'); await A.click('#newDoc'); await A.waitForSelector('[data-screen=doc]:not([hidden])');
  ok((await A.textContent('#srcCount')) === '(3)', '文書画面に文献メモの件数');
  await A.click('#srcPanel summary');
  ok(await A.locator('#srcList li').count() === 3 && (await A.locator('#srcList li').first().textContent()).includes('★'), '精読候補が先頭に出る');
  await A.fill('#srcQuery', 'ﾄﾞｩﾙｰｽﾞ 差異');
  ok(await A.locator('#srcList li').count() === 1, '全角半角を無視して全語で絞り込む');
  await A.locator('#srcList button').first().click(); await A.waitForTimeout(800);
  const issues = A.locator('#sections textarea').nth(2);
  ok(await issues.inputValue() === '「反復は一般性ではない」（ドゥルーズ『差異と反復』、財津理訳、上、p.12）', 'どこにも触れていなければ「論点」へ引用と出典');
  const first = A.locator('#sections textarea').nth(0);
  await first.fill('前文。後文。'); await first.evaluate(t => t.setSelectionRange(3, 3));
  await A.fill('#srcQuery', 'カント'); await A.locator('#srcList button').first().click(); await A.waitForTimeout(800);
  ok(await first.inputValue() === '前文。（カント『純粋理性批判』）後文。', '最後に触れた節のカーソル位置へ挿入（引用なしは出典のみ）');
  await A.reload(); await A.waitForSelector('[data-screen=doc]:not([hidden])');
  ok((await A.locator('#sections textarea').nth(0).inputValue()).includes('『純粋理性批判』'), '2つ目の節への挿入も自動保存される（保存後に別の節を編集しても失わない）');

  // 9. AmadeusのJSONバックアップに文献メモも入り、空の環境へ戻せる。schema 1 のバックアップも読める
  await toExport(A);
  const [dl] = await Promise.all([A.waitForEvent('download'), A.click('#json')]);
  const bk = path.join(tmp, 'amadeus.json'); fs.copyFileSync(await dl.path(), bk);
  const j = JSON.parse(fs.readFileSync(bk, 'utf8').slice(1));
  ok(j.schema === 2 && j.data.sources.length === 3 && j.deleted.sources.some(t => t.id === 'n-2'), 'バックアップに文献メモと削除記録');
  const B = await freshPage(b); watch(B, origin, errs, dialogs);
  await toExport(B);
  dialogs.length = 0; await B.setInputFiles('#file', bk); await B.waitForTimeout(500);
  ok(dialogs.some(m => m.includes('文献メモ：新規 3')) && JSON.stringify(await sources(B)) === JSON.stringify(await sources(A)), '空の環境へ文献メモも復元');
  const old = {...j, schema: 1, data: {documents: j.data.documents, parts: [], versions: []}, deleted: {documents: [], parts: [], versions: []}};
  const C = await freshPage(b); watch(C, origin, errs, dialogs);
  await toExport(C);
  dialogs.length = 0; await C.setInputFiles('#file', file('old.json', JSON.stringify(old))); await C.waitForTimeout(500);
  ok(dialogs.some(m => m.includes('文書：新規 1')), 'schema 1 の古いバックアップも読める');

  // 10. iPhone幅で文献メモ欄を開いてもはみ出さない
  const P = await freshPage(b, {viewport: {width: 320, height: 640}}); watch(P, origin, errs, dialogs);
  await toExport(P);
  await readBib(P, v1);
  await P.goto(url + '#write'); await P.waitForSelector('[data-screen=write]:not([hidden])');
  await P.click('#newDoc'); await P.waitForSelector('[data-screen=doc]:not([hidden])');
  await P.click('#srcPanel summary');
  ok(await P.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '320pxで横はみ出しなし');
  ok(await P.evaluate(() => parseFloat(getComputedStyle(document.getElementById('srcQuery')).fontSize) >= 16), '検索欄16px以上');

  ok(errs.length === 0, 'エラー・CSP違反・外部通信なし' + (errs.length ? '：' + errs.join(' | ') : ''));
  await b.close(); server.close(); finish();
})().catch(e => { console.log('FAIL ' + e.stack); process.exit(1); });

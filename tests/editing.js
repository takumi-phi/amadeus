// 編集中の保存の回帰試験（紅莉栖班レビュー A-R01・A-R02）: node tests/editing.js （要 Playwright + Chromium）
const fs = require('fs'), os = require('os'), path = require('path');
const {serve, launch, ok, finish, watch, noSplash} = require('./helpers.js');
const dumpDocs = pg => pg.evaluate(() => new Promise(res => {
  const r = indexedDB.open('amadeus'); r.onsuccess = () => { const q = r.result.transaction('documents').objectStore('documents').getAll(); q.onsuccess = () => { r.result.close(); res(q.result); }; };
}));
const sec = (pg, i) => pg.locator('#sections textarea').nth(i);
(async () => {
  const {server, url} = await serve();
  const origin = url.replace(/\/$/, '');
  const b = await launch();
  const errs = [], dialogs = [];
  const ctx = await b.newContext({acceptDownloads: true}); await noSplash(ctx);
  const A = await ctx.newPage(); watch(A, origin, errs, dialogs);
  await A.goto(url + '#write'); await A.waitForSelector('[data-screen=write]:not([hidden])');
  await A.fill('#newTitle', '追記試験'); await A.click('#newDoc'); await A.waitForSelector('[data-screen=doc]:not([hidden])');
  const id = (await A.evaluate(() => location.hash)).split('/')[1];
  const stored = async (pg = A) => (await dumpDocs(pg)).find(d => d.id === id);

  // ---- A-R01：自動保存のあとの追記が残る ----
  await sec(A, 0).fill('初稿'); await A.waitForTimeout(850);
  await sec(A, 0).fill('初稿＋追記'); await A.waitForTimeout(850);
  ok((await stored()).sections[0].body === '初稿＋追記', 'A-R01 同じ節への2回目の追記が保存される');
  ok((await A.textContent('#status')).startsWith('保存済み'), 'A-R01 保存済み表示');
  await sec(A, 1).fill('別の節'); await A.waitForTimeout(850);
  await sec(A, 0).fill('初稿＋追記＋三回目'); await A.waitForTimeout(850);
  let d = await stored();
  ok(d.sections[0].body === '初稿＋追記＋三回目' && d.sections[1].body === '別の節', 'A-R01 別の節への追記のあとも両方残る');
  // 保存処理の最中に入力する：保存を遅らせ、その間に追記する
  await A.evaluate(() => { window.__slow = 400; });
  await sec(A, 2).fill('保存中の前'); await A.waitForTimeout(700); // 600msで保存開始→400ms遅延中
  await sec(A, 2).fill('保存中の前＋保存中の追記');
  ok(!(await A.textContent('#status')).startsWith('保存済み'), 'A-R01 保存中に入力したら「保存済み」にしない');
  await A.waitForTimeout(1800);
  ok((await stored()).sections[2].body === '保存中の前＋保存中の追記', 'A-R01 保存中の追記も最後まで保存される');
  await A.evaluate(() => { window.__slow = 0; });
  await A.reload(); await A.waitForSelector('[data-screen=doc]:not([hidden])');
  ok(await sec(A, 0).inputValue() === '初稿＋追記＋三回目' && await sec(A, 2).inputValue() === '保存中の前＋保存中の追記', 'A-R01 再読込後も画面に全文');
  // WRITE→メニュー→BUILD と移っても残る（遷移前に保存）
  await sec(A, 3).fill('移動直前の追記'); await A.goto(url + '#compose'); await A.waitForTimeout(300);
  ok((await stored()).sections[3].body === '移動直前の追記', 'A-R01 保存待ちのまま画面を移っても残る');
  // JSONで別環境へ
  await A.goto(url + '#export'); await A.waitForSelector('[data-screen=export]:not([hidden])');
  const [dl] = await Promise.all([A.waitForEvent('download'), A.click('#json')]);
  const bk = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'amadeus-edit-')), 'b.json'); fs.copyFileSync(await dl.path(), bk);
  const ctxR = await b.newContext(); await noSplash(ctxR);
  const R = await ctxR.newPage(); watch(R, origin, errs, dialogs);
  await R.goto(url + '#export'); await R.waitForSelector('[data-screen=export]:not([hidden])');
  await R.setInputFiles('#file', bk); await R.waitForTimeout(500);
  const r = (await dumpDocs(R)).find(x => x.id === id);
  ok(r && JSON.stringify(r.sections) === JSON.stringify((await stored()).sections), 'A-R01 JSONから別環境に復元しても全文一致');

  // ---- A-R02：同じ文書を2つのタブで編集 ----
  const B = await ctx.newPage(); watch(B, origin, errs, dialogs);
  await A.goto(url + '#doc/' + id); await B.goto(url + '#doc/' + id);
  await A.waitForSelector('[data-screen=doc]:not([hidden])'); await B.waitForSelector('[data-screen=doc]:not([hidden])');
  // 別の欄：Aで本文、Bでテーゼ。Bが入力中（未保存）のうちにAが先に保存する
  await sec(A, 0).fill('Aの本文'); await A.waitForTimeout(300);
  await B.fill('#docThesis', 'Bのテーゼ'); await B.waitForTimeout(900);
  d = await stored();
  ok(d.sections[0].body === 'Aの本文', 'A-R02 別の欄：先に保存したAの本文が消えない');
  ok(!(await B.textContent('#status')).startsWith('保存済み') && await B.locator('#conflict').isVisible(), 'A-R02 別の欄：Bは「保存済み」にせず競合を知らせる');
  ok(await B.inputValue('#docThesis') === 'Bのテーゼ', 'A-R02 Bの未保存の入力は画面に残る');
  await B.click('#conflictCopy'); await B.waitForTimeout(500);
  let all = await dumpDocs(B);
  const copy = all.find(x => x.id !== id && x.title.startsWith('追記試験') && x.thesis === 'Bのテーゼ');
  ok(!!copy && copy.sections[0].body === '初稿＋追記＋三回目', 'A-R02 Bの入力を別の文書として退避できる');
  // 同じ欄
  await A.goto(url + '#doc/' + id); await B.goto(url + '#doc/' + id);
  await A.waitForSelector('[data-screen=doc]:not([hidden])'); await B.waitForSelector('[data-screen=doc]:not([hidden])');
  await sec(A, 1).fill('Aの版'); await A.waitForTimeout(300);
  await sec(B, 1).fill('Bの版'); await B.waitForTimeout(900);
  ok((await stored()).sections[1].body === 'Aの版' && await B.locator('#conflict').isVisible(), 'A-R02 同じ欄：Aの保存が残り、Bは競合表示');
  await B.click('#conflictReload'); await B.waitForTimeout(400);
  ok(await sec(B, 1).inputValue() === 'Aの版' && await B.locator('#conflict').isHidden(), 'A-R02 最新を開き直せる');
  // 通知が届かず古い版を開いたままのタブ（BroadcastChannelなし・休止からの復帰を想定）でも上書きしない
  const C = await ctx.newPage(); watch(C, origin, errs, dialogs);
  await C.addInitScript(() => { delete window.BroadcastChannel; });
  await C.goto(url + '#doc/' + id); await C.waitForSelector('[data-screen=doc]:not([hidden])');
  await sec(A, 4).fill('Aの反論'); await A.waitForTimeout(850);
  await C.fill('#docThesis', 'Cのテーゼ'); await C.waitForTimeout(850);
  ok((await stored()).sections[4].body === 'Aの反論' && await C.locator('#conflict').isVisible() && !(await C.textContent('#status')).startsWith('保存済み'), 'A-R02 古い版のタブ：保存時の版照合で止まる');
  await C.close();
  // 入力のないタブは、他のタブの保存に合わせて表示を更新する
  await sec(A, 1).fill('Aの再更新'); await A.waitForTimeout(1000);
  ok(await sec(B, 1).inputValue() === 'Aの再更新', 'A-R02 入力していないタブは最新に追従');
  // 片方で削除
  await A.click('#deleteDoc'); await A.waitForFunction(() => location.hash === '#write');
  await sec(B, 2).fill('削除後のBの入力'); await B.waitForTimeout(850);
  ok(!(await stored(B)) && await B.locator('#conflict').isVisible() && !(await B.textContent('#status')).startsWith('保存済み'), 'A-R02 削除済み：黙って復活させず競合表示');
  await B.click('#conflictCopy'); await B.waitForTimeout(500);
  all = await dumpDocs(B);
  ok(all.some(x => x.id !== id && x.sections[2].body === '削除後のBの入力'), 'A-R02 削除済みでも入力を別の文書として退避できる');

  // ---- A-R04：競合・保存失敗のまま画面を移っても入力を失わない ----
  const E = await ctx.newPage(), F = await ctx.newPage(); watch(E, origin, errs, dialogs); watch(F, origin, errs, dialogs);
  await E.goto(url + '#write'); await E.waitForSelector('[data-screen=write]:not([hidden])');
  await E.fill('#newTitle', '移動試験'); await E.click('#newDoc'); await E.waitForSelector('[data-screen=doc]:not([hidden])');
  const id4 = (await E.evaluate(() => location.hash)).split('/')[1];
  const get4 = async () => (await dumpDocs(E)).find(d => d.id === id4);
  await F.goto(url + '#write'); await F.waitForSelector('#docList a');
  await F.click('#docList a >> text=移動試験'); await F.waitForSelector('[data-screen=doc]:not([hidden])');
  await sec(E, 0).fill('Eの保存'); await E.waitForTimeout(300);
  await sec(F, 0).fill('Fの下書き全文'); await F.waitForTimeout(900);
  ok(await F.locator('#conflict').isVisible(), 'A-R04 前提：Fは競合中');
  // 一覧へ移ろうとする → 止まる
  await F.click('a[href="#write"]'); await F.waitForTimeout(400);
  ok(await F.evaluate(() => location.hash) === '#doc/' + id4 && await F.locator('[data-screen=doc]').isVisible(), 'A-R04 競合中に一覧へ移ろうとすると移動を取り消す');
  ok(await sec(F, 0).inputValue() === 'Fの下書き全文' && await F.locator('#conflictLeave').isVisible() && (await F.textContent('#conflictMsg')).includes('移動を止めました'), 'A-R04 入力全文が残り、移動を止めたことと「破棄して移動」を示す');
  // メニューのロゴ・ブラウザの戻るでも同じ
  await F.click('#home'); await F.waitForTimeout(400);
  ok(await F.evaluate(() => location.hash) === '#doc/' + id4 && await sec(F, 0).inputValue() === 'Fの下書き全文', 'A-R04 メニューへの移動も取り消す');
  await F.goBack(); await F.waitForTimeout(400);
  ok(await F.locator('[data-screen=doc]').isVisible() && await sec(F, 0).inputValue() === 'Fの下書き全文', 'A-R04 ブラウザの戻るでも入力が残る');
  ok((await get4()).sections[0].body === 'Eの保存', 'A-R04 先に保存したEの内容は維持');
  // 退避 → 再読込後も全文一致
  await F.click('#conflictCopy'); await F.waitForTimeout(500);
  const cid = (await F.evaluate(() => location.hash)).split('/')[1];
  await F.reload(); await F.waitForSelector('[data-screen=doc]:not([hidden])');
  ok(cid !== id4 && await sec(F, 0).inputValue() === 'Fの下書き全文' && (await dumpDocs(F)).find(d => d.id === cid).sections[0].body === 'Fの下書き全文', 'A-R04 退避した下書きは再読込後も全文一致');
  // 明示的な破棄で移動できる
  await F.goto(url + '#doc/' + id4); await F.waitForSelector('[data-screen=doc]:not([hidden])');
  await sec(E, 1).fill('Eの二回目'); await E.waitForTimeout(300);
  await sec(F, 1).fill('捨てる下書き'); await F.waitForTimeout(900);
  await F.click('a[href="#write"]'); await F.waitForTimeout(300);
  dialogs.length = 0; await F.click('#conflictLeave'); await F.waitForTimeout(400);
  ok(dialogs.some(m => m.includes('破棄して移動')) && await F.evaluate(() => location.hash) === '#write' && (await get4()).sections[1].body === 'Eの二回目', 'A-R04 確認のうえ破棄すると元の行き先へ移り、保存内容は変わらない');
  // 保存の例外：保存済みにせず、再試行で保存され、そのあと移動できる
  await E.goto(url + '#doc/' + id4); await E.waitForSelector('[data-screen=doc]:not([hidden])');
  await E.evaluate(() => { window.__put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function () { this.transaction.abort(); }; });
  await sec(E, 2).fill('失敗中の入力'); await E.waitForTimeout(900);
  ok(!(await E.textContent('#status')).startsWith('保存済み') && await E.locator('#conflictRetry').isVisible(), 'A-R04 保存失敗：保存済みにせず「もう一度保存」を出す');
  await E.click('a[href="#write"]'); await E.waitForTimeout(400);
  ok(await E.evaluate(() => location.hash) === '#doc/' + id4 && await sec(E, 2).inputValue() === '失敗中の入力', 'A-R04 保存失敗中は移動を止めて入力を保つ');
  await E.evaluate(() => { IDBObjectStore.prototype.put = window.__put; });
  await E.click('#conflictRetry'); await E.waitForTimeout(500);
  ok((await get4()).sections[2].body === '失敗中の入力' && await E.evaluate(() => location.hash) === '#write', 'A-R04 再試行で保存され、止めていた移動を続ける');
  // 正常時は従来どおり移動できる
  await E.goto(url + '#doc/' + id4); await E.waitForSelector('[data-screen=doc]:not([hidden])');
  await sec(E, 3).fill('ふつうの入力'); await E.click('a[href="#write"]'); await E.waitForTimeout(400);
  ok(await E.evaluate(() => location.hash) === '#write' && (await get4()).sections[3].body === 'ふつうの入力', 'A-R04 正常時はそのまま移動し、入力も保存される');

  ok(errs.length === 0, 'エラー・CSP違反・外部通信なし' + (errs.length ? '：' + errs.join(' | ') : ''));
  await b.close(); server.close(); finish();
})().catch(e => { console.log('FAIL ' + e.stack.split('\n').slice(0, 3).join(' ')); process.exit(1); });

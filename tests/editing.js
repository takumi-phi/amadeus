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

  ok(errs.length === 0, 'エラー・CSP違反・外部通信なし' + (errs.length ? '：' + errs.join(' | ') : ''));
  await b.close(); server.close(); finish();
})().catch(e => { console.log('FAIL ' + e.stack.split('\n').slice(0, 3).join(' ')); process.exit(1); });

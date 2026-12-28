// 画面・Branch Resolve・保存の試験: node tests/smoke.js （要 Playwright + Chromium）
const {serve, launch, ok, finish, watch, noSplash} = require('./helpers.js');
(async () => {
  const {server, url} = await serve();
  const origin = url.replace(/\/$/, '');
  const b = await launch();
  const errs = [], dialogs = [];
  const ctx = await b.newContext({viewport: {width: 1024, height: 768}}); await noSplash(ctx);
  const p = await ctx.newPage(); watch(p, origin, errs, dialogs);
  await p.goto(url);
  await p.waitForSelector('#branches .branch');
  ok(await p.locator('#branches .branch').count() === 4, 'メインメニューは4択');
  ok((await p.textContent('#status')).includes('端末内保存が利用できます'), 'IndexedDBが使える');

  // A-UI-02：選んだ項目だけ残り、ほかが消えてから遷移。連打しても1回だけ遷移
  await p.evaluate(() => { window.__h = 0; addEventListener('hashchange', () => window.__h++); });
  const write = p.locator('.branch[data-to=write]');
  await write.click(); await p.locator('.branch[data-to=compose]').click({force: true}).catch(() => {});
  await p.waitForTimeout(200);
  const mid = await p.evaluate(() => ({hash: location.hash, others: [...document.querySelectorAll('.branch:not(.chosen)')].map(e => +getComputedStyle(e).opacity), chosen: +getComputedStyle(document.querySelector('.branch.chosen')).opacity}));
  ok(mid.hash === '' && mid.chosen === 1, '遷移前：選んだ項目は見えたまま');
  ok(mid.others.every(o => o < 1), '遷移前：ほかの選択肢はフェードアウト中');
  await p.waitForFunction(() => location.hash === '#write');
  await p.waitForTimeout(300);
  ok(await p.evaluate(() => window.__h) === 1, '連打しても遷移は1回');
  ok(await p.locator('[data-screen=write]').isVisible(), 'WRITE画面へ遷移');

  // キーボード操作
  await p.goto(url); await p.waitForSelector('#branches .branch');
  await p.focus('.branch[data-to=write]'); await p.keyboard.press('ArrowRight'); await p.keyboard.press('Enter');
  await p.waitForFunction(() => location.hash === '#compose');
  ok(true, '矢印キーとEnterで選べる');

  // 文書を作り、本文を書き、再読込後も残る
  await p.goto(url + '#write'); await p.waitForSelector('[data-screen=write]:not([hidden])');
  await p.selectOption('#newKind', 'abstract'); await p.fill('#newTitle', '差異論 要旨');
  await p.click('#newDoc'); await p.waitForSelector('[data-screen=doc]:not([hidden])');
  ok(await p.locator('#sections textarea').count() === 6, 'F1の骨格（6節）で作られる');
  await p.fill('#docThesis', '差異は規定に先立つ。');
  await p.locator('#sections textarea').first().fill('問題提起の本文😀');
  await p.waitForTimeout(900);
  ok((await p.textContent('#status')).startsWith('保存済み'), '自動保存');
  ok((await p.locator('.section .count').first().textContent()).startsWith('8字'), '文字数表示（絵文字は1字）');
  await p.reload(); await p.waitForSelector('[data-screen=doc]:not([hidden])');
  ok(await p.inputValue('#docThesis') === '差異は規定に先立つ。' && (await p.locator('#sections textarea').first().inputValue()) === '問題提起の本文😀', '再読込後も残る');

  // 2タブ：別タブで作った文書が一覧に出る
  const p2 = await ctx.newPage(); watch(p2, origin, errs, dialogs);
  await p2.goto(url + '#write'); await p2.waitForSelector('#docList li');
  await p2.fill('#newTitle', '別タブの文書'); await p2.click('#newDoc'); await p2.waitForSelector('[data-screen=doc]:not([hidden])');
  await p.goto(url + '#write'); await p.waitForTimeout(300);
  ok(await p.locator('#docList li').count() === 2, '別タブの文書も一覧に出る');
  ok(await p.locator('#alert').isVisible(), '未バックアップの警告が出る');

  // モーション軽減：拡大・移動なしで素早く遷移
  const rm = await b.newContext({reducedMotion: 'reduce'}); await noSplash(rm);
  const q = await rm.newPage(); watch(q, origin, errs, dialogs);
  await q.goto(url); await q.waitForSelector('#branches .branch');
  const t0 = Date.now(); await q.click('.branch[data-to=check]');
  await q.waitForFunction(() => location.hash === '#check');
  ok(Date.now() - t0 < 400, 'モーション軽減では簡易遷移（' + (Date.now() - t0) + 'ms）');

  // iPhone幅で横はみ出しなし・入力欄16px以上
  for (const w of [320, 390, 430]) {
    await p.setViewportSize({width: w, height: 800});
    for (const h of ['', '#write']) {
      await p.goto(url + h); await p.waitForTimeout(150);
      const r = await p.evaluate(() => ({over: document.documentElement.scrollWidth > innerWidth, small: [...document.querySelectorAll('input,textarea,select')].filter(e => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 16).length}));
      ok(!r.over && !r.small, w + 'px ' + (h || 'メニュー') + '：はみ出しなし・入力欄16px以上');
    }
  }

  // A-UI-01 起動演出：開くたびに1回、再読込では出ない、タップで飛ばせる、裏で画面は用意済み
  const sp = await (await b.newContext({viewport: {width: 390, height: 844}})).newPage(); watch(sp, origin, errs, dialogs);
  await sp.goto(url);
  ok(await sp.waitForSelector('#splash', {state: 'visible', timeout: 1000}).then(() => true, () => false), '起動演出が出る'); // 読み込み完了の少し後に出るので、1秒まで待つ
  ok(await sp.locator('[data-screen=menu]').isVisible(), '演出の裏でメニューは用意済み');
  await sp.waitForSelector('#splash', {state: 'hidden', timeout: 3000});
  ok(true, '起動演出は2秒強で消える');
  await sp.reload(); await sp.waitForTimeout(150);
  ok(await sp.locator('#splash').isHidden(), '開いている間の再読込では出ない');
  const sp2 = await (await b.newContext()).newPage(); watch(sp2, origin, errs, dialogs);
  await sp2.goto(url); await sp2.waitForSelector('#splash:not([hidden])');
  const t1 = Date.now(); await sp2.mouse.click(10, 10);
  await sp2.waitForSelector('#splash', {state: 'hidden'});
  ok(Date.now() - t1 < 1200, 'タップで飛ばせる（' + (Date.now() - t1) + 'ms）');
  const rq = await (await b.newContext({reducedMotion: 'reduce'})).newPage(); watch(rq, origin, errs, dialogs);
  const t2 = Date.now(); await rq.goto(url); await rq.waitForSelector('#splash', {state: 'hidden'});
  ok(Date.now() - t2 < 1500, 'モーション軽減では短く静止表示（' + (Date.now() - t2) + 'ms）');

  ok(errs.length === 0, 'エラー・CSP違反・外部通信なし' + (errs.length ? '：' + errs.join(' | ') : ''));
  await b.close(); server.close(); finish();
})().catch(e => { console.log('FAIL ' + e.stack); process.exit(1); });

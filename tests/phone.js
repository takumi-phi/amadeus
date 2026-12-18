// iPhoneのSafari向けの表示試験: node tests/phone.js （要 Playwright + Chromium）
// 実機ではない。iPhone SE（375×553：Safariのバーを除いた表示域）〜Pro Max幅を模擬する
const fs = require('fs'), path = require('path');
const {serve, launch, ok, finish, watch, noSplash, NEWS_URL, routeNews} = require('./helpers.js');
(async () => {
  const {server, url} = await serve();
  const origin = url.replace(/\/$/, '');
  const b = await launch();
  const errs = [];
  const ctx = await b.newContext({viewport: {width: 375, height: 553}, isMobile: true, hasTouch: true, deviceScaleFactor: 2}); await noSplash(ctx);
  await routeNews(ctx, {generated: new Date().toISOString(), sources: [{id: 'x', name: 'Daily Nous', ok: true}],
    items: [{source: 'x', title: 'A very-long-unbreakable-title-about-differenceandrepetitionandtemporallogicwithoutspaces', link: 'https://example.org/' + 'a'.repeat(200), date: '2026-12-17T00:00:00Z', summary: 'difference '.repeat(40)}]});
  const p = await ctx.newPage(); watch(p, origin, errs, [], [NEWS_URL]);
  await p.goto(url); await p.waitForSelector('#branches .branch');

  const inView = await p.evaluate(() => [...document.querySelectorAll('.branch')].every(e => e.getBoundingClientRect().bottom <= innerHeight));
  ok(inView, '4択がスクロールなしで一画面に収まる（375×553）');
  const tiny = await p.evaluate(() => [...document.querySelectorAll('button,.gear')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 32).map(e => e.textContent.trim()));
  ok(tiny.length === 0, 'タップ対象が小さすぎない' + (tiny.length ? '：' + tiny.join(',') : ''));

  // タップで選べる（Branch Resolve）
  await p.tap('.branch[data-to=write]');
  await p.waitForFunction(() => location.hash === '#write');
  ok(true, 'タップでWRITEへ遷移');
  const btnH = await p.evaluate(() => Math.min(...[...document.querySelectorAll('[data-screen=write] button')].map(e => e.getBoundingClientRect().height)));
  ok(btnH >= 44, 'WRITEのボタンは高さ44px以上（' + btnH + 'px）');
  const tw = await p.evaluate(() => document.getElementById('newTitle').getBoundingClientRect().width);
  ok(tw > 300, '題目欄が横幅いっぱい（' + Math.round(tw) + 'px）');

  // 本文：入力に合わせて欄が伸びる・見出しが固定で残る
  await p.fill('#newTitle', '差異論 要旨'); await p.tap('#newDoc'); await p.waitForSelector('[data-screen=doc]:not([hidden])');
  const ta = p.locator('#sections textarea').first();
  const h0 = (await ta.boundingBox()).height;
  await ta.fill(Array(20).fill('差異は規定に先立つ。').join('\n')); await p.waitForTimeout(100);
  const h1 = (await ta.boundingBox()).height;
  ok(h1 > h0 * 2, '長い本文で欄が伸びる（' + Math.round(h0) + '→' + Math.round(h1) + 'px）');
  await p.evaluate(() => scrollTo(0, 1500)); await p.waitForTimeout(100);
  ok(await p.evaluate(() => document.querySelector('.bar').getBoundingClientRect().top >= 0), 'スクロールしても上部バー（メニュー・設定・保存状態）が残る');
  await p.waitForTimeout(800);
  ok((await p.textContent('#status')).startsWith('保存済み'), 'iPhone幅でも自動保存');

  for (const w of [320, 375, 390, 430]) {
    await p.setViewportSize({width: w, height: 700});
    for (const h of ['', '#write', '#export', '#settings', '#news']) {
      await p.goto(url + h); await p.waitForTimeout(120);
      const over = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      if (over) ok(false, w + 'px ' + (h || 'メニュー') + '：横はみ出し');
    }
  }
  await p.goto(url + '#write'); await p.waitForSelector('#docList a'); await p.tap('#docList a'); await p.waitForSelector('[data-screen=doc]:not([hidden])');
  await p.setViewportSize({width: 320, height: 568});
  ok(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)), '320〜430px の各画面（本文含む）で横はみ出しなし');

  // ホーム画面に追加：manifest とアイコン
  const head = await p.evaluate(() => ({m: document.querySelector('link[rel=manifest]')?.href, t: document.querySelector('link[rel=apple-touch-icon]')?.href}));
  const man = await (await p.request.get(head.m)).json();
  ok(man.display === 'standalone' && man.start_url === './' && man.icons.length === 2, 'manifest：単体表示・相対パス（Pagesのサブパスで動く）');
  for (const src of [head.t, ...man.icons.map(i => new URL(i.src, head.m).href)]) ok((await p.request.get(src)).ok(), 'アイコンがある：' + src.split('/').pop());

  ok(errs.length === 0, 'エラー・CSP違反・外部通信なし' + (errs.length ? '：' + errs.join(' | ') : ''));
  await b.close(); server.close(); finish();
})().catch(e => { console.log('FAIL ' + e.stack); process.exit(1); });

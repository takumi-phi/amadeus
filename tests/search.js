// 全体検索の試験: node tests/search.js （前半はブラウザ不要、後半は Playwright + Chromium）
const {serve, launch, ok, finish, watch, freshPage} = require('./helpers.js');
(async () => {
  const {search, split, snippet} = await import('../js/search.js');
  const T = '2026-12-18T00:00:00.000Z', U = '2026-12-19T00:00:00.000Z';
  const data = {
    documents: [
      {id: 'd1', title: '差異論 要旨', thesis: '差異は規定に先立つ。', updated: T, sections: [{id: 's1', title: '問題提起', body: 'デリダの差延を論理学的に再構成する。'}, {id: 's2', title: '結論', body: ''}]},
      {id: 'd2', title: 'Time and Différance', thesis: '', updated: U, sections: [{id: 's3', title: '論点', body: '痕跡と反復。差異の同一性。'}]},
    ],
    parts: [{id: 'p1', docId: 'd1', type: '定義', status: '確立', label: '二つの差異', text: '構成的差異と条件的差異', updated: T}],
    versions: [{id: 'v1', docId: 'd1', name: '学会提出版', updated: T}],
  };
  let r = search(data, '差異');
  ok(r.total === 4, '「差異」で題目・テーゼ・本文・論証部品をまとめて拾う（' + r.total + '件）');
  ok(r.results[0].kind === 'DOC' && r.results.at(-1).kind === 'TEXT', '題目一致が先、本文一致が後');
  r = search(data, 'デリダ 論理学');
  ok(r.total === 1 && r.results[0].href === '#doc/d1/s1', '複数語はAND。本文の一致は節へのリンク');
  ok(search(data, 'ＤＩＦＦÉＲＡＮＣＥ').total === 1, '全角・大文字小文字を区別しない');
  ok(search(data, '学会提出').results[0].kind === 'VERSION', '版の名前も探せる');
  ok(search(data, '   ').total === 0 && search(data, '存在しない語').total === 0, '空・不一致は0件');
  const withMemo = {...data, memos: [{id: 'm1', text: '\n反復は差異を生むか\n二行目', tags: ['ドゥルーズ'], updated: T}]};
  r = search(withMemo, 'ドゥルーズ');
  ok(r.total === 1 && r.results[0].kind === 'MEMO' && r.results[0].href === '#memo/m1' && r.results[0].label.startsWith('反復は差異を生むか'), '哲学メモは本文とタグで探せ、見出しは最初の空でない行');
  ok(split('差延と差異', ['差異']).map(x => x.hit).join() === 'false,true', '一致部分を切り出す');
  ok(snippet('あ'.repeat(100) + '目印' + 'い'.repeat(100), ['目印']).includes('目印'), '長い本文は一致の前後を抜粋');

  // 画面：メニュー上部の検索バー
  const {server, url} = await serve();
  const origin = url.replace(/\/$/, '');
  const b = await launch(); const errs = [];
  const p = await freshPage(b, {viewport: {width: 390, height: 700}}); watch(p, origin, errs);
  await p.goto(url + '#write'); await p.waitForSelector('[data-screen=write]:not([hidden])');
  await p.fill('#newTitle', '差異論 要旨'); await p.click('#newDoc'); await p.waitForSelector('[data-screen=doc]:not([hidden])');
  await p.locator('#sections textarea').nth(4).fill('想定反論：差延は単なる遅延ではないか。'); await p.waitForTimeout(800);
  await p.goto(url); await p.waitForSelector('#q');
  const qBox = await p.locator('#q').boundingBox(), first = await p.locator('.branch').first().boundingBox();
  ok(qBox.y < first.y && qBox.height <= 40, '検索バーは4択の上にコンパクトに置かれる（高さ' + qBox.height + 'px）');
  await p.fill('#q', '遅延');
  await p.waitForSelector('#results a');
  ok(await p.locator('#branches').isHidden(), '検索中は4択を隠す');
  ok((await p.textContent('#results')).includes('想定反論と応答') && await p.locator('#results mark').count() > 0, '節の名前と一致箇所のハイライトを出す');
  await p.press('#q', 'Enter');
  await p.waitForFunction(() => location.hash.startsWith('#doc/'));
  await p.waitForTimeout(200);
  ok(await p.locator('.section.flash').count() === 1, 'Enterで一致した節へ移り、その節を光らせる');
  await p.goBack(); await p.waitForSelector('#results a');
  ok(await p.inputValue('#q') === '遅延', '戻ると検索語と結果が残っている');
  await p.press('#q', 'Escape');
  ok(await p.locator('#branches').isVisible() && await p.locator('#results').isHidden(), 'Escで検索を消すと4択に戻る');
  await p.fill('#q', 'zzz'); await p.waitForSelector('#results .none');
  ok((await p.textContent('#results')).includes('見つかりません'), '見つからないときの表示');
  ok(errs.length === 0, 'エラー・CSP違反・外部通信なし' + (errs.length ? '：' + errs.join(' | ') : ''));
  await b.close(); server.close(); finish();
})().catch(e => { console.log('FAIL ' + e.stack); process.exit(1); });

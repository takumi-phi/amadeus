// 哲学メモの画面試験: node tests/memo.js （要 Playwright + Chromium）
const {serve, launch, ok, finish, watch, freshPage} = require('./helpers.js');
(async () => {
  const {server, url} = await serve();
  const origin = url.replace(/\/$/, '');
  const b = await launch();
  const errs = [], dialogs = [];
  const p = await freshPage(b, {viewport: {width: 1024, height: 900}}); watch(p, origin, errs, dialogs);
  const all = () => p.evaluate(async () => (await import('./js/store.js')).getAll('memos'));
  const one = id => p.evaluate(async id => (await import('./js/store.js')).get('memos', id), id);

  // メニューから入る
  await p.goto(url); await p.waitForSelector('#memoLink');
  await p.click('#memoLink'); await p.waitForSelector('[data-screen=memo]:not([hidden])');
  ok(await p.locator('#memoEmpty').isVisible(), 'メニューのMEMOから入り、空の案内が出る');

  // すぐ書き留める：SAVE と Ctrl+Enter
  await p.click('#memoAdd');
  ok((await all()).length === 0 && (await p.textContent('#status')).includes('空'), '空のメモは保存しない');
  await p.fill('#memoNew', '差異は否定に先立つか\n否定は規定の一種で、規定は差異を前提する。');
  await p.fill('#memoNewTags', '差異 否定、デリダ');
  await p.click('#memoAdd');
  await p.waitForFunction(() => document.querySelectorAll('#memoList li').length === 1);
  ok(await p.inputValue('#memoNew') === '' && await p.inputValue('#memoNewTags') === '差異 否定、デリダ', '保存すると本文欄だけ空になり、タグは続けて使える');
  await p.fill('#memoNew', '時間は差異の様相か'); await p.fill('#memoNewTags', '時間');
  await p.press('#memoNew', 'Control+Enter');
  await p.waitForFunction(() => document.querySelectorAll('#memoList li').length === 2);
  ok(true, 'Ctrl+Enterでも保存できる');
  let memos = await all();
  const m1 = memos.find(m => m.text.startsWith('差異は'));
  ok(m1 && m1.tags.join() === '差異,否定,デリダ', 'タグは空白・読点で分ける（' + m1?.tags + '）');
  ok((await p.locator('#memoList a').first().textContent()) === '時間は差異の様相か', '新しいメモが上に並び、1行目が見出しになる');
  ok((await p.textContent('#memoList')).includes('否定は規定の一種'), '2行目以降は抜粋で出る');

  // タグで絞り込む
  await p.click('#memoTags .tag:text-is("#時間")');
  await p.waitForFunction(() => document.querySelectorAll('#memoList li').length === 1);
  ok((await p.locator('#memoList a').textContent()) === '時間は差異の様相か', 'タグを押すとそのタグのメモだけ');
  await p.click('#memoTags .tag:text-is("#時間")');
  await p.waitForFunction(() => document.querySelectorAll('#memoList li').length === 2);
  ok(true, 'もう一度押すと絞り込みを解除');

  // 編集：自動保存・連続追記（A-R01）
  await p.click('#memoList a:text-is("差異は否定に先立つか")'); await p.waitForSelector('[data-screen=memoedit]:not([hidden])');
  await p.fill('#memoText', '差異は否定に先立つか\n追記一'); await p.waitForTimeout(800);
  ok((await p.textContent('#status')).startsWith('保存済み'), 'メモの自動保存');
  await p.fill('#memoText', '差異は否定に先立つか\n追記一\n追記二'); await p.waitForTimeout(800);
  ok((await one(m1.id)).text.endsWith('追記二'), '同じ画面での連続追記も保存される');
  await p.evaluate(() => { self.__slow = 500; });
  await p.fill('#memoText', '差異は否定に先立つか\n保存中の前'); await p.waitForTimeout(800);
  await p.fill('#memoText', '差異は否定に先立つか\n保存中の前＋後'); await p.waitForTimeout(1800);
  await p.evaluate(() => { self.__slow = 0; });
  ok((await one(m1.id)).text.endsWith('保存中の前＋後') && (await p.textContent('#status')).startsWith('保存済み'), '保存中の追記も最後まで保存される');
  await p.fill('#memoTagInput', '差異 否定 ハイデガー'); await p.waitForTimeout(800);
  ok((await one(m1.id)).tags.join() === '差異,否定,ハイデガー', 'タグの編集も保存');

  // 論証部品にする：文書がなければ押せない
  ok(await p.locator('#memoToPart').isDisabled(), '関係する文書を選ぶまで「部品にする」は押せない');
  await p.goto(url + '#write'); await p.waitForSelector('[data-screen=write]:not([hidden])');
  await p.fill('#newTitle', '差異論'); await p.click('#newDoc'); await p.waitForSelector('[data-screen=doc]:not([hidden])');
  const docId = (await p.evaluate(() => location.hash)).split('/')[1];
  await p.goto(url + '#memo/' + m1.id); await p.waitForSelector('[data-screen=memoedit]:not([hidden])');
  await p.selectOption('#memoDoc', docId); await p.waitForTimeout(300);
  ok((await one(m1.id)).docId === docId && await p.locator('#memoToPart').isEnabled(), '文書を選ぶと結びつき、部品にできる');
  await p.selectOption('#memoPartType', '問い');
  await p.click('#memoToPart'); await p.waitForSelector('#memoPartLink:not([hidden])');
  const parts = await p.evaluate(async () => (await import('./js/store.js')).getAll('parts'));
  ok(parts.length === 1 && parts[0].docId === docId && parts[0].type === '問い' && parts[0].status === '種' && parts[0].label === '差異は否定に先立つか' && parts[0].text === '保存中の前＋後',
    '1行目を見出し、残りを内容にした「種」の部品ができる');
  await p.waitForTimeout(300);
  ok((await one(m1.id)).partId === parts[0].id, 'メモに作った部品が記録される');
  await p.click('#memoPartA'); await p.waitForSelector('[data-screen=part]:not([hidden])');
  ok(await p.inputValue('#partLabel') === '差異は否定に先立つか', '部品へのリンクで編集画面へ');
  await p.goto(url + '#compose/' + docId); await p.waitForSelector('#tree a');
  ok(await p.locator('#tree a', {hasText: '差異は否定に先立つか'}).count() === 1, 'BUILDの論証マップに出る');
  await p.goto(url + '#memo'); await p.waitForSelector('[data-screen=memo]:not([hidden])');
  ok((await p.textContent('#memoList')).includes('→ 差異論') && (await p.textContent('#memoList')).includes('部品化済み'), '一覧に結びつけた文書と部品化済みが出る');

  // 全体検索にメモが出る
  await p.goto(url); await p.fill('#q', 'ハイデガー'); await p.waitForSelector('#results a');
  ok((await p.textContent('#results')).includes('MEMO') && await p.locator('#memoLink').isHidden(), '全体検索でメモのタグ・本文を拾う');
  await p.press('#q', 'Enter'); await p.waitForSelector('[data-screen=memoedit]:not([hidden])');
  ok((await p.inputValue('#memoText')).startsWith('差異は否定に先立つか'), '検索結果からメモを開く');
  await p.goto(url); await p.fill('#q', ''); await p.press('#q', 'Escape');

  // 2タブ：先の保存が残り、後の入力は競合表示・退避できる。競合のまま移動しても入力を失わない（A-R02・A-R04）
  const q = await p.context().newPage(); watch(q, origin, errs, dialogs);
  await p.goto(url + '#memo/' + m1.id); await p.waitForSelector('[data-screen=memoedit]:not([hidden])');
  await q.goto(url + '#memo/' + m1.id); await q.waitForSelector('[data-screen=memoedit]:not([hidden])');
  await q.evaluate(() => { self.__slow = 1500; });
  await q.fill('#memoText', 'Bの下書き全文');
  await p.fill('#memoText', 'Aの内容'); await p.waitForTimeout(900);
  await q.waitForTimeout(1800);
  await q.evaluate(() => { self.__slow = 0; });
  ok((await one(m1.id)).text === 'Aの内容', '先に保存したAのメモが残る');
  ok(await q.locator('#memoConflict').isVisible() && !(await q.textContent('#status')).startsWith('保存済み'), '後のBは競合表示で、保存済みにしない');
  await q.click('#memoBack'); await q.waitForTimeout(400);
  ok(await q.evaluate(() => location.hash) === '#memo/' + m1.id && await q.inputValue('#memoText') === 'Bの下書き全文' && await q.locator('#memoConflictLeave').isVisible(), '競合のまま一覧へ戻ろうとしても移動を止め、入力を保つ');
  await q.click('#memoConflictCopy'); await q.waitForSelector('#memoConflict', {state: 'hidden'});
  const qid = (await q.evaluate(() => location.hash)).split('/')[1];
  await q.reload(); await q.waitForSelector('[data-screen=memoedit]:not([hidden])');
  ok(qid !== m1.id && (await q.inputValue('#memoText')).startsWith('Bの下書き全文\n（競合コピー'), 'Bの入力は別のメモとして退避でき、再読込後も残る');
  // 入力していないタブは追従する
  await q.goto(url + '#memo/' + m1.id); await q.waitForSelector('[data-screen=memoedit]:not([hidden])');
  await p.fill('#memoText', 'Aの再保存'); await p.waitForTimeout(900);
  await q.waitForFunction(() => document.getElementById('memoText').value === 'Aの再保存');
  ok(await q.locator('#memoConflict').isHidden(), '入力していなければ別のタブの変更を反映する');
  await q.close();

  // 保存失敗：保存済みにせず移動を止め、再試行で保存して移る
  await p.evaluate(() => { window.__put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function () { this.transaction.abort(); }; });
  await p.fill('#memoText', '失敗中のメモ'); await p.waitForTimeout(900);
  await p.click('#memoBack'); await p.waitForTimeout(400);
  ok(!(await p.textContent('#status')).startsWith('保存済み') && await p.locator('#memoConflictRetry').isVisible() && await p.evaluate(() => location.hash) === '#memo/' + m1.id, '保存失敗中は保存済みにせず、移動を止める');
  await p.evaluate(() => { IDBObjectStore.prototype.put = window.__put; });
  await p.click('#memoConflictRetry'); await p.waitForTimeout(500);
  ok((await one(m1.id)).text === '失敗中のメモ' && await p.evaluate(() => location.hash) === '#memo', '再試行で保存され、一覧へ移る');

  // 削除：メモだけ消え、作った部品は残る
  await p.goto(url + '#memo/' + m1.id); await p.waitForSelector('[data-screen=memoedit]:not([hidden])');
  dialogs.length = 0;
  await p.click('#deleteMemo'); await p.waitForFunction(() => location.hash === '#memo');
  ok(dialogs.some(d => d.includes('部品は残る')) && !(await one(m1.id)) && (await p.evaluate(async () => (await import('./js/store.js')).getAll('parts'))).length === 1, '削除するとメモだけ消え、作った部品は残る');

  // iPhone幅：はみ出しなし・入力欄16px以上・ボタン44px
  memos = await all();
  for (const w of [320, 390]) {
    await p.setViewportSize({width: w, height: 800});
    for (const h of ['#', '#memo', '#memo/' + memos[0].id]) {
      await p.goto(url + h); await p.waitForTimeout(250);
      const r = await p.evaluate(() => ({over: document.documentElement.scrollWidth > innerWidth,
        small: [...document.querySelectorAll('input,textarea,select')].filter(e => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 16).length,
        // 画面が出る動きの途中では表示上の高さが 43.99… になるため、配置上の高さで測る
        tiny: [...document.querySelectorAll('.screen:not([hidden]) button')].filter(e => e.offsetParent && e.offsetHeight < 44).length}));
      ok(!r.over && !r.small && !r.tiny, w + 'px ' + h + '：はみ出しなし・入力欄16px以上・ボタン44px');
    }
  }

  ok(errs.length === 0, 'エラー・CSP違反・外部通信なし' + (errs.length ? '：' + errs.join(' | ') : ''));
  await b.close(); server.close(); finish();
})().catch(e => { console.log('FAIL ' + e.stack); process.exit(1); });

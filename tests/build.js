// 組む（論証部品・論証マップ）の画面試験: node tests/build.js （要 Playwright + Chromium）
const {serve, launch, ok, finish, watch, freshPage} = require('./helpers.js');
(async () => {
  const {server, url} = await serve();
  const origin = url.replace(/\/$/, '');
  const b = await launch();
  const errs = [], dialogs = [];
  const p = await freshPage(b, {viewport: {width: 1024, height: 900}}); watch(p, origin, errs, dialogs);

  await p.goto(url + '#compose'); await p.waitForSelector('[data-screen=compose]:not([hidden])');
  ok(await p.locator('#buildEmpty').isVisible(), '文書がなければWRITEへ案内');

  await p.goto(url + '#write'); await p.waitForSelector('[data-screen=write]:not([hidden])');
  await p.fill('#newTitle', '差異論'); await p.click('#newDoc'); await p.waitForSelector('[data-screen=doc]:not([hidden])');
  await p.goto(url + '#compose'); await p.waitForSelector('#buildBody:not([hidden])');
  ok(await p.locator('#treeEmpty').isVisible(), '部品がなければ空の案内');

  const add = async (type, label, rel, to) => {
    await p.selectOption('#newPartType', type);
    if (rel !== undefined) await p.selectOption('#newPartRel', rel);
    if (to) await p.selectOption('#newPartTo', {label: to});
    await p.fill('#newPartLabel', label); await p.click('#newPart');
    await p.waitForFunction(l => [...document.querySelectorAll('#tree a')].some(a => a.textContent === l), label);
  };
  await add('テーゼ', '差異は規定に先立つ');
  await add('前提', '規定は区別を要する', '根拠になる', '〔テーゼ〕差異は規定に先立つ');
  await add('定義', '差異とは', '定義する', '〔テーゼ〕差異は規定に先立つ');
  await add('想定反論', '同一性が先だ', '反論する', '〔前提〕規定は区別を要する');
  await add('応答', '同一性も区別を前提する', '応答する', '〔想定反論〕同一性が先だ');
  await add('問い', '否定との関係は？', '');

  const tree = await p.evaluate(() => {
    const walk = ul => [...ul.children].filter(li => li.matches('.node')).map(li => {
      const row = li.querySelector('.node-row');
      const sub = li.querySelector(':scope>details>.branchlist');
      return {name: row.querySelector('a').textContent, rel: row.querySelector('.rel')?.textContent || (row.className.match(/rel-(\S+)/)||[])[1] || '', kids: sub ? walk(sub) : []};
    });
    return [...document.querySelectorAll('#tree>.branchlist')].map(walk);
  });
  const [main, orphan] = tree;
  ok(main.length === 1 && main[0].name === '差異は規定に先立つ', 'テーゼが根になる');
  ok(main[0].kids.map(k => k.rel + ':' + k.name).join() === '定義:差異とは,根拠:規定は区別を要する', 'テーゼの下に定義と根拠');
  const prem = main[0].kids[1];
  ok(prem.kids[0]?.rel === '反論' && prem.kids[0].kids[0]?.rel === '応答', '前提の下に反論、その下に応答');
  ok(orphan?.length === 1 && orphan[0].name === '否定との関係は？', 'つながっていない部品は別に並ぶ');

  await p.click('#treeClose');
  ok(!(await p.locator('#tree a', {hasText: '同一性が先だ'}).isVisible()), 'すべて閉じる');
  await p.click('#treeOpen');
  ok(await p.locator('#tree a', {hasText: '同一性も区別を前提する'}).isVisible(), 'すべて開く');

  // 部品を開いて編集：状態・関係（循環を作る）・自動保存
  await p.click('#tree a:text-is("差異とは")'); await p.waitForSelector('[data-screen=part]:not([hidden])');
  ok(await p.locator('#partIncoming li').count() === 0 || (await p.textContent('#partIncoming')).includes('ありません'), '向けられた関係の表示');
  await p.selectOption('#partStatus', '棄却');
  await p.fill('#partText', '差異とは、区別の成立である。'); await p.waitForTimeout(800);
  ok((await p.textContent('#status')).startsWith('保存済み'), '部品の自動保存');
  await p.fill('#partText', '差異とは、区別の成立である。追記。'); await p.waitForTimeout(800);
  await p.fill('#partText', '差異とは、区別の成立である。追記。再追記。'); await p.waitForTimeout(800);
  const savedText = await p.evaluate(async () => (await (await import('./js/store.js')).getAll('parts')).find(x => x.label === '差異とは').text);
  ok(savedText.endsWith('再追記。'), '同じ画面での連続追記も保存される（A-R01）');
  await p.click('#partBack'); await p.waitForSelector('[data-screen=compose]:not([hidden])');
  ok(await p.locator('.node[data-status=棄却] a', {hasText: '差異とは'}).count() === 1, '棄却は打ち消し線で区別');

  await p.click('#tree a:text-is("規定は区別を要する")'); await p.waitForSelector('[data-screen=part]:not([hidden])');
  ok((await p.textContent('#partIncoming')).includes('差異は規定に先立つ'), 'テーゼから依られていることが見える');
  await p.selectOption('#relType', '依る'); await p.selectOption('#relTo', {label: '〔テーゼ〕差異は規定に先立つ'}); await p.click('#addRel');
  await p.waitForFunction(() => document.getElementById('partRels').textContent.includes('依る'));
  ok(await p.evaluate(() => { const b = [...document.querySelectorAll('#partRels .small-btn')]; return b.length > 0 && b.every(x => x.offsetHeight >= 44); }), 'つながりを外すボタンは高さ44px以上');
  await p.click('#partBack'); await p.waitForSelector('[data-screen=compose]:not([hidden])');
  ok(await p.locator('#treeCycle').isVisible() && await p.locator('.mark-cycle').count() === 1, '循環を印で示す');

  await p.reload(); await p.waitForSelector('#tree a');
  ok(await p.locator('#tree .node').count() === 7, '再読込後も残る（循環の印の節を含む）');

  // 部品の削除で、その部品への関係も外れる
  await p.click('#tree a:text-is("同一性が先だ")'); await p.waitForSelector('[data-screen=part]:not([hidden])');
  await p.click('#deletePart'); await p.waitForSelector('[data-screen=compose]:not([hidden])');
  await p.waitForTimeout(200);
  const resp = await p.evaluate(() => [...document.querySelectorAll('#tree>.branchlist')].length);
  ok(resp === 2 && await p.locator('#tree a', {hasText: '同一性も区別を前提する'}).count() === 1, '削除すると応答はつながりを失い別に並ぶ');

  // バックアップに部品が入り、文書を消すと部品も消える
  const exported = await p.evaluate(async () => (await import('./js/store.js')).getAll('parts'));
  ok(exported.length === 5, '部品はpartsストアに保存');

  // A-R01：保存中の入力も最後まで保存される
  const pid = exported.find(x => x.label === '規定は区別を要する').id;
  await p.goto(url + '#part/' + pid); await p.waitForSelector('[data-screen=part]:not([hidden])');
  await p.evaluate(() => { self.__slow = 500; });
  await p.fill('#partText', '一'); await p.waitForTimeout(800);      // 保存中（__slow）に追記する
  await p.fill('#partText', '一二'); await p.waitForTimeout(1800);
  await p.evaluate(() => { self.__slow = 0; });
  const slowText = await p.evaluate(async id => (await (await import('./js/store.js')).get('parts', id)).text, pid);
  ok(slowText === '一二' && (await p.textContent('#status')).startsWith('保存済み'), '保存中の追記も保存される（A-R01）');

  // A-R02：同じ部品を2つのタブで開き、Bが未保存のうちにAが保存→Bは競合表示・保存しない
  const q = await p.context().newPage(); watch(q, origin, errs, dialogs);
  await q.goto(url + '#part/' + pid); await q.waitForSelector('[data-screen=part]:not([hidden])');
  await q.evaluate(() => { self.__slow = 1500; });                    // Bの保存は遅れて届く
  await q.fill('#partLabel', 'Bの見出し');                            // Bはまだ保存前
  await p.fill('#partText', 'Aの内容'); await p.waitForTimeout(900);  // Aが先に保存
  await q.waitForTimeout(1800);
  await q.evaluate(() => { self.__slow = 0; });
  const stored = await p.evaluate(async id => (await (await import('./js/store.js')).get('parts', id)), pid);
  ok(stored.text === 'Aの内容' && stored.label === '規定は区別を要する', '先に保存したAの内容が残る（A-R02）');
  ok(await q.locator('#partConflict').isVisible() && !(await q.textContent('#status')).startsWith('保存済み'), '後のBは競合表示で、保存済みにしない');
  await q.click('#partConflictCopy'); await q.waitForSelector('#partConflict', {state: 'hidden'});
  ok((await q.inputValue('#partLabel')).startsWith('Bの見出し（競合コピー'), 'Bの入力は別の部品として退避できる');
  // 入力していないタブは、別のタブの保存に追従する
  await q.goto(url + '#part/' + pid); await q.waitForSelector('[data-screen=part]:not([hidden])');
  await p.fill('#partText', 'Aの再保存'); await p.waitForTimeout(900);
  await q.waitForFunction(() => document.getElementById('partText').value === 'Aの再保存');
  ok(await q.locator('#partConflict').isHidden(), '入力していなければ別のタブの変更を反映する');
  // A-R04：競合のままツリーへ戻ろうとしても入力を失わない。保存失敗も同様
  await p.goto(url + '#part/' + pid); await p.waitForSelector('[data-screen=part]:not([hidden])');
  await q.goto(url + '#part/' + pid); await q.waitForSelector('[data-screen=part]:not([hidden])');
  await p.fill('#partText', 'Aの三回目'); await p.waitForTimeout(300);
  await q.fill('#partText', 'Bの下書き全文'); await q.waitForTimeout(900);
  ok(await q.locator('#partConflict').isVisible(), 'A-R04 前提：Bは競合中');
  await q.click('#partBack'); await q.waitForTimeout(400);
  ok(await q.evaluate(() => location.hash) === '#part/' + pid && await q.inputValue('#partText') === 'Bの下書き全文' && await q.locator('#partConflictLeave').isVisible(), 'A-R04 部品：ツリーへの移動を取り消し、入力全文を保つ');
  await q.goBack(); await q.waitForTimeout(400);
  ok(await q.locator('[data-screen=part]').isVisible() && await q.inputValue('#partText') === 'Bの下書き全文', 'A-R04 部品：ブラウザの戻るでも入力が残る');
  await q.click('#partConflictCopy'); await q.waitForSelector('#partConflict', {state: 'hidden'});
  const qid = (await q.evaluate(() => location.hash)).split('/')[1];
  await q.reload(); await q.waitForSelector('[data-screen=part]:not([hidden])');
  ok(qid !== pid && await q.inputValue('#partText') === 'Bの下書き全文', 'A-R04 部品：退避した下書きは再読込後も全文一致');
  const cur = await p.evaluate(async id => (await (await import('./js/store.js')).get('parts', id)).text, pid);
  ok(cur === 'Aの三回目', 'A-R04 部品：先に保存した内容は維持');
  await p.evaluate(() => { window.__put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function () { this.transaction.abort(); }; });
  await p.fill('#partText', '失敗中の部品'); await p.waitForTimeout(900);
  await p.click('#partBack'); await p.waitForTimeout(400);
  ok(!(await p.textContent('#status')).startsWith('保存済み') && await p.locator('#partConflictRetry').isVisible() && await p.evaluate(() => location.hash) === '#part/' + pid, 'A-R04 部品：保存失敗中は保存済みにせず、移動を止める');
  await p.evaluate(() => { IDBObjectStore.prototype.put = window.__put; });
  await p.click('#partConflictRetry'); await p.waitForTimeout(500);
  const after = await p.evaluate(async id => (await (await import('./js/store.js')).get('parts', id)).text, pid);
  ok(after === '失敗中の部品' && (await p.evaluate(() => location.hash)).startsWith('#compose'), 'A-R04 部品：再試行で保存され、ツリーへ移る');
  await q.close();
  const exported2 = await p.evaluate(async () => (await import('./js/store.js')).getAll('parts'));

  // iPhone幅：はみ出しなし・入力欄16px以上
  for (const w of [320, 390]) {
    await p.setViewportSize({width: w, height: 800});
    for (const h of ['#compose', '#part/' + exported[0].id]) {
      await p.goto(url + h); await p.waitForTimeout(200);
      const r = await p.evaluate(() => ({over: document.documentElement.scrollWidth > innerWidth, small: [...document.querySelectorAll('input,textarea,select')].filter(e => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 16).length}));
      ok(!r.over && !r.small, w + 'px ' + h.split('/')[0] + '：はみ出しなし・入力欄16px以上');
    }
  }
  await p.setViewportSize({width: 1024, height: 900});
  await p.goto(url + '#write'); await p.click('#docList a'); await p.waitForSelector('[data-screen=doc]:not([hidden])');
  await p.click('#deleteDoc'); await p.waitForFunction(() => location.hash === '#write');
  await p.waitForTimeout(200);
  ok((await p.evaluate(async () => (await import('./js/store.js')).getAll('parts'))).length === 0, '文書を消すと部品も消える');

  ok(errs.length === 0, 'エラー・CSP違反・外部通信なし' + (errs.length ? '：' + errs.join(' | ') : ''));
  await b.close(); server.close(); finish();
})().catch(e => { console.log('FAIL ' + e.stack); process.exit(1); });

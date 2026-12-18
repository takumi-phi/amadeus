// 空からの復元: node tests/restore.js （要 Playwright + Chromium）
// 環境AでJSONを書き出し、保存領域が空の環境B（Safariの7日制限で消えた後・ホーム画面アプリへの移行を想定）で読み込む
const fs = require('fs'), os = require('os'), path = require('path');
const {serve, launch, ok, finish, watch, freshPage} = require('./helpers.js');
(async () => {
  const {server, url} = await serve();
  const origin = url.replace(/\/$/, '');
  const b = await launch();
  const errs = [], dialogs = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'amadeus-restore-'));
  const dump = (pg, s = 'documents') => pg.evaluate(s => new Promise(res => {
    const r = indexedDB.open('amadeus'); r.onsuccess = () => { const q = r.result.transaction(s).objectStore(s).getAll(); q.onsuccess = () => { r.result.close(); res(q.result.sort((a, b) => a.id < b.id ? -1 : 1)); }; };
  }), s);

  const A = await freshPage(b, {acceptDownloads: true}); watch(A, origin, errs, dialogs);
  await A.goto(url + '#write'); await A.waitForSelector('[data-screen=write]:not([hidden])');
  for (const t of ['残す文書', '消す文書']) {
    await A.goto(url + '#write'); await A.waitForSelector('[data-screen=write]:not([hidden])');
    await A.fill('#newTitle', t); await A.click('#newDoc'); await A.waitForSelector('[data-screen=doc]:not([hidden])');
    await A.locator('#sections textarea').nth(2).fill(t + 'の論点「引用」\n改行あり😀'); await A.waitForTimeout(800);
  }
  await A.click('#deleteDoc'); await A.waitForFunction(() => location.hash === '#write');
  await A.goto(url + '#memo'); await A.waitForSelector('[data-screen=memo]:not([hidden])');
  await A.fill('#memoNew', '差異と反復\n改行あり😀'); await A.fill('#memoNewTags', '差異 ドゥルーズ'); await A.click('#memoAdd');
  await A.waitForSelector('#memoList li');
  const src = await dump(A), srcMemos = await dump(A, 'memos');
  ok(src.length === 1 && src[0].title === '残す文書', '環境A：1件残り1件削除');
  await A.goto(url + '#export'); await A.waitForSelector('[data-screen=export]:not([hidden])');
  const [dl] = await Promise.all([A.waitForEvent('download'), A.click('#json')]);
  const bk = path.join(tmp, 'backup.json'); fs.copyFileSync(await dl.path(), bk);
  const raw = fs.readFileSync(bk, 'utf8');
  ok(raw.charCodeAt(0) === 0xFEFF, 'BOM付き');
  const j = JSON.parse(raw.slice(1));
  ok(j.app === 'amadeus' && j.schema === 2 && j.deleted.documents.length === 1, 'schema版番号と削除記録を含む');
  ok(j.data.memos.length === 1 && j.data.memos[0].tags.join() === '差異,ドゥルーズ', '哲学メモもバックアップに入る');
  await A.waitForTimeout(200);
  ok(await A.locator('#alert').isHidden(), '書き出し後は警告が消える');

  const B = await freshPage(b); watch(B, origin, errs, dialogs);
  await B.goto(url + '#export'); await B.waitForSelector('[data-screen=export]:not([hidden])');
  ok((await dump(B)).length === 0, '環境B：空で開始');
  dialogs.length = 0;
  await B.setInputFiles('#file', bk); await B.waitForTimeout(500);
  ok(dialogs.some(m => m.startsWith('2件を読み込みます') && m.includes('新規 1') && m.includes('哲学メモ：新規 1')), '取り込み確認に件数が出る');
  await B.reload(); await B.waitForTimeout(300);
  ok(JSON.stringify(await dump(B)) === JSON.stringify(src), '全項目（ID・日時・改行・絵文字）が元と一致');
  ok(JSON.stringify(await dump(B, 'memos')) === JSON.stringify(srcMemos), '哲学メモも全項目が元と一致');

  // 削除した文書を古いJSONから復活させない：Aで削除前の状態を作れないため、Bで削除してから同じJSONを読む
  await B.goto(url + '#doc/' + src[0].id); await B.waitForSelector('[data-screen=doc]:not([hidden])');
  await B.click('#deleteDoc'); await B.waitForFunction(() => location.hash === '#write');
  dialogs.length = 0;
  await B.goto(url + '#export'); await B.waitForSelector('[data-screen=export]:not([hidden])');
  await B.setInputFiles('#file', bk); await B.waitForTimeout(500);
  ok(dialogs.some(m => m.includes('復活させない 1')) && (await dump(B)).length === 0, '削除済みの文書は古いJSONから復活しない');

  // schema 1（哲学メモ追加前）のJSONも読める
  const old = path.join(tmp, 'old.json');
  fs.writeFileSync(old, JSON.stringify({app: 'amadeus', schema: 1, exported: '2026-12-18T00:00:00.000Z',
    data: {documents: [{...src[0], id: 'old-doc', title: '旧形式の文書'}], parts: [], versions: []}, deleted: {documents: [], parts: [], versions: []}}));
  dialogs.length = 0; await B.setInputFiles('#file', old); await B.waitForTimeout(500);
  ok(dialogs.some(m => m.startsWith('1件を読み込みます')) && (await dump(B)).some(d => d.title === '旧形式の文書') && (await dump(B, 'memos')).length === 1, 'schema 1 のJSONを取り込め、既存のメモは残る');
  const future = path.join(tmp, 'future.json'); fs.writeFileSync(future, JSON.stringify({app: 'amadeus', schema: 99, data: {}}));
  dialogs.length = 0; await B.setInputFiles('#file', future); await B.waitForTimeout(300);
  ok(dialogs.some(m => m.includes('schema 99')), '新しすぎる形式版は拒否');

  // 壊れたJSON
  const bad = path.join(tmp, 'bad.json'); fs.writeFileSync(bad, '{"app":"biblioscope","version":2}');
  dialogs.length = 0; await B.setInputFiles('#file', bad); await B.waitForTimeout(300);
  ok(dialogs.some(m => m.startsWith('JSONを読み込めませんでした')), '別アプリのJSONは拒否');

  ok(errs.length === 0, 'エラー・CSP違反・外部通信なし' + (errs.length ? '：' + errs.join(' | ') : ''));
  await b.close(); server.close(); finish();
})().catch(e => { console.log('FAIL ' + e.stack); process.exit(1); });

// 論証マップのツリー化の単体試験（ブラウザ不要）: node tests/tree.js
const {ok, finish} = require('./helpers.js');
(async () => {
  const {buildTree, childrenMap, partName} = await import('../js/tree.js');
  let n = 0;
  const P = (id, type, relations = [], extra = {}) => ({id, type, status: '種', label: id, text: '', relations, created: '2026-12-18T00:00:0' + (n++) + '.000Z', ...extra});
  const parts = [
    P('T', 'テーゼ', [{type: '依る', to: 'A'}, {type: '依る', to: 'B'}]),
    P('A', '前提'), P('B', '命題', [{type: '依る', to: 'A'}]),
    P('D', '定義', [{type: '定義する', to: 'T'}]),
    P('O', '想定反論', [{type: '反論する', to: 'B'}]),
    P('R', '応答', [{type: '応答する', to: 'O'}]),
    P('Q', '問い'),
    P('X', '命題', [{type: '依る', to: 'Y'}]), P('Y', '命題', [{type: '依る', to: 'X'}]),
    P('Z', '命題', [{type: '依る', to: 'なし'}]),
  ];
  const t = buildTree(parts);
  const T = t.roots[0];
  ok(t.roots.length === 1 && T.part.id === 'T', 'テーゼが根');
  ok(T.children.map(c => c.part.id + ':' + c.rel).join() === 'D:定義する,A:依る,B:依る', 'テーゼの子：定義→根拠の順');
  const B = T.children[2];
  ok(B.children[0].part.id === 'A' && B.children[0].repeat, '二度目に出た部品は既出として展開しない');
  ok(B.children[1].part.id === 'O' && B.children[1].children[0].part.id === 'R', '反論は対象の下、応答は反論の下');
  ok(t.orphans.map(o => o.part.id).join() === 'Q,Z,X', 'テーゼにつながらない部品を別に並べる（循環だけの組も拾う）');
  ok(t.cycles === 1 && t.orphans[2].children[0].children[0].cycle, '循環を検出して止める');
  ok(childrenMap(parts).get('Z').length === 0, '存在しない部品への関係は無視');
  ok(partName({label: '', text: 'あ'.repeat(50)}, 40) === 'あ'.repeat(40) + '…' && partName({label: '', text: ' '}) === '（無題）', '短い名前');
  ok(buildTree([]).roots.length === 0, '部品なし');
  finish();
})();

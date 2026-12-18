// 記事の日本語の題名・要約・分野タグを Claude で作る。GitHub Actions の中だけで動く（アプリは呼ばない）。
// 送るのは公開されている記事の題名・説明・本文の冒頭だけ。原稿・関心語は送らない。
// 前回の news.json で訳した記事は訳し直さない（同じリンクなら前の訳を使う）。

export const MODEL = 'claude-opus-5-5';
// 分野タグ。アプリの絞り込みもこの並びを使う（js/news.js の TAGS と同じにする）
export const TAGS = ['分析哲学', '大陸哲学', '形而上学', '存在論', '認識論', '論理学', '言語哲学', '心の哲学', '現象学', '倫理学',
  '政治哲学', '美学', '科学哲学', '数学の哲学', '宗教哲学', '時間論', '哲学史', '古代哲学', '中世哲学', '近世哲学', 'ドイツ観念論', '東洋哲学', '日本哲学', '業界・学会'];
const BATCH = 15;

const SYSTEM = `あなたは哲学の専門知識を持つ翻訳者です。哲学関連のニュース・記事・論文の告知を、日本の哲学研究者向けに日本語にします。
- title_ja：原題を自然な日本語に訳す。人名は一般的なカタカナ表記（定着した表記がなければ原綴りのまま）、書名・論文名は訳して『』で囲む。
- summary_ja：与えられた説明・本文だけを根拠に、要点を日本語2〜3文（120字程度まで）でまとめる。書かれていない事実・評価を足さない。材料が題名しかなければ、題名から分かる範囲を1文で述べる。
- tags：記事の分野を次の一覧から1〜3個選ぶ（一覧にない語は使わない）。学会・求人・訃報・賞など研究内容でない話題は「業界・学会」。
  ${TAGS.join('、')}
- 専門用語は日本の哲学研究で定着した訳語を使う（difference→差異、becoming→生成、modal logic→様相論理 など）。`;

const SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {id: {type: 'integer'}, title_ja: {type: 'string'}, summary_ja: {type: 'string'}, tags: {type: 'array', items: {type: 'string', enum: TAGS}}},
        required: ['id', 'title_ja', 'summary_ja', 'tags'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
};

async function ask(client, batch) {
  const input = batch.map((x, id) => ({id, source: x.sourceName || x.source, title: x.title, text: x.text || x.summary || ''}));
  const res = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: {effort: 'low', format: {type: 'json_schema', schema: SCHEMA}},
    system: SYSTEM,
    messages: [{role: 'user', content: '次の記事それぞれについて title_ja・summary_ja・tags を作ってください。id はそのまま返してください。\n\n' + JSON.stringify(input)}],
  });
  if (res.stop_reason === 'refusal') throw Error('refusal');
  const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
  return JSON.parse(text).items;
}

// 前回の news.json から、同じリンク・同じ原題の記事の訳とタグを写す。写した件数を返す
export function carryOver(items, prev) {
  const old = new Map((prev?.items || []).filter(x => x && typeof x.title_ja === 'string' && x.title_ja).map(x => [x.link, x]));
  let n = 0;
  for (const x of items) {
    const o = old.get(x.link);
    if (!o || o.title !== x.title || x.title_ja) continue;
    x.title_ja = o.title_ja.slice(0, 300); x.summary_ja = typeof o.summary_ja === 'string' ? o.summary_ja.slice(0, 400) : '';
    x.tags = Array.isArray(o.tags) ? [...new Set(o.tags.filter(t => TAGS.includes(t)))].slice(0, 3) : [];
    n++;
  }
  return n;
}

// items を書き換えて title_ja・summary_ja・tags を足す（まだ訳のない記事だけ）。戻り値は {reused, made, failed}
export async function translate(items, prev, client, log = () => {}) {
  const reused = carryOver(items, prev);
  const todo = items.filter(x => !x.title_ja);
  let made = 0, failed = 0;
  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH);
    try {
      const got = await ask(client, batch);
      for (const r of got) {
        const x = batch[r.id];
        if (!x || typeof r.title_ja !== 'string' || !r.title_ja.trim()) continue;
        x.title_ja = r.title_ja.trim().slice(0, 300); x.summary_ja = String(r.summary_ja || '').trim().slice(0, 400);
        x.tags = [...new Set((r.tags || []).filter(t => TAGS.includes(t)))].slice(0, 3); made++;
      }
      failed += batch.filter(x => !x.title_ja).length;
    } catch (e) { failed += batch.length; log('翻訳に失敗（' + batch.length + '件、英語のまま）：' + (e.message || e)); }
  }
  return {reused, made, failed};
}

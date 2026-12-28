# Amadeus Thesis 開発メモ（エージェント向け）

- 要件の正本は Notion「Amadeus Thesis｜論文執筆支援アプリ 開発企画書」4章。範囲外の機能を足さない。
- 表示名は Amadeus Thesis。`js/schema.js` の `APP`・`DB_NAME`、BroadcastChannel・sessionStorage のキー、リポジトリ名と公開URLの `amadeus` は変えない（変えると既存の原稿とバックアップが読めなくなる）。
- ビルドなし・外部ライブラリなし（数式の KaTeX を除く）。外部通信は NEWS の news.json 読み込み（raw.githubusercontent.com、2026-12-18 拓未が許可）と、AWS のカードの読み込み（api.github.com、GET のみ。`js/cards.js`、2026-12-28 拓未が許可）だけ。鍵とカードの控えをバックアップに入れない。原稿・関心語を外へ送らない。CSP をこれ以上緩めない。ニュースの日本語化（Claude API）は Actions の中だけで行い、アプリからは呼ばない。
- 原稿データ・JSONバックアップをコミットしない。
- データの形を変えたら `js/schema.js` の `SCHEMA` と `migrate()`、README の JSON形式を更新する。
- 変更したら `npm test` を通す。iPad/iPhone の Safari が対象なので、入力欄16px以上・横はみ出しなしを保つ。
- 画面の明るさは `js/theme.js`（全アプリで同じファイル）が `<html data-tone>` に入れる。明るい表示の色は `css/style.css` の末尾の `:root[data-tone=light]` に集める。色を直に書かず、`var(--名前,暗い表示の色)` で書く。直すときは全アプリをそろえる。
- 時計・ニキシー管の数字・世界線は `js/nixie.js` と `css/nixie.css`（全アプリで同じファイル）。直すときは全アプリをそろえる。
- 文章の中の数式は `js/math.js`・`css/math.css`・`js/katex.min.js`（全アプリで同じファイル）。KaTeX は数式の表示だけに使う外部ライブラリの例外（2026-12-27 拓未の依頼）。保存は LaTeX のまま。MathML で出し、CSP を変えない。数式を書ける欄は `<html data-math>` に挙げる。直すときは全アプリをそろえる。

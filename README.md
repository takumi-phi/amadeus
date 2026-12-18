# amadeus
Amadeus｜論文執筆支援アプリ（哲学論文の骨格づくり・論証の組み立て・本文執筆・整合性の点検）

要件の正本は Notion の「Amadeus｜論文執筆支援アプリ 開発企画書」4章（論文機能 要件定義 v0.1）。研究の正本は哲学研究OS。

- 利用者・端末：拓未のみ。私用 iPad・iPhone（Safari）。
- 構成：HTML/CSS/JavaScript（ESモジュール）、ビルドなし、外部ライブラリなし。GitHub Pages で配信する想定。
- 保存：ブラウザ内（IndexedDB）＋JSON書き出し。原稿・関心語は外へ送らない。外部への通信は NEWS の `news.json` の読み込み（raw.githubusercontent.com）だけで、Content-Security-Policy でそれ以外を禁止する。
- **原稿データはリポジトリに入れない。** JSONバックアップ（`amadeus-*.json`）は `.gitignore` 済み。

## 現在の状態：v0.0.7（Phase 0 骨格＋iPhone対応＋起動演出＋全体検索＋保存の修正＋哲学ニュース）

| 範囲 | 状態 |
| --- | --- |
| メインメニュー4択（WRITE 書く／BUILD 組む／INSPECT 点検する／EXPORT 書き出す）＋右上のSETTINGS。表記は英語、各項目の下に日本語の説明 | 済 |
| 全体検索：メニュー上部の検索バー。題目・テーゼ・節の本文・論証部品・版の名前をまとめて探す。全角半角と大文字小文字を区別せず、空白区切りはAND。本文の一致はその節へ移って光らせる。Enterで先頭へ、↓↑で結果を移動、Escで消す | 済 |
| NEWS 哲学ニュース：メニュー下の入口から。研究分野の関心語（差異・時間・様相論理など、編集可）に当たる記事だけを点の高い順に並べる。「すべて」で全件を新しい順に。記事は別タブで開く | 済（2026-12-18 拓未の要望。企画書4章の範囲外の追加で、外部からの読み込みは拓未が許可） |
| A-UI-02 Branch Resolve（選んだ項目だけ残り、ほかがフェードアウトしてから遷移。連打防止・矢印キー・モーション軽減） | 済 |
| F1 文書種別と節の骨格（問題提起→基本の立場→論点→展望→想定反論と応答→結論）、テーゼ一文欄 | 骨格のみ（字数目安の設定はPhase 1） |
| F6 本文：節ごとの入力・自動保存・文字数 | 最小形（版の保存と比較・注の採番・部品参照はPhase 1） |
| F5 JSONバックアップ・復元（schema版番号付き）、未バックアップ警告 | 済（Markdown・CSVはPhase 1） |
| F2 論証部品・論証マップ | データの形のみ（`js/schema.js`）。画面はPhase 1 |
| F3 整合性チェック | Phase 2 |
| iPhoneのSafari：4択が一画面に収まる、タップ領域44px、ノッチ・ホームバーを避ける、上部バー固定、本文欄が入力に合わせて伸びる | 済 |
| ホーム画面に追加（アイコン・単体表示。`manifest.webmanifest`） | 済 |
| A-UI-01 起動演出：三本の信号線が一点に収束し、一本だけが先へ伸びてロゴが浮かぶ。約1.9秒、アプリを開くたびに1回（開いている間の再読込では出ない）、タップ・キーで飛ばせる、モーション軽減では静止表示 | 済（2026-12-18 拓未の要望で既定オン。`?splash=1` で必ず表示） |

## ファイル

| ファイル | 役割 |
| --- | --- |
| `index.html` | 画面（1ページ、`#write` などのハッシュで切り替え） |
| `css/style.css` | 黒基調・深紅の配色、Branch Resolve・起動演出 |
| `js/app.js` | 画面の制御 |
| `js/store.js` | IndexedDB への保存（Biblioscope の保存規則を引き継ぐ） |
| `js/backup.js` | JSONバックアップ・復元・バックアップ警告 |
| `js/merge.js` | 統合規則（純粋関数） |
| `js/search.js` | 全体検索（純粋関数） |
| `js/schema.js` | データの形・文書種別・論証部品の種類と状態・schema版番号 |
| `js/news.js` | 哲学ニュースの採点（関心語・純粋関数） |
| `js/config.js` | 演出の調整値（A-UI-01／A-UI-02）、news.json のURL |
| `scripts/fetch-news.mjs`・`scripts/feed.mjs`・`scripts/news-feeds.json` | RSSを集めて news.json を作る（Node、依存なし）。取得元の一覧は news-feeds.json |
| `.github/workflows/news.yml` | 毎日 6:00 JST に news.json を作り、`news` ブランチ（1コミットだけ）に置く |
| `manifest.webmanifest`・`icons/` | ホーム画面に追加したときの名前・アイコン・単体表示 |

## 保存の規則（Biblioscope から引き継いだもの）

- 記録は ID と更新日時 `updated` を持つ。同じIDは新しい方を採用し、既存の方が新しければ書かない（別タブの新しい変更を消さない）。
- 削除は墓標（削除日時）を同じトランザクションで残す。削除日時が更新日時以降なら、古いJSONから復活させない。
- 書き出しは先頭にBOMを付ける（iPadのファイルアプリの文字コード誤判定対策）。
- 最終書き出しから7日を超え、その後に変更があれば警告する。
- 編集画面からの保存（紅莉栖班レビュー A-R01・A-R02 で修正）：
  - 編集中の文書オブジェクトは保存後も差し替えない。入力ごとに編集番号を進め、保存はその時点の写しを書く。保存中に入力があれば続けてもう一度保存し、最新の入力まで書き切るまで「保存済み」にしない。画面を移る前・タブを隠す前にも書き切る。
  - `store.putIfUnchanged(store, rec, base)`：開いたときの版（`updated`）と保存先の現在の版を同じトランザクションで照合し、一致したときだけ書く（新しい `updated` は必ず base より後）。別のタブが先に保存・削除していたら書かずに `{ok:false, reason:'changed'|'deleted'}` を返す。画面は競合を表示し、入力は画面に残したまま「別の文書として保存」で退避するか「最新を開き直す」を選ぶ。
  - 入力していないタブは、別のタブの保存（BroadcastChannel）に合わせて最新を表示し直す。
  - JSON取込の新旧判定（新しい方が勝つ）は別の規則のまま。
- Biblioscope との違い：localStorage ではなく IndexedDB。タブ間の通知は BroadcastChannel。`navigator.storage.persist()` で自動削除の回避を頼む。

## IndexedDB（データベース名 `amadeus`）

| ストア | 内容 |
| --- | --- |
| `documents` | 文書（種別・題目・テーゼ・節） |
| `parts` | 論証部品（種類・状態・関係・節への割り当て） |
| `versions` | 名前付きの版（Phase 1） |
| `deleted` | 墓標 `{key: 'ストア名:ID', store, id, deleted}` |
| `meta` | 最終バックアップ日時、NEWSの関心語（`newsKeywords`、JSONバックアップには含めない）など |

## JSON形式（schema 1）

```json
{"app": "amadeus", "schema": 1, "exported": "…",
 "data": {"documents": [], "parts": [], "versions": []},
 "deleted": {"documents": [{"id": "…", "deleted": "…"}], "parts": [], "versions": []}}
```

形を変えるときは `SCHEMA` を上げ、`migrate()` に古い形からの変換を足す。

## 哲学ニュースのしくみ

1. GitHub Actions（`news.yml`）が毎日 6:00 JST に `scripts/news-feeds.json` の各誌のRSS/Atomを読み、直近45日の記事（題名・リンク・日付・説明の冒頭）を `news.json` にまとめて `news` ブランチへ置く。手動では Actions の「news」→ Run workflow。
2. アプリは NEWS を開いたときだけ `https://raw.githubusercontent.com/takumi-phi/amadeus/news/news.json` を読む。
3. 関心語との照合は端末の中で行う。英語は語の境目で照合（複数形は可、末尾 `*` で前方一致）、日本語は含むかどうか、アクセント記号は区別しない。題名の一致は2倍。
4. 取得元を足すときは `news-feeds.json` に1行足す。PRでは取得の確認だけが走る。

## 試験

PRを出すと GitHub Actions が全試験を実行する。手元では：

```
npm install && npx playwright install chromium   # 初回のみ
npm test        # merge（ブラウザ不要）・news・search・smoke・editing・restore・phone
```

Playwright の Chromium を入れられない環境では `CHROME_PATH=/usr/bin/google-chrome npm test` のように手元のChromeを指定できる。

- `merge.js`：新しい方が勝つ、削除の非復活など統合規則。
- `search.js`：検索の規則（AND・全角半角・並び順・抜粋・ハイライト）と、メニュー上部の検索バーの操作（Enterで節へ移る・戻ると結果が残る・Escで4択に戻る）。
- `smoke.js`：起動演出（出る・消える・再読込で出ない・タップで飛ばせる・モーション軽減）、4択、Branch Resolve（遷移前に他がフェードアウト・連打で二重遷移しない・矢印キー）、文書作成と自動保存・再読込、2タブ、未バックアップ警告、モーション軽減、iPhone幅（320/390/430px）のはみ出しと入力欄16px、CSP違反・外部通信なし。
- `phone.js`：iPhone SE（375×553）で4択が一画面に収まる、タップで選べる、ボタン44px、本文欄が伸びる、上部バーが残る、320〜430pxで横はみ出しなし、manifestとアイコン。実機ではなくChromiumでの模擬。
- `editing.js`：A-R01（同じ節・別の節への追記、保存中の追記、画面移動直前の追記が、画面・再読込後・JSON復元後で一致）とA-R02（同じ文書の別の欄・同じ欄・古い版のタブ・片方で削除の各場合に先の保存が残り、後の入力は競合表示のうえ退避できる）。
- `restore.js`：空の環境へのJSON復元（全項目一致）、削除の非復活、別アプリのJSONの拒否。

## iPhone・iPadで使う

Safariで https://takumi-phi.github.io/amadeus/ を開き、共有ボタン →「ホーム画面に追加」。単体のアプリとして開け、Safariの7日制限による自動削除も受けにくくなる。保存場所はSafariのタブとホーム画面のアプリで別々、iPhoneとiPadでも別々なので、移すときは「書き出す」のJSONバックアップと復元を使う。

## 手元で開く

ESモジュールを使うため `file://` では動かない。`npx http-server` や `python3 -m http.server` で配信して開く。

## ロードマップ

| Phase | 目標 | 目安 |
| --- | --- | --- |
| 0 | 要件確定、リポジトリ作成（この骨格） | 2026年12月 |
| 1 | F1・F2・F5・F6とメインメニュー。『差異論』骨格 v0.3 を入力して試す | 2027年1月 |
| 2 | F3 整合性チェック | 2027年2〜3月 |
| 3 | 要旨の執筆に使用 | 2027年4〜5月 |
| 4 | F4、A-UI-01、Biblioscope・文献ノートとの接続 | 構想 |

# amadeus
Amadeus｜論文執筆支援アプリ（哲学論文の骨格づくり・論証の組み立て・本文執筆・整合性の点検）

要件の正本は Notion の「Amadeus｜論文執筆支援アプリ 開発企画書」4章（論文機能 要件定義 v0.1）。研究の正本は哲学研究OS。

- 利用者・端末：拓未のみ。私用 iPad・iPhone（Safari）。
- 構成：HTML/CSS/JavaScript（ESモジュール）、ビルドなし、外部ライブラリなし。GitHub Pages で配信する想定。
- 保存：ブラウザ内（IndexedDB）＋JSON書き出し。外部への通信はしない（Content-Security-Policy で禁止）。
- **原稿データはリポジトリに入れない。** JSONバックアップ（`amadeus-*.json`）は `.gitignore` 済み。

## 現在の状態：v0.0.6（Phase 0 骨格＋iPhone対応＋起動演出＋全体検索＋Biblioscope同期）

| 範囲 | 状態 |
| --- | --- |
| メインメニュー4択（WRITE 書く／BUILD 組む／INSPECT 点検する／EXPORT 書き出す）＋右上のSETTINGS。表記は英語、各項目の下に日本語の説明 | 済 |
| 全体検索：メニュー上部の検索バー。題目・テーゼ・節の本文・論証部品・版の名前をまとめて探す。全角半角と大文字小文字を区別せず、空白区切りはAND。本文の一致はその節へ移って光らせる。Enterで先頭へ、↓↑で結果を移動、Escで消す | 済 |
| A-UI-02 Branch Resolve（選んだ項目だけ残り、ほかがフェードアウトしてから遷移。連打防止・矢印キー・モーション軽減） | 済 |
| F1 文書種別と節の骨格（問題提起→基本の立場→論点→展望→想定反論と応答→結論）、テーゼ一文欄 | 骨格のみ（字数目安の設定はPhase 1） |
| F6 本文：節ごとの入力・自動保存・文字数 | 最小形（版の保存と比較・注の採番・部品参照はPhase 1） |
| F5 JSONバックアップ・復元（schema版番号付き）、未バックアップ警告 | 済（Markdown・CSVはPhase 1） |
| F2 論証部品・論証マップ | データの形のみ（`js/schema.js`）。画面はPhase 1 |
| F3 整合性チェック | Phase 2 |
| iPhoneのSafari：4択が一画面に収まる、タップ領域44px、ノッチ・ホームバーを避ける、上部バー固定、本文欄が入力に合わせて伸びる | 済 |
| ホーム画面に追加（アイコン・単体表示。`manifest.webmanifest`） | 済 |
| Biblioscope同期（片方向：Biblioscope → Amadeus）：点検読書メモを写し（`sources`）として取り込み、WRITEの文書画面の「SOURCES」から検索して本文に引用と出典を挿入する。読み込み元は「この端末のBiblioscope」（同じオリジンの localStorage）か BiblioscopeのJSONバックアップ（v1/v2） | 済（2026-12-18 拓未の要望でPhase 4の接続を前倒し） |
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
| `js/biblioscope.js` | Biblioscopeからの同期（JSON・同じ端末のlocalStorage）、出典表記、文献メモの検索 |
| `js/config.js` | 演出の調整値（A-UI-01／A-UI-02） |
| `manifest.webmanifest`・`icons/` | ホーム画面に追加したときの名前・アイコン・単体表示 |

## 保存の規則（Biblioscope から引き継いだもの）

- 記録は ID と更新日時 `updated` を持つ。同じIDは新しい方を採用し、既存の方が新しければ書かない（別タブの新しい変更を消さない）。
- 削除は墓標（削除日時）を同じトランザクションで残す。削除日時が更新日時以降なら、古いJSONから復活させない。
- 書き出しは先頭にBOMを付ける（iPadのファイルアプリの文字コード誤判定対策）。
- 最終書き出しから7日を超え、その後に変更があれば警告する。
- Biblioscope との違い：localStorage ではなく IndexedDB。タブ間の通知は BroadcastChannel。`navigator.storage.persist()` で自動削除の回避を頼む。

## IndexedDB（データベース名 `amadeus`）

| ストア | 内容 |
| --- | --- |
| `documents` | 文書（種別・題目・テーゼ・節） |
| `parts` | 論証部品（種類・状態・関係・節への割り当て） |
| `versions` | 名前付きの版（Phase 1） |
| `sources` | Biblioscopeから同期した点検読書メモの写し（IDはBiblioscopeのまま。Amadeusでは編集しない） |
| `deleted` | 墓標 `{key: 'ストア名:ID', store, id, deleted}` |
| `meta` | 最終バックアップ日時など |

## JSON形式（schema 2）

```json
{"app": "amadeus", "schema": 2, "exported": "…",
 "data": {"documents": [], "parts": [], "versions": [], "sources": []},
 "deleted": {"documents": [{"id": "…", "deleted": "…"}], "parts": [], "versions": [], "sources": []}}
```

形を変えるときは `SCHEMA` を上げ、`migrate()` に古い形からの変換を足す。schema 1（sources なし）のバックアップもそのまま読める。

## Biblioscopeとの同期

- 向き：Biblioscope → Amadeus の片方向。メモの正本はBiblioscope。Amadeusは写しを持ち、本文への引用に使うだけで、メモを書き換えない（Biblioscope側のデータにも触れない）。
- 「EXPORT」→「SYNC · BIBLIOSCOPE」：
  - **この端末のBiblioscopeから同期**：Biblioscope（`takumi-phi.github.io/biblioscope/`）とAmadeusは同じオリジンなので、Safariの同じ環境で使っていれば `biblioscope.notes.v1`・`biblioscope.deleted.v1` を直接読める。通信はしない。
  - **BiblioscopeのJSONを読む**：ホーム画面のアプリ同士、iPhoneとiPadの間など保存場所が違うときは、Biblioscopeの「JSONバックアップ」（version 1/2）を読む。
- 統合規則は他のストアと同じ。何度同期しても重複しない。Biblioscopeで直したメモは更新日時が新しい方が勝ち、消したメモは削除記録で消える。古いJSONから復活・巻き戻りはしない。
- 文書画面の「SOURCES」：書名・著者・概念などで絞り込み（全角半角・大小を無視、空白区切りで全語）、精読候補（★）が先頭。「引用を挿入」で、最後に触れた節のカーソル位置へ `「引用」（著者『書名』、訳者訳、版、巻、頁）` を入れる（引用欄が空なら出典のみ）。まだどの節にも触れていなければ「論点」の末尾。

## 試験

PRを出すと GitHub Actions が全試験を実行する。手元では：

```
npm install && npx playwright install chromium   # 初回のみ
npm test        # merge（ブラウザ不要）・search・smoke・restore・phone・sync
```

Playwright の Chromium を入れられない環境では `CHROME_PATH=/usr/bin/google-chrome npm test` のように手元のChromeを指定できる。

- `merge.js`：新しい方が勝つ、削除の非復活など統合規則。
- `search.js`：検索の規則（AND・全角半角・並び順・抜粋・ハイライト）と、メニュー上部の検索バーの操作（Enterで節へ移る・戻ると結果が残る・Escで4択に戻る）。
- `smoke.js`：起動演出（出る・消える・再読込で出ない・タップで飛ばせる・モーション軽減）、4択、Branch Resolve（遷移前に他がフェードアウト・連打で二重遷移しない・矢印キー）、文書作成と自動保存・再読込、2タブ、未バックアップ警告、モーション軽減、iPhone幅（320/390/430px）のはみ出しと入力欄16px、CSP違反・外部通信なし。
- `phone.js`：iPhone SE（375×553）で4択が一画面に収まる、タップで選べる、ボタン44px、本文欄が伸びる、上部バーが残る、320〜430pxで横はみ出しなし、manifestとアイコン。実機ではなくChromiumでの模擬。
- `restore.js`：空の環境へのJSON復元（全項目一致）、削除の非復活、別アプリのJSONの拒否。
- `sync.js`：BiblioscopeのJSON（v2）からの初回同期・再同期で重複なし・編集と削除の反映・古いJSONで巻き戻らない、同じ端末のlocalStorageからの同期（Biblioscope側は書き換えない）、文献メモの検索、引用の挿入位置と自動保存、文献メモを含むバックアップと復元、schema 1 の読込、320px幅。データはダミー。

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

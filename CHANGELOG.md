# 変更履歴

## v0.0.2（2026-12-18）iPhone対応
- iPhoneのSafari向けに調整：4択を一画面に収める、タップ領域44px、ノッチ・ホームバーを避ける余白、上部バー固定、本文欄の自動伸長、「書く」の入力欄を縦に並べる。
- ホーム画面に追加できるよう manifest とアイコンを追加。
- 試験 phone.js を追加。

## v0.0.1（2026-12-18）Phase 0 骨格
- メインメニュー4択と A-UI-02 Branch Resolve。
- IndexedDB 保存層（Biblioscope の統合・墓標・BOM付き書き出し・バックアップ警告を引き継ぐ）。
- 文書の新規作成（F1の6節）、節ごとの本文入力・自動保存・文字数。
- JSONバックアップ・復元（schema 1）。
- A-UI-01 起動演出の仮実装（既定は無効）。
- 試験（merge・smoke・restore）と GitHub Actions。

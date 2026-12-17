// 演出の調整値。A-UI-01 は「MVPの後」と決定済みで、秒数・初回のみ表示はまだ未決（仮置き）。
export const SPLASH = {
  enabled: false,          // A-UI-01 起動タイトル演出。MVP後に有効化する（?splash=1 で試し見できる）
  ms: 1800,                // 仮：提案値 1.5〜2秒の中間
  firstLaunchOnly: true,   // 仮：初回起動時のみ
};
// A-UI-02 Branch Resolve（MVPに含む）。必須は「選んだ項目だけ残り、ほかがフェードアウトしてから遷移」
export const BRANCH = {
  fadeMs: 320,             // 非選択項目のフェードアウト（案：250〜400ms）
  scale: 1.08,             // 選択項目の拡大率（案：1.05〜1.12）
  enterMs: 400,            // 次画面のフェードイン（案：300〜500ms）
};

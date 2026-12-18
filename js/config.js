// 演出の調整値。
// 2026-12-18 拓未の要望で既定オン。
export const SPLASH = {
  enabled: true,           // A-UI-01 起動タイトル演出（タップ・キーでスキップ可）
  ms: 1900,                // 提案値 1.5〜2秒の範囲
  oncePerLaunch: true,     // アプリを開くたびに1回。開いている間の再読込では出さない（sessionStorage）
};
// A-UI-02 Branch Resolve（MVPに含む）。必須は「選んだ項目だけ残り、ほかがフェードアウトしてから遷移」
export const BRANCH = {
  fadeMs: 320,             // 非選択項目のフェードアウト（案：250〜400ms）
  scale: 1.08,             // 選択項目の拡大率（案：1.05〜1.12）
  enterMs: 400,            // 次画面のフェードイン（案：300〜500ms）
};

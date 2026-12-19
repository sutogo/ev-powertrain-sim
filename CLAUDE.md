# EVパワートレイン簡易シミュレータ
電動カートと学生フォーミュラEVの部品選定・配置を、製作前に検討するためのブラウザアプリ。
使い方と機能は README.md、背景は docs/企画書.md（必要なときだけ読む）。

## スタック（これ以外を足すときは承認を取る）
Vite / TypeScript / Chart.js / Three.js / Vitest / Playwright。UIフレームワークとサーバは使わない。

## コマンド
- 開発: `npm run dev`（http://localhost:5173）
- 計算と状態のテスト: `npm test`
- 型チェックとビルド: `npm run build`
- 画面のテスト: `npm run test:e2e`（Google Chrome が必要。CIでは動かない）

## 構成
- `src/sim/` 計算部。`src/ui/` や DOM に依存させない
- `src/data/` 部品データ、コース、自作部品の保存
- `src/ui/` 画面。共有する状態は `state.ts`、共通の補助関数は `html.ts`
- `tests/e2e/` 画面のテスト

## 実装の約束
- 物理量の名前には単位を付ける（例: `peakTorque_Nm`, `mass_kg`）
- `innerHTML` に入れる部品名・ファイル名・メモは `esc()` を通す（JSONやCSVから入るため）
- 計算点は最大で約30万点。`Math.max(...配列)` のように展開しない
- Three.js は3Dを開いたときだけ読み込む（`view3d.ts` を静的に import しない）

## 部品データと計算式
- 値を推測で埋めない。`parts.json` の `source` と `docs/部品データの出典.md` に出典を書く
- 算出値と仮定値は、その旨を `note` に書く。調べていない部品は名前を「仮：」で始める
- 計算式、既定値、合格基準を変えるときは、結果がどう変わるかを示して承認を待つ

## 完了の定義
- `npm test` と `npm run build` が成功
- 画面に関わる変更は `npm run test:e2e` も成功し、ライトとダークの表示を確認
- 不具合の修正には、再発を検出するテストを1つ足す

## Git と公開
- commit・push・PR作成・取り込みは、ユーザーの承認後に行う
- `main` に入ると公開ページが自動で更新される。直接 push せず、ブランチとPRを使う
- コミットメッセージは日本語で「何を・なぜ」
- 公開リポジトリなので、個人情報と企画書の原本を入れない

import { defineConfig } from "vite";

// base: "./" にしておくと、dist/ をそのまま静的ホスティング（GitHub Pages 等）に置ける
export default defineConfig({
  base: "./",
  // 3D表示（Three.js）は 3D タブを開いたときだけ読み込む別ファイルなので、大きくても警告しない
  build: { chunkSizeWarningLimit: 700 },
});

import { defineConfig, devices } from "@playwright/test";

// 画面のテスト。`npm run test:e2e` で実行する。ブラウザは PC に入っている Google Chrome を使う
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  use: {
    ...devices["Desktop Chrome"],
    channel: "chrome",
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run dev -- --port 5173 --strictPort",
    url: "http://localhost:5173",
    reuseExistingServer: true,
  },
});

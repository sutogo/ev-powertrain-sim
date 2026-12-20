// 主要な操作が画面でつながっていることを確かめる。計算の正しさは src の単体テストで見る。
import { expect, test as base, type Page } from "@playwright/test";

// どのテストでも、画面を開いてから終わるまでに JavaScript のエラーが出ないこと
const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");
    await use(page);
    expect(errors).toEqual([]);
  },
});

const mode = (page: Page, name: "かんたん" | "詳細" | "周回") => page.locator("#modes").getByText(name, { exact: true }).click();
const partCard = (page: Page, name: string) => page.locator(".pcard", { hasText: name });

async function drag(page: Page, from: string, to: { x: number; y: number }): Promise<void> {
  const box = (await page.locator(from).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

test("かんたん：最初にカートの結果が出て、プリセットを替えられる", async ({ page }) => {
  const big3 = page.locator(".big3");
  await expect(big3).toContainText("50 m タイム6.02秒");
  await expect(big3).toContainText("総質量191kg");
  await page.getByRole("button", { name: "学生フォーミュラEV" }).click();
  await expect(big3).toContainText("75 m タイム");
  await expect(page.locator(".chassis-head h2")).toHaveText("学生フォーミュラEV");
});

test("かんたん：部品をクリックでもドラッグでも載せ替えられる", async ({ page }) => {
  const mass = page.locator(".big3");
  await partCard(page, "HPEVS AC-20").click();
  await expect(mass).toContainText("総質量207kg");
  await expect(partCard(page, "HPEVS AC-20")).toContainText("載せている");

  const zone = (await page.locator('.zone[data-kind="motor"]').boundingBox())!;
  await drag(page, '.pcard:has-text("Golden Motor")', { x: zone.x + zone.width / 2, y: zone.y + zone.height / 2 });
  await expect(mass).toContainText("総質量191kg");
  await expect(page.locator(".ghost-part")).toHaveCount(0);
});

test("かんたん：部品を動かすと荷重配分が変わり、元に戻せる", async ({ page }) => {
  const cg = page.locator(".lc-cg");
  const before = await cg.innerText();
  const zone = (await page.locator('.zone[data-kind="battery"]').boundingBox())!;
  await drag(page, '.zone[data-kind="battery"]', { x: zone.x + zone.width / 2, y: zone.y + zone.height / 2 - 60 });
  await expect(cg).not.toHaveText(before);
  await expect(page.locator('[data-tab="motor"]')).toHaveAttribute("aria-pressed", "true"); // 動かしただけでは一覧は切り替わらない
  await page.getByRole("button", { name: "配置を元に戻す" }).click();
  await expect(cg).toHaveText(before);
});

test("かんたん：電線の太さと保護の電流を変えると、配線の判定が変わる", async ({ page }) => {
  const dc = page.locator('.wrun[data-w="dc"] .wr-body');
  await expect(dc).toContainText("電圧降下");
  const before = await dc.innerText();
  const fuse = page.locator("[data-wfuse]");
  await fuse.fill("500");
  await expect(dc).toContainText("細すぎる");
  await fuse.fill("");
  await expect(dc).toHaveText(before, { useInnerText: true });
  await page.getByLabel("直流ケーブルの太さ").selectOption({ index: 0 });
  await expect(dc).toContainText("細すぎる");
});

test("かんたん：3D に切り替えられる", async ({ page }) => {
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await expect(page.locator(".scene3d canvas")).toBeVisible();
  await expect(page.locator(".scene")).toBeHidden();
});

test("構成の比較：残す・差を見る・入れ替える・やめる", async ({ page }) => {
  await page.getByRole("button", { name: "この構成を比較用に残す" }).click();
  await partCard(page, "HPEVS AC-20").click();
  await expect(page.locator(".big3")).toContainText("比較より +16 kg");

  await mode(page, "詳細");
  const massRow = page.locator("#cmp-table tr", { hasText: "総質量" });
  await expect(massRow.locator("td")).toHaveText(["207.2 kg", "191.0 kg", "+16.2 kg（悪い）"]);
  await page.locator("#cmp-swap").click();
  await expect(massRow.locator("td")).toHaveText(["191.0 kg", "207.2 kg", "−16.2 kg（良い）"]);
  await page.locator("#cmp-clear").click();
  await expect(massRow).toHaveCount(0);
  await expect(page.locator("#cmp-swap")).toBeHidden();
});

test("詳細：値を変えると結果に反映され、範囲外の値は反映されない", async ({ page }) => {
  await mode(page, "詳細");
  const results = page.locator("#results");
  const distance = page.getByLabel("加速距離", { exact: true });
  await distance.fill("100");
  await expect(results).toContainText("100 m タイム");
  await distance.fill("-5");
  await expect(distance).toHaveAttribute("aria-invalid", "true");
  await expect(results).toContainText("100 m タイム");
});

test("詳細：計算点が上限の30万点でも、結果と整合チェックが出る", async ({ page }) => {
  await mode(page, "詳細");
  await page.getByLabel("時間刻み", { exact: true }).fill("0.001");
  await page.getByLabel("打ち切り時間", { exact: true }).fill("300");
  await page.getByLabel("加速距離", { exact: true }).fill("10000");
  await expect(page.locator("#results")).toContainText("10000 m タイム届かず");
  // 整合チェックは結果カードのあとに描かれる。この走行の電力量（50 m では 8.9 Wh）で、描き直されたことを見る
  await expect(page.locator("#checks")).toContainText("この走行で 222.4 Wh");
  // 届かなかったときは「10000 m 地点の車速」と言わない
  await expect(page.locator("#results")).toContainText("走行中の最高速");
  await expect(page.locator("#results")).not.toContainText("地点の車速");
  await mode(page, "かんたん");
  await expect(page.locator(".big3")).toContainText("走行中の最高は");
  await expect(page.locator(".big3")).not.toContainText("地点では");
});

test("詳細：保存された合格基準が壊れていても画面が開き、読める値だけ使う", async ({ page }) => {
  const saved = (text: string) => page.evaluate((t) => localStorage.setItem("ev-sim-gate1-criteria", t), text);
  const time = page.locator('[data-c="time_pct"]');
  const speed = page.locator('[data-c="speedRmse_kmh"]');
  await mode(page, "詳細");
  await saved("{壊れたデータ");
  await page.reload();
  await expect(time).toHaveValue("5");
  await saved('{"time_pct":"abc","speedRmse_kmh":3,"peakCurrent_pct":-1}');
  await page.reload();
  await expect(time).toHaveValue("5");
  await expect(speed).toHaveValue("3");
  await expect(page.locator('[data-c="peakCurrent_pct"]')).toHaveValue("10");
});

test("走行の再生：最後まで走ると、もう一度走らせられる", async ({ page }) => {
  await page.locator("#scrub").fill("900");
  await expect(page.locator("#clock")).toHaveText("5.42 s");
  await page.locator("#play").click();
  await expect(page.locator("#play")).toContainText("もう一度");
  await expect(page.locator("#clock")).toHaveText("6.02 s");
});

test("詳細：実測CSVを読み込んで判定し、計算結果を書き出せる", async ({ page }) => {
  await mode(page, "詳細");
  await page.locator(".g1-file").setInputFiles("samples/measured_example.csv");
  await expect(page.locator(".g1-runs")).toContainText("measured_example.csv");
  await expect(page.locator(".g1-verdict")).toContainText("✕ 不合格"); // 例のCSVは架空のデータ

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "計算結果をCSVで保存" }).click();
  expect((await download).suggestedFilename()).toBe("sim_kart_50m.csv");
});

test("自作部品：保存すると、開き直しても選べる", async ({ page }) => {
  await mode(page, "詳細");
  await page.getByLabel("自作部品の名前").first().fill("<b>部室</b>のモータ");
  await page.getByRole("button", { name: "この値を自作部品として保存" }).first().click();
  const option = page.locator('#form optgroup[label="自作部品"] option');
  await expect(option).toHaveText("<b>部室</b>のモータ");

  await page.reload(); // 開いていた画面（詳細）も覚えている
  await expect(option).toHaveText("<b>部室</b>のモータ");
  await mode(page, "かんたん");
  await expect(partCard(page, "<b>部室</b>のモータ")).toContainText("自作");
});

test("周回：周回数とコースを替えると結果が変わる", async ({ page }) => {
  await mode(page, "周回");
  const big4 = page.locator(".big4");
  await page.locator(".laps").fill("3");
  await expect(big4).toContainText("3周のタイム");
  const before = await big4.innerText();
  await page.getByLabel("コースの例").selectOption({ index: 1 });
  await expect(big4).not.toHaveText(before);
  await expect(page.locator(".course-map svg")).toBeVisible();
});

test("スマホ幅：どの画面も横にはみ出さず、再生の操作が見切れない", async ({ page }) => {
  // 幅を取るものを全部出しておく：長い名前の切り替え、比較表、実測の一覧
  await page.getByRole("button", { name: "学生フォーミュラEV" }).click();
  await page.getByRole("button", { name: "この構成を比較用に残す" }).click();
  await mode(page, "詳細");
  await page.locator(".g1-file").setInputFiles("samples/measured_example.csv");
  await expect(page.locator(".g1-verdict")).toBeVisible();
  // 広い画面から狭める（グラフが元の幅のまま残らないことも見る）
  for (const [name, rate] of [["かんたん", "#rate"], ["詳細", "#rate"], ["周回", ".lap-rate"]] as const) {
    await page.setViewportSize({ width: 1280, height: 812 });
    await mode(page, name);
    await expect(page.locator(rate)).toBeVisible();
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} ${width}px のはみ出し`).toBe(0);
      await page.locator(rate).scrollIntoViewIfNeeded();
      await expect(page.locator(rate)).toBeInViewport({ ratio: 1 });
    }
  }
});

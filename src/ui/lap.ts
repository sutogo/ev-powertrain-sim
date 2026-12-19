// 周回画面（第2段階）：コースを直線とコーナーの区間列で組み、周回タイムと電池残量の推移を見る。
// 部品・車体は「かんたん」「詳細」と同じ構成を使う。
import type { Chart } from "chart.js";
import type { Category } from "../data/catalog";
import { COURSES } from "../data/courses";
import { coursePath, courseLength, cornerSpeed, segmentLength, simulateLaps, type Course, type LapResult, type LapSample, type Segment } from "../sim/lap";
import type { SimConfig } from "../sim/types";
import { line, makeChart, rethemeChart, thin, type Pt } from "./charts";
import { INK, SERIES } from "./labels";
import { isDark } from "./theme";

export interface LapDeps {
  getConfig(): SimConfig;
  getCategory(): Category;
  partsLabel(): string;
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const fmtTime = (s: number) => {
  if (!Number.isFinite(s)) return "—";
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return m > 0 ? `${m}:${r.toFixed(1).padStart(4, "0")}` : `${r.toFixed(2)} s`;
};

/** 車速の色（順序のある一色の濃淡）。ライトは遅い＝淡い、ダークは遅い＝暗い */
const RAMP = ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];
function speedColor(f: number): string {
  const ramp = isDark() ? [...RAMP].reverse().slice(0, 6) : RAMP.slice(1);
  const x = Math.min(1, Math.max(0, f)) * (ramp.length - 1);
  const i = Math.min(ramp.length - 2, Math.floor(x));
  const t = x - i;
  const c = (h: string, k: number) => parseInt(h.slice(1 + 2 * k, 3 + 2 * k), 16);
  const mix = [0, 1, 2].map((k) => Math.round(c(ramp[i], k) * (1 - t) + c(ramp[i + 1], k) * t));
  return `rgb(${mix.join(",")})`;
}

function sampleAtTime(s: LapSample[], t: number): LapSample {
  let lo = 0;
  let hi = s.length - 1;
  if (t <= s[0].t) return s[0];
  if (t >= s[hi].t) return s[hi];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (s[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = s[lo];
  const b = s[hi];
  const f = (t - a.t) / (b.t - a.t || 1);
  return { ...a, s: a.s + (b.s - a.s) * f, v: a.v + (b.v - a.v) * f, soc: a.soc + (b.soc - a.soc) * f, t };
}

export class LapView {
  private courses: Partial<Record<Category, Course>> = {};
  private presetId: Partial<Record<Category, string>> = {};
  private result: LapResult | null = null;
  private speedChart: Chart<"line", Pt[]> | null = null;
  private socChart: Chart<"line", Pt[]> | null = null;
  private play = { t: 0, playing: false, rate: 10, last: 0 };
  private timer = 0;
  private map: { pts: { x: number; y: number }[]; cum: number[]; len: number; sx: (x: number) => number; sy: (y: number) => number } | null = null;

  constructor(
    private root: HTMLElement,
    private deps: LapDeps,
  ) {}

  private get cat(): Category {
    return this.deps.getCategory();
  }
  private get course(): Course {
    const c = this.cat;
    if (!this.courses[c]) {
      this.courses[c] = clone(COURSES[c][0]);
      this.presetId[c] = COURSES[c][0].id;
    }
    return this.courses[c]!;
  }

  render(): void {
    const presets = COURSES[this.cat];
    this.root.innerHTML = `
      <section class="lap-course" aria-label="コース">
        <h2>コース</h2>
        <div class="lap-row">
          <select class="course-sel" aria-label="コースの例">
            ${presets.map((p) => `<option value="${p.id}" ${p.id === this.presetId[this.cat] ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
          </select>
          <label class="laps-l">周回数 <input class="laps" type="number" min="1" max="300" step="1" value="${this.course.laps}"/></label>
        </div>
        <div class="course-map"></div>
        <div class="map-legend small muted"></div>
        <table class="seg-table">
          <thead><tr><th>#</th><th>区間</th><th>長さ／半径</th><th>曲がる角度</th><th></th></tr></thead>
          <tbody></tbody>
        </table>
        <div class="btns">
          <button data-add="straight">＋ 直線</button>
          <button data-add="corner">＋ コーナー</button>
          <button data-reset>例に戻す</button>
        </div>
        <p class="note">角度は左が正、右が負（例：-90 で右へ直角）。最後の区間の終わりがスタートに戻らなくても計算はできる（図に点線を引く）。コーナーの上限速度は √(μ·g·R)。</p>
      </section>
      <section class="lap-result" aria-label="周回の結果">
        <p class="small muted lap-parts"></p>
        <div class="big4"></div>
        <p class="hint lap-hint"></p>
        <div class="lap-thermal"></div>
        <div class="controls lap-controls">
          <button class="primary lap-play">▶ 走らせる</button>
          <input class="lap-scrub" type="range" min="0" max="1000" value="0" aria-label="再生位置"/>
          <span class="clock lap-clock">0:00.0</span>
          <select class="lap-rate" aria-label="再生速度">${[1, 5, 10, 30, 100].map((r) => `<option value="${r}">×${r}</option>`).join("")}</select>
        </div>
        <div class="charts lap-charts">
          <figure><figcaption>車速と距離</figcaption><div class="cw"><canvas class="c-lap-speed"></canvas></div></figure>
          <figure><figcaption>電池残量と距離</figcaption><div class="cw"><canvas class="c-lap-soc"></canvas></div></figure>
        </div>
        <h2 class="lap-h">周ごとの結果</h2>
        <div class="lap-table-wrap"><table class="cmp lap-table"></table></div>
        <details class="assume">
          <summary>周回の計算の前提</summary>
          <div class="assume-body"><ul>
            <li>距離を細かく区切り、各点の「速度の上限」を決めてから、加速（前から）とブレーキ（後ろから）の小さい方を走る。</li>
            <li>加速は直線加速と同じ駆動力モデル（モータ・インバータ・電池・グリップの制限込み）。</li>
            <li>コーナーの上限速度は √(μ·g·R)。空力のダウンフォース、荷重移動、旋回中の前後と横のグリップの取り合い（摩擦円）は扱わない。</li>
            <li>ブレーキの減速度は μ·g（4輪ブレーキ）。回生は無し。</li>
            <li>電池は駆動に要る電力を内部抵抗込みで電流に直し、Ah を積算して残量にする。消費電力量は開放電圧×Ah（電池の中の損失も含む）。開放電圧は残量によらず一定。残量は公称容量に対する割合で、実際には使い切る前に止めること。</li>
          </ul></div>
        </details>
      </section>`;

    this.root.querySelector<HTMLSelectElement>(".course-sel")!.addEventListener("change", (e) => {
      const id = (e.target as HTMLSelectElement).value;
      this.presetId[this.cat] = id;
      this.courses[this.cat] = clone(COURSES[this.cat].find((c) => c.id === id)!);
      this.root.querySelector<HTMLInputElement>(".laps")!.value = String(this.course.laps);
      this.renderTable();
      this.update();
    });
    this.root.querySelector<HTMLInputElement>(".laps")!.addEventListener("input", (e) => {
      const n = Math.round(Number((e.target as HTMLInputElement).value));
      if (n >= 1 && n <= 300) {
        this.course.laps = n;
        this.schedule();
      }
    });
    this.root.querySelectorAll<HTMLButtonElement>("[data-add]").forEach((b) =>
      b.addEventListener("click", () => {
        this.course.segments.push(b.dataset.add === "straight" ? { kind: "straight", length_m: 50 } : { kind: "corner", radius_m: 15, angle_deg: 90 });
        this.renderTable();
        this.update();
      }),
    );
    this.root.querySelector("[data-reset]")!.addEventListener("click", () => {
      const id = this.presetId[this.cat] ?? COURSES[this.cat][0].id;
      this.courses[this.cat] = clone(COURSES[this.cat].find((c) => c.id === id)!);
      this.root.querySelector<HTMLInputElement>(".laps")!.value = String(this.course.laps);
      this.renderTable();
      this.update();
    });
    // 再生
    this.root.querySelector(".lap-play")!.addEventListener("click", () => {
      if (!this.result) return;
      if (this.play.playing) this.play.playing = false;
      else {
        if (this.play.t >= this.result.totalTime_s) this.play.t = 0;
        this.play.playing = true;
        this.play.last = performance.now();
        requestAnimationFrame((n) => this.tick(n));
      }
      this.drawCursor();
    });
    this.root.querySelector<HTMLInputElement>(".lap-scrub")!.addEventListener("input", (e) => {
      if (!this.result) return;
      this.play.playing = false;
      this.play.t = (Number((e.target as HTMLInputElement).value) / 1000) * this.result.totalTime_s;
      this.drawCursor();
    });
    this.root.querySelector<HTMLSelectElement>(".lap-rate")!.addEventListener("change", (e) => (this.play.rate = Number((e.target as HTMLSelectElement).value)));

    this.speedChart = makeChart(this.root.querySelector<HTMLCanvasElement>(".c-lap-speed")!, "距離", "車速 [km/h]");
    this.socChart = makeChart(this.root.querySelector<HTMLCanvasElement>(".c-lap-soc")!, "距離", "電池残量 [%]");
    this.renderTable();
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.update(), 150);
  }

  private renderTable(): void {
    const tb = this.root.querySelector("tbody")!;
    tb.replaceChildren();
    this.course.segments.forEach((seg, i) => {
      const tr = document.createElement("tr");
      const kind = `<select data-k="kind" aria-label="区間${i + 1}の種類"><option value="straight" ${seg.kind === "straight" ? "selected" : ""}>直線</option><option value="corner" ${seg.kind === "corner" ? "selected" : ""}>コーナー</option></select>`;
      const a =
        seg.kind === "straight"
          ? `<input data-k="length_m" type="number" min="1" step="5" value="${seg.length_m}" aria-label="区間${i + 1}の長さ"/> m`
          : `R <input data-k="radius_m" type="number" min="1" step="1" value="${seg.radius_m}" aria-label="区間${i + 1}の半径"/> m`;
      const b = seg.kind === "corner" ? `<input data-k="angle_deg" type="number" step="15" value="${seg.angle_deg}" aria-label="区間${i + 1}の角度"/>°` : "";
      tr.innerHTML = `<td>${i + 1}</td><td>${kind}</td><td>${a}</td><td>${b}</td><td><button data-del title="区間${i + 1}を消す" aria-label="区間${i + 1}を消す">×</button></td>`;
      tr.querySelector<HTMLSelectElement>('[data-k="kind"]')!.addEventListener("change", (e) => {
        const v = (e.target as HTMLSelectElement).value;
        this.course.segments[i] = v === "straight" ? { kind: "straight", length_m: Math.round(segmentLength(seg)) || 50 } : { kind: "corner", radius_m: 15, angle_deg: 90 };
        this.renderTable();
        this.update();
      });
      tr.querySelectorAll<HTMLInputElement>("input").forEach((inp) =>
        inp.addEventListener("input", () => {
          const v = Number(inp.value);
          const k = inp.dataset.k as "length_m" | "radius_m" | "angle_deg";
          if (!Number.isFinite(v) || (k !== "angle_deg" && v <= 0) || (k === "angle_deg" && (v === 0 || Math.abs(v) > 720))) {
            inp.classList.add("invalid");
            return;
          }
          inp.classList.remove("invalid");
          (seg as unknown as Record<string, number>)[k] = v;
          this.schedule();
        }),
      );
      tr.querySelector("[data-del]")!.addEventListener("click", () => {
        if (this.course.segments.length <= 1) return;
        this.course.segments.splice(i, 1);
        this.renderTable();
        this.update();
      });
      tb.append(tr);
    });
  }

  retheme(): void {
    if (this.speedChart) rethemeChart(this.speedChart);
    if (this.socChart) rethemeChart(this.socChart);
  }

  /** 今の構成とコースで計算し直して表示する */
  update(): void {
    if (!this.speedChart) return;
    const cfg = this.deps.getConfig();
    const course = this.course;
    const total = courseLength(course) * course.laps;
    const ds = Math.min(2, Math.max(0.25, total / 20000));
    const r = simulateLaps(cfg, course, ds);
    this.result = r;
    this.play.t = Math.min(this.play.t, r.totalTime_s);
    // 再生速度：全体がおよそ 30 秒で流れるくらいを初期値に
    const rateSel = this.root.querySelector<HTMLSelectElement>(".lap-rate")!;
    if (!this.play.playing && this.play.t === 0) {
      const want = r.totalTime_s / 30;
      const opts = [1, 5, 10, 30, 100];
      this.play.rate = opts.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
      rateSel.value = String(this.play.rate);
    }

    this.root.querySelector(".lap-parts")!.innerHTML = `今の構成：${esc(this.deps.partsLabel())}（部品は「かんたん」か「詳細」で替える）`;
    this.renderStats(r, cfg, course);
    this.renderThermal(r);
    this.renderCharts(r);
    this.renderLapTable(r, cfg);
    this.drawMap(r, cfg);
    this.drawCursor();
  }

  private renderStats(r: LapResult, cfg: SimConfig, course: Course): void {
    const capWh = cfg.battery.capacity_Ah * cfg.battery.openCircuitVoltage_V;
    const best = Math.min(...r.lapTimes_s.slice(course.laps > 1 ? 1 : 0));
    const big = (k: string, v: string, unit: string, sub = "") =>
      `<div class="bigstat"><div class="k">${k}</div><div class="v">${v}<small>${unit}</small></div>${sub ? `<div class="delta same">${sub}</div>` : ""}</div>`;
    const t = fmtTime(r.totalTime_s);
    const socPct = r.socEnd * 100;
    this.root.querySelector(".big4")!.innerHTML = [
      big(`${course.laps}周のタイム`, t.replace(" s", ""), t.endsWith(" s") ? "秒" : "", `平均 ${r.avgSpeed_kmh.toFixed(0)} km/h`),
      big(course.laps > 1 ? "ベストラップ" : "ラップ", fmtTime(best).replace(" s", ""), fmtTime(best).endsWith(" s") ? "秒" : "", `1周 ${r.lapLength_m.toFixed(0)} m`),
      big("終了時の電池残量", r.depletedLap != null ? "0" : socPct.toFixed(0), "%", `使用 ${(r.energy_Wh / 1000).toFixed(2)} kWh`),
      big("走れる周回数", Number.isFinite(r.lapsPossible) ? r.lapsPossible.toFixed(r.lapsPossible < 10 ? 1 : 0) : "∞", "周", `容量 ${(capWh / 1000).toFixed(2)} kWh`),
    ].join("");

    const h = this.root.querySelector<HTMLElement>(".lap-hint")!;
    const share = r.limitShare;
    const tail = `走行時間のうち 加速 ${(share.drive * 100).toFixed(0)}%・コーナー ${(share.corner * 100).toFixed(0)}%・ブレーキ ${(share.brake * 100).toFixed(0)}%。最高 ${r.maxSpeed_kmh.toFixed(0)} km/h。`;
    if (r.depletedLap != null) {
      const need = (r.energyPerLap_Wh * course.laps) / 1000;
      h.className = "hint error lap-hint";
      h.innerHTML = `<span class="ic" aria-hidden="true">✕</span><span><b>電池が ${r.depletedLap} 周目で切れる。</b>${course.laps} 周走るには約 ${need.toFixed(2)} kWh 要る（今は ${(capWh / 1000).toFixed(2)} kWh）。<br><span class="muted">${tail}</span></span>`;
    } else if (r.socEnd < 0.2) {
      h.className = "hint warn lap-hint";
      h.innerHTML = `<span class="ic" aria-hidden="true">!</span><span><b>走り切れるが、残量は ${socPct.toFixed(0)}% しか残らない。</b>電池を傷めないよう、実際は 10〜20% 残して止めるのが目安。<br><span class="muted">${tail}</span></span>`;
    } else {
      h.className = "hint lap-hint";
      h.innerHTML = `<span class="ic" aria-hidden="true">i</span><span>終了時の残量は <b>${socPct.toFixed(0)}%</b>。この走り方なら約 ${Number.isFinite(r.lapsPossible) ? r.lapsPossible.toFixed(0) : "∞"} 周（${Number.isFinite(r.lapsPossible) ? ((r.lapsPossible * r.lapLength_m) / 1000).toFixed(1) : "∞"} km）で使い切る。<br><span class="muted">${tail}</span></span>`;
    }
  }

  /** 連続定格（熱）との比較。周回全体の実効値で見る */
  private renderThermal(r: LapResult): void {
    const rows = r.thermal
      .map(
        (x) =>
          `<tr><th>${x.label}</th><td>${x.rms_A.toFixed(0)} A</td><td>${x.rating_A == null ? "データなし" : `${x.rating_A.toFixed(0)} A`}</td><td class="${x.ok == null ? "" : x.ok ? "ok-t" : "ng-t"}">${x.ok == null ? "判定できない" : x.ok ? "✓ 持つ" : "✕ 熱で持たない"}</td></tr>`,
      )
      .join("");
    const bad = r.thermal.filter((x) => x.ok === false).map((x) => x.label.replace(/（.*）/, ""));
    this.root.querySelector(".lap-thermal")!.innerHTML = `<table class="cmp"><thead><tr><th>連続定格（熱）</th><th>実効値</th><th>連続定格</th><th>判定</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="note">${bad.length ? `<b class="ng-t">${bad.join("・")}は、この走り方を続けると連続定格を超える（過熱して保護がかかるか、壊れる）。</b>減速比・出力の制限・部品を見直すこと。` : "実効値（RMS）は周回全体の平均的な発熱の目安。短い区間の山はピーク値の範囲で扱う。"}データなしの部品は、カタログの連続定格を部品データに足すと判定できる。</p>`;
  }

  private renderCharts(r: LapResult): void {
    const km = r.samples[r.samples.length - 1].s > 3000;
    const X = (s: number) => (km ? s / 1000 : s);
    const xTitle = km ? "距離 [km]" : "距離 [m]";
    const S = thin(r.samples, 1500);
    for (const c of [this.speedChart!, this.socChart!]) {
      const sc = c.options.scales!.x as { title: { text: string }; min: number; max: number };
      sc.title.text = xTitle;
      sc.min = 0;
      sc.max = X(r.samples[r.samples.length - 1].s);
      c.options.plugins!.tooltip!.callbacks!.title = (items) => (items.length ? `${items[0].parsed.x?.toFixed(km ? 2 : 0)} ${km ? "km" : "m"}` : "");
      c.options.plugins!.legend!.display = false;
    }
    this.speedChart!.data.datasets = [line("車速", S.map((s) => ({ x: X(s.s), y: s.v * 3.6 })), SERIES[0], { borderWidth: 1.5 })];
    this.socChart!.data.datasets = [line("電池残量", S.map((s) => ({ x: X(s.s), y: s.soc * 100 })), SERIES[0])];
    const ys = this.socChart!.options.scales!.y as { min?: number; max?: number; beginAtZero: boolean };
    ys.max = 100;
    ys.min = Math.min(0, Math.floor(r.socEnd * 10) * 10);
    this.speedChart!.update("none");
    this.socChart!.update("none");
  }

  private renderLapTable(r: LapResult, cfg: SimConfig): void {
    const capWh = cfg.battery.capacity_Ah * cfg.battery.openCircuitVoltage_V;
    let used = 0;
    const rows = r.lapTimes_s
      .map((t, i) => {
        const end = r.samples.filter((s) => s.lap === i + 1).pop();
        const e = (end?.energy_Wh ?? 0) - used;
        used = end?.energy_Wh ?? used;
        const soc = end ? end.soc * 100 : NaN;
        return `<tr${soc < 0 ? ' class="dead"' : ""}><th>${i + 1}</th><td>${fmtTime(t)}</td><td>${e.toFixed(0)} Wh</td><td>${soc < 0 ? "使い切り" : `${soc.toFixed(0)}%`}</td></tr>`;
      })
      .join("");
    this.root.querySelector(".lap-table")!.innerHTML = `<thead><tr><th>周</th><th>タイム</th><th>消費電力量</th><th>周の終わりの残量</th></tr></thead><tbody>${rows}</tbody>`;
    void capWh;
  }

  private drawMap(r: LapResult, cfg: SimConfig): void {
    const course = this.course;
    const raw = coursePath(course, 4);
    const W = 400;
    const H = 260;
    const pad = 22;
    const xs = raw.map((p) => p.x);
    const ys = raw.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const k = Math.min((W - 2 * pad) / Math.max(1, maxX - minX), (H - 2 * pad) / Math.max(1, maxY - minY));
    const ox = (W - (maxX - minX) * k) / 2;
    const oy = (H - (maxY - minY) * k) / 2;
    const sx = (x: number) => ox + (x - minX) * k;
    const sy = (y: number) => H - (oy + (y - minY) * k);
    const cum = [0];
    for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1] + Math.hypot(raw[i].x - raw[i - 1].x, raw[i].y - raw[i - 1].y));
    const len = cum[cum.length - 1] || 1;
    this.map = { pts: raw, cum, len, sx, sy };

    // 最後の周の車速で色を付ける
    const lapLen = r.lapLength_m;
    const lastLap = r.samples.filter((s) => s.lap === course.laps);
    const offset = (course.laps - 1) * lapLen;
    const vAt = (sLap: number) => {
      let lo = 0;
      let hi = lastLap.length - 1;
      const target = sLap + offset;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (lastLap[mid].s <= target) lo = mid;
        else hi = mid;
      }
      return lastLap[lo]?.v ?? 0;
    };
    const vMin = Math.min(...lastLap.map((s) => s.v));
    const vMax = Math.max(...lastLap.map((s) => s.v));
    let segs = "";
    for (let i = 1; i < raw.length; i++) {
      const sMid = (((cum[i - 1] + cum[i]) / 2) / len) * lapLen;
      const f = vMax > vMin ? (vAt(sMid) - vMin) / (vMax - vMin) : 1;
      segs += `<line x1="${sx(raw[i - 1].x).toFixed(1)}" y1="${sy(raw[i - 1].y).toFixed(1)}" x2="${sx(raw[i].x).toFixed(1)}" y2="${sy(raw[i].y).toFixed(1)}" stroke="${speedColor(f)}" stroke-width="5" stroke-linecap="round"/>`;
    }
    const poly = raw.map((p) => `${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(" ");
    const last = raw[raw.length - 1];
    const gap = Math.hypot(last.x - raw[0].x, last.y - raw[0].y);
    const gapLine = gap > 1 ? `<line x1="${sx(last.x)}" y1="${sy(last.y)}" x2="${sx(raw[0].x)}" y2="${sy(raw[0].y)}" stroke="${INK.secondary}" stroke-width="1.5" stroke-dasharray="4 4"/>` : "";
    // スタートライン（進行方向に垂直）
    const dx = raw[1].x - raw[0].x;
    const dy = raw[1].y - raw[0].y;
    const dl = Math.hypot(dx, dy) || 1;
    const nx = (-dy / dl) * 9;
    const ny = (dx / dl) * 9;
    const start = `<line x1="${(sx(raw[0].x + nx / k)).toFixed(1)}" y1="${(sy(raw[0].y + ny / k)).toFixed(1)}" x2="${(sx(raw[0].x - nx / k)).toFixed(1)}" y2="${(sy(raw[0].y - ny / k)).toFixed(1)}" stroke="${INK.primary}" stroke-width="3"/>`;
    // 区間の番号
    let labels = "";
    course.segments.forEach((seg, i) => {
      const p = raw.filter((q) => q.seg === i);
      const m = p[Math.floor(p.length / 2)] ?? raw[0];
      const corner = seg.kind === "corner";
      labels += `<g class="seg-label"><circle cx="${sx(m.x).toFixed(1)}" cy="${sy(m.y).toFixed(1)}" r="7.5"/><text x="${sx(m.x).toFixed(1)}" y="${(sy(m.y) + 3.2).toFixed(1)}">${i + 1}</text>${corner ? `<title>区間${i + 1}：R${(seg as Extract<Segment, { kind: "corner" }>).radius_m} m、上限 ${(cornerSpeed(cfg, (seg as Extract<Segment, { kind: "corner" }>).radius_m) * 3.6).toFixed(0)} km/h</title>` : `<title>区間${i + 1}：直線 ${segmentLength(seg).toFixed(0)} m</title>`}</g>`;
    });
    this.root.querySelector(".course-map")!.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="コースを上から見た図。色は最後の周の車速">
      <polyline points="${poly}" fill="none" class="asphalt" stroke-width="14" stroke-linejoin="round" stroke-linecap="round"/>
      ${segs}${gapLine}${start}${labels}
      <circle class="lap-car" r="6" cx="${sx(raw[0].x)}" cy="${sy(raw[0].y)}"/>
    </svg>`;
    const grad = Array.from({ length: 7 }, (_, i) => speedColor(i / 6)).join(",");
    this.root.querySelector(".map-legend")!.innerHTML = `<span>${(vMin * 3.6).toFixed(0)} km/h</span><i style="background:linear-gradient(90deg,${grad})"></i><span>${(vMax * 3.6).toFixed(0)} km/h</span><span>（線の色＝${course.laps > 1 ? "最後の周の" : ""}車速、丸数字＝区間）</span>`;
  }

  private drawCursor(): void {
    const r = this.result;
    if (!r || !this.map) return;
    const s = sampleAtTime(r.samples, this.play.t);
    const sLap = s.s - (Math.min(s.lap, this.course.laps) - 1) * r.lapLength_m;
    const target = (sLap / r.lapLength_m) * this.map.len;
    const { pts, cum, sx, sy } = this.map;
    let i = 1;
    while (i < cum.length - 1 && cum[i] < target) i++;
    const f = (target - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
    const x = pts[i - 1].x + (pts[i].x - pts[i - 1].x) * f;
    const y = pts[i - 1].y + (pts[i].y - pts[i - 1].y) * f;
    const car = this.root.querySelector(".lap-car");
    car?.setAttribute("cx", sx(x).toFixed(1));
    car?.setAttribute("cy", sy(y).toFixed(1));
    this.root.querySelector(".lap-clock")!.textContent = `${fmtTime(this.play.t)}　${s.lap}周目　${(s.v * 3.6).toFixed(0)} km/h　残量 ${Math.max(0, s.soc * 100).toFixed(0)}%`;
    this.root.querySelector<HTMLInputElement>(".lap-scrub")!.value = String(r.totalTime_s > 0 ? Math.round((this.play.t / r.totalTime_s) * 1000) : 0);
    this.root.querySelector(".lap-play")!.textContent = this.play.playing ? "❚❚ 一時停止" : "▶ 走らせる";
    // グラフの縦線
    const km = r.samples[r.samples.length - 1].s > 3000;
    for (const c of [this.speedChart, this.socChart]) {
      if (!c) continue;
      (c.options.plugins as { cursor: { x: number } }).cursor.x = km ? s.s / 1000 : s.s;
      c.draw();
    }
  }

  private tick(now: number): void {
    if (!this.play.playing || !this.result) return;
    const dt = Math.min(0.1, (now - this.play.last) / 1000);
    this.play.last = now;
    this.play.t += dt * this.play.rate;
    if (this.play.t >= this.result.totalTime_s) {
      this.play.t = this.result.totalTime_s;
      this.play.playing = false;
    }
    this.drawCursor();
    if (this.play.playing) requestAnimationFrame((n) => this.tick(n));
  }

  stop(): void {
    this.play.playing = false;
  }
}

// ゲート1の画面（詳細画面）：実測 CSV を何本か読み込み、計算と比べて合否を出す。合わなければ値を合わせ込む。
import { DEFAULT_CRITERIA, FIT_INFO, fitParams, judge, type Criteria, type FitKey } from "../sim/gate1";
import { medianInterval, parseMeasuredCsv, trimToRun, type MeasuredData } from "../sim/measured";
import type { SimConfig, SimResult } from "../sim/types";
import { esc } from "./html";

export interface Gate1Deps {
  getConfig(): SimConfig;
  /** 表示する実測（グラフの点と走行画面の「実測」車）が変わったとき */
  onShownChange(m: MeasuredData | null): void;
  /** 合わせ込んだ値を構成に反映する */
  applyFit(p: Partial<Record<FitKey, number>>): void;
}

interface Run {
  raw: MeasuredData;
  use: boolean;
}

const KEY_CRIT = "ev-sim-gate1-criteria";

/** 保存した合格基準を読む。壊れている値や項目は初期値にする */
function loadCriteria(): Criteria {
  const c = { ...DEFAULT_CRITERIA };
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY_CRIT) ?? "{}");
    for (const k of Object.keys(c) as (keyof Criteria)[]) {
      const v = (saved as Partial<Record<keyof Criteria, unknown>> | null)?.[k];
      if (typeof v === "number" && v > 0) c[k] = v;
    }
  } catch {
    /* JSON として読めなければ初期値のまま */
  }
  return c;
}

export class Gate1View {
  private runs: Run[] = [];
  private shown = 0;
  private criteria = loadCriteria();
  private fitKeys = new Set<FitKey>(["tireFriction", "rollingResistance", "effScale"]);
  private fitResult: { params: Record<FitKey, number>; before: number; after: number; keys: FitKey[] } | null = null;
  private fitting = false;
  private lastResult: SimResult | null = null;

  constructor(
    private root: HTMLElement,
    private deps: Gate1Deps,
  ) {
    this.render();
  }

  /** 指定距離にそろえた実測（使う印の付いたもの） */
  private trimmed(): MeasuredData[] {
    if (!this.runs.length) return [];
    const D = this.deps.getConfig().settings.distance_m;
    return this.runs.filter((r) => r.use).map((r) => trimToRun(r.raw, D));
  }

  shownRun(): MeasuredData | null {
    const r = this.runs[this.shown];
    return r ? trimToRun(r.raw, this.deps.getConfig().settings.distance_m) : null;
  }

  render(): void {
    const c = this.criteria;
    this.root.innerHTML = `
      <div class="cmp-head">
        <h2>ゲート1：実機との答え合わせ</h2>
        <div class="btns">
          <label class="file">実測CSVを読み込む（複数可）<input class="g1-file" type="file" accept=".csv,.txt,.tsv" multiple /></label>
          <button class="g1-export">計算結果をCSVで保存</button>
        </div>
      </div>
      <p class="muted small">読める形：<code>time_s, speed_kmh, batt_current_A, distance_m</code>（列は一部だけでよい）、スマホアプリ phyphox の GPS 書き出し、動画で数えた「距離と通過時刻」。走り出した瞬間を自動で 0 秒にそろえる。手順は docs/ゲート1_実機検証の手順.md。</p>
      <div class="g1-runs"></div>
      <div class="g1-criteria">
        <span class="lc-k">合格の基準</span>
        <label>タイムの差 ±<input data-c="time_pct" type="number" step="0.5" min="0.5" value="${c.time_pct}"/> %</label>
        <label>車速の RMS 差 <input data-c="speedRmse_kmh" type="number" step="0.5" min="0.1" value="${c.speedRmse_kmh}"/> km/h 以下</label>
        <label>ピーク電流の差 ±<input data-c="peakCurrent_pct" type="number" step="1" min="1" value="${c.peakCurrent_pct}"/> %</label>
      </div>
      <div class="g1-result"></div>
      <div class="g1-fit"></div>`;
    this.root.querySelector<HTMLInputElement>(".g1-file")!.addEventListener("change", async (e) => {
      const input = e.target as HTMLInputElement;
      const errs: string[] = [];
      for (const f of Array.from(input.files ?? [])) {
        try {
          const m = parseMeasuredCsv(await f.text());
          m.name = f.name;
          this.runs.push({ raw: m, use: true });
        } catch (err) {
          errs.push(`${f.name}：${(err as Error).message}`);
        }
      }
      input.value = "";
      if (this.runs.length && this.shown >= this.runs.length) this.shown = 0;
      this.fitResult = null;
      this.deps.onShownChange(this.shownRun());
      this.update(this.lastResult, errs);
    });
    this.root.querySelectorAll<HTMLInputElement>("[data-c]").forEach((inp) =>
      inp.addEventListener("input", () => {
        const v = Number(inp.value);
        if (!(v > 0)) return;
        (this.criteria as unknown as Record<string, number>)[inp.dataset.c!] = v;
        localStorage.setItem(KEY_CRIT, JSON.stringify(this.criteria));
        this.update(this.lastResult);
      }),
    );
    this.root.querySelector(".g1-export")!.addEventListener("click", () => this.root.dispatchEvent(new CustomEvent("export-csv", { bubbles: true })));
    this.update(this.lastResult);
  }

  update(result: SimResult | null, loadErrors: string[] = []): void {
    this.lastResult = result;
    this.renderRuns(loadErrors);
    this.renderResult();
    this.renderFit();
  }

  private renderRuns(loadErrors: string[]): void {
    const box = this.root.querySelector<HTMLElement>(".g1-runs")!;
    if (!this.runs.length) {
      box.innerHTML = `<p class="muted">まだ実測が無い。実車が完成したら、測った CSV を読み込むとここに並ぶ（それまでの計算はカタログ値と仮定に基づく見込み）。${loadErrors.map((e) => `<br><span class="err">${esc(e)}</span>`).join("")}</p>`;
      return;
    }
    const D = this.deps.getConfig().settings.distance_m;
    box.innerHTML = `<table class="cmp g1-table"><thead><tr><th>使う</th><th>グラフ</th><th>ファイル</th><th>列</th><th>間隔</th><th>${D} m</th><th></th></tr></thead><tbody>${this.runs
      .map((r, i) => {
        const m = trimToRun(r.raw, D);
        const dt = medianInterval(r.raw);
        // 動画の区間タイム（距離と時刻だけ）は間隔が粗くて当然なので、車速の記録だけ見る
        const coarse = dt > 0.25 && r.raw.v ? ` <span class="warn-t" title="加速の数秒を追うには粗い。GPS なら 5 Hz 以上、または動画で区間タイムを測る">粗い</span>` : "";
        const t = m.x ? m.x.findIndex((x) => x >= D) : -1;
        return `<tr><td><input type="checkbox" data-use="${i}" ${r.use ? "checked" : ""} aria-label="${esc(r.raw.name ?? "")}を判定に使う"/></td><td><input type="radio" name="g1-shown" data-show="${i}" ${i === this.shown ? "checked" : ""} aria-label="${esc(r.raw.name ?? "")}をグラフに出す"/></td><td>${esc(r.raw.name ?? `${i + 1}本目`)}</td><td class="small">${esc(r.raw.columns.join("、"))}</td><td>${dt ? `${dt.toFixed(2)} s` : "—"}${coarse}</td><td>${t >= 0 ? "届いた" : "届かず"}</td><td><button data-del="${i}" aria-label="消す">×</button></td></tr>`;
      })
      .join("")}</tbody></table>${loadErrors.map((e) => `<p class="err small">${esc(e)}</p>`).join("")}`;
    box.querySelectorAll<HTMLInputElement>("[data-use]").forEach((cb) =>
      cb.addEventListener("change", () => {
        this.runs[Number(cb.dataset.use)].use = cb.checked;
        this.fitResult = null;
        this.renderResult();
        this.renderFit();
      }),
    );
    box.querySelectorAll<HTMLInputElement>("[data-show]").forEach((rb) =>
      rb.addEventListener("change", () => {
        this.shown = Number(rb.dataset.show);
        this.deps.onShownChange(this.shownRun());
      }),
    );
    box.querySelectorAll<HTMLButtonElement>("[data-del]").forEach((b) =>
      b.addEventListener("click", () => {
        const i = Number(b.dataset.del);
        this.runs.splice(i, 1);
        if (this.shown >= this.runs.length) this.shown = Math.max(0, this.runs.length - 1);
        this.fitResult = null;
        this.deps.onShownChange(this.shownRun());
        this.update(this.lastResult);
      }),
    );
  }

  private renderResult(): void {
    const box = this.root.querySelector<HTMLElement>(".g1-result")!;
    const r = this.lastResult;
    if (!r) {
      box.innerHTML = "";
      return;
    }
    const runs = this.trimmed();
    if (!runs.length) {
      box.innerHTML = "";
      return;
    }
    const D = this.deps.getConfig().settings.distance_m;
    const j = judge(r, runs, D, this.criteria);
    const head =
      j.verdict === "pass"
        ? `<div class="g1-verdict pass"><b>✓ 合格</b>　判定できた項目はすべて基準に入っている。</div>`
        : j.verdict === "fail"
          ? `<div class="g1-verdict fail"><b>✕ 不合格</b>　基準を外れた項目がある。下の「値を合わせる」で原因の当たりを付けられる。</div>`
          : `<div class="g1-verdict none"><b>？ 判定できない</b>　タイム（距離）・車速・電流のどれかが要る。</div>`;
    const items = j.items
      .map((i) => `<tr><th>${i.label}</th><td>${i.value}</td><td>${i.limit}</td><td class="${i.pass == null ? "" : i.pass ? "ok-t" : "ng-t"}">${i.pass == null ? "—" : i.pass ? "✓ 合格" : "✕ 外れ"}</td></tr>`)
      .join("");
    // 区間タイム（実測は使う全本の平均）
    const splitRows = j.runs[0].cmp.splits
      .map(([d, , sim], k) => {
        const ms = j.runs.map((x) => x.cmp.splits[k][1]).filter((x): x is number => x != null);
        const m = ms.length ? ms.reduce((a, b) => a + b, 0) / ms.length : null;
        const diff = m != null && sim != null ? sim - m : null;
        return `<td><b>${d} m</b><br>${m != null ? m.toFixed(2) : "—"}<br>${sim != null ? sim.toFixed(2) : "—"}<br><span class="${diff == null ? "" : Math.abs(diff / (m || 1)) * 100 <= this.criteria.time_pct ? "ok-t" : "ng-t"}">${diff == null ? "—" : `${diff >= 0 ? "+" : ""}${diff.toFixed(2)}`}</span></td>`;
      })
      .join("");
    box.innerHTML = `${head}<table class="cmp g1-items"><thead><tr><th>項目</th><th>値</th><th>基準</th><th>判定</th></tr></thead><tbody>${items}</tbody></table>
      <div class="g1-splits"><table class="cmp"><tbody><tr><th class="small">区間<br>実測 [s]<br>計算 [s]<br>差</th>${splitRows}</tr></tbody></table></div>
      ${j.notes.map((n) => `<p class="note">${n}</p>`).join("")}`;
  }

  private renderFit(): void {
    const box = this.root.querySelector<HTMLElement>(".g1-fit")!;
    if (!this.lastResult) {
      box.innerHTML = "";
      return;
    }
    const runs = this.trimmed();
    if (!runs.length) {
      box.innerHTML = "";
      return;
    }
    const cfg = this.deps.getConfig();
    const cur: Record<FitKey, string> = {
      tireFriction: cfg.vehicle.tireFriction.toFixed(2),
      rollingResistance: cfg.vehicle.rollingResistance.toFixed(3),
      dragScale: `Cd ${cfg.vehicle.dragCoefficient.toFixed(2)}`,
      effScale: `効率 ${cfg.motor.efficiency.toFixed(2)}`,
      resistanceScale: `${(cfg.battery.internalResistance_ohm * 1000).toFixed(1)} mΩ`,
      dischargeScale: `${cfg.battery.maxDischargeCurrent_A.toFixed(0)} A`,
    };
    const fr = this.fitResult;
    const fmtVal = (k: FitKey, v: number) => {
      if (k === "tireFriction") return v.toFixed(2);
      if (k === "rollingResistance") return v.toFixed(3);
      if (k === "dragScale") return `Cd ${(cfg.vehicle.dragCoefficient * v).toFixed(2)}（×${v.toFixed(2)}）`;
      if (k === "effScale") return `効率 ${Math.min(0.99, cfg.motor.efficiency * v).toFixed(2)}（×${v.toFixed(2)}）`;
      if (k === "dischargeScale") return `${(cfg.battery.maxDischargeCurrent_A * v).toFixed(0)} A（×${v.toFixed(2)}）`;
      return `${(cfg.battery.internalResistance_ohm * v * 1000).toFixed(1)} mΩ（×${v.toFixed(2)}）`;
    };
    box.innerHTML = `
      <h3>値を合わせる（原因の当たり付け）</h3>
      <p class="muted small">選んだ値を、決められた範囲の中で動かして、実測とのずれが一番小さくなる所を探す。ずれの大部分が1つの値で消えるなら、そこが怪しい。ただし合わせた値が範囲の端に張り付くときは、モデルが表していない原因（タイヤの滑り、ブレーキの引きずり、制御の電流制限など）を疑う。</p>
      <div class="g1-keys">${(Object.keys(FIT_INFO) as FitKey[])
        .map((k) => `<label title="${FIT_INFO[k].hint}"><input type="checkbox" data-k="${k}" ${this.fitKeys.has(k) ? "checked" : ""}/> ${FIT_INFO[k].label} <span class="muted small">（今 ${cur[k]}）</span></label>`)
        .join("")}</div>
      <div class="btns"><button class="primary g1-run" ${this.fitting ? "disabled" : ""}>${this.fitting ? "探している…" : "合うように値を探す"}</button><span class="g1-prog muted small"></span></div>
      ${
        fr
          ? `<table class="cmp g1-fitres"><thead><tr><th>値</th><th>今</th><th>合わせた値</th></tr></thead><tbody>${fr.keys
              .map((k) => {
                const edge = Math.abs(fr.params[k] - FIT_INFO[k].lo) < (FIT_INFO[k].hi - FIT_INFO[k].lo) * 0.02 || Math.abs(fr.params[k] - FIT_INFO[k].hi) < (FIT_INFO[k].hi - FIT_INFO[k].lo) * 0.02;
                return `<tr><th>${FIT_INFO[k].label}</th><td>${cur[k]}</td><td>${fmtVal(k, fr.params[k])}${edge ? ' <span class="warn-t">範囲の端</span>' : ""}</td></tr>`;
              })
              .join("")}</tbody></table>
             <p class="small">ずれ（基準で割った値の二乗平均。1 以下なら全項目がおおむね基準内）：<b>${fr.before.toFixed(2)} → ${fr.after.toFixed(2)}</b></p>
             <div class="btns"><button class="g1-apply">この値を構成に反映する</button><span class="muted small">反映すると詳細画面の値が書き換わる。元に戻すにはプリセットを選び直す。</span></div>`
          : ""
      }`;
    box.querySelectorAll<HTMLInputElement>("[data-k]").forEach((cb) =>
      cb.addEventListener("change", () => {
        if (cb.checked) this.fitKeys.add(cb.dataset.k as FitKey);
        else this.fitKeys.delete(cb.dataset.k as FitKey);
      }),
    );
    box.querySelector(".g1-run")?.addEventListener("click", async () => {
      const keys = [...this.fitKeys];
      if (!keys.length || this.fitting) return;
      this.fitting = true;
      this.renderFit();
      const prog = this.root.querySelector(".g1-prog");
      const r = await fitParams(cfg, this.trimmed(), cfg.settings.distance_m, this.criteria, keys, (n, best) => {
        if (prog) prog.textContent = `${n} 回計算・ずれ ${best.toFixed(2)}`;
      });
      this.fitting = false;
      this.fitResult = { ...r, keys };
      this.renderFit();
    });
    box.querySelector(".g1-apply")?.addEventListener("click", () => {
      if (!fr) return;
      const p = Object.fromEntries(fr.keys.map((k) => [k, fr.params[k]])) as Partial<Record<FitKey, number>>;
      this.fitResult = null;
      this.deps.applyFit(p);
    });
  }
}

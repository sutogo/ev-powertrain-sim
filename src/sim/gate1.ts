// ゲート1（実機検証）：複数回の実測と計算を比べて合否を出す。合わないときは、どの値をどれだけ変えれば合うかを探す。
import { compare, type Comparison, type MeasuredData } from "./measured";
import { simulate } from "./simulate";
import type { SimConfig, SimResult } from "./types";

/** 合格の基準（企画書では未定。初期値は「部品の組み合わせの差を見る」目的に足りる目安として置いた） */
export interface Criteria {
  /** 指定距離タイムの差 [%] */
  time_pct: number;
  /** 車速の RMS 差 [km/h] */
  speedRmse_kmh: number;
  /** ピーク電池電流の差 [%] */
  peakCurrent_pct: number;
}
export const DEFAULT_CRITERIA: Criteria = { time_pct: 5, speedRmse_kmh: 2, peakCurrent_pct: 10 };

export interface JudgeItem {
  label: string;
  value: string;
  limit: string;
  /** null は判定できない（データが無い） */
  pass: boolean | null;
}

export interface Gate1Result {
  runs: { name: string; cmp: Comparison }[];
  items: JudgeItem[];
  verdict: "pass" | "fail" | "insufficient";
  notes: string[];
  meanMeasuredTime_s: number | null;
  sdMeasuredTime_s: number | null;
}

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a: number[]) => (a.length > 1 ? Math.sqrt(a.reduce((x, y) => x + (y - mean(a)) ** 2, 0) / (a.length - 1)) : 0);

export function judge(sim: SimResult, runs: MeasuredData[], distance_m: number, c: Criteria): Gate1Result {
  const res = runs.map((m, i) => ({ name: m.name ?? `${i + 1}本目`, cmp: compare(sim, m, distance_m) }));
  const notes: string[] = [];
  const items: JudgeItem[] = [];

  const times = res.map((r) => r.cmp.measuredTimeToDistance_s).filter((x): x is number => x != null);
  let meanT: number | null = null;
  let sdT: number | null = null;
  if (times.length && sim.timeToDistance_s != null) {
    meanT = mean(times);
    sdT = sd(times);
    const err = ((sim.timeToDistance_s - meanT) / meanT) * 100;
    items.push({
      label: `${distance_m} m タイム`,
      value: `実測 ${meanT.toFixed(2)} s${times.length > 1 ? `（±${sdT.toFixed(2)}、${times.length}本）` : ""} ／ 計算 ${sim.timeToDistance_s.toFixed(2)} s ／ 差 ${err >= 0 ? "+" : ""}${err.toFixed(1)}%`,
      limit: `±${c.time_pct}%`,
      pass: Math.abs(err) <= c.time_pct,
    });
    if (times.length > 1 && (sdT / meanT) * 100 > c.time_pct / 2) notes.push(`実測タイムのばらつき（±${((sdT / meanT) * 100).toFixed(1)}%）が基準の半分を超えている。走り方・路面・計測方法をそろえて測り直すと判定の信頼性が上がる。`);
  } else items.push({ label: `${distance_m} m タイム`, value: "距離のデータが無い（または指定距離まで届いていない）", limit: `±${c.time_pct}%`, pass: null });

  const rmse = res.map((r) => r.cmp.speedRmse_kmh).filter((x): x is number => x != null);
  items.push(
    rmse.length
      ? { label: "車速の RMS 差", value: `${mean(rmse).toFixed(2)} km/h（${rmse.length}本の平均）`, limit: `${c.speedRmse_kmh} km/h 以下`, pass: mean(rmse) <= c.speedRmse_kmh }
      : { label: "車速の RMS 差", value: "車速のデータが無い", limit: `${c.speedRmse_kmh} km/h 以下`, pass: null },
  );

  const peaks = res.map((r) => r.cmp.measuredPeakCurrent_A).filter((x): x is number => x != null);
  if (peaks.length) {
    const pm = mean(peaks);
    const err = ((sim.peakBattCurrent_A - pm) / pm) * 100;
    items.push({
      label: "ピーク電池電流",
      value: `実測 ${pm.toFixed(0)} A ／ 計算 ${sim.peakBattCurrent_A.toFixed(0)} A ／ 差 ${err >= 0 ? "+" : ""}${err.toFixed(1)}%`,
      limit: `±${c.peakCurrent_pct}%`,
      pass: Math.abs(err) <= c.peakCurrent_pct,
    });
  } else items.push({ label: "ピーク電池電流", value: "電流のデータが無い", limit: `±${c.peakCurrent_pct}%`, pass: null });

  if (runs.length < 3) notes.push(`実測は ${runs.length} 本。偶然の差を避けるため、同じ条件で3本以上（できれば往復）測るのがよい。`);
  const judged = items.filter((i) => i.pass != null);
  const verdict = judged.length === 0 ? "insufficient" : judged.every((i) => i.pass) ? "pass" : "fail";
  if (items.some((i) => i.pass == null) && judged.length) notes.push("判定できない項目がある。合格にするには、タイム（距離）と電流の両方を測るのが望ましい。");
  return { runs: res, items, verdict, notes, meanMeasuredTime_s: meanT, sdMeasuredTime_s: sdT };
}

// ---------------- パラメータ合わせ ----------------
export type FitKey = "tireFriction" | "rollingResistance" | "dragScale" | "effScale" | "resistanceScale" | "dischargeScale";

export const FIT_INFO: Record<FitKey, { label: string; lo: number; hi: number; hint: string }> = {
  tireFriction: { label: "摩擦係数 μ", lo: 0.3, hi: 2.0, hint: "発進のグリップ。路面・タイヤ温度で変わる" },
  rollingResistance: { label: "転がり抵抗係数", lo: 0.004, hi: 0.06, hint: "タイヤ・ベアリング・ブレーキの引きずり" },
  dragScale: { label: "空気抵抗（Cd の倍率）", lo: 0.3, hi: 3, hint: "高速域の伸び" },
  effScale: { label: "モータ効率の倍率", lo: 0.6, hi: 1.2, hint: "電流に対する力の出方。定数効率モデルのずれ" },
  resistanceScale: { label: "電池の内部抵抗の倍率", lo: 0.3, hi: 5, hint: "電圧降下・出せる電力" },
  dischargeScale: { label: "電池の最大放電電流の倍率", lo: 0.5, hi: 3, hint: "BMS・保護回路が実際に流す上限（カタログの連続値と違うことが多い）" },
};

export function applyFit(cfg: SimConfig, p: Partial<Record<FitKey, number>>): SimConfig {
  const c: SimConfig = JSON.parse(JSON.stringify(cfg));
  if (p.tireFriction != null) c.vehicle.tireFriction = p.tireFriction;
  if (p.rollingResistance != null) c.vehicle.rollingResistance = p.rollingResistance;
  if (p.dragScale != null) c.vehicle.dragCoefficient *= p.dragScale;
  if (p.effScale != null) c.motor.efficiency = Math.min(0.99, c.motor.efficiency * p.effScale);
  if (p.resistanceScale != null) c.battery.internalResistance_ohm *= p.resistanceScale;
  if (p.dischargeScale != null) c.battery.maxDischargeCurrent_A *= p.dischargeScale;
  return c;
}

/** 実測との「ずれ」の大きさ（各項目を基準で割った値の二乗和。小さいほど合っている） */
export function misfit(sim: SimResult, runs: MeasuredData[], distance_m: number, c: Criteria): number {
  let e = 0;
  let n = 0;
  for (const m of runs) {
    const r = compare(sim, m, distance_m);
    if (r.measuredTimeToDistance_s != null) {
      const st = sim.timeToDistance_s ?? sim.samples[sim.samples.length - 1].t * 2;
      e += (((st - r.measuredTimeToDistance_s) / r.measuredTimeToDistance_s) * 100 / c.time_pct) ** 2;
      n++;
    }
    if (r.speedRmse_kmh != null) {
      e += (r.speedRmse_kmh / c.speedRmse_kmh) ** 2;
      n++;
    }
    if (r.measuredPeakCurrent_A != null) {
      e += (((sim.peakBattCurrent_A - r.measuredPeakCurrent_A) / r.measuredPeakCurrent_A) * 100 / c.peakCurrent_pct) ** 2;
      n++;
    }
  }
  return n ? e / n : 0;
}

/**
 * Nelder–Mead 法で、選んだ値を範囲内で動かしてずれを小さくする。
 * 途中で onProgress を呼び、画面が固まらないよう少しずつ進める。
 */
export async function fitParams(
  cfg: SimConfig,
  runs: MeasuredData[],
  distance_m: number,
  c: Criteria,
  keys: FitKey[],
  onProgress?: (k: number, best: number) => void,
  maxEval = 120,
): Promise<{ params: Record<FitKey, number>; before: number; after: number; evals: number }> {
  const start: Record<FitKey, number> = {
    tireFriction: cfg.vehicle.tireFriction,
    rollingResistance: cfg.vehicle.rollingResistance,
    dragScale: 1,
    effScale: 1,
    resistanceScale: 1,
    dischargeScale: 1,
  };
  // 0〜1 に正規化した空間で探す
  const toU = (k: FitKey, v: number) => (v - FIT_INFO[k].lo) / (FIT_INFO[k].hi - FIT_INFO[k].lo);
  const fromU = (k: FitKey, u: number) => FIT_INFO[k].lo + Math.min(1, Math.max(0, u)) * (FIT_INFO[k].hi - FIT_INFO[k].lo);
  const params = (u: number[]) => Object.fromEntries(keys.map((k, i) => [k, fromU(k, u[i])])) as Partial<Record<FitKey, number>>;
  let evals = 0;
  const f = (u: number[]) => {
    evals++;
    return misfit(simulate(applyFit(cfg, params(u))), runs, distance_m, c);
  };
  const before = misfit(simulate(cfg), runs, distance_m, c);
  const n = keys.length;
  const x0 = keys.map((k) => Math.min(1, Math.max(0, toU(k, start[k]))));
  let simplex = [x0, ...keys.map((_, i) => x0.map((v, j) => (j === i ? (v + 0.15 <= 1 ? v + 0.15 : v - 0.15) : v)))];
  let vals = simplex.map(f);
  for (let it = 0; evals < maxEval; it++) {
    const order = vals.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
    simplex = order.map(([, i]) => simplex[i]);
    vals = order.map(([v]) => v);
    if (vals[n] - vals[0] < 1e-6) break;
    const centroid = Array.from({ length: n }, (_, j) => simplex.slice(0, n).reduce((a, p) => a + p[j], 0) / n);
    const at = (t: number) => centroid.map((cj, j) => cj + t * (simplex[n][j] - cj));
    const xr = at(-1);
    const fr = f(xr);
    if (fr < vals[0]) {
      const xe = at(-2);
      const fe = f(xe);
      [simplex[n], vals[n]] = fe < fr ? [xe, fe] : [xr, fr];
    } else if (fr < vals[n - 1]) {
      [simplex[n], vals[n]] = [xr, fr];
    } else {
      const xc = at(0.5);
      const fc = f(xc);
      if (fc < vals[n]) [simplex[n], vals[n]] = [xc, fc];
      else {
        for (let i = 1; i <= n; i++) {
          simplex[i] = simplex[i].map((v, j) => simplex[0][j] + 0.5 * (v - simplex[0][j]));
          vals[i] = f(simplex[i]);
        }
      }
    }
    if (it % 3 === 0) {
      onProgress?.(evals, Math.min(...vals));
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const best = simplex[vals.indexOf(Math.min(...vals))];
  return { params: { ...start, ...params(best) } as Record<FitKey, number>, before, after: Math.min(...vals), evals };
}

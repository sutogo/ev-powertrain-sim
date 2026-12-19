// 簡易ラップ（第2段階）。コースを直線とコーナーの区間列で与え、周回タイムとバッテリ残量の推移を求める。
//
// 方法：距離を ds ごとに区切った「速度の上限」を作り、前進パス（加速）と後退パス（減速）の小さい方を走る。
//  - コーナーの上限速度  v = √(μ·g·R)（横方向のグリップ。空力のダウンフォースは無視）
//  - 前進パス：直線加速と同じ駆動力モデル（モータ・インバータ・電池・グリップの制限込み）で加速する
//  - 後退パス：減速度 μ·g（4輪ブレーキ）でブレーキをかける
//  - 電池：駆動に要る電力を内部抵抗込みで電流に直し、Ah を積算して残量にする。回生は無し、開放電圧は一定
// 旋回中の前後・横のグリップの取り合い（摩擦円）は扱わない。
import { battCurrentForPower, derive, evaluate, resistForce } from "./simulate";
import type { SimConfig } from "./types";

export type Segment =
  | { kind: "straight"; length_m: number }
  /** angle_deg：正で左、負で右に曲がる */
  | { kind: "corner"; radius_m: number; angle_deg: number };

export interface Course {
  id: string;
  name: string;
  segments: Segment[];
  laps: number;
}

export type LapLimit = "drive" | "corner" | "brake";

export interface LapSample {
  /** スタートからの距離 [m] */
  s: number;
  lap: number;
  t: number;
  v: number;
  battCurrent_A: number;
  battPower_kW: number;
  /** 電池の残量（公称容量に対する割合、0〜1。使い切ると負になる） */
  soc: number;
  energy_Wh: number;
  limit: LapLimit;
  /** コース上の区間の番号（0 始まり） */
  seg: number;
}

export interface LapResult {
  samples: LapSample[];
  lapLength_m: number;
  lapTimes_s: number[];
  totalTime_s: number;
  /** 電池から出たエネルギー（内部抵抗の損失込み、開放電圧×Ah）[Wh] */
  energy_Wh: number;
  /** 1周あたりの消費電力量（2周目以降の平均。1周だけならその値）[Wh] */
  energyPerLap_Wh: number;
  socEnd: number;
  /** 電池を使い切る周（使い切らなければ null） */
  depletedLap: number | null;
  /** 容量を使い切るまでに走れる周回数の目安 */
  lapsPossible: number;
  peakBattCurrent_A: number;
  avgSpeed_kmh: number;
  maxSpeed_kmh: number;
  limitShare: Record<LapLimit, number>;
  /** 実効値（RMS）の電流 [A]：熱の目安。モータ相電流はインバータの出力電流と同じ */
  rms: { motor_A: number; battery_A: number };
  /** 連続定格との比較（rating が無い部品は判定しない） */
  thermal: { label: string; rms_A: number; rating_A: number | null; ok: boolean | null }[];
}

export function segmentLength(seg: Segment): number {
  return seg.kind === "straight" ? seg.length_m : (seg.radius_m * Math.abs(seg.angle_deg) * Math.PI) / 180;
}

export function courseLength(c: Course): number {
  return c.segments.reduce((a, s) => a + segmentLength(s), 0);
}

/** コーナーの上限速度 [m/s] */
export function cornerSpeed(cfg: SimConfig, radius_m: number): number {
  return Math.sqrt(cfg.vehicle.tireFriction * cfg.settings.gravity * radius_m);
}

export function simulateLaps(cfg: SimConfig, course: Course, ds = 0.5): LapResult {
  const d = derive(cfg);
  const g = cfg.settings.gravity;
  const m = d.effectiveMass_kg;
  const lapLen = courseLength(course);
  const laps = Math.max(1, Math.round(course.laps));
  const n = Math.max(2, Math.round((lapLen * laps) / ds));
  const step = (lapLen * laps) / n;

  // 各点の区間番号と速度の上限
  const segAt = new Int32Array(n + 1);
  const vCap = new Float64Array(n + 1);
  const starts: number[] = [];
  let acc = 0;
  for (const s of course.segments) {
    starts.push(acc);
    acc += segmentLength(s);
  }
  for (let i = 0; i <= n; i++) {
    const sLap = (i * step) % lapLen;
    let k = starts.length - 1;
    while (k > 0 && starts[k] > sLap + 1e-9) k--;
    segAt[i] = k;
    const seg = course.segments[k];
    vCap[i] = seg && seg.kind === "corner" ? cornerSpeed(cfg, seg.radius_m) : Infinity;
  }

  // 前進パス（加速）
  const vF = new Float64Array(n + 1);
  vF[0] = 0;
  for (let i = 0; i < n; i++) {
    const v = vF[i];
    const st = evaluate(cfg, d, v);
    const a = (st.driveForce_N - resistForce(cfg, d, v)) / m;
    const next = Math.sqrt(Math.max(0, v * v + 2 * a * step));
    vF[i + 1] = Math.min(next, vCap[i + 1]);
  }
  // 後退パス（ブレーキ）
  const brake = cfg.vehicle.tireFriction * g;
  const v = Float64Array.from(vF);
  for (let i = n - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] * v[i + 1] + 2 * brake * step));

  // 時間・電池
  const voc = cfg.battery.openCircuitVoltage_V;
  const R = cfg.battery.internalResistance_ohm;
  const capAh = cfg.battery.capacity_Ah;
  const eta = cfg.vehicle.gearEfficiency * d.elecEfficiency;
  const samples: LapSample[] = [];
  const lapTimes: number[] = [];
  const lapEnergy: number[] = [];
  const share: Record<LapLimit, number> = { drive: 0, corner: 0, brake: 0 };
  let t = 0;
  let ah = 0;
  let wh = 0;
  let lapStartT = 0;
  let lapStartWh = 0;
  let peakI = 0;
  let depleted: number | null = null;
  let vMax = 0;
  let im2 = 0; // ∫ I_motor² dt
  let ib2 = 0; // ∫ I_batt² dt
  const torquePerForce = d.tireRadius_m / (cfg.vehicle.gearRatio * cfg.vehicle.gearEfficiency);
  samples.push({ s: 0, lap: 1, t: 0, v: 0, battCurrent_A: 0, battPower_kW: 0, soc: 1, energy_Wh: 0, limit: "drive", seg: segAt[0] });
  for (let i = 0; i < n; i++) {
    const v0 = v[i];
    const v1 = v[i + 1];
    const dt = v0 + v1 > 1e-9 ? (2 * step) / (v0 + v1) : 0;
    const vm = (v0 + v1) / 2;
    const a = (v1 * v1 - v0 * v0) / (2 * step);
    const F = m * a + resistForce(cfg, d, vm);
    let P = F > 0 ? (F * vm) / eta : 0;
    P = Math.min(P, d.maxBattPower_W);
    const I = P > 0 ? battCurrentForPower(voc, R, P) : 0;
    t += dt;
    ah += (I * dt) / 3600;
    // 電池から出たエネルギー（内部抵抗の損失込み＝開放電圧×電流）。残量（Ah）と同じ物差しにする
    wh += (voc * I * dt) / 3600;
    if (I > peakI) peakI = I;
    const Im = F > 0 ? (F * torquePerForce) / d.kt : 0;
    im2 += Im * Im * dt;
    ib2 += I * I * dt;
    if (v1 > vMax) vMax = v1;
    const limit: LapLimit = v1 < vF[i + 1] - 1e-6 ? "brake" : vF[i + 1] >= vCap[i + 1] - 1e-6 && Number.isFinite(vCap[i + 1]) ? "corner" : "drive";
    share[limit] += dt;
    const s = (i + 1) * step;
    const lap = Math.min(laps, Math.floor((s - 1e-9) / lapLen) + 1);
    const soc = 1 - ah / capAh;
    if (depleted == null && soc < 0) depleted = lap;
    samples.push({ s, lap, t, v: v1, battCurrent_A: I, battPower_kW: P / 1000, soc, energy_Wh: wh, limit, seg: segAt[i + 1] });
    // 周の終わり（周の境目を越えたら記録）
    const done = i === n - 1 ? laps : Math.min(laps, Math.floor(s / lapLen + 1e-9));
    while (lapTimes.length < done) {
      lapTimes.push(t - lapStartT);
      lapEnergy.push(wh - lapStartWh);
      lapStartT = t;
      lapStartWh = wh;
    }
  }
  const perLap = lapEnergy.length > 1 ? lapEnergy.slice(1).reduce((a, b) => a + b, 0) / (lapEnergy.length - 1) : lapEnergy[0] ?? 0;
  const capWh = capAh * voc;
  const total = t || 1;
  const rmsM = Math.sqrt(im2 / total);
  const rmsB = Math.sqrt(ib2 / total);
  const th = (label: string, rms: number, rating: number | undefined) => ({ label, rms_A: rms, rating_A: rating ?? null, ok: rating == null ? null : rms <= rating });
  return {
    rms: { motor_A: rmsM, battery_A: rmsB },
    thermal: [
      th("モータ（相電流）", rmsM, cfg.motor.continuousCurrent_A),
      th("インバータ（出力電流）", rmsM, cfg.inverter.continuousCurrent_A),
      th("電池（放電電流）", rmsB, cfg.battery.maxDischargeCurrent_A),
    ],
    samples,
    lapLength_m: lapLen,
    lapTimes_s: lapTimes,
    totalTime_s: t,
    energy_Wh: wh,
    energyPerLap_Wh: perLap,
    socEnd: 1 - ah / capAh,
    depletedLap: depleted,
    lapsPossible: perLap > 0 ? capWh / perLap : Infinity,
    peakBattCurrent_A: peakI,
    avgSpeed_kmh: ((lapLen * laps) / total) * 3.6,
    maxSpeed_kmh: vMax * 3.6,
    limitShare: { drive: share.drive / total, corner: share.corner / total, brake: share.brake / total },
  };
}

/** コースの形（上から見た線）。区間ごとに点列を返す。x は右、y は上 */
export function coursePath(c: Course, stepDeg = 5): { x: number; y: number; seg: number }[] {
  const pts: { x: number; y: number; seg: number }[] = [{ x: 0, y: 0, seg: 0 }];
  let x = 0;
  let y = 0;
  let h = 0; // 進行方向（ラジアン、0 で右向き）
  c.segments.forEach((s, k) => {
    if (s.kind === "straight") {
      x += Math.cos(h) * s.length_m;
      y += Math.sin(h) * s.length_m;
      pts.push({ x, y, seg: k });
      return;
    }
    const sign = Math.sign(s.angle_deg) || 1;
    const total = (Math.abs(s.angle_deg) * Math.PI) / 180;
    const nStep = Math.max(2, Math.ceil(Math.abs(s.angle_deg) / stepDeg));
    // 旋回中心
    const cx = x - sign * Math.sin(h) * s.radius_m;
    const cy = y + sign * Math.cos(h) * s.radius_m;
    const a0 = Math.atan2(y - cy, x - cx);
    for (let j = 1; j <= nStep; j++) {
      const a = a0 + (sign * total * j) / nStep;
      pts.push({ x: cx + Math.cos(a) * s.radius_m, y: cy + Math.sin(a) * s.radius_m, seg: k });
    }
    h += sign * total;
    x = pts[pts.length - 1].x;
    y = pts[pts.length - 1].y;
  });
  return pts;
}

// 実測データ（CSV）の読み込みと、シミュレーション結果との比較。
//
// CSV の例（1行目は見出し。列の順番は自由。見出しの単位で km/h と m/s を見分ける）:
//   time_s,speed_kmh,batt_current_A,distance_m
//   0.00,0.0,0.0,0.00
//   0.05,0.4,85.2,0.00
// 見出しが無い場合は「時間[s], 車速[km/h], バッテリ電流[A]」の順とみなす。

import { sampleAt } from "./simulate";
import type { SimResult } from "./types";

export interface MeasuredData {
  /** ファイル名など（画面表示用） */
  name?: string;
  t: number[];
  /** 車速 [m/s] */
  v?: number[];
  /** バッテリ電流 [A] */
  battCurrent?: number[];
  /** 走行距離 [m]。無ければ車速を積分して作る */
  x?: number[];
  /** 読み取った列の説明（画面表示用） */
  columns: string[];
}

type ColKind = "t" | "v_kmh" | "v_ms" | "v_mph" | "i" | "x" | "x_km";

function classify(header: string): ColKind | null {
  const h = header.trim().toLowerCase();
  if (h === "t" || /^t[\s_[(]/.test(h) || /^(time|時間|時刻)/.test(h)) return "t";
  if (/(km\/?h|kph)/.test(h) && /(v|speed|速|vel)/.test(h)) return "v_kmh";
  if (/m\/s|mps|_ms\b/.test(h) && /(v|speed|速|vel)/.test(h)) return "v_ms";
  if (/mph/.test(h) && /(v|speed|速|vel)/.test(h)) return "v_mph";
  // phyphox の GPS は "Distance (km)"
  if (/^(x|dist|距離|pos)/.test(h) && /\(km\)|\[km\]|_km\b/.test(h)) return "x_km";
  if (/^(v|speed|速度|車速|vel)/.test(h)) return "v_kmh";
  if (/^(i|current|電流|batt|ibat)/.test(h) || h.includes("current") || h.includes("電流")) return "i";
  if (/^(x|dist|距離|pos)/.test(h)) return "x";
  return null;
}

export function parseMeasuredCsv(text: string): MeasuredData {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  if (lines.length < 2) throw new Error("データが2行未満です");

  // phyphox などは見出しを "…" で囲む
  const split = (l: string) => l.split(/[,\t;]/).map((c) => c.trim().replace(/^"(.*)"$/, "$1"));
  const first = split(lines[0]);
  const hasHeader = first.some((c) => c !== "" && Number.isNaN(Number(c)));

  let kinds: (ColKind | null)[];
  let body: string[];
  if (hasHeader) {
    kinds = first.map(classify);
    body = lines.slice(1);
  } else {
    kinds = ["t", "v_kmh", "i"];
    body = lines;
  }
  const tCol = kinds.indexOf("t");
  if (tCol < 0) throw new Error("時間の列が見つかりません（見出しに time / t / 時間 を含めてください）");

  const cols: Record<ColKind, number[]> = { t: [], v_kmh: [], v_ms: [], v_mph: [], i: [], x: [], x_km: [] };
  for (const l of body) {
    const cells = split(l).map(Number);
    if (Number.isNaN(cells[tCol])) continue;
    kinds.forEach((k, j) => {
      if (k && j < cells.length && !Number.isNaN(cells[j])) cols[k].push(cells[j]);
    });
  }

  const n = cols.t.length;
  const out: MeasuredData = { t: cols.t, columns: ["時間 [s]"] };
  if (cols.v_kmh.length === n) {
    out.v = cols.v_kmh.map((x) => x / 3.6);
    out.columns.push("車速 [km/h]");
  } else if (cols.v_ms.length === n) {
    out.v = cols.v_ms;
    out.columns.push("車速 [m/s]");
  } else if (cols.v_mph.length === n) {
    out.v = cols.v_mph.map((x) => x * 0.44704);
    out.columns.push("車速 [mph]");
  }
  if (cols.i.length === n) {
    out.battCurrent = cols.i;
    out.columns.push("バッテリ電流 [A]");
  }
  if (cols.x.length === n) {
    out.x = cols.x;
    out.columns.push("距離 [m]");
  } else if (cols.x_km.length === n) {
    out.x = cols.x_km.map((x) => x * 1000);
    out.columns.push("距離 [km→m]");
  } else if (out.v) {
    // 台形則で積分
    const x = [0];
    for (let k = 1; k < n; k++) x.push(x[k - 1] + 0.5 * (out.v[k] + out.v[k - 1]) * (out.t[k] - out.t[k - 1]));
    out.x = x;
    out.columns.push("距離（車速を積分）");
  }
  return out;
}

/** 時刻の間隔の中央値 [s]（GPS 1 Hz のような粗いデータを見分ける） */
export function medianInterval(m: MeasuredData): number {
  const d = m.t.slice(1).map((t, k) => t - m.t[k]).filter((x) => x > 0).sort((a, b) => a - b);
  return d.length ? d[Math.floor(d.length / 2)] : 0;
}

/**
 * 走り出した瞬間を 0 秒・0 m にそろえ、指定距離の少し先までで切る。
 * 走り出し：車速があれば 1 km/h を超え始めた所、無ければ距離が増え始めた所、どちらも無ければ電流が 5 A を超えた所。
 */
export function trimToRun(m: MeasuredData, distance_m: number): MeasuredData {
  const n = m.t.length;
  let k0 = 0;
  if (m.v) {
    const k = m.v.findIndex((v) => v > 1 / 3.6);
    if (k > 0) {
      k0 = k - 1;
      while (k0 > 0 && m.v[k0] > 0.05) k0--;
    }
  } else if (m.x) {
    const k = m.x.findIndex((x) => x > m.x![0] + 0.05);
    k0 = Math.max(0, k - 1);
  } else if (m.battCurrent) {
    k0 = Math.max(0, m.battCurrent.findIndex((i) => i > 5) - 1);
  }
  const t0 = m.t[k0];
  const x0 = m.x ? m.x[k0] : 0;
  let k1 = n - 1;
  if (m.x) {
    const kEnd = m.x.findIndex((x, k) => k >= k0 && x - x0 >= distance_m * 1.2);
    if (kEnd > 0) k1 = kEnd;
  }
  const sl = <T,>(a?: T[]) => a?.slice(k0, k1 + 1);
  return {
    ...m,
    t: m.t.slice(k0, k1 + 1).map((t) => t - t0),
    v: sl(m.v),
    battCurrent: sl(m.battCurrent),
    x: m.x ? m.x.slice(k0, k1 + 1).map((x) => x - x0) : undefined,
  };
}

/** 距離 d [m] に届いた時刻（線形補間）。届かなければ null */
export function timeAtDistance(t: number[], x: number[], d: number): number | null {
  if (d <= 0) return 0;
  for (let k = 1; k < x.length; k++) {
    if (x[k] >= d && x[k - 1] < d) return t[k - 1] + ((t[k] - t[k - 1]) * (d - x[k - 1])) / (x[k] - x[k - 1]);
  }
  return null;
}

export interface Comparison {
  speedRmse_kmh: number | null;
  currentRmse_A: number | null;
  measuredTimeToDistance_s: number | null;
  simTimeToDistance_s: number | null;
  /** 実測のピーク電池電流 [A] */
  measuredPeakCurrent_A: number | null;
  simPeakCurrent_A: number;
  /** 指定距離までの区間タイム（5 m か 10 m ごと）：[距離, 実測, 計算] */
  splits: [number, number | null, number | null][];
}

/** 実測とシミュレーションの差。時間軸が重なる範囲で比べる */
export function compare(sim: SimResult, m: MeasuredData, distance_m: number): Comparison {
  const tEnd = sim.samples[sim.samples.length - 1].t;
  let sv = 0;
  let si = 0;
  let nv = 0;
  let ni = 0;
  m.t.forEach((t, k) => {
    if (t > tEnd) return;
    const s = sampleAt(sim.samples, t);
    if (m.v) {
      sv += ((m.v[k] - s.v) * 3.6) ** 2;
      nv++;
    }
    if (m.battCurrent) {
      si += (m.battCurrent[k] - s.battCurrent_A) ** 2;
      ni++;
    }
  });

  const measuredT = m.x ? timeAtDistance(m.t, m.x, distance_m) : null;
  const step = distance_m <= 60 ? 5 : 10;
  const st = sim.samples.map((s) => s.t);
  const sx = sim.samples.map((s) => s.x);
  const splits: [number, number | null, number | null][] = [];
  for (let d = step; d <= distance_m + 1e-9; d += step) splits.push([d, m.x ? timeAtDistance(m.t, m.x, d) : null, timeAtDistance(st, sx, d)]);
  // 実測のピーク電流は、指定距離に届くまで（届かなければ全体）で見る
  const tLim = measuredT ?? Infinity;
  const pk = m.battCurrent ? m.battCurrent.reduce((mx, I, k) => (m.t[k] <= tLim ? Math.max(mx, I) : mx), -Infinity) : null;
  return {
    speedRmse_kmh: nv ? Math.sqrt(sv / nv) : null,
    currentRmse_A: ni ? Math.sqrt(si / ni) : null,
    measuredTimeToDistance_s: measuredT,
    simTimeToDistance_s: sim.timeToDistance_s,
    measuredPeakCurrent_A: pk != null && Number.isFinite(pk) ? pk : null,
    simPeakCurrent_A: sim.peakBattCurrent_A,
    splits,
  };
}

/** シミュレーション結果を CSV にする（MATLAB / Python での比較用） */
export function resultToCsv(sim: SimResult): string {
  const head = [
    "time_s",
    "distance_m",
    "speed_kmh",
    "accel_ms2",
    "motor_rpm",
    "motor_torque_Nm",
    "motor_current_A",
    "drive_force_N",
    "resist_force_N",
    "mech_power_kW",
    "batt_power_kW",
    "batt_current_A",
    "batt_voltage_V",
    "energy_Wh",
    "limit",
  ];
  const rows = sim.samples.map((s) =>
    [
      s.t.toFixed(4),
      s.x.toFixed(4),
      (s.v * 3.6).toFixed(3),
      s.a.toFixed(4),
      s.motorSpeed_rpm.toFixed(1),
      s.motorTorque_Nm.toFixed(3),
      s.motorCurrent_A.toFixed(2),
      s.driveForce_N.toFixed(2),
      s.resistForce_N.toFixed(2),
      s.mechPower_kW.toFixed(4),
      s.battPower_kW.toFixed(4),
      s.battCurrent_A.toFixed(2),
      s.battVoltage_V.toFixed(2),
      s.energy_Wh.toFixed(4),
      s.limit,
    ].join(","),
  );
  return [head.join(","), ...rows].join("\n");
}

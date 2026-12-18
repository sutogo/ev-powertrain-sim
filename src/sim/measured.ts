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

type ColKind = "t" | "v_kmh" | "v_ms" | "i" | "x";

function classify(header: string): ColKind | null {
  const h = header.trim().toLowerCase();
  if (h === "t" || /^t[\s_[(]/.test(h) || /^(time|時間|時刻)/.test(h)) return "t";
  if (/(km\/?h|kph)/.test(h) && /(v|speed|速|vel)/.test(h)) return "v_kmh";
  if (/m\/s|mps|_ms\b/.test(h) && /(v|speed|速|vel)/.test(h)) return "v_ms";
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

  const split = (l: string) => l.split(/[,\t;]/).map((c) => c.trim());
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

  const cols: Record<ColKind, number[]> = { t: [], v_kmh: [], v_ms: [], i: [], x: [] };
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
  }
  if (cols.i.length === n) {
    out.battCurrent = cols.i;
    out.columns.push("バッテリ電流 [A]");
  }
  if (cols.x.length === n) {
    out.x = cols.x;
    out.columns.push("距離 [m]");
  } else if (out.v) {
    // 台形則で積分
    const x = [0];
    for (let k = 1; k < n; k++) x.push(x[k - 1] + 0.5 * (out.v[k] + out.v[k - 1]) * (out.t[k] - out.t[k - 1]));
    out.x = x;
    out.columns.push("距離（車速を積分）");
  }
  return out;
}

export interface Comparison {
  speedRmse_kmh: number | null;
  currentRmse_A: number | null;
  measuredTimeToDistance_s: number | null;
  simTimeToDistance_s: number | null;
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

  let measuredT: number | null = null;
  if (m.x) {
    for (let k = 1; k < m.x.length; k++) {
      if (m.x[k] >= distance_m && m.x[k - 1] < distance_m) {
        measuredT = m.t[k - 1] + ((m.t[k] - m.t[k - 1]) * (distance_m - m.x[k - 1])) / (m.x[k] - m.x[k - 1]);
        break;
      }
    }
  }
  return {
    speedRmse_kmh: nv ? Math.sqrt(sv / nv) : null,
    currentRmse_A: ni ? Math.sqrt(si / ni) : null,
    measuredTimeToDistance_s: measuredT,
    simTimeToDistance_s: sim.timeToDistance_s,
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

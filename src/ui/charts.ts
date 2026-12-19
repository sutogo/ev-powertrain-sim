// グラフ（Chart.js）。どのグラフも縦軸は1本（2軸にしない）。
import {
  Chart,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  ScatterController,
  Tooltip,
  type ChartDataset,
  type Plugin,
} from "chart.js";
import type { MeasuredData } from "../sim/measured";
import { tractionCurve } from "../sim/simulate";
import type { SimConfig, SimResult } from "../sim/types";
import { INK, SERIES } from "./labels";

Chart.register(LineController, ScatterController, LineElement, PointElement, LinearScale, Legend, Tooltip);
Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", "Yu Gothic UI", sans-serif';
Chart.defaults.font.size = 11;
Chart.defaults.color = INK.secondary;

export type Pt = { x: number; y: number };

/** 再生位置の縦線。options.plugins.cursor.x に値を入れて chart.draw() */
const cursorPlugin: Plugin<"line"> = {
  id: "cursor",
  afterDatasetsDraw(chart) {
    const x = (chart.options.plugins as { cursor?: { x?: number | null } }).cursor?.x;
    if (x == null) return;
    const sx = chart.scales.x;
    const area = chart.chartArea;
    const px = sx.getPixelForValue(x);
    if (px < area.left || px > area.right) return;
    const ctx = chart.ctx;
    ctx.save();
    ctx.strokeStyle = INK.primary;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(px, area.top);
    ctx.lineTo(px, area.bottom);
    ctx.stroke();
    ctx.restore();
  },
};

export function makeChart(canvas: HTMLCanvasElement, xTitle: string, yTitle: string): Chart<"line", Pt[]> {
  return new Chart<"line", Pt[]>(canvas, {
    type: "line",
    data: { datasets: [] },
    options: {
      animation: false,
      responsive: true,
      maintainAspectRatio: false,
      parsing: false,
      normalized: true,
      interaction: { mode: "nearest", axis: "x", intersect: false },
      elements: { point: { radius: 0, hoverRadius: 4 }, line: { borderWidth: 2, tension: 0 } },
      scales: {
        x: {
          type: "linear",
          title: { display: true, text: xTitle },
          grid: { color: INK.grid },
          border: { color: INK.axis },
        },
        y: {
          type: "linear",
          beginAtZero: true,
          title: { display: true, text: yTitle },
          grid: { color: INK.grid },
          border: { color: INK.axis },
        },
      },
      plugins: {
        legend: { position: "top", align: "end", labels: { boxWidth: 12, boxHeight: 2, color: INK.secondary } },
        tooltip: {
          callbacks: {
            title: (items) => (items.length ? `${xTitle.split(" ")[0]} ${items[0].parsed.x?.toFixed(2)}` : ""),
            label: (item) => ` ${item.dataset.label}: ${item.parsed.y?.toFixed(1)}`,
          },
        },
        // @ts-expect-error 独自プラグインのオプション
        cursor: { x: null },
      },
    },
    plugins: [cursorPlugin],
  });
}

/** テーマが変わったときに軸・凡例の色を入れ替える */
export function rethemeChart(c: Chart<"line", Pt[]>): void {
  Chart.defaults.color = INK.secondary;
  for (const k of ["x", "y"] as const) {
    const sc = c.options.scales![k] as { grid: { color: string }; border: { color: string } };
    sc.grid.color = INK.grid;
    sc.border.color = INK.axis;
  }
  c.options.plugins!.legend!.labels!.color = INK.secondary;
}

export const line = (label: string, data: Pt[], color: string, extra: Partial<ChartDataset<"line", Pt[]>> = {}) =>
  ({ label, data, borderColor: color, backgroundColor: color, ...extra }) as ChartDataset<"line", Pt[]>;

const measuredDots = (label: string, data: Pt[]) =>
  ({
    label,
    data,
    showLine: false,
    pointRadius: 2.5,
    pointHoverRadius: 5,
    borderColor: INK.primary,
    backgroundColor: INK.primary + "8c",
    borderWidth: 0,
  }) as ChartDataset<"line", Pt[]>;

/** 点が多すぎるときは間引く */
export function thin<T>(arr: T[], max = 1200): T[] {
  if (arr.length <= max) return arr;
  const step = arr.length / max;
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(arr[Math.floor(i * step)]);
  out.push(arr[arr.length - 1]);
  return out;
}

export class ChartSet {
  speed: Chart<"line", Pt[]>;
  current: Chart<"line", Pt[]>;
  power: Chart<"line", Pt[]>;
  voltage: Chart<"line", Pt[]>;
  traction: Chart<"line", Pt[]>;
  torque: Chart<"line", Pt[]>;

  constructor(el: Record<"speed" | "current" | "power" | "voltage" | "traction" | "torque", HTMLCanvasElement>) {
    this.speed = makeChart(el.speed, "時間 [s]", "車速 [km/h]");
    this.current = makeChart(el.current, "時間 [s]", "電流 [A]");
    this.power = makeChart(el.power, "時間 [s]", "電力 [kW]");
    this.voltage = makeChart(el.voltage, "時間 [s]", "バッテリ端子電圧 [V]");
    this.traction = makeChart(el.traction, "車速 [km/h]", "力 [N]");
    this.torque = makeChart(el.torque, "モータ回転数 [rpm]", "モータトルク [Nm]");
    (this.voltage.options.scales!.y as { beginAtZero: boolean }).beginAtZero = false;
    for (const c of [this.speed, this.current, this.power, this.voltage]) c.options.plugins!.tooltip!.callbacks!.title = (items) => (items.length ? `t = ${items[0].parsed.x?.toFixed(2)} s` : "");
  }

  get all() {
    return [this.speed, this.current, this.power, this.voltage, this.traction, this.torque];
  }

  /** テーマが変わったら軸・凡例の色を入れ替える（系列の色は次の update で入る） */
  retheme(): void {
    for (const c of this.all) rethemeChart(c);
  }

  get timeCharts() {
    return [this.speed, this.current, this.power, this.voltage];
  }

  update(cfg: SimConfig, r: SimResult, measured: MeasuredData | null, cmp: { cfg: SimConfig; result: SimResult } | null = null): void {
    const S = thin(r.samples);
    const C = cmp ? thin(cmp.result.samples) : null;
    // 比較用の構成は同じ色の破線（色＝量、線の種類＝構成）
    const dash = (label: string, data: Pt[], color: string) => line(`${label}（比較）`, data, color, { borderDash: [5, 4], borderWidth: 1.6 });
    const tMax = Math.max(r.samples[r.samples.length - 1].t, C ? C[C.length - 1].t : 0);
    const tAxisMax = Math.max(tMax, measured ? Math.min(measured.t[measured.t.length - 1], tMax * 1.5) : 0);
    for (const c of this.timeCharts) {
      c.options.scales!.x!.min = 0;
      c.options.scales!.x!.max = Math.ceil(tAxisMax * 10) / 10;
    }

    // 車速
    const sp: ChartDataset<"line", Pt[]>[] = [line("シミュレーション", S.map((s) => ({ x: s.t, y: s.v * 3.6 })), SERIES[0])];
    if (C) sp.push(dash("シミュレーション", C.map((s) => ({ x: s.t, y: s.v * 3.6 })), SERIES[0]));
    if (measured?.v) sp.push(measuredDots("実測", measured.t.map((t, k) => ({ x: t, y: measured.v![k] * 3.6 }))));
    this.speed.data.datasets = sp;
    this.speed.options.plugins!.legend!.display = sp.length > 1;

    // 電流
    const cur: ChartDataset<"line", Pt[]>[] = [
      line("バッテリ電流", S.map((s) => ({ x: s.t, y: s.battCurrent_A })), SERIES[0]),
      line("モータ相電流（推定）", S.map((s) => ({ x: s.t, y: s.motorCurrent_A })), SERIES[1]),
    ];
    if (C)
      cur.push(
        dash("バッテリ電流", C.map((s) => ({ x: s.t, y: s.battCurrent_A })), SERIES[0]),
        dash("モータ相電流", C.map((s) => ({ x: s.t, y: s.motorCurrent_A })), SERIES[1]),
      );
    if (measured?.battCurrent)
      cur.push(measuredDots("実測バッテリ電流", measured.t.map((t, k) => ({ x: t, y: measured.battCurrent![k] }))));
    this.current.data.datasets = cur;

    // 電力
    this.power.data.datasets = [
      line("バッテリ出力", S.map((s) => ({ x: s.t, y: s.battPower_kW })), SERIES[0]),
      line("モータ機械出力", S.map((s) => ({ x: s.t, y: s.mechPower_kW })), SERIES[1]),
      ...(C
        ? [dash("バッテリ出力", C.map((s) => ({ x: s.t, y: s.battPower_kW })), SERIES[0]), dash("モータ機械出力", C.map((s) => ({ x: s.t, y: s.mechPower_kW })), SERIES[1])]
        : []),
    ];

    // 電圧
    this.voltage.data.datasets = [line("端子電圧", S.map((s) => ({ x: s.t, y: s.battVoltage_V })), SERIES[0])];
    if (C) this.voltage.data.datasets.push(dash("端子電圧", C.map((s) => ({ x: s.t, y: s.battVoltage_V })), SERIES[0]));
    this.voltage.options.plugins!.legend!.display = !!C;

    // 駆動力-車速線図
    const vMax = Math.max(r.topSpeed_kmh * 1.15, r.maxSpeedInRun_kmh * 1.1, cmp ? cmp.result.topSpeed_kmh * 1.15 : 0, 10) / 3.6;
    const tc = tractionCurve(cfg, vMax, 240);
    const grip = tc[0].gripForce_N;
    const curveMax = Math.max(...tc.map((s) => s.curveForce_N));
    this.traction.data.datasets = [
      line("使える駆動力（全制限込み）", tc.map((s) => ({ x: s.v * 3.6, y: s.driveForce_N })), SERIES[0]),
      line("モータ特性のみ", tc.map((s) => ({ x: s.v * 3.6, y: s.curveForce_N })), SERIES[1], { borderDash: [6, 4] }),
      line("グリップ限界", tc.map((s) => ({ x: s.v * 3.6, y: s.gripForce_N })), SERIES[2], { borderDash: [2, 3] }),
      line("走行抵抗", tc.map((s) => ({ x: s.v * 3.6, y: s.resistForce_N })), INK.secondary),
    ];
    if (cmp) {
      const tb = tractionCurve(cmp.cfg, vMax, 240);
      this.traction.data.datasets.push(dash("使える駆動力", tb.map((s) => ({ x: s.v * 3.6, y: s.driveForce_N })), SERIES[0]));
    }
    this.traction.options.scales!.x!.min = 0;
    this.traction.options.scales!.x!.max = Math.ceil(vMax * 3.6);
    this.traction.options.scales!.y!.max = Math.ceil((Math.max(grip, curveMax) * 1.15) / 100) * 100;
    this.traction.options.plugins!.tooltip!.callbacks!.title = (items) => (items.length ? `${items[0].parsed.x?.toFixed(1)} km/h` : "");

    // モータの動作点
    const curve = tc.filter((s) => s.motorSpeed_rpm <= cfg.motor.maxSpeed_rpm * 1.001);
    this.torque.data.datasets = [
      line("最大トルク曲線（その時の電圧）", curve.map((s) => ({ x: s.motorSpeed_rpm, y: (s.curveForce_N * (cfg.vehicle.tireDiameter_mm / 2000)) / (cfg.vehicle.gearRatio * cfg.vehicle.gearEfficiency) })), INK.secondary, { borderDash: [6, 4] }),
      line("この走行の動作点", S.map((s) => ({ x: s.motorSpeed_rpm, y: s.motorTorque_Nm })), SERIES[0]),
    ];
    if (C) this.torque.data.datasets.push(dash("動作点", C.map((s) => ({ x: s.motorSpeed_rpm, y: s.motorTorque_Nm })), SERIES[0]));
    this.torque.options.scales!.x!.min = 0;
    this.torque.options.scales!.x!.max = Math.ceil(Math.max(cfg.motor.maxSpeed_rpm, cmp ? cmp.cfg.motor.maxSpeed_rpm : 0) / 500) * 500;
    this.torque.options.plugins!.tooltip!.callbacks!.title = (items) => (items.length ? `${items[0].parsed.x?.toFixed(0)} rpm` : "");

    for (const c of [...this.timeCharts, this.traction, this.torque]) c.update("none");
  }

  /** 再生位置（時刻・車速・回転数）に合わせて縦線を描き直す */
  setCursor(t: number, v_kmh: number, rpm: number): void {
    for (const c of this.timeCharts) {
      (c.options.plugins as { cursor: { x: number } }).cursor.x = t;
      c.draw();
    }
    (this.traction.options.plugins as { cursor: { x: number } }).cursor.x = v_kmh;
    this.traction.draw();
    (this.torque.options.plugins as { cursor: { x: number } }).cursor.x = rpm;
    this.torque.draw();
  }
}

import { describe, expect, it } from "vitest";
import { DEFAULT_CRITERIA, fitParams, judge } from "./gate1";
import { parseMeasuredCsv, trimToRun, type MeasuredData } from "./measured";
import { simulate } from "./simulate";
import type { SimConfig } from "./types";

const cfg = (mu: number): SimConfig => ({
  motor: { id: "m", name: "m", type: "PMSM", peakTorque_Nm: 60, baseSpeed_rpm: 3000, maxSpeed_rpm: 6000, ratedVoltage_V: 48, maxVoltage_V: 60, peakCurrent_A: 300, efficiency: 0.9, mass_kg: 10 },
  inverter: { id: "i", name: "i", minInputVoltage_V: 0, maxInputVoltage_V: 72, maxCurrent_A: 300, efficiency: 0.95, mass_kg: 2 },
  battery: { id: "b", name: "b", openCircuitVoltage_V: 51.2, minVoltage_V: 40, capacity_Ah: 100, internalResistance_ohm: 0.02, maxDischargeCurrent_A: 400, mass_kg: 30 },
  vehicle: { chassisMass_kg: 75, driverMass_kg: 65, gearRatio: 4, gearEfficiency: 0.95, tireDiameter_mm: 276, rollingResistance: 0.015, dragCoefficient: 0.8, frontalArea_m2: 0.6, tireFriction: mu, drivenAxleLoadFraction: 0.55, inertiaFactor: 1 },
  profile: { id: "p", name: "p", motorCurrentLimit_A: null, torqueLimit_Nm: null, batteryPowerLimit_kW: null, speedLimit_kmh: null },
  settings: { distance_m: 50, dt_s: 0.01, maxTime_s: 60, voltageCorrection: true, airDensity: 1.2, gravity: 9.81 },
});

/** 計算結果をそのまま「実測」にする（前に 2 秒止まっている時間を足す） */
function fake(c: SimConfig, timeScale = 1): MeasuredData {
  const r = simulate(c);
  const pre = [0, 0.5, 1, 1.5];
  return {
    name: "fake",
    t: [...pre, ...r.samples.map((s) => 2 + s.t * timeScale)],
    v: [...pre.map(() => 0), ...r.samples.map((s) => s.v / timeScale)],
    x: [...pre.map(() => 0), ...r.samples.map((s) => s.x)],
    battCurrent: [...pre.map(() => 0), ...r.samples.map((s) => s.battCurrent_A)],
    columns: [],
  };
}

describe("ゲート1：実測の読み込み", () => {
  it("phyphox の GPS 書き出し（Distance (km)）を m に直す", () => {
    const m = parseMeasuredCsv('"Time (s)","Latitude (°)","Speed (m/s)","Distance (km)"\n0,33.1,0,0\n1,33.1,2,0.001\n2,33.1,4,0.004');
    expect(m.x).toEqual([0, 1, 4]);
    expect(m.v).toEqual([0, 2, 4]);
  });

  it("走り出しを 0 秒・0 m にそろえる", () => {
    const m = trimToRun(fake(cfg(0.9)), 50);
    expect(m.t[0]).toBe(0);
    expect(m.x![0]).toBe(0);
    expect(m.v![1]).toBeGreaterThan(0);
  });
});

describe("ゲート1：判定とパラメータ合わせ", () => {
  it("計算と同じデータなら合格、タイムが 10% 遅ければ不合格", () => {
    const c = cfg(0.9);
    const sim = simulate(c);
    const ok = judge(sim, [trimToRun(fake(c), 50)], 50, DEFAULT_CRITERIA);
    expect(ok.verdict).toBe("pass");
    const slow = judge(sim, [trimToRun(fake(c, 1.1), 50)], 50, DEFAULT_CRITERIA);
    expect(slow.verdict).toBe("fail");
  });

  it("μ を 0.6 で作った実測から、μ=0.4 で始めて 0.6 付近を見つける", async () => {
    const truth = cfg(0.6);
    const runs = [trimToRun(fake(truth), 50)];
    const r = await fitParams(cfg(0.4), runs, 50, DEFAULT_CRITERIA, ["tireFriction"], undefined, 60);
    expect(r.after).toBeLessThan(r.before);
    expect(r.params.tireFriction).toBeCloseTo(0.6, 1);
  });
});

describe("ゲート1：ピーク電流だけのデータ", () => {
  it("2行の CSV でもピーク電流の判定に使える", () => {
    const c = cfg(0.9);
    const sim = simulate(c);
    const m = trimToRun(parseMeasuredCsv(`time_s,batt_current_A\n0,0\n1,${sim.peakBattCurrent_A.toFixed(1)}`), 50);
    const j = judge(sim, [m], 50, DEFAULT_CRITERIA);
    const peak = j.items.find((i) => i.label === "ピーク電池電流")!;
    expect(peak.pass).toBe(true);
    expect(j.items.find((i) => i.label.endsWith("タイム"))!.pass).toBeNull();
  });
});

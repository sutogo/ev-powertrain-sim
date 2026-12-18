// 解析解と比べて計算部を確かめる。`npm test` で実行。
import { describe, expect, it } from "vitest";
import { checkConfig } from "./checks";
import { battCurrentForPower, derive, simulate, topSpeed } from "./simulate";
import type { SimConfig } from "./types";

/** 損失・抵抗・電気的制限をすべて外した理想構成。各テストで必要な所だけ上書きする */
function ideal(over: Partial<{ [K in keyof SimConfig]: Partial<SimConfig[K]> }> = {}): SimConfig {
  return {
    motor: {
      id: "m",
      name: "m",
      type: "PMSM",
      peakTorque_Nm: 10,
      baseSpeed_rpm: 1e6,
      maxSpeed_rpm: 2e6,
      ratedVoltage_V: 100,
      maxVoltage_V: 200,
      peakCurrent_A: 100,
      efficiency: 1,
      mass_kg: 0,
      ...over.motor,
    },
    inverter: {
      id: "i",
      name: "i",
      minInputVoltage_V: 0,
      maxInputVoltage_V: 1000,
      maxCurrent_A: 100,
      efficiency: 1,
      mass_kg: 0,
      ...over.inverter,
    },
    battery: {
      id: "b",
      name: "b",
      openCircuitVoltage_V: 100,
      minVoltage_V: 0,
      capacity_Ah: 100,
      internalResistance_ohm: 0,
      maxDischargeCurrent_A: 1e9,
      mass_kg: 0,
      ...over.battery,
    },
    vehicle: {
      chassisMass_kg: 100,
      driverMass_kg: 0,
      gearRatio: 1,
      gearEfficiency: 1,
      tireDiameter_mm: 500,
      rollingResistance: 0,
      dragCoefficient: 0,
      frontalArea_m2: 1,
      tireFriction: 100,
      drivenAxleLoadFraction: 1,
      inertiaFactor: 1,
      ...over.vehicle,
    },
    profile: {
      id: "p",
      name: "p",
      motorCurrentLimit_A: null,
      torqueLimit_Nm: null,
      batteryPowerLimit_kW: null,
      speedLimit_kmh: null,
      ...over.profile,
    },
    settings: {
      distance_m: 20,
      dt_s: 0.001,
      maxTime_s: 120,
      voltageCorrection: false,
      airDensity: 1.2,
      gravity: 9.81,
      ...over.settings,
    },
  };
}

describe("直線加速", () => {
  it("一定駆動力・無抵抗なら等加速度運動になる", () => {
    // F = T G / r = 10 * 1 / 0.25 = 40 N, a = 0.4 m/s^2, t = sqrt(2 x / a) = 10 s
    const r = simulate(ideal());
    expect(r.timeToDistance_s).toBeCloseTo(10, 2);
    expect(r.maxSpeedInRun_kmh / 3.6).toBeCloseTo(4, 2);
  });

  it("グリップ限界では a = mu g f になる", () => {
    const r = simulate(ideal({ vehicle: { tireFriction: 0.02, drivenAxleLoadFraction: 1 } }));
    const a = 0.02 * 9.81; // 40 N より小さい 19.6 N で頭打ち
    expect(r.timeToDistance_s).toBeCloseTo(Math.sqrt((2 * 20) / a), 2);
    expect(r.limitShare.grip).toBeCloseTo(1, 5);
  });

  it("損失なしならバッテリから出たエネルギーは運動エネルギーに等しい", () => {
    const r = simulate(ideal());
    const last = r.samples[r.samples.length - 1];
    const ke_Wh = (0.5 * 100 * last.v * last.v) / 3600;
    expect(r.energy_Wh).toBeCloseTo(ke_Wh, 4);
  });

  it("空気抵抗のみなら最高速は 1/2 rho Cd A v^2 = F で決まる", () => {
    const cfg = ideal({ vehicle: { dragCoefficient: 0.5, frontalArea_m2: 1 } });
    const v = Math.sqrt((2 * 40) / (1.2 * 0.5 * 1));
    expect(topSpeed(cfg)).toBeCloseTo(v, 1);
  });

  it("定出力域では最高回転数を超えない", () => {
    const cfg = ideal({
      motor: { baseSpeed_rpm: 1000, maxSpeed_rpm: 3000 },
      vehicle: { gearRatio: 5 },
      settings: { distance_m: 500 },
    });
    const r = simulate(cfg);
    for (const s of r.samples) expect(s.motorSpeed_rpm).toBeLessThanOrEqual(3000 + 1e-6);
  });

  it("バッテリ出力上限で P_batt が頭打ちになる", () => {
    const cfg = ideal({
      battery: { internalResistance_ohm: 0.1, maxDischargeCurrent_A: 5 },
      settings: { distance_m: 200 },
    });
    const pMax = (100 - 5 * 0.1) * 5; // 497.5 W（F = 40 N なら約 12 m/s で頭打ち）
    expect(derive(cfg).maxBattPower_W).toBeCloseTo(pMax, 6);
    const r = simulate(cfg);
    expect(r.peakBattPower_kW * 1000).toBeLessThanOrEqual(pMax + 1e-6);
    expect(r.peakBattCurrent_A).toBeLessThanOrEqual(5 + 1e-6);
    expect(r.limitShare.batteryPower ?? 0).toBeGreaterThan(0);
  });

  it("速度上限を超えない", () => {
    const cfg = ideal({ profile: { speedLimit_kmh: 10 }, settings: { distance_m: 200 } });
    const r = simulate(cfg);
    expect(r.maxSpeedInRun_kmh).toBeLessThan(10.1);
    expect(topSpeed(cfg) * 3.6).toBeCloseTo(10, 1);
  });
});

describe("電気", () => {
  it("P = (Voc - I R) I を満たす電流を返す", () => {
    const I = battCurrentForPower(50, 0.05, 5000);
    expect((50 - I * 0.05) * I).toBeCloseTo(5000, 6);
  });

  it("インバータ入力上限を超える電圧はエラー", () => {
    const cfg = ideal({ battery: { openCircuitVoltage_V: 120 }, inverter: { maxInputVoltage_V: 100 } });
    const items = checkConfig(cfg, simulate(cfg));
    expect(items.some((c) => c.level === "error" && c.title.includes("入力上限"))).toBe(true);
  });
});

describe("バッテリ上限", () => {
  it("放電終止電圧が低くても、取り出せる電力は Voc^2 / 4R を超えない", () => {
    const cfg = ideal({ battery: { openCircuitVoltage_V: 50, internalResistance_ohm: 0.05, minVoltage_V: 0 } });
    expect(derive(cfg).maxBattPower_W).toBeCloseTo((50 * 50) / (4 * 0.05), 6);
  });
});

describe("カタログデータ", () => {
  it("トルク曲線を線形補間し、最後の点の回転数を超えない", () => {
    const cfg = ideal({
      motor: { torqueCurve: [[1000, 10], [2000, 5], [3000, 0.5]], maxSpeed_rpm: 3000 },
      vehicle: { gearRatio: 5 },
      settings: { distance_m: 300 },
    });
    const r = simulate(cfg);
    for (const s of r.samples) expect(s.motorSpeed_rpm).toBeLessThanOrEqual(3000);
    // 1500 rpm では 7.5 Nm
    const near = r.samples.find((s) => s.motorSpeed_rpm > 1500 && s.limit !== "grip")!;
    expect(near.motorTorque_Nm).toBeCloseTo(10 - (5 * (near.motorSpeed_rpm - 1000)) / 1000, 1);
  });

  it("満充電電圧でインバータ上限を判定する", () => {
    const cfg = ideal({ battery: { openCircuitVoltage_V: 90, chargeVoltage_V: 110 }, inverter: { maxInputVoltage_V: 100 } });
    const items = checkConfig(cfg, simulate(cfg));
    expect(items.some((c) => c.level === "error" && c.title.includes("入力上限"))).toBe(true);
  });
});

describe("電圧補正", () => {
  it("Kv があると最高回転数は min(機械的上限, Kv×電圧) になる", () => {
    const cfg = ideal({
      motor: { baseSpeed_rpm: 1000, maxSpeed_rpm: 6000, ratedVoltage_V: 600, noLoadSpeedPerVolt_rpmPerV: 10 },
      battery: { openCircuitVoltage_V: 300 },
      vehicle: { gearRatio: 5 },
      settings: { distance_m: 2000, voltageCorrection: true },
    });
    const r = simulate(cfg);
    const maxRpm = Math.max(...r.samples.map((s) => s.motorSpeed_rpm));
    expect(maxRpm).toBeLessThanOrEqual(3000 + 1e-6); // 10 rpm/V × 300 V
    expect(maxRpm).toBeGreaterThan(2900);
  });
});

// 解析解と比べて計算部を確かめる。`npm test` で実行。
import { describe, expect, it } from "vitest";
import { checkConfig } from "./checks";
import { battCurrentForPower, derive, simulate, topSpeed } from "./simulate";
import { coursePath, cornerSpeed, simulateLaps, type Course } from "./lap";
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

  it("計算点が上限の30万点でも判定できる", () => {
    const cfg = ideal({ vehicle: { cgHeight_m: 0.3, wheelbase_m: 1 } });
    const r = simulate(cfg);
    const samples = Array.from({ length: 300001 }, () => r.samples[0]);
    expect(checkConfig(cfg, { ...r, samples })).toEqual(checkConfig(cfg, r));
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
    const maxRpm = r.samples.reduce((m, s) => Math.max(m, s.motorSpeed_rpm), 0);
    expect(maxRpm).toBeLessThanOrEqual(3000 + 1e-6); // 10 rpm/V × 300 V
    expect(maxRpm).toBeGreaterThan(2900);
  });
});

describe("簡易ラップ", () => {
  const straight = (len: number, laps = 1): Course => ({ id: "s", name: "s", laps, segments: [{ kind: "straight", length_m: len }] });
  const oval = (laps: number): Course => ({
    id: "o",
    name: "o",
    laps,
    segments: [
      { kind: "straight", length_m: 100 },
      { kind: "corner", radius_m: 10, angle_deg: 180 },
      { kind: "straight", length_m: 100 },
      { kind: "corner", radius_m: 10, angle_deg: 180 },
    ],
  });

  it("直線だけなら直線加速と同じタイムとエネルギー（一定加速度 0.4 m/s²、20 m → 10 s）", () => {
    const r = simulateLaps(ideal(), straight(20), 0.05);
    expect(r.lapTimes_s[0]).toBeCloseTo(10, 1);
    expect(r.energy_Wh).toBeCloseTo((0.5 * 100 * 4 * 4) / 3600, 3); // 運動エネルギー
  });

  it("コーナーでは √(μgR) を超えず、手前で μg 以下の減速度でブレーキをかける", () => {
    const cfg = ideal({ vehicle: { tireFriction: 0.5 } });
    const course: Course = { id: "c", name: "c", laps: 1, segments: [{ kind: "straight", length_m: 200 }, { kind: "corner", radius_m: 10, angle_deg: 360 }] };
    const r = simulateLaps(cfg, course, 0.1);
    const vc = cornerSpeed(cfg, 10);
    const inCorner = r.samples.filter((s) => s.seg === 1);
    expect(Math.max(...inCorner.map((s) => s.v))).toBeLessThanOrEqual(vc + 1e-9);
    expect(r.samples.some((s) => s.limit === "brake")).toBe(true);
    for (let i = 1; i < r.samples.length; i++) {
      const a = r.samples[i - 1];
      const b = r.samples[i];
      const dec = (a.v * a.v - b.v * b.v) / (2 * (b.s - a.s));
      expect(dec).toBeLessThanOrEqual(0.5 * 9.81 + 1e-6);
    }
  });

  it("周を重ねると残量が減り続け、2周目以降のラップタイムはそろう", () => {
    const cfg = ideal({ vehicle: { tireFriction: 0.8 }, battery: { capacity_Ah: 1 } });
    const r = simulateLaps(cfg, oval(3), 0.25);
    expect(r.lapTimes_s).toHaveLength(3);
    expect(r.lapTimes_s[2]).toBeCloseTo(r.lapTimes_s[1], 1);
    expect(r.lapTimes_s[0]).toBeGreaterThan(r.lapTimes_s[1]); // 1周目は止まった状態から
    for (let i = 1; i < r.samples.length; i++) expect(r.samples[i].soc).toBeLessThanOrEqual(r.samples[i - 1].soc + 1e-12);
    expect(r.socEnd).toBeCloseTo(1 - r.energy_Wh / 100, 6); // 開放電圧 100 V・内部抵抗 0 なら Ah = Wh / 100
  });

  it("角を丸めた四角形のコースは閉じる", () => {
    const c: Course = {
      id: "r",
      name: "r",
      laps: 1,
      segments: [
        { kind: "straight", length_m: 120 },
        { kind: "corner", radius_m: 12, angle_deg: 90 },
        { kind: "straight", length_m: 60 },
        { kind: "corner", radius_m: 20, angle_deg: 90 },
        { kind: "straight", length_m: 120 },
        { kind: "corner", radius_m: 12, angle_deg: 90 },
        { kind: "straight", length_m: 60 },
        { kind: "corner", radius_m: 20, angle_deg: 90 },
      ],
    };
    const p = coursePath(c);
    expect(Math.hypot(p[p.length - 1].x - p[0].x, p[p.length - 1].y - p[0].y)).toBeLessThan(1e-6);
  });
});

describe("荷重移動", () => {
  it("重心高 0 なら静的な μmgf と同じ", () => {
    const a = simulate(ideal({ vehicle: { tireFriction: 0.3, drivenAxleLoadFraction: 0.6 } }));
    const b = simulate(ideal({ vehicle: { tireFriction: 0.3, drivenAxleLoadFraction: 0.6, cgHeight_m: 0, wheelbase_m: 1 } }));
    expect(b.timeToDistance_s).toBeCloseTo(a.timeToDistance_s!, 6);
  });

  it("グリップ限界の加速度は μgf / (1 − μh/L) になる", () => {
    const mu = 0.3;
    const f = 0.6;
    const h = 0.3;
    const L = 1;
    const cfg = ideal({ motor: { peakTorque_Nm: 1000 }, inverter: { maxCurrent_A: 1e6 }, vehicle: { tireFriction: mu, drivenAxleLoadFraction: f, cgHeight_m: h, wheelbase_m: L }, settings: { distance_m: 5 } });
    const r = simulate(cfg);
    const a = (mu * 9.81 * f) / (1 - (mu * h) / L);
    expect(r.samples[5].a).toBeCloseTo(a, 6);
    expect(r.samples[5].limit).toBe("grip");
  });
});

describe("ピーク値と連続値", () => {
  it("電池のパルス放電は peakDuration_s まで、その後は連続値が上限", () => {
    const cfg = ideal({
      motor: { peakTorque_Nm: 1000, peakCurrent_A: 1e4 },
      inverter: { maxCurrent_A: 1e6 },
      battery: { maxDischargeCurrent_A: 5, peakDischargeCurrent_A: 10, peakDuration_s: 1 },
      settings: { distance_m: 1000, dt_s: 0.01 },
    });
    const r = simulate(cfg);
    const at = (t: number) => r.samples.find((s) => s.t >= t)!;
    expect(at(0.5).battCurrent_A).toBeCloseTo(10, 6);
    expect(at(2).battCurrent_A).toBeCloseTo(5, 6);
  });

  it("周回の実効電流を連続定格と比べる", () => {
    const course: Course = { id: "o", name: "o", laps: 2, segments: [{ kind: "straight", length_m: 100 }, { kind: "corner", radius_m: 10, angle_deg: 180 }, { kind: "straight", length_m: 100 }, { kind: "corner", radius_m: 10, angle_deg: 180 }] };
    const lo = simulateLaps(ideal({ vehicle: { tireFriction: 0.8 }, motor: { continuousCurrent_A: 1 } }), course, 0.5);
    const hi = simulateLaps(ideal({ vehicle: { tireFriction: 0.8 }, motor: { continuousCurrent_A: 1e4 } }), course, 0.5);
    expect(lo.rms.motor_A).toBeGreaterThan(1);
    expect(lo.thermal[0].ok).toBe(false);
    expect(hi.thermal[0].ok).toBe(true);
    expect(hi.thermal[1].ok).toBeNull(); // インバータの連続定格が無い
  });
});

describe("荷重移動の上限", () => {
  it("後輪の荷重は車全体の重さを超えず、グリップの加速度は μg で頭打ち", () => {
    const mu = 1.6;
    const cfg = ideal({
      motor: { peakTorque_Nm: 5000, peakCurrent_A: 1e4 },
      inverter: { maxCurrent_A: 1e6 },
      vehicle: { tireFriction: mu, drivenAxleLoadFraction: 0.6, cgHeight_m: 0.28, wheelbase_m: 1.048 },
      settings: { distance_m: 5 },
    });
    const r = simulate(cfg);
    expect(r.samples[3].a).toBeCloseTo(mu * 9.81, 6);
    const items = checkConfig(cfg, r);
    expect(items.some((c) => c.title === "加速中に前輪が浮きかける")).toBe(true);
  });
});

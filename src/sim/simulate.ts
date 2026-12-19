// 直線加速シミュレーション（質点・前後1自由度）。企画書「シミュレーションモデルの範囲」の式を実装する。
//
//   m_eff dv/dt = F_drive - Crr m g - 1/2 rho Cd A v^2
//   F_drive     = min( T_m G eta_gear / r , mu m g f_drive )
//   omega_m     = G v / r
//   P_batt      = T_m omega_m / (eta_motor eta_inv),  V = Voc - I R,  I = P / V
//
// T_m は最大トルク曲線・インバータ電流・バッテリ出力・出力プロファイルの各上限のうち最小のもの。

import type { LimitReason, SimConfig, SimResult, SimSample } from "./types";

const RPM_PER_RADS = 60 / (2 * Math.PI);

/** ある車速での瞬時の状態 */
export interface DriveState {
  v: number;
  motorSpeed_rpm: number;
  motorTorque_Nm: number;
  motorCurrent_A: number;
  limit: LimitReason;
  driveForce_N: number;
  resistForce_N: number;
  /** モータ最大トルク曲線だけで決まる駆動力（電気的な制限なし）[N] */
  curveForce_N: number;
  /** グリップ限界の駆動力 [N] */
  gripForce_N: number;
  mechPower_W: number;
  battPower_W: number;
  battCurrent_A: number;
  battVoltage_V: number;
}

/** 構成から決まる定数 */
export interface Derived {
  totalMass_kg: number;
  effectiveMass_kg: number;
  tireRadius_m: number;
  /** トルク定数 [Nm/Arms] */
  kt: number;
  /** バッテリから取り出せる最大電力 [W]（放電電流・終止電圧・プロファイル出力上限の小さい方） */
  maxBattPower_W: number;
  maxBattPowerReason: "batteryPower" | "profilePower";
  /** 駆動系の総合効率（モータ×インバータ） */
  elecEfficiency: number;
}

/**
 * rating：電池の放電上限に、短時間のピーク（パルス）値を使うか連続値を使うか。
 * モータ・インバータは常にピーク値で上限をかけ、連続で持つかは周回の実効値で別に確かめる。
 */
export function derive(cfg: SimConfig, rating: "peak" | "continuous" = "peak"): Derived {
  const { motor, inverter, battery, vehicle, profile } = cfg;
  const totalMass_kg =
    vehicle.chassisMass_kg + vehicle.driverMass_kg + motor.mass_kg + inverter.mass_kg + battery.mass_kg;

  // 端子電圧の下限：バッテリの放電終止電圧とインバータの最低入力電圧の高い方
  const vMin = Math.max(battery.minVoltage_V, inverter.minInputVoltage_V);
  const voc = battery.openCircuitVoltage_V;
  const R = battery.internalResistance_ohm;
  let iLim = rating === "peak" ? (battery.peakDischargeCurrent_A ?? battery.maxDischargeCurrent_A) : battery.maxDischargeCurrent_A;
  // (Voc - I R) I は I = Voc / 2R で最大になる（それ以上流しても電力は増えない）
  if (R > 0) iLim = Math.min(iLim, Math.max(0, (voc - vMin) / R), voc / (2 * R));
  const battLimit_W = Math.max(0, (voc - iLim * R) * iLim);

  let maxBattPower_W = battLimit_W;
  let maxBattPowerReason: Derived["maxBattPowerReason"] = "batteryPower";
  if (profile.batteryPowerLimit_kW != null && profile.batteryPowerLimit_kW * 1000 < battLimit_W) {
    maxBattPower_W = profile.batteryPowerLimit_kW * 1000;
    maxBattPowerReason = "profilePower";
  }

  return {
    totalMass_kg,
    effectiveMass_kg: totalMass_kg * vehicle.inertiaFactor,
    tireRadius_m: vehicle.tireDiameter_mm / 2000,
    kt: motor.peakTorque_Nm / motor.peakCurrent_A,
    maxBattPower_W,
    maxBattPowerReason,
    elecEfficiency: motor.efficiency * inverter.efficiency,
  };
}

/** 走行抵抗 [N]（転がり＋空気） */
export function resistForce(cfg: SimConfig, d: Derived, v: number): number {
  const { vehicle, settings } = cfg;
  const roll = vehicle.rollingResistance * d.totalMass_kg * settings.gravity;
  const aero = 0.5 * settings.airDensity * vehicle.dragCoefficient * vehicle.frontalArea_m2 * v * v;
  return roll + aero;
}

/**
 * モータの最大トルク曲線 [Nm]。
 * voltageScale = バッテリ電圧 / 定格電圧。電圧が低いと逆起電力の関係で基底回転数・最高回転数が下がるとみなす。
 * 電圧が高い場合、定トルク域は広がるが最高回転数（機械的な限界）は定格値のまま。
 */
export function curveTorque(
  cfg: SimConfig,
  rpm: number,
  voltageScale: number,
): { torque: number; region: "torqueCurve" | "powerRegion" | "overspeed" } {
  const m = cfg.motor;
  const k = cfg.settings.voltageCorrection ? Math.max(voltageScale, 1e-6) : 1;

  if (m.torqueCurve && m.torqueCurve.length >= 2) {
    const pts = m.torqueCurve;
    const mechMax = pts[pts.length - 1][0];
    if (rpm >= mechMax) return { torque: 0, region: "overspeed" };
    const r = rpm / k; // 電圧補正：回転数軸を伸縮
    let torque = interp(pts, r);
    const peak = Math.max(...pts.map((p) => p[1]));
    // 曲線の最後の点の手前 2% で 0 まで絞る（基底・最高回転数のモデルと同じく、陽解法で行き過ぎないように）
    const taperStart = mechMax * 0.98;
    if (rpm > taperStart) {
      torque *= (mechMax - rpm) / (mechMax - taperStart);
      return { torque, region: "overspeed" };
    }
    return { torque, region: torque >= peak * 0.999 ? "torqueCurve" : "powerRegion" };
  }

  // 最高回転数：Kv があれば「Kv×電圧」と機械的な上限の小さい方、無ければ定格電圧比で下げる
  const vNow = k * m.ratedVoltage_V;
  const max = m.noLoadSpeedPerVolt_rpmPerV
    ? Math.min(m.maxSpeed_rpm, m.noLoadSpeedPerVolt_rpmPerV * vNow)
    : m.maxSpeed_rpm * Math.min(k, 1);
  const base = Math.min(m.baseSpeed_rpm * k, max);
  // 最高回転数の直前 2% でトルクを0まで絞る（陽解法で最高回転数付近が振動しないように）
  const taperStart = max * 0.98;
  if (rpm >= max) return { torque: 0, region: "overspeed" };
  let torque = rpm <= base ? m.peakTorque_Nm : (m.peakTorque_Nm * base) / rpm;
  let region: "torqueCurve" | "powerRegion" | "overspeed" = rpm <= base ? "torqueCurve" : "powerRegion";
  if (rpm > taperStart) {
    torque *= (max - rpm) / (max - taperStart);
    region = "overspeed";
  }
  return { torque, region };
}

function interp(pts: [number, number][], x: number): number {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return 0;
}

/** 与えた電力を取り出すときのバッテリ電流 [A]：P = (Voc - I R) I を I について解く */
/**
 * 駆動輪（後輪）のグリップで出せる最大の駆動力 [N]。
 * 重心高 h とホイールベース L があれば、加速度 a による荷重移動 m·a·h/L を後輪荷重に足す。
 * a = (F − 走行抵抗) / m_eff なので、F = μ·(m·g·f + m·a·h/L) を F について解く。
 */
export function gripLimit(cfg: SimConfig, d: Derived, resist: number): number {
  const { vehicle, settings } = cfg;
  const mu = vehicle.tireFriction;
  const m = d.totalMass_kg;
  const base = mu * m * settings.gravity * vehicle.drivenAxleLoadFraction;
  const h = vehicle.cgHeight_m;
  const L = vehicle.wheelbase_m;
  if (!h || !L || h <= 0 || L <= 0) return base;
  const c = (mu * (m / d.effectiveMass_kg) * h) / L;
  // 後輪の荷重は車全体の重さ m·g を超えない（それ以上は前輪が浮く）。上限は μ·m·g
  const full = mu * m * settings.gravity;
  if (c >= 1) return full;
  return Math.min(full, Math.max(base, (base - c * resist) / (1 - c)));
}

export function battCurrentForPower(voc: number, R: number, P: number): number {
  if (P <= 0) return 0;
  if (R <= 0) return P / voc;
  const disc = voc * voc - 4 * R * P;
  return (voc - Math.sqrt(Math.max(0, disc))) / (2 * R);
}

/** 車速 v での状態を、端子電圧 vBatt を仮定して求める */
function evaluateAt(cfg: SimConfig, d: Derived, v: number, vBatt: number): DriveState {
  const { motor, inverter, battery, vehicle, profile } = cfg;
  const G = vehicle.gearRatio;
  const r = d.tireRadius_m;
  const omega = (G * v) / r;
  const rpm = omega * RPM_PER_RADS;
  const toForce = (T: number) => (T * G * vehicle.gearEfficiency) / r;
  const fromForce = (F: number) => (F * r) / (G * vehicle.gearEfficiency);

  const curve = curveTorque(cfg, rpm, vBatt / motor.ratedVoltage_V);
  const resist = resistForce(cfg, d, v);
  const gripForce = gripLimit(cfg, d, resist);

  // 候補となる上限を並べ、最小のものを採る（同値なら先に並べたものを要因とする）
  const limits: [number, LimitReason][] = [[curve.torque, curve.region]];
  limits.push([d.kt * inverter.maxCurrent_A, "inverterCurrent"]);
  if (profile.motorCurrentLimit_A != null) limits.push([d.kt * profile.motorCurrentLimit_A, "profileCurrent"]);
  if (profile.torqueLimit_Nm != null) limits.push([profile.torqueLimit_Nm, "profileTorque"]);
  if (omega > 1e-6) limits.push([(d.maxBattPower_W * d.elecEfficiency) / omega, d.maxBattPowerReason]);
  limits.push([fromForce(gripForce), "grip"]);
  if (profile.speedLimit_kmh != null && v * 3.6 >= profile.speedLimit_kmh) {
    // 速度上限に達したら、走行抵抗と釣り合う分だけ出す
    limits.push([fromForce(resist), "speedLimit"]);
  }

  let [torque, limit] = limits[0];
  for (const [T, why] of limits) {
    if (T < torque - 1e-9) {
      torque = T;
      limit = why;
    }
  }
  torque = Math.max(0, torque);

  const mechPower = torque * omega;
  const battPower = mechPower / d.elecEfficiency;
  const voc = battery.openCircuitVoltage_V;
  const I = battCurrentForPower(voc, battery.internalResistance_ohm, battPower);

  return {
    v,
    motorSpeed_rpm: rpm,
    motorTorque_Nm: torque,
    motorCurrent_A: torque / d.kt,
    limit,
    driveForce_N: toForce(torque),
    resistForce_N: resist,
    curveForce_N: toForce(curve.torque),
    gripForce_N: gripForce,
    mechPower_W: mechPower,
    battPower_W: battPower,
    battCurrent_A: I,
    battVoltage_V: voc - I * battery.internalResistance_ohm,
  };
}

/**
 * 車速 v での状態。電圧補正があると「トルク→電流→電圧降下→トルク曲線」が循環する。
 * 仮定した電圧 V に対して、結果の端子電圧 V'(V) は V について単調減少（V が高いほどトルク・電流が増え電圧が下がる）
 * なので、V'(V) = V の解はただ一つ。これを二分法で求める（単純な反復だと振動して収束しないことがある）。
 */
export function evaluate(cfg: SimConfig, d: Derived, v: number): DriveState {
  const voc = cfg.battery.openCircuitVoltage_V;
  const atVoc = evaluateAt(cfg, d, v, voc);
  if (!cfg.settings.voltageCorrection || atVoc.battVoltage_V >= voc - 1e-6) return atVoc;
  let lo = 0;
  let hi = voc;
  let s = atVoc;
  for (let i = 0; i < 30 && hi - lo > 1e-4; i++) {
    const mid = (lo + hi) / 2;
    s = evaluateAt(cfg, d, v, mid);
    if (s.battVoltage_V > mid) lo = mid;
    else hi = mid;
  }
  return evaluateAt(cfg, d, v, lo);
}

/** 十分長い直線での最高速 [m/s]：駆動力 ≤ 走行抵抗 になる最初の車速 */
export function topSpeed(cfg: SimConfig, d: Derived = derive(cfg)): number {
  const step = 0.5 / 3.6;
  const vMax = 500 / 3.6;
  let prev = 0;
  for (let v = step; v <= vMax; v += step) {
    const s = evaluate(cfg, d, v);
    if (s.driveForce_N - s.resistForce_N <= 0) {
      // 直前の点との間を二分法で詰める（速度上限などで駆動力が不連続でも正しく求まる）
      let lo = prev;
      let hi = v;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        const sm = evaluate(cfg, d, mid);
        if (sm.driveForce_N - sm.resistForce_N <= 0) hi = mid;
        else lo = mid;
      }
      return (lo + hi) / 2;
    }
    prev = v;
  }
  return vMax;
}

/** 駆動力-車速線図のデータ */
export function tractionCurve(cfg: SimConfig, vMax_ms: number, n = 200): DriveState[] {
  const d = derive(cfg);
  const out: DriveState[] = [];
  for (let i = 0; i <= n; i++) out.push(evaluate(cfg, d, (vMax_ms * i) / n));
  return out;
}

const ZERO_TO_TARGETS = [20, 40, 60, 80, 100];

export function simulate(cfg: SimConfig): SimResult {
  const dPeak = derive(cfg);
  const dCont = derive(cfg, "continuous");
  // 電池のパルス放電は peakDuration_s 秒まで。過ぎたら連続値に戻す
  const pulseEnd = cfg.battery.peakDischargeCurrent_A != null ? (cfg.battery.peakDuration_s ?? Infinity) : Infinity;
  let d = dPeak;
  const { dt_s: dt, distance_m: D, maxTime_s } = cfg.settings;

  const samples: SimSample[] = [];
  let t = 0;
  let x = 0;
  let v = 0;
  let energy_Wh = 0;
  let timeToDistance_s: number | null = null;

  const toSample = (s: DriveState, a: number): SimSample => ({
    t,
    x,
    v,
    a,
    motorSpeed_rpm: s.motorSpeed_rpm,
    motorTorque_Nm: s.motorTorque_Nm,
    motorCurrent_A: s.motorCurrent_A,
    driveForce_N: s.driveForce_N,
    resistForce_N: s.resistForce_N,
    mechPower_kW: s.mechPower_W / 1000,
    battPower_kW: s.battPower_W / 1000,
    battCurrent_A: s.battCurrent_A,
    battVoltage_V: s.battVoltage_V,
    energy_Wh,
    limit: s.limit,
  });

  // 刻み数の上限（入力ミスで画面が固まらないように）
  const steps = Math.min(Math.ceil(maxTime_s / dt), 300000);
  for (let i = 0; i <= steps; i++) {
    d = t <= pulseEnd ? dPeak : dCont;
    const s = evaluate(cfg, d, v);
    let a = (s.driveForce_N - s.resistForce_N) / d.effectiveMass_kg;
    if (v <= 0 && a < 0) a = 0; // 停止中は静止摩擦で止まっている
    samples.push(toSample(s, a));

    // 陽解法で1ステップ進める
    const xNext = x + v * dt + 0.5 * a * dt * dt;
    const vNext = Math.max(0, v + a * dt);
    const eNext = energy_Wh + (s.battPower_W * dt) / 3600;

    if (xNext >= D) {
      // 指定距離を跨いだ：時刻を線形補間して最後の点を置く
      const f = xNext > x ? (D - x) / (xNext - x) : 1;
      t += f * dt;
      x = D;
      v = v + a * f * dt;
      energy_Wh += (s.battPower_W * f * dt) / 3600;
      timeToDistance_s = t;
      samples.push(toSample(evaluate(cfg, d, v), a));
      break;
    }
    t += dt;
    x = xNext;
    v = vNext;
    energy_Wh = eNext;
  }

  // 集計
  let maxV = 0;
  let peakI = 0;
  let peakP = 0;
  let minV = Infinity;
  let peakIm = 0;
  const limitCount: Partial<Record<LimitReason, number>> = {};
  for (const s of samples) {
    maxV = Math.max(maxV, s.v);
    peakI = Math.max(peakI, s.battCurrent_A);
    peakP = Math.max(peakP, s.battPower_kW);
    minV = Math.min(minV, s.battVoltage_V);
    peakIm = Math.max(peakIm, s.motorCurrent_A);
  }
  for (let i = 0; i < samples.length - 1; i++) {
    const why = samples[i].limit;
    limitCount[why] = (limitCount[why] ?? 0) + (samples[i + 1].t - samples[i].t);
  }
  const span = samples[samples.length - 1].t || 1;
  const limitShare: Partial<Record<LimitReason, number>> = {};
  for (const k of Object.keys(limitCount) as LimitReason[]) limitShare[k] = (limitCount[k] ?? 0) / span;

  const zeroTo = ZERO_TO_TARGETS.map((kmh) => ({ kmh, t_s: crossingTime(samples, kmh / 3.6) }));

  return {
    samples,
    timeToDistance_s,
    maxSpeedInRun_kmh: maxV * 3.6,
    topSpeed_kmh: topSpeed(cfg, dCont) * 3.6, // 長い直線の最高速は連続で出せる値で
    energy_Wh,
    peakBattCurrent_A: peakI,
    peakBattPower_kW: peakP,
    minBattVoltage_V: minV,
    peakMotorCurrent_A: peakIm,
    totalMass_kg: d.totalMass_kg,
    limitShare,
    zeroTo,
  };
}

function crossingTime(samples: SimSample[], vTarget: number): number | null {
  for (let i = 1; i < samples.length; i++) {
    const p = samples[i - 1];
    const c = samples[i];
    if (c.v >= vTarget && p.v < vTarget) {
      return p.t + ((c.t - p.t) * (vTarget - p.v)) / (c.v - p.v);
    }
  }
  return null;
}

/** 時刻 t の状態を線形補間で返す（アニメーション・グラフのカーソル用） */
export function sampleAt(samples: SimSample[], t: number): SimSample {
  if (t <= samples[0].t) return samples[0];
  const last = samples[samples.length - 1];
  if (t >= last.t) return last;
  // 二分探索
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const f = (t - a.t) / (b.t - a.t || 1);
  const lerp = (p: number, q: number) => p + (q - p) * f;
  return {
    ...a,
    t,
    x: lerp(a.x, b.x),
    v: lerp(a.v, b.v),
    a: lerp(a.a, b.a),
    motorSpeed_rpm: lerp(a.motorSpeed_rpm, b.motorSpeed_rpm),
    motorTorque_Nm: lerp(a.motorTorque_Nm, b.motorTorque_Nm),
    motorCurrent_A: lerp(a.motorCurrent_A, b.motorCurrent_A),
    driveForce_N: lerp(a.driveForce_N, b.driveForce_N),
    resistForce_N: lerp(a.resistForce_N, b.resistForce_N),
    mechPower_kW: lerp(a.mechPower_kW, b.mechPower_kW),
    battPower_kW: lerp(a.battPower_kW, b.battPower_kW),
    battCurrent_A: lerp(a.battCurrent_A, b.battCurrent_A),
    battVoltage_V: lerp(a.battVoltage_V, b.battVoltage_V),
    energy_Wh: lerp(a.energy_Wh, b.energy_Wh),
  };
}

// 電気的な整合チェック。企画書「機能範囲」第1段階の3項目に、走らせた結果から分かる注意を加える。

import { derive, evaluate, topSpeed, tractionCurve } from "./simulate";
import type { SimConfig, SimResult } from "./types";

export type CheckLevel = "error" | "warn" | "info" | "ok";

/** どのつながりについてのチェックか（かんたん画面の配線の色分けに使う） */
export type CheckLink = "battery-inverter" | "inverter-motor" | "drive" | "battery";

export interface CheckItem {
  level: CheckLevel;
  title: string;
  detail: string;
  link: CheckLink;
  /** かんたん画面の配線に出す短い言葉 */
  short: string;
}

const f0 = (x: number) => x.toFixed(0);
const f1 = (x: number) => x.toFixed(1);

export function checkConfig(cfg: SimConfig, result: SimResult): CheckItem[] {
  const { motor, inverter, battery, profile } = cfg;
  const out: CheckItem[] = [];
  const voc = battery.openCircuitVoltage_V;
  // 上限のチェックは満充電電圧で行う（省略時は開放電圧）
  const vFull = battery.chargeVoltage_V ?? voc;
  const fullLabel = battery.chargeVoltage_V != null ? "満充電電圧" : "開放電圧";
  const d = derive(cfg);

  // 1. バッテリ電圧とインバータ入力電圧範囲
  if (vFull > inverter.maxInputVoltage_V) {
    out.push({
      level: "error",
      title: "バッテリ電圧がインバータの入力上限を超える",
      link: "battery-inverter",
      short: "電圧オーバー",
      detail: `${fullLabel} ${f0(vFull)} V ＞ インバータ上限 ${f0(inverter.maxInputVoltage_V)} V。インバータが壊れる組み合わせ。`,
    });
  } else if (voc < inverter.minInputVoltage_V) {
    out.push({
      level: "error",
      title: "バッテリ電圧がインバータの入力下限に届かない",
      link: "battery-inverter",
      short: "電圧が足りない",
      detail: `開放電圧 ${f0(voc)} V ＜ インバータ下限 ${f0(inverter.minInputVoltage_V)} V。インバータが起動しない。`,
    });
  } else {
    const vMinRun = result.minBattVoltage_V;
    out.push({
      level: "ok",
      title: "バッテリ電圧はインバータの入力範囲内",
      link: "battery-inverter",
      short: "電圧OK",
      detail: `${fullLabel} ${f0(vFull)} V、開放電圧 ${f0(voc)} V、走行中の最低 ${f0(vMinRun)} V（範囲 ${f0(inverter.minInputVoltage_V)}〜${f0(inverter.maxInputVoltage_V)} V）。`,
    });
  }

  // 2. バッテリ電圧とモータ電圧
  if (vFull > motor.maxVoltage_V) {
    out.push({
      level: "error",
      title: "バッテリ電圧がモータの許容電圧を超える",
      link: "inverter-motor",
      short: "モータに電圧オーバー",
      detail: `${fullLabel} ${f0(vFull)} V ＞ モータ許容 ${f0(motor.maxVoltage_V)} V。`,
    });
  } else if (voc < motor.ratedVoltage_V * 0.9) {
    const k = voc / motor.ratedVoltage_V;
    out.push({
      level: "warn",
      title: "バッテリ電圧がモータ定格より低い",
      link: "inverter-motor",
      short: "電圧が低め（回転が伸びない）",
      detail: `開放電圧 ${f0(voc)} V は定格 ${f0(motor.ratedVoltage_V)} V の ${f0(k * 100)}%。基底回転数・最高回転数がおよそこの比で下がる${cfg.settings.voltageCorrection ? "（計算に反映済み）" : "（電圧補正オフのため計算には未反映）"}。`,
    });
  } else {
    out.push({
      level: "ok",
      title: "バッテリ電圧はモータの電圧に合っている",
      link: "inverter-motor",
      short: "電圧OK",
      detail: `開放電圧 ${f0(voc)} V（${fullLabel} ${f0(vFull)} V）、モータ定格 ${f0(motor.ratedVoltage_V)} V／許容 ${f0(motor.maxVoltage_V)} V。`,
    });
  }

  // 3. インバータ出力電流とモータ定格
  const profileCurrent = profile.motorCurrentLimit_A;
  const effInvCurrent = Math.min(inverter.maxCurrent_A, profileCurrent ?? Infinity);
  if (effInvCurrent > motor.peakCurrent_A * 1.001) {
    out.push({
      level: "info",
      title: "インバータ電流がモータのピーク電流を超えうる",
      link: "inverter-motor",
      short: "電流OK（上限は設定で合わせる）",
      detail: `インバータ上限 ${f0(inverter.maxCurrent_A)} A ＞ モータのピーク ${f0(motor.peakCurrent_A)} A。インバータ側の電流制限をモータに合わせて設定すること（計算ではモータの最大トルクで頭打ちにしている）。`,
    });
  } else if (inverter.maxCurrent_A < motor.peakCurrent_A * 0.999) {
    const T = d.kt * inverter.maxCurrent_A;
    out.push({
      level: "info",
      title: "インバータ電流でモータトルクが頭打ちになる",
      link: "inverter-motor",
      short: "インバータの電流で力が頭打ち",
      detail: `インバータ上限 ${f0(inverter.maxCurrent_A)} A ＜ モータのピーク ${f0(motor.peakCurrent_A)} A。最大トルクは ${f1(T)} Nm（モータ最大の ${f0((T / motor.peakTorque_Nm) * 100)}%）。`,
    });
  } else {
    out.push({
      level: "ok",
      title: "インバータ電流とモータのピーク電流が合っている",
      link: "inverter-motor",
      short: "電流OK",
      detail: `インバータ上限 ${f0(inverter.maxCurrent_A)} A、モータのピーク ${f0(motor.peakCurrent_A)} A${profileCurrent != null ? `、プロファイル上限 ${f0(profileCurrent)} A` : ""}。`,
    });
  }

  // 4. 要求電流とバッテリ放電能力
  //    バッテリ側の制限を外したときに、モータ・インバータが要求する最大電流を求める
  const unconstrained: SimConfig = {
    ...cfg,
    battery: { ...battery, maxDischargeCurrent_A: 1e9, peakDischargeCurrent_A: undefined, minVoltage_V: 0 },
    inverter: { ...inverter, minInputVoltage_V: 0 },
    profile: { ...profile, batteryPowerLimit_kW: null },
  };
  const vTop = topSpeed(unconstrained);
  const demand = tractionCurve(unconstrained, Math.max(vTop, 1), 300);
  let demandI = 0;
  let demandP = 0;
  for (const s of demand) {
    if (s.battCurrent_A > demandI) demandI = s.battCurrent_A;
    if (s.battPower_W > demandP) demandP = s.battPower_W;
  }
  const battShare = result.limitShare.batteryPower ?? 0;
  const iCont = battery.maxDischargeCurrent_A;
  const iPeak = battery.peakDischargeCurrent_A ?? iCont;
  const pulse = battery.peakDischargeCurrent_A != null;
  if (demandI > iPeak * 1.001) {
    out.push({
      level: "warn",
      title: "要求電流がバッテリの放電能力を超える",
      link: "battery-inverter",
      short: "電池の電流が足りない",
      detail: `モータ・インバータが求める最大 ${f0(demandI)} A ＞ バッテリ最大放電 ${f0(iPeak)} A${pulse ? `（パルス。連続は ${f0(iCont)} A）` : "（連続）"}。出力は約 ${f1(d.maxBattPower_W / 1000)} kW（バッテリ側）で頭打ち${battShare > 0 ? `、走行時間の ${f0(battShare * 100)}% がこの制限` : ""}。`,
    });
  } else if (demandI > iCont * 1.001) {
    out.push({
      level: "info",
      title: "短時間なら電池の電流は足りる（連続では足りない）",
      link: "battery-inverter",
      short: "電池の電流は短時間ならOK",
      detail: `要求の最大 ${f0(demandI)} A は、パルス ${f0(iPeak)} A 以内だが連続 ${f0(iCont)} A を超える。${battery.peakDuration_s ? `${f0(battery.peakDuration_s)} 秒を超える加速` : "長い加速"}や周回では電流が足りない。周回画面で実効値を確かめること。`,
    });
  } else if (battShare > 0) {
    out.push({
      level: "warn",
      title: "電圧降下でバッテリ電流が制限される",
      link: "battery-inverter",
      short: "電池の電圧が下がりすぎ",
      detail: `内部抵抗 ${battery.internalResistance_ohm} Ω による電圧降下で端子電圧が下限（${f0(Math.max(battery.minVoltage_V, inverter.minInputVoltage_V))} V）に達し、出力が約 ${f1(d.maxBattPower_W / 1000)} kW で頭打ち。`,
    });
  } else {
    out.push({
      level: "ok",
      title: "バッテリの放電能力は足りている",
      link: "battery-inverter",
      short: "電池の電流OK",
      detail: `要求の最大 ${f0(demandI)} A（${f1(demandP / 1000)} kW）≦ バッテリ最大放電 ${f0(iCont)} A（連続）。`,
    });
  }

  // 5. ピークを出し続けられる時間（モータ・インバータ・電池のパルス）
  const runT = result.timeToDistance_s ?? result.samples[result.samples.length - 1].t;
  const short: string[] = [];
  if (motor.peakDuration_s != null && runT > motor.peakDuration_s) short.push(`モータのピーク（${f0(motor.peakDuration_s)} 秒）`);
  if (inverter.peakDuration_s != null && runT > inverter.peakDuration_s) short.push(`インバータのピーク（${f0(inverter.peakDuration_s)} 秒）`);
  if (pulse && battery.peakDuration_s != null && runT > battery.peakDuration_s) short.push(`電池のパルス放電（${f0(battery.peakDuration_s)} 秒）`);
  if (short.length)
    out.push({
      level: "warn",
      title: "ピーク値を出せる時間より長く走っている",
      link: "inverter-motor",
      short: "ピークの時間切れ",
      detail: `この加速は ${f1(runT)} 秒かかり、${short.join("・")}を超える。計算はモータ・インバータをピーク値のまま走らせているので、実際は後半で力が落ちる。`,
    });

  // ---- 走らせた結果から分かる注意 ----
  const top = topSpeed(cfg, derive(cfg, "continuous"));
  const atTop = evaluate(cfg, d, Math.max(top - 0.05, 0));
  if (atTop.limit === "overspeed") {
    out.push({
      level: "info",
      title: "最高速はモータの最高回転数で決まっている",
      link: "drive",
      short: "最高速はモータの回転数で決まる",
      detail: `${f1(top * 3.6)} km/h でモータが ${f0(atTop.motorSpeed_rpm)} rpm に達する。減速比を小さくすると最高速は伸び、加速は鈍る。`,
    });
  } else if (atTop.limit === "speedLimit") {
    out.push({
      level: "info",
      title: "最高速はプロファイルの速度上限で決まっている",
      link: "drive",
      short: "最高速は速度上限で決まる",
      detail: `上限 ${f0(profile.speedLimit_kmh ?? 0)} km/h。`,
    });
  } else {
    out.push({
      level: "info",
      title: "最高速は駆動力と走行抵抗の釣り合いで決まっている",
      link: "drive",
      short: "最高速は空気抵抗などとの釣り合い",
      detail: `${f1(top * 3.6)} km/h でモータ ${f0(atTop.motorSpeed_rpm)} rpm（最高 ${f0(motor.maxSpeed_rpm)} rpm）。減速比を大きくすると加速が伸びる余地がある。`,
    });
  }

  // 加速中に前輪の荷重がほぼ 0 になる（前輪が浮く）か
  const h = cfg.vehicle.cgHeight_m;
  const L = cfg.vehicle.wheelbase_m;
  if (h && L && h > 0 && L > 0) {
    // 点数が多い（最大30万点）ので、Math.max(...配列) だとスタックがあふれる
    const aMax = result.samples.reduce((m, s) => Math.max(m, s.a), -Infinity);
    const frontFrac = 1 - cfg.vehicle.drivenAxleLoadFraction - (aMax * h) / (cfg.settings.gravity * L);
    if (frontFrac <= 0.05)
      out.push({
        level: "warn",
        title: "加速中に前輪が浮きかける",
        link: "drive",
        short: "前輪が浮きかける",
        detail: `最大加速度 ${f1(aMax)} m/s² で前輪の荷重が ${f0(Math.max(0, frontFrac) * 100)}% まで減る（重心高 ${h} m、ホイールベース ${L} m）。操舵が効かなくなるので、重心を下げる・前に寄せる、または出力を絞る。計算では後輪の荷重を車全体の重さで頭打ちにしている。`,
      });
  }

  const gripShare = result.limitShare.grip ?? 0;
  if (gripShare > 0) {
    out.push({
      level: "info",
      title: "発進時はタイヤのグリップで駆動力が頭打ち",
      link: "drive",
      short: "発進はタイヤのグリップが限界",
      detail: `走行時間の ${f0(gripShare * 100)}% がグリップ限界。この間はトルクを上げても加速は伸びない。`,
    });
  }

  const capWh = battery.capacity_Ah * voc;
  const cRate = result.peakBattCurrent_A / battery.capacity_Ah;
  out.push({
    level: cRate > 10 ? "warn" : "info",
    title: "バッテリの使用量",
      link: "battery",
      short: "電池の使用量",
    detail: `この走行で ${f1(result.energy_Wh)} Wh（容量 ${f0(capWh)} Wh の ${((result.energy_Wh / capWh) * 100).toFixed(2)}%）。ピーク電流は ${f1(cRate)}C。`,
  });

  return out;
}

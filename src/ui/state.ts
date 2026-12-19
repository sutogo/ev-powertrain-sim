// 画面で共有する状態（AppState）。プリセットからの作成と、計算用の構成（SimConfig）への変換。
import { catalog, type BodyStyle, type Preset } from "../data/catalog";
import type { Battery, Inverter, Motor, OutputProfile, SimConfig, SimSettings, Vehicle } from "../sim/types";
import { wireResistance } from "../sim/wiring";
import { cableLengths, cgInfo } from "./layoutcalc";

export interface AppState {
  preset: Preset;
  bodyStyle: BodyStyle;
  motor: Motor;
  inverter: Inverter;
  battery: Battery;
  vehicle: Vehicle;
  profile: OutputProfile;
  settings: SimSettings;
  sprocket: { drive: number; driven: number };
  /** 上面図での部品の置き場所（中心、図の座標）と、駆動輪の荷重を配置から求めるか */
  layout: { pos: Partial<Record<"battery" | "inverter" | "motor", { x: number; y: number }>>; autoAxleLoad: boolean };
  /** 電線の太さ [mm²]（直流＝電池→インバータ、三相＝インバータ→モータ）と、直流側の抵抗を計算に入れるか */
  wiring: { dc_mm2: number; ac_mm2: number; include: boolean; fuse_A?: number | null };
}

export function stateFromPreset(preset: Preset): AppState {
  const motor = catalog.motors.find((m) => m.id === preset.motorId)!;
  const inverter = catalog.inverters.find((m) => m.id === preset.inverterId)!;
  const battery = catalog.batteries.find((m) => m.id === preset.batteryId)!;
  return {
    preset,
    bodyStyle: preset.bodyStyle,
    motor: structuredClone(motor),
    inverter: structuredClone(inverter),
    battery: structuredClone(battery),
    vehicle: structuredClone(preset.vehicle),
    profile: structuredClone(preset.profiles[0]),
    settings: {
      distance_m: preset.distance_m,
      dt_s: 0.01,
      maxTime_s: 60,
      voltageCorrection: true,
      airDensity: 1.2,
      gravity: 9.81,
    },
    sprocket: structuredClone(preset.sprocket),
    layout: { pos: {}, autoAxleLoad: true },
    wiring: preset.bodyStyle === "formula" ? { dc_mm2: 35, ac_mm2: 25, include: true } : { dc_mm2: 25, ac_mm2: 25, include: true },
  };
}

/** 画面の状態から計算用の構成を作る */
export function configOf(s: AppState): SimConfig {
  // 駆動輪の荷重は、部品配置から求めた重心で決める（切り替え可能）
  const vehicle = s.layout?.autoAxleLoad ? { ...s.vehicle, drivenAxleLoadFraction: cgInfo(s).rearFrac } : s.vehicle;
  // 直流ケーブル（＋と−の往復）の抵抗を電池の内部抵抗に足す
  const battery = s.wiring?.include
    ? { ...s.battery, internalResistance_ohm: s.battery.internalResistance_ohm + 2 * wireResistance(cableLengths(s).dc_m, s.wiring.dc_mm2) }
    : s.battery;
  return { motor: s.motor, inverter: s.inverter, battery, vehicle, profile: s.profile, settings: s.settings };
}

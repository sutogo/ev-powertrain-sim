import type { LimitReason } from "../sim/types";

/** 系列色（固定順・使い回さない）。dataviz の参照パレット。ダークは同じ色相を暗い背景向けに選び直した値 */
const SERIES_LIGHT = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
const SERIES_DARK = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];
const INK_LIGHT = { primary: "#191919", secondary: "#666666", grid: "#e7e7e7", axis: "#c2c2c2" };
const INK_DARK = { primary: "#efefef", secondary: "#9c9c9c", grid: "#303030", axis: "#474747" };

/** 今のテーマの色。applyThemeColors で中身を入れ替える（参照はそのまま使える） */
export const SERIES = [...SERIES_LIGHT];
export const INK = { ...INK_LIGHT };

export const LIMIT_LABEL: Record<LimitReason, string> = {
  torqueCurve: "モータ最大トルク",
  powerRegion: "モータ定出力域",
  overspeed: "モータ最高回転数",
  inverterCurrent: "インバータ電流上限",
  profileCurrent: "プロファイル電流上限",
  profileTorque: "プロファイルトルク上限",
  batteryPower: "バッテリ放電上限",
  profilePower: "プロファイル出力上限",
  grip: "タイヤのグリップ",
  speedLimit: "速度上限",
};

/** 制限要因のグループ（帯グラフの色分けは5色まで） */
export type LimitGroup = "motor" | "inverter" | "battery" | "profile" | "grip";

export const LIMIT_GROUP: Record<LimitReason, LimitGroup> = {
  torqueCurve: "motor",
  powerRegion: "motor",
  overspeed: "motor",
  inverterCurrent: "inverter",
  profileCurrent: "profile",
  profileTorque: "profile",
  batteryPower: "battery",
  profilePower: "profile",
  grip: "grip",
  speedLimit: "profile",
};

export const GROUP_ORDER: LimitGroup[] = ["grip", "motor", "inverter", "battery", "profile"];
export const GROUP_LABEL: Record<LimitGroup, string> = {
  grip: "グリップ",
  motor: "モータ特性",
  inverter: "インバータ",
  battery: "バッテリ",
  profile: "プロファイル",
};
export const GROUP_COLOR = {} as Record<LimitGroup, string>;

export function applyThemeColors(dark: boolean): void {
  SERIES.splice(0, SERIES.length, ...(dark ? SERIES_DARK : SERIES_LIGHT));
  Object.assign(INK, dark ? INK_DARK : INK_LIGHT);
  GROUP_ORDER.forEach((g, i) => (GROUP_COLOR[g] = SERIES[i]));
}
applyThemeColors(false);

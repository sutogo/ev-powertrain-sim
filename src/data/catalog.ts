// 部品データ（parts.json）の読み込み。部品を足すときは parts.json を編集する。
import raw from "./parts.json";
import type { Battery, Inverter, Motor, OutputProfile, Vehicle } from "../sim/types";

export type Category = "kart" | "formula";
export type BodyStyle = "kart" | "formula";

type WithCategory<T> = T & { category: Category };

export interface Preset {
  id: string;
  name: string;
  bodyStyle: BodyStyle;
  motorId: string;
  inverterId: string;
  batteryId: string;
  vehicle: Vehicle;
  sprocket: { drive: number; driven: number };
  distance_m: number;
  profiles: OutputProfile[];
}

export interface Catalog {
  motors: WithCategory<Motor>[];
  inverters: WithCategory<Inverter>[];
  batteries: WithCategory<Battery>[];
  presets: Preset[];
}

export const catalog = raw as unknown as Catalog;

export const CATEGORY_LABEL: Record<Category, string> = {
  kart: "カート向け",
  formula: "フォーミュラ向け",
};

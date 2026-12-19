// 自作部品（第2段階）。カタログ値を JSON で足す。ブラウザの localStorage に保存し、JSON ファイルで書き出し・読み込みできる。
// 書式は parts.json の部品と同じ。docs/自作部品のJSON.md を参照。
import { catalog, type Category } from "./catalog";
import type { Battery, Inverter, Motor } from "../sim/types";

export type PartKind = "motor" | "inverter" | "battery";
type WithCat<T> = T & { category: Category; custom?: boolean };
export interface CustomStore {
  motors: WithCat<Motor>[];
  inverters: WithCat<Inverter>[];
  batteries: WithCat<Battery>[];
}

const KEY = "ev-sim-custom-parts";
const LIST: Record<PartKind, keyof CustomStore> = { motor: "motors", inverter: "inverters", battery: "batteries" };
export const KIND_LABEL_JA: Record<PartKind, string> = { motor: "モータ", inverter: "インバータ", battery: "バッテリ" };

/** 部品の種類ごとの必須の数値項目 */
const REQUIRED: Record<PartKind, string[]> = {
  motor: ["peakTorque_Nm", "baseSpeed_rpm", "maxSpeed_rpm", "ratedVoltage_V", "maxVoltage_V", "peakCurrent_A", "efficiency", "mass_kg"],
  inverter: ["minInputVoltage_V", "maxInputVoltage_V", "maxCurrent_A", "efficiency", "mass_kg"],
  battery: ["openCircuitVoltage_V", "minVoltage_V", "capacity_Ah", "internalResistance_ohm", "maxDischargeCurrent_A", "mass_kg"],
};
const OPTIONAL_NUM: Record<PartKind, string[]> = {
  motor: ["noLoadSpeedPerVolt_rpmPerV"],
  inverter: [],
  battery: ["chargeVoltage_V"],
};
/** 0 を許す項目（それ以外は正の値） */
const ZERO_OK = new Set(["minInputVoltage_V", "minVoltage_V", "internalResistance_ohm"]);

const builtinIds = new Set([...catalog.motors, ...catalog.inverters, ...catalog.batteries].map((p) => p.id));
const BASE = { motors: [...catalog.motors], inverters: [...catalog.inverters], batteries: [...catalog.batteries] };

function slug(s: string): string {
  const a = s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return a || Math.random().toString(36).slice(2, 8);
}

/** 1 つの部品を調べて整える。問題があれば errors に理由を足して null を返す */
export function validatePart(kind: PartKind, raw: unknown, errors: string[], where = ""): WithCat<Motor | Inverter | Battery> | null {
  const at = where ? `${where}：` : "";
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    errors.push(`${at}部品がオブジェクトになっていない`);
    return null;
  }
  const o = raw as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim() : "";
  if (!name) {
    errors.push(`${at}name（名前）がない`);
    return null;
  }
  const label = `${at}${KIND_LABEL_JA[kind]}「${name}」`;
  const out: Record<string, unknown> = { ...o, name };
  let ok = true;
  for (const k of REQUIRED[kind]) {
    const v = o[k];
    if (typeof v !== "number" || !Number.isFinite(v)) {
      errors.push(`${label}：${k} が数値でない`);
      ok = false;
    } else if (v < 0 || (v === 0 && !ZERO_OK.has(k))) {
      errors.push(`${label}：${k} は${ZERO_OK.has(k) ? "0以上" : "正の値"}にする`);
      ok = false;
    }
  }
  for (const k of OPTIONAL_NUM[kind]) {
    const v = o[k];
    if (v == null) delete out[k];
    else if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
      errors.push(`${label}：${k} は正の数値にする（使わないなら書かない）`);
      ok = false;
    }
  }
  if (typeof o.efficiency === "number" && o.efficiency > 1) {
    errors.push(`${label}：efficiency は 0〜1（例：0.92）`);
    ok = false;
  }
  if (kind === "motor") {
    if (!["BLDC", "PMSM", "IM"].includes(String(o.type ?? "PMSM"))) {
      errors.push(`${label}：type は BLDC・PMSM・IM のどれか`);
      ok = false;
    }
    out.type = o.type ?? "PMSM";
    if ((o.baseSpeed_rpm as number) > (o.maxSpeed_rpm as number)) {
      errors.push(`${label}：baseSpeed_rpm が maxSpeed_rpm より大きい`);
      ok = false;
    }
    if (o.torqueCurve != null) {
      const c = o.torqueCurve;
      const good =
        Array.isArray(c) &&
        c.length >= 2 &&
        c.every((p, i) => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === "number" && Number.isFinite(x) && x >= 0) && (i === 0 || p[0] > c[i - 1][0]));
      if (!good) {
        errors.push(`${label}：torqueCurve は [[回転数, トルク], …] を回転数の小さい順に2点以上`);
        ok = false;
      }
    }
  }
  if (kind === "inverter" && (o.minInputVoltage_V as number) >= (o.maxInputVoltage_V as number)) {
    errors.push(`${label}：minInputVoltage_V が maxInputVoltage_V 以上`);
    ok = false;
  }
  if (kind === "battery" && (o.minVoltage_V as number) >= (o.openCircuitVoltage_V as number)) {
    errors.push(`${label}：minVoltage_V が openCircuitVoltage_V 以上`);
    ok = false;
  }
  if (!ok) return null;
  out.category = o.category === "formula" ? "formula" : "kart";
  let id = typeof o.id === "string" && o.id.trim() ? o.id.trim() : slug(name);
  if (!id.startsWith("custom-")) id = `custom-${id}`;
  if (builtinIds.has(id)) id = `${id}-2`;
  out.id = id;
  out.custom = true;
  delete out.kind;
  return out as unknown as WithCat<Motor | Inverter | Battery>;
}

const KIND_ALIAS: Record<string, PartKind> = { motor: "motor", motors: "motor", inverter: "inverter", inverters: "inverter", battery: "battery", batteries: "battery" };

/**
 * JSON の文字列から部品を取り出す。受け付ける形：
 * ① { "motors": [...], "inverters": [...], "batteries": [...] }（parts.json と同じ。presets などは無視）
 * ② [{ "kind": "motor", ... }, ...]　③ { "kind": "battery", ... }
 */
export function parseCustomJson(text: string): { store: CustomStore; errors: string[] } {
  const store: CustomStore = { motors: [], inverters: [], batteries: [] };
  const errors: string[] = [];
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { store, errors: [`JSON として読めない：${(e as Error).message}`] };
  }
  const push = (kind: PartKind, raw: unknown, where: string) => {
    const p = validatePart(kind, raw, errors, where);
    if (p) (store[LIST[kind]] as unknown[]).push(p);
  };
  const withKind = (raw: unknown, where: string) => {
    const k = KIND_ALIAS[String((raw as { kind?: unknown })?.kind ?? "")];
    if (!k) errors.push(`${where}："kind" に motor・inverter・battery のどれかを書く`);
    else push(k, raw, where);
  };
  if (Array.isArray(data)) data.forEach((r, i) => withKind(r, `${i + 1}番目`));
  else if (data && typeof data === "object" && "kind" in data) withKind(data, "部品");
  else if (data && typeof data === "object") {
    let any = false;
    for (const [key, kind] of [["motors", "motor"], ["inverters", "inverter"], ["batteries", "battery"]] as const) {
      const arr = (data as Record<string, unknown>)[key];
      if (arr == null) continue;
      any = true;
      if (!Array.isArray(arr)) errors.push(`"${key}" は配列にする`);
      else arr.forEach((r, i) => push(kind, r, `${key} の ${i + 1}番目`));
    }
    if (!any) errors.push(`"motors"・"inverters"・"batteries" のどれも無い`);
  } else errors.push("部品が見つからない");
  return { store, errors };
}

// ---------------- 保存と反映 ----------------
export function loadCustom(): CustomStore {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return parseCustomJson(raw).store;
  } catch {
    /* 壊れていたら空とみなす */
  }
  return { motors: [], inverters: [], batteries: [] };
}

function saveStore(s: CustomStore): void {
  localStorage.setItem(KEY, JSON.stringify(s, null, 2));
}

/** カタログ（catalog.motors など）に自作部品を足し直す。配列はその場で入れ替える */
export function applyCustom(s: CustomStore = loadCustom()): void {
  catalog.motors.splice(0, catalog.motors.length, ...BASE.motors, ...s.motors);
  catalog.inverters.splice(0, catalog.inverters.length, ...BASE.inverters, ...s.inverters);
  catalog.batteries.splice(0, catalog.batteries.length, ...BASE.batteries, ...s.batteries);
}

/** 部品を足す（同じ id があれば置き換え）。保存した部品を返す */
export function addCustom(kind: PartKind, part: object): { part: WithCat<Motor | Inverter | Battery> | null; errors: string[] } {
  const errors: string[] = [];
  const p = validatePart(kind, part, errors);
  if (!p) return { part: null, errors };
  const s = loadCustom();
  const list = s[LIST[kind]] as { id: string }[];
  const i = list.findIndex((x) => x.id === p.id);
  if (i >= 0) list[i] = p;
  else list.push(p);
  saveStore(s);
  applyCustom(s);
  return { part: p, errors };
}

export function mergeCustom(add: CustomStore): number {
  const s = loadCustom();
  let n = 0;
  for (const key of ["motors", "inverters", "batteries"] as const) {
    const list = s[key] as { id: string }[];
    for (const p of add[key] as { id: string }[]) {
      const i = list.findIndex((x) => x.id === p.id);
      if (i >= 0) list[i] = p;
      else list.push(p);
      n++;
    }
  }
  saveStore(s);
  applyCustom(s);
  return n;
}

export function removeCustom(kind: PartKind, id: string): void {
  const s = loadCustom();
  (s[LIST[kind]] as { id: string }[]).splice(0, Infinity, ...(s[LIST[kind]] as { id: string }[]).filter((p) => p.id !== id));
  saveStore(s);
  applyCustom(s);
}

export function customCount(): number {
  const s = loadCustom();
  return s.motors.length + s.inverters.length + s.batteries.length;
}

export function exportCustomJson(): string {
  const s = loadCustom();
  const strip = <T extends object>(arr: T[]) => arr.map((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== "custom")));
  return JSON.stringify({ motors: strip(s.motors), inverters: strip(s.inverters), batteries: strip(s.batteries) }, null, 2) + "\n";
}

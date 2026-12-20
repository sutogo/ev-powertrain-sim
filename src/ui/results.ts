// 詳細画面の結果：数値のカード、加速を決めていた要因の帯、電気的な整合チェックの一覧。
import type { CheckItem } from "../sim/checks";
import type { LimitReason, SimConfig, SimResult } from "../sim/types";
import { $ } from "./html";
import { GROUP_COLOR, GROUP_LABEL, GROUP_ORDER, LIMIT_GROUP, LIMIT_LABEL, type LimitGroup } from "./labels";

export const fmt = (x: number | null, d = 2) => (x == null ? "—" : x.toFixed(d));

function card(k: string, v: string, unit: string, sub = "", hero = false): string {
  return `<div class="card${hero ? " hero" : ""}"><div class="k">${k}</div><div class="v">${v}<small>${unit}</small></div>${sub ? `<div class="sub">${sub}</div>` : ""}</div>`;
}

export function renderCards(r: SimResult, cfg: SimConfig): void {
  const D = cfg.settings.distance_m;
  const zero = r.zeroTo.filter((z) => z.t_s != null).slice(0, 3);
  const zeroText = zero.length ? zero.map((z) => `0–${z.kmh}: ${z.t_s!.toFixed(2)} s`).join(" / ") : "20 km/h に届かず";
  const capWh = cfg.battery.capacity_Ah * cfg.battery.openCircuitVoltage_V;
  $("results").innerHTML = [
    card(`${D} m タイム`, r.timeToDistance_s == null ? "届かず" : r.timeToDistance_s.toFixed(2), r.timeToDistance_s == null ? "" : "s", zeroText, true),
    card(r.timeToDistance_s == null ? "走行中の最高速" : `${D} m 地点の車速`, fmt(r.maxSpeedInRun_kmh, 1), "km/h"),
    card("最高速（長い直線）", fmt(r.topSpeed_kmh, 1), "km/h", "駆動力と走行抵抗の釣り合い"),
    card("消費電力量", fmt(r.energy_Wh, 1), "Wh", `容量の ${((r.energy_Wh / capWh) * 100).toFixed(2)}%`),
    card("ピーク バッテリ電流", fmt(r.peakBattCurrent_A, 0), "A", `ピーク出力 ${r.peakBattPower_kW.toFixed(1)} kW`),
    card("最低 端子電圧", fmt(r.minBattVoltage_V, 1), "V", `開放電圧 ${cfg.battery.openCircuitVoltage_V} V`),
    card("ピーク モータ相電流", fmt(r.peakMotorCurrent_A, 0), "A", "Kt からの推定"),
    card("総質量", fmt(r.totalMass_kg, 1), "kg", "ドライバ・部品込み"),
  ].join("");
}

export function renderLimits(r: SimResult): void {
  const byGroup: Partial<Record<LimitGroup, { share: number; parts: [LimitReason, number][] }>> = {};
  for (const [k, share] of Object.entries(r.limitShare) as [LimitReason, number][]) {
    const g = LIMIT_GROUP[k];
    const e = (byGroup[g] ??= { share: 0, parts: [] });
    e.share += share;
    e.parts.push([k, share]);
  }
  const groups = GROUP_ORDER.filter((g) => (byGroup[g]?.share ?? 0) > 0.001);
  const bar = groups
    .map((g) => `<div style="flex:${byGroup[g]!.share};background:${GROUP_COLOR[g]}" title="${GROUP_LABEL[g]} ${(byGroup[g]!.share * 100).toFixed(0)}%"></div>`)
    .join("");
  const legend = groups
    .map((g) => {
      const e = byGroup[g]!;
      const detail = e.parts.length > 1 || LIMIT_LABEL[e.parts[0][0]] !== GROUP_LABEL[g] ? `（${e.parts.map(([k, s]) => `${LIMIT_LABEL[k]} ${(s * 100).toFixed(0)}%`).join("・")}）` : "";
      return `<span><i style="background:${GROUP_COLOR[g]}"></i>${GROUP_LABEL[g]} ${(e.share * 100).toFixed(0)}%${detail}</span>`;
    })
    .join("");
  $("limits").innerHTML = `<div class="title">加速を決めていた要因（走行時間に占める割合）</div><div class="bar">${bar}</div><div class="legend">${legend}</div>`;
}

const ICON = { error: "!", warn: "!", info: "i", ok: "✓" };
const LEVEL_LABEL = { error: "エラー", warn: "注意", info: "情報", ok: "OK" };

export function renderChecks(all: CheckItem[]): void {
  const order = { error: 0, warn: 1, info: 3, ok: 2 };
  const items = [...all].sort((a, b) => order[a.level] - order[b.level]);
  $("checks").innerHTML = items
    .map(
      (c) =>
        `<li class="${c.level}"><span class="ic" aria-label="${LEVEL_LABEL[c.level]}">${ICON[c.level]}</span><span class="t">${c.title}</span><span class="d">${c.detail}</span></li>`,
    )
    .join("");
}

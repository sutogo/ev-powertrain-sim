// 構成の比較（第2段階）：今の構成を写し取り、替えたあとの構成との差を表にする。
import { simulate } from "../sim/simulate";
import type { SimConfig, SimResult } from "../sim/types";
import { $, esc } from "./html";
import { fmt } from "./results";
import { configOf, type AppState } from "./state";

/** 比較用に残した構成。今の構成と重ねて表示する */
export interface CompareSnap {
  state: AppState;
  cfg: SimConfig;
  result: SimResult;
  label: string;
}

/** 部品名から「仮：」とかっこ書きを除く */
export const shortName = (name: string) => name.replace(/^仮：/, "").replace(/（.*）$/, "");

/** 今の構成を写し取って計算しておく */
export function snap(s: AppState): CompareSnap {
  const copy: AppState = structuredClone(s);
  const cfg = configOf(copy);
  return { state: copy, cfg, result: simulate(cfg), label: `${shortName(copy.motor.name)} ＋ ${shortName(copy.battery.name)}` };
}

export function renderCompareTable(cmp: CompareSnap | null, r: SimResult, cfg: SimConfig): void {
  $("cmp-swap").hidden = $("cmp-clear").hidden = !cmp;
  $("cmp-save").textContent = cmp ? "今の構成で比較を置き換える" : "今の構成を比較用に残す";
  const box = $("cmp-table");
  if (!cmp) {
    box.innerHTML = `<p class="muted">今の構成を残しておくと、部品を変えたあとの構成と重ねて比べられる。グラフでは比較が<b>破線</b>、走行画面では半透明の「比較」車になる。</p>`;
    return;
  }
  const b = cmp.result;
  const bc = cmp.cfg;
  const diff = (a: number | null, c: number | null, d: number, unit: string, lowerIsBetter: boolean | null) => {
    if (a == null || c == null) return "—";
    const dv = a - c;
    if (Math.abs(dv) < 0.5 * 10 ** -d) return "同じ";
    const better = lowerIsBetter == null ? "" : (dv < 0) === lowerIsBetter ? "（良い）" : "（悪い）";
    return `${dv > 0 ? "+" : "−"}${Math.abs(dv).toFixed(d)} ${unit}${better}`;
  };
  const row = (k: string, a: string, c: string, d: string) => `<tr><th>${k}</th><td>${a}</td><td>${c}</td><td>${d}</td></tr>`;
  const sameDist = cfg.settings.distance_m === bc.settings.distance_m;
  const capA = cfg.battery.capacity_Ah * cfg.battery.openCircuitVoltage_V;
  box.innerHTML = `<p class="muted small">比較：${esc(cmp.label)}</p><table class="cmp">
    <thead><tr><th></th><th>今の構成</th><th>比較（破線）</th><th>差（今 − 比較）</th></tr></thead><tbody>
    ${row(sameDist ? `${cfg.settings.distance_m} m タイム` : "指定距離のタイム", `${fmt(r.timeToDistance_s, 2)} s${sameDist ? "" : `（${cfg.settings.distance_m} m）`}`, `${fmt(b.timeToDistance_s, 2)} s${sameDist ? "" : `（${bc.settings.distance_m} m）`}`, sameDist ? diff(r.timeToDistance_s, b.timeToDistance_s, 2, "s", true) : "距離が違う")}
    ${row("最高速", `${fmt(r.topSpeed_kmh, 1)} km/h`, `${fmt(b.topSpeed_kmh, 1)} km/h`, diff(r.topSpeed_kmh, b.topSpeed_kmh, 1, "km/h", false))}
    ${row("消費電力量", `${fmt(r.energy_Wh, 1)} Wh`, `${fmt(b.energy_Wh, 1)} Wh`, diff(r.energy_Wh, b.energy_Wh, 1, "Wh", null))}
    ${row("ピーク バッテリ電流", `${fmt(r.peakBattCurrent_A, 0)} A`, `${fmt(b.peakBattCurrent_A, 0)} A`, diff(r.peakBattCurrent_A, b.peakBattCurrent_A, 0, "A", null))}
    ${row("総質量", `${fmt(r.totalMass_kg, 1)} kg`, `${fmt(b.totalMass_kg, 1)} kg`, diff(r.totalMass_kg, b.totalMass_kg, 1, "kg", true))}
    ${row("電池の容量", `${(capA / 1000).toFixed(2)} kWh`, `${((bc.battery.capacity_Ah * bc.battery.openCircuitVoltage_V) / 1000).toFixed(2)} kWh`, "")}
    ${row("モータ", esc(shortName(cfg.motor.name)), esc(shortName(bc.motor.name)), cfg.motor.id === bc.motor.id ? "同じ" : "違う")}
    ${row("インバータ", esc(shortName(cfg.inverter.name)), esc(shortName(bc.inverter.name)), cfg.inverter.id === bc.inverter.id ? "同じ" : "違う")}
    ${row("バッテリ", esc(shortName(cfg.battery.name)), esc(shortName(bc.battery.name)), cfg.battery.id === bc.battery.id ? "同じ" : "違う")}
    ${row("ギア比", cfg.vehicle.gearRatio.toFixed(2), bc.vehicle.gearRatio.toFixed(2), diff(cfg.vehicle.gearRatio, bc.vehicle.gearRatio, 2, "", null))}
    ${row("出力", esc(cfg.profile.name), esc(bc.profile.name), cfg.profile.id === bc.profile.id ? "同じ" : "違う")}
    </tbody></table>`;
}

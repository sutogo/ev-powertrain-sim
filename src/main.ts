import "./style.css";
import { catalog } from "./data/catalog";
import { checkConfig } from "./sim/checks";
import { compare, parseMeasuredCsv, resultToCsv, type MeasuredData } from "./sim/measured";
import { derive, sampleAt, simulate } from "./sim/simulate";
import type { LimitReason, SimConfig, SimResult } from "./sim/types";
import { ChartSet } from "./ui/charts";
import type { CheckItem } from "./sim/checks";
import { EasyView } from "./ui/easy";
import { renderForm, stateFromPreset, type AppState } from "./ui/form";
import { getThemePref, isDark, onThemeChange, setThemePref, type ThemePref } from "./ui/theme";
import { applyThemeColors, GROUP_COLOR, GROUP_LABEL, GROUP_ORDER, LIMIT_GROUP, LIMIT_LABEL, type LimitGroup } from "./ui/labels";
import { TrackView } from "./ui/track";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let state: AppState = stateFromPreset(catalog.presets[0]);
let result: SimResult | null = null;
let measured: MeasuredData | null = null;

type Mode = "easy" | "detail";
let mode: Mode = localStorage.getItem("ev-sim-mode") === "detail" ? "detail" : "easy";

const easy = new EasyView($("easy"), {
  getState: () => state,
  onChange: () => scheduleRecompute(),
  showDetail: () => setMode("detail"),
});

const track = new TrackView($<HTMLCanvasElement>("track"));
const charts = new ChartSet({
  speed: $<HTMLCanvasElement>("c-speed"),
  current: $<HTMLCanvasElement>("c-current"),
  power: $<HTMLCanvasElement>("c-power"),
  voltage: $<HTMLCanvasElement>("c-voltage"),
  traction: $<HTMLCanvasElement>("c-traction"),
  torque: $<HTMLCanvasElement>("c-torque"),
});

// ---------------- プリセット ----------------
function renderPresetTabs(): void {
  const nav = $("presets");
  nav.replaceChildren();
  for (const p of catalog.presets) {
    const b = document.createElement("button");
    b.textContent = p.name;
    b.setAttribute("aria-pressed", String(p.id === state.preset.id));
    b.addEventListener("click", () => {
      if (p.id === state.preset.id) return;
      state = stateFromPreset(p);
      renderPresetTabs();
      renderMode();
      playback.t = 0;
      playback.playing = false;
      recompute();
    });
    nav.append(b);
  }
}

// ---------------- 計算 ----------------
function config(): SimConfig {
  return {
    motor: state.motor,
    inverter: state.inverter,
    battery: state.battery,
    vehicle: state.vehicle,
    profile: state.profile,
    settings: state.settings,
  };
}

let timer = 0;
function scheduleRecompute(): void {
  clearTimeout(timer);
  timer = window.setTimeout(recompute, 60);
}

function recompute(): void {
  const cfg = config();
  if (cfg.settings.dt_s <= 0 || cfg.settings.distance_m <= 0 || cfg.vehicle.gearRatio <= 0 || cfg.vehicle.tireDiameter_mm <= 0) return;
  result = simulate(cfg);
  const tm = document.getElementById("total-mass");
  if (tm) tm.textContent = derive(cfg).totalMass_kg.toFixed(1);
  renderCards(result, cfg);
  renderLimits(result);
  const items = checkConfig(cfg, result);
  renderChecks(items);
  if (mode === "easy") easy.update(result, items);
  renderCompare();
  charts.update(cfg, result, measured);
  track.setRun(cfg.settings.distance_m, state.bodyStyle, cfg.vehicle.tireDiameter_mm);
  playback.t = Math.min(playback.t, endTime());
  drawFrame();
}

// ---------------- 結果の表示 ----------------
const fmt = (x: number | null, d = 2) => (x == null ? "—" : x.toFixed(d));

function card(k: string, v: string, unit: string, sub = "", hero = false): string {
  return `<div class="card${hero ? " hero" : ""}"><div class="k">${k}</div><div class="v">${v}<small>${unit}</small></div>${sub ? `<div class="sub">${sub}</div>` : ""}</div>`;
}

function renderCards(r: SimResult, cfg: SimConfig): void {
  const D = cfg.settings.distance_m;
  const zero = r.zeroTo.filter((z) => z.t_s != null).slice(0, 3);
  const zeroText = zero.length ? zero.map((z) => `0–${z.kmh}: ${z.t_s!.toFixed(2)} s`).join(" / ") : "20 km/h に届かず";
  const capWh = cfg.battery.capacity_Ah * cfg.battery.openCircuitVoltage_V;
  $("results").innerHTML = [
    card(`${D} m タイム`, r.timeToDistance_s == null ? "届かず" : r.timeToDistance_s.toFixed(2), r.timeToDistance_s == null ? "" : "s", zeroText, true),
    card(`${D} m 地点の車速`, fmt(r.maxSpeedInRun_kmh, 1), "km/h"),
    card("最高速（長い直線）", fmt(r.topSpeed_kmh, 1), "km/h", "駆動力と走行抵抗の釣り合い"),
    card("消費電力量", fmt(r.energy_Wh, 1), "Wh", `容量の ${((r.energy_Wh / capWh) * 100).toFixed(2)}%`),
    card("ピーク バッテリ電流", fmt(r.peakBattCurrent_A, 0), "A", `ピーク出力 ${r.peakBattPower_kW.toFixed(1)} kW`),
    card("最低 端子電圧", fmt(r.minBattVoltage_V, 1), "V", `開放電圧 ${cfg.battery.openCircuitVoltage_V} V`),
    card("ピーク モータ相電流", fmt(r.peakMotorCurrent_A, 0), "A", "Kt からの推定"),
    card("総質量", fmt(r.totalMass_kg, 1), "kg", "ドライバ・部品込み"),
  ].join("");
}

function renderLimits(r: SimResult): void {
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

function renderChecks(all: CheckItem[]): void {
  const order = { error: 0, warn: 1, info: 3, ok: 2 };
  const items = [...all].sort((a, b) => order[a.level] - order[b.level]);
  $("checks").innerHTML = items
    .map(
      (c) =>
        `<li class="${c.level}"><span class="ic" aria-label="${LEVEL_LABEL[c.level]}">${ICON[c.level]}</span><span class="t">${c.title}</span><span class="d">${c.detail}</span></li>`,
    )
    .join("");
}

function renderCompare(): void {
  const box = $("compare");
  $("clear-csv").hidden = !measured;
  if (!measured || !result) return;
  const c = compare(result, measured, state.settings.distance_m);
  const row = (k: string, v: string) => `<tr><th>${k}</th><td>${v}</td></tr>`;
  const dt = c.measuredTimeToDistance_s != null && c.simTimeToDistance_s != null ? c.simTimeToDistance_s - c.measuredTimeToDistance_s : null;
  box.innerHTML = `<p class="muted">読み込んだ列：${measured.columns.join("、")}（${measured.t.length} 行）</p><table>
    ${row(`${state.settings.distance_m} m タイム（実測）`, `${fmt(c.measuredTimeToDistance_s)} s`)}
    ${row(`${state.settings.distance_m} m タイム（計算）`, `${fmt(c.simTimeToDistance_s)} s${dt != null ? `（差 ${dt >= 0 ? "+" : ""}${dt.toFixed(2)} s、${((dt / c.measuredTimeToDistance_s!) * 100).toFixed(1)}%）` : ""}`)}
    ${row("車速の差（RMS）", c.speedRmse_kmh == null ? "—" : `${c.speedRmse_kmh.toFixed(2)} km/h`)}
    ${row("バッテリ電流の差（RMS）", c.currentRmse_A == null ? "—" : `${c.currentRmse_A.toFixed(1)} A`)}
  </table>`;
}

// ---------------- 再生 ----------------
const playback = { t: 0, playing: false, rate: 1, lastFrame: 0 };
const endTime = () => (result ? result.samples[result.samples.length - 1].t : 0);

function drawFrame(): void {
  if (!result) return;
  const end = endTime();
  const s = sampleAt(result.samples, playback.t);
  const finished = playback.t >= end - 1e-9 && result.timeToDistance_s != null;
  track.draw(s, finished, result.timeToDistance_s);
  const g = LIMIT_GROUP[s.limit];
  $("hud").innerHTML = mode === "easy"
    ? `<span class="k">車速</span><span class="v big">${(s.v * 3.6).toFixed(1)} <small>km/h</small></span>
       <span class="k">距離</span><span class="v">${s.x.toFixed(1)} m</span>`
    : `
    <span class="k">車速</span><span class="v big">${(s.v * 3.6).toFixed(1)} <small>km/h</small></span>
    <span class="k">距離</span><span class="v">${s.x.toFixed(1)} m</span>
    <span class="k">バッテリ電流</span><span class="v">${s.battCurrent_A.toFixed(0)} A</span>
    <span class="k">端子電圧</span><span class="v">${s.battVoltage_V.toFixed(1)} V</span>
    <span class="k">バッテリ出力</span><span class="v">${s.battPower_kW.toFixed(2)} kW</span>
    <span class="k">モータ</span><span class="v">${s.motorSpeed_rpm.toFixed(0)} rpm / ${s.motorTorque_Nm.toFixed(1)} Nm</span>
    <span class="lim"><i style="background:${GROUP_COLOR[g]}"></i>制限：${LIMIT_LABEL[s.limit]}</span>`;
  $("clock").textContent = `${playback.t.toFixed(2)} s`;
  $<HTMLInputElement>("scrub").value = String(end > 0 ? Math.round((playback.t / end) * 1000) : 0);
  charts.setCursor(playback.t, s.v * 3.6, s.motorSpeed_rpm);
  $("play").textContent = playback.playing ? "❚❚ 一時停止" : finished ? "▶ もう一度" : "▶ 走らせる";
}

function tick(now: number): void {
  if (!playback.playing) return;
  const dt = Math.min(0.1, (now - playback.lastFrame) / 1000);
  playback.lastFrame = now;
  playback.t += dt * playback.rate;
  if (playback.t >= endTime()) {
    playback.t = endTime();
    playback.playing = false;
  }
  drawFrame();
  if (playback.playing) requestAnimationFrame(tick);
}

function play(): void {
  if (playback.t >= endTime()) playback.t = 0;
  playback.playing = true;
  playback.lastFrame = performance.now();
  requestAnimationFrame(tick);
}

$("play").addEventListener("click", () => {
  if (playback.playing) {
    playback.playing = false;
    drawFrame();
  } else play();
});
$("restart").addEventListener("click", () => {
  playback.t = 0;
  play();
});
$<HTMLInputElement>("scrub").addEventListener("input", (e) => {
  playback.playing = false;
  playback.t = (Number((e.target as HTMLInputElement).value) / 1000) * endTime();
  drawFrame();
});
$<HTMLSelectElement>("rate").addEventListener("change", (e) => {
  playback.rate = Number((e.target as HTMLSelectElement).value);
});

// ---------------- 実測CSV・書き出し ----------------
$<HTMLInputElement>("csv").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    measured = parseMeasuredCsv(await file.text());
    track.setGhost(measured.x ? { t: measured.t, x: measured.x } : null);
    recompute();
  } catch (err) {
    $("compare").innerHTML = `<p style="color:var(--critical)">読み込めませんでした：${(err as Error).message}</p>`;
  }
  input.value = "";
});
$("clear-csv").addEventListener("click", () => {
  measured = null;
  track.setGhost(null);
  $("compare").innerHTML = `<p class="muted">実測データを消しました。</p>`;
  recompute();
});
$("export").addEventListener("click", () => {
  if (!result) return;
  const blob = new Blob(["﻿" + resultToCsv(result)], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `sim_${state.preset.id}_${state.settings.distance_m}m.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
});

// ---------------- 画面の切り替え ----------------
function renderMode(): void {
  $("easy").hidden = mode !== "easy";
  $("detail").hidden = mode !== "detail";
  document.querySelectorAll<HTMLButtonElement>("#modes [data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
  // 走行画面は1つだけ。表示中の画面へ移す
  const box = $("stage-box");
  if (mode === "easy") {
    easy.render();
    $("easy-stage").append(box);
  } else {
    renderForm($("form"), state, scheduleRecompute);
    $("view").prepend(box);
  }
}

function setMode(m: Mode): void {
  if (m === mode) return;
  mode = m;
  localStorage.setItem("ev-sim-mode", m);
  renderMode();
  recompute();
  window.scrollTo(0, 0);
}
document.querySelectorAll<HTMLButtonElement>("#modes [data-mode]").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode as Mode)));

// ---------------- 明るさ（ダークモード） ----------------
const THEME_LABEL: Record<ThemePref, string> = { auto: "◐ 自動", light: "☀ ライト", dark: "☾ ダーク" };
const NEXT_THEME: Record<ThemePref, ThemePref> = { auto: "light", light: "dark", dark: "auto" };
function applyTheme(dark: boolean): void {
  applyThemeColors(dark);
  charts.retheme();
  track.setDark(dark);
  $("theme").textContent = THEME_LABEL[getThemePref()];
  $("theme").setAttribute("aria-label", `画面の明るさ：${THEME_LABEL[getThemePref()].slice(2)}（押すと切り替え）`);
  if (result) recompute();
}
onThemeChange(applyTheme);
$("theme").addEventListener("click", () => setThemePref(NEXT_THEME[getThemePref()]));
applyTheme(isDark());

// ---------------- 起動 ----------------
renderPresetTabs();
renderMode();
recompute();

import "./style.css";
import { catalog } from "./data/catalog";
import { checkConfig } from "./sim/checks";
import { resultToCsv, type MeasuredData } from "./sim/measured";
import { Gate1View } from "./ui/gate1";
import { derive, simulate } from "./sim/simulate";
import type { SimResult } from "./sim/types";
import { ChartSet } from "./ui/charts";
import { renderCompareTable, shortName, snap, type CompareSnap } from "./ui/compare";
import { EasyView } from "./ui/easy";
import { LapView } from "./ui/lap";
import { renderForm } from "./ui/form";
import { $ } from "./ui/html";
import { Playback } from "./ui/playback";
import { renderCards, renderChecks, renderLimits } from "./ui/results";
import { configOf, stateFromPreset, type AppState } from "./ui/state";
import { getThemePref, isDark, onThemeChange, setThemePref, type ThemePref } from "./ui/theme";
import { applyThemeColors } from "./ui/labels";
import { TrackView } from "./ui/track";

import { applyCustom } from "./data/custom";
applyCustom(); // 保存してある自作部品をカタログに足す

let state: AppState = stateFromPreset(catalog.presets[0]);
let result: SimResult | null = null;
let measured: MeasuredData | null = null;

type Mode = "easy" | "detail" | "lap";
const savedMode = localStorage.getItem("ev-sim-mode");
let mode: Mode = savedMode === "detail" || savedMode === "lap" ? savedMode : "easy";

const lapView = new LapView($("lap"), {
  getConfig: () => config(),
  getCategory: () => state.preset.bodyStyle,
  partsLabel: () => [state.motor, state.inverter, state.battery].map((p) => shortName(p.name)).join(" ＋ "),
});

const easy = new EasyView($("easy"), {
  getState: () => state,
  onChange: () => scheduleRecompute(),
  showDetail: () => setMode("detail"),
  saveCompare: () => saveCompare(),
  clearCompare: () => clearCompare(),
  swapCompare: () => swapCompare(),
});

// ゲート1：実測との答え合わせ（詳細画面）
const gate1 = new Gate1View($("gate1"), {
  getConfig: () => config(),
  onShownChange: (m) => {
    measured = m;
    track.setGhost(m?.x ? { t: m.t, x: m.x } : null);
    recompute();
  },
  applyFit: (p) => {
    if (p.tireFriction != null) state.vehicle.tireFriction = Math.round(p.tireFriction * 1000) / 1000;
    if (p.rollingResistance != null) state.vehicle.rollingResistance = Math.round(p.rollingResistance * 10000) / 10000;
    if (p.dragScale != null) state.vehicle.dragCoefficient = Math.round(state.vehicle.dragCoefficient * p.dragScale * 1000) / 1000;
    if (p.effScale != null) state.motor.efficiency = Math.round(Math.min(0.99, state.motor.efficiency * p.effScale) * 1000) / 1000;
    if (p.resistanceScale != null) state.battery.internalResistance_ohm = Math.round(state.battery.internalResistance_ohm * p.resistanceScale * 100000) / 100000;
    if (p.dischargeScale != null) state.battery.maxDischargeCurrent_A = Math.round(state.battery.maxDischargeCurrent_A * p.dischargeScale);
    renderForm($("form"), state, scheduleRecompute);
    recompute();
  },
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

const playback = new Playback({
  getResult: () => result,
  getRival: () => cmp?.result ?? null,
  isBrief: () => mode === "easy",
  track,
  charts,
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
      playback.reset();
      recompute();
    });
    nav.append(b);
  }
}

// ---------------- 計算 ----------------
const config = () => configOf(state);

// ---------------- 構成の比較（第2段階） ----------------
let cmp: CompareSnap | null = null;

function setCompare(c: CompareSnap | null): void {
  cmp = c;
  track.setRival(c ? { t: c.result.samples.map((s) => s.t), x: c.result.samples.map((s) => s.x) } : null);
}
function saveCompare(): void {
  setCompare(snap(state));
  recompute();
}
function clearCompare(): void {
  setCompare(null);
  recompute();
}
function swapCompare(): void {
  if (!cmp) return;
  const mine = snap(state);
  state = cmp.state;
  setCompare(mine);
  renderPresetTabs();
  renderMode();
  recompute();
}

$("cmp-save").addEventListener("click", saveCompare);
$("cmp-clear").addEventListener("click", clearCompare);
$("cmp-swap").addEventListener("click", swapCompare);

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
  renderCompareTable(cmp, result, cfg);
  if (mode === "easy") easy.update(result, items, cmp ? { result: cmp.result, label: cmp.label } : null);
  if (mode === "lap") lapView.update();
  gate1.update(result);
  charts.update(cfg, result, measured, cmp ? { cfg: cmp.cfg, result: cmp.result } : null);
  track.setRun(cfg.settings.distance_m, state.bodyStyle, cfg.vehicle.tireDiameter_mm);
  playback.refresh();
}

// ---------------- 実測CSV・書き出し ----------------
document.addEventListener("export-csv", () => {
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
  $("lap").hidden = mode !== "lap";
  if (mode !== "lap") lapView.stop();
  document.querySelectorAll<HTMLButtonElement>("#modes [data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
  // 走行画面は1つだけ。表示中の画面へ移す
  const box = $("stage-box");
  if (mode === "easy") {
    easy.render();
    $("easy-stage").append(box);
  } else if (mode === "lap") {
    lapView.render();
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
  lapView.retheme();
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

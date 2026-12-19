// 左側の入力フォーム。状態（AppState）を直接書き換え、変更のたびに onChange を呼ぶ。
import { CATEGORY_LABEL, catalog, type BodyStyle, type Category, type Preset } from "../data/catalog";
import type { Battery, Inverter, Motor, OutputProfile, SimSettings, Vehicle } from "../sim/types";
import { addCustom, customCount, exportCustomJson, mergeCustom, parseCustomJson, removeCustom, type PartKind } from "../data/custom";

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

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

export function stateFromPreset(preset: Preset): AppState {
  const motor = catalog.motors.find((m) => m.id === preset.motorId)!;
  const inverter = catalog.inverters.find((m) => m.id === preset.inverterId)!;
  const battery = catalog.batteries.find((m) => m.id === preset.batteryId)!;
  return {
    preset,
    bodyStyle: preset.bodyStyle,
    motor: clone(motor),
    inverter: clone(inverter),
    battery: clone(battery),
    vehicle: clone(preset.vehicle),
    profile: clone(preset.profiles[0]),
    settings: {
      distance_m: preset.distance_m,
      dt_s: 0.01,
      maxTime_s: 60,
      voltageCorrection: true,
      airDensity: 1.2,
      gravity: 9.81,
    },
    sprocket: clone(preset.sprocket),
    layout: { pos: {}, autoAxleLoad: true },
    wiring: preset.bodyStyle === "formula" ? { dc_mm2: 35, ac_mm2: 25, include: true } : { dc_mm2: 25, ac_mm2: 25, include: true },
  };
}

type FieldDef<T> = {
  key: keyof T & string;
  label: string;
  unit?: string;
  step?: number;
  nullable?: boolean;
  hint?: string;
  /** 0 を許す（既定は 0 より大きい値だけ） */
  zeroOk?: boolean;
  /** 下限・上限（含む） */
  min?: number;
  max?: number;
};

/** 入力できる範囲。外れたら理由を返す */
function rangeError(d: FieldDef<unknown>, n: number): string | null {
  if (!Number.isFinite(n)) return "数値でない";
  if (d.zeroOk ? n < 0 : n <= 0) return d.zeroOk ? "0 以上にする" : "0 より大きくする";
  if (d.min != null && n < d.min) return `${d.min} 以上にする`;
  if (d.max != null && n > d.max) return `${d.max} 以下にする`;
  return null;
}

const MOTOR_FIELDS: FieldDef<Motor>[] = [
  { key: "peakTorque_Nm", label: "最大トルク", unit: "Nm", step: 1 },
  { key: "baseSpeed_rpm", label: "基底回転数", unit: "rpm", step: 100, hint: "定トルク域から定出力域に移る回転数" },
  { key: "maxSpeed_rpm", label: "最高回転数", unit: "rpm", step: 100 },
  { key: "ratedVoltage_V", label: "定格電圧", unit: "V", step: 1 },
  { key: "noLoadSpeedPerVolt_rpmPerV", label: "無負荷Kv", unit: "rpm/V", step: 0.1, nullable: true, hint: "あれば 最高回転数 = min(機械的上限, Kv×端子電圧)。空欄なら定格電圧比で下げる" },
  { key: "maxVoltage_V", label: "許容電圧", unit: "V", step: 1 },
  { key: "peakCurrent_A", label: "ピーク電流", unit: "Arms", step: 10, hint: "最大トルク時の相電流。トルク定数 Kt = 最大トルク / ピーク電流" },
  { key: "efficiency", label: "効率", unit: "0〜1", step: 0.01, max: 1, hint: "0〜1 で入れる（例：0.92）。% ではない" },
  { key: "mass_kg", label: "質量", unit: "kg", step: 0.5 },
  { key: "continuousCurrent_A", label: "連続電流", unit: "Arms", step: 10, nullable: true, hint: "熱で決まる連続定格。周回で実効値と比べる。空欄なら判定しない" },
];
const INVERTER_FIELDS: FieldDef<Inverter>[] = [
  { key: "minInputVoltage_V", label: "入力電圧 下限", unit: "V", step: 1, zeroOk: true },
  { key: "maxInputVoltage_V", label: "入力電圧 上限", unit: "V", step: 1 },
  { key: "maxCurrent_A", label: "出力電流上限", unit: "Arms", step: 10, hint: "ピーク値" },
  { key: "continuousCurrent_A", label: "連続電流", unit: "Arms", step: 10, nullable: true, hint: "熱で決まる連続定格。空欄なら判定しない" },
  { key: "efficiency", label: "効率", unit: "0〜1", step: 0.01, max: 1, hint: "0〜1 で入れる（例：0.95）。% ではない" },
  { key: "mass_kg", label: "質量", unit: "kg", step: 0.5 },
];
const BATTERY_FIELDS: FieldDef<Battery>[] = [
  { key: "openCircuitVoltage_V", label: "開放電圧", unit: "V", step: 0.1, hint: "公称電圧×直列数を代表値とする。走行中は一定とみなす" },
  { key: "chargeVoltage_V", label: "満充電電圧", unit: "V", step: 0.1, nullable: true, hint: "インバータ・モータの電圧上限のチェックに使う。空欄なら開放電圧で判定" },
  { key: "minVoltage_V", label: "放電終止電圧", unit: "V", step: 0.1, zeroOk: true },
  { key: "capacity_Ah", label: "容量", unit: "Ah", step: 1 },
  { key: "internalResistance_ohm", label: "内部抵抗", unit: "Ω", step: 0.005, zeroOk: true },
  { key: "maxDischargeCurrent_A", label: "最大放電電流", unit: "A", step: 10, hint: "連続で流せる値" },
  { key: "peakDischargeCurrent_A", label: "パルス放電電流", unit: "A", step: 10, nullable: true, hint: "短時間なら流せる値。空欄なら連続値だけ使う" },
  { key: "peakDuration_s", label: "パルスの継続時間", unit: "s", step: 1, nullable: true, hint: "空欄なら加速の間ずっとパルス値を使う" },
  { key: "mass_kg", label: "質量", unit: "kg", step: 0.5 },
];
const DRIVE_FIELDS: FieldDef<Vehicle>[] = [
  { key: "gearRatio", label: "減速比 G", step: 0.05, max: 50, hint: "モータ回転数 / 車輪回転数" },
  { key: "gearEfficiency", label: "伝達効率", unit: "0〜1", step: 0.01, max: 1 },
  { key: "tireDiameter_mm", label: "タイヤ外径", unit: "mm", step: 5, min: 50, max: 2000 },
];
const BODY_FIELDS: FieldDef<Vehicle>[] = [
  { key: "chassisMass_kg", label: "車体質量", unit: "kg", step: 1, zeroOk: true, hint: "モータ・インバータ・バッテリを除く" },
  { key: "driverMass_kg", label: "ドライバ質量", unit: "kg", step: 1, zeroOk: true },
  { key: "rollingResistance", label: "転がり抵抗係数", step: 0.001, zeroOk: true, max: 0.5 },
  { key: "dragCoefficient", label: "空気抵抗係数 Cd", step: 0.05, zeroOk: true, max: 3 },
  { key: "frontalArea_m2", label: "前面投影面積", unit: "m²", step: 0.05, zeroOk: true, max: 10 },
  { key: "tireFriction", label: "摩擦係数 μ", step: 0.05, max: 3 },
  { key: "drivenAxleLoadFraction", label: "駆動輪荷重比", unit: "0〜1", step: 0.01, max: 1, hint: "静止時の後輪荷重の割合。下の「部品配置から求める」がオンなら、かんたん画面の配置から求めた値を使う" },
  { key: "wheelbase_m", label: "ホイールベース", unit: "m", step: 0.01, nullable: true, min: 0.3, max: 5 },
  { key: "cgHeight_m", label: "重心高", unit: "m", step: 0.01, nullable: true, zeroOk: true, max: 2, hint: "ホイールベースと両方あれば、加速中に後輪へ移る荷重をグリップに足す。空欄なら荷重移動なし" },
  { key: "inertiaFactor", label: "等価質量係数", step: 0.01, min: 1, max: 3, hint: "回転部の慣性を質量に換算。1 で企画書の式と同じ" },
];
const PROFILE_FIELDS: FieldDef<OutputProfile>[] = [
  { key: "motorCurrentLimit_A", label: "モータ電流上限", unit: "Arms", step: 10, nullable: true },
  { key: "torqueLimit_Nm", label: "トルク上限", unit: "Nm", step: 1, nullable: true },
  { key: "batteryPowerLimit_kW", label: "バッテリ出力上限", unit: "kW", step: 1, nullable: true },
  { key: "speedLimit_kmh", label: "速度上限", unit: "km/h", step: 1, nullable: true },
];
const SETTING_FIELDS: FieldDef<SimSettings>[] = [
  { key: "distance_m", label: "加速距離", unit: "m", step: 5, max: 10000 },
  { key: "dt_s", label: "時間刻み", unit: "s", step: 0.001, min: 0.001, max: 0.1 },
  { key: "maxTime_s", label: "打ち切り時間", unit: "s", step: 5, max: 300 },
];

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const c of children) el.append(c);
  return el;
}

function numberFields<T>(obj: T, defs: FieldDef<T>[], onChange: () => void): HTMLElement {
  const grid = h("div", { class: "fields" });
  // 反映していない欄の理由を、欄の下に文字で出す
  const errs = new Map<string, string>();
  const msg = h("p", { class: "field-err", role: "status" });
  msg.hidden = true;
  const showErrs = () => {
    msg.hidden = errs.size === 0;
    msg.textContent = errs.size ? `反映していない：${[...errs].map(([k, v]) => `${k}（${v}）`).join("、")}。直すまで前の値で計算している。` : "";
  };
  for (const d of defs) {
    const id = `f-${Math.random().toString(36).slice(2, 9)}`;
    const value = (obj as Record<string, unknown>)[d.key] as number | null;
    const input = h("input", {
      id,
      type: "number",
      step: String(d.step ?? "any"),
      value: value == null ? "" : String(value),
    });
    if (d.nullable) input.placeholder = "制限なし";
    input.min = String(d.min ?? 0);
    if (d.max != null) input.max = String(d.max);
    input.addEventListener("input", () => {
      const s = input.value.trim();
      if (s === "" && d.nullable) {
        (obj as Record<string, unknown>)[d.key] = null;
        input.classList.remove("invalid");
        errs.delete(d.label);
        showErrs();
        onChange();
        return;
      }
      const n = Number(s);
      const why = s === "" ? "空欄" : rangeError(d as FieldDef<unknown>, n);
      if (why) {
        input.classList.add("invalid");
        input.setAttribute("aria-invalid", "true");
        errs.set(d.label, why);
        showErrs();
        return;
      }
      input.classList.remove("invalid");
      input.removeAttribute("aria-invalid");
      errs.delete(d.label);
      showErrs();
      (obj as Record<string, unknown>)[d.key] = n;
      onChange();
    });
    const label = h("label", { for: id }, d.label);
    if (d.hint) label.title = d.hint;
    grid.append(label, input, h("span", { class: "unit" }, d.unit ?? ""));
  }
  const wrap = h("div");
  wrap.append(grid, msg);
  return wrap;
}

function section(title: string, ...children: Node[]): HTMLElement {
  const det = h("details", { class: "sec", open: "" });
  det.append(h("summary", {}, title), ...children);
  return det;
}

function partSelect<P extends { id: string; name: string; category: Category; custom?: boolean }>(
  list: P[],
  currentId: string,
  onPick: (p: P) => void,
): HTMLSelectElement {
  const sel = h("select");
  for (const cat of ["kart", "formula"] as Category[]) {
    const g = h("optgroup", { label: CATEGORY_LABEL[cat] });
    for (const p of list.filter((x) => x.category === cat && !x.custom)) {
      const o = h("option", { value: p.id }, p.name);
      if (p.id === currentId) o.selected = true;
      g.append(o);
    }
    sel.append(g);
  }
  const mine = list.filter((x) => x.custom);
  if (mine.length) {
    const g = h("optgroup", { label: "自作部品" });
    for (const p of mine) {
      const o = h("option", { value: p.id }, p.name);
      if (p.id === currentId) o.selected = true;
      g.append(o);
    }
    sel.append(g);
  }
  sel.addEventListener("change", () => onPick(list.find((p) => p.id === sel.value)!));
  return sel;
}

/** フォームを作り直す。部品を選び直したときなど、値の入れ替えが必要なときに呼ぶ */
export function renderForm(root: HTMLElement, state: AppState, onChange: () => void): void {
  const rerender = () => {
    renderForm(root, state, onChange);
    onChange();
  };
  root.replaceChildren();

  // ---- 部品 ----
  const note = (part: { note?: string; source?: string }, extra?: string) => {
    const p = h("p", { class: "note" });
    if (extra) p.append(h("strong", {}, extra), " ");
    if (part.note) p.append(part.note);
    if (part.source) {
      const a = h("a", { href: part.source, target: "_blank", rel: "noopener noreferrer" }, "出典");
      p.append(" ", a);
    }
    return p.childNodes.length ? p : document.createTextNode("");
  };
  // 今の値を自作部品として保存する行（自作部品なら上書き・削除）
  const customRow = (kind: PartKind) => {
    const part = state[kind] as (Motor | Inverter | Battery) & { custom?: boolean; category: Category };
    const row = h("div", { class: "custom-row" });
    const name = h("input", { type: "text", placeholder: "名前（例：部室のモータ）", "aria-label": "自作部品の名前" });
    if (part.custom) name.value = part.name;
    const save = h("button", {}, part.custom ? "上書き保存" : "この値を自作部品として保存");
    const msg = h("p", { class: "note custom-msg" });
    save.addEventListener("click", () => {
      const p = clone(part) as unknown as Record<string, unknown>;
      p.name = name.value.trim() || (part.custom ? part.name : `${part.name}（改）`);
      p.category = state.preset.bodyStyle;
      if (!part.custom) {
        delete p.id;
        delete p.source;
        p.note = `「${part.name}」の値をもとに作った自作部品。${part.note ?? ""}`;
      }
      const r = addCustom(kind, p);
      if (!r.part) {
        msg.textContent = r.errors.join(" / ");
        msg.classList.add("err");
        return;
      }
      (state as unknown as Record<string, unknown>)[kind] = clone(r.part);
      rerender();
    });
    row.append(name, save);
    if (part.custom) {
      const del = h("button", { class: "danger" }, "削除");
      del.addEventListener("click", () => {
        removeCustom(kind, part.id);
        const list = (kind === "motor" ? catalog.motors : kind === "inverter" ? catalog.inverters : catalog.batteries) as { id: string; category: Category }[];
        const fallback = list.find((p) => p.category === state.preset.bodyStyle) ?? list[0];
        (state as unknown as Record<string, unknown>)[kind] = clone(fallback);
        rerender();
      });
      row.append(del);
    }
    const wrap = h("div", { class: "custom-wrap" });
    wrap.append(row, msg);
    return wrap;
  };

  root.append(
    section(
      "モータ",
      partSelect(catalog.motors, state.motor.id, (p) => {
        state.motor = clone(p);
        rerender();
      }),
      note(state.motor, state.motor.torqueCurve ? "トルク曲線データを使用中（基底回転数・最高回転数の欄は使われない。最大トルクはトルク定数の計算にだけ使う）。" : undefined),
      numberFields(state.motor, MOTOR_FIELDS, onChange),
      customRow("motor"),
    ),
    section(
      "インバータ",
      partSelect(catalog.inverters, state.inverter.id, (p) => {
        state.inverter = clone(p);
        rerender();
      }),
      note(state.inverter),
      numberFields(state.inverter, INVERTER_FIELDS, onChange),
      customRow("inverter"),
    ),
    section(
      "バッテリ",
      partSelect(catalog.batteries, state.battery.id, (p) => {
        state.battery = clone(p);
        rerender();
      }),
      note(state.battery),
      numberFields(state.battery, BATTERY_FIELDS, onChange),
      customRow("battery"),
    ),
  );

  // ---- 駆動系 ----
  const driveFields = numberFields(state.vehicle, DRIVE_FIELDS, onChange);
  const ratioInput = driveFields.querySelector("input") as HTMLInputElement;
  const sprocketRow = h("div", { class: "sprocket" });
  const tooth = (key: "drive" | "driven", label: string) => {
    const inp = h("input", { type: "number", step: "1", min: "1", value: String(state.sprocket[key]) });
    inp.addEventListener("input", () => {
      const n = Number(inp.value);
      if (!Number.isFinite(n) || n <= 0) return;
      state.sprocket[key] = n;
      state.vehicle.gearRatio = Math.round((state.sprocket.driven / state.sprocket.drive) * 1000) / 1000;
      ratioInput.value = String(state.vehicle.gearRatio);
      onChange();
    });
    return h("label", {}, label, inp);
  };
  sprocketRow.append(
    h("span", { class: "muted" }, "歯数から："),
    tooth("drive", "モータ側 "),
    tooth("driven", " 車軸側 "),
  );
  root.append(section("駆動系・タイヤ", driveFields, sprocketRow));

  // 駆動輪荷重比を部品配置から求めるか
  function autoAxle(): HTMLElement {
    const cb = h("input", { type: "checkbox", id: "auto-axle" });
    cb.checked = state.layout.autoAxleLoad;
    cb.addEventListener("change", () => {
      state.layout.autoAxleLoad = cb.checked;
      onChange();
    });
    const l = h("label", { class: "check", for: "auto-axle" });
    l.append(cb, " 駆動輪荷重比を部品配置（かんたん画面の上面図）から求める");
    return l;
  }

  // ---- 車体 ----
  root.append(
    section(
      "車体",
      numberFields(state.vehicle, BODY_FIELDS, onChange),
      h("p", { class: "total" }, "総質量 ", h("strong", { id: "total-mass" }, "—"), " kg（部品込み）"),
      autoAxle(),
    ),
  );

  // ---- 出力プロファイル ----
  const profSel = h("select");
  for (const p of state.preset.profiles) {
    const o = h("option", { value: p.id }, p.name);
    if (p.id === state.profile.id) o.selected = true;
    profSel.append(o);
  }
  profSel.addEventListener("change", () => {
    state.profile = clone(state.preset.profiles.find((p) => p.id === profSel.value)!);
    rerender();
  });
  root.append(
    section(
      "出力プロファイル",
      profSel,
      h("p", { class: "note" }, "空欄は制限なし。インバータ側で設定する上限を想定。"),
      numberFields(state.profile, PROFILE_FIELDS, onChange),
    ),
  );

  // ---- 計算設定 ----
  const vc = h("input", { type: "checkbox", id: "vc" });
  vc.checked = state.settings.voltageCorrection;
  vc.addEventListener("change", () => {
    state.settings.voltageCorrection = vc.checked;
    onChange();
  });
  const vcLabel = h("label", { class: "check", for: "vc" });
  vcLabel.append(vc, " 電圧で基底回転数を補正（電圧降下を反映）");
  root.append(section("計算設定", numberFields(state.settings, SETTING_FIELDS, onChange), vcLabel));

  // ---- 自作部品の読み書き ----
  const io = h("div", { class: "custom-io" });
  const file = h("input", { type: "file", accept: ".json,application/json" });
  const fileLabel = h("label", { class: "file" }, "JSONを読み込む", file);
  const exp = h("button", {}, "JSONで書き出す");
  const result = h("div", { class: "note" });
  file.addEventListener("change", async () => {
    const f = file.files?.[0];
    if (!f) return;
    const { store, errors } = parseCustomJson(await f.text());
    const n = mergeCustom(store);
    file.value = "";
    rerender();
    const box = root.querySelector(".custom-io-result");
    if (box) box.innerHTML = `${n} 個の部品を読み込んだ。${errors.length ? `<br><b>読めなかったもの：</b><br>${errors.map((e) => e.replace(/[&<>]/g, "")).join("<br>")}` : ""}`;
  });
  exp.addEventListener("click", () => {
    const blob = new Blob([exportCustomJson()], { type: "application/json" });
    const a = h("a", { href: URL.createObjectURL(blob), download: "自作部品.json" });
    a.click();
    URL.revokeObjectURL(a.href);
  });
  io.append(fileLabel, exp);
  result.classList.add("custom-io-result");
  root.append(
    section(
      "自作部品の読み書き",
      h("p", { class: "note" }, `登録済み ${customCount()} 個。自作部品はこのブラウザに保存される。JSON で書き出せば、ほかの人に渡したり別の端末に移したりできる。書式は parts.json の部品と同じ（docs/自作部品のJSON.md）。`),
      io,
      result,
    ),
  );
}

// かんたん画面：部品カードを配線図の枠にドラッグして構成を組む。結果は大きな数字3つとひとことだけ出す。
// 状態（AppState）は詳細画面と共有する。どちらで変えても、もう一方に切り替えたときに反映される。
import { catalog, type Category } from "../data/catalog";
import type { CheckItem, CheckLevel, CheckLink } from "../sim/checks";
import type { Battery, Inverter, LimitReason, Motor, SimResult } from "../sim/types";
import type { AppState } from "./form";
import { LIMIT_GROUP, type LimitGroup } from "./labels";

type Kind = "battery" | "inverter" | "motor";
type AnyPart = (Battery | Inverter | Motor) & { category: Category };

const KINDS: Kind[] = ["battery", "inverter", "motor"];
const KIND_LABEL: Record<Kind, string> = { battery: "バッテリ", inverter: "インバータ", motor: "モータ" };

const ICON: Record<Kind | "car", string> = {
  battery: '<rect x="2.5" y="7" width="16" height="10" rx="2"/><path d="M21 10.5v3"/><path d="M6.5 12h5M9 9.5v5"/>',
  inverter: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M6 12c1.2-3.5 2.6-3.5 3.8 0s2.6 3.5 3.8 0 2.6-3.5 3.8 0"/>',
  motor: '<circle cx="10.5" cy="12" r="7"/><circle cx="10.5" cy="12" r="2"/><path d="M17.5 12h4"/>',
  car: '<path d="M2.5 15.5h19M5 15.5l2.2-5h7.6l3.2 5"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/>',
};
const svg = (k: Kind | "car") =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const r0 = (x: number) => x.toFixed(0);
const r1 = (x: number) => (Math.abs(x) < 10 ? x.toFixed(1) : x.toFixed(0));

function partsOf(kind: Kind): AnyPart[] {
  return (kind === "battery" ? catalog.batteries : kind === "inverter" ? catalog.inverters : catalog.motors) as AnyPart[];
}

/** 名前を「本体」「かっこ内」「仮かどうか」に分ける */
function splitName(name: string): { main: string; sub: string; tentative: boolean } {
  const tentative = name.startsWith("仮：");
  const n = tentative ? name.slice(2) : name;
  const m = n.match(/^(.*?)（(.*)）$/);
  return m ? { main: m[1], sub: m[2], tentative } : { main: n, sub: "", tentative };
}

export function motorPeakPower_kW(m: Motor): number {
  const w = (rpm: number) => (rpm * 2 * Math.PI) / 60;
  if (m.torqueCurve?.length) return Math.max(...m.torqueCurve.map(([rpm, t]) => t * w(rpm))) / 1000;
  return (m.peakTorque_Nm * w(m.baseSpeed_rpm)) / 1000;
}

function specLine(kind: Kind, p: AnyPart): string {
  if (kind === "battery") {
    const b = p as Battery;
    return `${r1(b.openCircuitVoltage_V)} V・${r0(b.capacity_Ah)} Ah・最大 ${r0(b.maxDischargeCurrent_A)} A・${r1(b.mass_kg)} kg`;
  }
  if (kind === "inverter") {
    const i = p as Inverter;
    return `${i.minInputVoltage_V > 0 ? r0(i.minInputVoltage_V) : ""}〜${r0(i.maxInputVoltage_V)} V・最大 ${r0(i.maxCurrent_A)} A・${r1(i.mass_kg)} kg`;
  }
  const m = p as Motor;
  return `${r1(m.peakTorque_Nm)} Nm・${r1(motorPeakPower_kW(m))} kW・${r0(m.ratedVoltage_V)} V・${r1(m.mass_kg)} kg`;
}

/** 電圧だけの手早いチェック（カードに「合わない」印を付けるため）。問題があれば理由を返す */
function voltageIssue(b: Battery, inv: Inverter, m: Motor): string | null {
  const full = b.chargeVoltage_V ?? b.openCircuitVoltage_V;
  if (full > inv.maxInputVoltage_V) return `インバータに電圧オーバー（${r0(full)} V ＞ ${r0(inv.maxInputVoltage_V)} V）`;
  if (b.openCircuitVoltage_V < inv.minInputVoltage_V) return `インバータに電圧不足（${r0(b.openCircuitVoltage_V)} V ＜ ${r0(inv.minInputVoltage_V)} V）`;
  if (full > m.maxVoltage_V) return `モータに電圧オーバー（${r0(full)} V ＞ ${r0(m.maxVoltage_V)} V）`;
  return null;
}

const STATUS_ICON: Record<"error" | "warn" | "ok", string> = { error: "✕", warn: "!", ok: "✓" };
const LEVEL_ICON: Record<CheckLevel, string> = { error: "✕", warn: "!", info: "i", ok: "✓" };
const STATUS_LABEL: Record<"error" | "warn" | "ok", string> = { error: "使えない", warn: "注意", ok: "OK" };
const statusOf = (lv: CheckLevel): "error" | "warn" | "ok" => (lv === "error" ? "error" : lv === "warn" ? "warn" : "ok");
const SEVERITY: Record<CheckLevel, number> = { error: 0, warn: 1, info: 2, ok: 3 };

export interface EasyDeps {
  getState(): AppState;
  onChange(): void;
  showDetail(): void;
}

export class EasyView {
  private tab: Kind = "motor";
  private showAll = false;
  private openLink: CheckLink | null = null;
  private checks: CheckItem[] = [];
  private suppressClick = false;

  constructor(
    private root: HTMLElement,
    private deps: EasyDeps,
  ) {}

  private get state(): AppState {
    return this.deps.getState();
  }

  // ---------------- 骨組み ----------------
  render(): void {
    const st = this.state;
    this.root.innerHTML = `
      <section class="easy-tray" aria-label="部品">
        <h2>部品</h2>
        <p class="muted small">カードを真ん中の枠へドラッグ（クリックでも入る）</p>
        <div class="tabs tray-tabs" role="tablist">
          ${KINDS.map((k) => `<button role="tab" data-tab="${k}" aria-pressed="${k === this.tab}">${KIND_LABEL[k]}</button>`).join("")}
        </div>
        <div class="tray-list"></div>
        <label class="small muted show-all"><input type="checkbox" ${this.showAll ? "checked" : ""}/> 他の車両向けの部品も出す</label>
      </section>
      <section class="easy-diagram" aria-label="構成">
        <h2>構成 <span class="muted small">（${esc(st.preset.name)}）</span></h2>
        <div class="diagram">
          <div class="slot" data-kind="battery"></div>
          <button class="wire" data-link="battery-inverter"></button>
          <div class="slot" data-kind="inverter"></div>
          <button class="wire" data-link="inverter-motor"></button>
          <div class="slot" data-kind="motor"></div>
          <button class="wire" data-link="drive"></button>
          <div class="slot car"></div>
        </div>
        <div class="wire-detail" aria-live="polite"></div>
      </section>
      <section class="easy-result" aria-label="結果">
        <div id="easy-stage"></div>
        <div class="big3"></div>
        <p class="hint"></p>
        <div class="knobs">
          <label>ギア比<input type="range" data-knob="gear" min="1.5" max="10" step="0.05" value="${st.vehicle.gearRatio}"/><output data-out="gear"></output></label>
          <label>ドライバ体重<input type="range" data-knob="driver" min="20" max="120" step="1" value="${st.vehicle.driverMass_kg}"/><output data-out="driver"></output></label>
          ${
            st.preset.profiles.length > 1
              ? `<div class="prof"><span>出力</span><div class="tabs">${st.preset.profiles
                  .map((p) => `<button data-profile="${p.id}" aria-pressed="${p.id === st.profile.id}">${esc(p.name)}</button>`)
                  .join("")}</div></div>`
              : ""
          }
        </div>
        <button class="linkish to-detail">グラフや細かい数値は「詳細」で見る →</button>
      </section>`;

    this.root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) =>
      b.addEventListener("click", () => this.setTab(b.dataset.tab as Kind)),
    );
    this.root.querySelector<HTMLInputElement>(".show-all input")!.addEventListener("change", (e) => {
      this.showAll = (e.target as HTMLInputElement).checked;
      this.renderTray();
    });
    this.root.querySelectorAll<HTMLButtonElement>(".wire").forEach((w) =>
      w.addEventListener("click", () => {
        const l = w.dataset.link as CheckLink;
        this.openLink = this.openLink === l ? null : l;
        this.renderWires();
      }),
    );
    this.root.querySelectorAll<HTMLElement>(".slot[data-kind]").forEach((s) =>
      s.addEventListener("click", () => this.setTab(s.dataset.kind as Kind)),
    );
    this.root.querySelectorAll<HTMLInputElement>("[data-knob]").forEach((inp) =>
      inp.addEventListener("input", () => {
        const v = Number(inp.value);
        if (inp.dataset.knob === "gear") this.state.vehicle.gearRatio = v;
        else this.state.vehicle.driverMass_kg = v;
        this.renderKnobs();
        this.deps.onChange();
      }),
    );
    this.root.querySelectorAll<HTMLButtonElement>("[data-profile]").forEach((b) =>
      b.addEventListener("click", () => {
        const p = this.state.preset.profiles.find((x) => x.id === b.dataset.profile)!;
        this.state.profile = clone(p);
        this.root.querySelectorAll("[data-profile]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        this.deps.onChange();
      }),
    );
    this.root.querySelector(".to-detail")!.addEventListener("click", () => this.deps.showDetail());

    this.renderSlots();
    this.renderTray();
    this.renderKnobs();
  }

  private setTab(k: Kind): void {
    this.tab = k;
    this.root.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-pressed", String((b as HTMLElement).dataset.tab === k)));
    this.renderTray();
  }

  private renderKnobs(): void {
    const v = this.state.vehicle;
    this.root.querySelector('[data-out="gear"]')!.textContent = v.gearRatio.toFixed(2);
    this.root.querySelector('[data-out="driver"]')!.textContent = `${r0(v.driverMass_kg)} kg`;
  }

  // ---------------- カード ----------------
  private current(kind: Kind): AnyPart {
    return this.state[kind] as AnyPart;
  }

  private cardHtml(kind: Kind, p: AnyPart, opts: { inSlot?: boolean } = {}): string {
    const n = splitName(p.name);
    const badges: string[] = [];
    if (!opts.inSlot) {
      if (p.id === this.current(kind).id) badges.push('<span class="pc-badge using">使用中</span>');
      const trio = { battery: this.state.battery, inverter: this.state.inverter, motor: this.state.motor, [kind]: p };
      const issue = voltageIssue(trio.battery as Battery, trio.inverter as Inverter, trio.motor as Motor);
      if (issue) badges.push(`<span class="pc-badge ng" title="${esc(issue)}">✕ 今の構成と電圧が合わない</span>`);
    }
    if (n.tentative) badges.push('<span class="pc-badge tmp" title="カタログ値ではない仮の値">仮の値</span>');
    return `
      <span class="pc-ic">${svg(kind)}</span>
      <span class="pc-body">
        ${opts.inSlot ? `<span class="pc-kind">${KIND_LABEL[kind]}</span>` : ""}
        <span class="pc-name">${esc(n.main)}</span>
        ${n.sub ? `<span class="pc-sub">${esc(n.sub)}</span>` : ""}
        <span class="pc-spec">${specLine(kind, p)}</span>
        ${badges.length ? `<span class="pc-badges">${badges.join("")}</span>` : ""}
      </span>`;
  }

  private renderTray(): void {
    const list = this.root.querySelector<HTMLElement>(".tray-list")!;
    const cat = this.state.preset.bodyStyle as Category;
    const parts = partsOf(this.tab).filter((p) => this.showAll || p.category === cat);
    list.replaceChildren();
    for (const p of parts) {
      const b = document.createElement("button");
      b.className = "pcard";
      b.dataset.kind = this.tab;
      b.dataset.id = p.id;
      b.innerHTML = this.cardHtml(this.tab, p);
      b.title = `${KIND_LABEL[this.tab]}の枠へドラッグ（またはクリック）`;
      this.attachDrag(b, this.tab, p);
      b.addEventListener("click", () => {
        if (this.suppressClick) return;
        this.assign(this.tab, p);
      });
      list.append(b);
    }
  }

  private renderSlots(): void {
    for (const k of KINDS) {
      const slot = this.root.querySelector<HTMLElement>(`.slot[data-kind="${k}"]`)!;
      slot.innerHTML = this.cardHtml(k, this.current(k), { inSlot: true }) + '<span class="drop-msg">ここに入れる</span>';
      slot.title = `クリックで${KIND_LABEL[k]}の一覧を出す`;
    }
    this.renderCar();
  }

  private renderCar(mass?: number): void {
    const st = this.state;
    const car = this.root.querySelector<HTMLElement>(".slot.car")!;
    car.innerHTML = `
      <span class="pc-ic">${svg("car")}</span>
      <span class="pc-body">
        <span class="pc-kind">車体</span>
        <span class="pc-name">${esc(st.preset.name)}</span>
        <span class="pc-spec">タイヤ外径 ${r0(st.vehicle.tireDiameter_mm)} mm${mass != null ? `・総質量 ${r1(mass)} kg` : ""}</span>
      </span>`;
  }

  private assign(kind: Kind, p: AnyPart): void {
    const st = this.state;
    if (kind === "battery") st.battery = clone(p as Battery);
    else if (kind === "inverter") st.inverter = clone(p as Inverter);
    else st.motor = clone(p as Motor);
    this.renderSlots();
    this.renderTray();
    const slot = this.root.querySelector<HTMLElement>(`.slot[data-kind="${kind}"]`)!;
    slot.classList.remove("pop");
    void slot.offsetWidth; // アニメーションをやり直す
    slot.classList.add("pop");
    this.deps.onChange();
  }

  // ---------------- ドラッグ＆ドロップ（マウス・タッチ共通） ----------------
  private attachDrag(card: HTMLElement, kind: Kind, part: AnyPart): void {
    card.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const sx = e.clientX;
      const sy = e.clientY;
      const rect = card.getBoundingClientRect();
      const offX = sx - rect.left;
      const offY = sy - rect.top;
      const target = this.root.querySelector<HTMLElement>(`.slot[data-kind="${kind}"]`)!;
      let ghost: HTMLElement | null = null;
      let over = false;

      const move = (ev: PointerEvent) => {
        if (!ghost) {
          if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
          ghost = card.cloneNode(true) as HTMLElement;
          ghost.classList.add("ghost");
          ghost.style.width = `${rect.width}px`;
          document.body.append(ghost);
          card.classList.add("lifted");
          this.root.classList.add("dragging");
          target.classList.add("target");
        }
        ghost.style.transform = `translate(${ev.clientX - offX}px, ${ev.clientY - offY}px) rotate(-2deg)`;
        const r = target.getBoundingClientRect();
        const pad = 16; // 枠の少し外でも入るように
        over = ev.clientX > r.left - pad && ev.clientX < r.right + pad && ev.clientY > r.top - pad && ev.clientY < r.bottom + pad;
        target.classList.toggle("over", over);
      };
      const end = (ev: PointerEvent) => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        if (!ghost) return; // 動かしていなければクリックとして扱う
        ghost.remove();
        card.classList.remove("lifted");
        this.root.classList.remove("dragging");
        target.classList.remove("target", "over");
        this.suppressClick = true;
        setTimeout(() => (this.suppressClick = false), 0);
        if (ev.type === "pointerup" && over) this.assign(kind, part);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
    });
  }

  // ---------------- 結果 ----------------
  update(result: SimResult, checks: CheckItem[]): void {
    this.checks = checks;
    this.renderWires();
    this.renderCar(result.totalMass_kg);

    const st = this.state;
    const D = st.settings.distance_m;
    const broken = checks.some((c) => c.level === "error");
    const big = (k: string, v: string, unit: string) =>
      `<div class="bigstat"><div class="k">${k}</div><div class="v">${v}<small>${unit}</small></div></div>`;
    const big3 = this.root.querySelector<HTMLElement>(".big3")!;
    big3.classList.toggle("broken", broken);
    big3.innerHTML = [
      big(`${D} m タイム`, result.timeToDistance_s == null ? "届かず" : result.timeToDistance_s.toFixed(2), result.timeToDistance_s == null ? "" : "秒"),
      big("最高速", result.topSpeed_kmh.toFixed(0), "km/h"),
      big("最大出力", result.peakBattPower_kW.toFixed(1), "kW"),
    ].join("");

    const h = this.hint(result, checks);
    const p = this.root.querySelector<HTMLElement>(".hint")!;
    p.className = `hint ${h.level}`;
    p.innerHTML = `<span class="ic" aria-hidden="true">${h.level === "error" ? "✕" : h.level === "warn" ? "!" : "i"}</span><span>${h.text}</span>`;
  }

  private renderWires(): void {
    const st = this.state;
    for (const w of this.root.querySelectorAll<HTMLElement>(".wire")) {
      const link = w.dataset.link as CheckLink;
      const items = this.checks.filter((c) => c.link === link).sort((a, b) => SEVERITY[a.level] - SEVERITY[b.level]);
      w.setAttribute("aria-expanded", String(this.openLink === link));
      if (link === "drive") {
        w.className = "wire drive";
        w.innerHTML = `<span class="line"></span><span class="chip">ギア比 ${st.vehicle.gearRatio.toFixed(2)} でタイヤへ</span>`;
        continue;
      }
      const worst = items.length ? statusOf(items[0].level) : "ok";
      const shown = worst === "ok" ? items : items.filter((c) => statusOf(c.level) !== "ok");
      w.className = `wire ${worst}`;
      w.innerHTML = `<span class="line"></span><span class="chip"><b aria-label="${STATUS_LABEL[worst]}">${STATUS_ICON[worst]}</b>${shown.map((c) => esc(c.short)).join("・")}</span>`;
    }
    const box = this.root.querySelector<HTMLElement>(".wire-detail")!;
    if (!this.openLink) {
      box.innerHTML = '<p class="muted small">線をクリックすると、色の理由が見られる</p>';
      return;
    }
    const items = this.checks.filter((c) => c.link === this.openLink).sort((a, b) => SEVERITY[a.level] - SEVERITY[b.level]);
    box.innerHTML = `<ul>${items
      .map((c) => `<li class="${statusOf(c.level)}"><b>${LEVEL_ICON[c.level]} ${esc(c.title)}</b><span>${esc(c.detail)}</span></li>`)
      .join("")}</ul>`;
  }

  /** いちばん大事なひとこと。使えない組み合わせならその理由、そうでなければ加速を決めている要因と打ち手 */
  private hint(r: SimResult, checks: CheckItem[]): { level: "error" | "warn" | "info"; text: string } {
    const err = checks.find((c) => c.level === "error");
    if (err) return { level: "error", text: `この組み合わせは使えない：${esc(err.title)}。${esc(err.detail)}` };

    const share: Partial<Record<LimitGroup, number>> = {};
    for (const [k, s] of Object.entries(r.limitShare) as [LimitReason, number][]) share[LIMIT_GROUP[k]] = (share[LIMIT_GROUP[k]] ?? 0) + s;
    const [g, s] = (Object.entries(share) as [LimitGroup, number][]).sort((a, b) => b[1] - a[1])[0] ?? ["motor", 0];
    const pct = `走行時間の ${r0(s * 100)}%`;
    const st = this.state;
    let text: string;
    switch (g) {
      case "grip":
        text = `加速を決めているのは<b>タイヤのグリップ</b>（${pct}）。モータや電池を強くしても、ここはもう速くならない。`;
        break;
      case "battery":
        text = `加速を決めているのは<b>電池が出せる電流</b>（${pct}）。並列数の多い電池にすると速くなる（その分重くなる）。`;
        break;
      case "inverter":
        text = `加速を決めているのは<b>インバータの電流</b>（${pct}）。電流の大きいインバータにすると力が出る。`;
        break;
      case "profile":
        text = `加速を決めているのは<b>出力の制限「${esc(st.profile.name)}」</b>（${pct}）。`;
        break;
      default: {
        const over = r.limitShare.overspeed ?? 0;
        text =
          over > s / 2
            ? `加速を決めているのは<b>モータの最高回転数</b>（${pct}）。ギア比を小さくすると最高速が伸びる（出だしは鈍る）。`
            : `加速を決めているのは<b>モータの力</b>（${pct}）。ギア比を大きくするか、力の強いモータにすると出だしが速くなる。`;
      }
    }
    if (r.timeToDistance_s == null) text = `${st.settings.distance_m} m まで届かない。` + text;
    // 主の文と同じ話（電池が限界なのに「電池の電流が足りない」）は繰り返さない
    const warn = checks.find((c) => c.level === "warn" && c.link !== "battery" && !(g === "battery" && c.link === "battery-inverter"));
    return { level: warn ? "warn" : "info", text: warn ? `${text}<br><span class="muted">注意：${esc(warn.title)}</span>` : text };
  }
}

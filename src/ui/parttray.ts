// 部品の一覧（かんたん画面の左）。クリックか、車体の図へのドラッグで部品を選ぶ。
import { catalog, type Category } from "../data/catalog";
import { KIND_LABEL_JA } from "../data/custom";
import type { Battery, Inverter, Motor } from "../sim/types";
import { justDragged, trackDrag } from "./drag";
import { esc } from "./html";
import type { AppState } from "./state";
import { KINDS, thumbSvg, type Kind } from "./topview";

export type AnyPart = (Battery | Inverter | Motor) & { category: Category };

const r0 = (x: number) => x.toFixed(0);
const r1 = (x: number) => (Math.abs(x) < 10 ? x.toFixed(1) : x.toFixed(0));

function partsOf(kind: Kind): AnyPart[] {
  return (kind === "battery" ? catalog.batteries : kind === "inverter" ? catalog.inverters : catalog.motors) as AnyPart[];
}

/** 名前を「本体」「かっこ内」「仮かどうか」に分ける */
function splitName(name: string): { main: string; sub: string; tentative: boolean } {
  const tentative = name.startsWith("仮：");
  const s = tentative ? name.slice(2) : name;
  const m = s.match(/^(.*?)（(.*)）$/);
  return m ? { main: m[1], sub: m[2], tentative } : { main: s, sub: "", tentative };
}

function motorPeakPower_kW(m: Motor): number {
  const w = (rpm: number) => (rpm * 2 * Math.PI) / 60;
  if (m.torqueCurve?.length) return Math.max(...m.torqueCurve.map(([rpm, t]) => t * w(rpm))) / 1000;
  return (m.peakTorque_Nm * w(m.baseSpeed_rpm)) / 1000;
}

export function specLine(kind: Kind, p: AnyPart): string {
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

export interface PartTrayDeps {
  getState(): AppState;
  /** 部品が選ばれた（クリック、または図の上で離した） */
  onPick(kind: Kind, part: AnyPart): void;
  /** ドラッグした部品を受け取る場所 */
  dropTarget(kind: Kind): Element;
}

export class PartTray {
  private tab: Kind = "motor";
  private showAll = false;

  constructor(
    private root: HTMLElement,
    private deps: PartTrayDeps,
  ) {}

  private get state(): AppState {
    return this.deps.getState();
  }
  private get cat(): Category {
    return this.state.preset.bodyStyle as Category;
  }

  /** 一覧の骨組み。画面に入れたあとで attach と render を呼ぶ */
  html(): string {
    return `<section class="easy-tray" aria-label="部品">
        <h2>部品</h2>
        <p class="muted small">部品を車体の上へドラッグ（クリックでも載る）</p>
        <div class="tabs tray-tabs" role="tablist">
          ${KINDS.map((k) => `<button role="tab" data-tab="${k}" aria-pressed="${k === this.tab}">${KIND_LABEL_JA[k]}</button>`).join("")}
        </div>
        <div class="tray-list"></div>
        <label class="small muted show-all"><input type="checkbox" ${this.showAll ? "checked" : ""}/> 他の車両向けの部品も出す</label>
      </section>`;
  }

  attach(): void {
    this.root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) =>
      b.addEventListener("click", () => this.setTab(b.dataset.tab as Kind)),
    );
    this.root.querySelector<HTMLInputElement>(".show-all input")!.addEventListener("change", (e) => {
      this.showAll = (e.target as HTMLInputElement).checked;
      this.render();
    });
  }

  setTab(k: Kind): void {
    this.tab = k;
    this.root.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-pressed", String((b as HTMLElement).dataset.tab === k)));
    this.render();
  }

  private cardHtml(kind: Kind, p: AnyPart): string {
    const n = splitName(p.name);
    const badges: string[] = [];
    if (p.id === (this.state[kind] as AnyPart).id) badges.push('<span class="pc-badge using">載せている</span>');
    const trio = { battery: this.state.battery, inverter: this.state.inverter, motor: this.state.motor, [kind]: p };
    const issue = voltageIssue(trio.battery as Battery, trio.inverter as Inverter, trio.motor as Motor);
    if (issue) badges.push(`<span class="pc-badge ng" title="${esc(issue)}">✕ 今の構成と電圧が合わない</span>`);
    if (n.tentative) badges.push('<span class="pc-badge tmp" title="カタログ値ではない仮の値">仮の値</span>');
    if ((p as { custom?: boolean }).custom) badges.push('<span class="pc-badge mine" title="自分で登録した部品">自作</span>');
    return `
      <span class="pc-thumb">${thumbSvg(kind, p, this.cat)}</span>
      <span class="pc-body">
        <span class="pc-name">${esc(n.main)}</span>
        ${n.sub ? `<span class="pc-sub">${esc(n.sub)}</span>` : ""}
        <span class="pc-spec">${specLine(kind, p)}</span>
        ${badges.length ? `<span class="pc-badges">${badges.join("")}</span>` : ""}
      </span>`;
  }

  render(): void {
    const list = this.root.querySelector<HTMLElement>(".tray-list")!;
    const parts = partsOf(this.tab).filter((p) => this.showAll || p.category === this.cat || (p as { custom?: boolean }).custom);
    list.replaceChildren();
    for (const p of parts) {
      const b = document.createElement("button");
      b.className = "pcard";
      b.dataset.kind = this.tab;
      b.dataset.id = p.id;
      b.innerHTML = this.cardHtml(this.tab, p);
      b.title = `車体の${KIND_LABEL_JA[this.tab]}の場所へドラッグ（またはクリック）`;
      this.attachDrag(b, this.tab, p);
      b.addEventListener("click", () => {
        if (!justDragged()) this.deps.onPick(this.tab, p);
      });
      list.append(b);
    }
  }

  private attachDrag(card: HTMLElement, kind: Kind, part: AnyPart): void {
    card.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const target = this.deps.dropTarget(kind);
      const ghost = document.createElement("div");
      let over = false;
      const GW = 132;
      const GH = 92;
      trackDrag(e, 6, {
        start: () => {
          ghost.className = "ghost-part";
          ghost.innerHTML = thumbSvg(kind, part, this.cat, GW, GH) + `<span>${esc(splitName(part.name).main)}</span>`;
          document.body.append(ghost);
          card.classList.add("lifted");
          this.root.classList.add("dragging");
          target.classList.add("target");
        },
        move: (ev) => {
          ghost.style.transform = `translate(${ev.clientX - GW / 2}px, ${ev.clientY - GH / 2}px) rotate(-3deg)`;
          const r = target.getBoundingClientRect();
          const pad = 24; // 場所の少し外でも載るように
          over = ev.clientX > r.left - pad && ev.clientX < r.right + pad && ev.clientY > r.top - pad && ev.clientY < r.bottom + pad;
          target.classList.toggle("over", over);
        },
        end: (ev) => {
          ghost.remove();
          card.classList.remove("lifted");
          this.root.classList.remove("dragging");
          target.classList.remove("target", "over");
          if (ev.type === "pointerup" && over) this.deps.onPick(kind, part);
        },
      });
    });
  }
}

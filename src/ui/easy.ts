// かんたん画面：車体を上から見た図に、部品のイラストをドラッグして載せる。結果は大きな数字3つとひとことだけ出す。
// 状態（AppState）は詳細画面と共有する。どちらで変えても、もう一方に切り替えたときに反映される。
import { KIND_LABEL_JA } from "../data/custom";
import type { CheckItem, CheckLevel, CheckLink } from "../sim/checks";
import type { Battery, Inverter, LimitReason, Motor, SimResult } from "../sim/types";
import { justDragged, trackDrag } from "./drag";
import { esc } from "./html";
import { LIMIT_GROUP, type LimitGroup } from "./labels";
import { cgInfo, ports } from "./layoutcalc";
import { PartTray, specLine, type AnyPart } from "./parttray";
import type { AppState } from "./state";
import { isDark } from "./theme";
import {
  DEFS_SVG,
  batterySvg,
  cablePath,
  clampCenter,
  inverterSvg,
  layoutFor,
  motorSvg,
  type Kind,
  type Pt,
} from "./topview";
import { attachWiringCard, renderWiringCard, wiringCardHtml } from "./wiringcard";

const LINK_LABEL: Record<CheckLink, string> = {
  "battery-inverter": "電池 → インバータ",
  "inverter-motor": "インバータ → モータ",
  drive: "モータ → タイヤ",
  battery: "電池",
};

type Status = "error" | "warn" | "ok";
const STATUS_ICON: Record<Status, string> = { error: "✕", warn: "!", ok: "✓" };
const STATUS_LABEL: Record<Status, string> = { error: "使えない", warn: "注意", ok: "OK" };
const LEVEL_ICON: Record<CheckLevel, string> = { error: "✕", warn: "!", info: "i", ok: "✓" };
const statusOf = (lv: CheckLevel): Status => (lv === "error" ? "error" : lv === "warn" ? "warn" : "ok");
const SEVERITY: Record<CheckLevel, number> = { error: 0, warn: 1, info: 2, ok: 3 };

export interface EasyDeps {
  getState(): AppState;
  onChange(): void;
  showDetail(): void;
  saveCompare(): void;
  clearCompare(): void;
  swapCompare(): void;
}

export class EasyView {
  private tray: PartTray;
  private openLink: CheckLink | null = null;
  private checks: CheckItem[] = [];
  private popKind: Kind | null = null;
  private show3d = false;
  private v3: { update(st: AppState, dark: boolean): void; dispose(): void } | null = null;
  private v3Loading = false;
  private lastResult: SimResult | null = null;

  constructor(
    private root: HTMLElement,
    private deps: EasyDeps,
  ) {
    this.tray = new PartTray(root, {
      getState: () => this.state,
      onPick: (kind, p) => this.assign(kind, p),
      dropTarget: (kind) => this.root.querySelector(this.show3d ? ".scene3d" : `.zone[data-kind="${kind}"]`)!,
    });
    if (!document.getElementById("topview-defs")) {
      const d = document.createElement("div");
      d.id = "topview-defs";
      d.innerHTML = DEFS_SVG;
      document.body.append(d);
    }
  }

  private get state(): AppState {
    return this.deps.getState();
  }

  // ---------------- 骨組み ----------------
  render(): void {
    const st = this.state;
    this.root.innerHTML = `
      ${this.tray.html()}
      <section class="easy-chassis" aria-label="車体">
        <div class="chassis-head">
          <h2>${esc(st.preset.name)}</h2>
          <div class="tabs view-tabs" role="tablist" aria-label="図の見方">
            <button data-view="top" aria-pressed="${!this.show3d}">上から（編集）</button>
            <button data-view="3d" aria-pressed="${this.show3d}">3D</button>
          </div>
        </div>
        <div class="scene" ${this.show3d ? "hidden" : ""}></div>
        <div class="scene3d" ${this.show3d ? "" : "hidden"}><p class="muted small s3-msg">3D を読み込み中…</p><p class="s3-help small muted">ドラッグで回す・ホイールで拡大・右ドラッグで移動。部品を動かすのは「上から」で。</p></div>
        <div class="layout-card">
          <div class="lc-row"><span class="lc-k">荷重配分</span><span class="lc-cg"></span></div>
          <div class="lc-row">
            <label>ホイールベース <input data-lc="wb" type="number" step="1" min="500" max="3000" value="${st.vehicle.wheelbase_m ? (st.vehicle.wheelbase_m * 1000).toFixed(0) : ""}"/> mm</label>
            <label title="空欄なら加速中の荷重移動を入れない">重心高 <input data-lc="cgh" type="number" step="0.01" min="0" max="1" value="${st.vehicle.cgHeight_m ?? ""}"/> m</label>
          </div>
          <label class="lc-row small"><input data-lc="auto" type="checkbox" ${st.layout.autoAxleLoad ? "checked" : ""}/> 後輪（駆動輪）の荷重を部品配置から求める</label>
          <p class="lc-warn" hidden></p>
          <p class="muted small lc-foot">図の上の部品はドラッグで動かせる。重心高があれば、加速中に後輪へ移る荷重もグリップに入る。<button class="linkish" data-lc="reset">配置を元に戻す</button></p>
        </div>
        <div class="links"></div>
        ${wiringCardHtml(st.wiring)}
        <div class="wire-detail" aria-live="polite"></div>
      </section>
      <section class="easy-result" aria-label="結果">
        <div id="easy-stage"></div>
        <div class="big3"></div>
        <div class="cmp-bar"></div>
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

    this.tray.attach();
    // 図の中のクリック（部品＝一覧を切り替え、札＝理由を開く）
    this.root.querySelector(".scene")!.addEventListener("click", (e) => {
      if (justDragged()) return;
      const el = e.target as Element;
      const badge = el.closest("[data-link]") as SVGElement | null;
      if (badge) return this.toggleLink(badge.dataset.link as CheckLink);
      const zone = el.closest(".zone") as SVGElement | null;
      if (zone) this.tray.setTab(zone.dataset.kind as Kind);
    });
    this.attachMove();
    this.root.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((b) =>
      b.addEventListener("click", () => {
        this.show3d = b.dataset.view === "3d";
        this.root.querySelectorAll("[data-view]").forEach((x) => x.setAttribute("aria-pressed", String((x as HTMLElement).dataset.view === (this.show3d ? "3d" : "top"))));
        this.root.querySelector<HTMLElement>(".scene")!.hidden = this.show3d;
        this.root.querySelector<HTMLElement>(".scene3d")!.hidden = !this.show3d;
        if (this.show3d) void this.refresh3d();
      }),
    );
    if (this.show3d) void this.refresh3d();
    attachWiringCard(this.root, {
      getState: () => this.state,
      onSizeChange: () => {
        this.renderScene();
        this.deps.onChange();
      },
      onFuseChange: () => this.renderWiring(),
      onIncludeChange: () => this.deps.onChange(),
    });
    this.root.querySelector<HTMLInputElement>('[data-lc="wb"]')!.addEventListener("input", (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      if (v >= 500 && v <= 3000) {
        this.state.vehicle.wheelbase_m = v / 1000;
        this.renderScene();
        this.deps.onChange();
      }
    });
    this.root.querySelector<HTMLInputElement>('[data-lc="cgh"]')!.addEventListener("input", (e) => {
      const raw = (e.target as HTMLInputElement).value.trim();
      const v = Number(raw);
      if (raw === "") this.state.vehicle.cgHeight_m = null;
      else if (v >= 0 && v <= 1) this.state.vehicle.cgHeight_m = v;
      else return;
      this.deps.onChange();
    });
    this.root.querySelector<HTMLInputElement>('[data-lc="auto"]')!.addEventListener("change", (e) => {
      this.state.layout.autoAxleLoad = (e.target as HTMLInputElement).checked;
      this.deps.onChange();
    });
    this.root.querySelector('[data-lc="reset"]')!.addEventListener("click", () => {
      this.state.layout.pos = {};
      this.renderScene();
      this.deps.onChange();
    });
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
        this.state.profile = structuredClone(p);
        this.root.querySelectorAll("[data-profile]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        this.deps.onChange();
      }),
    );
    this.root.querySelector(".to-detail")!.addEventListener("click", () => this.deps.showDetail());

    this.renderScene();
    this.renderLinks();
    this.tray.render();
    this.renderKnobs();
  }

  /** 3D 表示を（必要なら読み込んでから）今の構成で描き直す */
  private async refresh3d(): Promise<void> {
    const box = this.root.querySelector<HTMLElement>(".scene3d");
    if (!box || box.hidden) return;
    if (!this.v3 || !box.querySelector("canvas")) {
      if (this.v3Loading) return;
      this.v3Loading = true;
      try {
        const mod = await import("./view3d");
        this.v3?.dispose(); // 画面を作り直したときは前の 3D を止める
        this.v3 = new mod.View3D(box);
        box.querySelector(".s3-msg")?.remove();
      } catch (e) {
        const m = box.querySelector(".s3-msg");
        if (m) m.textContent = `3D を表示できなかった：${(e as Error).message}`;
        return;
      } finally {
        this.v3Loading = false;
      }
    }
    this.v3.update(this.state, isDark());
  }

  /** 図の上の部品をドラッグで動かす */
  private attachMove(): void {
    const scene = this.root.querySelector<HTMLElement>(".scene")!;
    scene.addEventListener("pointerdown", (e) => {
      const zone = (e.target as Element).closest(".zone") as SVGGElement | null;
      if (!zone || e.button !== 0) return;
      const kind = zone.dataset.kind as Kind;
      const svgEl = scene.querySelector("svg")!;
      const k = 340 / svgEl.getBoundingClientRect().width; // 画面の px → 図の座標
      const start = cgInfo(this.state).boxes[kind];
      const c0 = { x: start.x + start.w / 2, y: start.y + start.h / 2 };
      const L = layoutFor(this.state.bodyStyle);
      trackDrag(e, 5, {
        start: () => this.root.classList.add("moving"),
        move: (ev, dx, dy) => {
          ev.preventDefault();
          this.state.layout.pos[kind] = clampCenter(kind, L, start.w, start.h, { x: c0.x + dx * k, y: c0.y + dy * k });
          this.renderScene();
          this.deps.onChange();
        },
        end: () => {
          this.root.classList.remove("moving");
          this.renderScene();
        },
      });
    });
  }

  private toggleLink(l: CheckLink): void {
    this.openLink = this.openLink === l ? null : l;
    this.renderLinks();
  }

  private renderKnobs(): void {
    const v = this.state.vehicle;
    this.root.querySelector('[data-out="gear"]')!.textContent = v.gearRatio.toFixed(2);
    this.root.querySelector('[data-out="driver"]')!.textContent = `${v.driverMass_kg.toFixed(0)} kg`;
  }

  // ---------------- 上面図 ----------------
  private linkStatus(link: CheckLink): Status {
    const items = this.checks.filter((c) => c.link === link);
    if (!items.length) return "ok";
    return statusOf(items.reduce((a, b) => (SEVERITY[b.level] < SEVERITY[a.level] ? b : a)).level);
  }

  private renderScene(): void {
    const st = this.state;
    const L = layoutFor(st.bodyStyle);
    const cg = cgInfo(st);
    const { battery: bb, inverter: ib, motor: mb } = cg.boxes;
    // 端子は相手のいる側に付ける
    const { battSide, dcSide, bt, ip, mp } = ports(st, cg.boxes);

    const part = (k: Kind, body: string) => `<g class="part${this.popKind === k ? " pop" : ""}" data-kind="${k}">${body}</g>`;
    // 線の太さは電線の断面積に合わせる
    const cw = (mm2: number) => 1.4 + Math.sqrt(mm2) * 0.36;
    const cable = (d: string, st: Status, mm2: number) =>
      `<path d="${d}" class="cable-under" style="stroke-width:${(cw(mm2) + 1.6).toFixed(2)}px"/><path d="${d}" class="cable ${st}" style="stroke-width:${cw(mm2).toFixed(2)}px"/>${st !== "error" ? `<path d="${d}" class="flow ${st}"/>` : ""}`;
    const sDC = this.linkStatus("battery-inverter");
    const sAC = this.linkStatus("inverter-motor");
    const dc = cable(cablePath(bt.pos, ip.pos, "h"), sDC, st.wiring.dc_mm2) + cable(cablePath(bt.neg, ip.neg, "h"), sDC, st.wiring.dc_mm2);
    const ac = ip.ac.map((a, i) => cable(cablePath(a, mp.ac[i], "v"), sAC, st.wiring.ac_mm2)).join("");

    const badge = (link: CheckLink, at: Pt, s: Status) =>
      `<g class="badge ${s}" data-link="${link}" transform="translate(${at.x.toFixed(1)} ${at.y.toFixed(1)})" role="button" tabindex="0" aria-label="${LINK_LABEL[link]}：${STATUS_LABEL[s]}"><circle r="10"/><text y="4">${STATUS_ICON[s]}</text></g>`;
    const mid = (a: Pt, b: Pt, dx = 0, dy = 0): Pt => ({ x: (a.x + b.x) / 2 + dx, y: (a.y + b.y) / 2 + dy });
    const gl = L.gearLabel(mp.sprocket);
    const gear = `<g class="badge gear" data-link="drive" transform="translate(${gl.x.toFixed(1)} ${gl.y.toFixed(1)})" role="button" tabindex="0" aria-label="ギア比"><rect x="-24" y="-9" width="48" height="18" rx="9"/><text y="4">×${st.vehicle.gearRatio.toFixed(2)}</text></g>`;

    const zone = (k: Kind) => {
      const z = cg.boxes[k];
      const p = st[k] as AnyPart;
      return `<g class="zone" data-kind="${k}"><rect x="${z.x - 4}" y="${z.y - 4}" width="${z.w + 8}" height="${z.h + 8}" rx="8"/><text x="${z.x + z.w / 2}" y="${z.y + z.h / 2 + 4}" text-anchor="middle">ここに載せる</text><title>${KIND_LABEL_JA[k]}：${esc(p.name)}\n${specLine(k, p)}\nドラッグで動かす／クリックで${KIND_LABEL_JA[k]}の一覧を出す</title></g>`;
    };

    this.root.querySelector(".scene")!.innerHTML = `<svg viewBox="0 0 340 460" role="img" aria-label="車体を上から見た図。${esc(st.battery.name)}、${esc(st.inverter.name)}、${esc(st.motor.name)} を載せている">
      ${L.base}
      ${L.drive(mp.sprocket)}
      ${part("battery", batterySvg(st.battery, bb, battSide))}
      ${part("inverter", inverterSvg(st.inverter, ib, dcSide))}
      ${part("motor", motorSvg(st.motor, mb))}
      ${dc}${ac}
      ${zone("battery")}${zone("inverter")}${zone("motor")}
      ${badge("battery-inverter", mid(bt.pos, ip.pos, 0, -16), sDC)}
      ${badge("inverter-motor", mid(ip.ac[2], mp.ac[2], L.acBadgeOffset.x, L.acBadgeOffset.y), sAC)}
      ${gear}
      ${this.cgMarker(cg.pt)}
      ${this.wheelbaseDim(L.frontAxleY, L.axleY)}
    </svg>`;
    this.popKind = null;
    this.renderLayoutStats(cg);
    if (this.show3d) void this.refresh3d();
  }

  private renderWiring(): void {
    if (this.lastResult) renderWiringCard(this.root, this.state, this.lastResult);
  }

  private cgMarker(p: Pt): string {
    return `<g class="cg" transform="translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})" aria-label="重心"><circle r="7"/><path d="M0 -7 A7 7 0 0 1 7 0 L0 0 Z M0 7 A7 7 0 0 1 -7 0 L0 0 Z"/><text x="10" y="4">重心</text></g>`;
  }

  private wheelbaseDim(y1: number, y2: number): string {
    const wb = this.state.vehicle.wheelbase_m;
    const m = (y1 + y2) / 2;
    return `<g class="dim"><line x1="7" y1="${y1}" x2="7" y2="${y2}"/><line x1="3" y1="${y1}" x2="11" y2="${y1}"/><line x1="3" y1="${y2}" x2="11" y2="${y2}"/><text transform="translate(15 ${m}) rotate(-90)" text-anchor="middle">ホイールベース ${wb ? (wb * 1000).toFixed(0) + " mm" : "—"}</text></g>`;
  }

  private renderLayoutStats(cg: ReturnType<typeof cgInfo>): void {
    const box = this.root.querySelector<HTMLElement>(".layout-card");
    if (!box) return;
    const rear = Math.round(cg.rearFrac * 100);
    const left = Math.round(cg.leftFrac * 100);
    box.querySelector(".lc-cg")!.innerHTML = `前 <b>${100 - rear}</b> : 後 <b>${rear}</b>　左 ${left} : 右 ${100 - left}　（重心は後車軸から ${cg.xFromRear_mm.toFixed(0)} mm、総質量 ${cg.mass_kg.toFixed(0)} kg）`;
    const w = box.querySelector<HTMLElement>(".lc-warn")!;
    w.hidden = cg.overlaps.length === 0;
    w.textContent = cg.overlaps.length ? `! 部品が重なっている：${cg.overlaps.join("、")}` : "";
  }

  private renderLinks(): void {
    const box = this.root.querySelector<HTMLElement>(".links")!;
    const st = this.state;
    const row = (link: CheckLink) => {
      const items = this.checks.filter((c) => c.link === link).sort((a, b) => SEVERITY[a.level] - SEVERITY[b.level]);
      if (link === "drive")
        return `<button class="wire drive" data-link="drive" aria-expanded="${this.openLink === link}"><span class="lk">${LINK_LABEL[link]}</span><span class="chip">チェーン ×${st.vehicle.gearRatio.toFixed(2)}</span></button>`;
      const worst = items.length ? statusOf(items[0].level) : "ok";
      const shown = worst === "ok" ? items : items.filter((c) => statusOf(c.level) !== "ok");
      return `<button class="wire ${worst}" data-link="${link}" aria-expanded="${this.openLink === link}"><span class="lk">${LINK_LABEL[link]}</span><span class="chip"><b aria-label="${STATUS_LABEL[worst]}">${STATUS_ICON[worst]}</b>${shown.map((c) => esc(c.short)).join("・")}</span></button>`;
    };
    box.innerHTML = row("battery-inverter") + row("inverter-motor") + row("drive");
    box.querySelectorAll<HTMLButtonElement>("[data-link]").forEach((b) => b.addEventListener("click", () => this.toggleLink(b.dataset.link as CheckLink)));

    const det = this.root.querySelector<HTMLElement>(".wire-detail")!;
    if (!this.openLink) {
      det.innerHTML = '<p class="muted small">つながりや図の丸い札をクリックすると、理由が見られる</p>';
      return;
    }
    const items = this.checks.filter((c) => c.link === this.openLink).sort((a, b) => SEVERITY[a.level] - SEVERITY[b.level]);
    det.innerHTML = `<ul>${items
      .map((c) => `<li class="${statusOf(c.level)}"><b>${LEVEL_ICON[c.level]} ${esc(c.title)}</b><span>${esc(c.detail)}</span></li>`)
      .join("")}</ul>`;
  }

  // ---------------- 部品の載せ替え ----------------
  private assign(kind: Kind, p: AnyPart): void {
    const st = this.state;
    if (kind === "battery") st.battery = structuredClone(p as Battery);
    else if (kind === "inverter") st.inverter = structuredClone(p as Inverter);
    else st.motor = structuredClone(p as Motor);
    this.popKind = kind;
    this.renderScene();
    this.tray.render();
    this.deps.onChange();
  }

  // ---------------- 結果 ----------------
  update(result: SimResult, checks: CheckItem[], cmp: { result: SimResult; label: string } | null = null): void {
    this.checks = checks;
    this.lastResult = result;
    this.renderWiring();
    if (!this.root.classList.contains("dragging") && !this.root.classList.contains("moving")) this.renderScene();
    this.renderLinks();

    const st = this.state;
    const D = st.settings.distance_m;
    const broken = checks.some((c) => c.level === "error");
    /** 比較との差。lowerIsBetter で良し悪しの言葉を付ける */
    const delta = (a: number | null, b: number | null | undefined, d: number, unit: string, lowerIsBetter: boolean) => {
      if (!cmp || a == null || b == null) return "";
      const dv = a - b;
      if (Math.abs(dv) < 0.5 * 10 ** -d) return `<div class="delta same">比較と同じ</div>`;
      const good = (dv < 0) === lowerIsBetter;
      return `<div class="delta ${good ? "good" : "bad"}">比較より ${dv > 0 ? "+" : "−"}${Math.abs(dv).toFixed(d)} ${unit}</div>`;
    };
    const big = (k: string, v: string, unit: string, dl = "", sub = "") =>
      `<div class="bigstat"><div class="k">${k}</div><div class="v">${v}<small>${unit}</small></div>${sub ? `<div class="bsub">${sub}</div>` : ""}${dl}</div>`;
    const big3 = this.root.querySelector<HTMLElement>(".big3")!;
    big3.classList.toggle("broken", broken);
    big3.innerHTML = [
      big(`${D} m タイム`, result.timeToDistance_s == null ? "届かず" : result.timeToDistance_s.toFixed(2), result.timeToDistance_s == null ? "" : "秒", delta(result.timeToDistance_s, cmp?.result.timeToDistance_s, 2, "秒", true)),
      big("最高速（長い直線）", result.topSpeed_kmh.toFixed(0), "km/h", delta(result.topSpeed_kmh, cmp?.result.topSpeed_kmh, 0, "km/h", false), `${result.timeToDistance_s == null ? "走行中の最高は" : `${D} m 地点では`} ${result.maxSpeedInRun_kmh.toFixed(0)} km/h`),
      big("総質量", result.totalMass_kg.toFixed(0), "kg", delta(result.totalMass_kg, cmp?.result.totalMass_kg, 0, "kg", true)),
    ].join("");

    const bar = this.root.querySelector<HTMLElement>(".cmp-bar")!;
    bar.innerHTML = cmp
      ? `<span class="small"><b>比較中：</b>${esc(cmp.label)}（走行画面の半透明の車）</span><span class="btns"><button data-cmp="save" title="今の構成で比較を置き換える">置き換え</button><button data-cmp="swap" title="今の構成と比較を入れ替える">入れ替え</button><button data-cmp="clear">やめる</button></span>`
      : `<button data-cmp="save">この構成を比較用に残す</button><span class="muted small">残してから部品を替えると、どちらが速いか並べて走らせられる</span>`;
    bar.querySelectorAll<HTMLButtonElement>("[data-cmp]").forEach((b) =>
      b.addEventListener("click", () => {
        const k = b.dataset.cmp;
        if (k === "save") this.deps.saveCompare();
        else if (k === "swap") this.deps.swapCompare();
        else this.deps.clearCompare();
      }),
    );

    const h = this.hint(result, checks);
    const p = this.root.querySelector<HTMLElement>(".hint")!;
    p.className = `hint ${h.level}`;
    p.innerHTML = `<span class="ic" aria-hidden="true">${h.level === "error" ? "✕" : h.level === "warn" ? "!" : "i"}</span><span>${h.text}</span>`;
  }

  /** いちばん大事なひとこと。使えない組み合わせならその理由、そうでなければ加速を決めている要因と打ち手 */
  private hint(r: SimResult, checks: CheckItem[]): { level: "error" | "warn" | "info"; text: string } {
    const err = checks.find((c) => c.level === "error");
    if (err) return { level: "error", text: `この組み合わせは使えない：${esc(err.title)}。${esc(err.detail)}` };

    const share: Partial<Record<LimitGroup, number>> = {};
    for (const [k, s] of Object.entries(r.limitShare) as [LimitReason, number][]) share[LIMIT_GROUP[k]] = (share[LIMIT_GROUP[k]] ?? 0) + s;
    const [g, s] = (Object.entries(share) as [LimitGroup, number][]).sort((a, b) => b[1] - a[1])[0] ?? ["motor", 0];
    const pct = `走行時間の ${(s * 100).toFixed(0)}%`;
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

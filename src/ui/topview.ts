// かんたん画面の上面図。車体（カート・フォーミュラ）と部品（電池・インバータ・モータ）のイラストを SVG で描く。
// 座標は viewBox 340×460、上が前。部品の大きさは質量の平方根で伸縮させる（重い部品ほど大きく見える）。
import type { BodyStyle, Category } from "../data/catalog";
import type { Battery, Inverter, Motor } from "../sim/types";

export type Kind = "battery" | "inverter" | "motor";
export const KINDS: Kind[] = ["battery", "inverter", "motor"];
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Pt {
  x: number;
  y: number;
}

const n = (x: number) => x.toFixed(1);

// ---------------- 共通の定義（グラデーション・模様） ----------------
export const DEFS_SVG = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
  <linearGradient id="g-alu" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e6e9ec"/><stop offset="1" stop-color="#a3aab1"/></linearGradient>
  <linearGradient id="g-steel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6f777e"/><stop offset=".45" stop-color="#dde1e4"/><stop offset="1" stop-color="#6f777e"/></linearGradient>
  <linearGradient id="g-steel-v" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#6f777e"/><stop offset=".45" stop-color="#dde1e4"/><stop offset="1" stop-color="#6f777e"/></linearGradient>
  <linearGradient id="g-mot-bldc" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1f2327"/><stop offset=".38" stop-color="#6d757d"/><stop offset="1" stop-color="#16191c"/></linearGradient>
  <linearGradient id="g-mot-im" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1b2c45"/><stop offset=".38" stop-color="#5d7fae"/><stop offset="1" stop-color="#14223a"/></linearGradient>
  <linearGradient id="g-mot-pmsm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b636b"/><stop offset=".38" stop-color="#e3e7ea"/><stop offset="1" stop-color="#4a5158"/></linearGradient>
  <linearGradient id="g-case" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a4047"/><stop offset="1" stop-color="#23272c"/></linearGradient>
  <linearGradient id="g-pod" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#173f86"/><stop offset=".6" stop-color="#2d63c4"/><stop offset="1" stop-color="#1a4692"/></linearGradient>
  <pattern id="p-carbon" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="4" fill="#2a2d31"/><rect width="2" height="2" fill="#33373c"/><rect x="2" y="2" width="2" height="2" fill="#33373c"/></pattern>
</defs></svg>`;

// ---------------- 部品の大きさ ----------------
/** 部品の質量がこの値のとき枠いっぱい。軽いほど小さく描く */
const REF_MASS: Record<Category, Record<Kind, number>> = {
  kart: { battery: 76, inverter: 3, motor: 27 },
  formula: { battery: 45, inverter: 8.62, motor: 15 },
};

export function drawnBox(kind: Kind, zone: Box, mass: number, cat: Category): Box {
  const f = Math.min(1, Math.max(0.62, Math.sqrt(mass / REF_MASS[cat][kind])));
  const w = zone.w * f;
  const h = zone.h * f;
  // モータは軸端（スプロケット）の位置をそろえるため右寄せ。電池は端子の位置が動きすぎないよう上寄せ
  const x = kind === "motor" ? zone.x + zone.w - w : zone.x + (zone.w - w) / 2;
  const y = kind === "battery" ? zone.y : zone.y + (zone.h - h) / 2;
  return { x, y, w, h };
}

// ---------------- 端子の位置 ----------------
export function batteryTerminals(b: Box, side: "left" | "right"): { pos: Pt; neg: Pt } {
  const y = b.y + 7;
  return side === "right"
    ? { pos: { x: b.x + b.w - 7, y }, neg: { x: b.x + b.w - 17, y } }
    : { pos: { x: b.x + 7, y }, neg: { x: b.x + 17, y } };
}

export function inverterPorts(b: Box, dcSide: "left" | "right"): { pos: Pt; neg: Pt; ac: Pt[] } {
  const x = dcSide === "left" ? b.x - 1 : b.x + b.w + 1;
  return {
    pos: { x, y: b.y + b.h * 0.32 },
    neg: { x, y: b.y + b.h * 0.58 },
    ac: [0.3, 0.5, 0.7].map((t) => ({ x: b.x + b.w * t, y: b.y + b.h + 2 })),
  };
}

const SHAFT = 12;
export function motorPorts(b: Box): { ac: Pt[]; sprocket: Pt } {
  const bodyW = b.w - SHAFT;
  const tb = Math.min(18, bodyW * 0.42);
  const cx = b.x + bodyW / 2;
  return { ac: [-1, 0, 1].map((k) => ({ x: cx + k * tb * 0.3, y: b.y + 5 })), sprocket: { x: b.x + b.w - 4, y: b.y + b.h / 2 } };
}

// ---------------- 部品のイラスト ----------------
function parseSP(name: string, voc: number): { S: number; P: number } {
  const m = name.match(/(\d+)S(\d+)P/);
  if (m) return { S: Number(m[1]), P: Number(m[2]) };
  return { S: Math.max(1, Math.round(voc / 3.6)), P: 1 };
}

function grid(count: number, w: number, h: number, minCell: number): { cols: number; rows: number; m: number } {
  let m = count;
  for (;;) {
    const cols = Math.max(1, Math.round(Math.sqrt((m * w) / h)));
    const rows = Math.ceil(m / cols);
    if (Math.min(w / cols, h / rows) >= minCell || m <= 4) return { cols, rows, m };
    m = Math.ceil(m * 0.7);
  }
}

export function batterySvg(p: Battery, b: Box, termSide: "left" | "right"): string {
  const lead = /鉛/.test(p.name);
  const cyl = !lead && /P42A|21700|18650|Li-ion/i.test(p.name);
  const label = b.h > 44 && b.w > 40;
  const inner = { x: b.x + 4, y: b.y + 13, w: b.w - 8, h: b.h - 17 - (label ? 9 : 0) };
  let s = `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" rx="5" fill="url(#g-case)" stroke="#15181b" stroke-width="1.2"/>`;
  // 上部のふた（端子・BMS）
  s += `<rect x="${n(b.x + 2)}" y="${n(b.y + 2)}" width="${n(b.w - 4)}" height="9" rx="3" fill="#1a1d21"/>`;

  if (lead) {
    // 12V 鉛電池 × 4（2×2）
    const cw = inner.w / 2;
    const ch = inner.h / 2;
    for (let r = 0; r < 2; r++)
      for (let c = 0; c < 2; c++) {
        const x = inner.x + c * cw + 1.5;
        const y = inner.y + r * ch + 1.5;
        s += `<rect x="${n(x)}" y="${n(y)}" width="${n(cw - 3)}" height="${n(ch - 3)}" rx="2" fill="#141414" stroke="#3a3a3a"/>`;
        s += `<rect x="${n(x + 2)}" y="${n(y + 2)}" width="${n(cw - 7)}" height="${n(Math.min(6, ch / 4))}" rx="1" fill="#555b61"/>`;
        s += `<circle cx="${n(x + 5)}" cy="${n(y + 5)}" r="2" fill="#d63031"/><circle cx="${n(x + cw - 8)}" cy="${n(y + 5)}" r="2" fill="#2d3436" stroke="#888" stroke-width=".5"/>`;
      }
  } else {
    const { S, P } = parseSP(p.name, p.openCircuitVoltage_V);
    const g = grid(S * P, inner.w, inner.h, cyl ? 3.2 : 4.5);
    const cw = inner.w / g.cols;
    const ch = inner.h / g.rows;
    for (let i = 0; i < g.m; i++) {
      const c = i % g.cols;
      const r = Math.floor(i / g.cols);
      const x = inner.x + c * cw;
      const y = inner.y + r * ch;
      if (cyl) {
        const rad = Math.min(cw, ch) / 2 - 0.35;
        s += `<circle cx="${n(x + cw / 2)}" cy="${n(y + ch / 2)}" r="${n(rad)}" fill="#17868d" stroke="#0b4a4f" stroke-width=".45"/>`;
        if (rad > 1.6) s += `<circle cx="${n(x + cw / 2)}" cy="${n(y + ch / 2)}" r="${n(rad * 0.35)}" fill="#dfe7e8"/>`;
      } else {
        s += `<rect x="${n(x + 0.6)}" y="${n(y + 0.6)}" width="${n(cw - 1.2)}" height="${n(ch - 1.2)}" rx="1" fill="#3577cf" stroke="#1f4f93" stroke-width=".5"/>`;
        s += `<rect x="${n(x + 1.2)}" y="${n(y + 1.2)}" width="${n(cw - 2.4)}" height="${n(Math.max(1, (ch - 2.4) * 0.25))}" fill="#6aa0e6" opacity=".7"/>`;
      }
    }
    // バスバー（セル同士をつなぐ金属板）
    for (let r = 0; r < g.rows; r++) {
      const y = inner.y + r * ch + ch * (cyl ? 0.5 : 0.62);
      s += `<line x1="${n(inner.x + 1)}" y1="${n(y)}" x2="${n(inner.x + inner.w - 1)}" y2="${n(y)}" stroke="${cyl ? "#cfd5d9" : "#c8873a"}" stroke-width="${cyl ? n(Math.min(cw, ch) * 0.28) : "1"}" opacity="${cyl ? ".55" : ".9"}"/>`;
    }
  }
  // BMS 基板
  const bx = termSide === "right" ? b.x + 5 : b.x + b.w - 21;
  s += `<rect x="${n(bx)}" y="${n(b.y + 3.5)}" width="16" height="6" rx="1" fill="#1f7a3a"/><rect x="${n(bx + 3)}" y="${n(b.y + 5)}" width="4" height="3" fill="#111"/><rect x="${n(bx + 9)}" y="${n(b.y + 5)}" width="4" height="3" fill="#111"/>`;
  // 端子
  const t = batteryTerminals(b, termSide);
  s += `<circle cx="${n(t.pos.x)}" cy="${n(t.pos.y)}" r="3.4" fill="#d63031" stroke="#7a1010"/><circle cx="${n(t.neg.x)}" cy="${n(t.neg.y)}" r="3.4" fill="#2d3436" stroke="#000"/>`;
  if (label)
    s += `<text x="${n(b.x + b.w / 2)}" y="${n(b.y + b.h - 3)}" text-anchor="middle" font-size="7" fill="#fff" opacity=".85">${p.openCircuitVoltage_V.toFixed(0)}V ${p.capacity_Ah.toFixed(0)}Ah</text>`;
  return s;
}

export function inverterSvg(p: Inverter, b: Box, dcSide: "left" | "right"): string {
  let s = `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" rx="4" fill="url(#g-alu)" stroke="#6d747b" stroke-width="1"/>`;
  // 放熱フィン
  const horiz = b.w >= b.h;
  if (horiz) for (let x = b.x + 5; x < b.x + b.w - 4; x += 3.4) s += `<line x1="${n(x)}" y1="${n(b.y + 4)}" x2="${n(x)}" y2="${n(b.y + b.h - 4)}" stroke="#868d94" stroke-width=".8"/>`;
  else for (let y = b.y + 5; y < b.y + b.h - 4; y += 3.4) s += `<line x1="${n(b.x + 4)}" y1="${n(y)}" x2="${n(b.x + b.w - 4)}" y2="${n(y)}" stroke="#868d94" stroke-width=".8"/>`;
  // 銘板
  const pw = Math.min(b.w * 0.62, 40);
  const ph = 11;
  const px = b.x + (b.w - pw) / 2;
  const py = b.y + (b.h - ph) / 2;
  s += `<rect x="${n(px)}" y="${n(py)}" width="${n(pw)}" height="${ph}" rx="2" fill="#20242a"/>`;
  s += `<text x="${n(px + pw / 2)}" y="${n(py + 8)}" text-anchor="middle" font-size="7" font-weight="700" fill="#fff">${p.maxCurrent_A.toFixed(0)}A</text>`;
  // 信号コネクタ
  const sx = dcSide === "left" ? b.x + b.w - 12 : b.x + 4;
  s += `<rect x="${n(sx)}" y="${n(b.y - 2)}" width="8" height="5" rx="1" fill="#111"/>`;
  // 直流端子（赤＋・黒−）
  const pt = inverterPorts(b, dcSide);
  s += `<circle cx="${n(pt.pos.x)}" cy="${n(pt.pos.y)}" r="3.4" fill="#d63031" stroke="#5a0c0c"/><circle cx="${n(pt.neg.x)}" cy="${n(pt.neg.y)}" r="3.4" fill="#2d3436" stroke="#000"/>`;
  // 三相端子 U V W
  for (const a of pt.ac) s += `<rect x="${n(a.x - 2.5)}" y="${n(a.y - 5)}" width="5" height="6" rx="1" fill="#f08a24" stroke="#8a4a0c" stroke-width=".6"/>`;
  return s;
}

export function motorSvg(p: Motor, b: Box): string {
  const emrax = /emrax/i.test(p.id);
  const grad = p.type === "IM" ? "g-mot-im" : emrax || p.type === "PMSM" ? "g-mot-pmsm" : "g-mot-bldc";
  const bodyW = b.w - SHAFT;
  let s = `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(bodyW)}" height="${n(b.h)}" rx="4" fill="url(#${grad})" stroke="#111" stroke-width=".8"/>`;
  // 冷却リブ
  for (let x = b.x + 6; x < b.x + bodyW - 5; x += 3.6) s += `<line x1="${n(x)}" y1="${n(b.y + 1.5)}" x2="${n(x)}" y2="${n(b.y + b.h - 1.5)}" stroke="#000" stroke-width=".6" opacity=".28"/>`;
  if (emrax) {
    // 軸方向磁束モータの青い帯
    s += `<rect x="${n(b.x + bodyW * 0.38)}" y="${n(b.y)}" width="${n(bodyW * 0.24)}" height="${n(b.h)}" fill="#1f5fbf" opacity=".85"/>`;
  }
  // 両端のふた
  s += `<rect x="${n(b.x)}" y="${n(b.y)}" width="5" height="${n(b.h)}" rx="2" fill="#000" opacity=".35"/>`;
  s += `<rect x="${n(b.x + bodyW - 4)}" y="${n(b.y + 1)}" width="4" height="${n(b.h - 2)}" rx="1.5" fill="#000" opacity=".3"/>`;
  // 軸とスプロケット
  const sh = Math.max(3, b.h * 0.16);
  s += `<rect x="${n(b.x + bodyW)}" y="${n(b.y + b.h / 2 - sh / 2)}" width="${SHAFT - 1}" height="${n(sh)}" fill="url(#g-steel)"/>`;
  const sp = motorPorts(b).sprocket;
  const sph = Math.min(b.h * 0.5, 16);
  s += `<rect x="${n(sp.x - 2.5)}" y="${n(sp.y - sph / 2)}" width="5" height="${n(sph)}" rx="1" fill="#4a4f55" stroke="#22262a" stroke-width=".8" stroke-dasharray="1.2 1"/>`;
  // 端子箱と三相端子
  const tb = Math.min(18, bodyW * 0.42);
  const cx = b.x + bodyW / 2;
  s += `<rect x="${n(cx - tb / 2)}" y="${n(b.y + 1)}" width="${n(tb)}" height="9" rx="2" fill="#111"/>`;
  for (const a of motorPorts(b).ac) s += `<circle cx="${n(a.x)}" cy="${n(a.y)}" r="1.8" fill="#f08a24"/>`;
  if (bodyW > 34 && b.h > 26)
    s += `<text x="${n(cx)}" y="${n(b.y + b.h - 4)}" text-anchor="middle" font-size="7" font-weight="700" fill="#fff" opacity=".9">${p.peakTorque_Nm.toFixed(0)}Nm</text>`;
  return s;
}

export function partSvg(kind: Kind, part: Battery | Inverter | Motor, b: Box, side: "left" | "right" = "right"): string {
  if (kind === "battery") return batterySvg(part as Battery, b, side);
  if (kind === "inverter") return inverterSvg(part as Inverter, b, side === "right" ? "left" : "right");
  return motorSvg(part as Motor, b);
}

/** 一覧のカード用の小さな絵 */
export function thumbSvg(kind: Kind, part: Battery | Inverter | Motor, cat: Category, w = 64, h = 46): string {
  const zone = { x: 4, y: 5, w: w - 8, h: h - 9 };
  const b = drawnBox(kind, zone, part.mass_kg, cat);
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">${partSvg(kind, part, b)}</svg>`;
}

// ---------------- 車体 ----------------
function tyre(cx: number, cy: number, w: number, h: number): string {
  const x = cx - w / 2;
  const y = cy - h / 2;
  let s = `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(Math.min(w, h) * 0.22)}" fill="#1b1d20"/>`;
  for (let yy = y + 4; yy < y + h - 2; yy += 4.5) s += `<line x1="${n(x + 2.5)}" y1="${n(yy)}" x2="${n(x + w - 2.5)}" y2="${n(yy)}" stroke="#34383d" stroke-width="1.3"/>`;
  s += `<rect x="${n(x + 1.5)}" y="${n(y + 1.5)}" width="${n(w - 3)}" height="${n(h - 3)}" rx="${n(Math.min(w, h) * 0.18)}" fill="none" stroke="#2d3135"/>`;
  return s;
}

function tube(d: string, w = 6): string {
  return `<path d="${d}" fill="none" stroke="#69717a" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="#d3d7db" stroke-width="${n(w * 0.32)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

const mirror = (d: string) => d.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_, x, y) => `${340 - Number(x)} ${y}`);

function driver(cx: number, cy: number, armsTo: number | null): string {
  let s = `<ellipse cx="${cx}" cy="${cy + 14}" rx="30" ry="12.5" fill="#2e5fa8"/>`;
  if (armsTo != null)
    s += `<path d="M ${cx - 24} ${cy + 10} L ${cx - 25} ${armsTo + 2}" stroke="#2e5fa8" stroke-width="7" stroke-linecap="round"/><path d="M ${cx + 24} ${cy + 10} L ${cx + 25} ${armsTo + 2}" stroke="#2e5fa8" stroke-width="7" stroke-linecap="round"/>`;
  return s;
}
function helmet(cx: number, cy: number): string {
  return `<circle cx="${cx}" cy="${cy}" r="15" fill="#f4f4f4" stroke="#b9bec3"/><rect x="${cx - 4}" y="${cy - 15}" width="8" height="30" fill="#d7263d"/><path d="M ${cx - 11} ${cy - 7} Q ${cx} ${cy - 17} ${cx + 11} ${cy - 7}" stroke="#1d1f22" stroke-width="3.2" fill="none" stroke-linecap="round"/>`;
}

export interface Layout {
  zones: Record<Kind, Box>;
  /** 電池の端子を置く側（インバータのある側） */
  battTermSide: "left" | "right";
  /** インバータの直流端子の側（電池のある側） */
  dcSide: "left" | "right";
  /** 後車軸（フォーミュラはデフ）の y */
  axleY: number;
  /** 前車軸の y（ホイールベースの縮尺に使う） */
  frontAxleY: number;
  /** 部品を動かせる範囲（部品の外形がこの中に収まる） */
  bounds: Box;
  /** モータ中心の y の上限（後車軸・デフより前に置く） */
  motorMaxY: number;
  /** 部品と重なってはいけない所（シート・コクピット） */
  seat: Box;
  /** ドライバの重心の位置 */
  driverPt: Pt;
  /** 車体（パワートレイン以外）の重心の位置 */
  chassisCg: Pt;
  /** 後輪のトレッド（左右の車輪中心の間隔）[px] */
  trackPx: number;
  /** インバータ→モータの札を三相ケーブルの中点からずらす量 */
  acBadgeOffset: Pt;
  /** ギア比の札の位置 */
  gearLabel(sprocket: Pt): Pt;
  base: string;
  drive(sprocket: Pt): string;
}

// ---- カート（INTREPID CRUISER を想定：ホイールベース 1048 mm、CIK タイヤ） ----
const KART_BASE = (() => {
  let s = "";
  s += `<rect x="132" y="56" width="76" height="246" rx="16" fill="#2b2f33" opacity=".16"/>`; // フロアトレイ
  s += tyre(62, 95, 28, 54) + tyre(278, 95, 28, 54) + tyre(40, 330, 50, 62) + tyre(300, 330, 50, 62);
  s += tube("M 76 95 L 112 95", 4) + tube("M 264 95 L 228 95", 4); // ナックル
  const rail = "M 128 45 L 112 95 L 104 170 L 106 300 L 116 345";
  s += tube(rail) + tube(mirror(rail));
  s += tube("M 112 95 L 228 95") + tube("M 104 170 L 236 170") + tube("M 116 345 L 224 345");
  s += tube("M 100 56 Q 170 14 240 56", 5) + tube("M 128 45 Q 170 30 212 45", 4); // フロントバンパー
  const nerf = "M 104 146 L 62 146 Q 50 146 50 160 L 50 276 Q 50 290 62 290 L 106 290";
  s += tube(nerf, 5) + tube(mirror(nerf), 5); // サイドバンパー
  s += tube("M 50 370 Q 50 384 62 384 L 278 384 Q 290 384 290 370", 5) + tube("M 116 345 L 116 384", 4) + tube("M 224 345 L 224 384", 4); // リヤバンパー
  s += `<path d="M 112 48 Q 170 22 228 48 L 220 62 Q 170 42 120 62 Z" fill="#2e5fa8"/>`; // ノーズ
  s += `<rect x="152" y="66" width="8" height="14" rx="2" fill="#9aa1a8"/><rect x="180" y="66" width="8" height="14" rx="2" fill="#9aa1a8"/>`; // ペダル
  s += `<path d="M 170 112 L 100 104 M 170 112 L 240 104" stroke="#4b5056" stroke-width="1.6"/><path d="M 170 112 L 170 180" stroke="#2a2d31" stroke-width="3.2"/>`; // ステアリング
  s += `<rect x="140" y="196" width="60" height="106" rx="26" fill="#1f2328"/><rect x="146" y="204" width="48" height="90" rx="20" fill="#31363c"/>`; // シート
  s += driver(170, 236, 182);
  s += `<rect x="137" y="176" width="66" height="9" rx="4.5" fill="#1d1f22"/><circle cx="170" cy="180.5" r="4" fill="#4a4f55"/><circle cx="145" cy="183" r="4.2" fill="#202225"/><circle cx="195" cy="183" r="4.2" fill="#202225"/>`;
  s += helmet(170, 236);
  return s;
})();

const KART: Layout = {
  zones: {
    battery: { x: 38, y: 150, w: 94, h: 138 },
    inverter: { x: 206, y: 124, w: 80, h: 56 },
    motor: { x: 206, y: 236, w: 62, h: 60 },
  },
  battTermSide: "right",
  dcSide: "left",
  axleY: 330,
  frontAxleY: 95,
  bounds: { x: 14, y: 40, w: 312, h: 286 },
  motorMaxY: 300,
  seat: { x: 140, y: 196, w: 60, h: 106 },
  driverPt: { x: 170, y: 248 },
  chassisCg: { x: 170, y: 212 },
  trackPx: 260,
  acBadgeOffset: { x: 18, y: 0 },
  gearLabel: (sp) => ({ x: sp.x - 30, y: 312 }),
  base: KART_BASE,
  drive: (sp) => {
    let s = `<rect x="20" y="325.5" width="300" height="9" rx="2" fill="url(#g-steel)"/>`; // 後車軸 Ø40
    s += `<rect x="104" y="320" width="12" height="20" rx="2" fill="#2a2d31"/><rect x="224" y="320" width="12" height="20" rx="2" fill="#2a2d31"/>`; // ベアリング
    s += `<rect x="162" y="306" width="6" height="48" rx="1" fill="#8a9096"/><rect x="157" y="299" width="16" height="12" rx="2.5" fill="#c62828"/>`; // ブレーキ
    const ax = Math.min(310, Math.max(30, sp.x)); // ドリブンスプロケットは車軸の上をモータに合わせて動く
    s += chain(sp, { x: ax, y: 330 });
    s += `<rect x="${n(ax - 3)}" y="308" width="6" height="44" rx="1" fill="#4a4f55" stroke="#22262a" stroke-dasharray="1.4 1.1"/>`; // ドリブンスプロケット
    return s;
  },
};

// ---- 学生フォーミュラ ----
const FORMULA_BASE = (() => {
  let s = "";
  s += `<rect x="50" y="18" width="240" height="16" rx="3" fill="#2a2d31"/><rect x="72" y="37" width="196" height="7" rx="2" fill="#3a3e43"/>`; // フロントウイング
  s += `<rect x="44" y="12" width="8" height="34" rx="2" fill="#2d63c4"/><rect x="288" y="12" width="8" height="34" rx="2" fill="#2d63c4"/>`;
  s += tyre(70, 100, 46, 64) + tyre(270, 100, 46, 64) + tyre(56, 355, 60, 74) + tyre(284, 355, 60, 74);
  const sus = "M 144 92 L 93 95 M 148 116 L 93 106 M 128 330 L 86 347 M 134 374 L 86 364";
  s += `<path d="${sus}" stroke="#3c4146" stroke-width="2.2"/><path d="${mirror(sus)}" stroke="#3c4146" stroke-width="2.2"/>`;
  const pod = "M 126 170 L 96 178 Q 82 182 82 196 L 82 284 Q 82 298 96 299 L 126 300 Z";
  s += `<path d="${pod}" fill="url(#g-pod)" stroke="#102a5c"/><path d="${mirror(pod)}" fill="url(#g-pod)" stroke="#102a5c"/>`; // サイドポッド
  s += tube("M 130 300 L 140 386 L 200 386 L 210 300", 4) + tube("M 140 386 L 210 300", 2.5); // リヤフレーム
  s += `<path d="M 160 34 Q 170 26 180 34 L 196 110 L 214 190 L 214 300 L 126 300 L 126 190 L 144 110 Z" fill="url(#p-carbon)" stroke="#111"/>`; // モノコック
  s += `<ellipse cx="170" cy="168" rx="25" ry="40" fill="#111"/>`; // コクピット
  s += driver(170, 178, null);
  s += `<rect x="151" y="138" width="38" height="7" rx="3" fill="#1d1f22"/>`;
  s += helmet(170, 178);
  s += `<rect x="139" y="211" width="62" height="6" rx="3" fill="url(#g-steel)"/>`; // ロールフープ
  s += `<path d="M 150 386 L 150 404 M 190 386 L 190 404" stroke="#3c4146" stroke-width="2.5"/>`;
  s += `<rect x="92" y="404" width="156" height="18" rx="3" fill="#2a2d31"/><rect x="100" y="396" width="140" height="6" rx="2" fill="#3a3e43"/>`; // リヤウイング
  s += `<rect x="86" y="392" width="7" height="34" rx="2" fill="#2d63c4"/><rect x="247" y="392" width="7" height="34" rx="2" fill="#2d63c4"/>`;
  return s;
})();

const FORMULA: Layout = {
  zones: {
    battery: { x: 130, y: 222, w: 80, h: 74 },
    inverter: { x: 84, y: 184, w: 40, h: 106 },
    motor: { x: 130, y: 302, w: 72, h: 40 },
  },
  battTermSide: "left",
  dcSide: "right",
  axleY: 355,
  frontAxleY: 100,
  bounds: { x: 40, y: 50, w: 260, h: 300 },
  motorMaxY: 322,
  seat: { x: 145, y: 128, w: 50, h: 92 },
  driverPt: { x: 170, y: 185 },
  chassisCg: { x: 170, y: 228 },
  trackPx: 228,
  acBadgeOffset: { x: -34, y: 4 },
  gearLabel: (sp) => ({ x: sp.x + 30, y: 340 }),
  base: FORMULA_BASE,
  drive: (sp) => {
    let s = tube("M 86 355 L 154 355", 4) + tube("M 186 355 L 254 355", 4); // ドライブシャフト
    s += `<rect x="154" y="343" width="32" height="24" rx="5" fill="#6b7178" stroke="#3d4247"/>`; // デフ
    s += `<rect x="186" y="352" width="10" height="6" fill="url(#g-steel)"/>`;
    s += chain(sp, { x: 196, y: 355 });
    s += `<rect x="193" y="337" width="6" height="36" rx="1" fill="#4a4f55" stroke="#22262a" stroke-dasharray="1.4 1.1"/>`; // デフのスプロケット
    return s;
  },
};

/** チェーン（上から見ると細い帯） */
function chain(a: Pt, b: Pt): string {
  return `<line x1="${n(a.x)}" y1="${n(a.y)}" x2="${n(b.x)}" y2="${n(b.y)}" stroke="#2b2b2b" stroke-width="4.5" stroke-linecap="round"/><line x1="${n(a.x)}" y1="${n(a.y)}" x2="${n(b.x)}" y2="${n(b.y)}" stroke="#8b8f94" stroke-width="1.4" stroke-dasharray="1.6 1.4"/>`;
}

/** 部品の外形（中心を pos に置く。pos が無ければ既定の場所） */
export function partBox(kind: Kind, L: Layout, mass: number, cat: Category, pos?: Pt): Box {
  const b = drawnBox(kind, L.zones[kind], mass, cat);
  if (!pos) return b;
  return { x: pos.x - b.w / 2, y: pos.y - b.h / 2, w: b.w, h: b.h };
}

/** 部品の中心を動かせる範囲に収める */
export function clampCenter(kind: Kind, L: Layout, w: number, h: number, p: Pt): Pt {
  const B = L.bounds;
  let x = Math.min(B.x + B.w - w / 2, Math.max(B.x + w / 2, p.x));
  let y = Math.min(B.y + B.h - h / 2, Math.max(B.y + h / 2, p.y));
  if (kind === "motor") y = Math.min(y, L.motorMaxY);
  x = Math.round(x * 2) / 2;
  y = Math.round(y * 2) / 2;
  return { x, y };
}

export const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function layoutFor(body: BodyStyle): Layout {
  return body === "formula" ? FORMULA : KART;
}

// ---------------- 配線 ----------------
/** 2点を結ぶ高電圧ケーブル（オレンジ）の経路 */
export function cablePath(a: Pt, b: Pt, bend: "h" | "v"): string {
  if (bend === "h") {
    const mx = (a.x + b.x) / 2;
    return `M ${n(a.x)} ${n(a.y)} C ${n(mx)} ${n(a.y)} ${n(mx)} ${n(b.y)} ${n(b.x)} ${n(b.y)}`;
  }
  const my = (a.y + b.y) / 2;
  return `M ${n(a.x)} ${n(a.y)} C ${n(a.x)} ${n(my)} ${n(b.x)} ${n(my)} ${n(b.x)} ${n(b.y)}`;
}

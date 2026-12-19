// 部品配置から重心と荷重配分を求める（第3段階）。上面図の座標（px）をホイールベースで mm に直す。
import type { Category } from "../data/catalog";
import type { AppState } from "./state";
import { batteryTerminals, inverterPorts, layoutFor, motorPorts, overlaps, partBox, type Box, type Kind, type Pt } from "./topview";

const KINDS: Kind[] = ["battery", "inverter", "motor"];
const LABEL: Record<Kind, string> = { battery: "バッテリ", inverter: "インバータ", motor: "モータ" };

export interface CgInfo {
  /** 重心の位置（図の座標） */
  pt: Pt;
  /** 後車軸から前へ [mm] */
  xFromRear_mm: number;
  /** 車体中心から左へ [mm] */
  yLeft_mm: number;
  /** 後輪（駆動輪）にかかる荷重の割合（静止時） */
  rearFrac: number;
  /** 左側の車輪にかかる荷重の割合 */
  leftFrac: number;
  mass_kg: number;
  mmPerPx: number;
  boxes: Record<Kind, Box>;
  /** 重なっている部品の組（説明文） */
  overlaps: string[];
}

export function partBoxes(s: AppState): Record<Kind, Box> {
  const L = layoutFor(s.bodyStyle);
  const cat = s.bodyStyle as Category;
  return {
    battery: partBox("battery", L, s.battery.mass_kg, cat, s.layout.pos.battery),
    inverter: partBox("inverter", L, s.inverter.mass_kg, cat, s.layout.pos.inverter),
    motor: partBox("motor", L, s.motor.mass_kg, cat, s.layout.pos.motor),
  };
}

export function cgInfo(s: AppState): CgInfo {
  const L = layoutFor(s.bodyStyle);
  const boxes = partBoxes(s);
  const c = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
  const pts: [number, Pt][] = [
    [s.vehicle.chassisMass_kg, L.chassisCg],
    [s.vehicle.driverMass_kg, L.driverPt],
    [s.battery.mass_kg, c(boxes.battery)],
    [s.inverter.mass_kg, c(boxes.inverter)],
    [s.motor.mass_kg, c(boxes.motor)],
  ];
  const M = pts.reduce((a, [m]) => a + m, 0) || 1;
  const pt = { x: pts.reduce((a, [m, p]) => a + m * p.x, 0) / M, y: pts.reduce((a, [m, p]) => a + m * p.y, 0) / M };
  const wbPx = L.axleY - L.frontAxleY;
  const wb_mm = (s.vehicle.wheelbase_m ?? 1) * 1000;
  const mmPerPx = wb_mm / wbPx;
  const xRearPx = L.axleY - pt.y;
  const ov: string[] = [];
  for (let i = 0; i < KINDS.length; i++) {
    for (let j = i + 1; j < KINDS.length; j++) if (overlaps(boxes[KINDS[i]], boxes[KINDS[j]])) ov.push(`${LABEL[KINDS[i]]}と${LABEL[KINDS[j]]}`);
    if (overlaps(boxes[KINDS[i]], L.seat)) ov.push(`${LABEL[KINDS[i]]}と${s.bodyStyle === "kart" ? "シート" : "コクピット"}`);
  }
  return {
    pt,
    xFromRear_mm: xRearPx * mmPerPx,
    yLeft_mm: (170 - pt.x) * mmPerPx,
    rearFrac: Math.min(1, Math.max(0, 1 - xRearPx / wbPx)),
    leftFrac: Math.min(1, Math.max(0, 0.5 + (170 - pt.x) / L.trackPx)),
    mass_kg: M,
    mmPerPx,
    boxes,
    overlaps: ov,
  };
}

/** 端子の位置。電池とインバータは相手のいる側に端子を付ける */
export function ports(s: AppState, boxes = partBoxes(s)) {
  const { battery: bb, inverter: ib, motor: mb } = boxes;
  const battSide: "left" | "right" = ib.x + ib.w / 2 >= bb.x + bb.w / 2 ? "right" : "left";
  const dcSide: "left" | "right" = battSide === "right" ? "left" : "right";
  return { battSide, dcSide, bt: batteryTerminals(bb, battSide), ip: inverterPorts(ib, dcSide), mp: motorPorts(mb) };
}

/** cablePath と同じ 3 次ベジェ曲線の長さ [px] */
function bezierLength(a: Pt, b: Pt, bend: "h" | "v"): number {
  const p1 = bend === "h" ? { x: (a.x + b.x) / 2, y: a.y } : { x: a.x, y: (a.y + b.y) / 2 };
  const p2 = bend === "h" ? { x: (a.x + b.x) / 2, y: b.y } : { x: b.x, y: (a.y + b.y) / 2 };
  let len = 0;
  let prev = a;
  for (let i = 1; i <= 24; i++) {
    const t = i / 24;
    const u = 1 - t;
    const q = {
      x: u * u * u * a.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * b.x,
      y: u * u * u * a.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * b.y,
    };
    len += Math.hypot(q.x - prev.x, q.y - prev.y);
    prev = q;
  }
  return len;
}

/** 引き回しの余裕（図の長さに掛ける）と、端子・曲げの分 [m] */
export const CABLE_SLACK = 1.25;
export const CABLE_END_M = 0.15;

/** 電線 1 本あたりの長さ [m]。直流は＋と−の長い方、三相は 3 本の長い方 */
export function cableLengths(s: AppState): { dc_m: number; ac_m: number } {
  const L = layoutFor(s.bodyStyle);
  const mmPerPx = ((s.vehicle.wheelbase_m ?? 1) * 1000) / (L.axleY - L.frontAxleY);
  const p = ports(s);
  const px2m = (px: number) => (px * mmPerPx * CABLE_SLACK) / 1000 + CABLE_END_M;
  const dc = Math.max(bezierLength(p.bt.pos, p.ip.pos, "h"), bezierLength(p.bt.neg, p.ip.neg, "h"));
  const ac = Math.max(...p.ip.ac.map((a, i) => bezierLength(a, p.mp.ac[i], "v")));
  return { dc_m: px2m(dc), ac_m: px2m(ac) };
}

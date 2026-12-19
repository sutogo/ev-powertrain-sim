// 部品配置から重心と荷重配分を求める（第3段階）。上面図の座標（px）をホイールベースで mm に直す。
import type { Category } from "../data/catalog";
import type { AppState } from "./form";
import { layoutFor, overlaps, partBox, type Box, type Kind, type Pt } from "./topview";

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

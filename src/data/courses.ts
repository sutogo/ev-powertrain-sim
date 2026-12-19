// 簡易ラップのコース例。直線とコーナーの区間列。角を丸めた四角形（コーナー半径が交互）は必ず閉じる。
import type { Course, Segment } from "../sim/lap";
import type { Category } from "./catalog";

const S = (length_m: number): Segment => ({ kind: "straight", length_m });
const C = (radius_m: number, angle_deg: number): Segment => ({ kind: "corner", radius_m, angle_deg });
/** 左・右・左のシケイン（向きは元に戻る） */
const chicane = (r: number, a: number): Segment[] => [C(r, a), C(r, -2 * a), C(r, a)];

export const COURSES: Record<Category, Course[]> = {
  kart: [
    { id: "kart-oval", name: "楕円コース（1周 約370 m）", laps: 10, segments: [S(120), C(20, 180), S(120), C(20, 180)] },
    { id: "kart-rect", name: "四角コース（1周 約420 m）", laps: 10, segments: [S(120), C(10, 90), S(60), C(10, 90), S(120), C(10, 90), S(60), C(10, 90)] },
    { id: "kart-hairpin", name: "ヘアピン往復（1周 約340 m）", laps: 10, segments: [S(150), C(6, 180), S(150), C(6, 180)] },
    {
      id: "kart-tech",
      name: "テクニカル（1周 約460 m）",
      laps: 10,
      segments: [S(90), ...chicane(12, 35), S(30), C(8, 90), S(50), C(16, 90), S(90), ...chicane(12, 35), S(30), C(8, 90), S(50), C(16, 90)],
    },
  ],
  formula: [
    {
      id: "fsae-endurance",
      name: "エンデュランス風（1周 約0.9 km × 22周）",
      laps: 22,
      segments: [S(150), ...chicane(20, 30), S(100), C(12, 90), S(80), C(20, 90), S(150), ...chicane(20, 30), S(100), C(12, 90), S(80), C(20, 90)],
    },
    {
      id: "fsae-autocross",
      name: "オートクロス風（1周 約0.7 km）",
      laps: 1,
      segments: [S(120), ...chicane(15, 40), S(60), C(9, 90), S(50), C(25, 90), S(120), ...chicane(15, 40), S(60), C(9, 90), S(50), C(25, 90)],
    },
    { id: "fsae-oval", name: "楕円コース（1周 約0.6 km）", laps: 10, segments: [S(200), C(30, 180), S(200), C(30, 180)] },
  ],
};

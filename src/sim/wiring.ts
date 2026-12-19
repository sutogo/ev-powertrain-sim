// 配線（第3段階）。電線の長さと太さから抵抗・電圧降下・発熱を求め、太さが足りるかの目安を出す。
// 銅線の抵抗率 1.72e-8 Ω·m（20℃）、温度係数 0.00393 /K。許容電流は単心・空中配線の連続の目安。

export const CABLE_SIZES_MM2 = [4, 6, 10, 16, 25, 35, 50, 70, 95] as const;

/** 連続で流せる電流の目安 [A]（単心・空中・耐熱ビニル相当）。実際は電線の種類・束ね方・周囲温度で変わる */
export const AMPACITY_A: Record<number, number> = { 4: 40, 6: 55, 10: 75, 16: 100, 25: 135, 35: 165, 50: 205, 70: 255, 95: 310 };
/** 加速の数秒間だけなら連続の目安の何倍まで流してよいとみなすか */
export const SHORT_TIME_FACTOR = 2;

const RHO_CU = 1.72e-8;
const ALPHA_CU = 0.00393;

/** 電線 1 本の抵抗 [Ω] */
export function wireResistance(length_m: number, size_mm2: number, temp_C = 40): number {
  return (RHO_CU * (1 + ALPHA_CU * (temp_C - 20)) * length_m) / (size_mm2 * 1e-6);
}

export interface CableCheck {
  /** 回路の抵抗 [Ω]（直流は＋と−の往復、三相は 1 本分） */
  resistance_ohm: number;
  /** ピーク電流での電圧降下 [V]（直流は往復、三相は 1 本分） */
  drop_V: number;
  /** ピーク電流での発熱（全部の線の合計）[W] */
  peakLoss_W: number;
  /** 連続の許容電流の目安 [A] */
  ampacity_A: number;
  level: "ok" | "warn" | "error";
  /** 判定を満たす最小の太さ [mm²] */
  recommend_mm2: number | null;
  /** 判定の理由（画面表示用） */
  reason: string;
}

/** 市販のヒューズの定格 [A] */
export const FUSE_SIZES_A = [30, 40, 50, 60, 80, 100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500, 600, 800];
export const nextFuse = (a: number) => FUSE_SIZES_A.find((f) => f >= a) ?? Math.ceil(a / 100) * 100;

/**
 * kind="dc"：電池→インバータの＋と−の2本。kind="ac"：インバータ→モータの三相3本（相電流は実効値）。
 * cont_A：電線が連続して耐えるべき電流。直流はヒューズ・BMS の遮断電流（電線はそれ以上に耐える太さにする）、
 *         三相はモータの連続電流。peak_A：計算上のピーク電流（電圧降下と発熱の計算に使う）。
 * 判定：cont_A が連続の目安以下、かつ peak_A が短時間の目安（×SHORT_TIME_FACTOR）以下なら OK。
 *       cont_A が目安を超える（1.25 倍まで）なら注意、それ以上か peak_A が短時間の目安を超えたら太さ不足。
 */
export function checkCable(kind: "dc" | "ac", length_m: number, size_mm2: number, peak_A: number, cont_A: number = peak_A): CableCheck {
  const r1 = wireResistance(length_m, size_mm2);
  const n = kind === "dc" ? 2 : 3;
  const resistance = kind === "dc" ? 2 * r1 : r1;
  const amp = AMPACITY_A[size_mm2] ?? 0;
  const tooHot = peak_A > amp * SHORT_TIME_FACTOR;
  const level = cont_A > amp * 1.25 || tooHot ? "error" : cont_A > amp ? "warn" : "ok";
  const rec = CABLE_SIZES_MM2.find((s) => cont_A <= AMPACITY_A[s] && peak_A <= AMPACITY_A[s] * SHORT_TIME_FACTOR) ?? null;
  const what = kind === "dc" ? "保護の電流" : "モータの連続電流";
  const reason = tooHot
    ? `ピーク ${peak_A.toFixed(0)} A が短時間の目安 ${(amp * SHORT_TIME_FACTOR).toFixed(0)} A を超える`
    : cont_A > amp
      ? `${what} ${cont_A.toFixed(0)} A が連続の目安 ${amp} A を超える`
      : `${what} ${cont_A.toFixed(0)} A ≦ 連続の目安 ${amp} A`;
  return {
    resistance_ohm: resistance,
    drop_V: peak_A * resistance,
    peakLoss_W: n * peak_A * peak_A * r1,
    ampacity_A: amp,
    level,
    recommend_mm2: rec,
    reason,
  };
}

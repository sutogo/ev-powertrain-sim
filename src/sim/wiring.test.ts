import { describe, expect, it } from "vitest";
import { checkCable, nextFuse, wireResistance } from "./wiring";

describe("配線", () => {
  it("銅線 1 m・1 mm²・20℃ は 17.2 mΩ", () => {
    expect(wireResistance(1, 1, 20)).toBeCloseTo(0.0172, 6);
  });

  it("直流は往復の2本、三相は1本分の抵抗で電圧降下を出す", () => {
    const r1 = wireResistance(0.5, 25);
    const dc = checkCable("dc", 0.5, 25, 100);
    const ac = checkCable("ac", 0.5, 25, 100);
    expect(dc.resistance_ohm).toBeCloseTo(2 * r1, 12);
    expect(dc.drop_V).toBeCloseTo(100 * 2 * r1, 9);
    expect(ac.peakLoss_W).toBeCloseTo(3 * 100 * 100 * r1, 9);
  });

  it("連続して耐えるべき電流（ヒューズ）で判定する：計算のピークが小さくてもヒューズが大きければ太さ不足", () => {
    // 計算上は 105 A しか流れないが、ヒューズは 350 A
    expect(checkCable("dc", 0.5, 25, 105, 100).level).toBe("ok");
    expect(checkCable("dc", 0.5, 25, 105, 150).level).toBe("warn"); // 135 A < 150 A ≦ 135×1.25
    const bad = checkCable("dc", 0.5, 25, 105, 350);
    expect(bad.level).toBe("error");
    expect(bad.recommend_mm2).toBeNull(); // 95 mm²（310 A）でも 350 A に届かない
    expect(checkCable("dc", 0.5, 25, 105, 200).recommend_mm2).toBe(50); // 50 mm² は 205 A
  });

  it("ピークが短時間の目安を超えたら太さ不足", () => {
    expect(checkCable("ac", 0.5, 16, 300, 50).level).toBe("error"); // 100 A × 2 = 200 A < 300 A
  });

  it("ヒューズは市販の定格に切り上げる", () => {
    expect(nextFuse(105)).toBe(125);
    expect(nextFuse(315)).toBe(350);
  });
});

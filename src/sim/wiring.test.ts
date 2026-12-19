import { describe, expect, it } from "vitest";
import { checkCable, wireResistance } from "./wiring";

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

  it("連続の目安以下は OK、2倍まで注意、それ以上は太さ不足で推奨の太さを返す", () => {
    expect(checkCable("dc", 0.5, 25, 135).level).toBe("ok");
    expect(checkCable("dc", 0.5, 25, 200).level).toBe("warn");
    const bad = checkCable("dc", 0.5, 16, 300);
    expect(bad.level).toBe("error");
    expect(bad.recommend_mm2).toBe(35); // 25 mm² は 135 A × 2 = 270 A で足りず、35 mm² は 330 A
  });
});

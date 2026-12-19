import { describe, expect, it } from "vitest";
import { parseCustomJson } from "./custom";

const motor = { name: "部室のモータ", type: "BLDC", peakTorque_Nm: 20, baseSpeed_rpm: 3000, maxSpeed_rpm: 5000, ratedVoltage_V: 48, maxVoltage_V: 60, peakCurrent_A: 200, efficiency: 0.88, mass_kg: 9 };

describe("自作部品の JSON", () => {
  it("parts.json と同じ形を読める。id に custom- を付ける", () => {
    const { store, errors } = parseCustomJson(JSON.stringify({ motors: [{ ...motor, id: "my-motor" }], presets: [] }));
    expect(errors).toEqual([]);
    expect(store.motors[0].id).toBe("custom-my-motor");
    expect(store.motors[0].category).toBe("kart");
    expect(store.motors[0].custom).toBe(true);
  });

  it("kind 付きの配列も読める", () => {
    const bat = { kind: "battery", name: "自作パック", openCircuitVoltage_V: 51.2, minVoltage_V: 40, capacity_Ah: 50, internalResistance_ohm: 0.02, maxDischargeCurrent_A: 100, mass_kg: 20 };
    const { store, errors } = parseCustomJson(JSON.stringify([bat, { kind: "motor", ...motor }]));
    expect(errors).toEqual([]);
    expect(store.batteries).toHaveLength(1);
    expect(store.motors).toHaveLength(1);
  });

  it("足りない値や範囲外の値は理由を返して読み込まない", () => {
    const bad = { ...motor, efficiency: 92, mass_kg: undefined };
    const { store, errors } = parseCustomJson(JSON.stringify({ motors: [bad] }));
    expect(store.motors).toHaveLength(0);
    expect(errors.some((e) => e.includes("mass_kg"))).toBe(true);
    expect(errors.some((e) => e.includes("efficiency"))).toBe(true);
  });

  it("トルク曲線は回転数の小さい順でないと読み込まない", () => {
    const { errors } = parseCustomJson(JSON.stringify({ motors: [{ ...motor, torqueCurve: [[3000, 10], [1000, 20]] }] }));
    expect(errors.some((e) => e.includes("torqueCurve"))).toBe(true);
  });

  it("壊れた JSON は読めないと返す", () => {
    expect(parseCustomJson("{ motors: ").errors[0]).toContain("JSON として読めない");
  });
});

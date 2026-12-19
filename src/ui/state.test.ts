import { describe, expect, it } from "vitest";
import { catalog } from "../data/catalog";
import { wireResistance } from "../sim/wiring";
import { cableLengths, cgInfo } from "./layoutcalc";
import { configOf, stateFromPreset } from "./state";

describe("画面の状態から計算用の構成を作る", () => {
  it("後輪の荷重と直流ケーブルの抵抗を、設定に応じて反映する", () => {
    for (const preset of catalog.presets) {
      const s = stateFromPreset(preset);
      const on = configOf(s);
      expect(on.vehicle.drivenAxleLoadFraction).toBe(cgInfo(s).rearFrac);
      const added = on.battery.internalResistance_ohm - s.battery.internalResistance_ohm;
      expect(added).toBeGreaterThan(0);
      expect(added).toBeCloseTo(2 * wireResistance(cableLengths(s).dc_m, s.wiring.dc_mm2), 12);

      s.layout.autoAxleLoad = false;
      s.wiring.include = false;
      const off = configOf(s);
      expect(off.vehicle).toEqual(preset.vehicle);
      expect(off.battery).toEqual(s.battery);
    }
  });

  it("状態を書き換えても、カタログの元データは変わらない", () => {
    const preset = catalog.presets[0];
    const before = JSON.stringify(catalog);
    const s = stateFromPreset(preset);
    s.motor.efficiency = 0.1;
    s.vehicle.gearRatio = 99;
    s.sprocket.drive = 99;
    expect(JSON.stringify(catalog)).toBe(before);
  });
});

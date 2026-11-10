import { describe, expect, it } from "vitest";
import { cmToMm, inchesToMm, mmToInches } from "../src";

describe("units", () => {
  it("converts inches to integer millimetres", () => {
    expect(inchesToMm(30)).toBe(762);
    expect(Number.isInteger(inchesToMm(23.6))).toBe(true);
  });

  it("round-trips inches within rounding error", () => {
    expect(mmToInches(inchesToMm(60))).toBeCloseTo(60, 1);
  });

  it("converts centimetres to millimetres", () => {
    expect(cmToMm(76.2)).toBe(762);
  });
});

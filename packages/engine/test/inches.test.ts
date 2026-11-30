import { describe, expect, it } from "vitest";
import { formatInches, parseInches } from "../src";

describe("parseInches", () => {
  it("reads what a tape measure shows", () => {
    const cases: [string, number][] = [
      ["99", 99], ["99\"", 99], ["31 5/8", 31.625], ["31-5/8", 31.625], ["31 5/8\"", 31.625], ["5/8", 0.625], ["3/8\"", 0.375],
      ["12.5", 12.5], [" 17   7/8 ", 17.875], ["0", 0], ["-1/2", -0.5], ["-12 1/2", -12.5], ["130 1/2", 130.5],
      ["5' 6 1/4\"", 66.25], ["5'6\"", 66], ["5'", 60], ["1ft 2in", 14], ["61 5/8", 61.625], ["7 3/16", 7.1875],
    ];
    for (const [text, want] of cases) expect(parseInches(text), text).toBeCloseTo(want, 12);
  });

  it("passes numbers through (already inches)", () => {
    expect(parseInches(42.625)).toBe(42.625);
    expect(parseInches(0)).toBe(0);
  });

  it("throws on anything that is not a length, rather than guessing", () => {
    for (const bad of ["", "abc", "42 5/", "42 x/8", "5/0", "12..5", "4 2", "42 5/8 7", "42 5/8 1/2", "5/8 42", "12.5 1/2", "--3", "'", "nine", "42,5"]) {
      expect(() => parseInches(bad), bad).toThrow(/Not a length/);
    }
    expect(() => parseInches(NaN)).toThrow(/Not a length/);
    expect(() => parseInches(Infinity)).toThrow(/Not a length/);
  });
});

describe("formatInches", () => {
  it("shows the nearest 1/16 the way a tape reads", () => {
    expect(formatInches(31.625)).toBe('31 5/8"');
    expect(formatInches(0.375)).toBe('3/8"');
    expect(formatInches(99)).toBe('99"');
    expect(formatInches(17.875)).toBe('17 7/8"');
    expect(formatInches(1 / 16)).toBe('1/16"');
    expect(formatInches(-0.5)).toBe('-1/2"');
    expect(formatInches(0)).toBe('0"');
    expect(formatInches(Infinity)).toBe("Infinity");
  });

  it("round-trips anything on the 1/16 grid", () => {
    for (let i = 0; i < 2000; i += 7) expect(parseInches(formatInches(i / 16))).toBeCloseTo(i / 16, 12);
  });
});

describe("formatInches with a coarser step", () => {
  it("rounds to the nearest 1/8 for screen labels", () => {
    expect(formatInches(31.625, 8)).toBe('31 5/8"');
    expect(formatInches(31.6, 8)).toBe('31 5/8"');
    expect(formatInches(31.55, 8)).toBe('31 1/2"');
    expect(formatInches(30.97, 8)).toBe('31"');
    expect(formatInches(-0.01, 8)).toBe('0"');
  });
});

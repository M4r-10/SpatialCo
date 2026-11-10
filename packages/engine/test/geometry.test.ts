import { describe, expect, it } from "vitest";
import {
  insideWithin, intervalOverlap, normalizeRotation, penetrationDepth, pointInPolygon,
  rectCorners, rectInsidePolygon, wallEntersRect,
} from "../src";
import type { Vec2 } from "../src";

const sq = (cx: number, cy: number, size: number, rot = 0) =>
  rectCorners({ cx: 0, cy: 0, w: size, d: size }, { x: cx, y: cy }, rot);

describe("normalizeRotation", () => {
  it("wraps into [0, 360)", () => {
    expect(normalizeRotation(-90)).toBe(270);
    expect(normalizeRotation(450)).toBe(90);
    expect(normalizeRotation(0)).toBe(0);
  });
  it("snaps values within 0.01° of a right angle, but not beyond", () => {
    expect(normalizeRotation(89.995)).toBe(90);
    expect(normalizeRotation(360.005)).toBe(0);
    expect(normalizeRotation(-0.004)).toBe(0);
    expect(normalizeRotation(90.02)).toBeCloseTo(90.02, 6);
  });
});

describe("rectCorners", () => {
  it("places an unrotated rectangle around its centre", () => {
    expect(rectCorners({ cx: 0, cy: 0, w: 400, d: 200 }, { x: 1000, y: 500 }, 0)).toEqual([
      { x: 800, y: 400 }, { x: 1200, y: 400 }, { x: 1200, y: 600 }, { x: 800, y: 600 },
    ]);
  });
  it("rotates about the item centre, with exact integers at right angles", () => {
    const c = rectCorners({ cx: 0, cy: 0, w: 400, d: 200 }, { x: 1000, y: 500 }, 90);
    expect(c.map((p) => [p.x, p.y])).toEqual([[1100, 300], [1100, 700], [900, 700], [900, 300]]);
    expect(c.every((p) => Number.isInteger(p.x) && Number.isInteger(p.y))).toBe(true);
  });
  it("treats 89.995° as exactly 90°", () => {
    const r = { cx: 0, cy: 0, w: 2000, d: 500 };
    expect(rectCorners(r, { x: 0, y: 0 }, 89.995)).toEqual(rectCorners(r, { x: 0, y: 0 }, 90));
  });
  it("honours a rectangle offset from the item centre", () => {
    const c = rectCorners({ cx: 100, cy: 0, w: 200, d: 200 }, { x: 0, y: 0 }, 90);
    expect(c.map((p) => [p.x, p.y])).toEqual([[100, 0], [100, 200], [-100, 200], [-100, 0]].map(([x, y]) => [x, y]));
  });
});

describe("penetrationDepth", () => {
  it("is 0 for separated and exactly touching squares", () => {
    expect(penetrationDepth(sq(0, 0, 1000), sq(1500, 0, 1000))).toBe(0);
    expect(penetrationDepth(sq(0, 0, 1000), sq(1000, 0, 1000))).toBe(0);
  });
  it("equals the overlap along the shallowest axis", () => {
    expect(penetrationDepth(sq(0, 0, 1000), sq(997, 0, 1000))).toBeCloseTo(3, 9);
    expect(penetrationDepth(sq(0, 0, 1000), sq(100, 400, 1000))).toBeCloseTo(600, 9);
  });
  it("is symmetric", () => {
    const a = sq(0, 0, 1000, 20), b = sq(700, 300, 600, 55);
    expect(penetrationDepth(a, b)).toBeCloseTo(penetrationDepth(b, a), 9);
  });
  it("separates a 45° square whose bounding box overlaps (the reason AABB is not used)", () => {
    const a = sq(0, 0, 1000);
    const diamond = sq(1100, 1100, 1000, 45); // its corner points toward a's corner but stops short
    const bbox = (p: Vec2[]) => [Math.min(...p.map((v) => v.x)), Math.max(...p.map((v) => v.x))];
    const [bx0] = bbox(diamond);
    expect(bx0!).toBeLessThan(500); // bounding boxes do overlap...
    expect(penetrationDepth(a, diamond)).toBe(0); // ...but the shapes do not
    expect(penetrationDepth(a, sq(800, 800, 1000, 45))).toBeGreaterThan(0); // positive control
  });
});

describe("intervalOverlap", () => {
  it("measures shared height and is 0 when disjoint or touching", () => {
    expect(intervalOverlap(0, 700, 500, 900)).toBe(200);
    expect(intervalOverlap(0, 500, 500, 900)).toBe(0);
    expect(intervalOverlap(0, 100, 200, 300)).toBe(0);
  });
});

const L: Vec2[] = [ // an L-shaped room: 4000 wide arm along the bottom, 2000 wide arm up the left
  { x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 2000 }, { x: 2000, y: 2000 }, { x: 2000, y: 4000 }, { x: 0, y: 4000 },
];

describe("room containment", () => {
  it("classifies points in an L-shaped polygon", () => {
    expect(pointInPolygon({ x: 3000, y: 1000 }, L)).toBe(true);
    expect(pointInPolygon({ x: 1000, y: 3000 }, L)).toBe(true);
    expect(pointInPolygon({ x: 3000, y: 3000 }, L)).toBe(false); // the notch
  });
  it("counts points on or within tolerance of a wall as inside", () => {
    expect(insideWithin({ x: -1, y: 1000 }, L, 2)).toBe(true);
    expect(insideWithin({ x: -3, y: 1000 }, L, 2)).toBe(false);
  });
  it("accepts a rectangle flush with walls and rejects one through a wall", () => {
    expect(rectInsidePolygon(sq(500, 500, 1000), L, 2)).toBe(true);
    expect(rectInsidePolygon(sq(100, 500, 1000), L, 2)).toBe(false);
  });
  it("rejects a rectangle over the inner corner of the L, even if its corners are inside", () => {
    expect(rectInsidePolygon(sq(2000, 2000, 1000), L, 2)).toBe(false);
  });
  it("rejects a long diagonal item that spans the notch without enclosing the inner corner", () => {
    // Corners (3465,965) (3535,1035) (1035,3535) (965,3465) are all inside the L,
    // but the middle of the item is in the notch. A vertex-only check misses this.
    const thin: Vec2[] = [{ x: 3465, y: 965 }, { x: 3535, y: 1035 }, { x: 1035, y: 3535 }, { x: 965, y: 3465 }];
    expect(thin.every((c) => pointInPolygon(c, L))).toBe(true);
    expect(rectInsidePolygon(thin, L, 2)).toBe(false);
  });
});

describe("wallEntersRect", () => {
  const r = sq(0, 0, 1000);
  it("detects a wall cutting through the interior", () => {
    expect(wallEntersRect({ x: -2000, y: 0 }, { x: 2000, y: 0 }, r, 2)).toBe(true);
  });
  it("ignores a wall running along the rectangle's side, or just outside it", () => {
    expect(wallEntersRect({ x: -2000, y: 500 }, { x: 2000, y: 500 }, r, 2)).toBe(false);
    expect(wallEntersRect({ x: -2000, y: 700 }, { x: 2000, y: 700 }, r, 2)).toBe(false);
  });
  it("ignores a wall that ends before reaching the rectangle, and tolerates a graze below tol", () => {
    expect(wallEntersRect({ x: -2000, y: 0 }, { x: -600, y: 0 }, r, 2)).toBe(false);
    expect(wallEntersRect({ x: -2000, y: 499 }, { x: 2000, y: 499 }, r, 2)).toBe(false);
    expect(wallEntersRect({ x: -2000, y: 490 }, { x: 2000, y: 490 }, r, 2)).toBe(true);
  });
});

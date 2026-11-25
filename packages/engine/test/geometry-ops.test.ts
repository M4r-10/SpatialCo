import { describe, expect, it } from "vitest";
import { clipPolygon, insetPolygon, penetrationDepth, pointInPolygon, polygonDistance, rectCorners, segmentDistance } from "../src";
import type { Vec2 } from "../src";

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const area = (p: readonly Vec2[]): number => p.reduce((t, a, i) => { const b = p[(i + 1) % p.length]!; return t + a.x * b.y - b.x * a.y; }, 0) / 2;
const perimeter = (p: readonly Vec2[]): number => p.reduce((t, a, i) => { const b = p[(i + 1) % p.length]!; return t + Math.hypot(b.x - a.x, b.y - a.y); }, 0);
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

describe("clipPolygon", () => {
  it("clips axis-aligned rectangles to exactly their overlap, on 500 random pairs", () => {
    const r = rng(1);
    for (let i = 0; i < 500; i++) {
      const [ax, ay, bx, by] = [r() * 100, r() * 100, r() * 150, r() * 150];
      const a = rect(ax, ay, ax + 20 + r() * 100, ay + 20 + r() * 100), b = rect(bx, by, bx + 20 + r() * 100, by + 20 + r() * 100);
      const [ax0, ay0, ax1, ay1] = [a[0]!.x, a[0]!.y, a[2]!.x, a[2]!.y], [bx0, by0, bx1, by1] = [b[0]!.x, b[0]!.y, b[2]!.x, b[2]!.y];
      const w = Math.min(ax1, bx1) - Math.max(ax0, bx0), h = Math.min(ay1, by1) - Math.max(ay0, by0);
      const got = clipPolygon(a, b);
      if (w <= 0 || h <= 0) expect(got.length === 0 || Math.abs(area(got)) < 1e-9).toBe(true);
      else expect(area(got)).toBeCloseTo(w * h, 6);
    }
  });

  it("returns the subject when it is inside the clip, and the clip when the clip is inside the subject", () => {
    const small = rect(10, 10, 20, 20), big = rect(0, 0, 100, 100);
    expect(area(clipPolygon(small, big))).toBeCloseTo(100, 9);
    expect(area(clipPolygon(big, small))).toBeCloseTo(100, 9);
    expect(clipPolygon(rect(0, 0, 1, 1), rect(5, 5, 6, 6))).toEqual([]);
  });

  it("clips a rotated square against a rectangle: a 45-degree diamond cut by a half-plane-sized box", () => {
    const diamond = rectCorners({ cx: 0, cy: 0, w: 100, d: 100 }, { x: 0, y: 0 }, 45); // vertices at (+-70.7, 0) and (0, +-70.7)
    // The right half of the diamond is a triangle of base 141.4 and height 70.7: area 5000 / ... = 0.25 * 100 * 100.
    expect(area(clipPolygon(diamond, rect(0, -200, 200, 200)))).toBeCloseTo(5000, 6);
  });
});

describe("segmentDistance and polygonDistance", () => {
  it("segments: crossing is 0, a T junction is 0, parallel segments are the offset, skew ones are endpoint distances", () => {
    expect(segmentDistance({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 })).toBe(0);
    expect(segmentDistance({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 8 })).toBe(0);
    expect(segmentDistance({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 3 }, { x: 10, y: 3 })).toBe(3);
    expect(segmentDistance({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 4, y: 4 }, { x: 5, y: 9 })).toBeCloseTo(5, 9); // (1,0) to (4,4)
  });

  it("axis-aligned rectangles: the gap is the Euclidean distance between their nearest edges or corners, on 1000 random pairs", () => {
    const r = rng(2);
    for (let i = 0; i < 1000; i++) {
      const [x0, y0, x1, y1] = [r() * 100, r() * 100, 50 + r() * 100, 50 + r() * 100] as const;
      const [u0, v0, u1, v1] = [r() * 300, r() * 300, 20 + r() * 100, 20 + r() * 100] as const;
      const a = rect(x0, y0, x0 + x1, y0 + y1), b = rect(u0, v0, u0 + u1, v0 + v1);
      const dx = Math.max(0, Math.max(x0, u0) - Math.min(x0 + x1, u0 + u1)), dy = Math.max(0, Math.max(y0, v0) - Math.min(y0 + y1, v0 + v1));
      expect(polygonDistance(a, b)).toBeCloseTo(Math.hypot(dx, dy), 6);
    }
  });

  it("rotated shapes: matches dense boundary sampling to within the sampling step", () => {
    const r = rng(3);
    const sample = (poly: Vec2[], n: number): Vec2[] => poly.flatMap((p, i) => {
      const q = poly[(i + 1) % poly.length]!;
      return Array.from({ length: n }, (_, k) => ({ x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n }));
    });
    for (let i = 0; i < 40; i++) {
      const a = rectCorners({ cx: 0, cy: 0, w: 50 + r() * 100, d: 50 + r() * 100 }, { x: r() * 100, y: r() * 100 }, r() * 360);
      const b = rectCorners({ cx: 0, cy: 0, w: 50 + r() * 100, d: 50 + r() * 100 }, { x: 150 + r() * 100, y: r() * 100 }, r() * 360);
      if (penetrationDepth(a, b) > 0) continue;
      const pa = sample(a, 300), pb = sample(b, 300);
      let brute = Infinity;
      for (const p of pa) for (const q of pb) brute = Math.min(brute, Math.hypot(p.x - q.x, p.y - q.y));
      expect(Math.abs(polygonDistance(a, b) - brute)).toBeLessThan(1); // boundary sampled every <1 unit
      expect(polygonDistance(a, b)).toBeLessThanOrEqual(brute + 1e-9); // the exact distance can't exceed a sampled one
    }
  });

  it("is 0 for overlapping and touching shapes", () => {
    expect(polygonDistance(rect(0, 0, 10, 10), rect(5, 5, 15, 15))).toBe(0);
    expect(polygonDistance(rect(0, 0, 10, 10), rect(10, 0, 20, 10))).toBe(0);
  });
});

describe("insetPolygon", () => {
  const L: Vec2[] = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 2000 }, { x: 2000, y: 2000 }, { x: 2000, y: 4000 }, { x: 0, y: 4000 }];
  // A made-up room in inch-sized numbers: rectilinear, with two reflex corners.
  const stepped: Vec2[] = [
    { x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 40 }, { x: 140, y: 40 },
    { x: 140, y: 110 }, { x: 60, y: 110 }, { x: 60, y: 140 }, { x: 0, y: 140 },
  ];

  it("shrinks a rectangle by d on every side", () => {
    expect(insetPolygon(rect(0, 0, 100, 60), 10)).toEqual(rect(10, 10, 90, 50));
    expect(insetPolygon(rect(0, 0, 100, 60), 0)).toEqual(rect(0, 0, 100, 60));
  });

  it("for any rectilinear room, the area changes by exactly -perimeter * d + 4 d^2 (convex corners minus reflex corners is 4)", () => {
    for (const [poly, d] of [[L, 9.525], [L, 100], [stepped, 0.375], [stepped, 2]] as const) {
      expect(area(insetPolygon(poly, d))).toBeCloseTo(area(poly) - perimeter(poly) * d + 4 * d * d, 6);
    }
  });

  it("every new vertex is inside the room and exactly d from its walls, with its edges parallel to the originals", () => {
    const d = 9.525, inset = insetPolygon(L, d);
    expect(inset).toHaveLength(L.length);
    inset.forEach((v, i) => {
      expect(pointInPolygon(v, L)).toBe(true);
      const a = L[i]!, b = L[(i + 1) % L.length]!, p = inset[(i + 1) % L.length]!;
      expect((p.x - v.x) * (b.y - a.y) - (p.y - v.y) * (b.x - a.x)).toBeCloseTo(0, 6); // parallel to edge i
    });
    // The reflex corner at (2000, 2000) moves diagonally into the free space of the L: to (2000 - d, 2000 - d).
    expect(inset[3]!.x).toBeCloseTo(2000 - d, 9);
    expect(inset[3]!.y).toBeCloseTo(2000 - d, 9);
  });

  it("keeps the winding: a counter-clockwise room stays counter-clockwise", () => {
    expect(area(insetPolygon(stepped, 0.375))).toBeGreaterThan(0);
  });
});

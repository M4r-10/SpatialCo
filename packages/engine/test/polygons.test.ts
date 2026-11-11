import { describe, expect, it } from "vitest";
import { penetrationDepth, pointInPolygon, rectCorners, rectInsidePolygon, sectorPoly, transformPoly, wallEntersRect, rectPoly } from "../src";
import type { LocalRect, Vec2 } from "../src";

// ---- Reference: the rectangle-only implementations as they were before polygons were supported. ----
function project(poly: Vec2[], ax: number, ay: number): [number, number] {
  let min = Infinity, max = -Infinity;
  for (const p of poly) { const v = p.x * ax + p.y * ay; if (v < min) min = v; if (v > max) max = v; }
  return [min, max];
}
function refPenetration(a: Vec2[], b: Vec2[]): number {
  let depth = Infinity;
  for (const poly of [a, b]) {
    for (let i = 0; i < 2; i++) {
      const p = poly[i]!, q = poly[i + 1]!;
      const ex = q.x - p.x, ey = q.y - p.y, len = Math.hypot(ex, ey);
      if (len === 0) continue;
      const ax = -ey / len, ay = ex / len;
      const [minA, maxA] = project(a, ax, ay), [minB, maxB] = project(b, ax, ay);
      const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
      if (overlap <= 0) return 0;
      if (overlap < depth) depth = overlap;
    }
  }
  return depth === Infinity ? 0 : depth;
}
function refWallEnters(a: Vec2, b: Vec2, corners: Vec2[], tol: number): boolean {
  let tMin = 0, tMax = 1;
  for (let i = 0; i < 4; i++) {
    const p = corners[i]!, q = corners[(i + 1) % 4]!;
    const ex = q.x - p.x, ey = q.y - p.y, len = Math.hypot(ex, ey);
    const dist = (v: Vec2) => (ex * (v.y - p.y) - ey * (v.x - p.x)) / len;
    const d0 = dist(a), d1 = dist(b), slope = d1 - d0;
    if (Math.abs(slope) < 1e-12) { if (d0 <= tol) return false; continue; }
    const t = (tol - d0) / slope;
    if (slope > 0) tMin = Math.max(tMin, t); else tMax = Math.min(tMax, t);
    if (tMin >= tMax) return false;
  }
  return tMax - tMin > 1e-9;
}

/** Deterministic PRNG so failures reproduce. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const randRect = (r: () => number): { rect: LocalRect; pos: Vec2; rot: number } => ({
  rect: { cx: (r() - 0.5) * 200, cy: (r() - 0.5) * 200, w: 100 + r() * 1500, d: 100 + r() * 1500 },
  pos: { x: r() * 4000, y: r() * 4000 },
  rot: r() < 0.4 ? [0, 90, 180, 270][Math.floor(r() * 4)]! : r() * 360,
});

describe("polygon generalisation does not change rectangle results", () => {
  it("penetrationDepth matches the rectangle-only reference on 5000 random pairs", () => {
    const r = rng(1);
    let overlapping = 0;
    for (let i = 0; i < 5000; i++) {
      const A = randRect(r), B = randRect(r);
      B.pos = { x: A.pos.x + (r() - 0.5) * 2000, y: A.pos.y + (r() - 0.5) * 2000 }; // keep many pairs close
      const a = rectCorners(A.rect, A.pos, A.rot), b = rectCorners(B.rect, B.pos, B.rot);
      const got = penetrationDepth(a, b), want = refPenetration(a, b);
      expect(Math.abs(got - want)).toBeLessThan(1e-9);
      if (want > 0) overlapping++;
    }
    expect(overlapping).toBeGreaterThan(1000); // the comparison is not vacuous: plenty of real overlaps
    expect(overlapping).toBeLessThan(4500); // ...and plenty of misses
  });

  it("wallEntersRect matches the reference on 5000 random wall segments", () => {
    const r = rng(2);
    let entering = 0;
    for (let i = 0; i < 5000; i++) {
      const A = randRect(r);
      const c = rectCorners(A.rect, A.pos, A.rot);
      const p = { x: A.pos.x + (r() - 0.5) * 3000, y: A.pos.y + (r() - 0.5) * 3000 };
      const q = { x: A.pos.x + (r() - 0.5) * 3000, y: A.pos.y + (r() - 0.5) * 3000 };
      const got = wallEntersRect(p, q, c, 2), want = refWallEnters(p, q, c, 2);
      expect(got).toBe(want);
      if (want) entering++;
    }
    expect(entering).toBeGreaterThan(500);
    expect(entering).toBeLessThan(4500);
  });

  it("transformPoly(rectPoly) equals rectCorners", () => {
    const r = rng(3);
    for (let i = 0; i < 200; i++) {
      const A = randRect(r);
      const a = transformPoly(rectPoly(A.rect), A.pos, A.rot), b = rectCorners(A.rect, A.pos, A.rot);
      a.forEach((p, k) => { expect(p.x).toBeCloseTo(b[k]!.x, 9); expect(p.y).toBeCloseTo(b[k]!.y, 9); });
    }
  });
});

describe("sectorPoly (a door's swing)", () => {
  const hinge = { x: 100, y: 200 };
  const quarter = sectorPoly(hinge, 600, -90, 0);

  it("starts at the hinge, puts every arc point on the circle, and runs counter-clockwise", () => {
    expect(quarter[0]).toEqual(hinge);
    for (const p of quarter.slice(1)) expect(Math.hypot(p.x - hinge.x, p.y - hinge.y)).toBeCloseTo(600, 6);
    let area = 0;
    for (let i = 0; i < quarter.length; i++) { const p = quarter[i]!, q = quarter[(i + 1) % quarter.length]!; area += p.x * q.y - q.x * p.y; }
    expect(area).toBeGreaterThan(0); // positive signed area = counter-clockwise
    // Area of a quarter disc is pi r^2 / 4. The polygon is inscribed so slightly smaller: within 1%.
    const exact = (Math.PI * 600 * 600) / 4;
    expect(area / 2).toBeLessThan(exact);
    expect(area / 2).toBeGreaterThan(exact * 0.99);
  });

  it("is convex", () => {
    for (let i = 0; i < quarter.length; i++) {
      const a = quarter[i]!, b = quarter[(i + 1) % quarter.length]!, c = quarter[(i + 2) % quarter.length]!;
      expect((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)).toBeGreaterThanOrEqual(-1e-9);
    }
  });

  const square = (cx: number, cy: number, s = 100) => rectCorners({ cx: 0, cy: 0, w: s, d: s }, { x: cx, y: cy }, 0);

  it("does not overlap a small square in the far corner of its bounding box, but does overlap one inside the arc", () => {
    // Hinge (100,200); the quarter spans x 100..700, y -400..200. Far corner of the box is (700,-400).
    expect(penetrationDepth(quarter, square(650, -350))).toBe(0); // outside the arc, inside the bounding square
    expect(penetrationDepth(quarter, square(450, -150))).toBeGreaterThan(50); // well inside the arc
  });

  it("changes from blocked to clear right at the arc, 600 mm from the hinge", () => {
    // A 2 mm square centred d mm from the hinge along the 45° line (a vertex of the 16-segment polygon).
    const probe = (d: number) => { const k = d / Math.SQRT2; return square(100 + k, 200 - k, 2); };
    expect(penetrationDepth(quarter, probe(595))).toBeGreaterThan(1);
    expect(penetrationDepth(quarter, probe(605))).toBe(0);
    // Mid-chord, the polygon is up to 0.7 mm inside the true arc: still resolved to within a few mm.
    const mid = (-90 + 5.625 / 2) * (Math.PI / 180);
    const at = (d: number) => square(100 + d * Math.cos(mid), 200 + d * Math.sin(mid), 2);
    expect(penetrationDepth(quarter, at(595))).toBeGreaterThan(1);
    expect(penetrationDepth(quarter, at(605))).toBe(0);
  });

  it("is rotated by transformPoly like any other shape", () => {
    const turned = transformPoly(quarter, { x: 0, y: 0 }, 90);
    // (x, y) -> (-y, x): hinge (100, 200) -> (-200, 100).
    expect(turned[0]!.x).toBeCloseTo(-200, 9);
    expect(turned[0]!.y).toBeCloseTo(100, 9);
  });
});

describe("rectInsidePolygon with non-rectangular shapes", () => {
  const room: Vec2[] = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
  const L: Vec2[] = [
    { x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 2000 }, { x: 2000, y: 2000 }, { x: 2000, y: 4000 }, { x: 0, y: 4000 },
  ];
  it("a swing sector inside the room is inside; one poking through a wall is not", () => {
    // Hinge (1000,1000), quarter towards +x and -y: spans y 400..1000.
    expect(rectInsidePolygon(sectorPoly({ x: 1000, y: 1000 }, 600, -90, 0), room, 2)).toBe(true);
    // Hinge (1000,300): the sweep reaches y = -300, through the wall at y = 0.
    expect(rectInsidePolygon(sectorPoly({ x: 1000, y: 300 }, 600, -90, 0), room, 2)).toBe(false);
  });
  it("a sector that only cuts the corner of an L-room's notch is outside; one clear of it is inside", () => {
    // Hinge (1500,1800), towards +x and +y (0..90): crosses into the notch x > 2000, y > 2000.
    expect(rectInsidePolygon(sectorPoly({ x: 1500, y: 1800 }, 600, 0, 90), L, 2)).toBe(false);
    // Hinge (500,1800) with the same sweep stays in the lower-left arm: x 500..1100.
    expect(rectInsidePolygon(sectorPoly({ x: 500, y: 1800 }, 600, 0, 90), L, 2)).toBe(true);
  });
  it("a wall that cuts across a sector is found even when every vertex of the sector is inside the room", () => {
    // Hinge (1700,2300) in the lower arm; the arc from -90 to -30 ends at (2306,1950) in the upper arm.
    // Every vertex is inside the L, but the closing edge crosses the wall at x = 2000 (y about 2127).
    const sector = sectorPoly({ x: 1700, y: 2300 }, 700, -90, -30);
    expect(sector.every((p) => pointInPolygon(p, L))).toBe(true);
    expect(rectInsidePolygon(sector, L, 2)).toBe(false);
  });
});

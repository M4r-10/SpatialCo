import { describe, expect, it } from "vitest";
import {
  analyseWalkways, buildGrid, buildSpec, cellCentre, confirmed, distToSegment, fromListing, pointInPolygon,
  rectCorners, squaredDistances, validate, widestPaths,
} from "../src";
import type { Category, Door, Grid, ItemSpec, Obstacle, Placement, RoomGeometry, Vec2 } from "../src";

/** Deterministic PRNG so failures reproduce. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A grid made directly from random blocked cells, with the padding ring the engine expects. */
function randomGrid(r: () => number, cols: number, rows: number, density: number): Grid {
  const stride = cols + 2;
  const blocked = new Uint8Array(stride * (rows + 2)).fill(1);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) blocked[(j + 1) * stride + i + 1] = r() < density ? 1 : 0;
  return { cell: 1, x0: 0, y0: 0, cols, rows, stride, blocked };
}
const free = (g: Grid): number[] => { const out: number[] = []; g.blocked.forEach((b, i) => { if (!b) out.push(i); }); return out; };

describe("squaredDistances matches brute force", () => {
  it("on 150 random grids of random size and density", () => {
    const r = rng(11);
    for (let t = 0; t < 150; t++) {
      const g = randomGrid(r, 3 + Math.floor(r() * 25), 3 + Math.floor(r() * 20), r() * 0.5);
      const d2 = squaredDistances(g);
      const blockedIdx: number[] = []; g.blocked.forEach((b, i) => { if (b) blockedIdx.push(i); });
      for (let idx = 0; idx < d2.length; idx++) {
        if (g.blocked[idx]) { expect(d2[idx]).toBe(0); continue; }
        let best = Infinity;
        const x = idx % g.stride, y = Math.floor(idx / g.stride);
        for (const b of blockedIdx) { const dx = (b % g.stride) - x, dy = Math.floor(b / g.stride) - y; best = Math.min(best, dx * dx + dy * dy); }
        expect(d2[idx]).toBe(best);
      }
    }
  });
});

describe("widestPaths matches a slow oracle", () => {
  /** For each cell, the largest t such that a route from a seed exists using only cells with value >= t (seeds and exempt cells have no limit). */
  function oracle(g: Grid, d2: Int32Array, seeds: number[], exempt: Uint8Array, big: number): Int32Array {
    const eff = (c: number) => (exempt[c] ? big : d2[c]!);
    const levels = [...new Set(free(g).map(eff))].sort((a, b) => b - a);
    const out = new Int32Array(d2.length);
    const step = [1, -1, g.stride, -g.stride];
    for (const t of levels) {
      const seen = new Uint8Array(d2.length);
      const stack = seeds.filter((s) => !g.blocked[s]);
      for (const s of stack) seen[s] = 1;
      while (stack.length) {
        const c = stack.pop()!;
        if (out[c] === 0) out[c] = t;
        for (const k of step) {
          const m = c + k;
          if (g.blocked[m] || seen[m] || eff(m) < t) continue;
          seen[m] = 1; stack.push(m);
        }
      }
    }
    // Seeds themselves are unlimited.
    for (const s of seeds) if (!g.blocked[s]) out[s] = big;
    return out;
  }

  it("on 300 random grids with random seeds and exempt cells", () => {
    const r = rng(22);
    let reachedSomewhere = 0, narrowedSomewhere = 0;
    for (let t = 0; t < 300; t++) {
      const g = randomGrid(r, 4 + Math.floor(r() * 24), 4 + Math.floor(r() * 18), r() * 0.45);
      const f = free(g);
      if (f.length === 0) continue;
      const d2 = squaredDistances(g);
      const seeds = Array.from({ length: 1 + Math.floor(r() * 3) }, () => f[Math.floor(r() * f.length)]!);
      const exempt = new Uint8Array(d2.length);
      if (r() < 0.6) for (const c of f) if (r() < 0.15) exempt[c] = 1;
      const got = widestPaths(g, d2, seeds, exempt);
      const want = oracle(g, d2, seeds, exempt, got.big);
      for (const c of f) {
        expect(got.value[c]).toBe(want[c]);
        if (got.value[c]! > 0) reachedSomewhere++;
        if (got.value[c]! > 0 && got.value[c]! < got.big) narrowedSomewhere++;
        // The reported narrowest cell really is the narrowest: open, and exactly as wide as the route's value.
        if (got.value[c]! > 0 && got.value[c]! < got.big) {
          const b = got.bottleneck[c]!;
          expect(b).toBeGreaterThanOrEqual(0);
          expect(g.blocked[b]).toBe(0);
          expect(d2[b]).toBe(got.value[c]);
        } else if (got.value[c]! >= got.big) expect(got.bottleneck[c]).toBe(-1);
      }
    }
    expect(reachedSomewhere).toBeGreaterThan(2000); // the comparison is not vacuous
    expect(narrowedSomewhere).toBeGreaterThan(500);
  });

  it("a blocked seed seeds nothing, and a sealed-off region stays unreached", () => {
    const g = randomGrid(rng(1), 6, 6, 0);
    // A wall of blocked cells across column 3 splits the grid.
    for (let j = 0; j < 6; j++) g.blocked[(j + 1) * g.stride + 4] = 1;
    const d2 = squaredDistances(g);
    const left = (j: number) => (j + 1) * g.stride + 1, right = (j: number) => (j + 1) * g.stride + 6;
    const res = widestPaths(g, d2, [left(2), (3 + 1) * g.stride + 4 /* blocked */], null);
    expect(res.value[left(0)]).toBeGreaterThan(0);
    expect(res.value[right(0)]).toBe(0);
  });
});

describe("buildGrid matches point-in-polygon", () => {
  it("fills the outline and rotated blockers exactly, on an L-shaped room", () => {
    const L: Vec2[] = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 2000 }, { x: 2000, y: 2000 }, { x: 2000, y: 4000 }, { x: 0, y: 4000 }];
    const r = rng(33);
    const blockers = Array.from({ length: 6 }, () =>
      rectCorners({ cx: 0, cy: 0, w: 200 + r() * 900, d: 200 + r() * 900 }, { x: r() * 4000, y: r() * 4000 }, r() * 360));
    const g = buildGrid(L, blockers, 50);
    let checked = 0, blockedCount = 0;
    for (let j = 0; j < g.rows; j++) {
      for (let i = 0; i < g.cols; i++) {
        const idx = (j + 1) * g.stride + i + 1;
        const c = cellCentre(g, idx);
        // Skip centres that sit on an edge: which side they fall on is arbitrary.
        const edges = [L, ...blockers];
        const nearEdge = edges.some((poly) => poly.some((p, k) => distToSegment(c, p, poly[(k + 1) % poly.length]!) < 1e-6));
        if (nearEdge) continue;
        const want = !pointInPolygon(c, L) || blockers.some((b) => pointInPolygon(c, b));
        expect(g.blocked[idx]).toBe(want ? 1 : 0);
        checked++; if (want) blockedCount++;
      }
    }
    expect(checked).toBeGreaterThan(5000);
    expect(blockedCount).toBeGreaterThan(1000);
    expect(blockedCount).toBeLessThan(checked - 1000);
  });

  it("surrounds the room with a ring of blocked cells", () => {
    const g = buildGrid([{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }], [], 100);
    expect(g.cols).toBe(10);
    for (let i = 0; i < g.stride; i++) { expect(g.blocked[i]).toBe(1); expect(g.blocked[(g.rows + 1) * g.stride + i]).toBe(1); }
    for (let j = 0; j < g.rows + 2; j++) { expect(g.blocked[j * g.stride]).toBe(1); expect(g.blocked[j * g.stride + g.stride - 1]).toBe(1); }
    expect(g.blocked[g.stride + 1]).toBe(0);
  });
});

describe("analyseWalkways: diagonal gaps are measured by Euclidean distance (spec 43)", () => {
  const outline: Vec2[] = [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 3000 }, { x: 0, y: 3000 }];
  // A barrier along the diagonal y = x, in two pieces with a gap of length L between their ends.
  const diagonal = (L: number): Vec2[][] => {
    const len = 2121 - L / 2 + 300, dist = L / 2 + len / 2, s = Math.SQRT1_2;
    return [1, -1].map((sign) => rectCorners({ cx: 0, cy: 0, w: len, d: 200 }, { x: 1500 + sign * dist * s, y: 1500 + sign * dist * s }, 45));
  };
  const run = (L: number) => analyseWalkways({
    outline, blockers: diagonal(L), cell: 25, exemptRadius: 381,
    entrances: [{ a: { x: 2200, y: 0 }, b: { x: 2800, y: 0 }, n: { x: 0, y: 1 } }], // below the diagonal
    zones: [{ key: "z", poly: [{ x: 300, y: 2000 }, { x: 800, y: 2000 }, { x: 800, y: 2500 }, { x: 300, y: 2500 }] }], // above it
  })[0]!;

  it("measures the gap along the barrier, not along the axes", () => {
    // Between the ends the horizontal distance is L * 1.41, so a Manhattan or bounding-box measure would read 990 for L = 700.
    // Grid measurement is good to about two cells (see the 42 tests below).
    expect(Math.abs(run(700).width - 700)).toBeLessThanOrEqual(50);
    expect(run(700).width).toBeLessThan(790);
    // A wide gap is only known to be wide enough: beyond about 800 the entrance's own surroundings set the limit.
    expect(run(900).width).toBeGreaterThan(762);
  });
});

// ---------------------------------------------------------------------------------------------
// The rule on real rooms. A 4 x 4 m room, entrance on the bottom wall (x 1550..2450 at y = 0).
// A barrier of two boxes at y 1500..1900 leaves a gap; a dresser behind it has a drawer zone to reach.
// ---------------------------------------------------------------------------------------------
const rect4k = (): Vec2[] => [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
const L: Vec2[] = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 2000 }, { x: 2000, y: 2000 }, { x: 2000, y: 4000 }, { x: 0, y: 4000 }];
const door = (over: Partial<Door> = {}): Door => ({
  id: "E", wall: 0, offset: 2000, width: 900, height: 2000, hinge: "left", swing: "out", entrance: true, ...over,
});
const room = (over: Partial<RoomGeometry> = {}): RoomGeometry => ({
  outline: rect4k(), ceiling: 2600, basis: "user-confirmed", obstacles: [], doors: [door()], ...over,
});
const spec = (id: string, cat: Category, w: number, d: number, h: number, extra = {}): ItemSpec =>
  buildSpec(id, cat, { w: fromListing(w), d: fromListing(d), h: fromListing(h) }, extra);
const specsOf = (...s: ItemSpec[]) => new Map(s.map((x) => [x.specId, x]));
const put = (id: string, x: number, y: number, rotDeg = 0, specId = id): Placement => ({ id, specId, pos: { x, y }, rotDeg });
const ids = (r: ReturnType<typeof validate>) => r.issues.map((i) => i.id);
const narrow = (r: ReturnType<typeof validate>) => r.issues.filter((i) => i.rule === "WALKWAY_NARROW");
const forDresser = (r: ReturnType<typeof validate>) => narrow(r).filter((i) => i.items[0] === "dresser");

const dresser = spec("dresser", "dresser", 1000, 500, 900, { drawerDepth: confirmed(400) });
/** Dresser at (2000,3000) facing the barrier: its drawer zone is y 2350..2750. */
const dresserP = put("dresser", 2000, 3000);

/** Two boxes at y 1500..1900: one from the left wall to `left`, one from `right` to the right wall. */
function barrier(left: number, right: number, height = 1000): { specs: ItemSpec[]; placements: Placement[] } {
  const specs: ItemSpec[] = [], placements: Placement[] = [];
  if (left > 0) { specs.push(spec("bl", "other", left, 400, height)); placements.push(put("bl", left / 2, 1700)); }
  if (right < 4000) { specs.push(spec("br", "other", 4000 - right, 400, height)); placements.push(put("br", (right + 4000) / 2, 1700)); }
  return { specs, placements };
}
/** A gap of `g` mm centred on x = 2000, shifted by `shift` mm. */
const gap = (g: number, shift = 0) => barrier(2000 - g / 2 + shift, 2000 + g / 2 + shift);

function run(g: { specs: ItemSpec[]; placements: Placement[] }, over: Partial<RoomGeometry> = {}, opts = {}, extra: { specs?: ItemSpec[]; placements?: Placement[] } = {}) {
  return validate(room(over), [dresserP, ...g.placements, ...(extra.placements ?? [])], specsOf(dresser, ...g.specs, ...(extra.specs ?? [])), opts);
}

describe("WALKWAY_NARROW: the basic rule", () => {
  it("an open room has no issue", () => {
    expect(ids(run({ specs: [], placements: [] }))).toEqual([]);
  });

  it("a gap wide enough passes; one too narrow reports the width, the minimum and where the pinch is", () => {
    expect(ids(run(gap(1000)))).toEqual([]);
    expect(ids(run(gap(800)))).toEqual([]);
    const r = run(barrier(1650, 2350)); // exactly 700 wide
    expect(ids(r)).toEqual(["WALKWAY_NARROW:dresser:dresser/drawers"]);
    expect(r.issues[0]).toMatchObject({ rule: "WALKWAY_NARROW", layer: "access", severity: "warning", items: ["dresser"], zone: "dresser/drawers", required: 762, basis: "confirmed" });
    expect(r.issues[0]!.measured).toBeCloseTo(700, 6);
    // The highlight is a square on the pinch.
    const xs = r.issues[0]!.region!.map((p) => p.x), ys = r.issues[0]!.region!.map((p) => p.y);
    // It is a square of the measured width centred on the pinch, so check the centre.
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(700, 6);
    expect(cx).toBeGreaterThanOrEqual(1650);
    expect(cx).toBeLessThanOrEqual(2350);
    expect(cy).toBeGreaterThanOrEqual(1500);
    expect(cy).toBeLessThanOrEqual(1900);
  });

  it("a gap that is closed completely makes the zone unreachable (measured 0, region = the zone)", () => {
    const r = run(barrier(2000, 2000));
    expect(ids(r)).toEqual(["WALKWAY_NARROW:dresser:dresser/drawers"]);
    expect(r.issues[0]!.measured).toBe(0);
    expect(r.issues[0]!.region).toHaveLength(4);
  });

  it("42: gaps at the threshold are stable under sub-cell moves, and clearly wide or narrow gaps never flip", () => {
    // A grid can't measure to better than a couple of cells: a gap of n free cells reads n cells wide if n is even and n + 1 if odd.
    // The spec's one-cell tolerance makes the useful direction safe: a gap of 762 or more is never reported, at any sub-cell
    // position. A gap of 762 - 3 cells (687) or less is always reported. In between it can go either way with alignment.
    for (let shift = 0; shift < 25; shift += 3) {
      for (const g of [762, 775, 800, 1000]) expect(forDresser(run(gap(g, shift)))).toHaveLength(0);
      for (const g of [675, 650, 500]) expect(forDresser(run(gap(g, shift)))).toHaveLength(1);
    }
  });

  it("42: the in-between band exists (a true 712 gap reads 700 or 750 depending on alignment) and is only three cells wide", () => {
    const flagged = [0, 3, 6, 9, 12, 15, 18, 21, 24].map((shift) => forDresser(run(gap(712, shift))).length);
    expect(new Set(flagged)).toEqual(new Set([0, 1])); // both outcomes occur: this is the documented ambiguity
  });

  it("42: a finer grid narrows the ambiguous band", () => {
    // With 10 mm cells: 762 or more is never reported, 762 - 30 = 732 or less always is.
    for (let shift = 0; shift < 25; shift += 3) {
      for (const g of [762, 775]) expect(forDresser(run(gap(g, shift), {}, { gridMm: 10 }))).toHaveLength(0);
      for (const g of [730, 700]) expect(forDresser(run(gap(g, shift), {}, { gridMm: 10 }))).toHaveLength(1);
    }
  });

  it("the minimum width and grid size are options", () => {
    expect(forDresser(run(gap(800)))).toHaveLength(0);
    expect(forDresser(run(gap(800), {}, { walkwayMin: 900 }))).toHaveLength(1);
    expect(forDresser(run(gap(700), {}, { walkwayMin: 600 }))).toHaveLength(0);
  });

  it("the one-cell tolerance is exactly one cell: a width of 750 passes a 775 minimum and fails a 790 one", () => {
    // A 750 gap (30 free cells) reads exactly 750 wide. The cutoff is walkwayMin - one cell: 775 - 25 = 750 (passes, not strictly below),
    // 790 - 25 = 765 (fails). Axis-aligned widths come in steps of 50, so a custom minimum is what separates these.
    expect(forDresser(run(gap(750), {}, { walkwayMin: 775 }))).toHaveLength(0);
    expect(forDresser(run(gap(750), {}, { walkwayMin: 790 }))).toHaveLength(1);
    expect(forDresser(run(gap(750), {}, { walkwayMin: 790 }))[0]!.measured).toBeCloseTo(750, 6);
  });

  it("walkway: false skips the rule entirely (for drags), and nothing else changes", () => {
    const g = gap(700);
    const off = run(g, {}, { walkway: false });
    expect(ids(off)).toEqual([]);
    expect(ids(run(g))).toEqual(["WALKWAY_NARROW:dresser:dresser/drawers"]); // the control: same scene, rule on
    expect(ids(run(g, { doors: [] }, { walkway: false }))).toEqual([]); // no "no entrance" notice either
  });
});

describe("what blocks walking", () => {
  const g800 = barrier(1600, 2400);

  it("38: a wall-mounted shelf in the gap does not narrow it; a floor box of the same size does", () => {
    // One barrier box and a gap of 800 against the right wall (x 3200..4000). A shelf on the right wall hangs in the gap.
    const b = barrier(3200, 4000);
    const shelf = spec("shelf", "shelf", 600, 250, 30);
    const hung: Placement = { id: "shelf", specId: "shelf", pos: { x: 0, y: 0 }, rotDeg: 0, base: { kind: "wall", wall: 1, offset: 1700, mountZ: 1500 } };
    expect(forDresser(run(b, {}, {}, { specs: [shelf], placements: [hung] }))).toHaveLength(0);
    const box = spec("blk", "other", 250, 600, 1000);
    const r = run(b, {}, {}, { specs: [box], placements: [put("blk", 3875, 1700)] }); // 250 deep against the same wall
    expect(forDresser(r)).toHaveLength(1);
    expect(forDresser(r)[0]!.measured).toBeCloseTo(550, 6);
  });

  it("two barrier pieces that touch only at a corner form a closed wall: nobody squeezes through a point", () => {
    // A (x 0..2000, y 1500..1900) and B (x 2000..4000, y 1900..2300) meet at the single point (2000, 1900).
    const a = spec("a", "other", 2000, 400, 1000), b = spec("b", "other", 2000, 400, 1000);
    const r = validate(room(), [dresserP, put("a", 1000, 1700), put("b", 3000, 2100)], specsOf(dresser, a, b));
    expect(ids(r)).toEqual(["WALKWAY_NARROW:dresser:dresser/drawers"]);
    expect(r.issues[0]!.measured).toBe(0); // unreachable, not "reachable through a hairline"
  });

  it("a rug across the gap does not block it, a box does", () => {
    const rug = spec("rug", "rug", 800, 400, 10);
    expect(forDresser(run(g800, {}, {}, { specs: [rug], placements: [put("rug", 2000, 1700)] }))).toHaveLength(0);
    const box = spec("blk", "other", 500, 400, 500);
    expect(forDresser(run(g800, {}, {}, { specs: [box], placements: [put("blk", 2000, 1700)] }))).toHaveLength(1);
  });

  it("an obstacle (a radiator) in the gap blocks it", () => {
    const rad: Obstacle = { id: "rad", pos: { x: 2000, y: 1700 }, rotDeg: 0, rect: { cx: 0, cy: 0, w: 300, d: 100 }, z0: 100, z1: 800 };
    const r = run(g800, { obstacles: [rad] });
    expect(forDresser(r)).toHaveLength(1);
    expect(forDresser(r)[0]!.measured).toBeLessThan(400); // two gaps of about 250
  });

  it("an obstacle that starts above head height does not", () => {
    const high: Obstacle = { id: "beam", pos: { x: 2000, y: 1700 }, rotDeg: 0, rect: { cx: 0, cy: 0, w: 300, d: 100 }, z0: 1900, z1: 2300 };
    expect(forDresser(run(g800, { obstacles: [high] }))).toHaveLength(0);
  });

  it("a stacked item that overhangs its support narrows the gap beneath it", () => {
    // Base 750 tall against the right piece's edge, a lamp on its edge sticking 200 into the gap.
    const base = spec("br", "other", 1600, 400, 750), lamp = spec("lamp", "lamp", 400, 300, 400);
    const stacked: Placement = { id: "lamp", specId: "lamp", pos: { x: -800, y: 0 }, rotDeg: 0, base: { kind: "on", supportId: "br", surfaceId: "top" } };
    const left = spec("bl", "other", 1600, 400, 1000);
    const without = validate(room(), [dresserP, put("bl", 800, 1700), put("br", 3200, 1700)], specsOf(dresser, base, left));
    expect(forDresser(without)).toHaveLength(0); // gap 800
    const withLamp = validate(room(), [dresserP, put("bl", 800, 1700), put("br", 3200, 1700), stacked], specsOf(dresser, base, left, lamp));
    expect(forDresser(withLamp)).toHaveLength(1); // gap 600 at the lamp
    expect(forDresser(withLamp)[0]!.measured).toBeCloseTo(600, 6);
  });

  it("17/19: under a low loft platform the floor is not walkable; at or above head height it is", () => {
    // Right piece of the barrier is a bed 1600 wide (x 2400..4000): with the platform at 1800 it blocks, at 1900 people can walk under it.
    const bed = (clear: number) => spec("br", "bed", 1600, 400, 2300, { loftClear: confirmed(clear) });
    const left = spec("bl", "other", 1700, 400, 1000);
    const at = (clear: number) => validate(room(), [dresserP, put("bl", 850, 1700), put("br", 3200, 1700)], specsOf(dresser, left, bed(clear)));
    // The gap between the box (to x 1700) and the bed (from x 2400) is 700: flagged while the bed blocks.
    expect(forDresser(at(1800))).toHaveLength(1);
    expect(forDresser(at(1900))).toHaveLength(0);
  });

  it("17: a desk under a loft platform whose seating zone reaches past the platform is reachable", () => {
    const desk = spec("desk", "desk", 1000, 600, 750, { kneeH: confirmed(700), kneeW: confirmed(600) });
    const loft = spec("loft", "bed", 1000, 2000, 1900, { loftClear: confirmed(1500) });
    // Loft x 1500..2500, y 1800..3800. Desk front at y = 2100: its seating zone is y 1350..2100, partly outside the platform.
    const r = validate(room(), [put("loft", 2000, 2800), put("desk", 2000, 2400)], specsOf(desk, loft));
    expect(narrow(r).filter((i) => i.items[0] === "desk")).toEqual([]);
  });

  it("19/17: a desk entirely under the platform has a seating zone you cannot walk to (the platform blocks the floor under it)", () => {
    const desk = spec("desk", "desk", 1000, 600, 750, { kneeH: confirmed(700), kneeW: confirmed(600) });
    const loft = spec("loft", "bed", 1000, 2000, 1900, { loftClear: confirmed(1500) });
    // Desk at the far end: its whole seating zone (y 2250..3000) lies under the platform (y 1800..3800).
    const r = validate(room(), [put("loft", 2000, 2800), put("desk", 2000, 3500)], specsOf(desk, loft));
    const w = narrow(r).filter((i) => i.items[0] === "desk");
    expect(w).toHaveLength(1);
    expect(w[0]!.measured).toBe(0);
  });

  it("19: a seating zone fully enclosed by other furniture is unreachable", () => {
    // The dresser's drawer zone (x 1500..2500, y 2350..2750), walled in on three sides by boxes that touch (not overlap)
    // each other and the dresser, so there is no gap and no free corner cell to slip through.
    const left = spec("l", "other", 500, 900, 1000), right = spec("r", "other", 500, 900, 1000), top = spec("t", "other", 2000, 50, 1000);
    const r = validate(room(), [dresserP, put("l", 1250, 2800), put("r", 2750, 2800), put("t", 2000, 2325)], specsOf(dresser, left, right, top));
    expect(ids(r)).toEqual(["WALKWAY_NARROW:dresser:dresser/drawers"]);
    expect(r.issues[0]!.measured).toBe(0);
  });

  it("a zone completely covered by furniture is reached only along its edge, where the clear width is tiny (not zero)", () => {
    // The drawer zone (x 1500..2500, y 2350..2750) is filled by a box. Its drawers are blocked (ACCESS_BLOCKED), and the open
    // floor touching the zone's outline is right against the box, so the walkway there is a few centimetres wide, but it is
    // reached: the width is about one cell either side, not 0 (which means "cannot be reached at all").
    const cover = spec("cover", "other", 1000, 400, 500);
    const r = validate(room(), [dresserP, put("cover", 2000, 2550)], specsOf(dresser, cover));
    expect(ids(r).sort()).toEqual(["ACCESS_BLOCKED:cover+dresser:dresser/drawers", "WALKWAY_NARROW:dresser:dresser/drawers"]);
    const w = forDresser(r)[0]!;
    expect(w.measured).toBeGreaterThan(0);
    expect(w.measured).toBeLessThanOrEqual(100);
  });

  it("a zone blocked by furniture standing in the entrance is unreachable", () => {
    // A box flush against the door opening on the room side: nothing can seed.
    const plug = spec("plug", "other", 1200, 300, 1000);
    const r = validate(room(), [dresserP, put("plug", 2000, 150)], specsOf(dresser, plug));
    expect(forDresser(r)).toHaveLength(1);
    expect(forDresser(r)[0]!.measured).toBe(0);
  });
});

describe("zones that opt out", () => {
  it("only zones marked as needing walkway access are checked", () => {
    const withZone = (needs: boolean): ItemSpec => ({
      specId: "odd", category: "other", params: {}, walkable: false,
      solids: [{ id: "body", rect: { cx: 0, cy: 0, w: 500, d: 500 }, z0: 0, z1: 500, basis: "confirmed" }],
      zones: [{
        id: "z", kind: "front-access", z0: 0, z1: 500, allowedOccupants: [], exclusive: false, needsWalkwayAccess: needs, basis: "confirmed",
        poly: [{ x: -250, y: -750 }, { x: 250, y: -750 }, { x: 250, y: -250 }, { x: -250, y: -250 }],
      }],
    });
    // The item stands behind a full barrier, so its zone cannot be reached.
    const b = barrier(2000, 2000);
    const at = (needs: boolean) => validate(room(), [put("odd", 2000, 3000), ...b.placements], specsOf(withZone(needs), ...b.specs));
    expect(ids(at(true))).toEqual(["WALKWAY_NARROW:odd:odd/z"]);
    expect(ids(at(false))).toEqual([]);
  });
});

describe("doors: entrances (spec 41, 44, 45)", () => {
  it("41: a doorway narrower than the minimum, with an open room, is no issue", () => {
    for (const w of [600, 500, 762, 900]) {
      expect(ids(validate(room({ doors: [door({ width: w })] }), [dresserP], specsOf(dresser)))).toEqual([]);
    }
  });

  it("41: a zone right beside a narrow doorway is fine", () => {
    const cab = spec("cab", "storage", 600, 400, 1800);
    const r = validate(room({ doors: [door({ width: 600 })] }), [put("cab", 2700, 200, 180)], specsOf(cab)); // front zone y 400..1000 by the door
    expect(ids(r)).toEqual([]);
  });

  it("44: reachable from any entrance is enough", () => {
    const wall = barrier(2000, 2000); // a full barrier: nothing reaches the dresser from the bottom door
    const top = door({ id: "T", wall: 2, offset: 2000 }); // top wall, behind the barrier
    expect(forDresser(run(wall))).toHaveLength(1); // only the bottom entrance
    expect(forDresser(run(wall, { doors: [door(), top] }))).toHaveLength(0);
    expect(forDresser(run(wall, { doors: [door(), { ...top, entrance: false }] }))).toHaveLength(1); // a door that is not an entrance
  });

  it("45: no entrance gives one ROOM_CONFIG notice and no crash", () => {
    for (const doors of [[], [door({ entrance: false })]]) {
      const r = validate(room({ doors }), [dresserP, ...gap(500).placements], specsOf(dresser, ...gap(500).specs));
      expect(ids(r)).toEqual(["ROOM_CONFIG:room"]);
      expect(r.issues[0]).toMatchObject({ config: "no-entrance", severity: "info", items: ["room"], basis: "confirmed" });
    }
  });

  it("45: if the only door is malformed there is also no usable entrance", () => {
    const r = validate(room({ doors: [door({ width: 0 })] }), [], specsOf());
    expect(ids(r)).toEqual(["ROOM_CONFIG:door:E", "ROOM_CONFIG:room"]);
  });

  it("without a door list the rule has nothing to work from and stays silent", () => {
    const { doors: _doors, ...noDoors } = room();
    const r = validate(noDoors, [dresserP, ...gap(500).placements], specsOf(dresser, ...gap(500).specs));
    expect(ids(r)).toEqual([]);
  });

  it("an L-shaped room: a route around the notch is measured, and a pinch in the arm is found", () => {
    // Entrance at the bottom of the lower arm's far wall... use wall 0 (y = 0). Dresser in the lower-left arm.
    const base = spec("dresser", "dresser", 1000, 500, 900, { drawerDepth: confirmed(400) });
    const open = validate(room({ outline: L }), [put("dresser", 1000, 3500)], specsOf(base));
    expect(ids(open)).toEqual([]);
    // Block the arm's opening (x 0..2000 at y = 2000) leaving 500 mm.
    const wall = spec("w", "other", 1500, 300, 1000);
    const pinched = validate(room({ outline: L }), [put("dresser", 1000, 3500), put("w", 750, 2150)], specsOf(base, wall));
    expect(forDresser(pinched)).toHaveLength(1);
    expect(forDresser(pinched)[0]!.measured).toBeCloseTo(500, 6);
  });
});

describe("provenance of walkway results", () => {
  it("is confirmed when everything that sets the pinch is confirmed", () => {
    expect(forDresser(run(barrier(1650, 2350)))[0]!.basis).toBe("confirmed");
  });

  it("is unconfirmed when the zone's own depth is a guess", () => {
    const guessed = spec("dresser", "dresser", 1000, 500, 900); // default drawer depth
    const r = validate(room(), [dresserP, ...barrier(1650, 2350).placements], specsOf(guessed, ...barrier(1650, 2350).specs));
    expect(forDresser(r)[0]!.basis).toBe("unconfirmed");
  });

  it("is unconfirmed when the pinch is set by an item with a guessed dimension, and the same pinch with confirmed items is confirmed", () => {
    // Right barrier piece is a desk whose knee height is a default.
    const guessedDesk = buildSpec("br", "desk", { w: fromListing(1650), d: fromListing(400), h: fromListing(750) });
    const left = spec("bl", "other", 1650, 400, 1000);
    const r = validate(room(), [dresserP, put("bl", 825, 1700), put("br", 3175, 1700)], specsOf(dresser, left, guessedDesk));
    expect(forDresser(r)).toHaveLength(1);
    expect(forDresser(r)[0]!.basis).toBe("unconfirmed");
    const sure = buildSpec("br", "desk", { w: fromListing(1650), d: fromListing(400), h: fromListing(750) }, { kneeH: confirmed(700), kneeW: confirmed(1000) });
    const r2 = validate(room(), [dresserP, put("bl", 825, 1700), put("br", 3175, 1700)], specsOf(dresser, left, sure));
    expect(forDresser(r2)[0]!.basis).toBe("confirmed");
  });

  it("an unreachable zone is unconfirmed when something that encloses it has a guessed dimension", () => {
    const left = spec("l", "other", 500, 900, 1000), right = spec("r", "other", 500, 900, 1000);
    const sure = spec("t", "other", 2000, 50, 1000);
    const guessed = buildSpec("t", "desk", { w: fromListing(2000), d: fromListing(50), h: fromListing(750) }); // default knee height
    const at = (top: ItemSpec) => validate(room(), [dresserP, put("l", 1250, 2800), put("r", 2750, 2800), put("t", 2000, 2325)], specsOf(dresser, left, right, top));
    expect(forDresser(at(sure))).toHaveLength(1);
    expect(forDresser(at(sure))[0]!.basis).toBe("confirmed");
    expect(forDresser(at(guessed))[0]!.basis).toBe("unconfirmed");
  });

  it("an unconfirmed item far from the pinch does not taint it", () => {
    const guessedFar = buildSpec("far", "desk", { w: fromListing(600), d: fromListing(600), h: fromListing(750) });
    const b = barrier(1650, 2350);
    const r = validate(room(), [dresserP, ...b.placements, put("far", 500, 500)], specsOf(dresser, ...b.specs, guessedFar));
    expect(forDresser(r)[0]!.basis).toBe("confirmed");
  });

  it("an estimated room makes it unconfirmed", () => {
    expect(forDresser(run(barrier(1650, 2350), { basis: "estimated" }))[0]!.basis).toBe("unconfirmed");
  });
});

describe("determinism and symmetry of the walkway rule", () => {
  const specs = specsOf(
    dresser, spec("bl", "other", 1650, 400, 1000), spec("br", "other", 1650, 400, 1000),
    spec("w", "wardrobe", 1000, 500, 2000), spec("bed", "bed", 2000, 1000, 500), spec("blk", "other", 500, 500, 800),
  );
  const scene: Placement[] = [
    put("dresser", 2000, 3000), put("bl", 825, 1700), put("br", 3175, 1700),
    put("w", 3400, 3400, 90), put("bed", 1000, 3500, 0), put("blk", 3300, 2300),
  ];
  const world = (): RoomGeometry => room({ doors: [door(), door({ id: "T", wall: 2, offset: 3400, width: 800 })] });

  it("is independent of the order of the placements", () => {
    const ref = JSON.stringify(validate(world(), scene, specs).issues);
    expect(JSON.parse(ref).filter((i: { rule: string }) => i.rule === "WALKWAY_NARROW").length).toBeGreaterThan(0);
    for (let k = 1; k < scene.length; k++) {
      const rot = [...scene.slice(k), ...scene.slice(0, k)];
      expect(JSON.stringify(validate(world(), rot, specs).issues)).toBe(ref);
      expect(JSON.stringify(validate(world(), [...rot].reverse(), specs).issues)).toBe(ref);
    }
  });

  it("turning the whole room 90° gives the same walkway results", () => {
    const turn = (p: Vec2): Vec2 => ({ x: 4000 - p.y, y: p.x });
    const w = world();
    const turned: RoomGeometry = { ...w, doors: w.doors!.map((d) => ({ ...d, wall: (d.wall + 1) % 4 })) };
    const items = scene.map((p): Placement => ({ ...p, pos: turn(p.pos), rotDeg: p.rotDeg + 90 }));
    const key = (r: ReturnType<typeof validate>) => narrow(r).map((i) => `${i.id}@${i.measured}`);
    const a = validate(w, scene, specs), b = validate(turned, items, specs);
    expect(key(b)).toEqual(key(a));
    expect(key(a).length).toBeGreaterThan(0);
  });
});

import type { Vec2 } from "./types";

/**
 * Walkway analysis: can a person get from an entrance to each place furniture is used?
 *
 * The floor is drawn as a grid of square cells. Blocked cells are outside the room or covered by
 * something you cannot walk through. Each open cell gets a clear width (twice its distance to the
 * nearest blocked cell), and a route's width is its narrowest cell. For every cell we want the route
 * from an entrance that is as wide as possible: a "widest path" search.
 *
 * Speed matters because the UI recomputes this when an item is dropped. Everything here is linear in
 * the number of cells:
 *  - cells are filled by scanning rows, not by testing every cell against every shape;
 *  - squared distances are exact integers (Felzenszwalb-Huttenlocher), which lets the widest-path
 *    search use a bucket queue indexed by squared distance instead of a heap;
 *  - all arrays are typed and sized once.
 */

export interface Grid {
  /** Cell size, mm. */
  cell: number;
  /** Room-frame position of the corner of cell (0, 0). */
  x0: number;
  y0: number;
  /** Cells across and down the room's bounding box (not counting the padding). */
  cols: number;
  rows: number;
  /** Row length in the padded arrays: `cols + 2`. A ring of blocked cells surrounds the room. */
  stride: number;
  /** 1 = blocked. Padded by one cell on every side so neighbour lookups never need bounds checks. */
  blocked: Uint8Array;
}

/** Index in the padded arrays of the cell at column `i`, row `j`. */
export const cellIndex = (g: Grid, i: number, j: number): number => (j + 1) * g.stride + (i + 1);

/** Room-frame centre of a padded index. */
export function cellCentre(g: Grid, idx: number): Vec2 {
  const i = (idx % g.stride) - 1, j = Math.floor(idx / g.stride) - 1;
  return { x: g.x0 + (i + 0.5) * g.cell, y: g.y0 + (j + 0.5) * g.cell };
}

/**
 * Calls `emit(row, firstCol, lastCol)` for every run of cells whose centres lie inside `poly`
 * (even-odd rule, so concave outlines work). Cost is proportional to the rows the polygon covers.
 */
function fillRows(
  poly: readonly Vec2[], g: Pick<Grid, "cell" | "x0" | "y0" | "cols" | "rows">,
  emit: (j: number, i0: number, i1: number) => void,
): void {
  let minY = Infinity, maxY = -Infinity;
  for (const p of poly) { if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; }
  const j0 = Math.max(0, Math.ceil((minY - g.y0) / g.cell - 0.5));
  const j1 = Math.min(g.rows - 1, Math.floor((maxY - g.y0) / g.cell - 0.5));
  const xs: number[] = [];
  for (let j = j0; j <= j1; j++) {
    const y = g.y0 + (j + 0.5) * g.cell;
    xs.length = 0;
    for (let k = 0, n = poly.length; k < n; k++) {
      const p = poly[k]!, q = poly[(k + 1) % n]!;
      // Half-open rule: an edge counts if the scan line is at or above its lower end and below its upper end.
      if (p.y <= y !== q.y <= y) xs.push(p.x + ((y - p.y) / (q.y - p.y)) * (q.x - p.x));
    }
    for (let a = 1; a < xs.length; a++) { // tiny insertion sort: a handful of crossings per row
      const v = xs[a]!;
      let b = a - 1;
      while (b >= 0 && xs[b]! > v) { xs[b + 1] = xs[b]!; b--; }
      xs[b + 1] = v;
    }
    for (let a = 0; a + 1 < xs.length; a += 2) {
      const i0 = Math.max(0, Math.ceil((xs[a]! - g.x0) / g.cell - 0.5));
      const i1 = Math.min(g.cols - 1, Math.floor((xs[a + 1]! - g.x0) / g.cell - 0.5));
      if (i0 <= i1) emit(j, i0, i1);
    }
  }
}

/** Rasterises the room: everything outside the outline, and every blocker polygon, is blocked. */
export function buildGrid(outline: readonly Vec2[], blockers: readonly (readonly Vec2[])[], cell: number): Grid {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of outline) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  const cols = Math.max(1, Math.ceil((maxX - minX) / cell)), rows = Math.max(1, Math.ceil((maxY - minY) / cell));
  const stride = cols + 2;
  const g: Grid = { cell, x0: minX, y0: minY, cols, rows, stride, blocked: new Uint8Array(stride * (rows + 2)).fill(1) };
  fillRows(outline, g, (j, i0, i1) => g.blocked.fill(0, cellIndex(g, i0, j), cellIndex(g, i1, j) + 1));
  for (const b of blockers) fillRows(b, g, (j, i0, i1) => g.blocked.fill(1, cellIndex(g, i0, j), cellIndex(g, i1, j) + 1));
  return g;
}

const FAR = 1e12;

/** One pass of the exact squared Euclidean distance transform along a line of `n` values. */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0; z[0] = -FAR; z[1] = FAR;
  for (let q = 1; q < n; q++) {
    let s: number;
    for (;;) {
      const p = v[k]!;
      s = (f[q]! + q * q - (f[p]! + p * p)) / (2 * q - 2 * p);
      if (s <= z[k]!) k--; else break;
    }
    k++; v[k] = q; z[k] = s; z[k + 1] = FAR;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    const p = v[k]!;
    d[q] = (q - p) * (q - p) + f[p]!;
  }
}

/**
 * For every cell, the squared distance (in cells) to the nearest blocked cell centre; 0 for blocked
 * cells. Exact and in integers, because blocked cells are the only sources and sit on the grid.
 * Because of the padding ring, every row and column contains a blocked cell, so nothing is infinite.
 */
export function squaredDistances(g: Grid): Int32Array {
  const w = g.stride, h = g.rows + 2;
  const f = new Float64Array(w * h);
  for (let i = 0; i < f.length; i++) f[i] = g.blocked[i] ? 0 : FAR;
  const m = Math.max(w, h);
  const line = new Float64Array(m), out = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1);
  for (let j = 0; j < h; j++) { // rows
    for (let i = 0; i < w; i++) line[i] = f[j * w + i]!;
    edt1d(line, w, out, v, z);
    for (let i = 0; i < w; i++) f[j * w + i] = out[i]!;
  }
  for (let i = 0; i < w; i++) { // columns
    for (let j = 0; j < h; j++) line[j] = f[j * w + i]!;
    edt1d(line, h, out, v, z);
    for (let j = 0; j < h; j++) f[j * w + i] = out[j]!;
  }
  const d2 = new Int32Array(w * h);
  for (let i = 0; i < d2.length; i++) d2[i] = Math.round(f[i]!);
  return d2;
}

export interface WidestPaths {
  /**
   * For each cell, the squared clear distance of the narrowest cell on the best route from a seed
   * (0 = not reached; `big` = reached without passing any cell that counts, i.e. a seed or an exempt cell).
   */
  value: Int32Array;
  /** The narrowest cell on that best route (-1 if there is none). Where to point the user. */
  bottleneck: Int32Array;
  /** Sentinel for "no limit". */
  big: number;
}

/**
 * Widest-path (maximin) search from `seeds` over open cells, 4-connected.
 *
 * A route's value is the smallest squared clear distance of any cell on it, not counting `exempt`
 * cells; each cell keeps the best value over all routes. The search is Dijkstra with "min" in place
 * of "+", and since values are integers no larger than the grid's biggest squared distance, the
 * priority queue is an array of buckets visited from the widest down: O(cells). Entries that were
 * later improved are skipped when popped, so each cell is expanded once.
 */
export function widestPaths(g: Grid, d2: Int32Array, seeds: ArrayLike<number>, exempt: Uint8Array | null): WidestPaths {
  const n = d2.length;
  let maxD2 = 1;
  for (let i = 0; i < n; i++) if (d2[i]! > maxD2) maxD2 = d2[i]!;
  const big = maxD2 + 1;
  const value = new Int32Array(n), bottleneck = new Int32Array(n).fill(-1), done = new Uint8Array(n);
  const head = new Int32Array(big + 1).fill(-1);
  const cap = seeds.length + 4 * n; // a cell is improved at most once per neighbour that expands
  const entryCell = new Int32Array(cap), entryNext = new Int32Array(cap);
  let used = 0;
  const push = (cell: number, v: number): void => { entryCell[used] = cell; entryNext[used] = head[v]!; head[v] = used++; };

  for (let s = 0; s < seeds.length; s++) {
    const c = seeds[s]!;
    if (g.blocked[c] || value[c] === big) continue;
    value[c] = big;
    push(c, big);
  }
  const step = [1, -1, g.stride, -g.stride];
  for (let b = big; b >= 1; b--) {
    while (head[b]! !== -1) {
      const e = head[b]!;
      head[b] = entryNext[e]!;
      const c = entryCell[e]!;
      if (done[c] || value[c] !== b) continue; // stale: improved after it was queued
      done[c] = 1;
      for (let k = 0; k < 4; k++) {
        const m = c + step[k]!;
        if (g.blocked[m] || done[m]) continue;
        const w = exempt && exempt[m] ? big : d2[m]!;
        const nv = w < b ? w : b;
        if (nv > value[m]!) {
          value[m] = nv;
          bottleneck[m] = w < b ? m : bottleneck[c]!;
          push(m, nv);
        }
      }
    }
  }
  return { value, bottleneck, big };
}

/** Distance from `p` to the segment `a`-`b`. */
export function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Distance from `p` to a convex counter-clockwise polygon: 0 inside or on it. */
export function distToConvex(p: Vec2, poly: readonly Vec2[]): number {
  let inside = true, best = Infinity;
  for (let i = 0, n = poly.length; i < n; i++) {
    const a = poly[i]!, b = poly[(i + 1) % n]!;
    if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) < 0) inside = false;
    const d = distToSegment(p, a, b);
    if (d < best) best = d;
  }
  return inside ? 0 : best;
}

export interface Entrance {
  /** The two ends of the door opening, on the wall line. */
  a: Vec2;
  b: Vec2;
  /** Unit vector pointing into the room. */
  n: Vec2;
}

export interface WalkwayInput {
  outline: readonly Vec2[];
  /** Footprints of everything that blocks walking (already filtered by height and mounting). */
  blockers: readonly (readonly Vec2[])[];
  entrances: readonly Entrance[];
  /** Places that must be reachable. */
  zones: readonly { key: string; poly: readonly Vec2[] }[];
  /** Cells within this distance of an entrance's opening don't count toward a route's width. */
  exemptRadius: number;
  cell: number;
}

export interface ZoneAccess {
  key: string;
  /** Width of the best route in mm: 0 if unreachable, Infinity if it never narrows below the exempt doorway area. */
  width: number;
  /** Centre of the narrowest cell on that route. */
  at?: Vec2;
}

/**
 * The best route width from any entrance to each zone. A zone is reached through any open cell in or
 * touching it (within one cell of its outline), since people stand in front of what they use.
 */
export function analyseWalkways(input: WalkwayInput): ZoneAccess[] {
  const g = buildGrid(input.outline, input.blockers, input.cell);
  const d2 = squaredDistances(g);
  const exempt = new Uint8Array(d2.length);
  const seeds: number[] = [];

  for (const e of input.entrances) {
    const len = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
    const ux = (e.b.x - e.a.x) / len, uy = (e.b.y - e.a.y) / len;
    const r = input.exemptRadius, reach = r + g.cell;
    const xs = [e.a.x, e.b.x], ys = [e.a.y, e.b.y];
    const i0 = Math.max(0, Math.floor((Math.min(...xs) - reach - g.x0) / g.cell)), i1 = Math.min(g.cols - 1, Math.ceil((Math.max(...xs) + reach - g.x0) / g.cell));
    const j0 = Math.max(0, Math.floor((Math.min(...ys) - reach - g.y0) / g.cell)), j1 = Math.min(g.rows - 1, Math.ceil((Math.max(...ys) + reach - g.y0) / g.cell));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const idx = cellIndex(g, i, j);
        if (g.blocked[idx]) continue;
        const c = cellCentre(g, idx);
        if (distToSegment(c, e.a, e.b) <= r) exempt[idx] = 1;
        // Seeds: the first row of open cells just inside the opening.
        const t = (c.x - e.a.x) * ux + (c.y - e.a.y) * uy, s = (c.x - e.a.x) * e.n.x + (c.y - e.a.y) * e.n.y;
        if (t >= 0 && t <= len && s >= 0 && s <= 1.5 * g.cell) seeds.push(idx);
      }
    }
  }
  const { value, bottleneck, big } = widestPaths(g, d2, seeds, exempt);

  return input.zones.map(({ key, poly }): ZoneAccess => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of poly) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    const i0 = Math.max(0, Math.floor((minX - g.cell - g.x0) / g.cell)), i1 = Math.min(g.cols - 1, Math.ceil((maxX + g.cell - g.x0) / g.cell));
    const j0 = Math.max(0, Math.floor((minY - g.cell - g.y0) / g.cell)), j1 = Math.min(g.rows - 1, Math.ceil((maxY + g.cell - g.y0) / g.cell));
    let best = 0, bestIdx = -1;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const idx = cellIndex(g, i, j);
        const v = value[idx]!;
        if (v <= best) continue; // cheap rejections first: blocked and unreached cells have value 0
        if (distToConvex(cellCentre(g, idx), poly) > g.cell) continue;
        best = v; bestIdx = idx; // strictly greater, scanning in index order: ties keep the lowest index
      }
    }
    if (bestIdx < 0) return { key, width: 0 };
    if (best >= big) return { key, width: Infinity };
    const at = bottleneck[bestIdx]! >= 0 ? cellCentre(g, bottleneck[bestIdx]!) : undefined;
    return { key, width: 2 * g.cell * Math.sqrt(best), ...(at && { at }) };
  });
}

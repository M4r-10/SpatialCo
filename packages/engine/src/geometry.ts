import type { LocalRect, Vec2 } from "./types";

/**
 * Snap a rotation to [0, 360) and, if it is within 0.01° of a multiple of
 * 90°, onto that multiple exactly. Drag handles produce values like 89.995°;
 * without snapping, a perfectly squared item would pick up tiny diagonal
 * edges and flicker between "touching" and "overlapping".
 */
export function normalizeRotation(deg: number): number {
  const d = ((deg % 360) + 360) % 360;
  const nearest = Math.round(d / 90) * 90;
  if (Math.abs(d - nearest) < 0.01) return nearest % 360;
  return d;
}

/** cos/sin that are exactly 0, 1 or -1 at right angles (Math.cos(Math.PI/2) is 6e-17, not 0). */
function cosSin(deg: number): [number, number] {
  switch (normalizeRotation(deg)) {
    case 0: return [1, 0];
    case 90: return [0, 1];
    case 180: return [-1, 0];
    case 270: return [0, -1];
    default: {
      const r = (normalizeRotation(deg) * Math.PI) / 180;
      return [Math.cos(r), Math.sin(r)];
    }
  }
}

/** The four corners of a local rectangle, placed in the room: rotate about the item centre, then translate. */
export function rectCorners(rect: LocalRect, pos: Vec2, rotDeg: number): Vec2[] {
  const [c, s] = cosSin(rotDeg);
  const hw = rect.w / 2, hd = rect.d / 2;
  const local: Vec2[] = [
    { x: rect.cx - hw, y: rect.cy - hd },
    { x: rect.cx + hw, y: rect.cy - hd },
    { x: rect.cx + hw, y: rect.cy + hd },
    { x: rect.cx - hw, y: rect.cy + hd },
  ];
  return local.map((p) => ({ x: pos.x + p.x * c - p.y * s, y: pos.y + p.x * s + p.y * c }));
}

/** Places a local polygon in the room: rotate about the item centre, then translate. Keeps vertex order (and so winding). */
export function transformPoly(poly: readonly Vec2[], pos: Vec2, rotDeg: number): Vec2[] {
  const [c, s] = cosSin(rotDeg);
  return poly.map((p) => ({ x: pos.x + p.x * c - p.y * s, y: pos.y + p.x * s + p.y * c }));
}

/** The four corners of a local rectangle as a counter-clockwise polygon. */
export function rectPoly(rect: LocalRect): Vec2[] {
  const hw = rect.w / 2, hd = rect.d / 2;
  return [
    { x: rect.cx - hw, y: rect.cy - hd }, { x: rect.cx + hw, y: rect.cy - hd },
    { x: rect.cx + hw, y: rect.cy + hd }, { x: rect.cx - hw, y: rect.cy + hd },
  ];
}

/**
 * A pie slice (the area a door sweeps) as a convex counter-clockwise polygon:
 * the hinge point, then points along the arc from `startDeg` to `endDeg`
 * (increasing, and under 180° so the slice stays convex). Arc points lie on the
 * circle, so with 16 segments the polygon is within r × 0.0012 of the true
 * arc: about 0.5 mm for a 450 mm door, below the 2 mm tolerance.
 */
export function sectorPoly(hinge: Vec2, r: number, startDeg: number, endDeg: number, segments = 16): Vec2[] {
  const pts: Vec2[] = [{ x: hinge.x, y: hinge.y }];
  for (let i = 0; i <= segments; i++) {
    const a = ((startDeg + ((endDeg - startDeg) * i) / segments) * Math.PI) / 180;
    pts.push({ x: hinge.x + r * Math.cos(a), y: hinge.y + r * Math.sin(a) });
  }
  return pts;
}

function project(poly: Vec2[], ax: number, ay: number): [number, number] {
  let min = Infinity, max = -Infinity;
  for (const p of poly) {
    const v = p.x * ax + p.y * ay;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return [min, max];
}

/**
 * Penetration depth of two convex polygons in mm: 0 if they are
 * separated or just touching, otherwise the smallest distance one would have
 * to move to un-overlap.
 *
 * This is the separating-axis test. Two convex shapes are disjoint exactly
 * when some axis exists where their shadows don't overlap, and for convex
 * polygons only the edge normals need checking. Using the smallest shadow overlap as a
 * depth, instead of a yes/no answer, is what lets the engine ignore
 * sub-millimetre contact (see `eps` in ValidateOptions). It is also the reason
 * we never use axis-aligned bounding boxes: two items rotated 45° can have
 * overlapping bounding boxes while their real shapes are clear of each other.
 */
export function penetrationDepth(a: Vec2[], b: Vec2[]): number {
  let depth = Infinity;
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) { // every edge: rectangles repeat two directions, general convex shapes need all
      const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
      const ex = q.x - p.x, ey = q.y - p.y;
      const len = Math.hypot(ex, ey);
      if (len === 0) continue;
      const ax = -ey / len, ay = ex / len; // unit normal of this edge
      const [minA, maxA] = project(a, ax, ay);
      const [minB, maxB] = project(b, ax, ay);
      const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
      if (overlap <= 0) return 0; // found a separating axis
      if (overlap < depth) depth = overlap;
    }
  }
  return depth === Infinity ? 0 : depth;
}

/** Overlap of two [z0, z1] ranges in mm (0 if disjoint). */
export function intervalOverlap(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Ray-casting point-in-polygon. Points exactly on an edge are classified arbitrarily; use `insideWithin`. */
export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** True if p is inside the polygon or within `tol` mm of its boundary (so flush-to-wall counts as inside). */
export function insideWithin(p: Vec2, poly: Vec2[], tol: number): boolean {
  if (pointInPolygon(p, poly)) return true;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    if (distToSegment(p, poly[j]!, poly[i]!) <= tol) return true;
  }
  return false;
}

/**
 * Does the wall segment a-b pass through the *interior* of the rectangle
 * (deeper than `tol` mm from every side)? A wall running flush along the
 * rectangle's edge does not count; a wall cutting across it does.
 *
 * This is Cyrus-Beck clipping: for each rectangle side, the distance from the
 * segment's points to that side changes linearly along the segment, so we
 * solve for the stretch of the segment that is on the inner side of all four
 * sides at once. If any stretch is left, the wall enters the rectangle.
 */
export function wallEntersRect(a: Vec2, b: Vec2, corners: Vec2[], tol: number): boolean {
  let tMin = 0, tMax = 1;
  for (let i = 0; i < corners.length; i++) {
    const p = corners[i]!, q = corners[(i + 1) % corners.length]!;
    const ex = q.x - p.x, ey = q.y - p.y;
    const len = Math.hypot(ex, ey);
    // Signed distance to this side, positive toward the interior of a CCW rectangle.
    const dist = (v: Vec2) => (ex * (v.y - p.y) - ey * (v.x - p.x)) / len;
    const d0 = dist(a), d1 = dist(b);
    const slope = d1 - d0; // dist(t) = d0 + t * slope; we need dist(t) > tol
    if (Math.abs(slope) < 1e-12) {
      if (d0 <= tol) return false; // parallel to this side and not inside it
      continue;
    }
    const t = (tol - d0) / slope;
    if (slope > 0) tMin = Math.max(tMin, t);
    else tMax = Math.min(tMax, t);
    if (tMin >= tMax) return false;
  }
  return tMax - tMin > 1e-9;
}

/**
 * Is the rectangle fully inside the room (within `tol` mm)?
 *
 * Two conditions are needed. All four corners must be inside, which catches
 * walls. But in an L-shaped room a rectangle can have all four corners
 * inside while still spanning the notch, so we also require that no wall
 * cuts through its interior.
 */
export function rectInsidePolygon(corners: Vec2[], room: Vec2[], tol: number): boolean {
  if (!corners.every((c) => insideWithin(c, room, tol))) return false;
  for (let i = 0, j = room.length - 1; i < room.length; j = i++) {
    if (wallEntersRect(room[j]!, room[i]!, corners, tol)) return false;
  }
  return true;
}

/** Where the infinite lines through p-q and a-b cross. The caller guarantees they are not parallel. */
function lineCross(p: Vec2, q: Vec2, a: Vec2, b: Vec2): Vec2 {
  const dx1 = q.x - p.x, dy1 = q.y - p.y, dx2 = b.x - a.x, dy2 = b.y - a.y;
  const t = ((a.x - p.x) * dy2 - (a.y - p.y) * dx2) / (dx1 * dy2 - dy1 * dx2);
  return { x: p.x + t * dx1, y: p.y + t * dy1 };
}

/**
 * The part of `subject` inside the convex counter-clockwise polygon `clip` (Sutherland-Hodgman).
 * The subject may be any simple polygon, but the result is only exact for a convex subject.
 * Empty if they do not overlap.
 */
export function clipPolygon(subject: readonly Vec2[], clip: readonly Vec2[]): Vec2[] {
  let out: Vec2[] = [...subject];
  for (let i = 0; i < clip.length && out.length > 0; i++) {
    const a = clip[i]!, b = clip[(i + 1) % clip.length]!;
    const inside = (p: Vec2) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) >= 0;
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const cur = input[j]!, prev = input[(j + input.length - 1) % input.length]!;
      const curIn = inside(cur), prevIn = inside(prev);
      if (curIn) {
        if (!prevIn) out.push(lineCross(prev, cur, a, b));
        out.push(cur);
      } else if (prevIn) out.push(lineCross(prev, cur, a, b));
    }
  }
  return out;
}

function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

/** Shortest distance between segments a-b and c-d: 0 if they cross, otherwise reached at an endpoint. */
export function segmentDistance(a: Vec2, b: Vec2, c: Vec2, d: Vec2): number {
  if (segmentsCross(a, b, c, d)) return 0;
  return Math.min(distToSegment(a, c, d), distToSegment(b, c, d), distToSegment(c, a, b), distToSegment(d, a, b));
}

/** Shortest distance between two convex polygons: 0 if they touch or overlap. */
export function polygonDistance(a: readonly Vec2[], b: readonly Vec2[]): number {
  if (penetrationDepth(a as Vec2[], b as Vec2[]) > 0) return 0;
  let best = Infinity;
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      const d = segmentDistance(a[i]!, a[(i + 1) % a.length]!, b[j]!, b[(j + 1) % b.length]!);
      if (d < best) best = d;
    }
  }
  return best;
}

/**
 * A counter-clockwise polygon moved inward by `d` on every side: each edge slides along its inward
 * normal and neighbouring edges are re-joined at their crossing (a mitred offset). Meant for room
 * outlines (the floor you can use inside baseboards); it assumes no feature is narrower than 2d.
 */
export function insetPolygon(poly: readonly Vec2[], d: number): Vec2[] {
  if (d === 0) return poly.map((p) => ({ ...p }));
  const n = poly.length;
  const shifted = (i: number): [Vec2, Vec2] => { // edge i (poly[i] -> poly[i+1]) moved inward
    const p = poly[i]!, q = poly[(i + 1) % n]!;
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    const nx = -(q.y - p.y) / len, ny = (q.x - p.x) / len;
    return [{ x: p.x + nx * d, y: p.y + ny * d }, { x: q.x + nx * d, y: q.y + ny * d }];
  };
  return poly.map((_, i) => {
    const [a1, b1] = shifted((i + n - 1) % n), [a2, b2] = shifted(i);
    const cross = (b1.x - a1.x) * (b2.y - a2.y) - (b1.y - a1.y) * (b2.x - a2.x);
    return Math.abs(cross) < 1e-9 ? a2 : lineCross(a1, b1, a2, b2); // collinear neighbours: just the shifted vertex
  });
}

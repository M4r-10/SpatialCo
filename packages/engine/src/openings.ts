import { clipPolygon, sectorPoly } from "./geometry";
import type { ConfigProblem, Door, RoomGeometry, Vec2, Window } from "./types";
import type { Entrance } from "./walkway";

/** How far into the room a window's clear zone reaches (mm). */
export const WINDOW_CLEAR_DEPTH = 300;

/** A wall (outline edge) as a coordinate frame: `u` runs along it, `n` points into the room. */
export interface WallFrame {
  a: Vec2;
  u: Vec2;
  n: Vec2;
  len: number;
}

/** The frame of outline edge `index`, or null if there is no such edge or it has no length. */
export function wallFrame(outline: readonly Vec2[], index: number): WallFrame | null {
  const a = outline[index], b = outline[(index + 1) % outline.length];
  if (!a || !b) return null;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1) return null;
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  // The outline is counter-clockwise, so the interior is on the left of each edge.
  return { a, u, n: { x: -u.y, y: u.x }, len };
}

/** A point `t` along a wall and `s` into the room. */
export const onWall = (f: WallFrame, t: number, s = 0): Vec2 => ({
  x: f.a.x + f.u.x * t + f.n.x * s,
  y: f.a.y + f.u.y * t + f.n.y * s,
});

const degrees = (v: Vec2): number => (Math.atan2(v.y, v.x) * 180) / Math.PI;

/** How far the door's slab swings: its leaf width, or the opening if the leaf wasn't measured separately. */
export const leafRadius = (door: Door): number => door.leafWidth ?? door.width;

/** Where a door is hinged and which way its slab points when closed, or null if its wall doesn't exist. */
function leafFrame(door: Door, outline: readonly Vec2[]) {
  const f = wallFrame(outline, door.wall);
  if (!f) return null;
  // Facing the wall from inside, "left" is toward the end of the edge (+u).
  const left = door.hinge === "left";
  const hinge = onWall(f, door.offset + (left ? door.width / 2 : -door.width / 2));
  const closed = left ? { x: -f.u.x, y: -f.u.y } : f.u; // the leaf lies along the wall toward the other jamb
  return { f, hinge, closed };
}

/**
 * The floor area an inward-opening door sweeps: a quarter circle centred on the
 * hinge, radius = the door's leaf width, from the closed leaf to 90° open. Returns
 * null for a door that opens outward (it sweeps nothing in the room) or whose
 * wall doesn't exist.
 */
export function doorSwing(door: Door, outline: readonly Vec2[]): Vec2[] | null {
  if (door.swing === "out") return null;
  const g = leafFrame(door, outline);
  if (!g) return null;
  // Sweep counter-clockwise (the polygon must be) between the closed leaf and the leaf open into the room.
  const closedFirst = g.closed.x * g.f.n.y - g.closed.y * g.f.n.x > 0;
  const start = degrees(closedFirst ? g.closed : g.f.n);
  return sectorPoly(g.hinge, leafRadius(door), start, start + 90);
}

/**
 * How far the door can open (0 to 90 degrees) before the convex footprint `blocker` stops it. The leaf is a
 * line from the hinge, so it touches a point once the point is within a leaf-length of the hinge and the leaf
 * has swung to that point's direction. The first contact is therefore the smallest angle among the points of
 * the blocker inside the swing, which for a convex shape is at a corner of the part of it inside the swing.
 * Returns 90 if the blocker is not in the swing (or the door opens outward).
 */
export function openAngleBlockedBy(door: Door, outline: readonly Vec2[], blocker: readonly Vec2[]): number {
  const swing = doorSwing(door, outline);
  if (!swing) return 90;
  const g = leafFrame(door, outline)!;
  const inside = clipPolygon(blocker, swing);
  if (inside.length === 0) return 90;
  // Angle from the closed leaf toward the open leaf, positive into the room.
  const sign = g.closed.x * g.f.n.y - g.closed.y * g.f.n.x > 0 ? 1 : -1;
  let best = 90;
  for (const v of inside) {
    const rx = v.x - g.hinge.x, ry = v.y - g.hinge.y;
    const a = (Math.atan2(sign * (g.closed.x * ry - g.closed.y * rx), g.closed.x * rx + g.closed.y * ry) * 180) / Math.PI;
    if (a < best) best = a;
  }
  return Math.max(0, best);
}

/** The strip in front of a window that should stay clear of tall furniture. */
export function windowBand(w: Window, outline: readonly Vec2[]): Vec2[] | null {
  const f = wallFrame(outline, w.wall);
  if (!f) return null;
  const lo = w.offset - w.width / 2, hi = w.offset + w.width / 2;
  return [onWall(f, lo), onWall(f, hi), onWall(f, hi, WINDOW_CLEAR_DEPTH), onWall(f, lo, WINDOW_CLEAR_DEPTH)];
}

/** What is wrong with an opening (a door or window) on a wall, or null if it is fine. */
export function openingProblem(
  outline: readonly Vec2[], wall: number, offset: number, width: number, sizeOk: boolean, eps: number,
): ConfigProblem | null {
  const f = wallFrame(outline, wall);
  if (!f) return "missing-wall";
  if (!sizeOk) return "invalid-size";
  if (offset - width / 2 < -eps || offset + width / 2 > f.len + eps) return "past-wall-end";
  return null;
}

export const doorSizeOk = (d: Door): boolean => d.width > 0 && d.height > 0 && leafRadius(d) > 0;

/**
 * The openings of the room's valid entrance doors, as the walkway rule needs them. The walkable floor starts at
 * the baseboards, so the opening is taken on that line (there is no baseboard across a doorway, but the grid
 * has no floor in the strip it covers either).
 */
export function entranceSegments(room: Pick<RoomGeometry, "outline" | "doors" | "baseboard">, eps: number): Entrance[] {
  const out: Entrance[] = [];
  const inset = room.baseboard ?? 0;
  for (const d of room.doors ?? []) {
    if (!d.entrance || openingProblem(room.outline, d.wall, d.offset, d.width, doorSizeOk(d), eps)) continue;
    const f = wallFrame(room.outline, d.wall)!;
    out.push({ a: onWall(f, d.offset - d.width / 2, inset), b: onWall(f, d.offset + d.width / 2, inset), n: f.n });
  }
  return out;
}

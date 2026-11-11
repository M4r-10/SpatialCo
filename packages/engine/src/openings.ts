import { sectorPoly } from "./geometry";
import type { Door, Vec2, Window } from "./types";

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

/**
 * The floor area an inward-opening door sweeps: a quarter circle centred on the
 * hinge, radius = the door's width, from the closed leaf to 90° open. Returns
 * null for a door that opens outward (it sweeps nothing in the room) or whose
 * wall doesn't exist.
 */
export function doorSwing(door: Door, outline: readonly Vec2[]): Vec2[] | null {
  if (door.swing === "out") return null;
  const f = wallFrame(outline, door.wall);
  if (!f) return null;
  // Facing the wall from inside, "left" is toward the end of the edge (+u).
  const left = door.hinge === "left";
  const hinge = onWall(f, door.offset + (left ? door.width / 2 : -door.width / 2));
  const closed = left ? { x: -f.u.x, y: -f.u.y } : f.u; // the leaf lies along the wall toward the other jamb
  // Sweep counter-clockwise (the polygon must be) between the closed leaf and the leaf open into the room.
  const closedFirst = closed.x * f.n.y - closed.y * f.n.x > 0;
  const start = degrees(closedFirst ? closed : f.n);
  return sectorPoly(hinge, door.width, start, start + 90);
}

/** The strip in front of a window that should stay clear of tall furniture. */
export function windowBand(w: Window, outline: readonly Vec2[]): Vec2[] | null {
  const f = wallFrame(outline, w.wall);
  if (!f) return null;
  const lo = w.offset - w.width / 2, hi = w.offset + w.width / 2;
  return [onWall(f, lo), onWall(f, hi), onWall(f, hi, WINDOW_CLEAR_DEPTH), onWall(f, lo, WINDOW_CLEAR_DEPTH)];
}

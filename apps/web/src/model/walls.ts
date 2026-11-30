import type { Placement, Vec2 } from "@spatialco/engine";
import type { PlanDocument } from "./document";

/**
 * Editing the outline of a right-angled room. Doors, windows and wall-hung items are stored as "wall number plus
 * distance along it", and these operations renumber walls and move their start corners. So every operation gives
 * each wall a temporary identity, and afterwards re-attaches each thing to its wall at the same place in the room.
 */

export type WallEdit = { ok: true; doc: PlanDocument } | { ok: false; reason: string };

/** Differences below this (mm) are rounding, not geometry. */
const EPS = 0.5;

interface Corner { p: Vec2; /** Identity of the wall that starts at this corner. */ key: number }

const corners = (outline: readonly Vec2[]): Corner[] => outline.map((p, key) => ({ p: { ...p }, key }));
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const length = (v: Vec2): number => Math.hypot(v.x, v.y);
const unit = (a: Vec2, b: Vec2): Vec2 => { const d = sub(b, a), l = length(d); return { x: d.x / l, y: d.y / l }; };
const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
const at = <T>(list: readonly T[], i: number): T => list[((i % list.length) + list.length) % list.length]!;

/** Why an outline can't be a room, or null if it can. */
export function outlineProblem(pts: readonly Vec2[]): string | null {
  const n = pts.length;
  if (n < 4) return "A room needs at least four walls.";
  for (let i = 0; i < n; i++) {
    const a = pts[i]!, b = at(pts, i + 1), c = at(pts, i + 2);
    if (length(sub(b, a)) < EPS) return "A wall would shrink to nothing.";
    if (Math.abs(a.x - b.x) > EPS && Math.abs(a.y - b.y) > EPS) return "Walls must stay at right angles.";
    const u = unit(a, b), v = unit(b, c);
    if (Math.abs(cross(u, v)) < 1e-6 && u.x * v.x + u.y * v.y < 0) return "A wall would fold back on itself.";
  }
  // Walls that are not neighbours must not touch. For axis-aligned walls that is a bounding-box test.
  const box = (i: number) => {
    const a = pts[i]!, b = at(pts, i + 1);
    return { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), y0: Math.min(a.y, b.y), y1: Math.max(a.y, b.y) };
  };
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const p = box(i), q = box(j);
      if (p.x0 <= q.x1 + EPS && q.x0 <= p.x1 + EPS && p.y0 <= q.y1 + EPS && q.y0 <= p.y1 + EPS) return "Walls would cross or touch.";
    }
  }
  const area = pts.reduce((t, a, i) => t + cross(a, at(pts, i + 1)), 0) / 2;
  return area > 0 ? null : "The room would turn inside out.";
}

/**
 * Removes the corners of walls that have shrunk to nothing, joining the walls either side if they now line up.
 * `merged` maps a wall that disappeared into a neighbour to the wall that absorbed it.
 */
function tidy(list: Corner[], collapsible: ReadonlySet<number>): { list: Corner[]; gone: Set<number>; merged: Map<number, number> } {
  const out = [...list], gone = new Set<number>(), merged = new Map<number, number>();
  for (let i = 0; i < out.length && out.length > 4; i++) {
    const c = out[i]!;
    if (!collapsible.has(c.key) || length(sub(at(out, i + 1).p, c.p)) >= EPS) continue;
    const prev = at(out, i - 1), next = at(out, i + 1), after = at(out, i + 2);
    gone.add(c.key);
    const drop = new Set<Corner>([c]);
    if (length(sub(next.p, prev.p)) >= EPS && length(sub(after.p, next.p)) >= EPS &&
        Math.abs(cross(unit(prev.p, next.p), unit(next.p, after.p))) < 1e-6) {
      drop.add(next); // the two walls are now one straight line
      merged.set(next.key, prev.key);
    }
    for (const d of drop) out.splice(out.indexOf(d), 1);
    i = -1; // start again: removing a corner can make another wall collapse
  }
  return { list: out, gone, merged };
}

/** Rebuilds the plan on a new outline, keeping doors, windows and wall-hung items where they physically are. */
function attach(doc: PlanDocument, list: Corner[], parentOf: (oldWall: number, at: Vec2) => number, merged: ReadonlyMap<number, number>): WallEdit {
  const outline = list.map((c) => c.p);
  const problem = outlineProblem(outline);
  if (problem) return { ok: false, reason: problem };
  const old = doc.room.outline;

  const move = (wall: number, offset: number): { wall: number; offset: number } | null => {
    const a = old[wall];
    if (!a) return { wall, offset }; // already pointed nowhere: leave it for the checks to report
    const u = unit(a, at(old, wall + 1));
    const centre = { x: a.x + u.x * offset, y: a.y + u.y * offset };
    let key = parentOf(wall, centre);
    while (merged.has(key)) key = merged.get(key)!;
    const index = list.findIndex((c) => c.key === key);
    if (index < 0) return null;
    const s = outline[index]!, v = unit(s, at(outline, index + 1));
    return { wall: index, offset: (centre.x - s.x) * v.x + (centre.y - s.y) * v.y };
  };

  let lost = false;
  const reattach = <T extends { wall: number; offset: number }>(o: T): T => {
    const to = move(o.wall, o.offset);
    if (!to) lost = true;
    return to ? { ...o, ...to } : o;
  };

  const room = {
    ...doc.room,
    outline,
    ...(doc.room.doors && { doors: doc.room.doors.map(reattach) }),
    ...(doc.room.windows && { windows: doc.room.windows.map(reattach) }),
  };
  const items: Record<string, Placement> = {};
  for (const [id, item] of Object.entries(doc.items)) {
    items[id] = item.base?.kind === "wall" ? { ...item, base: reattach(item.base) } : item;
  }
  if (lost) return { ok: false, reason: "That would remove a wall with a door, window or shelf on it. Move or delete it first." };
  return { ok: true, doc: { ...doc, room, items } };
}

/**
 * Pushes or pulls one wall straight in or out; `delta` is positive toward the inside of the room. Neighbouring walls
 * stretch to match. Where the neighbour is in line with this wall (after a split), a new short wall joins them,
 * which is how a step or alcove is made. Pushing a step flush again removes it.
 */
export function moveWall(doc: PlanDocument, wall: number, delta: number): WallEdit {
  const old = doc.room.outline;
  const a = old[wall];
  if (!a || !Number.isFinite(delta)) return { ok: false, reason: "No such wall." };
  if (delta === 0) return { ok: true, doc };
  const b = at(old, wall + 1);
  const u = unit(a, b);
  const shift = { x: -u.y * delta, y: u.x * delta }; // the inward normal of a counter-clockwise outline
  const moved = (p: Vec2): Vec2 => ({ x: p.x + shift.x, y: p.y + shift.y });
  const inLine = (p: Vec2, q: Vec2) => Math.abs(cross(unit(p, q), u)) < 1e-6;

  const list = corners(old);
  const start = list[wall]!, end = at(list, wall + 1);
  const previous = at(list, wall - 1);
  const splitStart = inLine(previous.p, a), splitEnd = inLine(b, at(old, wall + 2));
  let fresh = old.length;
  const next: Corner[] = [];
  for (const c of list) {
    if (c === start) {
      if (splitStart) next.push({ p: { ...a }, key: fresh++ }, { p: moved(a), key: c.key });
      else next.push({ p: moved(a), key: c.key });
    } else if (c === end) {
      if (splitEnd) next.push({ p: moved(b), key: fresh++ }, { p: { ...b }, key: c.key });
      else next.push({ p: moved(b), key: c.key });
    } else next.push(c);
  }

  // The walls beside the moved one must still point the same way: otherwise the drag went past the next corner.
  for (const side of [previous, end]) {
    const i = next.findIndex((c) => c.key === side.key);
    const before = unit(at(old, side.key), at(old, side.key + 1));
    const d = sub(at(next, i + 1).p, next[i]!.p);
    if (length(d) >= EPS && d.x * before.x + d.y * before.y < 0) return { ok: false, reason: "That would push past the next corner." };
  }

  const touched = new Set(next.map((c) => c.key).filter((k) => k !== wall));
  const result = tidy(next, touched);
  return attach(doc, result.list, (w) => w, result.merged);
}

/** Sets a wall's length. Its starting corner stays put; the far end moves, taking the next wall with it. */
export function setWallLength(doc: PlanDocument, wall: number, newLength: number): WallEdit {
  const old = doc.room.outline;
  const a = old[wall];
  if (!a) return { ok: false, reason: "No such wall." };
  if (!(newLength >= EPS)) return { ok: false, reason: "A wall needs a length above zero." };
  const b = at(old, wall + 1), c = at(old, wall + 2);
  const u = unit(a, b), v = unit(b, c);
  const change = newLength - length(sub(b, a));
  if (Math.abs(change) < 1e-9) return { ok: true, doc };
  if (Math.abs(cross(u, v)) < 1e-6) {
    // The next wall is in line (a split): only the corner between them slides.
    if (change >= length(sub(c, b)) - EPS) return { ok: false, reason: "That is longer than this wall and the next one together." };
    const list = corners(old);
    at(list, wall + 1).p = { x: b.x + u.x * change, y: b.y + u.y * change };
    return attach(doc, list, (w) => w, new Map());
  }
  // Moving the next wall along its own inward normal by -change * (u . inward) lengthens this one by `change`.
  const inward = { x: -v.y, y: v.x };
  return moveWall(doc, (wall + 1) % old.length, change * (u.x * inward.x + u.y * inward.y));
}

/** Cuts a wall in two at `distance` from its start, so that each part can then be moved on its own. */
export function splitWall(doc: PlanDocument, wall: number, distance: number): WallEdit {
  const old = doc.room.outline;
  const a = old[wall];
  if (!a) return { ok: false, reason: "No such wall." };
  const b = at(old, wall + 1);
  const total = length(sub(b, a)), u = unit(a, b);
  if (!(distance >= EPS && distance <= total - EPS)) return { ok: false, reason: "The cut has to be inside the wall." };
  const fixtures = [...(doc.room.doors ?? []), ...(doc.room.windows ?? [])];
  if (fixtures.some((f) => f.wall === wall && Math.abs(f.offset - distance) < f.width / 2 - EPS)) {
    return { ok: false, reason: "That cut would go through a door or window. Split somewhere else, or move it first." };
  }
  const list = corners(old);
  const key = old.length;
  list.splice(wall + 1, 0, { p: { x: a.x + u.x * distance, y: a.y + u.y * distance }, key });
  const cut = { x: a.x + u.x * distance, y: a.y + u.y * distance };
  // Things on the cut wall go to whichever part holds their centre.
  return attach(doc, list, (w, centre) => (w === wall && (centre.x - cut.x) * u.x + (centre.y - cut.y) * u.y > 0 ? key : w), new Map());
}

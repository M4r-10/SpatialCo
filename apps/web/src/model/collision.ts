import { openAngleBlockedBy, penetrationDepth, rectCorners, rectInsidePolygon, resolvePoses } from "@spatialco/engine";
import type { Obstacle, Vec2 } from "@spatialco/engine";
import type { PlanDocument } from "./document";

/** Obstacles may touch things but not overlap them. Tighter than the engine's 2 mm so that "flush" looks flush. */
export const CONTACT_MM = 0.5;
/** A door that can't open past this is blocked (the engine's error threshold). Wider than this is only a warning. */
const DOOR_ERROR_DEG = 15;

export const isRaised = (o: Obstacle): boolean => o.z0 > CONTACT_MM;
export const footprintOf = (o: Obstacle): Vec2[] => rectCorners(o.rect, o.pos, o.rotDeg);

const heightsMeet = (a0: number, a1: number, b0: number, b1: number): boolean => Math.min(a1, b1) - Math.max(a0, b0) > CONTACT_MM;

/**
 * Everything obstacle `o` would overlap if it were in the plan as given, as `key -> what to tell the user`.
 * Heights count: a thing mounted above a radiator does not overlap it.
 */
export function overlaps(doc: PlanDocument, o: Obstacle): Map<string, string> {
  const found = new Map<string, string>();
  const shape = footprintOf(o);
  const { room } = doc;
  if (!rectInsidePolygon(shape, room.outline, CONTACT_MM)) found.set("wall", "It would go through a wall.");
  for (const other of room.obstacles) {
    if (other.id === o.id || !heightsMeet(o.z0, o.z1, other.z0, other.z1)) continue;
    if (penetrationDepth(shape, footprintOf(other)) > CONTACT_MM) found.set(`obstacle:${other.id}`, "It would overlap another obstacle.");
  }
  const poses = resolvePoses(Object.values(doc.items), new Map(Object.entries(doc.specs)), room);
  for (const item of Object.values(doc.items)) {
    const pose = poses.get(item.id), spec = doc.specs[item.specId];
    if (!pose?.ok || !spec || spec.walkable) continue;
    const hit = spec.solids.some((s) =>
      heightsMeet(o.z0, o.z1, pose.z + s.z0, pose.z + s.z1) && penetrationDepth(shape, rectCorners(s.rect, pose.pos, pose.rotDeg)) > CONTACT_MM);
    if (hit) found.set(`item:${item.id}`, `It would overlap the ${item.id}.`);
  }
  for (const door of room.doors ?? []) {
    if (!heightsMeet(o.z0, o.z1, 0, door.height)) continue;
    if (openAngleBlockedBy(door, room.outline, shape) < DOOR_ERROR_DEG) found.set(`door:${door.id}`, "It would stop the door from opening.");
  }
  return found;
}

/** Why `next` can't replace the obstacle with the same id (or be added), or null. Only NEW overlaps count, so something already stuck can still be moved out. */
export function refusal(doc: PlanDocument, next: Obstacle): string | null {
  const current = doc.room.obstacles.find((o) => o.id === next.id);
  const before = current ? overlaps(doc, current) : new Map<string, string>();
  for (const [key, why] of overlaps(doc, next)) if (!before.has(key)) return why;
  return null;
}

/**
 * Moves an obstacle from where it is toward `target`, stopping where it would first overlap something and sliding along
 * whatever it hit. It travels in small steps so that it can't jump through anything, then closes the last gap so that
 * contact is flush.
 */
export function slide(doc: PlanDocument, o: Obstacle, target: Vec2, step = 25.4 / 4): Vec2 {
  const stuck = new Set(overlaps(doc, o).keys());
  // Something that already overlaps is free to move, as long as it doesn't start overlapping anything else.
  const free = (p: Vec2): boolean => [...overlaps(doc, { ...o, pos: p }).keys()].every((k) => stuck.has(k));
  const count = Math.max(1, Math.ceil(Math.max(Math.abs(target.x - o.pos.x), Math.abs(target.y - o.pos.y)) / step));
  const sx = (target.x - o.pos.x) / count, sy = (target.y - o.pos.y) / count;
  let at = { ...o.pos };
  /** The farthest free point from `at` toward `to`, to within a twentieth of a millimetre. */
  const closeIn = (to: Vec2): Vec2 => {
    let lo = 0, hi = 1;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (free({ x: at.x + (to.x - at.x) * mid, y: at.y + (to.y - at.y) * mid })) lo = mid; else hi = mid;
    }
    return { x: at.x + (to.x - at.x) * lo, y: at.y + (to.y - at.y) * lo };
  };
  let blockedX = sx === 0, blockedY = sy === 0;
  for (let i = 1; i <= count && !(blockedX && blockedY); i++) {
    // Aim at this step's point on each axis that is still free; the other axis keeps sliding.
    const wantX = o.pos.x + sx * i, wantY = o.pos.y + sy * i;
    if (!blockedX) {
      const to = { x: wantX, y: at.y };
      if (free(to)) at = to; else { at = closeIn(to); blockedX = true; }
    }
    if (!blockedY) {
      const to = { x: at.x, y: wantY };
      if (free(to)) at = to; else { at = closeIn(to); blockedY = true; }
    }
    // Having slid past the thing that stopped one axis, that axis may be free again.
    if (blockedX && sx !== 0 && !blockedY && free({ x: at.x + Math.sign(sx) * step, y: at.y })) blockedX = false;
    if (blockedY && sy !== 0 && !blockedX && free({ x: at.x, y: at.y + Math.sign(sy) * step })) blockedY = false;
  }
  return at;
}

/** The free position nearest the middle of the room, searched in rings of 6 inches, or null if there is no room for it. */
export function freeSpot(doc: PlanDocument, o: Obstacle): Vec2 | null {
  const xs = doc.room.outline.map((p) => p.x), ys = doc.room.outline.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const centre = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  const spacing = 152.4;
  const points: Vec2[] = [];
  for (let x = x0 + o.rect.w / 2; x <= x1; x += spacing) for (let y = y0 + o.rect.d / 2; y <= y1; y += spacing) points.push({ x, y });
  points.push(centre);
  const far = (p: Vec2) => Math.hypot(p.x - centre.x, p.y - centre.y);
  points.sort((a, b) => far(a) - far(b));
  // Stay out of every door's sweep too, so a new thing never arrives already causing a warning.
  const clearOfDoors = (p: Vec2) => (doc.room.doors ?? []).every((d) => openAngleBlockedBy(d, doc.room.outline, footprintOf({ ...o, pos: p })) >= 90);
  return points.find((p) => clearOfDoors(p) && overlaps(doc, { ...o, pos: p }).size === 0) ?? null;
}

import { doorSwing, leafRadius, onWall, rectCorners, resolvePoses, wallFrame } from "@spatialco/engine";
import type { Door, RoomGeometry, Vec2, Window } from "@spatialco/engine";
import type { PlanDocument } from "../model/document";

/** What to draw, in room millimetres. Kept apart from the SVG so it can be tested without a browser. */

export interface DoorSymbol {
  /** The gap in the wall. */
  opening: [Vec2, Vec2];
  /** The area the door sweeps, from the same function the fit checks use. Null for a door that opens outward. */
  swing: Vec2[] | null;
  /** The slab drawn open at 90 degrees: hinge to free edge. Null for an outward door. */
  leaf: [Vec2, Vec2] | null;
}

export function doorSymbol(door: Door, outline: readonly Vec2[]): DoorSymbol | null {
  const f = wallFrame(outline, door.wall);
  if (!f) return null;
  const opening: [Vec2, Vec2] = [onWall(f, door.offset - door.width / 2), onWall(f, door.offset + door.width / 2)];
  const swing = doorSwing(door, outline);
  if (!swing) return { opening, swing: null, leaf: null };
  const hinge = swing[0]!;
  const r = leafRadius(door);
  return { opening, swing, leaf: [hinge, { x: hinge.x + f.n.x * r, y: hinge.y + f.n.y * r }] };
}

export function windowSegment(w: Window, outline: readonly Vec2[]): [Vec2, Vec2] | null {
  const f = wallFrame(outline, w.wall);
  return f ? [onWall(f, w.offset - w.width / 2), onWall(f, w.offset + w.width / 2)] : null;
}

export interface ItemShape { id: string; name: string; corners: Vec2[]; centre: Vec2; /** Height of its base: higher things are drawn later. */ z: number }

/** One outline per item: the box around all its solids. Items without a valid support are not drawn (they have no place). */
export function itemShapes(doc: PlanDocument): ItemShape[] {
  const items = Object.values(doc.items);
  const poses = resolvePoses(items, new Map(Object.entries(doc.specs)), doc.room);
  return items.flatMap((item): ItemShape[] => {
    const pose = poses.get(item.id), spec = doc.specs[item.specId];
    if (!pose?.ok || !spec || spec.solids.length === 0) return [];
    const x0 = Math.min(...spec.solids.map((s) => s.rect.cx - s.rect.w / 2)), x1 = Math.max(...spec.solids.map((s) => s.rect.cx + s.rect.w / 2));
    const y0 = Math.min(...spec.solids.map((s) => s.rect.cy - s.rect.d / 2)), y1 = Math.max(...spec.solids.map((s) => s.rect.cy + s.rect.d / 2));
    const corners = rectCorners({ cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, d: y1 - y0 }, pose.pos, pose.rotDeg);
    return [{ id: item.id, name: item.id, corners, centre: pose.pos, z: pose.z }];
  }).sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
}

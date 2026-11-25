import { insetPolygon, rectCorners, transformPoly } from "./geometry";
import { resolvePoses } from "./poses";
import type { Pose } from "./poses";
import type { Basis, Category, ItemId, ItemSpec, Placement, RoomGeometry, Vec2 } from "./types";

/** Axis-aligned bounding box, used only to skip pairs that cannot overlap before the exact test. */
export interface Box { x0: number; x1: number; y0: number; y1: number }

export function boxOf(poly: readonly Vec2[]): Box {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of poly) {
    if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
  }
  return { x0, x1, y0, y1 };
}

/**
 * Can two shapes overlap by at least `eps`? If their penetration depth is at least eps, they overlap by at
 * least eps along every axis (the depth is the smallest separating move), so this never rejects a real hit.
 */
export const boxesHit = (a: Box, b: Box, eps: number): boolean =>
  a.x1 - b.x0 >= eps && b.x1 - a.x0 >= eps && a.y1 - b.y0 >= eps && b.y1 - a.y0 >= eps;

/** A part of an item (a solid or a zone) placed in the room. */
export interface WorldPart {
  owner: string;
  /** `solid:<id>` or `zone:<id>`, matching the part lists of the item's spec. */
  partKey: string;
  basis: Basis;
  bb: Box;
}

/** A solid placed in the room: world-space footprint plus its height range. */
export interface WorldSolid extends WorldPart {
  id: string;
  corners: Vec2[];
  z0: number;
  z1: number;
  walkable: boolean;
  overhead: boolean;
  category: Category;
  /** Hangs on a wall rather than standing on the floor or on another item. */
  onWall: boolean;
}

/** A clearance zone placed in the room. */
export interface WorldZone extends WorldPart {
  id: string;
  poly: Vec2[];
  z0: number;
  z1: number;
  allowed: readonly Category[];
  exclusive: boolean;
  needsWalkwayAccess: boolean;
}

export const worst = (a: Basis, b: Basis): Basis => (a === "unconfirmed" || b === "unconfirmed" ? "unconfirmed" : "confirmed");

export function toWorld(
  placements: Placement[], specs: ReadonlyMap<string, ItemSpec>, poses: ReadonlyMap<string, Pose>,
): WorldSolid[] {
  const out: WorldSolid[] = [];
  for (const p of placements) {
    const spec = specs.get(p.specId)!; // resolvePoses already rejected unknown specs
    const pose = poses.get(p.id);
    if (!pose?.ok) continue; // no valid support: where it is can't be known, so geometry rules skip it
    for (const s of spec.solids) {
      const corners = rectCorners(s.rect, pose.pos, pose.rotDeg);
      out.push({
        owner: p.id, id: s.id, partKey: `solid:${s.id}`, corners, bb: boxOf(corners),
        z0: pose.z + s.z0, z1: pose.z + s.z1,
        // A stacked item's height comes from its support, so it is only as sure as the support's dimensions.
        basis: worst(s.basis, pose.basis),
        walkable: spec.walkable, overhead: !!s.overhead, category: spec.category, onWall: pose.wall !== undefined,
      });
    }
  }
  return out;
}

export function zonesToWorld(
  placements: Placement[], specs: ReadonlyMap<string, ItemSpec>, poses: ReadonlyMap<string, Pose>,
): WorldZone[] {
  const out: WorldZone[] = [];
  for (const p of placements) {
    const pose = poses.get(p.id);
    if (!pose?.ok) continue;
    for (const z of specs.get(p.specId)!.zones ?? []) {
      const poly = transformPoly(z.poly, pose.pos, pose.rotDeg);
      out.push({
        owner: p.id, id: z.id, partKey: `zone:${z.id}`, poly, bb: boxOf(poly),
        z0: pose.z + z.z0, z1: pose.z + z.z1, allowed: z.allowedOccupants, exclusive: z.exclusive,
        needsWalkwayAccess: z.needsWalkwayAccess, basis: worst(z.basis, pose.basis),
      });
    }
  }
  return out;
}


/** Everything the rules (and the measuring functions) need, derived once from a layout. */
export interface World {
  /** `estimated` room geometry taints every result, because "fits" is only as good as the walls. */
  roomBasis: Basis;
  poses: Map<ItemId, Pose>;
  /** Solids of every placed item that can collide (rugs excluded). */
  solids: WorldSolid[];
  zones: WorldZone[];
  obstacles: { ob: RoomGeometry["obstacles"][number]; poly: Vec2[]; bb: Box }[];
  /** The outline for things standing on the floor: the walls moved in by the baseboards. */
  floorOutline: Vec2[];
}

export function buildWorld(
  room: RoomGeometry, placements: Placement[], specs: ReadonlyMap<string, ItemSpec>, eps: number,
): World {
  const poses = resolvePoses(placements, specs, room, eps);
  return {
    roomBasis: room.basis === "estimated" ? "unconfirmed" : "confirmed",
    poses,
    solids: toWorld(placements, specs, poses).filter((s) => !s.walkable),
    zones: zonesToWorld(placements, specs, poses),
    obstacles: room.obstacles.map((ob) => {
      const poly = rectCorners(ob.rect, ob.pos, ob.rotDeg);
      return { ob, poly, bb: boxOf(poly) };
    }),
    floorOutline: room.baseboard ? insetPolygon(room.outline, room.baseboard) : room.outline,
  };
}

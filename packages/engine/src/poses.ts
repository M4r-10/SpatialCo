import { rectCorners } from "./geometry";
import { onWall, wallFrame } from "./openings";
import type { Basis, ItemId, ItemSpec, Placement, RoomGeometry, UnsupportedReason, Vec2 } from "./types";

const worst = (a: Basis, b: Basis): Basis => (a === "unconfirmed" || b === "unconfirmed" ? "unconfirmed" : "confirmed");

/** An item whose world pose is known. */
export interface ResolvedPose {
  ok: true;
  pos: Vec2;
  rotDeg: number;
  /** Height of the item's base above the floor. */
  z: number;
  /**
   * `unconfirmed` if the pose depends on a guess: a stacked item's height comes from its support's
   * surface, which is only as trustworthy as the support's dimensions (and so on down the chain).
   */
  basis: Basis;
  /** Set for wall-mounted items. */
  wall?: { index: number; offset: number; halfW: number; len: number };
  /** The pose is known but the item's centre is past the edge of its surface. */
  offSurface?: { supportId: ItemId };
}

/** An item with no valid support, so no world pose. Geometry rules skip it. */
export interface UnresolvedPose {
  ok: false;
  reason: UnsupportedReason;
  cause: string;
}

export type Pose = ResolvedPose | UnresolvedPose;

const localToWorld = (local: Vec2, pos: Vec2, rotDeg: number): Vec2 =>
  rectCorners({ cx: local.x, cy: local.y, w: 0, d: 0 }, pos, rotDeg)[0]!;

/**
 * Turns every placement's stored pose into a world pose.
 *
 * Stacked items are stored in their support's frame, so the world pose is
 * derived by walking down the support chain. The walk is iterative with a
 * visited set, so a cycle (two roommates concurrently stacking A on B and B
 * on A) terminates and flags every member instead of looping. Missing
 * supports and everything resting on them are returned as unresolved. The
 * result does not depend on the order of `placements`.
 */
export function resolvePoses(
  placements: readonly Placement[],
  specs: ReadonlyMap<string, ItemSpec>,
  room: RoomGeometry,
  eps = 2,
): Map<ItemId, Pose> {
  const byId = new Map(placements.map((p) => [p.id, p]));
  const memo = new Map<ItemId, Pose>();
  const specOf = (p: Placement): ItemSpec => {
    const s = specs.get(p.specId);
    if (!s) throw new Error(`Placement "${p.id}" refers to unknown spec "${p.specId}"`);
    return s;
  };

  const resolveOne = (p: Placement, parent: Pose | undefined): Pose => {
    const base = p.base ?? { kind: "floor" as const };
    switch (base.kind) {
      case "floor":
        return { ok: true, pos: p.pos, rotDeg: p.rotDeg, z: 0, basis: "confirmed" };

      case "wall": {
        const cause = `wall:${base.wall}`;
        const frame = wallFrame(room.outline, base.wall);
        if (!frame) return { ok: false, reason: "missing-wall", cause };
        const { n: nrm, len } = frame;
        const spec = specOf(p);
        const depth = spec.params.d?.value;
        if (depth === undefined) throw new Error(`Wall-mounted spec "${spec.specId}" needs a "d" (depth) param`);
        const halfW = Math.max(...spec.solids.map((s) => Math.abs(s.rect.cx) + s.rect.w / 2));
        return {
          ok: true,
          // Back flush with the wall; the front (local -y) faces along the inward normal.
          pos: onWall(frame, base.offset, depth / 2),
          rotDeg: (Math.atan2(nrm.x, -nrm.y) * 180) / Math.PI,
          z: base.mountZ,
          basis: "confirmed",
          wall: { index: base.wall, offset: base.offset, halfW, len },
        };
      }

      case "on": {
        if (!parent) return { ok: false, reason: "missing-support", cause: base.supportId };
        if (!parent.ok) return { ok: false, reason: "cascade", cause: parent.cause };
        const support = byId.get(base.supportId)!;
        const surface = specOf(support).surfaces?.find((s) => s.id === base.surfaceId);
        if (!surface) return { ok: false, reason: "missing-surface", cause: base.supportId };
        const r = surface.rect;
        const onSurface =
          Math.abs(p.pos.x - r.cx) <= r.w / 2 + eps && Math.abs(p.pos.y - r.cy) <= r.d / 2 + eps;
        return {
          ok: true,
          pos: localToWorld(p.pos, parent.pos, parent.rotDeg),
          rotDeg: parent.rotDeg + p.rotDeg,
          z: parent.z + surface.z,
          basis: worst(parent.basis, surface.basis),
          ...(!onSurface && { offSurface: { supportId: base.supportId } }),
        };
      }
    }
  };

  for (const p of placements) specOf(p); // fail loudly on an unknown spec, whatever the base

  for (const start of placements) {
    if (memo.has(start.id)) continue;
    // Follow the support chain down until it ends, reaches a known item, or repeats.
    const path: Placement[] = [];
    const seen = new Set<ItemId>();
    let cur: Placement | undefined = start;
    while (cur && !memo.has(cur.id)) {
      if (seen.has(cur.id)) {
        const at = cur.id;
        const members = path.splice(path.findIndex((q) => q.id === at));
        const root = members.map((m) => m.id).sort()[0]!; // same answer from any starting point
        for (const m of members) memo.set(m.id, { ok: false, reason: "cycle", cause: root });
        break;
      }
      seen.add(cur.id);
      path.push(cur);
      cur = cur.base?.kind === "on" ? byId.get(cur.base.supportId) : undefined;
    }
    // Resolve from the bottom of the chain up, so each item sees its support's pose.
    for (let i = path.length - 1; i >= 0; i--) {
      const p = path[i]!;
      const parent = p.base?.kind === "on" ? memo.get(p.base.supportId) : undefined;
      memo.set(p.id, resolveOne(p, parent));
    }
  }
  return memo;
}

import { intervalOverlap, penetrationDepth, rectCorners, rectInsidePolygon } from "./geometry";
import { resolvePoses } from "./poses";
import type { Pose } from "./poses";
import type {
  Basis, Issue, ItemSpec, Placement, RoomGeometry, RuleId, ValidateOptions, ValidationResult, Vec2,
} from "./types";

export const DEFAULT_OPTIONS: ValidateOptions = { eps: 2 };

/** A solid placed in the room: world-space footprint plus its height range. */
interface WorldSolid {
  owner: string;
  id: string;
  corners: Vec2[];
  z0: number;
  z1: number;
  basis: Basis;
  walkable: boolean;
  overhead: boolean;
}

function toWorld(
  placements: Placement[], specs: ReadonlyMap<string, ItemSpec>, poses: ReadonlyMap<string, Pose>,
): WorldSolid[] {
  const out: WorldSolid[] = [];
  for (const p of placements) {
    const spec = specs.get(p.specId)!; // resolvePoses already rejected unknown specs
    const pose = poses.get(p.id);
    if (!pose?.ok) continue; // no valid support: where it is can't be known, so geometry rules skip it
    for (const s of spec.solids) {
      out.push({
        owner: p.id, id: s.id, corners: rectCorners(s.rect, pose.pos, pose.rotDeg),
        z0: pose.z + s.z0, z1: pose.z + s.z1, basis: s.basis, walkable: spec.walkable, overhead: !!s.overhead,
      });
    }
  }
  return out;
}

const SEVERITY_RANK = { conflict: 0, warning: 1, info: 2 } as const;
const worst = (a: Basis, b: Basis): Basis => (a === "unconfirmed" || b === "unconfirmed" ? "unconfirmed" : "confirmed");

/**
 * The physical layer: what is overlapping what, and what sticks out of the room.
 * Pure and deterministic. It never moves anything and never blocks a placement.
 */
export function validate(
  room: RoomGeometry,
  placements: Placement[],
  specs: ReadonlyMap<string, ItemSpec>,
  options: Partial<ValidateOptions> = {},
): ValidationResult {
  const { eps } = { ...DEFAULT_OPTIONS, ...options };
  // Estimated room geometry taints every result, because "fits" is only as good as the walls.
  const roomBasis: Basis = room.basis === "estimated" ? "unconfirmed" : "confirmed";
  const poses = resolvePoses(placements, specs, room, eps);
  const solids = toWorld(placements, specs, poses).filter((s) => !s.walkable); // rugs never collide
  const issues = new Map<string, Issue>();

  const add = (issue: Omit<Issue, "id" | "layer" | "severity"> & { items: string[] }): void => {
    const items = [...issue.items].sort();
    const id = `${issue.rule}:${items.join("+")}`;
    const prev = issues.get(id);
    if (prev) { // one issue per rule per pair; keep the worst basis and the first region found
      prev.basis = worst(prev.basis, issue.basis);
      return;
    }
    issues.set(id, { ...issue, items, id, layer: "physical", severity: "conflict" });
  };

  // Item vs item. Decide per solid pair, then keep one issue per item pair.
  //
  // LOW_CLEARANCE vs COLLISION: if one solid belongs to an `overhead` part of
  // the other item (a desk top, a loft platform) and starts below it, the first
  // item is too tall for the gap under it. Everything else that overlaps is a
  // plain collision. COLLISION is the stronger statement, so it wins if the
  // same pair has both.
  interface Found { rule: RuleId; a: WorldSolid; b: WorldSolid; measured?: number; required?: number; key: string }
  const byPair = new Map<string, Found>();
  for (let i = 0; i < solids.length; i++) {
    for (let j = i + 1; j < solids.length; j++) {
      let a = solids[i]!, b = solids[j]!;
      if (a.owner === b.owner) continue; // an item never collides with itself
      if (intervalOverlap(a.z0, a.z1, b.z0, b.z1) < eps) continue;
      if (penetrationDepth(a.corners, b.corners) < eps) continue;

      const aUnderB = !!b.overhead && a.z0 < b.z0 - eps;
      const bUnderA = !!a.overhead && b.z0 < a.z0 - eps;
      let found: Omit<Found, "key">;
      if (aUnderB) found = { rule: "LOW_CLEARANCE", a, b, measured: b.z0, required: a.z1 };
      else if (bUnderA) found = { rule: "LOW_CLEARANCE", a: b, b: a, measured: a.z0, required: b.z1 };
      else {
        // Order the pair by owner id so the reported solid doesn't depend on input order.
        if (a.owner > b.owner || (a.owner === b.owner && a.id > b.id)) [a, b] = [b, a];
        found = { rule: "COLLISION", a, b };
      }
      // Of several overlapping solid pairs for one item pair, keep a canonical one:
      // COLLISION beats LOW_CLEARANCE, then the smallest key. Never "whichever came first".
      const key = `${found.a.owner}:${found.a.id}|${found.b.owner}:${found.b.id}`;
      const pairKey = [a.owner, b.owner].sort().join("+");
      const prev = byPair.get(pairKey);
      const better = !prev || (found.rule === "COLLISION" && prev.rule !== "COLLISION") ||
        (found.rule === prev.rule && key < prev.key);
      if (better) byPair.set(pairKey, { ...found, key });
    }
  }
  for (const [pairKey, f] of byPair) {
    add({
      rule: f.rule, items: pairKey.split("+"), region: f.a.corners,
      ...(f.measured !== undefined && { measured: f.measured }),
      ...(f.required !== undefined && { required: f.required }),
      basis: worst(worst(f.a.basis, f.b.basis), roomBasis),
    });
  }

  // Solids vs room obstacles (radiators, columns).
  for (const ob of room.obstacles) {
    const corners = rectCorners(ob.rect, ob.pos, ob.rotDeg);
    for (const s of solids) {
      if (intervalOverlap(s.z0, s.z1, ob.z0, ob.z1) < eps) continue;
      if (penetrationDepth(s.corners, corners) < eps) continue;
      add({ rule: "COLLISION", items: [s.owner, `obstacle:${ob.id}`], region: s.corners, basis: worst(s.basis, roomBasis) });
    }
  }

  // Room bounds: walls, L-shaped inner corners, and the ceiling.
  for (const s of solids) {
    if (!rectInsidePolygon(s.corners, room.outline, eps)) {
      add({ rule: "OUT_OF_ROOM", items: [s.owner], region: s.corners, basis: worst(s.basis, roomBasis) });
    }
    if (s.z1 > room.ceiling + eps) {
      add({
        rule: "LOW_CLEARANCE", items: [s.owner, "ceiling"], region: s.corners,
        measured: room.ceiling, required: s.z1, basis: worst(s.basis, roomBasis),
      });
    }
  }

  // Support: missing, circular, cascaded from a broken support, or balanced off the edge.
  for (const p of placements) {
    const pose = poses.get(p.id)!;
    if (!pose.ok) {
      add({ rule: "UNSUPPORTED", items: [p.id], reason: pose.reason, cause: pose.cause, basis: "confirmed" });
    } else if (pose.offSurface) {
      const base = p.base as Extract<Placement["base"], { kind: "on" }>;
      const surface = specs.get(placements.find((q) => q.id === base.supportId)!.specId)!.surfaces!
        .find((x) => x.id === base.surfaceId)!;
      add({
        rule: "UNSUPPORTED", items: [p.id], reason: "off-surface", cause: pose.offSurface.supportId,
        basis: worst(surface.basis, roomBasis),
      });
    }
  }

  // Wall-mounted items: must fit along their wall segment and stay clear of doors and windows.
  for (const p of placements) {
    const pose = poses.get(p.id)!;
    if (!pose.ok || !pose.wall) continue;
    const mine = solids.filter((s) => s.owner === p.id);
    if (mine.length === 0) continue;
    const { index, offset, halfW, len } = pose.wall;
    const basis = mine.reduce<Basis>((acc, s) => worst(acc, s.basis), roomBasis);
    const from = offset - halfW, to = offset + halfW;
    if (from < -eps || to > len + eps) {
      add({ rule: "OUT_OF_ROOM", items: [p.id], region: mine[0]!.corners, basis });
    }
    const zLo = Math.min(...mine.map((s) => s.z0)), zHi = Math.max(...mine.map((s) => s.z1));
    const openings = [
      ...(room.doors ?? []).map((o) => ({ ...o, key: `door:${o.id}`, lo: 0, hi: o.height })),
      ...(room.windows ?? []).map((o) => ({ ...o, key: `window:${o.id}`, lo: o.sill, hi: o.top })),
    ];
    for (const o of openings) {
      if (o.wall !== index) continue;
      if (intervalOverlap(from, to, o.offset - o.width / 2, o.offset + o.width / 2) < eps) continue;
      if (intervalOverlap(zLo, zHi, o.lo, o.hi) < eps) continue;
      add({ rule: "WALL_OPENING_CONFLICT", items: [p.id, o.key], region: mine[0]!.corners, basis });
    }
  }

  const sorted = [...issues.values()].sort(
    (x, y) => SEVERITY_RANK[x.severity] - SEVERITY_RANK[y.severity] || (x.rule < y.rule ? -1 : x.rule > y.rule ? 1 : x.id < y.id ? -1 : x.id > y.id ? 1 : 0),
  );
  return { issues: sorted };
}

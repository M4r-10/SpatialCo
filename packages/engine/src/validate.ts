import { intervalOverlap, penetrationDepth, rectCorners, rectInsidePolygon, transformPoly } from "./geometry";
import { doorSwing, wallFrame, windowBand } from "./openings";
import { resolvePoses } from "./poses";
import type { Pose } from "./poses";
import type {
  Basis, Category, ConfigProblem, Issue, ItemSpec, Layer, Placement, RoomGeometry, RuleId, Severity, ValidateOptions, ValidationResult, Vec2,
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
  category: Category;
  /** Hangs on a wall rather than standing on the floor or on another item. */
  onWall: boolean;
}

/** A clearance zone placed in the room. */
interface WorldZone {
  owner: string;
  id: string;
  poly: Vec2[];
  z0: number;
  z1: number;
  allowed: readonly Category[];
  exclusive: boolean;
  basis: Basis;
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
        category: spec.category, onWall: pose.wall !== undefined,
      });
    }
  }
  return out;
}

function zonesToWorld(
  placements: Placement[], specs: ReadonlyMap<string, ItemSpec>, poses: ReadonlyMap<string, Pose>,
): WorldZone[] {
  const out: WorldZone[] = [];
  for (const p of placements) {
    const pose = poses.get(p.id);
    if (!pose?.ok) continue;
    for (const z of specs.get(p.specId)!.zones ?? []) {
      out.push({
        owner: p.id, id: z.id, poly: transformPoly(z.poly, pose.pos, pose.rotDeg),
        z0: pose.z + z.z0, z1: pose.z + z.z1, allowed: z.allowedOccupants, exclusive: z.exclusive, basis: z.basis,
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

  const add = (
    issue: Omit<Issue, "id" | "layer" | "severity"> & { items: string[] },
    kind: { layer: Layer; severity: Severity } = { layer: "physical", severity: "conflict" },
  ): void => {
    const items = [...issue.items].sort();
    // A blocked zone is identified by whose zone it is as well as by the pair: a blocks b's drawers
    // and b blocks a's drawers are two different problems.
    const id = `${issue.rule}:${items.join("+")}${issue.zone ? `:${issue.zone}` : ""}`;
    const prev = issues.get(id);
    if (prev) { // one issue per rule per pair; keep the worst basis and the first region found
      prev.basis = worst(prev.basis, issue.basis);
      return;
    }
    issues.set(id, { ...issue, items, id, ...kind });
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

  // ---- Access layer: can the item be used? Warnings, never blocks. ----
  const zones = zonesToWorld(placements, specs, poses);
  const access = { layer: "access", severity: "warning" } as const;

  // A zone that runs into another item (unless that kind of item is allowed there), a wall,
  // an obstacle, or out of the room.
  for (const z of zones) {
    const zoneKey = `${z.owner}/${z.id}`;
    for (const s of solids) {
      if (s.owner === z.owner || z.allowed.includes(s.category)) continue;
      if (intervalOverlap(z.z0, z.z1, s.z0, s.z1) < eps) continue;
      if (penetrationDepth(z.poly, s.corners) < eps) continue;
      add({ rule: "ACCESS_BLOCKED", items: [z.owner, s.owner], zone: zoneKey, region: z.poly, basis: worst(worst(z.basis, s.basis), roomBasis) }, access);
    }
    for (const ob of room.obstacles) {
      if (intervalOverlap(z.z0, z.z1, ob.z0, ob.z1) < eps) continue;
      if (penetrationDepth(z.poly, rectCorners(ob.rect, ob.pos, ob.rotDeg)) < eps) continue;
      add({ rule: "ACCESS_BLOCKED", items: [z.owner, `obstacle:${ob.id}`], zone: zoneKey, region: z.poly, basis: worst(z.basis, roomBasis) }, access);
    }
    if (!rectInsidePolygon(z.poly, room.outline, eps)) {
      add({ rule: "ACCESS_BLOCKED", items: [z.owner, "wall"], zone: zoneKey, region: z.poly, basis: worst(z.basis, roomBasis) }, access);
    }
  }

  // Two in-use zones of different items can't share space: both items could not be used at once.
  // One issue per item pair; the canonical zone pair (lowest key) supplies the region.
  const conflicts = new Map<string, { a: WorldZone; b: WorldZone; key: string }>();
  for (let i = 0; i < zones.length; i++) {
    for (let j = i + 1; j < zones.length; j++) {
      let a = zones[i]!, b = zones[j]!;
      if (a.owner === b.owner || !a.exclusive || !b.exclusive) continue;
      if (intervalOverlap(a.z0, a.z1, b.z0, b.z1) < eps) continue;
      if (penetrationDepth(a.poly, b.poly) < eps) continue;
      if (a.owner > b.owner || (a.owner === b.owner && a.id > b.id)) [a, b] = [b, a];
      const key = `${a.owner}/${a.id}|${b.owner}/${b.id}`;
      const pair = `${a.owner}+${b.owner}`;
      const prev = conflicts.get(pair);
      if (!prev || key < prev.key) conflicts.set(pair, { a, b, key });
    }
  }
  for (const [pair, c] of conflicts) {
    add({ rule: "CLEARANCE_CONFLICT", items: pair.split("+"), region: c.a.poly, basis: worst(worst(c.a.basis, c.b.basis), roomBasis) }, access);
  }

  // Doors and windows: malformed ones are reported, not silently skipped. The rest are checked below.
  const validOpening = new Set<string>();
  const configIssue = (key: string, config: ConfigProblem) =>
    add({ rule: "ROOM_CONFIG", items: [key], config, basis: "confirmed" }, { layer: "physical", severity: "info" });
  const checkOpening = (key: string, wall: number, offset: number, width: number, sizeOk: boolean): void => {
    const f = wallFrame(room.outline, wall);
    if (!f) return configIssue(key, "missing-wall");
    if (!sizeOk) return configIssue(key, "invalid-size");
    if (offset - width / 2 < -eps || offset + width / 2 > f.len + eps) return configIssue(key, "past-wall-end");
    validOpening.add(key);
  };
  for (const d of room.doors ?? []) checkOpening(`door:${d.id}`, d.wall, d.offset, d.width, d.width > 0 && d.height > 0);
  for (const w of room.windows ?? []) checkOpening(`window:${w.id}`, w.wall, w.offset, w.width, w.width > 0 && w.top > w.sill);

  // DOOR_BLOCKED: anything in the area a door sweeps when it opens 90° into the room, up to the door's height.
  for (const d of room.doors ?? []) {
    if (!validOpening.has(`door:${d.id}`)) continue;
    const swing = doorSwing(d, room.outline);
    if (!swing) continue; // opens outward: nothing in the room to hit
    const key = `door:${d.id}`;
    for (const s of solids) {
      if (intervalOverlap(0, d.height, s.z0, s.z1) < eps) continue;
      if (penetrationDepth(swing, s.corners) < eps) continue;
      add({ rule: "DOOR_BLOCKED", items: [s.owner, key], region: swing, basis: worst(s.basis, roomBasis) }, access);
    }
    for (const ob of room.obstacles) {
      if (intervalOverlap(0, d.height, ob.z0, ob.z1) < eps) continue;
      if (penetrationDepth(swing, rectCorners(ob.rect, ob.pos, ob.rotDeg)) < eps) continue;
      add({ rule: "DOOR_BLOCKED", items: [`obstacle:${ob.id}`, key], region: swing, basis: roomBasis }, access);
    }
  }

  // WINDOW_BLOCKED (advisory): standing furniture in front of a window, at window height.
  // Wall-mounted items are covered by WALL_OPENING_CONFLICT instead.
  for (const w of room.windows ?? []) {
    if (!validOpening.has(`window:${w.id}`)) continue;
    const band = windowBand(w, room.outline)!;
    for (const s of solids) {
      if (s.onWall) continue;
      if (intervalOverlap(w.sill, w.top, s.z0, s.z1) < eps) continue;
      if (penetrationDepth(band, s.corners) < eps) continue;
      add({ rule: "WINDOW_BLOCKED", items: [s.owner, `window:${w.id}`], region: band, basis: worst(s.basis, roomBasis) }, { layer: "access", severity: "info" });
    }
  }

  const sorted = [...issues.values()].sort(
    (x, y) => SEVERITY_RANK[x.severity] - SEVERITY_RANK[y.severity] || (x.rule < y.rule ? -1 : x.rule > y.rule ? 1 : x.id < y.id ? -1 : x.id > y.id ? 1 : 0),
  );
  return { issues: sorted };
}

import { intervalOverlap, penetrationDepth, rectCorners, rectInsidePolygon } from "./geometry";
import { doorSizeOk, doorSwing, entranceSegments, openAngleBlockedBy, openingProblem, windowBand } from "./openings";
import { analyseWalkways, distToConvex } from "./walkway";
import { boxOf, boxesHit, buildWorld, worst } from "./world";
import type { WorldPart, WorldSolid, WorldZone } from "./world";
import type {
  Basis, ConfigProblem, Issue, ItemSpec, ItemStatus, Layer, Placement, RoomGeometry, RuleId, Severity,
  ValidateOptions, ValidationResult, Vec2,
} from "./types";

export const DEFAULT_OPTIONS: ValidateOptions = { eps: 2, walkwayMin: 762, walkHeadroom: 1900, gridMm: 25, walkway: true, doorErrorAngle: 15 };

const SEVERITY_RANK = { conflict: 0, warning: 1, info: 2 } as const;

/** Rules whose issue means every item it names has a physical problem (so is not `usable`). */
const BREAKS_USABLE: ReadonlySet<RuleId> = new Set<RuleId>([
  "COLLISION", "LOW_CLEARANCE", "OUT_OF_ROOM", "UNSUPPORTED", "WALL_OPENING_CONFLICT", "CLEARANCE_CONFLICT",
]);

interface Kind {
  layer: Layer;
  severity: Severity;
  /** Items this issue makes unusable, where that isn't simply every item it names (a blocked zone breaks only its owner). */
  breaks?: readonly string[];
}

/**
 * Checks a room layout. Pure and deterministic, and it never moves anything or blocks a placement.
 *
 * Returns the issues (physical problems first, then access warnings, then notices) and a status for each item:
 * whether it is usable, how much clear height there is under it, and which guessed dimensions mattered.
 */
export function validate(
  room: RoomGeometry,
  placements: Placement[],
  specs: ReadonlyMap<string, ItemSpec>,
  options: Partial<ValidateOptions> = {},
): ValidationResult {
  const { eps, walkwayMin, walkHeadroom, gridMm, walkway, doorErrorAngle } = { ...DEFAULT_OPTIONS, ...options };
  const { roomBasis, poses, solids, zones, obstacles, floorOutline } = buildWorld(room, placements, specs, eps);
  const issues = new Map<string, Issue>();
  /** For each item, the issues that make it unusable. */
  const breaks = new Map<string, Set<string>>();

  const add = (
    issue: Omit<Issue, "id" | "layer" | "severity"> & { items: string[] },
    kind: Kind = { layer: "physical", severity: "conflict" },
  ): void => {
    const items = [...issue.items].sort();
    // A blocked zone is identified by whose zone it is as well as by the pair: a blocks b's drawers
    // and b blocks a's drawers are two different problems.
    const id = `${issue.rule}:${items.join("+")}${issue.zone ? `:${issue.zone}` : ""}`;
    const { breaks: explicit, ...where } = kind;
    for (const who of explicit ?? (BREAKS_USABLE.has(issue.rule) ? items : [])) {
      let set = breaks.get(who);
      if (!set) breaks.set(who, (set = new Set()));
      set.add(id);
    }
    const prev = issues.get(id);
    if (prev) { // one issue per rule per pair; keep the worst basis and the first region found
      prev.basis = worst(prev.basis, issue.basis);
      return;
    }
    issues.set(id, { ...issue, items, id, ...where });
  };

  // ---- Engagement: which parts took part in a comparison where their dimensions decided the outcome. ----
  // A guessed dimension only matters to the user if it was used this way (see REVIEW_DIMENSIONS below).
  const engaged = new Map<string, Set<string>>(); // item -> its part keys
  const exposed = new Set<string>(); // items whose "all clear" rests on at least one guess
  const touch = (owner: string, partKey: string): void => {
    let set = engaged.get(owner);
    if (!set) engaged.set(owner, (set = new Set()));
    set.add(partKey);
  };
  /** `a` was evaluated against `b` (another item's part), or against the room if `b` is omitted. */
  const meet = (a: WorldPart, b?: WorldPart): void => {
    touch(a.owner, a.partKey);
    if (a.basis === "unconfirmed") exposed.add(a.owner);
    if (b) {
      touch(b.owner, b.partKey);
      if (b.basis === "unconfirmed") { exposed.add(b.owner); exposed.add(a.owner); }
      if (a.basis === "unconfirmed") exposed.add(b.owner);
    }
  };
  /** Is height decisive between a part spanning [lo, hi] and solid `s`: do they overlap, or does `s` hang above as an overhead part. */
  const heightMatters = (lo: number, hi: number, s: WorldSolid): boolean =>
    intervalOverlap(lo, hi, s.z0, s.z1) >= eps || (s.overhead && s.z0 >= hi - eps);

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
      if (!boxesHit(a.bb, b.bb, eps)) continue;
      if (penetrationDepth(a.corners, b.corners) < eps) continue;
      // They overlap in plan, so their heights decide: that is when guessed dimensions are used. A solid
      // entirely below another's overhead part (a chair seat under a desk top) is such a case too.
      const zOver = intervalOverlap(a.z0, a.z1, b.z0, b.z1) >= eps;
      if (zOver || (b.overhead && a.z1 <= b.z0 + eps) || (a.overhead && b.z1 <= a.z0 + eps)) meet(a, b);
      if (!zOver) continue;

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
  for (const { ob, poly, bb } of obstacles) {
    for (const s of solids) {
      if (!boxesHit(s.bb, bb, eps)) continue;
      if (penetrationDepth(s.corners, poly) < eps) continue;
      if (heightMatters(ob.z0, ob.z1, s)) meet(s);
      if (intervalOverlap(s.z0, s.z1, ob.z0, ob.z1) < eps) continue;
      add({ rule: "COLLISION", items: [s.owner, `obstacle:${ob.id}`], region: s.corners, basis: worst(s.basis, roomBasis) });
    }
  }

  // Room bounds: walls, L-shaped inner corners, and the ceiling.
  for (const s of solids) {
    // Wall-mounted items hang above the baseboard, so they are judged against the wall itself.
    if (!rectInsidePolygon(s.corners, s.onWall ? room.outline : floorOutline, eps)) {
      meet(s);
      add({ rule: "OUT_OF_ROOM", items: [s.owner], region: s.corners, basis: worst(s.basis, roomBasis) });
    }
    if (s.z1 > room.ceiling + eps) {
      meet(s);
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
      touch(base.supportId, `surface:${surface.id}`);
      if (surface.basis === "unconfirmed") exposed.add(base.supportId);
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
      for (const s of mine) meet(s);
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
      for (const s of mine) meet(s);
      add({ rule: "WALL_OPENING_CONFLICT", items: [p.id, o.key], region: mine[0]!.corners, basis });
    }
  }

  // ---- Access layer: can the item be used? Warnings, never blocks. ----
  const access = { layer: "access", severity: "warning" } as const;
  const accessFor = (owner: string): Kind => ({ ...access, breaks: [owner] });

  // A zone that runs into another item (unless that kind of item is allowed there), a wall,
  // an obstacle, or out of the room.
  for (const z of zones) {
    const zoneKey = `${z.owner}/${z.id}`;
    for (const s of solids) {
      if (s.owner === z.owner) continue;
      if (!boxesHit(z.bb, s.bb, eps)) continue;
      if (penetrationDepth(z.poly, s.corners) < eps) continue;
      if (heightMatters(z.z0, z.z1, s)) meet(z, s); // an allowed occupant is still evaluated, so it used the zone's dimensions
      if (z.allowed.includes(s.category)) continue;
      if (intervalOverlap(z.z0, z.z1, s.z0, s.z1) < eps) continue;
      add({ rule: "ACCESS_BLOCKED", items: [z.owner, s.owner], zone: zoneKey, region: z.poly, basis: worst(worst(z.basis, s.basis), roomBasis) }, accessFor(z.owner));
    }
    for (const { ob, poly, bb } of obstacles) {
      if (!boxesHit(z.bb, bb, eps)) continue;
      if (penetrationDepth(z.poly, poly) < eps) continue;
      if (intervalOverlap(z.z0, z.z1, ob.z0, ob.z1) < eps) continue;
      meet(z);
      add({ rule: "ACCESS_BLOCKED", items: [z.owner, `obstacle:${ob.id}`], zone: zoneKey, region: z.poly, basis: worst(z.basis, roomBasis) }, accessFor(z.owner));
    }
    if (!rectInsidePolygon(z.poly, floorOutline, eps)) {
      meet(z);
      add({ rule: "ACCESS_BLOCKED", items: [z.owner, "wall"], zone: zoneKey, region: z.poly, basis: worst(z.basis, roomBasis) }, accessFor(z.owner));
    }
  }

  // Two in-use zones of different items can't share space: both items could not be used at once.
  // One issue per item pair; the canonical zone pair (lowest key) supplies the region.
  const conflicts = new Map<string, { a: WorldZone; b: WorldZone; key: string }>();
  for (let i = 0; i < zones.length; i++) {
    for (let j = i + 1; j < zones.length; j++) {
      let a = zones[i]!, b = zones[j]!;
      if (a.owner === b.owner || !a.exclusive || !b.exclusive) continue;
      if (!boxesHit(a.bb, b.bb, eps)) continue;
      if (intervalOverlap(a.z0, a.z1, b.z0, b.z1) < eps) continue;
      if (penetrationDepth(a.poly, b.poly) < eps) continue;
      meet(a, b);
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
    const problem = openingProblem(room.outline, wall, offset, width, sizeOk, eps);
    if (problem) return configIssue(key, problem);
    validOpening.add(key);
  };
  for (const d of room.doors ?? []) checkOpening(`door:${d.id}`, d.wall, d.offset, d.width, doorSizeOk(d));
  for (const w of room.windows ?? []) checkOpening(`window:${w.id}`, w.wall, w.offset, w.width, w.width > 0 && w.top > w.sill);

  // DOOR_BLOCKED: anything in the area a door sweeps when it opens 90° into the room, up to the door's height.
  for (const d of room.doors ?? []) {
    if (!validOpening.has(`door:${d.id}`)) continue;
    const swing = doorSwing(d, room.outline);
    if (!swing) continue; // opens outward: nothing in the room to hit
    const swingBox = boxOf(swing), key = `door:${d.id}`;
    // The door's opening angle with each blocker in its swing: the smallest angle any of an item's solids allows.
    // A door that can't open past `doorErrorAngle` is completely blocked (an error); otherwise it is a warning.
    const blockedBy = new Map<string, { angle: number; basis: Basis }>();
    const note = (owner: string, angle: number, basis: Basis): void => {
      const prev = blockedBy.get(owner);
      blockedBy.set(owner, prev ? { angle: Math.min(prev.angle, angle), basis: worst(prev.basis, basis) } : { angle, basis });
    };
    for (const s of solids) {
      if (!boxesHit(swingBox, s.bb, eps)) continue;
      if (penetrationDepth(swing, s.corners) < eps) continue;
      if (heightMatters(0, d.height, s)) meet(s);
      if (intervalOverlap(0, d.height, s.z0, s.z1) < eps) continue;
      note(s.owner, openAngleBlockedBy(d, room.outline, s.corners), worst(s.basis, roomBasis));
    }
    for (const { ob, poly, bb } of obstacles) {
      if (!boxesHit(swingBox, bb, eps)) continue;
      if (intervalOverlap(0, d.height, ob.z0, ob.z1) < eps) continue;
      if (penetrationDepth(swing, poly) < eps) continue;
      note(`obstacle:${ob.id}`, openAngleBlockedBy(d, room.outline, poly), roomBasis);
    }
    for (const [owner, b] of blockedBy) {
      add(
        { rule: "DOOR_BLOCKED", items: [owner, key], region: swing, measured: b.angle, required: 90, unit: "deg", basis: b.basis },
        { layer: "access", severity: b.angle < doorErrorAngle ? "conflict" : "warning" },
      );
    }
  }

  // WINDOW_BLOCKED (advisory): standing furniture in front of a window, at window height.
  // Wall-mounted items are covered by WALL_OPENING_CONFLICT instead.
  for (const w of room.windows ?? []) {
    if (!validOpening.has(`window:${w.id}`)) continue;
    const band = windowBand(w, room.outline)!;
    const bandBox = boxOf(band);
    for (const s of solids) {
      if (s.onWall) continue;
      if (!boxesHit(bandBox, s.bb, eps)) continue;
      if (penetrationDepth(band, s.corners) < eps) continue;
      if (heightMatters(w.sill, w.top, s)) meet(s);
      if (intervalOverlap(w.sill, w.top, s.z0, s.z1) < eps) continue;
      add({ rule: "WINDOW_BLOCKED", items: [s.owner, `window:${w.id}`], region: band, basis: worst(s.basis, roomBasis) }, { layer: "access", severity: "info" });
    }
  }

  // ---- Walkways: can people get from an entrance to every place furniture is used? ----
  // Needs the door list: without it the rule can't run and says nothing; with it but no entrance, the room is misconfigured.
  if (walkway && room.doors) {
    const entrances = entranceSegments(room, eps);
    const needing = zones.filter((z) => z.needsWalkwayAccess);
    if (entrances.length === 0) {
      add({ rule: "ROOM_CONFIG", items: ["room"], config: "no-entrance", basis: "confirmed" }, { layer: "physical", severity: "info" });
    } else if (needing.length > 0) {
      // What blocks walking: floor and stacked solids (not wall-mounted) and obstacles that start below head height.
      const blocking = solids.filter((s) => !s.onWall && s.z0 < walkHeadroom);
      const obstaclePolys = obstacles.filter(({ ob }) => ob.z0 < walkHeadroom).map(({ poly }) => poly);
      const reach = analyseWalkways({
        outline: floorOutline,
        blockers: [...blocking.map((s) => s.corners), ...obstaclePolys],
        entrances, exemptRadius: walkwayMin / 2 + gridMm, cell: gridMm, // leaving the exempt area, a route is still about walkwayMin wide next to the wall: the extra cell keeps that comfortably clear of the threshold
        zones: needing.map((z) => ({ key: `${z.owner}/${z.id}`, poly: z.poly })),
      });
      // A width is only as trustworthy as the things that set it: the zone, the room, and the solids near the pinch.
      // Those solids set the width, so the zone's evaluation used their dimensions.
      const near = (z: WorldZone, centre: Vec2, radius: number, base: Basis): Basis =>
        blocking.reduce((acc, s) => {
          if (distToConvex(centre, s.corners) > radius) return acc;
          meet(z, s);
          return worst(acc, s.basis);
        }, base);
      needing.forEach((z, k) => {
        const a = reach[k]!;
        if (a.width >= walkwayMin - gridMm) return; // one cell of tolerance: no flicker from grid aliasing
        meet(z);
        let region = z.poly, basis = worst(z.basis, roomBasis);
        if (a.at) {
          const half = Math.max(a.width, gridMm) / 2;
          region = [{ x: a.at.x - half, y: a.at.y - half }, { x: a.at.x + half, y: a.at.y - half }, { x: a.at.x + half, y: a.at.y + half }, { x: a.at.x - half, y: a.at.y + half }];
          basis = near(z, a.at, a.width / 2 + 2 * gridMm, basis);
        } else {
          // Not reachable at all: anything near the zone could be what encloses it.
          const c = { x: z.poly.reduce((t, p) => t + p.x, 0) / z.poly.length, y: z.poly.reduce((t, p) => t + p.y, 0) / z.poly.length };
          basis = near(z, c, Math.max(...z.poly.map((p) => Math.hypot(p.x - c.x, p.y - c.y))) + walkwayMin, basis);
        }
        add({ rule: "WALKWAY_NARROW", items: [z.owner], zone: `${z.owner}/${z.id}`, region, measured: a.width, required: walkwayMin, basis }, accessFor(z.owner));
      });
    }
  }

  // ---- Provenance: which guessed dimensions were used? ----
  // A stacked item's results depend on every support under it, so an engaged stacked item uses those supports' surfaces.
  const placementById = new Map(placements.map((p) => [p.id, p]));
  for (const p of placements) {
    if (!engaged.has(p.id)) continue;
    let cur = p;
    for (let guard = 0; cur.base?.kind === "on" && guard < placements.length; guard++) {
      const support = placementById.get(cur.base.supportId);
      if (!support) break;
      const surface = specs.get(support.specId)!.surfaces?.find((x) => x.id === (cur.base as { surfaceId: string }).surfaceId);
      if (surface) {
        touch(support.id, `surface:${surface.id}`);
        if (surface.basis === "unconfirmed") exposed.add(support.id);
      }
      cur = support;
    }
  }
  /** The guessed params an item's engaged parts were built from. */
  const unconfirmedInputs = (p: Placement): string[] => {
    const spec = specs.get(p.specId)!;
    const keys = new Set<string>();
    for (const partKey of engaged.get(p.id) ?? []) {
      const at = partKey.indexOf(":");
      const kind = partKey.slice(0, at), id = partKey.slice(at + 1);
      const parts: readonly { id: string; uses?: string[] }[] = kind === "solid" ? spec.solids : kind === "zone" ? spec.zones ?? [] : spec.surfaces ?? [];
      for (const k of parts.find((x) => x.id === id)?.uses ?? []) if (spec.params[k]?.source === "template-default") keys.add(k);
    }
    return [...keys].sort();
  };
  const inputs = new Map(placements.map((p) => [p.id, unconfirmedInputs(p)]));
  for (const p of placements) {
    const keys = inputs.get(p.id)!;
    if (keys.length > 0) add({ rule: "REVIEW_DIMENSIONS", items: [p.id], params: keys, basis: "confirmed" }, { layer: "physical", severity: "info" });
  }

  // ---- Item status ----
  const status: ItemStatus[] = placements.map((p): ItemStatus => {
    const causes = [...(breaks.get(p.id) ?? [])].map((id) => issues.get(id)!);
    const own = solids.filter((s) => s.owner === p.id && s.overhead);
    const lowest = own.reduce<WorldSolid | undefined>((m, s) => (!m || s.z0 < m.z0 ? s : m), undefined);
    const usable = causes.length === 0;
    return {
      item: p.id,
      ...(lowest && { clearUnder: { value: lowest.z0, basis: lowest.basis } }),
      usable: {
        value: usable,
        // A "no" is certain if any cause is; a "yes" is only as sure as everything it was compared against.
        basis: usable
          ? (roomBasis === "confirmed" && !exposed.has(p.id) && inputs.get(p.id)!.length === 0 ? "confirmed" : "unconfirmed")
          : (causes.some((c) => c.basis === "confirmed") ? "confirmed" : "unconfirmed"),
      },
      unconfirmedInputs: inputs.get(p.id)!,
    };
  }).sort((x, y) => (x.item < y.item ? -1 : x.item > y.item ? 1 : 0));

  const sorted = [...issues.values()].sort(
    (x, y) => SEVERITY_RANK[x.severity] - SEVERITY_RANK[y.severity] || (x.rule < y.rule ? -1 : x.rule > y.rule ? 1 : x.id < y.id ? -1 : x.id > y.id ? 1 : 0),
  );
  return { issues: sorted, status };
}

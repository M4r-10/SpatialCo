import { clipPolygon, intervalOverlap, penetrationDepth, polygonDistance, segmentDistance, transformPoly } from "./geometry";
import { doorSizeOk, doorSwing, entranceSegments, openAngleBlockedBy, openingProblem } from "./openings";
import { DEFAULT_OPTIONS } from "./validate";
import { analyseWalkways } from "./walkway";
import { boxOf, boxesHit, buildWorld } from "./world";
import type { ItemSpec, Placement, RoomGeometry, ValidateOptions, Vec2 } from "./types";

/**
 * Exact numbers for one layout, for showing to the user and for checking against a tape measure. Unlike
 * `validate`, which only reports what is wrong, these report the value even when everything is fine ("31 in
 * here"). All lengths are millimetres, angles are degrees.
 */
export interface Measurer {
  /**
   * Shortest distance between two items' solids that are at the same height (0 if they touch or overlap),
   * or undefined if either is missing, can't be placed, or they never share a height.
   */
  itemGap(a: string, b: string): number | undefined;
  /** Shortest distance from an item to a wall (outline edge `wall`), measured to the wall surface. */
  wallDistance(item: string, wall: number): number | undefined;
  /**
   * The width of the best route from an entrance to `at`: the narrowest point along it. 0 if it can't be
   * reached, Infinity if `at` is beside the entrance (the doorway area is exempt), undefined if there is no
   * entrance. Good to about two grid cells (see `gridMm`).
   */
  walkwayWidth(at: Vec2): { width: number; pinch?: Vec2 } | undefined;
  /** How far a door can open before something stops it: 90 if nothing does, 0 if it can't open at all. */
  doorOpenAngle(doorId: string): number;
  /**
   * How far a drawer (or any front zone) can be pulled out: the distance from the item's front face to the
   * first thing in its path (another item, an obstacle or a wall). The zone must face the item's front.
   */
  drawerFreeDepth(item: string, zoneId?: string): number | undefined;
}

export function createMeasurer(
  room: RoomGeometry,
  placements: Placement[],
  specs: ReadonlyMap<string, ItemSpec>,
  options: Partial<ValidateOptions> = {},
): Measurer {
  const { eps, walkwayMin, walkHeadroom, gridMm } = { ...DEFAULT_OPTIONS, ...options };
  const w = buildWorld(room, placements, specs, eps);
  const placement = new Map(placements.map((p) => [p.id, p]));
  const solidsOf = (item: string) => w.solids.filter((s) => s.owner === item);

  return {
    itemGap(a, b) {
      let best: number | undefined;
      for (const sa of solidsOf(a)) {
        for (const sb of solidsOf(b)) {
          if (intervalOverlap(sa.z0, sa.z1, sb.z0, sb.z1) < eps) continue;
          const d = polygonDistance(sa.corners, sb.corners);
          if (best === undefined || d < best) best = d;
        }
      }
      return best;
    },

    wallDistance(item, wall) {
      const a = room.outline[wall], b = room.outline[(wall + 1) % room.outline.length];
      if (!a || !b) return undefined;
      let best: number | undefined;
      for (const s of solidsOf(item)) {
        for (let i = 0; i < s.corners.length; i++) {
          const d = segmentDistance(s.corners[i]!, s.corners[(i + 1) % s.corners.length]!, a, b);
          if (best === undefined || d < best) best = d;
        }
      }
      return best;
    },

    walkwayWidth(at) {
      const entrances = entranceSegments(room, eps);
      if (entrances.length === 0) return undefined;
      const blockers = [
        ...w.solids.filter((s) => !s.onWall && s.z0 < walkHeadroom).map((s) => s.corners),
        ...w.obstacles.filter(({ ob }) => ob.z0 < walkHeadroom).map(({ poly }) => poly),
      ];
      const half = gridMm / 2;
      const [r] = analyseWalkways({
        outline: w.floorOutline, blockers, entrances, exemptRadius: walkwayMin / 2 + gridMm, cell: gridMm,
        zones: [{ key: "at", poly: [{ x: at.x - half, y: at.y - half }, { x: at.x + half, y: at.y - half }, { x: at.x + half, y: at.y + half }, { x: at.x - half, y: at.y + half }] }],
      });
      return { width: r!.width, ...(r!.at && { pinch: r!.at }) };
    },

    doorOpenAngle(doorId) {
      const d = (room.doors ?? []).find((x) => x.id === doorId);
      if (!d) throw new Error(`Unknown door "${doorId}"`);
      if (openingProblem(room.outline, d.wall, d.offset, d.width, doorSizeOk(d), eps)) return 90; // malformed: reported by validate
      const swing = doorSwing(d, room.outline);
      if (!swing) return 90; // opens outward
      const swingBox = boxOf(swing);
      let best = 90;
      for (const s of w.solids) {
        if (!boxesHit(swingBox, s.bb, eps) || penetrationDepth(swing, s.corners) < eps) continue;
        if (intervalOverlap(0, d.height, s.z0, s.z1) < eps) continue;
        best = Math.min(best, openAngleBlockedBy(d, room.outline, s.corners));
      }
      for (const { ob, poly, bb } of w.obstacles) {
        if (!boxesHit(swingBox, bb, eps) || penetrationDepth(swing, poly) < eps) continue;
        if (intervalOverlap(0, d.height, ob.z0, ob.z1) < eps) continue;
        best = Math.min(best, openAngleBlockedBy(d, room.outline, poly));
      }
      return best;
    },

    drawerFreeDepth(item, zoneId = "drawers") {
      const p = placement.get(item), pose = w.poses.get(item);
      const zone = p && specs.get(p.specId)?.zones?.find((z) => z.id === zoneId);
      if (!p || !pose?.ok || !zone) return undefined;
      // Work in the item's own frame, where "ahead" is -y: the zone is the strip in front of the front face.
      const toLocal = (poly: readonly Vec2[]) =>
        transformPoly(poly.map((q) => ({ x: q.x - pose.pos.x, y: q.y - pose.pos.y })), { x: 0, y: 0 }, -pose.rotDeg);
      const xs = zone.poly.map((q) => q.x), ys = zone.poly.map((q) => q.y);
      const xMin = Math.min(...xs) + eps, xMax = Math.max(...xs) - eps, front = Math.max(...ys);
      const strip: Vec2[] = [{ x: xMin, y: -1e7 }, { x: xMax, y: -1e7 }, { x: xMax, y: front }, { x: xMin, y: front }];
      const zLo = pose.z + zone.z0, zHi = pose.z + zone.z1;
      let best = Infinity;
      const consider = (poly: readonly Vec2[]) => {
        const inside = clipPolygon(toLocal(poly), strip);
        if (inside.length > 0) best = Math.min(best, front - Math.max(...inside.map((q) => q.y)));
      };
      for (const s of w.solids) {
        if (s.owner === item || zone.allowedOccupants.includes(s.category)) continue;
        if (intervalOverlap(zLo, zHi, s.z0, s.z1) >= eps) consider(s.corners);
      }
      for (const { ob, poly } of w.obstacles) if (intervalOverlap(zLo, zHi, ob.z0, ob.z1) >= eps) consider(poly);
      // The walls: edges of the floor outline, clipped to the strip and to the part ahead of the front face.
      const wall = toLocal(w.floorOutline);
      for (let i = 0; i < wall.length; i++) {
        const seg = clipSegmentAhead(wall[i]!, wall[(i + 1) % wall.length]!, xMin, xMax, front);
        if (seg) best = Math.min(best, front - Math.max(seg[0].y, seg[1].y));
      }
      return best;
    },
  };
}

/** The part of segment a-b with x in [xMin, xMax] and y <= yMax (Liang-Barsky), or null if none of it is. */
function clipSegmentAhead(a: Vec2, b: Vec2, xMin: number, xMax: number, yMax: number): [Vec2, Vec2] | null {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  const limit = (p: number, q: number): boolean => { // keep the part where p * t <= q
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  if (!limit(-dx, a.x - xMin) || !limit(dx, xMax - a.x) || !limit(dy, yMax - a.y)) return null;
  return [{ x: a.x + t0 * dx, y: a.y + t0 * dy }, { x: a.x + t1 * dx, y: a.y + t1 * dy }];
}

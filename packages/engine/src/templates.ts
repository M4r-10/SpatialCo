import { rectPoly, sectorPoly } from "./geometry";
import type { Basis, Category, ClearanceZone, ItemSpec, Param, ParamSource, Solid, SupportSurface, ZoneKind } from "./types";

/** How deep each kind of zone is where the item doesn't say (mm), and how high a seated person reaches. */
export const ZONE_DEFAULTS = { seatingDepth: 750, bedAccessDepth: 600, frontAccessDepth: 600, seatedHeadroom: 1300 } as const;

const EXCLUSIVE: Record<ZoneKind, boolean> = {
  drawer: true, "door-swing": true, seating: true, "bed-access": false, "front-access": false,
};

/** Convenience for building params. Anything not given a source is a template default. */
export const confirmed = (value: number): Param => ({ value, source: "user-confirmed" });
export const fromListing = (value: number): Param => ({ value, source: "listing" });
const defaulted = (value: number): Param => ({ value, source: "template-default" });

const isConfirmed = (s: ParamSource): boolean => s !== "template-default";

/**
 * A derived value is only as trustworthy as its least trustworthy input.
 * This is how "unconfirmed" spreads: if a desk's knee height was guessed,
 * every solid built from it is unconfirmed, and so is any warning or pass
 * that depends on those solids.
 */
function basisOf(...params: Param[]): Basis {
  return params.every((p) => isConfirmed(p.source)) ? "confirmed" : "unconfirmed";
}

/** What a part of an item was built from: the keys of its params, and whether any of them is a guess. */
interface Dep {
  basis: Basis;
  uses: string[];
}

export interface Dims {
  w: Param;
  d: Param;
  h: Param;
}

function box(id: string, w: number, d: number, z0: number, z1: number, dep: Dep, cx = 0, cy = 0, overhead = false): Solid {
  return { id, rect: { cx, cy, w, d }, z0, z1, basis: dep.basis, uses: dep.uses, ...(overhead && { overhead }) };
}

type Extra = Record<string, Param>;

const SURFACE_CATEGORIES: ReadonlySet<Category> = new Set<Category>([
  "desk", "dresser", "wardrobe", "fridge", "microwave", "storage", "shelf", "other",
]);

/**
 * Builds an item's collision solids from its confirmed dimensions plus a few
 * category parameters. Solids are what the engine collides; the 3D model you
 * see is a separate thing and never feeds back in here. Under-furniture
 * space is not a special case: it is simply the gap between solids, so a desk
 * is a top slab on two side pedestals, a lofted bed is a platform raised off
 * the floor, and one overlap test handles all of them.
 *
 * Parameters that are not supplied fall back to a template default and are
 * marked `template-default`, i.e. unconfirmed.
 */
export function buildSpec(specId: string, category: Category, dims: Dims, extra: Extra = {}): ItemSpec {
  const { w, d, h } = dims;
  const params: Record<string, Param> = { w, d, h, ...extra };
  const W = w.value, D = d.value, H = h.value;
  let solids: Solid[];
  const zones: ClearanceZone[] = [];
  /** The basis and param keys of a part built from the named params (which must exist by now). */
  const dep = (...keys: string[]): Dep => ({ basis: basisOf(...keys.map((k) => params[k]!)), uses: keys });
  const zone = (
    id: string, kind: ZoneKind, poly: ClearanceZone["poly"], z1: number, from: Dep, allowedOccupants: Category[] = [],
  ): void => {
    zones.push({ id, kind, poly, z0: 0, z1, allowedOccupants, exclusive: EXCLUSIVE[kind], needsWalkwayAccess: true, basis: from.basis, uses: from.uses });
  };
  const front = (depth: number, width: number) => rectPoly({ cx: 0, cy: -D / 2 - depth / 2, w: width, d: depth });

  switch (category) {
    case "desk": {
      // Knee space = the gap between the two side pedestals under the top slab.
      const kneeH = extra.kneeH ?? defaulted(H - 30);
      const kneeW = extra.kneeW ?? defaulted(Math.max(0, W - 400));
      params.kneeH = kneeH;
      params.kneeW = kneeW;
      const b = dep("w", "d", "h", "kneeH", "kneeW");
      const pedW = (W - kneeW.value) / 2;
      solids = [box("top", W, D, kneeH.value, H, dep("w", "d", "h", "kneeH"), 0, 0, true)];
      if (pedW > 0) {
        const off = W / 2 - pedW / 2;
        solids.push(box("pedestal-l", pedW, D, 0, kneeH.value, b, -off), box("pedestal-r", pedW, D, 0, kneeH.value, b, off));
      }
      // Where the person sits: in front of the knee space, up to seated head height.
      if (kneeW.value > 0) zone("seating", "seating", front(ZONE_DEFAULTS.seatingDepth, kneeW.value), ZONE_DEFAULTS.seatedHeadroom, b, ["chair"]);
      break;
    }
    case "chair": {
      // Front faces local -y, so the backrest is the +y strip. The seat sits at
      // seatH; legs are ignored (a documented v1 approximation).
      const seatH = extra.seatH ?? defaulted(460);
      const backD = extra.backD ?? defaulted(100);
      const armTop = extra.armTop ?? defaulted(0); // 0 = no armrests
      Object.assign(params, { seatH, backD, armTop });
      const b = dep("w", "d", "h", "seatH", "backD");
      const seatDepth = D - backD.value;
      solids = [
        box("seat", W, seatDepth, seatH.value - 80, seatH.value, b, 0, -D / 2 + seatDepth / 2),
        box("back", W, backD.value, seatH.value, H, b, 0, D / 2 - backD.value / 2),
      ];
      if (armTop.value > seatH.value) {
        const ab = dep("w", "d", "h", "seatH", "backD", "armTop");
        solids.push(
          box("arm-l", 50, seatDepth, seatH.value, armTop.value, ab, -W / 2 + 25, -D / 2 + seatDepth / 2),
          box("arm-r", 50, seatDepth, seatH.value, armTop.value, ab, W / 2 - 25, -D / 2 + seatDepth / 2),
        );
      }
      break;
    }
    case "bed": {
      // loftClear = 0 is a bed on the floor (a full box). Above 0 it is a
      // platform raised off the floor, which leaves the space under it free.
      const loftClear = extra.loftClear ?? defaulted(0);
      params.loftClear = loftClear;
      const lc = Math.min(loftClear.value, H - 1);
      solids = [box("platform", W, D, lc, H, dep("w", "d", "h", "loftClear"), 0, 0, lc > 0)];
      // You get in from a long side: the front if the bed is wider than deep, otherwise the left.
      const ad = ZONE_DEFAULTS.bedAccessDepth;
      const side = W >= D ? front(ad, W) : rectPoly({ cx: -W / 2 - ad / 2, cy: 0, w: ad, d: D });
      zone("access", "bed-access", side, H, dep("w", "d", "h"));
      break;
    }
    case "dresser": {
      // Drawers pull out of the front. Listings rarely say how far, so this is usually a guess.
      const drawerDepth = extra.drawerDepth ?? defaulted(D * 0.8);
      params.drawerDepth = drawerDepth;
      solids = [box("body", W, D, 0, H, dep("w", "d", "h"))];
      zone("drawers", "drawer", front(drawerDepth.value, W), H, dep("w", "d", "h", "drawerDepth"));
      break;
    }
    case "wardrobe": {
      // Each door swings a quarter circle from its hinge at the front face. Outer doors hinge at the outer edge.
      const doors = extra.doors ?? defaulted(2);
      const doorW = extra.doorW ?? defaulted(W / doors.value);
      params.doors = doors;
      params.doorW = doorW;
      solids = [box("body", W, D, 0, H, dep("w", "d", "h"))];
      const zb = dep("w", "d", "h", "doors", "doorW");
      for (let i = 0; i < doors.value; i++) {
        // Doors tile the front in equal slots; `doorW` is how far each leaf swings. They normally match,
        // but if a listing's leaf is wider than its slot the hinges stay on the wardrobe and the sweeps overlap.
        const slot = W / doors.value;
        const hingeLeft = i < doors.value / 2;
        const hx = hingeLeft ? -W / 2 + i * slot : -W / 2 + (i + 1) * slot;
        const hinge = { x: hx, y: -D / 2 };
        // Left-hinged: closed along +x, opens to -y (angle 0 down to -90). Right-hinged: 180 to 270.
        zone(`door-${i}`, "door-swing", sectorPoly(hinge, doorW.value, hingeLeft ? -90 : 180, hingeLeft ? 0 : 270), H, zb);
      }
      break;
    }
    case "fridge":
    case "storage": {
      solids = [box("body", W, D, 0, H, dep("w", "d", "h"))];
      zone("front", "front-access", front(ZONE_DEFAULTS.frontAccessDepth, W), H, dep("w", "d", "h"));
      break;
    }
    default:
      solids = [box("body", W, D, 0, H, dep("w", "d", "h"))];
  }

  // Things you can put stuff on: the footprint at the item's full height.
  const surfaces: SupportSurface[] = SURFACE_CATEGORIES.has(category)
    ? [{ id: "top", rect: { cx: 0, cy: 0, w: W, d: D }, z: H, basis: dep("w", "d", "h").basis, uses: ["w", "d", "h"] }]
    : [];

  return { specId, category, params, solids, surfaces, zones, walkable: category === "rug" };
}

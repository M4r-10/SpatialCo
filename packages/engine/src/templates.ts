import type { Basis, Category, ItemSpec, Param, ParamSource, Solid, SupportSurface } from "./types";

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

export interface Dims {
  w: Param;
  d: Param;
  h: Param;
}

function box(id: string, w: number, d: number, z0: number, z1: number, basis: Basis, cx = 0, cy = 0, overhead = false): Solid {
  return { id, rect: { cx, cy, w, d }, z0, z1, basis, ...(overhead && { overhead }) };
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

  switch (category) {
    case "desk": {
      // Knee space = the gap between the two side pedestals under the top slab.
      const kneeH = extra.kneeH ?? defaulted(H - 30);
      const kneeW = extra.kneeW ?? defaulted(Math.max(0, W - 400));
      params.kneeH = kneeH;
      params.kneeW = kneeW;
      const b = basisOf(w, d, h, kneeH, kneeW);
      const pedW = (W - kneeW.value) / 2;
      solids = [box("top", W, D, kneeH.value, H, basisOf(w, d, h, kneeH), 0, 0, true)];
      if (pedW > 0) {
        const off = W / 2 - pedW / 2;
        solids.push(box("pedestal-l", pedW, D, 0, kneeH.value, b, -off), box("pedestal-r", pedW, D, 0, kneeH.value, b, off));
      }
      break;
    }
    case "chair": {
      // Front faces local -y, so the backrest is the +y strip. The seat sits at
      // seatH; legs are ignored (a documented v1 approximation).
      const seatH = extra.seatH ?? defaulted(460);
      const backD = extra.backD ?? defaulted(100);
      const armTop = extra.armTop ?? defaulted(0); // 0 = no armrests
      Object.assign(params, { seatH, backD, armTop });
      const b = basisOf(w, d, h, seatH, backD);
      const seatDepth = D - backD.value;
      solids = [
        box("seat", W, seatDepth, seatH.value - 80, seatH.value, b, 0, -D / 2 + seatDepth / 2),
        box("back", W, backD.value, seatH.value, H, b, 0, D / 2 - backD.value / 2),
      ];
      if (armTop.value > seatH.value) {
        const ab = basisOf(w, d, h, seatH, backD, armTop);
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
      solids = [box("platform", W, D, lc, H, basisOf(w, d, h, loftClear), 0, 0, lc > 0)];
      break;
    }
    default:
      solids = [box("body", W, D, 0, H, basisOf(w, d, h))];
  }

  // Things you can put stuff on: the footprint at the item's full height.
  const surfaces: SupportSurface[] = SURFACE_CATEGORIES.has(category)
    ? [{ id: "top", rect: { cx: 0, cy: 0, w: W, d: D }, z: H, basis: basisOf(w, d, h) }]
    : [];

  return { specId, category, params, solids, surfaces, walkable: category === "rug" };
}

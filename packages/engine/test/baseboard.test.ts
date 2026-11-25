import { describe, expect, it } from "vitest";
import { buildSpec, confirmed, createMeasurer, fromListing, validate } from "../src";
import type { Category, Door, ItemSpec, Placement, RoomGeometry, Vec2 } from "../src";

const outline = (): Vec2[] => [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
const room = (baseboard?: number, over: Partial<RoomGeometry> = {}): RoomGeometry => ({
  outline: outline(), ceiling: 2600, basis: "user-confirmed", obstacles: [], ...(baseboard !== undefined && { baseboard }), ...over,
});
const spec = (id: string, cat: Category, w: number, d: number, h: number, extra = {}): ItemSpec =>
  buildSpec(id, cat, { w: fromListing(w), d: fromListing(d), h: fromListing(h) }, extra);
const put = (id: string, x: number, y: number, rotDeg = 0): Placement => ({ id, specId: id, pos: { x, y }, rotDeg });
const specsOf = (...s: ItemSpec[]) => new Map(s.map((x) => [x.specId, x]));
const ids = (r: ReturnType<typeof validate>) => r.issues.filter((i) => i.rule !== "REVIEW_DIMENSIONS").map((i) => i.id);

describe("baseboards: floor items stop at the baseboard, not the wall", () => {
  const box = spec("box", "other", 1000, 1000, 500);

  it("an item flush against the baseboard is fine; one pushed into it by more than the tolerance is out of the room", () => {
    // Baseboard 10 mm: the usable floor starts at x = 10.
    expect(ids(validate(room(10), [put("box", 510, 2000)], specsOf(box)))).toEqual([]); // left edge at 10
    expect(ids(validate(room(10), [put("box", 508, 2000)], specsOf(box)))).toEqual([]); // 2 mm in: within tolerance
    expect(ids(validate(room(10), [put("box", 507, 2000)], specsOf(box)))).toEqual(["OUT_OF_ROOM:box"]); // 3 mm in
    // The same position is perfectly fine against a bare wall.
    expect(ids(validate(room(), [put("box", 507, 2000)], specsOf(box)))).toEqual([]);
  });

  it("applies on every side", () => {
    for (const [x, y] of [[3490, 2000], [2000, 3490], [2000, 510], [510, 2000]] as const) {
      // 500 + 10 from the near wall on the sides that matter: the far sides are 10 mm too far (allowed) or exactly flush.
      expect(ids(validate(room(10), [put("box", x, y)], specsOf(box)))).toEqual([]);
    }
    expect(ids(validate(room(10), [put("box", 3495, 2000)], specsOf(box)))).toEqual(["OUT_OF_ROOM:box"]); // right edge at 3995 > 3990
    expect(ids(validate(room(10), [put("box", 2000, 3495)], specsOf(box)))).toEqual(["OUT_OF_ROOM:box"]);
    expect(ids(validate(room(10), [put("box", 2000, 507)], specsOf(box)))).toEqual(["OUT_OF_ROOM:box"]);
  });

  it("an L-shaped room's reflex corner moves into the free space too", () => {
    const L: Vec2[] = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 2000 }, { x: 2000, y: 2000 }, { x: 2000, y: 4000 }, { x: 0, y: 4000 }];
    const small = spec("s", "other", 200, 200, 500);
    // Flush against both walls at the notch (corner at 2000, 2000): the item sits at x <= 1990, y <= 1990 around it.
    const flush = validate(room(10, { outline: L }), [put("s", 1890, 1890)], specsOf(small)); // top-right corner at (1990, 1990)
    expect(ids(flush)).toEqual([]);
    expect(ids(validate(room(10, { outline: L }), [put("s", 1900, 1900)], specsOf(small)))).toEqual(["OUT_OF_ROOM:s"]);
  });

  it("wall-mounted items hang above the baseboard and stay against the wall itself", () => {
    const shelf = spec("shelf", "shelf", 1000, 250, 30);
    const hung: Placement = { id: "shelf", specId: "shelf", pos: { x: 0, y: 0 }, rotDeg: 0, base: { kind: "wall", wall: 0, offset: 2000, mountZ: 1000 } };
    expect(ids(validate(room(10), [hung], specsOf(shelf)))).toEqual([]);
  });

  it("a use zone must stay inside the baseboard too (drawers can't pull out through it)", () => {
    const dresser = spec("dresser", "dresser", 1000, 500, 900, { drawerDepth: confirmed(400) });
    // Facing the wall at y = 0: front face at f, drawers reach back to f - 400. Baseboard 10 means f >= 410.
    expect(ids(validate(room(10), [put("dresser", 2000, 410 + 250)], specsOf(dresser)))).toEqual([]);
    expect(ids(validate(room(10), [put("dresser", 2000, 405 + 250)], specsOf(dresser)))).toEqual(["ACCESS_BLOCKED:dresser+wall:dresser/drawers"]);
    expect(ids(validate(room(), [put("dresser", 2000, 405 + 250)], specsOf(dresser)))).toEqual([]);
  });

  it("a thick baseboard does not seal the entrance: a reachable drawer zone stays reachable", () => {
    // 60 mm baseboards, wider than the strip of cells next to the door that seeds the walkway search.
    const dresser = spec("dresser", "dresser", 1000, 500, 900, { drawerDepth: confirmed(400) });
    const door: Door = { id: "E", wall: 0, offset: 2000, width: 900, height: 2000, hinge: "left", swing: "out", entrance: true };
    for (const bb of [0, 9.525, 20, 60]) {
      const r = validate(room(bb, { doors: [door] }), [put("dresser", 2000, 3000)], specsOf(dresser));
      expect(ids(r)).toEqual([]);
    }
  });

  it("narrows a walkway along a wall: a gap that is wide enough against the wall surface is too narrow against the baseboard", () => {
    // A box leaves a 790 mm gap to the right wall surface. With 60 mm baseboards the floor you can stand on is 730 wide.
    const dresser = spec("dresser", "dresser", 1000, 500, 900, { drawerDepth: confirmed(400) });
    const wallBox = spec("bl", "other", 3150, 400, 1000);
    const door: Door = { id: "E", wall: 0, offset: 2000, width: 900, height: 2000, hinge: "left", swing: "out", entrance: true };
    const narrow = (bb: number) => validate(room(bb, { doors: [door] }), [put("dresser", 2000, 3000), put("bl", 60 + 1575, 1700)], specsOf(dresser, wallBox), { gridMm: 10 })
      .issues.filter((i) => i.rule === "WALKWAY_NARROW");
    expect(narrow(0)).toHaveLength(0);
    expect(narrow(60)).toHaveLength(1);
  });

  it("is a no-op at 0 and when absent", () => {
    const b = spec("b", "other", 1000, 1000, 500);
    for (const r of [room(), room(0)]) expect(ids(validate(r, [put("b", 500, 2000)], specsOf(b)))).toEqual([]);
  });
});

describe("baseboards in walkways and measuring", () => {
  const door: Door = { id: "E", wall: 0, offset: 2000, width: 900, height: 2000, hinge: "left", swing: "out", entrance: true };

  it("a passage along a wall is narrower by the baseboard (the floor you can stand on ends at it)", () => {
    // A box leaves a gap against the right wall (x 3200..4000); a target in the area behind it.
    const wallBox = spec("bl", "other", 3200, 400, 1000);
    const at = (bb?: number) => createMeasurer(room(bb, { doors: [door] }), [put("bl", 1600, 1700)], specsOf(wallBox), { gridMm: 10 }).walkwayWidth({ x: 3600, y: 2500 })!;
    expect(at().width).toBeCloseTo(800, -1); // 800 wide, +-10
    expect(at(20).width).toBeLessThan(at().width);
    expect(at(20).width).toBeCloseTo(780, -1);
  });

  it("wallDistance is to the wall surface, so an item flush against the baseboard is the baseboard's thickness away", () => {
    const b = spec("b", "other", 1000, 1000, 500);
    const m = createMeasurer(room(9.525), [put("b", 500 + 9.525, 2000)], specsOf(b));
    expect(m.wallDistance("b", 3)).toBeCloseTo(9.525, 6); // wall 3 is the left wall
  });
});

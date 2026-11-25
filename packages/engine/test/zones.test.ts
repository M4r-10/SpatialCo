import { describe, expect, it } from "vitest";
import { buildSpec, confirmed, fromListing, penetrationDepth, validate } from "../src";
import type { Category, ItemSpec, Obstacle, Placement, RoomGeometry, Vec2 } from "../src";

const rect4k = (): Vec2[] => [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
const L: Vec2[] = [
  { x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 2000 }, { x: 2000, y: 2000 }, { x: 2000, y: 4000 }, { x: 0, y: 4000 },
];
const room = (over: Partial<RoomGeometry> = {}): RoomGeometry => ({
  outline: rect4k(), ceiling: 2600, basis: "user-confirmed", obstacles: [], ...over,
});
const dims = (w: number, d: number, h: number) => ({ w: fromListing(w), d: fromListing(d), h: fromListing(h) });
const spec = (id: string, cat: Category, w: number, d: number, h: number, extra = {}): ItemSpec =>
  buildSpec(id, cat, dims(w, d, h), extra);
const specsOf = (...s: ItemSpec[]) => new Map(s.map((x) => [x.specId, x]));
/** A placement whose id is also its spec id unless given. Front faces local -y; rot 180 faces +y. */
const put = (id: string, x: number, y: number, rotDeg = 0, specId = id): Placement => ({ id, specId, pos: { x, y }, rotDeg });
// These tests are about zone rules. Guessed defaults (drawer depth, door count) are used here and each gets a
// REVIEW_DIMENSIONS notice, which the 5b tests cover, so the helpers leave those out.
const real = (r: ReturnType<typeof validate>) => r.issues.filter((i) => i.rule !== "REVIEW_DIMENSIONS");
const ids = (r: ReturnType<typeof validate>) => real(r).map((i) => i.id);
const only = (r: ReturnType<typeof validate>, rule: string) => r.issues.filter((i) => i.rule === rule).map((i) => i.id);

// A 1000 x 500 x 900 dresser. Default drawer depth is 80% of 500 = 400.
const dresser = spec("dresser", "dresser", 1000, 500, 900);
// Facing pair: a at y = 1000 faces +y (solid y 750..1250, zone 1250..1650).
// b faces -y, so its front is at y = f and its centre at f + 250.
const facing = (frontB: number, dr = dresser, dr2 = dresser) => {
  const r = room();
  return validate(r, [put("a", 2000, 1000, 180, dr.specId), put("b", 2000, frontB + 250, 0, dr2.specId)], new Map([[dr.specId, dr], [dr2.specId, dr2]]));
};

describe("CLEARANCE_CONFLICT (spec 27-30)", () => {
  it("27: two dressers facing each other with overlapping drawer zones conflict, with no collision or blocked access", () => {
    const r = facing(1850); // fronts 600 apart, zones 400 + 400 overlap by 200, bodies far apart
    expect(ids(r)).toEqual(["CLEARANCE_CONFLICT:a+b"]);
    expect(r.issues[0]).toMatchObject({ layer: "access", severity: "warning" });
  });

  it("28: moved apart until the zones just touch, or overlap by less than the tolerance, there is no issue", () => {
    expect(ids(facing(2050))).toEqual([]); // 800 apart: zones touch exactly
    expect(ids(facing(2049))).toEqual([]); // 1 mm overlap
    expect(ids(facing(2047))).toEqual(["CLEARANCE_CONFLICT:a+b"]); // 3 mm overlap
  });

  it("29: a dresser's drawer zone overlapping a desk's seating zone conflicts (both exclusive)", () => {
    const desk = spec("desk", "desk", 1400, 700, 750, { kneeH: confirmed(700), kneeW: confirmed(1000) });
    // Desk front at y = 2200: seating zone y 1450..2200 overlaps the drawer zone 1250..1650 by 200,
    // while the dresser's body (to y = 1250) stays clear of the seating zone.
    const r = validate(room(), [put("dresser", 2000, 1000, 180), put("desk", 2000, 2550, 0)], specsOf(dresser, desk));
    expect(ids(r)).toEqual(["CLEARANCE_CONFLICT:desk+dresser"]);
  });

  it("30: a drawer zone overlapping a bed-access zone is fine (bed access is not exclusive)", () => {
    const bed = spec("bed", "bed", 2000, 1000, 500); // wider than deep: access on the -y front
    // Bed front at y = 2000, access zone 1400..2000 overlaps the drawer zone 1250..1650; bodies stay clear.
    const r = validate(room(), [put("dresser", 2000, 1000, 180), put("bed", 2000, 2500, 0)], specsOf(dresser, bed));
    expect(ids(r)).toEqual([]);
  });

  it("zones of the same item never conflict with each other", () => {
    // A wardrobe's two door sweeps overlap in front of the centre line.
    const w = spec("w", "wardrobe", 1000, 500, 2000);
    expect(ids(validate(room(), [put("w", 2000, 2000, 180)], specsOf(w)))).toEqual([]);
  });

  it("two wardrobes whose door arcs reach each other conflict; one issue per pair even though several arcs overlap", () => {
    const w = spec("w", "wardrobe", 1000, 500, 2000);
    // Facing each other 600 apart; each door swings 500, so the sweeps overlap in the middle.
    const r = validate(room(), [put("w1", 2000, 1000, 180, "w"), put("w2", 2000, 2350, 0, "w")], specsOf(w));
    expect(ids(r)).toEqual(["CLEARANCE_CONFLICT:w1+w2"]);
  });
});

describe("ACCESS_BLOCKED (spec 31-32)", () => {
  const box = (id: string, h = 500) => spec(id, "other", 1000, 1000, h);
  const dr450 = spec("dresser", "dresser", 1000, 500, 900, { drawerDepth: confirmed(450) });

  it("31: drawers facing an item 300 mm away are blocked; 450 deep reaches it, 460 clears it", () => {
    const at = (gap: number) => validate(room(), [put("dresser", 2000, 1000, 180), put("blk", 2000, 1250 + gap + 500, 0)], specsOf(dr450, box("blk")));
    expect(ids(at(300))).toEqual(["ACCESS_BLOCKED:blk+dresser:dresser/drawers"]);
    expect(ids(at(460))).toEqual([]);
    expect(ids(at(449))).toEqual([]); // 1 mm into the zone: below tolerance
    expect(ids(at(447))).toEqual(["ACCESS_BLOCKED:blk+dresser:dresser/drawers"]);
    expect(only(at(300), "COLLISION")).toEqual([]);
  });

  it("31: with a bed, both sides are blocked: the drawers by the bed, and the bed's access by the dresser", () => {
    const bed = spec("bed", "bed", 2000, 1000, 500);
    const r = validate(room(), [put("dresser", 2000, 1000, 180), put("bed", 2000, 1250 + 300 + 500, 0)], specsOf(dr450, bed));
    expect(ids(r).sort()).toEqual(["ACCESS_BLOCKED:bed+dresser:bed/access", "ACCESS_BLOCKED:bed+dresser:dresser/drawers"]);
  });

  it("an item in the zone below the zone's height range does not block it", () => {
    // A zone is 0..900 high for the dresser; a rug-like thing is walkable and ignored, but a 20 mm mat as a normal item blocks.
    const rug = spec("rug", "rug", 1000, 1000, 10);
    expect(ids(validate(room(), [put("dresser", 2000, 1000, 180), put("rug", 2000, 1750)], specsOf(dr450, rug)))).toEqual([]);
  });

  it("an item that sits above the zone's height does not block it", () => {
    // Zone is 0..900 above the dresser's base. A cabinet floating above (wall-mounted at 1000) doesn't block drawers.
    const hung = spec("hung", "shelf", 1000, 300, 400);
    const p: Placement = { id: "hung", specId: "hung", pos: { x: 0, y: 0 }, rotDeg: 0, base: { kind: "wall", wall: 0, offset: 2000, mountZ: 1000 } };
    // Wall 0 is y = 0, far from the dresser at y = 1000, so also make the dresser face the wall, to put the zone under the shelf.
    const d2 = spec("dresser", "dresser", 1000, 500, 900, { drawerDepth: confirmed(450) });
    const flush = validate(room(), [put("dresser", 2000, 450, 0), p], specsOf(d2, hung));
    expect(only(flush, "ACCESS_BLOCKED")).toEqual(["ACCESS_BLOCKED:dresser+wall:dresser/drawers"]); // zone goes through the wall, but not the shelf
  });

  it("32: a wardrobe door arc into a wall is blocked; flush against the wall it just fits", () => {
    const w = spec("w", "wardrobe", 1200, 600, 2000);
    // Facing the wall y = 0: front face at y = f, centre at f + 300. Doors swing 600.
    const at = (f: number) => validate(room(), [put("w", 2000, f + 300, 0)], specsOf(w));
    expect(ids(at(400))).toEqual(["ACCESS_BLOCKED:w+wall:w/door-0", "ACCESS_BLOCKED:w+wall:w/door-1"]);
    expect(ids(at(600))).toEqual([]);
    expect(ids(at(599))).toEqual([]); // 1 mm: tolerance
    expect(ids(at(597))).toHaveLength(2);
  });

  it("a wardrobe's door arc is a quarter circle, not its bounding square", () => {
    const w = spec("w", "wardrobe", 1200, 600, 2000);
    const small = spec("s", "other", 100, 100, 500);
    // Wardrobe at (2000,2000) facing +y (rot 180). Door 0's hinge is at world (2600, 2300) and it sweeps
    // x 2000..2600, y 2300..2900. (2100, 2860) is inside that square but 680 from the hinge: clear of the arc.
    const clear = validate(room(), [put("w", 2000, 2000, 180), put("s", 2100, 2860)], specsOf(w, small));
    expect(ids(clear)).toEqual([]);
    // (2450, 2700) is 427 from the hinge: inside the arc.
    const hit = validate(room(), [put("w", 2000, 2000, 180), put("s", 2450, 2700)], specsOf(w, small));
    expect(ids(hit)).toEqual(["ACCESS_BLOCKED:s+w:w/door-0"]);
  });

  it("a wardrobe's door hinges are at the outer edges: the right door sweeps the right half of the front", () => {
    const w = spec("w", "wardrobe", 1200, 600, 2000);
    const small = spec("s", "other", 100, 100, 500);
    // Wardrobe facing +y at (2000,2000): local x -600 is world x 2600. The left (local) door covers world x 2000..2600,
    // the right door x 1400..2000. A box at world x 1550, 427 from door-1's hinge (1400, 2300), blocks door-1 only.
    const r = validate(room(), [put("w", 2000, 2000, 180), put("s", 1550, 2700)], specsOf(w, small));
    expect(ids(r)).toEqual(["ACCESS_BLOCKED:s+w:w/door-1"]);
  });

  it("a chair in a desk's seating zone is allowed; any other item blocks it", () => {
    const desk = spec("desk", "desk", 1400, 700, 750, { kneeH: confirmed(700), kneeW: confirmed(1000) });
    const chair = spec("chair", "chair", 450, 450, 900, { seatH: confirmed(460), backD: confirmed(60) });
    const stool = spec("stool", "storage", 450, 450, 450);
    // Desk at (2000,2500): front at y = 2150, seating zone y 1400..2150. Chair or stool at (2000, 1800).
    const withChair = validate(room(), [put("desk", 2000, 2500), put("chair", 2000, 1800, 180)], specsOf(desk, chair));
    expect(ids(withChair)).toEqual([]);
    const withStool = validate(room(), [put("desk", 2000, 2500), put("stool", 2000, 1800)], specsOf(desk, stool));
    expect(ids(withStool).filter((i) => i.startsWith("ACCESS_BLOCKED:desk+stool"))).toEqual(["ACCESS_BLOCKED:desk+stool:desk/seating"]);
  });

  it("a desk facing a wall can't be sat at", () => {
    const desk = spec("desk", "desk", 1400, 700, 750, { kneeH: confirmed(700), kneeW: confirmed(1000) });
    expect(ids(validate(room(), [put("desk", 2000, 800)], specsOf(desk)))).toEqual(["ACCESS_BLOCKED:desk+wall:desk/seating"]);
  });

  it("a desk under a loft bed is unusable when the platform is below seated head height, and fine above it", () => {
    const desk = spec("desk", "desk", 1000, 600, 750, { kneeH: confirmed(700), kneeW: confirmed(600) });
    const loft = (clear: number) => spec("loft", "bed", 1000, 2000, 1900, { loftClear: confirmed(clear) });
    // Loft spans x 1500..2500, y 1000..3000; the desk (front y 2300) sits under it with its seating zone y 1550..2300.
    // The loft's own access zone is on its left (x 900..1500), touching the desk's left edge but not overlapping it.
    const at = (clear: number) => validate(room(), [put("loft", 2000, 2000), put("desk", 2000, 2600)], specsOf(desk, loft(clear)));
    expect(ids(at(1200))).toEqual(["ACCESS_BLOCKED:desk+loft:desk/seating"]);
    expect(ids(at(1300))).toEqual([]); // platform exactly at the seated headroom
    expect(ids(at(1500))).toEqual([]);
  });

  it("a room obstacle in a drawer zone blocks it", () => {
    const rad: Obstacle = { id: "rad", pos: { x: 2000, y: 1550 }, rotDeg: 0, rect: { cx: 0, cy: 0, w: 800, d: 100 }, z0: 100, z1: 800 };
    const r = validate(room({ obstacles: [rad] }), [put("dresser", 2000, 1000, 180)], specsOf(dr450));
    expect(ids(r)).toEqual(["ACCESS_BLOCKED:dresser+obstacle:rad:dresser/drawers"]);
  });

  it("a zone that runs into the notch of an L-shaped room is blocked", () => {
    // Dresser at (2600,1750) facing +y: body y 1500..2000, zone y 2000..2450 over x 2100..3100: the notch.
    const into = validate(room({ outline: L }), [put("dresser", 2600, 1750, 180)], specsOf(dr450));
    expect(ids(into)).toEqual(["ACCESS_BLOCKED:dresser+wall:dresser/drawers"]);
    const away = validate(room({ outline: L }), [put("dresser", 2600, 1750, 0)], specsOf(dr450));
    expect(ids(away)).toEqual([]);
  });

  it("a zone is not blocked by the item that owns it, nor by items it merely touches", () => {
    expect(ids(validate(room(), [put("dresser", 2000, 2000)], specsOf(dr450)))).toEqual([]);
    // The dresser's drawer zone ends at y = 1250 + 450 = 1700. A 200 deep item whose face is exactly there only touches it.
    const near = spec("near", "other", 1000, 200, 500);
    const at = (centreY: number) => validate(room(), [put("dresser", 2000, 1000, 180), put("near", 2000, centreY)], specsOf(dr450, near));
    expect(ids(at(1800))).toEqual([]); // touching
    expect(ids(at(1799))).toEqual([]); // 1 mm in
    expect(ids(at(1797))).toEqual(["ACCESS_BLOCKED:dresser+near:dresser/drawers"]); // 3 mm in: the control
  });
});

describe("zones and the item that owns them", () => {
  it("a zone is never blocked by its own item, even if the zone overlaps the item's own solids", () => {
    const odd: ItemSpec = {
      specId: "odd", category: "other", params: {}, walkable: false,
      solids: [{ id: "body", rect: { cx: 0, cy: 0, w: 500, d: 500 }, z0: 0, z1: 500, basis: "confirmed" }],
      zones: [{
        id: "z", kind: "front-access", z0: 0, z1: 500, allowedOccupants: [], exclusive: false, needsWalkwayAccess: false, basis: "confirmed",
        poly: [{ x: -250, y: -250 }, { x: 250, y: -250 }, { x: 250, y: 250 }, { x: -250, y: 250 }],
      }],
    };
    expect(ids(validate(room(), [put("odd", 2000, 2000)], specsOf(odd)))).toEqual([]);
  });

  it("one item's own exclusive zones never conflict, even when they overlap each other", () => {
    // Doors confirmed 800 wide on a 1000 wide wardrobe: the two sweeps overlap in the middle.
    const w = spec("w", "wardrobe", 1000, 500, 2000, { doors: confirmed(2), doorW: confirmed(800) });
    const r = validate(room(), [put("w", 2000, 2000, 180)], specsOf(w));
    expect(ids(r)).toEqual([]);
    // The hinges stay on the wardrobe, 1000 apart, and the sweeps really do overlap (the control for this test).
    const [z0, z1] = w.zones!.map((z) => z.poly);
    expect(z0![0]).toEqual({ x: -500, y: -250 });
    expect(z1![0]).toEqual({ x: 500, y: -250 });
    expect(penetrationDepth(z0!, z1!)).toBeGreaterThan(100);
    // A control: the same two zones belonging to two different wardrobes do conflict.
    const two = validate(room(), [put("w1", 1500, 2000, 180, "w"), put("w2", 2300, 2000, 180, "w")], specsOf(w));
    expect(ids(two)).toContain("CLEARANCE_CONFLICT:w1+w2");
  });

  it("exclusive zones that overlap in plan but not in height do not conflict (a dresser stacked on a dresser)", () => {
    const d = spec("dresser", "dresser", 1000, 500, 900, { drawerDepth: confirmed(400) });
    const top: Placement = { id: "top", specId: "dresser", pos: { x: 0, y: 0 }, rotDeg: 0, base: { kind: "on", supportId: "bottom", surfaceId: "top" } };
    // Same footprint and the same front, so the drawer zones share a plan area: z 0..900 and z 900..1800 just touch.
    const r = validate(room(), [put("bottom", 2000, 1000, 180, "dresser"), top], specsOf(d));
    expect(ids(r)).toEqual([]);
  });
});

describe("zones follow their item", () => {
  const dr450 = spec("dresser", "dresser", 1000, 500, 900, { drawerDepth: confirmed(450) });
  const blk = spec("blk", "other", 500, 500, 500);

  it("rotating the item rotates its zone", () => {
    // Rotated 90°, the dresser's front faces +x: zone x 2250..2700 around y 1500..2500.
    const r = (bx: number) => validate(room(), [put("dresser", 2000, 2000, 90), put("blk", bx, 2000)], specsOf(dr450, blk));
    expect(ids(r(2500))).toEqual(["ACCESS_BLOCKED:blk+dresser:dresser/drawers"]);
    expect(ids(r(1500))).toEqual([]); // the other side
    expect(ids(validate(room(), [put("dresser", 2000, 2000, 270), put("blk", 1500, 2000)], specsOf(dr450, blk)))).toEqual(["ACCESS_BLOCKED:blk+dresser:dresser/drawers"]);
  });

  it("a stacked item's zone is raised to where the item is", () => {
    const base = spec("base", "dresser", 1000, 500, 900);
    const cab = spec("cab", "storage", 500, 400, 300);
    const floorBox = spec("fb", "other", 500, 300, 500);
    // Cabinet on the dresser (base z 900): its front zone is z 900..1200, so a 500 mm box on the floor in front of it
    // doesn't block it. The dresser's own drawer zone is blocked by the box; only the cabinet's zone is asserted.
    const stacked: Placement = { id: "cab", specId: "cab", pos: { x: 0, y: 0 }, rotDeg: 0, base: { kind: "on", supportId: "base", surfaceId: "top" } };
    const r = validate(room(), [put("base", 2000, 2000, 180), stacked, put("fb", 2000, 2500)], specsOf(base, cab, floorBox));
    expect(ids(r).filter((i) => i.includes("cab/front"))).toEqual([]);
    // The same cabinet standing on the floor in the same spot is blocked by the same box.
    const onFloor = validate(room(), [put("cab", 2000, 2300, 180), put("fb", 2000, 2500)], specsOf(cab, floorBox));
    expect(ids(onFloor).filter((i) => i.includes("cab/front"))).toEqual(["ACCESS_BLOCKED:cab+fb:cab/front"]);
  });

  it("an item whose support is missing has no zones to check", () => {
    const cab = spec("cab", "storage", 500, 400, 300);
    const ghost: Placement = { id: "cab", specId: "cab", pos: { x: 0, y: 0 }, rotDeg: 0, base: { kind: "on", supportId: "nope", surfaceId: "top" } };
    // The orphan's stored position (0,0) would put it on top of this box if it were wrongly read as a world position.
    expect(ids(validate(room(), [ghost, put("blk", 250, 250)], specsOf(cab, blk)))).toEqual(["UNSUPPORTED:cab"]);
  });
});

describe("zone provenance (spec 46-48)", () => {
  const blk = spec("blk", "other", 1000, 1000, 500);
  const at = (d: ItemSpec, r = room()) =>
    validate(r, [put("dresser", 2000, 1000, 180), put("blk", 2000, 1250 + 300 + 500, 0)], specsOf(d, blk));

  it("a default drawer depth makes the warning unconfirmed; confirming the same value flips only the label", () => {
    const guessed = at(spec("dresser", "dresser", 1000, 500, 900)); // 80% of 500 = 400 by default
    const sure = at(spec("dresser", "dresser", 1000, 500, 900, { drawerDepth: confirmed(400) }));
    expect(real(guessed)).toHaveLength(1);
    expect(real(guessed)[0]!.basis).toBe("unconfirmed");
    expect(real(sure)[0]!.basis).toBe("confirmed");
    expect({ ...real(guessed)[0]!, basis: "x" }).toEqual({ ...real(sure)[0]!, basis: "x" });
  });

  it("an estimated room makes every zone issue unconfirmed", () => {
    const d = spec("dresser", "dresser", 1000, 500, 900, { drawerDepth: confirmed(400) });
    expect(at(d).issues[0]!.basis).toBe("confirmed");
    expect(at(d, room({ basis: "estimated" })).issues[0]!.basis).toBe("unconfirmed");
  });

  it("an unconfirmed door count makes wardrobe warnings unconfirmed", () => {
    const w = spec("w", "wardrobe", 1200, 600, 2000);
    const r = validate(room(), [put("w", 2000, 700, 0)], specsOf(w));
    expect(real(r).every((i) => i.basis === "unconfirmed")).toBe(true);
    const w2 = spec("w", "wardrobe", 1200, 600, 2000, { doors: confirmed(2), doorW: confirmed(600) });
    const r2 = validate(room(), [put("w", 2000, 700, 0)], specsOf(w2));
    expect(real(r2)).toHaveLength(2);
    expect(real(r2).every((i) => i.basis === "confirmed")).toBe(true);
  });
});

describe("templates and defaults", () => {
  it("a generic 'other' box has no zones; categories with a known use do", () => {
    expect(spec("o", "other", 500, 500, 500).zones).toEqual([]);
    expect(spec("l", "lamp", 300, 300, 400).zones).toEqual([]);
    expect(spec("c", "chair", 450, 450, 900).zones).toEqual([]);
    for (const [cat, zone] of [["dresser", "drawers"], ["wardrobe", "door-0"], ["fridge", "front"], ["storage", "front"], ["bed", "access"]] as const) {
      expect(spec("x", cat, 1000, 500, 1000).zones!.map((z) => z.id)).toContain(zone);
    }
    expect(spec("d", "desk", 1400, 700, 750).zones!.map((z) => z.id)).toEqual(["seating"]);
  });

  it("only drawers, door swings and seating are exclusive", () => {
    const kinds = (c: Category) => spec("x", c, 1000, 500, 1000).zones!.map((z) => `${z.kind}:${z.exclusive}`);
    expect(kinds("dresser")).toEqual(["drawer:true"]);
    expect(kinds("desk")).toEqual(["seating:true"]);
    expect(kinds("bed")).toEqual(["bed-access:false"]);
    expect(kinds("fridge")).toEqual(["front-access:false"]);
    expect(kinds("wardrobe")).toEqual(["door-swing:true", "door-swing:true"]);
  });

  it("the bed's access zone is on a long side: the front if wider than deep, the left otherwise", () => {
    const wide = spec("b", "bed", 2000, 1000, 500).zones![0]!.poly;
    expect(Math.min(...wide.map((p) => p.y))).toBe(-500 - 600);
    expect(Math.max(...wide.map((p) => p.y))).toBe(-500);
    const tall = spec("b", "bed", 1000, 2000, 500).zones![0]!.poly;
    expect(Math.min(...tall.map((p) => p.x))).toBe(-500 - 600);
    expect(Math.max(...tall.map((p) => p.x))).toBe(-500);
  });

  it("a desk's seating zone is 750 deep and 1300 high, and only allows a chair", () => {
    const z = spec("d", "desk", 1400, 700, 750, { kneeW: confirmed(1000) }).zones![0]!;
    expect(z).toMatchObject({ z0: 0, z1: 1300, allowedOccupants: ["chair"] });
    expect(Math.max(...z.poly.map((p) => p.y)) - Math.min(...z.poly.map((p) => p.y))).toBe(750);
    expect(Math.max(...z.poly.map((p) => p.x)) - Math.min(...z.poly.map((p) => p.x))).toBe(1000);
  });

  it("a desk with no knee space has no seating zone", () => {
    expect(spec("d", "desk", 1400, 700, 750, { kneeW: confirmed(0) }).zones).toEqual([]);
  });
});

describe("determinism and symmetry of the access layer", () => {
  const specs = specsOf(
    spec("dresser", "dresser", 1000, 500, 900),
    spec("desk", "desk", 1400, 700, 750, { kneeH: confirmed(700), kneeW: confirmed(1000) }),
    spec("chair", "chair", 450, 450, 900),
    spec("bed", "bed", 2000, 1000, 500),
    spec("w", "wardrobe", 1000, 500, 2000),
    spec("blk", "other", 600, 600, 500),
    spec("fr", "fridge", 600, 600, 1800),
  );
  const scene: Placement[] = [
    put("a", 1200, 900, 180, "dresser"), put("b", 1300, 1800, 0, "dresser"), put("desk", 2900, 1000, 90),
    put("chair", 2300, 1000, 270), put("bed", 2300, 3200, 0), put("w1", 700, 3300, 90, "w"),
    put("w2", 1700, 3000, 180, "w"), put("blk", 3300, 1900), put("fr", 3600, 3600, 180),
  ];

  it("the result does not depend on the order of the placements", () => {
    const ref = JSON.stringify(validate(room(), scene, specs).issues);
    expect(JSON.parse(ref).length).toBeGreaterThan(3); // the scene really does produce a mix of issues
    for (let k = 1; k < scene.length; k++) {
      const rot = [...scene.slice(k), ...scene.slice(0, k)];
      expect(JSON.stringify(validate(room(), rot, specs).issues)).toBe(ref);
      expect(JSON.stringify(validate(room(), [...rot].reverse(), specs).issues)).toBe(ref);
    }
  });

  it("turning the whole scene 90° about the room's centre gives the same issues", () => {
    // The room is a square centred at (2000,2000), so it maps onto itself.
    const turn = (p: Placement): Placement => ({
      ...p, pos: { x: 2000 - (p.pos.y - 2000), y: 2000 + (p.pos.x - 2000) }, rotDeg: p.rotDeg + 90,
    });
    const a = validate(room(), scene, specs), b = validate(room(), scene.map(turn), specs);
    expect(ids(b)).toEqual(ids(a));
    expect(b.issues.map((i) => i.basis)).toEqual(a.issues.map((i) => i.basis));
  });
});

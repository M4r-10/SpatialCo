import { describe, expect, it } from "vitest";
import { buildSpec, confirmed, createMeasurer, fromListing } from "../src";
import type { Category, Door, ItemSpec, Obstacle, Placement, RoomGeometry, Vec2 } from "../src";

const outline = (): Vec2[] => [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
const door = (over: Partial<Door> = {}): Door => ({ id: "E", wall: 0, offset: 2000, width: 900, height: 2000, hinge: "left", swing: "out", entrance: true, ...over });
const room = (over: Partial<RoomGeometry> = {}): RoomGeometry => ({ outline: outline(), ceiling: 2600, basis: "user-confirmed", obstacles: [], doors: [door()], ...over });
const spec = (id: string, cat: Category, w: number, d: number, h: number, extra = {}): ItemSpec =>
  buildSpec(id, cat, { w: fromListing(w), d: fromListing(d), h: fromListing(h) }, extra);
const specsOf = (...s: ItemSpec[]) => new Map(s.map((x) => [x.specId, x]));
const put = (id: string, x: number, y: number, rotDeg = 0, specId = id): Placement => ({ id, specId, pos: { x, y }, rotDeg });
const measurer = (placements: Placement[], specs: ItemSpec[], r: RoomGeometry = room(), opts = {}) => createMeasurer(r, placements, specsOf(...specs), opts);

describe("itemGap", () => {
  const a = spec("a", "other", 600, 600, 500), b = spec("b", "other", 600, 600, 500);

  it("is the edge-to-edge distance, the corner-to-corner distance on a diagonal, and 0 when touching or overlapping", () => {
    expect(measurer([put("a", 1000, 1000), put("b", 2000, 1000)], [a, b]).itemGap("a", "b")).toBeCloseTo(400, 9);
    expect(measurer([put("a", 1000, 1000), put("b", 2000, 2000)], [a, b]).itemGap("a", "b")).toBeCloseTo(Math.hypot(400, 400), 9);
    expect(measurer([put("a", 1000, 1000), put("b", 1600, 1000)], [a, b]).itemGap("a", "b")).toBe(0);
    expect(measurer([put("a", 1000, 1000), put("b", 1300, 1000)], [a, b]).itemGap("a", "b")).toBe(0);
  });

  it("measures a rotated box exactly: a 45-degree square's corner to a flat edge", () => {
    // Diamond centred (2000, 1000) with half-diagonal 424.26; its left corner is at x = 1575.74. a's right edge is x = 1300.
    expect(measurer([put("a", 1000, 1000), put("b", 2000, 1000, 45)], [a, b]).itemGap("a", "b")).toBeCloseTo(2000 - 600 / Math.SQRT2 - 1300, 6);
  });

  it("is symmetric, and undefined for items that never share a height or don't exist", () => {
    const m = measurer([put("a", 1000, 1000), put("b", 2000, 1000)], [a, b]);
    expect(m.itemGap("b", "a")).toBe(m.itemGap("a", "b"));
    expect(m.itemGap("a", "nope")).toBeUndefined();
    const loft = buildSpec("loft", "bed", { w: fromListing(1000), d: fromListing(2000), h: fromListing(1900) }, { loftClear: confirmed(1500) });
    const low = spec("low", "other", 600, 600, 700);
    expect(measurer([put("loft", 1000, 1000), put("low", 3000, 1000)], [loft, low]).itemGap("loft", "low")).toBeUndefined(); // 700 < 1500
  });

  it("uses the heights: a box under a loft platform is 'inside' it, a box beside it is its edge distance away", () => {
    const loft = buildSpec("loft", "bed", { w: fromListing(1000), d: fromListing(2000), h: fromListing(1900) }, { loftClear: confirmed(1500) });
    const tall = spec("tall", "other", 600, 600, 1800); // reaches into the platform's height range
    expect(measurer([put("loft", 1000, 2000), put("tall", 2000, 2000)], [loft, tall]).itemGap("loft", "tall")).toBeCloseTo(2000 - 300 - 1500, 9);
  });
});

describe("wallDistance", () => {
  const box = spec("box", "other", 600, 600, 500);
  it("is the shortest distance to the named wall", () => {
    const m = measurer([put("box", 1000, 1500)], [box]);
    expect(m.wallDistance("box", 3)).toBeCloseTo(700, 9); // left wall x = 0: the box's left edge is at 700
    expect(m.wallDistance("box", 0)).toBeCloseTo(1200, 9); // bottom wall y = 0
    expect(m.wallDistance("box", 1)).toBeCloseTo(2700, 9); // right wall x = 4000
    expect(m.wallDistance("box", 2)).toBeCloseTo(4000 - 1800, 9); // top wall y = 4000
  });

  it("is to the nearest corner of a turned box, and 0 against the wall", () => {
    expect(measurer([put("box", 1000, 1500, 45)], [box]).wallDistance("box", 3)).toBeCloseTo(1000 - 600 / Math.SQRT2, 9);
    expect(measurer([put("box", 300, 1500)], [box]).wallDistance("box", 3)).toBe(0);
  });

  it("is undefined for a wall or item that does not exist", () => {
    const m = measurer([put("box", 1000, 1500)], [box]);
    expect(m.wallDistance("box", 9)).toBeUndefined();
    expect(m.wallDistance("nope", 0)).toBeUndefined();
  });
});

describe("walkwayWidth", () => {
  const left = (x: number) => spec("bl", "other", x, 400, 1000), right = (x: number) => spec("br", "other", 4000 - x, 400, 1000);
  const withGap = (g: number, opts = { gridMm: 10 }) => {
    const l = 2000 - g / 2, r = 2000 + g / 2;
    return measurer([put("bl", l / 2, 1700), put("br", (r + 4000) / 2, 1700)], [left(l), right(r)], room(), opts);
  };
  const behind = { x: 2000, y: 2500 };

  it("measures the narrowest point of the route, to within a couple of grid cells", () => {
    for (const g of [500, 650, 700, 750]) expect(Math.abs(withGap(g).walkwayWidth(behind)!.width - g)).toBeLessThanOrEqual(20);
  });

  it("reports where the pinch is: in the gap", () => {
    const pinch = withGap(700).walkwayWidth(behind)!.pinch!;
    expect(pinch.x).toBeGreaterThan(1650);
    expect(pinch.x).toBeLessThan(2350);
    expect(pinch.y).toBeGreaterThanOrEqual(1500);
    expect(pinch.y).toBeLessThanOrEqual(1900);
  });

  it("is 0 when the spot cannot be reached, and 'wide enough' (about 800 or more) in an open room", () => {
    expect(withGap(0).walkwayWidth(behind)!.width).toBe(0);
    expect(measurer([], [], room(), { gridMm: 10 }).walkwayWidth(behind)!.width).toBeGreaterThanOrEqual(762);
  });

  it("is Infinity beside the entrance (the doorway area is exempt) and undefined without one", () => {
    expect(measurer([], []).walkwayWidth({ x: 2000, y: 200 })!.width).toBe(Infinity);
    expect(measurer([], [], room({ doors: [] })).walkwayWidth(behind)).toBeUndefined();
    expect(measurer([], [], room({ doors: [door({ entrance: false })] })).walkwayWidth(behind)).toBeUndefined();
  });

  it("is blocked by furniture standing in the way, but not by wall shelves or rugs", () => {
    const barrier = [put("bl", 1000, 1700), put("br", 3000, 1700)];
    const rug = spec("rug", "rug", 800, 400, 10);
    const shelf = spec("shelf", "shelf", 600, 250, 30);
    // A rug across the gap in the barrier does not block it.
    const m = measurer([...barrier, put("rug", 2000, 1700)], [left(2000), right(2000), rug], room(), { gridMm: 10 });
    expect(m.walkwayWidth(behind)!.width).toBe(0); // the barrier is complete (no gap): the rug makes no difference
    // Pieces x 0..1600 and x 2400..4000 leave an 800 gap; the rug lies across it.
    const gapped = measurer([put("bl", 800, 1700), put("br", 3200, 1700), put("rug", 2000, 1700)], [left(1600), right(2400), rug], room(), { gridMm: 10 });
    expect(gapped.walkwayWidth(behind)!.width).toBeGreaterThanOrEqual(762);
    // A wall shelf hanging in a gap against the right wall does not narrow it.
    const hung: Placement = { id: "shelf", specId: "shelf", pos: { x: 0, y: 0 }, rotDeg: 0, base: { kind: "wall", wall: 1, offset: 1700, mountZ: 1500 } };
    const side = measurer([put("bl", 1600, 1700), hung], [left(3200), shelf], room(), { gridMm: 10 });
    expect(Math.abs(side.walkwayWidth({ x: 3600, y: 2500 })!.width - 800)).toBeLessThanOrEqual(20);
  });
});

describe("doorOpenAngle", () => {
  const small = spec("s", "other", 100, 100, 500);
  const withDoor = (d: Door, placements: Placement[], specs: ItemSpec[] = [small], obstacles: Obstacle[] = []) =>
    measurer(placements, specs, room({ doors: [d], obstacles }));
  const inward = door({ swing: "in", offset: 1000, width: 800 }); // hinge (1400, 0), leaf along -x, opens +y

  it("is 90 with nothing in the way and for an outward door", () => {
    expect(withDoor(inward, []).doorOpenAngle("E")).toBe(90);
    expect(withDoor(door({ swing: "out" }), [put("s", 1350, 300)]).doorOpenAngle("E")).toBe(90);
  });

  it("is the angle of the nearest blocker, whichever comes first in the list", () => {
    const wide = spec("w", "other", 400, 200, 500);
    const a = put("s", 1100, 300); // nearest corner (1050, 250): atan(250 / 350) = 35.5 degrees
    const b = put("w", 500, 200); // x 300..700, y 100..300: 7.18 degrees where its bottom edge meets the arc
    for (const order of [[a, b], [b, a]]) {
      expect(withDoor(inward, order, [small, wide]).doorOpenAngle("E")).toBeCloseTo((Math.asin(100 / 800) * 180) / Math.PI, 1);
    }
    expect(withDoor(inward, [a], [small, wide]).doorOpenAngle("E")).toBeCloseTo((Math.atan2(250, 350) * 180) / Math.PI, 3);
  });

  it("counts a radiator, and ignores items above the door's height", () => {
    const rad: Obstacle = { id: "rad", pos: { x: 1100, y: 40 }, rotDeg: 0, rect: { cx: 0, cy: 0, w: 400, d: 80 }, z0: 100, z1: 900 };
    expect(withDoor(inward, [], [small], [rad]).doorOpenAngle("E")).toBeCloseTo(0, 6);
    const shelf = spec("shelf", "shelf", 600, 250, 30);
    const high: Placement = { id: "shelf", specId: "shelf", pos: { x: 0, y: 0 }, rotDeg: 0, base: { kind: "wall", wall: 3, offset: 3500, mountZ: 2100 } };
    expect(withDoor({ ...inward, offset: 600 }, [high], [shelf]).doorOpenAngle("E")).toBe(90); // above 2000
  });

  it("agrees with the leaf width, and throws for an unknown door", () => {
    const m = withDoor({ ...inward, leafWidth: 900 }, [put("s", 550, 60)]); // 825..875 from the hinge
    expect(m.doorOpenAngle("E")).toBeLessThan(10);
    expect(withDoor(inward, [put("s", 550, 60)]).doorOpenAngle("E")).toBe(90);
    expect(() => withDoor(inward, []).doorOpenAngle("nope")).toThrow(/Unknown door/);
  });
});

describe("drawerFreeDepth", () => {
  const dresser = spec("dresser", "dresser", 1000, 500, 900, { drawerDepth: confirmed(400) });
  // Facing +y (turned 180 degrees): the front face is at y = 1250 when centred on y = 1000.
  const faced = put("dresser", 2000, 1000, 180);
  const blk = (x: number, y: number, w = 600, d = 600, h = 500) => ({ spec: spec("blk", "other", w, d, h), p: put("blk", x, y) });

  it("is the gap to the first thing in front of the drawers", () => {
    const { spec: s, p } = blk(2000, 1250 + 300 + 300); // 300 mm in front of the front face
    expect(measurer([faced, p], [dresser, s]).drawerFreeDepth("dresser")).toBeCloseTo(300, 9);
  });

  it("reaches the wall when nothing is in the way (the wall surface, or the baseboard if there is one)", () => {
    expect(measurer([faced], [dresser]).drawerFreeDepth("dresser")).toBeCloseTo(4000 - 1250, 9);
    expect(measurer([faced], [dresser], room({ baseboard: 10 })).drawerFreeDepth("dresser")).toBeCloseTo(4000 - 1250 - 10, 9);
  });

  it("ignores things beside the drawers' path, and things at another height", () => {
    const beside = blk(2000 + 500 + 300 + 10, 1700); // 10 mm outside the dresser's width
    expect(measurer([faced, beside.p], [dresser, beside.spec]).drawerFreeDepth("dresser")).toBeCloseTo(4000 - 1250, 9);
    const shelf = spec("shelf", "shelf", 800, 250, 30);
    const hung: Placement = { id: "shelf", specId: "shelf", pos: { x: 0, y: 0 }, rotDeg: 0, base: { kind: "wall", wall: 2, offset: 2000, mountZ: 1500 } };
    expect(measurer([faced, hung], [dresser, shelf]).drawerFreeDepth("dresser")).toBeCloseTo(4000 - 1250, 9); // z 1500.. above the 900 zone
  });

  it("counts something that only overlaps the path's edge, and obstacles", () => {
    const edge = blk(2000 + 500 + 300 - 20, 1250 + 200 + 300); // overlaps the width by 20 mm, 200 mm ahead
    expect(measurer([faced, edge.p], [dresser, edge.spec]).drawerFreeDepth("dresser")).toBeCloseTo(200, 9);
    const rad: Obstacle = { id: "rad", pos: { x: 2000, y: 1250 + 150 + 25 }, rotDeg: 0, rect: { cx: 0, cy: 0, w: 400, d: 50 }, z0: 100, z1: 800 };
    expect(measurer([faced], [dresser], room({ obstacles: [rad] })).drawerFreeDepth("dresser")).toBeCloseTo(150, 9);
  });

  it("follows the item's rotation: turned to face +x it measures along x", () => {
    const turned = put("dresser", 1000, 2000, 90); // faces +x: front face at x = 1250
    const { spec: s, p } = blk(1250 + 400 + 300, 2000);
    expect(measurer([turned, p], [dresser, s]).drawerFreeDepth("dresser")).toBeCloseTo(400, 9);
    expect(measurer([turned], [dresser]).drawerFreeDepth("dresser")).toBeCloseTo(4000 - 1250, 9);
  });

  it("is undefined for an unknown item or zone", () => {
    const m = measurer([faced], [dresser]);
    expect(m.drawerFreeDepth("nope")).toBeUndefined();
    expect(m.drawerFreeDepth("dresser", "nope")).toBeUndefined();
  });
});

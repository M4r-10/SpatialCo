import { describe, expect, it } from "vitest";
import { buildSpec, doorSwing, entranceSegments, fromListing, leafRadius, openAngleBlockedBy, validate } from "../src";
import type { Door, ItemSpec, Obstacle, Placement, RoomGeometry, Vec2 } from "../src";

const outline = (): Vec2[] => [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
const room = (over: Partial<RoomGeometry> = {}): RoomGeometry => ({ outline: outline(), ceiling: 2600, basis: "user-confirmed", obstacles: [], ...over });
// Door d1 on the bottom wall spans x 600..1400; hinged at its right end (x = 1400), the leaf lies along the wall toward -x
// when closed and swings into the room (+y). Angles below are measured from the closed leaf.
const door = (over: Partial<Door> = {}): Door => ({ id: "d1", wall: 0, offset: 1000, width: 800, height: 2000, hinge: "left", swing: "in", entrance: true, ...over });
const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const deg = (rad: number) => (rad * 180) / Math.PI;
const spec = (id: string, w: number, d: number, h: number): ItemSpec => buildSpec(id, "other", { w: fromListing(w), d: fromListing(d), h: fromListing(h) });
const put = (id: string, x: number, y: number): Placement => ({ id, specId: id, pos: { x, y }, rotDeg: 0 });
const specsOf = (...s: ItemSpec[]) => new Map(s.map((x) => [x.specId, x]));

describe("openAngleBlockedBy: how far the door opens before something stops it", () => {
  it("a box wholly inside the swing stops the leaf at the angle of its nearest corner", () => {
    // Box (1050..1150, 250..350), hinge (1400, 0): the corner (1050, 250) is 350 across and 250 up from the hinge.
    expect(openAngleBlockedBy(door(), outline(), box(1050, 250, 1150, 350))).toBeCloseTo(deg(Math.atan2(250, 350)), 3);
  });

  it("a box against the closed leaf stops it at 0; a box beyond the leaf's reach does not stop it at all", () => {
    expect(openAngleBlockedBy(door(), outline(), box(1000, 0, 1100, 100))).toBeCloseTo(0, 6);
    expect(openAngleBlockedBy(door(), outline(), box(450, 650, 550, 750))).toBe(90); // about 1000 from the hinge, the leaf is 800
    expect(openAngleBlockedBy(door(), outline(), box(2000, 2000, 2100, 2100))).toBe(90);
  });

  it("a box crossing the edge of the swing is first touched where its nearest edge meets the arc", () => {
    // Bottom edge y = 100 meets the circle of radius 800 where the leaf is at asin(100 / 800) = 7.18 degrees.
    expect(openAngleBlockedBy(door(), outline(), box(300, 100, 700, 300))).toBeCloseTo(deg(Math.asin(100 / 800)), 1);
  });

  it("is the same for a right-hinged door and a mirrored box", () => {
    const right = door({ hinge: "right" }); // hinged at x = 600, leaf along +x when closed
    const here = openAngleBlockedBy(door(), outline(), box(1050, 250, 1150, 350));
    expect(openAngleBlockedBy(right, outline(), box(850, 250, 950, 350))).toBeCloseTo(here, 6); // mirrored about x = 1000
  });

  it("does not depend on which wall the door is on (turn the whole room by 90 degrees)", () => {
    const turn = (p: Vec2): Vec2 => ({ x: 4000 - p.y, y: p.x });
    const base = openAngleBlockedBy(door(), outline(), box(1050, 250, 1150, 350));
    for (const hinge of ["left", "right"] as const) {
      const ref = openAngleBlockedBy(door({ hinge }), outline(), hinge === "left" ? box(1050, 250, 1150, 350) : box(850, 250, 950, 350));
      expect(ref).toBeCloseTo(base, 6);
      let poly = hinge === "left" ? box(1050, 250, 1150, 350) : box(850, 250, 950, 350);
      for (let wall = 1; wall < 4; wall++) {
        poly = poly.map(turn);
        expect(openAngleBlockedBy(door({ hinge, wall }), outline(), poly)).toBeCloseTo(base, 6);
      }
    }
  });

  it("an outward-opening door is never stopped, and the leaf width sets how far it reaches", () => {
    expect(openAngleBlockedBy(door({ swing: "out" }), outline(), box(1050, 250, 1150, 350))).toBe(90);
    // The same box that crosses the arc of an 800 leaf is out of reach of a 600 leaf, and nearer corners are not.
    expect(openAngleBlockedBy(door({ leafWidth: 600 }), outline(), box(300, 100, 700, 300))).toBe(90);
    expect(openAngleBlockedBy(door({ leafWidth: 900 }), outline(), box(300, 100, 700, 300))).toBeCloseTo(deg(Math.asin(100 / 900)), 1);
  });
});

describe("leaf width", () => {
  it("is the swing radius, while the opening keeps the clear width; absent means the same as the opening", () => {
    const leaf = door({ width: 800, leafWidth: 900 });
    expect(leafRadius(leaf)).toBe(900);
    expect(leafRadius(door())).toBe(800);
    const swing = doorSwing(leaf, outline())!;
    expect(Math.hypot(swing[1]!.x - swing[0]!.x, swing[1]!.y - swing[0]!.y)).toBeCloseTo(900, 6);
    // The hinge stays at the edge of the clear opening (x = 1400), not 900 along from the other jamb.
    expect(swing[0]!.x).toBeCloseTo(1400, 6);
    // The entrance opening used for walkways is the clear width.
    const [entrance] = entranceSegments(room({ doors: [leaf] }), 2);
    expect(Math.hypot(entrance!.b.x - entrance!.a.x, entrance!.b.y - entrance!.a.y)).toBeCloseTo(800, 6);
  });

  it("an item between the clear width and the leaf width from the hinge is in the swing only with the leaf measured", () => {
    // A small box 825..875 from the hinge: inside a 900 swing, outside an 800 one.
    const small = spec("s", 50, 50, 500);
    const at = (d: Door) => validate(room({ doors: [d] }), [put("s", 550, 60)], specsOf(small)).issues.map((i) => i.id);
    expect(at(door())).toEqual([]);
    expect(at(door({ leafWidth: 900 }))).toEqual(["DOOR_BLOCKED:door:d1+s"]);
  });

  it("a leaf of zero width is a malformed door", () => {
    const r = validate(room({ doors: [door({ leafWidth: 0 })] }), [], specsOf());
    expect(r.issues.map((i) => `${i.id}:${i.config}`)).toEqual(["ROOM_CONFIG:door:d1:invalid-size", "ROOM_CONFIG:room:no-entrance"]);
  });
});

describe("DOOR_BLOCKED: an error when the door cannot open past the threshold, a warning otherwise", () => {
  const at = (x0: number, y0: number, x1: number, y1: number, opts = {}, d = door()) => {
    const b = spec("b", x1 - x0, y1 - y0, 500);
    const r = validate(room({ doors: [d] }), [put("b", (x0 + x1) / 2, (y0 + y1) / 2)], specsOf(b), opts);
    return r.issues.filter((i) => i.rule === "DOOR_BLOCKED");
  };

  it("reports the opening angle with the issue, in degrees", () => {
    const [issue] = at(1050, 250, 1150, 350);
    expect(issue).toMatchObject({ rule: "DOOR_BLOCKED", unit: "deg", required: 90, layer: "access", severity: "warning" });
    expect(issue!.measured).toBeCloseTo(deg(Math.atan2(250, 350)), 3);
  });

  it("is an error below 15 degrees and a warning from 15 up", () => {
    // Bottom edge at y = 100: 7.18 degrees. Bottom edge at y = 300: asin(300/800) = 22 degrees.
    expect(at(300, 100, 700, 300)[0]).toMatchObject({ severity: "conflict" });
    expect(at(300, 300, 700, 500)[0]).toMatchObject({ severity: "warning" });
    expect(at(300, 300, 700, 500)[0]!.measured).toBeCloseTo(deg(Math.asin(300 / 800)), 1);
  });

  it("the threshold is an option, and exactly at it is a warning (error only below)", () => {
    const edge = deg(Math.asin(100 / 800)); // 7.18
    expect(at(300, 100, 700, 300, { doorErrorAngle: 7 })[0]!.severity).toBe("warning");
    expect(at(300, 100, 700, 300, { doorErrorAngle: 8 })[0]!.severity).toBe("conflict");
    expect(at(300, 100, 700, 300, { doorErrorAngle: edge - 0.5 })[0]!.severity).toBe("warning");
    expect(at(300, 100, 700, 300, { doorErrorAngle: 0 })[0]!.severity).toBe("warning"); // nothing is an error
  });

  it("exactly at the threshold is a warning; a hair below is an error", () => {
    const m = at(1050, 250, 1150, 350)[0]!.measured!; // 35.5 degrees
    expect(at(1050, 250, 1150, 350, { doorErrorAngle: m })[0]!.severity).toBe("warning");
    expect(at(1050, 250, 1150, 350, { doorErrorAngle: m + 1e-9 })[0]!.severity).toBe("conflict");
  });

  it("an item with several solids is held by whichever stops the door soonest", () => {
    // An L-shaped item: one arm near the closed leaf (stops it at about 7 degrees), another farther round (about 60).
    const lShape: ItemSpec = {
      specId: "ell", category: "other", params: {}, walkable: false,
      solids: [
        { id: "near", rect: { cx: 500, cy: 200, w: 400, d: 200 }, z0: 0, z1: 500, basis: "confirmed" }, // x 300..700, y 100..300
        { id: "far", rect: { cx: 1300, cy: 700, w: 200, d: 200 }, z0: 0, z1: 500, basis: "confirmed" }, // x 1200..1400, y 600..800
      ],
    };
    const r = validate(room({ doors: [door()] }), [{ id: "ell", specId: "ell", pos: { x: 0, y: 0 }, rotDeg: 0 }], specsOf(lShape));
    const issues = r.issues.filter((i) => i.rule === "DOOR_BLOCKED");
    expect(issues).toHaveLength(1);
    expect(issues[0]!.measured).toBeCloseTo(deg(Math.asin(100 / 800)), 1); // the near arm, not the far one
    expect(issues[0]!.severity).toBe("conflict");
  });

  it("a box against the closed leaf blocks completely, and one in the far corner of the swing's square does not block at all", () => {
    expect(at(1000, 0, 1100, 100)[0]!.severity).toBe("conflict");
    expect(at(1000, 0, 1100, 100)[0]!.measured).toBeCloseTo(0, 6);
    expect(at(450, 650, 550, 750)).toEqual([]);
  });

  it("takes the smallest angle over an item's solids and over items, and reports each item once", () => {
    const desk = buildSpec("desk", "desk", { w: fromListing(1400), d: fromListing(700), h: fromListing(750) }, {});
    // The desk's pedestals are near the wall; whichever solid is nearest the closed leaf sets its angle.
    const r = validate(room({ doors: [door()] }), [put("desk", 1000, 500)], specsOf(desk));
    const issues = r.issues.filter((i) => i.rule === "DOOR_BLOCKED");
    expect(issues).toHaveLength(1);
    expect(issues[0]!.measured).toBeLessThanOrEqual(90);
  });

  it("a room obstacle (a radiator) can block the door completely", () => {
    // 400 x 80 radiator on the wall under the closed leaf (x 900..1300, y 0..80): the leaf cannot move at all.
    const rad: Obstacle = { id: "rad", pos: { x: 1100, y: 40 }, rotDeg: 0, rect: { cx: 0, cy: 0, w: 400, d: 80 }, z0: 100, z1: 900 };
    const r = validate(room({ doors: [door()], obstacles: [rad] }), [], specsOf());
    expect(r.issues.map((i) => `${i.id}:${i.severity}`)).toEqual(["DOOR_BLOCKED:door:d1+obstacle:rad:conflict"]);
    expect(r.issues[0]!.measured).toBeCloseTo(0, 6);
  });

  it("the verdict is the same whatever order the items are listed in", () => {
    const a = spec("a", 400, 200, 500), b = spec("b", 100, 100, 500);
    const ps = [put("a", 500, 200), put("b", 1100, 300)];
    const x = validate(room({ doors: [door()] }), ps, specsOf(a, b)), y = validate(room({ doors: [door()] }), [...ps].reverse(), specsOf(a, b));
    expect(JSON.stringify(x.issues)).toBe(JSON.stringify(y.issues));
  });
});

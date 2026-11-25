import { describe, expect, it } from "vitest";
import { buildSpec, confirmed, doorSwing, fromListing, validate, wallFrame, windowBand } from "../src";
import type { Category, Door, ItemSpec, Obstacle, Placement, RoomGeometry, Vec2, Window } from "../src";

const rect4k = (): Vec2[] => [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
const L: Vec2[] = [
  { x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 2000 }, { x: 2000, y: 2000 }, { x: 2000, y: 4000 }, { x: 0, y: 4000 },
];
const room = (over: Partial<RoomGeometry> = {}): RoomGeometry => ({
  outline: rect4k(), ceiling: 2600, basis: "user-confirmed", obstacles: [], ...over,
});
const door = (over: Partial<Door> = {}): Door => ({
  id: "d1", wall: 0, offset: 1000, width: 800, height: 2000, hinge: "left", swing: "in", entrance: true, ...over,
});
const win = (over: Partial<Window> = {}): Window => ({ id: "w1", wall: 0, offset: 2000, width: 1200, sill: 900, top: 1900, ...over });
const spec = (id: string, cat: Category, w: number, d: number, h: number, extra = {}): ItemSpec =>
  buildSpec(id, cat, { w: fromListing(w), d: fromListing(d), h: fromListing(h) }, extra);
const specsOf = (...s: ItemSpec[]) => new Map(s.map((x) => [x.specId, x]));
const put = (id: string, x: number, y: number, rotDeg = 0, specId = id): Placement => ({ id, specId, pos: { x, y }, rotDeg });
const wallItem = (id: string, wall: number, offset: number, mountZ: number): Placement => ({
  id, specId: id, pos: { x: 0, y: 0 }, rotDeg: 0, base: { kind: "wall", wall, offset, mountZ },
});
const ids = (r: ReturnType<typeof validate>) => r.issues.map((i) => i.id);
const only = (r: ReturnType<typeof validate>, rule: string) => r.issues.filter((i) => i.rule === rule).map((i) => i.id);

const small = spec("s", "other", 100, 100, 500);

// Door d1 on the bottom wall (y = 0, running +x) spans x 600..1400. Seen from inside, facing the wall,
// "left" is toward +x, so a left-hinged door is hinged at x = 1400 and swings the area x 600..1400, y 0..800
// around the centre (1400, 0).
describe("door swing geometry", () => {
  it("the outline's inward normal and edge direction give the frame used for hinges", () => {
    const f = wallFrame(rect4k(), 0)!;
    expect([f.u.x, f.u.y]).toEqual([1, 0]);
    expect(f.n.x).toBeCloseTo(0, 9);
    expect(f.n.y).toBeCloseTo(1, 9);
    expect(f.len).toBe(4000);
    expect(wallFrame(rect4k(), 9)).toBeNull();
    expect(wallFrame(rect4k(), -1)).toBeNull();
    expect(wallFrame(rect4k(), 1.5)).toBeNull();
  });

  it("a left-hinged door on the bottom wall is a quarter circle around its right jamb, opening into the room", () => {
    const poly = doorSwing(door(), rect4k())!;
    expect(poly[0]!.x).toBeCloseTo(1400, 6);
    expect(poly[0]!.y).toBeCloseTo(0, 6);
    for (const p of poly.slice(1)) expect(Math.hypot(p.x - 1400, p.y)).toBeCloseTo(800, 6);
    expect(Math.min(...poly.map((p) => p.x))).toBeCloseTo(600, 6); // closed leaf runs to the other jamb
    expect(Math.min(...poly.map((p) => p.y))).toBeGreaterThanOrEqual(-1e-9);
    expect(Math.max(...poly.map((p) => p.y))).toBeCloseTo(800, 6); // open leaf points into the room
  });

  it("a right-hinged door is hinged at the other jamb", () => {
    const poly = doorSwing(door({ hinge: "right" }), rect4k())!;
    expect(poly[0]!.x).toBeCloseTo(600, 6);
    expect(Math.max(...poly.map((p) => p.x))).toBeCloseTo(1400, 6);
  });

  it("an outward door, or a door on a missing wall, sweeps nothing", () => {
    expect(doorSwing(door({ swing: "out" }), rect4k())).toBeNull();
    expect(doorSwing(door({ wall: 7 }), rect4k())).toBeNull();
  });

  it("the swing area is a polygon in counter-clockwise order on every wall and hinge", () => {
    for (let wall = 0; wall < 4; wall++) {
      for (const hinge of ["left", "right"] as const) {
        const poly = doorSwing(door({ wall, hinge }), rect4k())!;
        let area = 0;
        poly.forEach((p, i) => { const q = poly[(i + 1) % poly.length]!; area += p.x * q.y - q.x * p.y; });
        expect(area).toBeGreaterThan(0);
        // Quarter of a circle of radius 800, inscribed: within 1%.
        expect(area / 2).toBeGreaterThan(((Math.PI * 800 * 800) / 4) * 0.99);
      }
    }
  });
});

describe("DOOR_BLOCKED", () => {
  const at = (x: number, y: number, d = door(), r = room()) =>
    validate({ ...r, doors: [d] }, [put("s", x, y)], specsOf(small));

  it("blocks an item inside the arc and not one in the far corner of the swing's bounding square", () => {
    // Hinge (1400,0). (1350,700) is 702 from it: inside the arc. (650,700) is 1026 away: clear, though inside the square.
    expect(ids(at(1350, 700))).toEqual(["DOOR_BLOCKED:door:d1+s"]);
    expect(ids(at(650, 700))).toEqual([]);
  });

  it("the hinge side matters: the same two items swap results for a right-hinged door", () => {
    const right = door({ hinge: "right" });
    expect(ids(at(650, 700, right))).toEqual(["DOOR_BLOCKED:door:d1+s"]);
    expect(ids(at(1350, 700, right))).toEqual([]);
  });

  it("an outward-opening door never blocks anything inside", () => {
    expect(ids(at(1350, 700, door({ swing: "out" })))).toEqual([]);
  });

  it("is a warning in the access layer, with the swing as the highlight region", () => {
    const r = at(1350, 700);
    expect(r.issues[0]).toMatchObject({ layer: "access", severity: "warning", rule: "DOOR_BLOCKED", basis: "confirmed" });
    expect(r.issues[0]!.region![0]).toEqual(doorSwing(door(), rect4k())![0]);
  });

  it("is consistent on every wall: turning the whole room 90° moves the door to the next wall and keeps the result", () => {
    const rotate = (p: Vec2, k: number): Vec2 => {
      let q = p;
      for (let i = 0; i < k; i++) q = { x: 4000 - q.y, y: q.x }; // +90° about (2000,2000)
      return q;
    };
    for (const hinge of ["left", "right"] as const) {
      for (const [x, y] of [[1350, 700], [650, 700], [1000, 300]] as const) {
        const base = ids(validate(room({ doors: [door({ hinge })] }), [put("s", x, y)], specsOf(small)));
        for (let k = 1; k < 4; k++) {
          const p = rotate({ x, y }, k);
          const got = ids(validate(room({ doors: [door({ hinge, wall: k })] }), [put("s", p.x, p.y, 90 * k)], specsOf(small)));
          expect(got).toEqual(base);
        }
      }
    }
  });

  it("20: a loft platform in the swing blocks the door, including one hanging at 1500 above the floor", () => {
    const loft = (clear: number, h = 2300) => spec("loft", "bed", 1000, 2000, h, { loftClear: confirmed(clear) });
    const r = (l: ItemSpec) => validate(room({ doors: [door()] }), [put("loft", 1000, 1200)], specsOf(l));
    // The loft stands over the swing (x 500..1500, y 200..2200); its platform is 1500..2300 high, below the door's 2000.
    expect(only(r(loft(1500)), "DOOR_BLOCKED")).toEqual(["DOOR_BLOCKED:door:d1+loft"]);
    // A platform starting exactly at the door's height only touches the top of the swing; 1 mm below is within tolerance.
    expect(only(r(loft(2000)), "DOOR_BLOCKED")).toEqual([]);
    expect(only(r(loft(1999)), "DOOR_BLOCKED")).toEqual([]);
    expect(only(r(loft(1997)), "DOOR_BLOCKED")).toEqual(["DOOR_BLOCKED:door:d1+loft"]); // 3 mm into the door's height
  });

  it("a wall shelf in the swing blocks the door up to the door's height, and not at or above it", () => {
    const hung = spec("hung", "shelf", 600, 250, 30);
    // Right-hinged door whose sweep (x 200..1000) reaches a shelf hanging on the left wall (x = 0).
    const d = door({ wall: 0, offset: 600, width: 800, hinge: "right" }); // x 200..1000, hinge at x = 200
    const at = (z: number) => validate(room({ doors: [d] }), [wallItem("hung", 3, 3600, z)], specsOf(hung));
    // Wall 3 runs from (0,4000) down to (0,0): offset 3600 is y = 400; the shelf spans y 100..700, x 0..250.
    expect(ids(at(1500))).toEqual(["DOOR_BLOCKED:door:d1+hung"]); // spec test 40
    expect(ids(at(1900))).toEqual(["DOOR_BLOCKED:door:d1+hung"]);
    expect(ids(at(2000))).toEqual([]); // starts at the door's height
    expect(ids(at(2050))).toEqual([]);
  });

  it("40: a shelf inside the swing at a height below the door blocks it, but not once the door opens outward", () => {
    const hung = spec("hung", "shelf", 600, 250, 30);
    const d = door({ wall: 0, offset: 600, width: 800, hinge: "right" });
    expect(ids(validate(room({ doors: [{ ...d, swing: "out" }] }), [wallItem("hung", 3, 3600, 1500)], specsOf(hung)))).toEqual([]);
  });

  it("a rug in the swing does not block the door (walkable)", () => {
    const rug = spec("rug", "rug", 1000, 1000, 10);
    expect(ids(validate(room({ doors: [door()] }), [put("rug", 1000, 400)], specsOf(rug)))).toEqual([]);
  });

  it("a stacked item in the swing blocks it (the whole stack counts)", () => {
    const desk = spec("desk", "other", 600, 600, 600);
    const lamp = spec("lamp", "lamp", 200, 200, 400);
    const stacked: Placement = { id: "lamp", specId: "lamp", pos: { x: 0, y: 0 }, rotDeg: 0, base: { kind: "on", supportId: "desk", surfaceId: "top" } };
    // Desk at (1000,1300) spans y 1000..1600, clear of the swing (y to 800); the lamp is on it: also clear.
    expect(ids(validate(room({ doors: [door()] }), [put("desk", 1000, 1300), stacked], specsOf(desk, lamp)))).toEqual([]);
    // Desk at (1000,500) is in the swing; both it and the lamp on it block the door.
    expect(ids(validate(room({ doors: [door()] }), [put("desk", 1000, 500), stacked], specsOf(desk, lamp))))
      .toEqual(["DOOR_BLOCKED:desk+door:d1", "DOOR_BLOCKED:door:d1+lamp"]);
  });

  it("a room obstacle in the swing blocks the door", () => {
    const rad: Obstacle = { id: "rad", pos: { x: 1000, y: 400 }, rotDeg: 0, rect: { cx: 0, cy: 0, w: 400, d: 100 }, z0: 100, z1: 900 };
    expect(ids(validate(room({ doors: [door()], obstacles: [rad] }), [], specsOf()))).toEqual(["DOOR_BLOCKED:door:d1+obstacle:rad"]);
  });

  it("touching the swing, or overlapping it by less than the tolerance, does not block; 3 mm does", () => {
    // The open leaf's line is x = 1400 (the hinge side), and the swing lies at x <= 1400.
    // A 100 mm box centred at x has its left edge at x - 50.
    expect(ids(at(1450, 400))).toEqual([]); // left edge at 1400: touching
    expect(ids(at(1449, 400))).toEqual([]); // 1 mm into the swing
    expect(ids(at(1447, 400))).toEqual(["DOOR_BLOCKED:door:d1+s"]); // 3 mm into the swing
  });

  it("the swing is checked against the door's own height, not the room's ceiling", () => {
    const hung = spec("hung", "shelf", 600, 250, 30);
    const tall = door({ wall: 0, offset: 600, width: 800, hinge: "right", height: 2300 });
    expect(ids(validate(room({ doors: [tall] }), [wallItem("hung", 3, 3600, 2100)], specsOf(hung)))).toEqual(["DOOR_BLOCKED:door:d1+hung"]);
    const short = door({ wall: 0, offset: 600, width: 800, hinge: "right", height: 1800 });
    expect(ids(validate(room({ doors: [short] }), [wallItem("hung", 3, 3600, 2100)], specsOf(hung)))).toEqual([]);
  });

  it("an estimated room makes the warning unconfirmed; unconfirmed item dimensions do too", () => {
    expect(at(1350, 700, door(), room({ basis: "estimated" })).issues[0]!.basis).toBe("unconfirmed");
    const guessed = buildSpec("g", "desk", { w: fromListing(600), d: fromListing(600), h: fromListing(700) });
    const r = validate(room({ doors: [door()] }), [put("g", 1000, 400)], specsOf(guessed));
    expect(only(r, "DOOR_BLOCKED")).toEqual(["DOOR_BLOCKED:door:d1+g"]);
    expect(r.issues.find((i) => i.rule === "DOOR_BLOCKED")!.basis).toBe("unconfirmed"); // the default knee dimensions
  });

  it("several doors are checked independently", () => {
    const r = validate(room({ doors: [door(), door({ id: "d2", wall: 1, offset: 2000 })] }), [put("s", 1350, 700)], specsOf(small));
    expect(ids(r)).toEqual(["DOOR_BLOCKED:door:d1+s"]);
  });
});

describe("ROOM_CONFIG: malformed doors and windows are reported, not silently skipped", () => {
  // A valid entrance elsewhere, so each test below is about its one malformed opening (a room whose only
  // doors are malformed also has no usable entrance, which the walkway tests cover).
  const spare = door({ id: "spare", wall: 2, offset: 2000 });
  it("a door or window on a wall that does not exist", () => {
    const r = validate(room({ doors: [door({ wall: 9 }), spare], windows: [win({ wall: -1 })] }), [], specsOf());
    expect(ids(r)).toEqual(["ROOM_CONFIG:door:d1", "ROOM_CONFIG:window:w1"]);
    expect(r.issues.map((i) => i.config)).toEqual(["missing-wall", "missing-wall"]);
    expect(r.issues.every((i) => i.severity === "info" && i.basis === "confirmed")).toBe(true);
  });

  it("zero or negative size", () => {
    const r = validate(room({ doors: [door({ width: 0 }), spare], windows: [win({ top: 900 })] }), [], specsOf());
    expect(r.issues.map((i) => i.config)).toEqual(["invalid-size", "invalid-size"]);
    expect(ids(validate(room({ doors: [door({ height: 0 }), spare] }), [], specsOf()))).toEqual(["ROOM_CONFIG:door:d1"]);
  });

  it("an opening that runs past the end of its wall", () => {
    // Wall 0 is 4000 long: an 800 wide door centred at 3800 spans 3400..4200.
    expect(validate(room({ doors: [door({ offset: 3800 }), spare] }), [], specsOf()).issues[0]).toMatchObject({ rule: "ROOM_CONFIG", config: "past-wall-end" });
    expect(ids(validate(room({ doors: [door({ offset: 3600 }), spare] }), [], specsOf()))).toEqual([]); // ends exactly at the corner
    expect(ids(validate(room({ doors: [door({ offset: 400 }), spare] }), [], specsOf()))).toEqual([]);
    expect(ids(validate(room({ doors: [door({ offset: 300 }), spare] }), [], specsOf()))).toEqual(["ROOM_CONFIG:door:d1"]);
  });

  it("a malformed door is not checked for blocking, and the rest still are", () => {
    const r = validate(room({ doors: [door({ id: "bad", width: 0 }), door({ id: "ok" })] }), [put("s", 1350, 700)], specsOf(small));
    expect(ids(r)).toEqual(["DOOR_BLOCKED:door:ok+s", "ROOM_CONFIG:door:bad"]);
  });

  it("an opening overshooting its wall by 1 mm is fine (tolerance); by 3 mm it is reported, at either end", () => {
    expect(ids(validate(room({ doors: [door({ offset: 3601 }), spare] }), [], specsOf()))).toEqual([]);
    expect(ids(validate(room({ doors: [door({ offset: 3603 }), spare] }), [], specsOf()))).toEqual(["ROOM_CONFIG:door:d1"]);
    expect(ids(validate(room({ doors: [door({ offset: 399 }), spare] }), [], specsOf()))).toEqual([]);
    expect(ids(validate(room({ doors: [door({ offset: 397 }), spare] }), [], specsOf()))).toEqual(["ROOM_CONFIG:door:d1"]);
  });

  it("a door that runs past its wall is reported but not checked for blocking (its swing would be a guess)", () => {
    // Offset 3800 spans 3400..4200 on a 4000 wall; hinged at 4200 its swing would reach x 3400..4200: an item at (3700,300) is in it.
    const d = door({ offset: 3800, hinge: "right" });
    const r = validate(room({ doors: [d, spare] }), [put("s", 3700, 300)], specsOf(small));
    expect(ids(r)).toEqual(["ROOM_CONFIG:door:d1"]);
    // The same door moved fully inside the wall is checked.
    const ok = validate(room({ doors: [{ ...d, offset: 3500 }, spare] }), [put("s", 3400, 300)], specsOf(small));
    expect(ids(ok)).toEqual(["DOOR_BLOCKED:door:d1+s"]);
  });

  it("a valid room produces no ROOM_CONFIG", () => {
    expect(ids(validate(room({ doors: [door()], windows: [win()] }), [], specsOf()))).toEqual([]);
  });
});

describe("WINDOW_BLOCKED (advisory)", () => {
  const box = (id: string, w: number, d: number, h: number) => spec(id, "other", w, d, h);
  const w = win(); // x 1400..2600, sill 900, top 1900; the band is y 0..300
  const at = (s: ItemSpec, x: number, y: number, rot = 0) => validate(room({ windows: [w] }), [put(s.specId, x, y, rot)], specsOf(s));

  it("tall furniture within 300 mm of the window is flagged as info", () => {
    const wardrobe = box("wardrobe", 600, 600, 2000);
    const r = at(wardrobe, 2000, 500); // y 200..800 overlaps the band by 100
    expect(ids(r)).toEqual(["WINDOW_BLOCKED:wardrobe+window:w1"]);
    expect(r.issues[0]).toMatchObject({ layer: "access", severity: "info" });
  });

  it("is clear when low (below the sill), beside the window, or 300 mm or more away", () => {
    expect(ids(at(box("low", 600, 600, 800), 2000, 500))).toEqual([]); // lower than the sill
    expect(ids(at(box("tall", 600, 600, 2000), 1000, 500))).toEqual([]); // beside the window (x 700..1300)
    expect(ids(at(box("tall", 600, 600, 2000), 2000, 600))).toEqual([]); // starts exactly at 300
    expect(ids(at(box("tall", 600, 600, 2000), 2000, 599))).toEqual([]); // 1 mm
    expect(ids(at(box("tall", 600, 600, 2000), 2000, 597))).toEqual(["WINDOW_BLOCKED:tall+window:w1"]); // 3 mm
  });

  it("only the window's height range matters: a loft platform above the window's top is fine", () => {
    const loft = (clear: number) => spec("loft", "bed", 1000, 2000, 2300, { loftClear: confirmed(clear) });
    const r = (clear: number) => only(validate(room({ windows: [w] }), [put("loft", 2000, 1000)], specsOf(loft(clear))), "WINDOW_BLOCKED");
    expect(r(1900)).toEqual([]); // platform starts at the window's top
    expect(r(1500)).toEqual(["WINDOW_BLOCKED:loft+window:w1"]);
  });

  it("an item stacked in front of the window counts at its real height, wall-mounted items do not (they have their own rule)", () => {
    const desk = box("desk", 1000, 500, 750);
    const lamp = spec("lamp", "lamp", 200, 200, 400); // stands at 750..1150: inside the window's range
    const stacked: Placement = { id: "lamp", specId: "lamp", pos: { x: 0, y: 0 }, rotDeg: 0, base: { kind: "on", supportId: "desk", surfaceId: "top" } };
    const r = validate(room({ windows: [w] }), [put("desk", 2000, 250), stacked], specsOf(desk, lamp));
    expect(ids(r)).toEqual(["WINDOW_BLOCKED:lamp+window:w1"]);
    const shelf = spec("shelf", "shelf", 1000, 250, 30);
    const s = validate(room({ windows: [w] }), [wallItem("shelf", 0, 2000, 1500)], specsOf(shelf));
    expect(ids(s)).toEqual(["WALL_OPENING_CONFLICT:shelf+window:w1"]);
  });

  it("the band follows the window's wall and is 300 mm deep", () => {
    const b = windowBand(win({ wall: 1, offset: 2000 }), rect4k())!; // right wall x = 4000; interior is -x
    expect(Math.min(...b.map((p) => p.x))).toBe(3700);
    expect(Math.max(...b.map((p) => p.x))).toBe(4000);
    expect(Math.min(...b.map((p) => p.y))).toBe(1400);
    expect(Math.max(...b.map((p) => p.y))).toBe(2600);
    expect(windowBand(win({ wall: 8 }), rect4k())).toBeNull();
  });

  it("an estimated room makes the notice unconfirmed", () => {
    const r = validate(room({ windows: [w], basis: "estimated" }), [put("t", 2000, 500)], specsOf(box("t", 600, 600, 2000)));
    expect(r.issues[0]!.basis).toBe("unconfirmed");
  });
});

describe("determinism and symmetry with doors and windows", () => {
  const specs = specsOf(
    spec("dresser", "dresser", 1000, 500, 900), spec("wardrobe", "wardrobe", 1000, 500, 2000),
    spec("blk", "other", 600, 600, 2000), spec("shelf", "shelf", 600, 250, 30), spec("bed", "bed", 2000, 1000, 500),
  );
  const rad: Obstacle = { id: "rad", pos: { x: 3000, y: 300 }, rotDeg: 0, rect: { cx: 0, cy: 0, w: 600, d: 150 }, z0: 100, z1: 800 };
  const scene: Placement[] = [
    put("blk", 2000, 450), put("dresser", 1000, 700, 180), put("wardrobe", 3300, 1400, 90),
    wallItem("shelf", 3, 3600, 1500), put("bed", 2000, 3400, 0),
  ];
  const world = (): RoomGeometry =>
    room({
      obstacles: [rad],
      doors: [door({ offset: 700, hinge: "right" }), door({ id: "d2", wall: 1, offset: 3300, hinge: "left", entrance: false })],
      windows: [win({ wall: 0, offset: 2400, width: 1000 }), win({ id: "w2", wall: 2, offset: 1500 })],
    });

  it("is independent of the order of the placements", () => {
    const ref = JSON.stringify(validate(world(), scene, specs).issues);
    expect(JSON.parse(ref).length).toBeGreaterThan(3);
    for (let k = 1; k < scene.length; k++) {
      const rot = [...scene.slice(k), ...scene.slice(0, k)];
      expect(JSON.stringify(validate(world(), rot, specs).issues)).toBe(ref);
      expect(JSON.stringify(validate(world(), [...rot].reverse(), specs).issues)).toBe(ref);
    }
  });

  it("turning the whole room 90° (doors, windows, obstacle, items) gives the same issues", () => {
    const turn = (p: Vec2): Vec2 => ({ x: 4000 - p.y, y: p.x });
    const w = world();
    const turned: RoomGeometry = {
      ...w,
      obstacles: w.obstacles.map((o) => ({ ...o, pos: turn(o.pos), rotDeg: o.rotDeg + 90 })),
      doors: w.doors!.map((d) => ({ ...d, wall: (d.wall + 1) % 4 })),
      windows: w.windows!.map((x) => ({ ...x, wall: (x.wall + 1) % 4 })),
    };
    const items = scene.map((p): Placement => p.base?.kind === "wall"
      ? { ...p, base: { ...p.base, wall: (p.base.wall + 1) % 4 } }
      : { ...p, pos: turn(p.pos), rotDeg: p.rotDeg + 90 });
    const a = validate(w, scene, specs), b = validate(turned, items, specs);
    expect(ids(b)).toEqual(ids(a));
    expect(b.issues.map((i) => i.basis)).toEqual(a.issues.map((i) => i.basis));
  });

  it("an L-shaped room's doors use their own wall frames", () => {
    // Wall 2 runs from (4000,2000) to (2000,2000), with the interior to the north.
    const f = wallFrame(L, 2)!;
    expect(f.u.x).toBeCloseTo(-1, 9);
    expect(f.u.y).toBeCloseTo(0, 9);
    expect(f.n.x).toBeCloseTo(0, 9);
    expect(f.n.y).toBeCloseTo(-1, 9);
    // A door at offset 1000 is centred at x = 3000 and spans 2600..3400. Facing the wall from inside, "left" is
    // toward the end of the edge (decreasing x), so a left-hinged door is hinged at x = 2600 and opens north.
    const d = door({ wall: 2, offset: 1000, width: 800, hinge: "left" });
    const poly = doorSwing(d, L)!;
    expect(poly[0]!.x).toBeCloseTo(2600, 6);
    expect(poly[0]!.y).toBeCloseTo(2000, 6);
    expect(Math.max(...poly.map((p) => p.y))).toBeCloseTo(2000, 6);
    expect(Math.min(...poly.map((p) => p.y))).toBeCloseTo(1200, 6);
    // (3000,1700) is 500 from the hinge: inside the arc. (3380,1250) is 1019 away: clear.
    expect(ids(validate(room({ outline: L, doors: [d] }), [put("s", 3000, 1700)], specsOf(small)))).toEqual(["DOOR_BLOCKED:door:d1+s"]);
    expect(ids(validate(room({ outline: L, doors: [d] }), [put("s", 3380, 1250)], specsOf(small)))).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { buildSpec, fromListing, resolvePoses, validate } from "../src";
import type { Base, Category, ItemSpec, Placement, RoomGeometry, Vec2 } from "../src";

const rect4k = (): Vec2[] => [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
const L: Vec2[] = [
  { x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 2000 }, { x: 2000, y: 2000 }, { x: 2000, y: 4000 }, { x: 0, y: 4000 },
];
const room = (over: Partial<RoomGeometry> = {}): RoomGeometry => ({
  outline: rect4k(), ceiling: 2400, basis: "user-confirmed", obstacles: [], ...over,
});
const spec = (id: string, cat: Category, w: number, d: number, h: number): ItemSpec =>
  buildSpec(id, cat, { w: fromListing(w), d: fromListing(d), h: fromListing(h) });
const specsOf = (...s: ItemSpec[]) => new Map(s.map((x) => [x.specId, x]));
const floor = (id: string, x: number, y: number, rotDeg = 0, specId = id): Placement => ({ id, specId, pos: { x, y }, rotDeg });
const on = (id: string, supportId: string, x: number, y: number, specId = id, rotDeg = 0): Placement => ({
  id, specId, pos: { x, y }, rotDeg, base: { kind: "on", supportId, surfaceId: "top" },
});
const wall = (id: string, w: number, offset: number, mountZ: number, specId = id): Placement => ({
  id, specId, pos: { x: 0, y: 0 }, rotDeg: 0, base: { kind: "wall", wall: w, offset, mountZ },
});
const rules = (r: ReturnType<typeof validate>) => r.issues.map((i) => `${i.rule}:${i.items.join("+")}`);

// A 1200 x 600 desk (750 high) and a 300 x 300 x 400 lamp. The desk is an "other" box here so
// the whole footprint is solid; the stacking rules don't care what is underneath.
const base = specsOf(spec("desk", "other", 1200, 600, 750), spec("lamp", "lamp", 300, 300, 400), spec("pc", "other", 400, 400, 400));

describe("stacking (spec 22-26)", () => {
  it("22: a lamp on a desk is fine; two items overlapping on one desk collide", () => {
    expect(rules(validate(room(), [floor("desk", 2000, 2000), on("lamp", "desk", 0, 0)], base))).toEqual([]);
    expect(rules(validate(room(), [floor("desk", 2000, 2000), on("lamp", "desk", -300, 0), on("pc", "desk", 300, 0)], base))).toEqual([]);
    expect(rules(validate(room(), [floor("desk", 2000, 2000), on("lamp", "desk", 0, 0), on("pc", "desk", 100, 0)], base)))
      .toEqual(["COLLISION:lamp+pc"]);
  });

  it("22: the desk's own top never collides with what is sitting on it (touching only)", () => {
    const r = validate(room(), [floor("desk", 2000, 2000), on("lamp", "desk", 0, 0)], base);
    expect(r.issues).toEqual([]);
  });

  it("22: a lamp stacked on a desk still collides with a floor item that occupies the same height", () => {
    // A tall cabinet reaching above the desk top, standing where the lamp sits.
    const s = specsOf(...base.values(), spec("cab", "other", 500, 500, 1500));
    expect(rules(validate(room(), [floor("desk", 2000, 2000), on("lamp", "desk", 0, 0), floor("cab", 2000, 2000)], s)))
      .toContain("COLLISION:cab+lamp");
  });

  it("23: centre past the surface edge is UNSUPPORTED; partial overhang with the centre inside is fine", () => {
    // Surface half-width is 600. Centre at 650 is past the edge; 590 hangs 140 mm over but is balanced.
    const past = validate(room(), [floor("desk", 2000, 2000), on("lamp", "desk", 650, 0)], base);
    expect(rules(past)).toEqual(["UNSUPPORTED:lamp"]);
    expect(past.issues[0]).toMatchObject({ reason: "off-surface", cause: "desk" });
    expect(rules(validate(room(), [floor("desk", 2000, 2000), on("lamp", "desk", 590, 0)], base))).toEqual([]);
    // Exactly on the edge counts as on the surface.
    expect(rules(validate(room(), [floor("desk", 2000, 2000), on("lamp", "desk", 600, 0)], base))).toEqual([]);
  });

  it("23: an off-surface item is still checked geometrically (its position is known)", () => {
    const r = validate(room(), [floor("desk", 2000, 2000), on("lamp", "desk", 650, 0), on("pc", "desk", 650, 0)], base);
    expect(rules(r)).toContain("COLLISION:lamp+pc");
  });

  it("24: moving or rotating the support carries the stack", () => {
    const stack = (x: number, y: number, rot: number): Placement[] => [floor("desk", x, y, rot), on("lamp", "desk", 300, 0)];
    const world = (ps: Placement[]) => {
      const p = resolvePoses(ps, base, room()).get("lamp")!;
      if (!p.ok) throw new Error("unresolved");
      return { x: Math.round(p.pos.x), y: Math.round(p.pos.y), rot: Math.round(p.rotDeg), z: p.z };
    };
    expect(world(stack(1000, 1000, 0))).toEqual({ x: 1300, y: 1000, rot: 0, z: 750 });
    expect(world(stack(1500, 2500, 0))).toEqual({ x: 1800, y: 2500, rot: 0, z: 750 });
    expect(world(stack(1000, 1000, 90))).toEqual({ x: 1000, y: 1300, rot: 90, z: 750 });
    expect(world(stack(1000, 1000, 180))).toEqual({ x: 700, y: 1000, rot: 180, z: 750 });
  });

  it("24: the carried stack is re-checked at its new place", () => {
    const wallBox = spec("tall", "other", 400, 400, 1200);
    const s = specsOf(...base.values(), wallBox);
    const ps = (deskX: number) => [floor("desk", deskX, 2000), on("lamp", "desk", 300, 0), floor("tall", 2300, 2000)];
    // The tall box stands to the right of the desk; carrying the lamp over it collides.
    expect(rules(validate(room(), ps(1000), s))).toEqual([]);
    expect(rules(validate(room(), ps(2000), s))).toContain("COLLISION:lamp+tall");
  });

  it("25: a support deleted while an item still sits on it gives UNSUPPORTED and no crash", () => {
    const r = validate(room(), [on("lamp", "desk", 0, 0)], base);
    expect(rules(r)).toEqual(["UNSUPPORTED:lamp"]);
    expect(r.issues[0]).toMatchObject({ reason: "missing-support", cause: "desk" });
  });

  it("25: a surface id that doesn't exist on the support is UNSUPPORTED, not a crash", () => {
    const bad: Placement = { ...on("lamp", "desk", 0, 0), base: { kind: "on", supportId: "desk", surfaceId: "nope" } };
    const r = validate(room(), [floor("desk", 2000, 2000), bad], base);
    expect(r.issues[0]).toMatchObject({ rule: "UNSUPPORTED", reason: "missing-surface", cause: "desk" });
  });

  it("25: an item sat on a support that has no surfaces (a chair) is UNSUPPORTED", () => {
    const s = specsOf(...base.values(), spec("chair", "chair", 500, 500, 900));
    const r = validate(room(), [floor("chair", 2000, 2000), on("lamp", "chair", 0, 0)], s);
    expect(r.issues.find((i) => i.items[0] === "lamp")).toMatchObject({ reason: "missing-surface" });
  });

  it("26: a chain fridge > microwave > item taller than the ceiling is LOW_CLEARANCE against the ceiling", () => {
    const s = specsOf(spec("fridge", "fridge", 600, 600, 1800), spec("mw", "microwave", 450, 350, 300), spec("box", "other", 300, 300, 400));
    const chain = [floor("fridge", 2000, 2000), on("mw", "fridge", 0, 0), on("box", "mw", 0, 0)];
    // Tops: fridge 1800, microwave 2100, box 2500 > 2400.
    const r = validate(room(), chain, s);
    expect(rules(r)).toEqual(["LOW_CLEARANCE:box+ceiling"]);
    expect(r.issues[0]).toMatchObject({ measured: 2400, required: 2500 });
    expect(rules(validate(room({ ceiling: 2600 }), chain, s))).toEqual([]);
  });
});

describe("broken support chains (concurrent edits)", () => {
  const A = (id: string, supportId: string): Placement => on(id, supportId, 0, 0, "pc");
  const s = specsOf(...base.values());
  const reasons = (r: ReturnType<typeof validate>) => Object.fromEntries(r.issues.map((i) => [i.items[0], `${i.reason}<-${i.cause}`]));

  it("a 2-cycle terminates; both members are UNSUPPORTED with the lowest id as cause", () => {
    const r = validate(room(), [A("mw", "fridge"), A("fridge", "mw")], s);
    expect(rules(r)).toEqual(["UNSUPPORTED:fridge", "UNSUPPORTED:mw"]);
    expect(reasons(r)).toEqual({ fridge: "cycle<-fridge", mw: "cycle<-fridge" });
  });

  it("a 3-cycle and an item sitting on itself terminate too", () => {
    const three = validate(room(), [A("a", "b"), A("b", "c"), A("c", "a")], s);
    expect(reasons(three)).toEqual({ a: "cycle<-a", b: "cycle<-a", c: "cycle<-a" });
    const self = validate(room(), [A("x", "x")], s);
    expect(reasons(self)).toEqual({ x: "cycle<-x" });
  });

  it("an item resting on a cycle is flagged as a cascade from the cycle's root", () => {
    const r = validate(room(), [A("a", "b"), A("b", "a"), A("top", "a")], s);
    expect(reasons(r)).toEqual({ a: "cycle<-a", b: "cycle<-a", top: "cascade<-a" });
  });

  it("cascade: desk > monitor > webcam with the desk deleted flags both, naming the desk", () => {
    const r = validate(room(), [A("monitor", "desk"), A("webcam", "monitor")], s);
    expect(reasons(r)).toEqual({ monitor: "missing-support<-desk", webcam: "cascade<-desk" });
  });

  it("cascaded items produce no geometry issues, even with colliding stored positions", () => {
    // The webcam's stored local position would put it inside the cabinet if it were a floor position.
    const s2 = specsOf(...base.values(), spec("cab", "other", 4000, 4000, 3000));
    const orphan: Placement = on("webcam", "monitor", 2000, 2000, "pc");
    const r = validate(room(), [floor("cab", 2000, 2000), A("monitor", "desk"), orphan], s2);
    expect(r.issues.every((i) => i.rule === "UNSUPPORTED" || i.items.every((x) => x !== "webcam" && x !== "monitor"))).toBe(true);
    expect(rules(r).filter((x) => x.startsWith("UNSUPPORTED"))).toEqual(["UNSUPPORTED:monitor", "UNSUPPORTED:webcam"]);
  });

  it("a healthy stack next to a broken one is unaffected", () => {
    const r = validate(room(), [
      floor("desk", 1000, 1000), on("lamp", "desk", 0, 0),
      A("monitor", "ghost"), A("webcam", "monitor"),
    ], s);
    expect(rules(r)).toEqual(["UNSUPPORTED:monitor", "UNSUPPORTED:webcam"]);
  });

  it("a long chain resolves without a depth limit problem", () => {
    const ps: Placement[] = [floor("i0", 2000, 2000)];
    for (let i = 1; i < 500; i++) ps.push(on(`i${i}`, `i${i - 1}`, 0, 0, "lamp"));
    const poses = resolvePoses(ps, specsOf(spec("i0", "other", 600, 600, 1), spec("lamp", "other", 300, 300, 1)), room());
    expect([...poses.values()].every((p) => p.ok)).toBe(true);
  });

  it("the result does not depend on the order of the placements", () => {
    const ps = [
      A("a", "b"), A("b", "a"), A("top", "a"), A("monitor", "desk"), A("webcam", "monitor"),
      floor("desk2", 1000, 1000, 0, "desk"), on("lamp", "desk2", 0, 0),
    ];
    const ref = JSON.stringify(validate(room(), ps, s).issues);
    for (let k = 1; k < ps.length; k++) {
      const rotated = [...ps.slice(k), ...ps.slice(0, k)];
      expect(JSON.stringify(validate(room(), rotated, s).issues)).toBe(ref);
      expect(JSON.stringify(validate(room(), [...rotated].reverse(), s).issues)).toBe(ref);
    }
  });
});

describe("wall-mounted items (spec 33-37, 39)", () => {
  // Shelf 1000 wide, 250 deep, 30 thick. Wall 0 is the bottom wall (y = 0), so the back is flush at y = 0.
  const shelf = spec("shelf", "shelf", 1000, 250, 30);
  const dresser = spec("dresser", "dresser", 1000, 500, 900);
  const wardrobe = spec("wardrobe", "wardrobe", 1000, 500, 1600);
  const s = specsOf(shelf, dresser, wardrobe, ...base.values());
  // Floor items against the same wall: centre y = depth / 2, rotated 180° so their fronts face the room.

  it("33/34: a shelf at 1500 clears a 900 dresser but hits a 1600 wardrobe", () => {
    expect(rules(validate(room(), [floor("dresser", 2000, 250, 180), wall("shelf", 0, 2000, 1500)], s))).toEqual([]);
    expect(rules(validate(room(), [floor("wardrobe", 2000, 250, 180), wall("shelf", 0, 2000, 1500)], s)))
      .toEqual(["COLLISION:shelf+wardrobe"]);
  });

  it("33/34: the shelf must also be over the item along the wall to hit it", () => {
    expect(rules(validate(room(), [floor("wardrobe", 3200, 250, 180), wall("shelf", 0, 1000, 1500)], s))).toEqual([]);
  });

  it("every wall faces into the room, flush, and inside it (4 walls, rectangular room)", () => {
    for (let w = 0; w < 4; w++) {
      const r = validate(room(), [wall("shelf", w, 2000, 1000)], s);
      expect(rules(r)).toEqual([]);
      const pose = resolvePoses([wall("shelf", w, 2000, 1000)], s, room()).get("shelf")!;
      if (!pose.ok) throw new Error("unresolved");
      expect(pose.z).toBe(1000);
      // Centre is half a depth (125) in from the wall.
      const expected = [{ x: 2000, y: 125 }, { x: 3875, y: 2000 }, { x: 2000, y: 3875 }, { x: 125, y: 2000 }][w]!;
      // Wall 2 runs right-to-left, so an offset of 2000 is still the middle; wall 3 runs top-to-bottom.
      expect({ x: Math.round(pose.pos.x), y: Math.round(pose.pos.y) }).toEqual(expected);
    }
  });

  it("a shelf pushed 100 mm into the wall's inside, i.e. wrongly placed, would be caught as OUT_OF_ROOM", () => {
    // Offset puts the board 1000 wide at offset 300: from -200 to 800, so it pokes past the corner.
    expect(rules(validate(room(), [wall("shelf", 0, 300, 1000)], s))).toEqual(["OUT_OF_ROOM:shelf"]);
  });

  it("35: a shelf spanning a window is WALL_OPENING_CONFLICT; entirely above the top or beside it is fine", () => {
    const win = { id: "w1", wall: 0, offset: 2000, width: 1200, sill: 900, top: 1900 };
    const r = room({ windows: [win] });
    expect(rules(validate(r, [wall("shelf", 0, 2000, 1500)], s))).toEqual(["WALL_OPENING_CONFLICT:shelf+window:w1"]);
    expect(rules(validate(r, [wall("shelf", 0, 2000, 1900)], s))).toEqual([]); // starts at the window top
    expect(rules(validate(r, [wall("shelf", 0, 2000, 850)], s))).toEqual([]); // 30 thick, ends below the sill
    expect(rules(validate(r, [wall("shelf", 0, 700, 1500)], s))).toEqual([]); // beside it: 200..1200 vs 1400..2600
    expect(rules(validate(r, [wall("shelf", 2, 2000, 1500)], s))).toEqual([]); // another wall
  });

  it("35: a shelf over a door's opening conflicts, and one above the door height does not", () => {
    // The door opens outward here so only the opening conflict is in play; DOOR_BLOCKED has its own tests.
    const r = room({ doors: [{ id: "d1", wall: 0, offset: 2000, width: 900, height: 2000, hinge: "left", swing: "out", entrance: true }] });
    expect(rules(validate(r, [wall("shelf", 0, 2000, 1500)], s))).toEqual(["WALL_OPENING_CONFLICT:door:d1+shelf"]);
    expect(rules(validate(r, [wall("shelf", 0, 2000, 2050)], s))).toEqual([]);
  });

  it("36: a shelf longer than its wall segment in an L-room is OUT_OF_ROOM", () => {
    // Wall 2 runs from (4000,2000) to (2000,2000): 2000 mm long.
    const long = spec("long", "shelf", 2400, 250, 30);
    const fits = spec("fits", "shelf", 1500, 250, 30);
    const ls = specsOf(long, fits);
    expect(rules(validate(room({ outline: L }), [wall("long", 2, 1000, 1000)], ls))).toEqual(["OUT_OF_ROOM:long"]);
    expect(rules(validate(room({ outline: L }), [wall("fits", 2, 1000, 1000)], ls))).toEqual([]);
    // Same size, shifted past the end of the segment.
    expect(rules(validate(room({ outline: L }), [wall("fits", 2, 1500, 1000)], ls))).toEqual(["OUT_OF_ROOM:fits"]);
  });

  it("37: a shelf whose top is above the ceiling is LOW_CLEARANCE", () => {
    const r = validate(room(), [wall("shelf", 0, 2000, 2380)], s);
    expect(rules(r)).toEqual(["LOW_CLEARANCE:ceiling+shelf"]);
    expect(r.issues[0]).toMatchObject({ measured: 2400, required: 2410 });
    expect(rules(validate(room(), [wall("shelf", 0, 2000, 2370)], s))).toEqual([]);
  });

  it("39: an item stacked on a wall shelf follows it when the offset changes", () => {
    const at = (offset: number) => {
      const ps = [wall("shelf", 0, offset, 1200), on("lamp", "shelf", 100, 0)];
      const p = resolvePoses(ps, s, room()).get("lamp")!;
      if (!p.ok) throw new Error("unresolved");
      return { x: Math.round(p.pos.x), y: Math.round(p.pos.y), z: p.z };
    };
    // The shelf faces into the room, so its local x runs opposite to the wall direction on wall 0.
    expect(at(1500)).toEqual({ x: 1400, y: 125, z: 1230 });
    expect(at(2500)).toEqual({ x: 2400, y: 125, z: 1230 });
  });

  it("39: a stack on a shelf is re-checked where the shelf now is (it hits a shelf mounted above)", () => {
    const small = specsOf(...s.values(), spec("lamp2", "lamp", 200, 200, 400));
    const ps = (offset: number) => [
      wall("upper", 0, 3000, 1500, "shelf"), wall("shelf", 0, offset, 1200), on("lamp2", "shelf", 0, 0),
    ];
    // Lamp spans 1230..1630 and the upper board 1500..1530. They only meet when the lower shelf sits under it.
    expect(rules(validate(room(), ps(1000), small))).toEqual([]);
    expect(rules(validate(room(), ps(3000), small))).toEqual(["COLLISION:lamp2+upper"]);
  });

  it("a shelf whose wall index doesn't exist is UNSUPPORTED, not a crash", () => {
    const r = validate(room(), [wall("shelf", 9, 100, 1000)], s);
    expect(r.issues[0]).toMatchObject({ rule: "UNSUPPORTED", reason: "missing-wall", cause: "wall:9" });
  });

  it("a wall item needs a depth, and says so", () => {
    const noDepth: ItemSpec = { specId: "bad", category: "shelf", params: {}, walkable: false, solids: [] };
    expect(() => validate(room(), [wall("bad", 0, 100, 1000)], specsOf(noDepth))).toThrow(/needs a "d"/);
  });
});

describe("base defaults and unconfirmed basis", () => {
  it("a placement without a base is a floor item", () => {
    const s = specsOf(spec("a", "other", 500, 500, 500));
    const explicit: Base = { kind: "floor" };
    const ps = (b?: Base): Placement[] => [{ id: "a", specId: "a", pos: { x: 2000, y: 2000 }, rotDeg: 0, ...(b && { base: b }) }];
    expect(JSON.stringify(validate(room(), ps(), s))).toBe(JSON.stringify(validate(room(), ps(explicit), s)));
  });

  it("an estimated room makes shelf results unconfirmed", () => {
    const s = specsOf(spec("shelf", "shelf", 1000, 250, 30));
    const r = validate(room({ basis: "estimated" }), [wall("shelf", 0, 2000, 2380)], s);
    expect(r.issues[0]!.basis).toBe("unconfirmed");
  });
});

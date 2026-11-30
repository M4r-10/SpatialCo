import { buildSpec, confirmed } from "@spatialco/engine";
import type { Door, Obstacle, Placement, Vec2 } from "@spatialco/engine";
import { describe, expect, it } from "vitest";
import { CONTACT_MM, freeSpot, overlaps, refusal, slide } from "../src/model/collision";
import type { PlanDocument } from "../src/model/document";
import { roomProblems } from "../src/model/problems";
import { dragCommand } from "../src/view/drag";

const rect: Vec2[] = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }];
const box = (id: string, x: number, y: number, w = 400, d = 400, z0 = 0, z1 = 600): Obstacle => ({ id, pos: { x, y }, rotDeg: 0, rect: { cx: 0, cy: 0, w, d }, z0, z1 });
const door: Door = { id: "door", wall: 0, offset: 3000, width: 800, height: 2000, hinge: "left", swing: "in", entrance: true }; // hinge (3400, 0)
const plan = (obstacles: Obstacle[], over: { outline?: Vec2[]; doors?: Door[] } = {}): PlanDocument => ({
  name: "t", specs: {}, items: {},
  room: { outline: over.outline ?? rect, ceiling: 2600, basis: "user-confirmed", obstacles, doors: over.doors ?? [] },
});
const keys = (doc: PlanDocument, o: Obstacle) => [...overlaps(doc, o).keys()];

describe("what counts as overlapping", () => {
  const a = box("a", 1000, 1000), b = box("b", 2000, 1000);

  it("touching is fine, overlapping is not: walls and other obstacles", () => {
    const doc = plan([a, b]);
    expect(keys(doc, { ...a, pos: { x: 200, y: 1000 } })).toEqual([]); // flush against the left wall
    expect(keys(doc, { ...a, pos: { x: 198, y: 1000 } })).toEqual(["wall"]);
    expect(keys(doc, { ...a, pos: { x: 1600, y: 1000 } })).toEqual([]); // flush against b
    expect(keys(doc, { ...a, pos: { x: 1602, y: 1000 } })).toEqual(["obstacle:b"]);
  });

  it("height counts: something mounted above does not overlap", () => {
    const shelf = box("shelf", 1000, 1000, 400, 400, 600, 900);
    expect(keys(plan([a, shelf]), a)).toEqual([]); // a stops where the shelf starts
    expect(keys(plan([a, shelf]), { ...a, z1: 700 })).toEqual(["obstacle:shelf"]);
  });

  it("furniture counts, rugs do not", () => {
    const spec = (id: string, cat: "other" | "rug", h: number) => buildSpec(id, cat, { w: confirmed(500), d: confirmed(500), h: confirmed(h) });
    const item = (id: string): Placement => ({ id, specId: id, pos: { x: 1000, y: 1000 }, rotDeg: 0 });
    const doc: PlanDocument = { ...plan([a]), specs: { desk: spec("desk", "other", 700), mat: spec("mat", "rug", 10) }, items: { desk: item("desk"), mat: item("mat") } };
    expect(keys(doc, a)).toEqual(["item:desk"]);
  });

  it("a door that can't open past 15 degrees is blocked; a partly blocked one is allowed but listed", () => {
    // Hinge (3400, 0), slab 800 along -x. An obstacle whose underside edge is at height y is met at asin(y / 800).
    const doc = plan([], { doors: [door] });
    const at = (y0: number) => box("o", 2650, y0 + 100, 200, 200);
    expect(keys(doc, at(100))).toEqual(["door:door"]); // 7 degrees
    expect(keys(doc, at(300))).toEqual([]); // 22 degrees
    expect(roomProblems(plan([at(300)], { doors: [door] })).map((p) => p.text)).toContain("An obstacle stops the door at 22°.");
    expect(keys(plan([], { doors: [{ ...door, swing: "out" }] }), at(100))).toEqual([]);
  });

  it("a concave room: the notch is a wall too", () => {
    const L: Vec2[] = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 1500 }, { x: 2000, y: 1500 }, { x: 2000, y: 3000 }, { x: 0, y: 3000 }];
    expect(keys(plan([], { outline: L }), box("o", 2100, 1700))).toEqual(["wall"]);
    expect(keys(plan([], { outline: L }), box("o", 1800, 1700))).toEqual([]);
  });
});

describe("slide: stops at contact and slides along", () => {
  const a = box("a", 1000, 1000), b = box("b", 2000, 1000);

  it("stops flush against a wall, within half a millimetre", () => {
    const p = slide(plan([a]), a, { x: -900, y: 1000 });
    expect(p.x).toBeGreaterThan(200 - CONTACT_MM - 0.1);
    expect(p.x).toBeLessThan(200.1);
    expect(p.y).toBe(1000);
  });

  it("stops against another obstacle and cannot jump through it", () => {
    const p = slide(plan([a, b]), a, { x: 3500, y: 1000 });
    expect(p.x).toBeCloseTo(1600, 0);
  });

  it("slides along what it hits", () => {
    const along = slide(plan([a]), a, { x: -500, y: 2000 });
    expect(along.x).toBeCloseTo(200, 0);
    expect(along.y).toBeCloseTo(2000, 6);
  });

  it("gets past a thing once it has slid clear of it", () => {
    // Heading right and up past b: blocked in x until above b, then free to carry on.
    const p = slide(plan([a, b]), a, { x: 3000, y: 2600 });
    expect(p.y).toBeCloseTo(2600, 6);
    expect(p.x).toBeGreaterThan(2000);
    expect(keys(plan([a, b]), { ...a, pos: p })).toEqual([]);
  });

  it("lets something that is already stuck move out, but not into something new", () => {
    const stuck = box("a", 100, 1000); // through the left wall, as after moving a wall
    const freed = slide(plan([stuck]), stuck, { x: 1000, y: 1000 });
    expect(freed.x).toBeCloseTo(1000, 6);
    expect(freed.y).toBe(1000);
    const p = slide(plan([stuck, b]), stuck, { x: 3000, y: 1000 });
    expect(p.x).toBeCloseTo(1600, 0);
  });

  it("random drags can never leave an obstacle overlapping anything", () => {
    let seed = 7;
    const r = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    const L: Vec2[] = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 1800 }, { x: 2600, y: 1800 }, { x: 2600, y: 3000 }, { x: 0, y: 3000 }];
    let doc = plan([box("a", 500, 500), box("b", 1500, 500, 600, 300), box("c", 500, 2000, 300, 700), box("d", 1800, 2400)], { outline: L, doors: [door] });
    for (const o of doc.room.obstacles) expect(keys(doc, o)).toEqual([]);
    let stopped = 0;
    for (let i = 0; i < 400; i++) {
      const o = doc.room.obstacles[Math.floor(r() * doc.room.obstacles.length)]!;
      const target = { x: r() * 5000 - 500, y: r() * 4000 - 500 };
      const pos = slide(doc, o, target);
      if (Math.hypot(pos.x - target.x, pos.y - target.y) > 1) stopped++;
      const next = { ...o, pos };
      expect(keys(doc, next), `drag ${i}`).toEqual([]);
      doc = { ...doc, room: { ...doc.room, obstacles: doc.room.obstacles.map((x) => (x.id === o.id ? next : x)) } };
    }
    expect(stopped).toBeGreaterThan(100); // plenty of drags really did run into something
  });
});

describe("dragging and typing", () => {
  const a = box("a", 1000, 1000), b = box("b", 2000, 1000);

  it("a drag goes on from where the obstacle was a moment ago", () => {
    const doc = plan([a, b]);
    const drag = (to: Vec2, previous?: ReturnType<typeof dragCommand>["command"]) => dragCommand(doc, { type: "obstacle", id: "a" }, { x: 0, y: 0 }, to, previous ?? null).command!;
    const above = drag({ x: 0, y: 1500 });
    const over = drag({ x: 1000, y: 1500 }, above); // passes above b
    expect(over.type === "putObstacle" && over.obstacle.pos.x).toBeCloseTo(2000, -1);
    const down = drag({ x: 1000, y: 0 }, over); // coming down onto b: stops on top of it
    expect(down.type === "putObstacle" && down.obstacle.pos.y).toBeCloseTo(1400, 0);
  });

  it("raised obstacles cannot be dragged in 2D", () => {
    expect(dragCommand(plan([box("s", 1000, 1000, 400, 400, 1500, 1800)]), { type: "obstacle", id: "s" }, { x: 0, y: 0 }, { x: 500, y: 0 })).toEqual({});
  });

  it("a typed change that would overlap is refused with the reason", () => {
    const doc = plan([a, b]);
    expect(refusal(doc, { ...a, rect: { ...a.rect, w: 1600 }, pos: { x: 1600, y: 1000 } })).toMatch(/another obstacle/);
    expect(refusal(doc, { ...a, pos: { x: 50, y: 1000 } })).toMatch(/wall/);
    expect(refusal(doc, { ...a, z1: 900 })).toBeNull();
  });

  it("finds a free spot, or says there is none", () => {
    const big = box("new", 0, 0, 3900, 2900);
    expect(freeSpot(plan([]), big)).not.toBeNull();
    expect(freeSpot(plan([a]), big)).toBeNull();
  });
});

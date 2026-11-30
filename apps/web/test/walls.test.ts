import { wallFrame } from "@spatialco/engine";
import type { Door, Placement, Vec2 } from "@spatialco/engine";
import { describe, expect, it } from "vitest";
import { applyCommand } from "../src/model/document";
import type { PlanDocument } from "../src/model/document";
import { roomProblems } from "../src/model/problems";
import { createPlanStore } from "../src/model/store";
import { moveWall, outlineProblem, setWallLength, splitWall } from "../src/model/walls";
import type { WallEdit } from "../src/model/walls";

const P = (x: number, y: number): Vec2 => ({ x, y });
const rect = [P(0, 0), P(4000, 0), P(4000, 3000), P(0, 3000)];
const door = (over: Partial<Door> = {}): Door => ({ id: "door", wall: 0, offset: 1000, width: 800, height: 2000, hinge: "left", swing: "in", entrance: true, ...over });
const plan = (outline = rect, doors: Door[] = [], items: Record<string, Placement> = {}): PlanDocument => ({
  name: "t", specs: {}, items, room: { outline, ceiling: 2600, basis: "user-confirmed", obstacles: [], doors },
});
const ok = (e: WallEdit): PlanDocument => { if (!e.ok) throw new Error(e.reason); return e.doc; };
const refused = (e: WallEdit): string => { if (e.ok) throw new Error("expected a refusal"); return e.reason; };
/** Where an opening's centre is in the room. */
const where = (doc: PlanDocument, o: { wall: number; offset: number }): Vec2 => {
  const f = wallFrame(doc.room.outline, o.wall)!;
  return P(Math.round(f.a.x + f.u.x * o.offset), Math.round(f.a.y + f.u.y * o.offset));
};

describe("moveWall", () => {
  it("pushes a wall in (positive) or pulls it out, stretching its neighbours", () => {
    expect(ok(moveWall(plan(), 0, 500)).room.outline).toEqual([P(0, 500), P(4000, 500), P(4000, 3000), P(0, 3000)]);
    expect(ok(moveWall(plan(), 1, -200)).room.outline).toEqual([P(0, 0), P(4200, 0), P(4200, 3000), P(0, 3000)]);
    expect(ok(moveWall(plan(), 3, 100)).room.outline).toEqual([P(100, 0), P(4000, 0), P(4000, 3000), P(100, 3000)]);
  });

  it("keeps a door where it physically is when the wall's start corner moves, and carries it when its own wall moves", () => {
    const doc = plan(rect, [door()]); // centre at (1000, 0)
    const leftOut = ok(moveWall(doc, 3, -500)); // left wall out: wall 0 now starts at x = -500
    expect(where(leftOut, leftOut.room.doors![0]!)).toEqual(P(1000, 0));
    expect(leftOut.room.doors![0]!.offset).toBe(1500);
    const bottomIn = ok(moveWall(doc, 0, 300));
    expect(where(bottomIn, bottomIn.room.doors![0]!)).toEqual(P(1000, 300));
  });

  it("refuses to push through the far wall or past a corner, without changing anything", () => {
    expect(refused(moveWall(plan(), 0, 3000))).toMatch(/corner|nothing|cross/i);
    expect(refused(moveWall(plan(), 0, 3500))).toMatch(/corner/);
    expect(refused(moveWall(plan(), 9, 10))).toMatch(/No such wall/);
  });

  it("refuses a move that would make walls cross", () => {
    // A U shape: pushing the notch's floor down through the bottom wall.
    const U = [P(0, 0), P(3000, 0), P(3000, 3000), P(2000, 3000), P(2000, 1000), P(1000, 1000), P(1000, 3000), P(0, 3000)];
    expect(refused(moveWall(plan(U), 4, 1500))).toMatch(/cross|corner|inside out/);
    expect(ok(moveWall(plan(U), 4, 500)).room.outline[4]).toEqual(P(2000, 500));
  });
});

describe("splitWall: making and removing a step", () => {
  it("cuts a wall in two, then moving one part adds a short joining wall", () => {
    const cut = ok(splitWall(plan(), 0, 2500));
    expect(cut.room.outline).toEqual([P(0, 0), P(2500, 0), P(4000, 0), P(4000, 3000), P(0, 3000)]);
    const stepped = ok(moveWall(cut, 1, 600)); // push the right part in: a notch in the corner
    expect(stepped.room.outline).toEqual([P(0, 0), P(2500, 0), P(2500, 600), P(4000, 600), P(4000, 3000), P(0, 3000)]);
    expect(outlineProblem(stepped.room.outline)).toBeNull();
  });

  it("pushing the step flush again removes it and joins the walls", () => {
    const stepped = ok(moveWall(ok(splitWall(plan(), 0, 2500)), 1, 600));
    const flat = ok(moveWall(stepped, 2, -600));
    expect(flat.room.outline).toEqual(rect);
  });

  it("makes an alcove from two cuts, keeping a door on each part where it was", () => {
    let doc = plan(rect, [door({ id: "a", offset: 500 }), door({ id: "b", offset: 3500 })]);
    doc = ok(splitWall(doc, 0, 1200));
    doc = ok(splitWall(doc, 1, 1500)); // the middle part runs x 1200..2700
    expect(doc.room.doors!.map((d) => d.wall)).toEqual([0, 2]);
    expect(doc.room.doors!.map((d) => where(doc, d))).toEqual([P(500, 0), P(3500, 0)]);
    const alcove = ok(moveWall(doc, 1, -400)); // pull the middle out
    expect(alcove.room.outline).toHaveLength(8);
    expect(alcove.room.doors!.map((d) => where(alcove, d))).toEqual([P(500, 0), P(3500, 0)]);
    expect(outlineProblem(alcove.room.outline)).toBeNull();
  });

  it("refuses to remove a wall that has a door on it", () => {
    const stepped = ok(moveWall(ok(splitWall(plan(), 0, 2500)), 1, 600)); // wall 1 is the 600 long joining wall
    const withDoor = { ...stepped, room: { ...stepped.room, doors: [door({ wall: 1, offset: 300, width: 400 })] } };
    expect(refused(moveWall(withDoor, 2, -600))).toMatch(/door, window or shelf/);
  });

  it("refuses to cut through a door or window, but allows a cut right at its edge", () => {
    const doc = plan(rect, [door()]); // 600..1400
    expect(refused(splitWall(doc, 0, 1000))).toMatch(/through a door or window/);
    expect(refused(splitWall(doc, 0, 601))).toMatch(/through/);
    expect(ok(splitWall(doc, 0, 600)).room.doors![0]).toMatchObject({ wall: 1, offset: 400 });
    expect(ok(splitWall(doc, 0, 1400)).room.doors![0]).toMatchObject({ wall: 0, offset: 1000 });
    expect(splitWall(doc, 1, 1000).ok).toBe(true); // another wall
  });

  it("refuses a cut outside the wall", () => {
    for (const d of [0, -5, 4000, 5000, NaN]) expect(refused(splitWall(plan(), 0, d))).toMatch(/inside the wall/);
  });
});

describe("setWallLength", () => {
  it("keeps the start corner and moves the far end, whichever way the wall runs", () => {
    expect(ok(setWallLength(plan(), 0, 5000)).room.outline).toEqual([P(0, 0), P(5000, 0), P(5000, 3000), P(0, 3000)]);
    expect(ok(setWallLength(plan(), 1, 2000)).room.outline).toEqual([P(0, 0), P(4000, 0), P(4000, 2000), P(0, 2000)]);
    expect(ok(setWallLength(plan(), 2, 3500)).room.outline).toEqual([P(500, 0), P(4000, 0), P(4000, 3000), P(500, 3000)]);
    expect(ok(setWallLength(plan(), 3, 2500)).room.outline).toEqual([P(0, 500), P(4000, 500), P(4000, 3000), P(0, 3000)]);
  });

  it("gives every wall of a stepped room exactly the typed length", () => {
    const stepped = ok(moveWall(ok(splitWall(plan(), 0, 2500)), 1, 600));
    stepped.room.outline.forEach((a, i) => {
      const f = wallFrame(stepped.room.outline, i)!;
      const edit = setWallLength(stepped, i, f.len + 100);
      if (!edit.ok) return;
      expect(wallFrame(edit.doc.room.outline, i)!.len).toBeCloseTo(f.len + 100, 6);
      expect(edit.doc.room.outline[i]).toEqual(a);
    });
  });

  it("slides only the cut point between two parts of a split wall", () => {
    const cut = ok(splitWall(plan(), 0, 2500));
    expect(ok(setWallLength(cut, 0, 3000)).room.outline).toEqual([P(0, 0), P(3000, 0), P(4000, 0), P(4000, 3000), P(0, 3000)]);
    expect(refused(setWallLength(cut, 0, 4000))).toMatch(/longer/);
  });

  it("refuses zero, negative and non-numbers", () => {
    for (const l of [0, -100, NaN]) expect(setWallLength(plan(), 0, l).ok).toBe(false);
  });
});

describe("wall-hung items stay on their wall", () => {
  it("is renumbered with its wall", () => {
    const shelf: Placement = { id: "s", specId: "s", pos: P(0, 0), rotDeg: 0, base: { kind: "wall", wall: 1, offset: 1000, mountZ: 1500 } };
    const doc = ok(splitWall(plan(rect, [], { s: shelf }), 0, 2000));
    expect(doc.items.s!.base).toMatchObject({ wall: 2, offset: 1000, mountZ: 1500 });
  });
});

describe("commands for the room", () => {
  it("adds, replaces and removes doors, windows and obstacles; refused wall edits leave the document alone", () => {
    let doc = plan();
    doc = applyCommand(doc, { type: "putDoor", door: door() });
    doc = applyCommand(doc, { type: "putWindow", window: { id: "w", wall: 2, offset: 2000, width: 1000, sill: 900, top: 1900 } });
    doc = applyCommand(doc, { type: "putObstacle", obstacle: { id: "o", pos: P(500, 500), rotDeg: 0, rect: { cx: 0, cy: 0, w: 200, d: 200 }, z0: 0, z1: 500 } });
    expect(applyCommand(doc, { type: "putDoor", door: door() })).toBe(doc);
    const wider = applyCommand(doc, { type: "putDoor", door: door({ width: 900 }) });
    expect(wider.room.doors).toHaveLength(1);
    expect(wider.room.doors![0]!.width).toBe(900);
    expect(applyCommand(doc, { type: "removeFixture", id: "nope" })).toBe(doc);
    for (const id of ["door", "w", "o"]) doc = applyCommand(doc, { type: "removeFixture", id });
    expect([doc.room.doors, doc.room.windows, doc.room.obstacles]).toEqual([[], [], []]);
    expect(applyCommand(doc, { type: "moveWall", wall: 0, delta: 99999 })).toBe(doc);
    expect(applyCommand(doc, { type: "moveWall", wall: 0, delta: 0 })).toBe(doc);
  });
});

describe("roomProblems", () => {
  it("is empty for a good room, and names what a change broke without undoing it", () => {
    const doc = plan(rect, [door()]);
    expect(roomProblems(doc)).toEqual([]);
    const short = ok(setWallLength(doc, 0, 1200)); // the door reaches 1400
    expect(roomProblems(short).map((p) => p.text)).toContain("The door runs past the end of its wall.");
    expect(roomProblems(plan(rect, [])).map((p) => p.text)).toContain("The room has no entrance door.");
  });

  it("flags overlapping openings and obstacles outside the room", () => {
    let doc = plan(rect, [door()]);
    doc = applyCommand(doc, { type: "putWindow", window: { id: "w", wall: 0, offset: 1500, width: 600, sill: 900, top: 1900 } });
    doc = applyCommand(doc, { type: "putObstacle", obstacle: { id: "o", pos: P(4000, 500), rotDeg: 0, rect: { cx: 0, cy: 0, w: 200, d: 200 }, z0: 0, z1: 500 } });
    expect(roomProblems(doc).map((p) => p.target).sort()).toEqual(["o", "w"]);
  });
});

describe("random edit sequences", () => {
  function rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  it("300 sequences of 25 edits keep the room closed, square and uncrossed, never lose a door, and undo restores it", () => {
    let accepted = 0, turnedAway = 0, mostWalls = 0, removed = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed);
      const start = plan(rect, [door({ id: "a", offset: 1000 }), door({ id: "b", wall: 2, offset: 2000 })]);
      const store = createPlanStore(start);
      for (let step = 0; step < 25; step++) {
        const doc = store.getState().doc, n = doc.room.outline.length;
        const wall = Math.floor(r() * n), len = wallFrame(doc.room.outline, wall)!.len;
        const roll = r();
        // Moves by multiples of 100 make steps land flush often, which exercises removing them.
        const edit = roll < 0.25 ? splitWall(doc, wall, Math.round((len * (0.2 + 0.6 * r())) / 100) * 100)
          : roll < 0.8 ? moveWall(doc, wall, (Math.floor(r() * 13) - 6) * 100)
          : setWallLength(doc, wall, Math.round((len + (r() - 0.5) * 1500) / 100) * 100);
        if (!edit.ok) { turnedAway++; continue; }
        accepted++;
        const next = edit.doc.room;
        expect(outlineProblem(next.outline), `seed ${seed} step ${step}`).toBeNull();
        expect(next.doors!.map((d) => d.id)).toEqual(["a", "b"]);
        for (const d of next.doors!) expect(d.wall >= 0 && d.wall < next.outline.length && Number.isFinite(d.offset)).toBe(true);
        if (next.outline.length < n) removed++;
        mostWalls = Math.max(mostWalls, next.outline.length);
        store.dispatch({ type: "setRoom", room: next });
      }
      while (store.getState().canUndo) store.undo();
      expect(store.getState().doc).toBe(start);
    }
    // The test only means something if all these actually happened.
    expect(accepted).toBeGreaterThan(3000);
    expect(turnedAway).toBeGreaterThan(300);
    expect(mostWalls).toBeGreaterThanOrEqual(10);
    expect(removed).toBeGreaterThan(20);
  });
});

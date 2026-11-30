import { buildSpec, confirmed, resolvePoses } from "@spatialco/engine";
import type { ItemSpec, Placement } from "@spatialco/engine";
import { describe, expect, it, vi } from "vitest";
import { applyCommand } from "../src/model/document";
import type { PlanDocument } from "../src/model/document";
import { createPlanStore } from "../src/model/store";

const spec = (id: string, w = 500, d = 500, h = 500): ItemSpec => buildSpec(id, "other", { w: confirmed(w), d: confirmed(d), h: confirmed(h) });
const put = (id: string, x: number, y: number, specId = id): Placement => ({ id, specId, pos: { x, y }, rotDeg: 0 });
const empty = (): PlanDocument => ({
  name: "t", specs: {}, items: {},
  room: { outline: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }], ceiling: 2600, basis: "user-confirmed", obstacles: [] },
});
const add = (id: string, x = 1000, y = 1000) => ({ type: "addItem" as const, spec: spec(id), item: put(id, x, y) });

describe("applyCommand", () => {
  it("adds, moves and removes without touching the old document", () => {
    const a = empty();
    const b = applyCommand(a, add("box"));
    expect(Object.keys(b.items)).toEqual(["box"]);
    expect(a.items).toEqual({});
    expect(b.room).toBe(a.room); // unchanged parts are shared
    const c = applyCommand(b, { type: "placeItem", id: "box", pos: { x: 2000, y: 1500 }, rotDeg: 90 });
    expect(c.items.box).toMatchObject({ pos: { x: 2000, y: 1500 }, rotDeg: 90 });
    expect(b.items.box!.pos).toEqual({ x: 1000, y: 1000 });
    expect(applyCommand(c, { type: "removeItem", id: "box" }).items).toEqual({});
  });

  it("returns the same object for commands that change nothing", () => {
    const doc = applyCommand(empty(), add("box"));
    expect(applyCommand(doc, add("box"))).toBe(doc); // duplicate id
    expect(applyCommand(doc, { type: "removeItem", id: "nope" })).toBe(doc);
    expect(applyCommand(doc, { type: "placeItem", id: "nope", pos: { x: 0, y: 0 }, rotDeg: 0 })).toBe(doc);
    expect(applyCommand(doc, { type: "placeItem", id: "box", pos: { x: 1000, y: 1000 }, rotDeg: 0 })).toBe(doc);
    expect(applyCommand(doc, { type: "setRoom", room: doc.room })).toBe(doc);
    expect(applyCommand(doc, { type: "addItem", spec: spec("x"), item: put("y", 0, 0, "other-spec") })).toBe(doc);
  });

  it("removing a support drops what sat on it to the floor where it was, and keeps higher items on their own support", () => {
    let doc = empty();
    doc = applyCommand(doc, { type: "addItem", spec: spec("table", 1000, 1000, 700), item: { ...put("table", 2000, 2000), rotDeg: 90 } });
    doc = applyCommand(doc, { type: "addItem", spec: spec("tray", 400, 400, 50), item: { ...put("tray", 200, 0), base: { kind: "on", supportId: "table", surfaceId: "top" } } });
    doc = applyCommand(doc, { type: "addItem", spec: spec("cup", 100, 100, 100), item: { ...put("cup", 0, 0), base: { kind: "on", supportId: "tray", surfaceId: "top" } } });
    const poses = (d: PlanDocument) => resolvePoses(Object.values(d.items), new Map(Object.entries(d.specs)), d.room);
    const before = poses(doc).get("tray")!;
    const after = applyCommand(doc, { type: "removeItem", id: "table" });
    expect(after.items.tray!.base).toEqual({ kind: "floor" });
    expect(before.ok && after.items.tray!.pos).toEqual(before.ok && before.pos); // (2000, 2200): turned with the table
    expect(after.items.tray!.pos).toEqual({ x: 2000, y: 2200 });
    expect(after.items.tray!.rotDeg).toBe(90);
    expect(after.items.cup!.base).toMatchObject({ kind: "on", supportId: "tray" });
    expect([...poses(after).values()].every((p) => p.ok)).toBe(true);
  });
});

describe("plan store: undo and redo", () => {
  it("walks back and forth through changes", () => {
    const store = createPlanStore(empty());
    expect(store.getState()).toMatchObject({ canUndo: false, canRedo: false });
    store.dispatch(add("a"));
    store.dispatch(add("b"));
    store.undo();
    expect(Object.keys(store.getState().doc.items)).toEqual(["a"]);
    expect(store.getState()).toMatchObject({ canUndo: true, canRedo: true });
    store.undo();
    expect(store.getState().doc.items).toEqual({});
    store.redo();
    store.redo();
    expect(Object.keys(store.getState().doc.items)).toEqual(["a", "b"]);
    expect(store.getState().canRedo).toBe(false);
  });

  it("a new change throws away what was undone; a no-op does not", () => {
    const store = createPlanStore(empty());
    store.dispatch(add("a"));
    store.undo();
    store.dispatch({ type: "removeItem", id: "nope" });
    expect(store.getState().canRedo).toBe(true);
    store.dispatch(add("b"));
    expect(store.getState().canRedo).toBe(false);
    store.redo();
    expect(Object.keys(store.getState().doc.items)).toEqual(["b"]);
  });

  it("does nothing past either end, and keeps at most `limit` steps", () => {
    const store = createPlanStore(empty(), 2);
    const first = store.getState();
    store.undo();
    store.redo();
    expect(store.getState()).toBe(first);
    for (const id of ["a", "b", "c"]) store.dispatch(add(id));
    store.undo();
    store.undo();
    store.undo();
    expect(Object.keys(store.getState().doc.items)).toEqual(["a"]);
  });

  it("tells subscribers only about real changes, until they unsubscribe; state identity is stable in between", () => {
    const store = createPlanStore(empty());
    const heard = vi.fn();
    const stop = store.subscribe(heard);
    expect(store.getState()).toBe(store.getState());
    store.dispatch(add("a"));
    store.dispatch(add("a"));
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    store.undo();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { overlaps } from "../src/model/collision";
import { applyCommand } from "../src/model/document";
import { demoRoom } from "../src/sample";
import { freeId, Inspector, newDoor, newObstacle, newWindow, showLength } from "../src/view/Inspector";
import { dragCommand, dragLabel, SNAP_MM } from "../src/view/drag";
import type { Selection } from "../src/view/selection";

const html = (selection: Selection, doc = demoRoom()) => renderToStaticMarkup(
  <Inspector doc={doc} selection={selection} dispatch={() => {}} onSelect={() => {}} onRefused={() => {}} />,
);

describe("inspector", () => {
  it("offers actions, and only the numbers a flat drawing can't show", () => {
    expect(html(null)).toContain("Add obstacle");
    expect(html(null)).not.toContain("<input");
    expect(html({ type: "wall", index: 0 })).toContain("Add window");
    const door = html({ type: "door", id: "door" });
    for (const label of ["Hinge side", "Door slab width", "Height"]) expect(door).toContain(label);
    const win = html({ type: "window", id: "window" });
    expect(win).toContain("Floor to sill");
    // Lengths along the floor are typed on the drawing instead.
    for (const panel of [door, win]) expect(panel).not.toMatch(/Opening width|From the wall/);
  });

  it("keeps an obstacle's height and world position here, and does not edit raised ones", () => {
    const doc = demoRoom();
    const o = { ...newObstacle(doc)!, pos: { x: 22 * 25.4, y: 56 * 25.4 }, rotDeg: 30 };
    const withIt = { ...doc, room: { ...doc.room, obstacles: [o] } };
    const moved = applyCommand(withIt, { type: "moveWall", wall: 5, delta: -10 * 25.4 }); // the left wall, pulled out
    expect(moved.room.obstacles).toEqual(withIt.room.obstacles);
    for (const d of [withIt, moved]) {
      const panel = html({ type: "obstacle", id: o.id }, d);
      expect(panel).toContain("How tall");
      expect(panel).not.toContain("underside");
      for (const value of ['value="22&quot;"', 'value="56&quot;"', 'value="30"']) expect(panel).toContain(value);
    }
    const raised = html({ type: "obstacle", id: o.id }, { ...doc, room: { ...doc.room, obstacles: [{ ...o, z0: 1000, z1: 1300 }] } });
    expect(raised).toContain("3D planner");
    expect(raised).not.toContain("How tall");
  });

  it("falls back to nothing selected when the selection no longer exists", () => {
    for (const s of [{ type: "wall", index: 99 }, { type: "door", id: "gone" }, { type: "obstacle", id: "gone" }] as const) {
      expect(html(s)).toContain("Add obstacle");
    }
  });

  it("makes new fixtures with unused ids that fit their wall, and obstacles in free space", () => {
    const doc = demoRoom();
    const { room } = doc;
    expect(newDoor(room, 0).id).toBe("door-2");
    expect(newWindow(room, 0).id).toBe("window-2");
    const first = newObstacle(doc)!;
    expect(first.z0).toBe(0);
    const withFirst = { ...doc, room: { ...room, obstacles: [first] } };
    const second = newObstacle(withFirst)!;
    expect(second.id).toBe("obstacle-2");
    expect(overlaps({ ...withFirst, room: { ...room, obstacles: [first, second] } }, second).size).toBe(0);
    const short = newDoor(room, 2); // the 20 inch wall
    expect(short.width).toBeCloseTo(20 * 25.4, 0);
    expect(short.offset - short.width / 2).toBeCloseTo(0, 6);
    expect(showLength(1085.85)).toBe('42 3/4"');
  });
});

describe("dragging", () => {
  const doc = demoRoom();
  const to = (pick: Parameters<typeof dragCommand>[1], dx: number, dy: number) => dragCommand(doc, pick, { x: 100, y: 100 }, { x: 100 + dx, y: 100 + dy });
  const IN = 25.4;

  it("a wall counts only movement across it, positive toward the inside, in 1/8 inch steps", () => {
    expect(to({ type: "wall", index: 0 }, 800, 254).command).toMatchObject({ type: "moveWall", wall: 0, delta: expect.closeTo(254, 9) }); // bottom wall, dragged up
    expect(to({ type: "wall", index: 3 }, 254, 900).command).toMatchObject({ delta: expect.closeTo(-254, 9) }); // right wall, pulled out
    const { command } = to({ type: "wall", index: 0 }, 0, 100);
    expect(command?.type === "moveWall" && command.delta / SNAP_MM).toBeCloseTo(Math.round(100 / SNAP_MM), 9);
    expect(to({ type: "wall", index: 0 }, 0, 1e6)).toEqual({ refused: expect.stringMatching(/corner/) });
  });

  it("a door or window slides along its wall and stops at the ends", () => {
    // The door is on the right wall (running up), 32 wide, centred 60 from its start on a 100 inch wall.
    const door = (dy: number) => { const c = to({ type: "door", id: "door" }, 999, dy).command; return c?.type === "putDoor" ? c.door.offset / IN : NaN; };
    expect(door(10 * IN)).toBeCloseTo(70, 1);
    expect(door(1e6)).toBeCloseTo(84, 1);
    expect(door(-1e6)).toBeCloseTo(16, 1);
    // The window is on the top wall, which runs right to left.
    const win = to({ type: "window", id: "window" }, -10 * IN, 500).command;
    expect(win?.type === "putWindow" && win.window.offset / IN).toBeCloseTo(80, 1);
  });

  it("an obstacle moves with the pointer when nothing is in the way, and things that are gone do nothing", () => {
    const withBox = { ...doc, room: { ...doc.room, obstacles: [newObstacle(doc)!] } };
    const start = withBox.room.obstacles[0]!.pos;
    const c = dragCommand(withBox, { type: "obstacle", id: "obstacle" }, { x: 0, y: 0 }, { x: 254, y: -127 }).command;
    expect(c?.type === "putObstacle" && c.obstacle.pos.x - start.x).toBeCloseTo(254, 6);
    expect(c?.type === "putObstacle" && c.obstacle.pos.y - start.y).toBeCloseTo(-127, 6);
    expect(to({ type: "door", id: "gone" }, 10, 10)).toEqual({});
    expect(to({ type: "wall", index: 99 }, 10, 10)).toEqual({});
  });
});

describe("the label shown while dragging", () => {
  const doc = demoRoom();
  const IN = 25.4;
  it("says how far a wall moved and how long the side wall becomes", () => {
    // Bottom wall pushed in 10 inches: the left wall beside it goes from 140 to 130.
    expect(dragLabel(doc, { type: "moveWall", wall: 0, delta: 10 * IN })).toBe('moved 10" inward · side wall 130"');
    expect(dragLabel(doc, { type: "moveWall", wall: 0, delta: -10 * IN })).toBe('moved 10" outward · side wall 150"');
  });
  it("says where a door or obstacle is", () => {
    const door = doc.room.doors![0]!;
    expect(dragLabel(doc, { type: "putDoor", door: { ...door, offset: 30 * IN } })).toMatch(/^1[34][^ ]*( \d\/\d")? from the corner$/);
    const o = { ...newObstacle(doc)!, pos: { x: 22 * IN, y: 56 * IN } };
    expect(dragLabel(doc, { type: "putObstacle", obstacle: o })).toBe('X 22", Y 56"');
  });
});

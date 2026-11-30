import type { Door } from "@spatialco/engine";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { demoRoom } from "../src/sample";
import { PlanView } from "../src/view/PlanView";
import { doorSymbol, itemShapes, windowSegment } from "../src/view/scene";
import { fitView, MAX_SCALE, MIN_SCALE, pan, screenToWorld, worldToScreen, zoomAt } from "../src/view/transform";

const square = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];

describe("screen transform", () => {
  const view = { scale: 0.1, tx: 50, ty: 500 };

  it("flips y: further up in the room is higher on screen (smaller y)", () => {
    expect(worldToScreen(view, { x: 0, y: 0 })).toEqual({ x: 50, y: 500 });
    expect(worldToScreen(view, { x: 1000, y: 2000 })).toEqual({ x: 150, y: 300 });
  });

  it("round-trips", () => {
    const p = { x: 1234, y: -567 };
    const back = screenToWorld(view, worldToScreen(view, p));
    expect(back.x).toBeCloseTo(p.x, 9);
    expect(back.y).toBeCloseTo(p.y, 9);
  });

  it("fits the room centred inside the padding, in wide and tall windows", () => {
    for (const size of [{ width: 1000, height: 500 }, { width: 400, height: 900 }]) {
      const v = fitView(square, size, 50);
      const corners = square.map((p) => worldToScreen(v, p));
      const xs = corners.map((c) => c.x), ys = corners.map((c) => c.y);
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(50 - 1e-9);
      expect(Math.max(...ys)).toBeLessThanOrEqual(size.height - 50 + 1e-9);
      expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(size.width / 2, 9);
      expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(size.height / 2, 9);
      expect(v.scale).toBeCloseTo((Math.min(size.width, size.height) - 100) / 4000, 9);
    }
  });

  it("zooms about the cursor, within limits, and pans", () => {
    const at = { x: 320, y: 210 };
    const before = screenToWorld(view, at);
    const zoomed = zoomAt(view, at, 1.7);
    expect(zoomed.scale).toBeCloseTo(0.17, 9);
    expect(screenToWorld(zoomed, at).x).toBeCloseTo(before.x, 6);
    expect(screenToWorld(zoomed, at).y).toBeCloseTo(before.y, 6);
    expect(zoomAt(view, at, 1e9).scale).toBe(MAX_SCALE);
    expect(zoomAt(view, at, 1e-9).scale).toBe(MIN_SCALE);
    expect(pan(view, 10, -5)).toEqual({ scale: 0.1, tx: 60, ty: 495 });
  });
});

describe("what gets drawn", () => {
  const door: Door = { id: "d", wall: 0, offset: 1000, width: 800, height: 2000, hinge: "left", swing: "in", entrance: true };

  it("a left-hinged door in the bottom wall is hinged where the engine says, on the right-hand side of the screen", () => {
    const s = doorSymbol(door, square)!;
    expect(s.opening).toEqual([{ x: 600, y: 0 }, { x: 1400, y: 0 }]);
    expect(s.leaf![0].x).toBeCloseTo(1400, 6);
    expect(s.leaf![1].x).toBeCloseTo(1400, 6);
    expect(s.leaf![1].y).toBeCloseTo(800, 6); // into the room
    const v = fitView(square, { width: 800, height: 800 });
    expect(worldToScreen(v, s.leaf![0]).x).toBeGreaterThan(worldToScreen(v, s.opening[0]).x);
    expect(worldToScreen(v, s.leaf![1]).y).toBeLessThan(worldToScreen(v, s.leaf![0]).y); // upward on screen
  });

  it("draws the measured leaf width, and no swing for an outward door", () => {
    expect(doorSymbol({ ...door, leafWidth: 900 }, square)!.leaf![1].y).toBeCloseTo(900, 6);
    expect(doorSymbol({ ...door, swing: "out" }, square)).toMatchObject({ swing: null, leaf: null });
    expect(doorSymbol({ ...door, wall: 9 }, square)).toBeNull();
  });

  it("places windows on their wall", () => {
    expect(windowSegment({ id: "w", wall: 1, offset: 2000, width: 1000, sill: 900, top: 1900 }, square)).toEqual([{ x: 4000, y: 1500 }, { x: 4000, y: 2500 }]);
  });

  it("draws items at their turned footprint, lowest first, and leaves out ones with nothing to stand on", () => {
    const doc = demoRoom();
    const shapes = itemShapes(doc);
    expect(shapes.map((s) => s.id)).toEqual(["bed", "desk"]);
    const xs = shapes[1]!.corners.map((c) => c.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(doc.specs.desk!.params.w!.value, 6);
    const orphan = { ...doc, items: { ...doc.items, desk: { ...doc.items.desk!, base: { kind: "on" as const, supportId: "ghost", surfaceId: "top" } } } };
    expect(itemShapes(orphan).map((s) => s.id)).toEqual(["bed"]);
  });

  it("draws raised obstacles for reference only: dashed and not clickable", () => {
    const doc = demoRoom();
    const box = (id: string, z0: number) => ({ id, pos: { x: 1000, y: 2000 }, rotDeg: 0, rect: { cx: 0, cy: 0, w: 300, d: 300 }, z0, z1: z0 + 300 });
    const html = renderToStaticMarkup(<PlanView doc={{ ...doc, room: { ...doc.room, obstacles: [box("floor", 0), box("shelf", 1500)] } }} initialSize={{ width: 900, height: 700 }} />);
    expect(html).toContain('data-pick="obstacle:floor"');
    expect(html).toContain('class="obstacle raised"');
    expect(html).not.toContain("obstacle:shelf");
  });

  it("shows the corner dot for a selected wall, door or window, which the side panel refers to", () => {
    const render = (selection: Parameters<typeof PlanView>[0]["selection"]) =>
      renderToStaticMarkup(<PlanView doc={demoRoom()} initialSize={{ width: 900, height: 700 }} selection={selection ?? null} />);
    for (const s of [{ type: "wall", index: 0 }, { type: "door", id: "door" }, { type: "window", id: "window" }] as const) {
      expect(render(s)).toContain('class="start-corner"');
    }
    expect(render(null)).not.toContain("start-corner");
    expect(render({ type: "door", id: "gone" })).not.toContain("start-corner");
  });

  it("writes measurements on the drawing only when Details is on, fading the unselected ones", () => {
    const render = (details: boolean, selection: Parameters<typeof PlanView>[0]["selection"] = null) =>
      renderToStaticMarkup(<PlanView doc={demoRoom()} initialSize={{ width: 900, height: 700 }} details={details} selection={selection} />);
    expect(render(false)).not.toContain('class="dimension');
    const on = render(true);
    expect(on).toContain('data-dim="wall:0"');
    expect(on).toContain('data-dim="door:door:width"');
    expect(on).not.toContain("faded");
    const chosen = render(true, { type: "door", id: "door" });
    expect(chosen).toMatch(/class="dimension faded" data-dim="wall:0"/);
    expect(chosen).toMatch(/class="dimension" data-dim="door:door:width"/);
  });

  it("renders the room to SVG with its walls, door, window and items, and no measurements", () => {
    const html = renderToStaticMarkup(<PlanView doc={demoRoom()} initialSize={{ width: 900, height: 700 }} />);
    expect(html).toContain('class="floor"');
    // The wall outline comes after the items, so furniture cannot cover a wall.
    expect(html.indexOf('class="outline"')).toBeGreaterThan(html.lastIndexOf('class="item"'));
    expect(html).toContain('data-door="door"');
    expect(html).toContain('class="swing"');
    expect(html).toContain('class="window"');
    expect(html).toContain('data-item="desk"');
    // No measurements on the drawing: they live in the Details tab.
    expect(html).not.toContain('class="dimension"');
    expect(html).not.toMatch(/\d(&quot;|")<\/text>/);
    expect(html).not.toContain("NaN");
  });
});

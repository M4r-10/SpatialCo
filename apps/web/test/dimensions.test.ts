import { describe, expect, it } from "vitest";
import { applyCommand } from "../src/model/document";
import type { PlanDocument } from "../src/model/document";
import { demoRoom } from "../src/sample";
import { dimensions, placeLabels, showLength, submit } from "../src/view/dimensions";
import { newObstacle } from "../src/view/Inspector";

const IN = 25.4;
const get = (doc: PlanDocument, key: string) => dimensions(doc).find((d) => d.key === key)!;
const typed = (doc: PlanDocument, key: string, text: string): PlanDocument => {
  const change = submit(get(doc, key), text);
  if (!("command" in change)) throw new Error(JSON.stringify(change));
  return applyCommand(doc, change.command as Parameters<typeof applyCommand>[1]);
};
const refused = (doc: PlanDocument, key: string, text: string): string => (submit(get(doc, key), text) as { refused: string }).refused;
const inches = (doc: PlanDocument, key: string) => showLength(get(doc, key).value);

describe("what is measured", () => {
  const doc = demoRoom();

  it("every wall, and each door and window with the gaps on both sides", () => {
    expect([0, 1, 2, 3, 4, 5].map((i) => inches(doc, `wall:${i}`))).toEqual(['120"', '40"', '20"', '100"', '140"', '140"']);
    // The door is 32 wide, centred 60 along a 100 wall. The window is 48 wide, centred 70 along a 140 wall.
    expect(["before", "width", "after"].map((p) => inches(doc, `door:door:${p}`))).toEqual(['44"', '32"', '24"']);
    expect(["before", "width", "after"].map((p) => inches(doc, `window:window:${p}`))).toEqual(['46"', '48"', '46"']);
  });

  it("an obstacle's width and depth, but nothing for raised ones", () => {
    const o = newObstacle(doc)!;
    const withIt = { ...doc, room: { ...doc.room, obstacles: [o] } };
    expect([inches(withIt, `obstacle:${o.id}:width`), inches(withIt, `obstacle:${o.id}:depth`)]).toEqual(['24"', '12"']);
    const raised = { ...doc, room: { ...doc.room, obstacles: [{ ...o, z0: 1000, z1: 1300 }] } };
    expect(dimensions(raised).some((d) => d.key.startsWith("obstacle"))).toBe(false);
  });
});

describe("typing into a measurement", () => {
  const doc = demoRoom();

  it("changes a wall's length", () => {
    expect(inches(typed(doc, "wall:0", "130 1/2"), "wall:0")).toBe('130 1/2"');
  });

  it("changes the gap before or after an opening by sliding it", () => {
    expect(inches(typed(doc, "door:door:before", "10"), "door:door:before")).toBe('10"');
    expect(inches(typed(doc, "door:door:before", "10"), "door:door:width")).toBe('32"');
    const after = typed(doc, "door:door:after", "10");
    expect([inches(after, "door:door:after"), inches(after, "door:door:before")]).toEqual(['10"', '58"']);
  });

  it("changes an opening's width, keeping the gap before it", () => {
    const wider = typed(doc, "window:window:width", "60");
    expect(["before", "width", "after"].map((p) => inches(wider, `window:window:${p}`))).toEqual(['46"', '60"', '34"']);
  });

  it("refuses what doesn't fit, with a reason", () => {
    expect(refused(doc, "door:door:width", "80")).toMatch(/doesn't fit/);
    expect(refused(doc, "door:door:before", "90")).toMatch(/doesn't fit/);
    expect(refused(doc, "door:door:after", "-5")).toMatch(/doesn't fit/);
    expect(refused(doc, "door:door:width", "0")).toMatch(/above zero/);
    expect(refused(doc, "wall:0", "banana")).toMatch(/Type a length/);
    expect(refused(doc, "wall:0", "0")).toMatch(/above zero/);
    const o = newObstacle(doc)!;
    expect(refused({ ...doc, room: { ...doc.room, obstacles: [o] } }, `obstacle:${o.id}:width`, "500")).toMatch(/wall/);
  });

  it("does nothing when the shown value is entered unchanged, so reading a number never rounds it", () => {
    const off = { ...doc, room: { ...doc.room, doors: [{ ...doc.room.doors![0]!, width: 32 * IN + 0.7 }] } };
    expect(submit(get(off, "door:door:width"), ' 32" ')).toEqual({});
  });
});

describe("where labels go", () => {
  const doc = demoRoom();
  const screen = (scale: number) => (p: { x: number; y: number }) => ({ x: p.x * scale, y: 900 - p.y * scale });

  it("walls outside the room, openings inside", () => {
    const labels = placeLabels(dimensions(doc), screen(0.2), null);
    const find = (key: string) => labels.find((l) => l.dimension.key === key)!;
    expect(find("wall:0").y).toBeGreaterThan(900); // below the bottom wall
    expect(find("wall:5").x).toBeLessThan(0); // left of the left wall
    expect(find("window:window:width").y).toBeGreaterThan(screen(0.2)({ x: 0, y: 140 * IN }).y); // below the top wall
    expect(find("door:door:width").anchor).toBe("end"); // left of the right wall
  });

  it("hides labels with no space until zoomed in or selected, and fades the others", () => {
    const keys = (scale: number, selection: Parameters<typeof placeLabels>[2] = null) => placeLabels(dimensions(doc), screen(scale), selection).map((l) => l.dimension.key);
    expect(keys(0.2)).toContain("wall:2");
    expect(keys(0.02)).not.toContain("wall:2"); // a 20 inch wall is 10 px long
    expect(keys(0.02, { type: "wall", index: 2 })).toContain("wall:2");
    const chosen = placeLabels(dimensions(doc), screen(0.2), { type: "door", id: "door" });
    expect(chosen.filter((l) => !l.faded).map((l) => l.dimension.key).sort()).toEqual(["door:door:after", "door:door:before", "door:door:width"]);
  });

  it("shows a gap of nothing only for the selected opening", () => {
    const flush = typed(doc, "door:door:before", "0");
    const has = (selection: Parameters<typeof placeLabels>[2]) => placeLabels(dimensions(flush), screen(0.2), selection).some((l) => l.dimension.key === "door:door:before");
    expect(has(null)).toBe(false);
    expect(has({ type: "door", id: "door" })).toBe(true);
  });
});

import { buildSpec, confirmed, inchesToMm } from "@spatialco/engine";
import type { Placement, Vec2 } from "@spatialco/engine";
import type { PlanDocument } from "../model/document";

const inches = (x: number, y: number): Vec2 => ({ x: inchesToMm(x), y: inchesToMm(y) });
const size = (w: number, d: number, h: number) => ({ w: confirmed(inchesToMm(w)), d: confirmed(inchesToMm(d)), h: confirmed(inchesToMm(h)) });

/** A made-up room with a step in it and two items, so there is something to look at in a fresh checkout. */
export function demoRoom(): PlanDocument {
  const specs = {
    bed: buildSpec("bed", "bed", size(75, 39, 24)),
    desk: buildSpec("desk", "desk", size(48, 24, 30)),
  };
  const items: Record<string, Placement> = {
    bed: { id: "bed", specId: "bed", pos: inches(39.5, 120), rotDeg: 0 },
    desk: { id: "desk", specId: "desk", pos: inches(26, 14), rotDeg: 180 },
  };
  return {
    name: "Demo room",
    room: {
      outline: [inches(0, 0), inches(120, 0), inches(120, 40), inches(140, 40), inches(140, 140), inches(0, 140)],
      ceiling: inchesToMm(96),
      basis: "user-confirmed",
      obstacles: [],
      doors: [{ id: "door", wall: 3, offset: inchesToMm(60), width: inchesToMm(32), height: inchesToMm(80), hinge: "left", swing: "in", entrance: true }],
      windows: [{ id: "window", wall: 4, offset: inchesToMm(70), width: inchesToMm(48), sill: inchesToMm(36), top: inchesToMm(80) }],
    },
    specs,
    items,
  };
}

/**
 * While developing, a `*.local.json` file in this folder (gitignored) replaces the demo room, so your own room's
 * measurements never enter the repository. Production builds do not include it.
 */
const local: Record<string, PlanDocument> = import.meta.env.DEV
  ? import.meta.glob<PlanDocument>("./*.local.json", { eager: true, import: "default" })
  : {};

export const startingPlan = (): PlanDocument => Object.values(local)[0] ?? demoRoom();

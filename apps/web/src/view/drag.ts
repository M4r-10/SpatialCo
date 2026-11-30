import { formatInches, wallFrame } from "@spatialco/engine";
import type { Vec2 } from "@spatialco/engine";
import { isRaised, slide } from "../model/collision";
import { applyCommand } from "../model/document";
import type { Command, PlanDocument } from "../model/document";
import { moveWall } from "../model/walls";
import type { Selection } from "./selection";

/** Drags move in steps of 1/8 inch. */
export const SNAP_MM = 25.4 / 8;
const snap = (mm: number): number => Math.round(mm / SNAP_MM) * SNAP_MM || 0;

/**
 * What dragging `pick` from one room position to another means, always measured from the plan as it was when the drag
 * began. A wall moves straight across itself, a door or window slides along its wall without leaving it, and an
 * obstacle goes where it is dragged until it touches something. `refused` says why a wall can't go there.
 * `previous` is where a dragged obstacle was a moment ago, so it travels on from there and can't jump through things.
 */
export function dragCommand(doc: PlanDocument, pick: NonNullable<Selection>, from: Vec2, to: Vec2, previous?: Command | null): { command?: Command; refused?: string } {
  const dx = to.x - from.x, dy = to.y - from.y;
  const { room } = doc;
  if (pick.type === "wall") {
    const f = wallFrame(room.outline, pick.index);
    if (!f) return {};
    const delta = snap(dx * f.n.x + dy * f.n.y);
    const edit = moveWall(doc, pick.index, delta);
    return edit.ok ? { command: { type: "moveWall", wall: pick.index, delta } } : { refused: edit.reason };
  }
  if (pick.type === "obstacle") {
    const o = room.obstacles.find((x) => x.id === pick.id);
    if (!o || isRaised(o)) return {}; // raised things are edited in 3D
    const from = previous?.type === "putObstacle" && previous.obstacle.id === o.id ? previous.obstacle.pos : o.pos;
    const pos = slide(doc, { ...o, pos: from }, { x: o.pos.x + snap(dx), y: o.pos.y + snap(dy) });
    return { command: { type: "putObstacle", obstacle: { ...o, pos } } };
  }
  const list = pick.type === "door" ? room.doors : room.windows;
  const opening = list?.find((x) => x.id === pick.id);
  const f = opening && wallFrame(room.outline, opening.wall);
  if (!opening || !f) return {};
  const half = opening.width / 2;
  const along = opening.offset + snap(dx * f.u.x + dy * f.u.y);
  // Wider than its wall: nowhere valid to slide to, so leave it for the inspector.
  if (opening.width > f.len) return {};
  const offset = Math.min(f.len - half, Math.max(half, along));
  return pick.type === "door"
    ? { command: { type: "putDoor", door: { ...room.doors!.find((x) => x.id === pick.id)!, offset } } }
    : { command: { type: "putWindow", window: { ...room.windows!.find((x) => x.id === pick.id)!, offset } } };
}

const show = (mm: number): string => formatInches(mm / 25.4, 8);

/** The one measurement shown while dragging, read from the plan as the drag would leave it. */
export function dragLabel(doc: PlanDocument, command: Command): string {
  const { room } = applyCommand(doc, command);
  if (command.type === "moveWall") {
    const n = doc.room.outline.length;
    const f = wallFrame(doc.room.outline, command.wall)!;
    const prev = wallFrame(doc.room.outline, (command.wall + n - 1) % n)!;
    const moved = `moved ${show(Math.abs(command.delta))} ${command.delta >= 0 ? "inward" : "outward"}`;
    // The neighbouring wall stretches: moving in shortens it when it runs into this wall from outside, and vice versa.
    const length = prev.len + command.delta * (prev.u.x * f.n.x + prev.u.y * f.n.y);
    return Math.abs(prev.u.x * f.n.x + prev.u.y * f.n.y) < 0.5 || length <= 0 ? moved : `${moved} · side wall ${show(length)}`;
  }
  if (command.type === "putDoor" || command.type === "putWindow") {
    const o = command.type === "putDoor" ? command.door : command.window;
    return `${show(o.offset - o.width / 2)} from the corner`;
  }
  if (command.type === "putObstacle") {
    const { pos } = command.obstacle;
    return `X ${show(pos.x)}, Y ${show(pos.y)}`;
  }
  return "";
}

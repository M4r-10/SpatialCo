import { resolvePoses } from "@spatialco/engine";
import type { Door, ItemId, ItemSpec, Obstacle, Placement, RoomGeometry, Vec2, Window } from "@spatialco/engine";
import { moveWall, setWallLength, splitWall } from "./walls";

/**
 * Everything that makes up one room plan, as plain JSON. Items and specs are keyed by id (not arrays) so that
 * collaboration can later map each entry onto a shared Yjs map and two people editing different items never collide.
 */
export interface PlanDocument {
  name: string;
  room: RoomGeometry;
  specs: Record<string, ItemSpec>;
  items: Record<ItemId, Placement>;
  /** Things about this plan the user still has to check, shown on screen. */
  notices?: string[];
}

/** Every change to a plan is one of these. They are data, so they can be logged, replayed and later sent to roommates. */
export type Command =
  | { type: "setRoom"; room: RoomGeometry }
  | { type: "moveWall"; wall: number; delta: number }
  | { type: "setWallLength"; wall: number; length: number }
  | { type: "splitWall"; wall: number; distance: number }
  /** Adds the door, window or obstacle, or replaces the one with the same id. */
  | { type: "putDoor"; door: Door }
  | { type: "putWindow"; window: Window }
  | { type: "putObstacle"; obstacle: Obstacle }
  /** Removes a door, window or obstacle. */
  | { type: "removeFixture"; id: string }
  | { type: "addItem"; spec: ItemSpec; item: Placement }
  | { type: "placeItem"; id: ItemId; pos: Vec2; rotDeg: number; base?: Placement["base"] }
  | { type: "removeItem"; id: ItemId };

/** Replaces the entry with the same id or appends. Returns the same list if nothing would change. */
function put<T extends { id: string }>(list: readonly T[], entry: T): T[] {
  const i = list.findIndex((x) => x.id === entry.id);
  if (i < 0) return [...list, entry];
  if (JSON.stringify(list[i]) === JSON.stringify(entry)) return list as T[];
  return list.map((x, k) => (k === i ? entry : x));
}

function withRoom(doc: PlanDocument, change: Partial<RoomGeometry>): PlanDocument {
  const same = Object.entries(change).every(([k, v]) => doc.room[k as keyof RoomGeometry] === v);
  return same ? doc : { ...doc, room: { ...doc.room, ...change } };
}

/**
 * Returns the plan after `cmd`, sharing everything that did not change. Returns the very same object if the command
 * does nothing (an unknown item, a duplicate id), so it is not recorded as an undo step.
 */
export function applyCommand(doc: PlanDocument, cmd: Command): PlanDocument {
  switch (cmd.type) {
    case "setRoom":
      return cmd.room === doc.room ? doc : { ...doc, room: cmd.room };

    case "moveWall":
    case "setWallLength":
    case "splitWall": {
      // A refused edit changes nothing. The editor asks these functions directly when it needs the reason.
      const edit = cmd.type === "moveWall" ? moveWall(doc, cmd.wall, cmd.delta)
        : cmd.type === "setWallLength" ? setWallLength(doc, cmd.wall, cmd.length)
        : splitWall(doc, cmd.wall, cmd.distance);
      return edit.ok ? edit.doc : doc;
    }

    case "putDoor":
      return withRoom(doc, { doors: put(doc.room.doors ?? [], cmd.door) });
    case "putWindow":
      return withRoom(doc, { windows: put(doc.room.windows ?? [], cmd.window) });
    case "putObstacle":
      return withRoom(doc, { obstacles: put(doc.room.obstacles, cmd.obstacle) });

    case "removeFixture": {
      const { doors, windows, obstacles } = doc.room;
      const without = <T extends { id: string }>(list: T[]) => (list.some((x) => x.id === cmd.id) ? list.filter((x) => x.id !== cmd.id) : list);
      return withRoom(doc, { ...(doors && { doors: without(doors) }), ...(windows && { windows: without(windows) }), obstacles: without(obstacles) });
    }

    case "addItem": {
      if (doc.items[cmd.item.id] || cmd.item.specId !== cmd.spec.specId) return doc;
      return { ...doc, specs: { ...doc.specs, [cmd.spec.specId]: cmd.spec }, items: { ...doc.items, [cmd.item.id]: cmd.item } };
    }

    case "placeItem": {
      const item = doc.items[cmd.id];
      if (!item) return doc;
      const base = cmd.base ?? item.base;
      const same = item.pos.x === cmd.pos.x && item.pos.y === cmd.pos.y && item.rotDeg === cmd.rotDeg &&
        JSON.stringify(item.base) === JSON.stringify(base);
      if (same) return doc;
      return { ...doc, items: { ...doc.items, [cmd.id]: { ...item, pos: cmd.pos, rotDeg: cmd.rotDeg, ...(base && { base }) } } };
    }

    case "removeItem": {
      if (!doc.items[cmd.id]) return doc;
      const poses = resolvePoses(Object.values(doc.items), new Map(Object.entries(doc.specs)), doc.room);
      const items: Record<ItemId, Placement> = {};
      for (const [id, item] of Object.entries(doc.items)) {
        if (id === cmd.id) continue;
        const pose = poses.get(id);
        // Whatever sat directly on the removed item drops to the floor where it was (in the same step, so undo restores
        // the stack). Things stacked higher stay on their own support.
        if (item.base?.kind === "on" && item.base.supportId === cmd.id && pose?.ok) {
          items[id] = { ...item, pos: pose.pos, rotDeg: pose.rotDeg, base: { kind: "floor" } };
        } else items[id] = item;
      }
      return { ...doc, items };
    }
  }
}

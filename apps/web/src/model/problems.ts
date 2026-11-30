import { validate, wallFrame } from "@spatialco/engine";
import { overlaps } from "./collision";
import type { PlanDocument } from "./document";

export interface Problem {
  id: string;
  text: string;
  /** The door, window, obstacle or item to select when the problem is clicked. */
  target?: string;
}

/** What is wrong with the room as drawn. Nothing here blocks an edit: it is shown so it can be fixed. */
export function roomProblems(doc: PlanDocument): Problem[] {
  const { room } = doc;
  const out: Problem[] = [];
  const { issues } = validate(room, Object.values(doc.items), new Map(Object.entries(doc.specs)), { walkway: true });
  const config: Record<string, string> = {
    "missing-wall": "is on a wall that no longer exists",
    "invalid-size": "has a size that is zero or negative",
    "past-wall-end": "runs past the end of its wall",
    "no-entrance": "has no entrance door",
  };
  for (const issue of issues) {
    if (issue.rule === "ROOM_CONFIG") {
      const [kind, ...rest] = issue.items[0]!.split(":");
      const id = rest.join(":");
      out.push({ id: issue.id, text: `${kind === "room" ? "The room" : `The ${kind}`} ${config[issue.config!]}.`, ...(id && { target: id }) });
    } else if (issue.rule === "DOOR_BLOCKED") {
      const blocker = issue.items.find((x) => !x.startsWith("door:"))!;
      const id = blocker.replace(/^obstacle:/, "");
      const what = blocker.startsWith("obstacle:") ? "An obstacle" : `The ${blocker}`;
      out.push({ id: issue.id, text: `${what} stops the door at ${Math.round(issue.measured!)}°.`, target: id });
    } else if (issue.severity === "conflict" && !issue.items.every((x) => x.startsWith("obstacle:"))) {
      out.push({ id: issue.id, text: `${issue.items.map((x) => (x.startsWith("obstacle:") ? "an obstacle" : x)).join(" and ")}: ${issue.rule.toLowerCase().replaceAll("_", " ")}`, target: issue.items.find((x) => doc.items[x]) ?? "" });
    }
  }

  // The editor stops obstacles overlapping each other or the walls, but moving a wall can still leave them that way.
  for (const o of room.obstacles) {
    const found = overlaps(doc, o);
    if (found.has("wall")) out.push({ id: `obstacle-outside:${o.id}`, text: "An obstacle sticks out of the room.", target: o.id });
    for (const key of found.keys()) {
      const other = key.startsWith("obstacle:") ? key.slice("obstacle:".length) : null;
      if (other && o.id < other) out.push({ id: `obstacles:${o.id}+${other}`, text: "Two obstacles overlap.", target: o.id });
    }
  }

  const openings = [...(room.doors ?? []), ...(room.windows ?? [])].filter((o) => wallFrame(room.outline, o.wall));
  for (let i = 0; i < openings.length; i++) {
    for (let j = i + 1; j < openings.length; j++) {
      const a = openings[i]!, b = openings[j]!;
      if (a.wall === b.wall && Math.abs(a.offset - b.offset) < (a.width + b.width) / 2 - 2) {
        out.push({ id: `overlap:${a.id}+${b.id}`, text: "Two doors or windows overlap on the same wall.", target: b.id });
      }
    }
  }
  return out;
}

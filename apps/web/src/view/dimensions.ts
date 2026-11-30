import { formatInches, parseInches, rectCorners, wallFrame, onWall } from "@spatialco/engine";
import type { Vec2 } from "@spatialco/engine";
import { isRaised, refusal } from "../model/collision";
import type { Command, PlanDocument } from "../model/document";
import { setWallLength } from "../model/walls";
import type { Selection } from "./selection";

const MM = 25.4;
export const showLength = (mm: number): string => formatInches(mm / MM, 8);

export type Change = { command: Command } | { refused: string } | Record<string, never>;

/** One measurement written on the drawing. */
export interface Dimension {
  key: string;
  /** What it describes, for the label's accessible name. */
  name: string;
  value: number;
  /** Where it is anchored in the room, and which way (unit vector) the text is pushed off that point. */
  at: Vec2;
  away: Vec2;
  /** Pixels to push it. */
  gap: number;
  /** The thing it belongs to: selecting that thing keeps its labels bright. */
  target: NonNullable<Selection>;
  /** The line it measures, used to hide labels that have no space to sit in. */
  span: [Vec2, Vec2];
  /** What typing `mm` does. */
  apply: (mm: number) => Change;
}

const mid = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Every measurement of the room, in a fixed order. */
export function dimensions(doc: PlanDocument): Dimension[] {
  const { room } = doc;
  const out: Dimension[] = [];

  room.outline.forEach((a, i) => {
    const f = wallFrame(room.outline, i);
    if (!f) return;
    const b = room.outline[(i + 1) % room.outline.length]!;
    const away = { x: -f.n.x, y: -f.n.y }; // outside the room
    out.push({
      key: `wall:${i}`, name: `Length of wall ${i + 1}`, value: f.len, at: mid(a, b), away,
      gap: Math.abs(away.x) > 0.5 ? 10 : 18, target: { type: "wall", index: i }, span: [a, b],
      apply: (length) => {
        const edit = setWallLength(doc, i, length);
        return edit.ok ? { command: { type: "setWallLength", wall: i, length } } : { refused: edit.reason };
      },
    });
  });

  const openings = [
    ...(room.doors ?? []).map((o) => ({ type: "door" as const, o, put: (next: typeof o): Command => ({ type: "putDoor", door: next }) })),
    ...(room.windows ?? []).map((o) => ({ type: "window" as const, o, put: (next: typeof o): Command => ({ type: "putWindow", window: next }) })),
  ];
  for (const { type, o, put } of openings) {
    const f = wallFrame(room.outline, o.wall);
    if (!f) continue;
    const near = o.offset - o.width / 2, far = o.offset + o.width / 2;
    const target = { type, id: o.id };
    const set = (width: number, nearEdge: number): Change => {
      if (!(width > 0)) return { refused: "The width must be above zero." };
      if (nearEdge < -0.5 || nearEdge + width > f.len + 0.5) return { refused: `That doesn't fit on its wall (${showLength(f.len)}).` };
      // `put` is built for the same kind of opening as `o`.
      return { command: (put as (next: typeof o) => Command)({ ...o, width, offset: nearEdge + width / 2 }) };
    };
    const label = (part: string, from: number, to: number, apply: Dimension["apply"]): Dimension => ({
      key: `${type}:${o.id}:${part}`, name: `${type} ${part}`, value: to - from,
      at: onWall(f, (from + to) / 2), away: f.n, gap: Math.abs(f.n.x) > 0.5 ? 10 : 14, target, span: [onWall(f, from), onWall(f, to)], apply,
    });
    out.push(label("width", near, far, (v) => set(v, near)));
    out.push(label("before", 0, near, (v) => set(o.width, v)));
    out.push(label("after", far, f.len, (v) => set(o.width, f.len - v - o.width)));
  }

  for (const o of room.obstacles) {
    if (isRaised(o)) continue; // edited in 3D
    const c = rectCorners(o.rect, o.pos, o.rotDeg);
    const side = (part: "width" | "depth", a: Vec2, b: Vec2): Dimension => {
      const m = mid(a, b), d = Math.hypot(m.x - o.pos.x, m.y - o.pos.y) || 1;
      return {
        key: `obstacle:${o.id}:${part}`, name: `obstacle ${part}`, value: part === "width" ? o.rect.w : o.rect.d,
        at: m, away: { x: (m.x - o.pos.x) / d, y: (m.y - o.pos.y) / d }, gap: 10, target: { type: "obstacle", id: o.id }, span: [a, b],
        apply: (v) => {
          if (!(v > 0)) return { refused: "Sizes must be above zero." };
          const next = { ...o, rect: { ...o.rect, [part === "width" ? "w" : "d"]: v } };
          const why = refusal(doc, next);
          return why ? { refused: why } : { command: { type: "putObstacle", obstacle: next } };
        },
      };
    };
    out.push(side("width", c[0]!, c[1]!), side("depth", c[1]!, c[2]!));
  }
  return out;
}

/** What entering `text` into a label does. An unchanged value does nothing, so looking at a number never rounds it. */
export function submit(d: Dimension, text: string): Change {
  if (text.trim() === showLength(d.value)) return {};
  let inches: number;
  try { inches = parseInches(text); } catch { return { refused: 'Type a length like 42 5/8 or 3\' 6"' }; }
  return d.apply(inches * MM);
}

const sameThing = (a: NonNullable<Selection>, b: Selection): boolean =>
  !!b && a.type === b.type && (a.type === "wall" ? b.type === "wall" && a.index === b.index : b.type !== "wall" && a.id === b.id);

export interface PlacedLabel {
  dimension: Dimension;
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  text: string;
  faded: boolean;
}

/**
 * Where each label goes on screen. Labels that don't fit beside what they measure are left out until you zoom in or
 * select the thing; a gap of nothing is only shown for the selected thing.
 */
export function placeLabels(list: readonly Dimension[], toScreen: (p: Vec2) => Vec2, selection: Selection): PlacedLabel[] {
  return list.flatMap((d): PlacedLabel[] => {
    const chosen = sameThing(d.target, selection);
    const a = toScreen(d.span[0]), b = toScreen(d.span[1]);
    const text = showLength(d.value);
    // A label beside a vertical line needs the line to be one text-height long; along a horizontal one, a text-width.
    const needed = Math.abs(b.y - a.y) > Math.abs(b.x - a.x) ? 14 : text.length * 6.5;
    if (!chosen && (d.value < 0.5 || Math.hypot(b.x - a.x, b.y - a.y) < needed)) return [];
    const p = toScreen(d.at);
    const anchor = d.away.x > 0.5 ? "start" : d.away.x < -0.5 ? "end" : "middle";
    // Screen y points down, the room's y up.
    return [{ dimension: d, x: p.x + d.away.x * d.gap, y: p.y - d.away.y * d.gap, anchor, text, faded: !!selection && !chosen }];
  });
}

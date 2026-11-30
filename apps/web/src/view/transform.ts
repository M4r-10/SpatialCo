import type { Vec2 } from "@spatialco/engine";

/**
 * How the room is placed on screen. The engine's y axis points up and the screen's points down: these functions are the
 * ONLY place that flips it. Flipping anywhere else (or twice) would mirror the room and swap door hinges.
 */
export interface View {
  /** Screen pixels per millimetre. */
  scale: number;
  /** Screen position of the room's origin. */
  tx: number;
  ty: number;
}

export interface Size { width: number; height: number }

export const MIN_SCALE = 0.02;
export const MAX_SCALE = 2;

export const worldToScreen = (v: View, p: Vec2): Vec2 => ({ x: v.tx + p.x * v.scale, y: v.ty - p.y * v.scale });
export const screenToWorld = (v: View, p: Vec2): Vec2 => ({ x: (p.x - v.tx) / v.scale, y: (v.ty - p.y) / v.scale });

/** The view that centres `points` in the window with `padding` pixels around them. */
export function fitView(points: readonly Vec2[], size: Size, padding = 70): View {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const scale = clampScale(Math.min(
    Math.max(1, size.width - 2 * padding) / Math.max(1, maxX - minX),
    Math.max(1, size.height - 2 * padding) / Math.max(1, maxY - minY),
  ));
  return { scale, tx: size.width / 2 - ((minX + maxX) / 2) * scale, ty: size.height / 2 + ((minY + maxY) / 2) * scale };
}

const clampScale = (s: number): number => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

/** Zooms by `factor` while keeping the room point under screen position `at` where it is. */
export function zoomAt(v: View, at: Vec2, factor: number): View {
  const scale = clampScale(v.scale * factor);
  const world = screenToWorld(v, at);
  return { scale, tx: at.x - world.x * scale, ty: at.y + world.y * scale };
}

export const pan = (v: View, dx: number, dy: number): View => ({ ...v, tx: v.tx + dx, ty: v.ty + dy });

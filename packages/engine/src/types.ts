import type { Mm } from "./units";

export interface Vec2 {
  x: Mm;
  y: Mm;
}

export type ItemId = string;
export type Basis = "confirmed" | "unconfirmed";
export type Severity = "conflict" | "warning" | "info";
export type Layer = "physical" | "access";

/** Axis-aligned rectangle in an item's local frame (origin at the item's centre). */
export interface LocalRect {
  cx: Mm;
  cy: Mm;
  w: Mm;
  d: Mm;
}

/** One physical part of an item: a local rectangle extruded over a z range above the item's base. */
export interface Solid {
  id: string;
  rect: LocalRect;
  z0: Mm;
  z1: Mm;
  basis: Basis;
  /**
   * True for a part that is meant to have open space beneath it, such as a
   * desk top or a loft platform. Only these can produce LOW_CLEARANCE: another
   * item that is too tall to fit under them. Anything else that overlaps is a
   * plain collision.
   */
  overhead?: boolean;
}

export type Category =
  | "bed" | "desk" | "chair" | "dresser" | "wardrobe" | "shelf"
  | "fridge" | "microwave" | "lamp" | "rug" | "storage" | "other";

/** Where a number came from. Only `template-default` is unconfirmed. */
export type ParamSource = "listing" | "user-confirmed" | "template-default";
export interface Param {
  value: Mm;
  source: ParamSource;
}

/** Immutable description of a product variant, built by a category template. */
export interface ItemSpec {
  specId: string;
  category: Category;
  params: Record<string, Param>;
  solids: Solid[];
  /** Rugs and mats: ignored by collision (and, later, walkways). */
  walkable: boolean;
}

export interface Placement {
  id: ItemId;
  specId: string;
  /** Item centre in the room frame, mm. */
  pos: Vec2;
  /** Counter-clockwise degrees. The item's front faces local -y. */
  rotDeg: number;
}

export interface Obstacle {
  id: string;
  pos: Vec2;
  rotDeg: number;
  rect: LocalRect;
  z0: Mm;
  z1: Mm;
}

export interface RoomGeometry {
  /** Counter-clockwise polygon. Walls are axis-aligned in practice, but nothing here requires it. */
  outline: Vec2[];
  ceiling: Mm;
  /** `estimated` room geometry makes every result unconfirmed. */
  basis: "verified" | "user-confirmed" | "estimated";
  obstacles: Obstacle[];
}

export type RuleId = "COLLISION" | "LOW_CLEARANCE" | "OUT_OF_ROOM";

export interface Issue {
  /** Stable across runs: rule + sorted item ids + solid ids. */
  id: string;
  rule: RuleId;
  layer: Layer;
  severity: Severity;
  /** Sorted. Obstacles appear as `obstacle:<id>`, the ceiling as `ceiling`. */
  items: string[];
  /** Highlight polygon for the 2D view. */
  region?: Vec2[];
  /** Available clear height / space, when the rule measures one. */
  measured?: Mm;
  /** What the item needs. */
  required?: Mm;
  basis: Basis;
}

export interface ValidateOptions {
  /** Overlaps smaller than this (mm) are ignored: touching is not colliding. */
  eps: Mm;
}

export interface ValidationResult {
  issues: Issue[];
}

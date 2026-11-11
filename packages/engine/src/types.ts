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

export type ZoneKind = "drawer" | "door-swing" | "seating" | "bed-access" | "front-access";

/**
 * Space an item needs free in order to be used: drawers pulling out, a door
 * swinging, a chair pushed back. Zones are where the item *is used*, not
 * where it *is*, so a chair tucked under a desk is not a collision but a bed
 * inside the desk's seating zone makes the desk unusable.
 */
export interface ClearanceZone {
  id: string;
  kind: ZoneKind;
  /** Convex, counter-clockwise, in the item's local frame (a rectangle, or a pie slice for door swings). */
  poly: Vec2[];
  /** Height range above the item's base. */
  z0: Mm;
  z1: Mm;
  /** Categories that may stand in the zone without blocking it (a desk's seating zone allows a chair). */
  allowedOccupants: Category[];
  /** In-use space that two different items cannot share (drawers, doors, seating). */
  exclusive: boolean;
  basis: Basis;
}

/** The top of one of an item's solids, where other items can sit. `z` is relative to the item's base. */
export interface SupportSurface {
  id: string;
  rect: LocalRect;
  z: Mm;
  basis: Basis;
}

/** Immutable description of a product variant, built by a category template. */
export interface ItemSpec {
  specId: string;
  category: Category;
  params: Record<string, Param>;
  solids: Solid[];
  /** Tops that other items can be stacked on. Absent means none. */
  surfaces?: SupportSurface[];
  /** Use-clearance zones. Absent means none. */
  zones?: ClearanceZone[];
  /** Rugs and mats: ignored by collision (and, later, walkways). */
  walkable: boolean;
}

/** What an item rests on. */
export type Base =
  | { kind: "floor" }
  /** Sits on a surface of another item. `pos`/`rotDeg` are then in the support's local frame. */
  | { kind: "on"; supportId: ItemId; surfaceId: string }
  /** Hangs on a wall (outline edge index). `pos`/`rotDeg` are ignored: the pose is derived. */
  | { kind: "wall"; wall: number; /** along the wall, to the item centre */ offset: Mm; /** bottom edge height */ mountZ: Mm };

export interface Placement {
  id: ItemId;
  specId: string;
  /** Item centre in the room frame (floor), or the support's local frame (`on`), mm. */
  pos: Vec2;
  /** Counter-clockwise degrees. The item's front faces local -y. */
  rotDeg: number;
  /** Defaults to the floor. */
  base?: Base;
}

export interface Obstacle {
  id: string;
  pos: Vec2;
  rotDeg: number;
  rect: LocalRect;
  z0: Mm;
  z1: Mm;
}

/**
 * A door in a wall (outline edge). `offset` is along the wall from the edge's start to the opening's centre.
 *
 * `hinge` is as seen from inside the room, facing the wall. The outline is counter-clockwise, so the room's
 * left-hand side along an edge's direction is the interior: facing the wall you are looking at it from that
 * side, and "left" is toward the END of the edge. `swing: "out"` opens away from the room, so it sweeps
 * nothing inside it.
 */
export interface Door {
  id: string;
  wall: number;
  offset: Mm;
  width: Mm;
  height: Mm;
  hinge: "left" | "right";
  swing: "in" | "out";
  /** Where people come in. Used by the walkway rule. */
  entrance: boolean;
}
export interface Window { id: string; wall: number; offset: Mm; width: Mm; sill: Mm; top: Mm }

export interface RoomGeometry {
  /** Counter-clockwise polygon. Walls are axis-aligned in practice, but nothing here requires it. */
  outline: Vec2[];
  ceiling: Mm;
  /** `estimated` room geometry makes every result unconfirmed. */
  basis: "verified" | "user-confirmed" | "estimated";
  obstacles: Obstacle[];
  doors?: Door[];
  windows?: Window[];
}

export type RuleId =
  | "COLLISION" | "LOW_CLEARANCE" | "OUT_OF_ROOM" | "UNSUPPORTED" | "WALL_OPENING_CONFLICT"
  | "ACCESS_BLOCKED" | "CLEARANCE_CONFLICT" | "DOOR_BLOCKED" | "WINDOW_BLOCKED" | "ROOM_CONFIG";

/** What is wrong with a door or window definition (ROOM_CONFIG). */
export type ConfigProblem = "missing-wall" | "invalid-size" | "past-wall-end";

/**
 * Why an item has no valid support. `cascade` means its own support is the
 * problem one: `cause` then names the item or wall at the root.
 */
export type UnsupportedReason =
  | "missing-support" | "missing-surface" | "off-surface" | "cycle" | "cascade" | "missing-wall";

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
  /** UNSUPPORTED only. */
  reason?: UnsupportedReason;
  /** ACCESS_BLOCKED only: `<itemId>/<zoneId>`, the zone that is blocked. The other entry in `items` is what blocks it (an item, `obstacle:<id>`, or `wall`). */
  zone?: string;
  /** ROOM_CONFIG only. */
  config?: ConfigProblem;
  /** UNSUPPORTED only: the root cause (a deleted support's id, the lowest id in a cycle, ...). */
  cause?: string;
}

export interface ValidateOptions {
  /** Overlaps smaller than this (mm) are ignored: touching is not colliding. */
  eps: Mm;
}

export interface ValidationResult {
  issues: Issue[];
}

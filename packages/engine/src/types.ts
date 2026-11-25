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
  /** Keys of the item's params this part was built from. Which of them are guesses is read from `ItemSpec.params`. */
  uses?: string[];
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
  /** Keys of the item's params this zone was built from. */
  uses?: string[];
  /** Categories that may stand in the zone without blocking it (a desk's seating zone allows a chair). */
  allowedOccupants: Category[];
  /** In-use space that two different items cannot share (drawers, doors, seating). */
  exclusive: boolean;
  /** Must be reachable from an entrance along a walkway (the walkway rule). */
  needsWalkwayAccess: boolean;
  basis: Basis;
}

/** The top of one of an item's solids, where other items can sit. `z` is relative to the item's base. */
export interface SupportSurface {
  id: string;
  rect: LocalRect;
  z: Mm;
  basis: Basis;
  /** Keys of the item's params this surface was built from. */
  uses?: string[];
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
  /** Clear opening between the jambs. */
  width: Mm;
  /** The door slab's width, which is how far it swings. Defaults to `width` when the leaf was not measured separately. */
  leafWidth?: Mm;
  height: Mm;
  hinge: "left" | "right";
  swing: "in" | "out";
  /** Where people come in. Used by the walkway rule. */
  entrance: boolean;
}
export interface Window { id: string; wall: number; offset: Mm; width: Mm; sill: Mm; top: Mm }

export interface RoomGeometry {
  /**
   * Thickness of the baseboards (mm). Anything standing on the floor stops at the baseboard, not the wall, so
   * floor items, stacked items and walkways use the outline moved inward by this much. Wall-mounted items hang
   * above the baseboard and still sit against the wall surface. Absent means 0.
   */
  baseboard?: Mm;
  /** Counter-clockwise polygon. Walls are axis-aligned in practice, but nothing here requires it. */
  outline: Vec2[];
  ceiling: Mm;
  /** `estimated` room geometry makes every result unconfirmed. */
  basis: "verified" | "user-confirmed" | "estimated";
  obstacles: Obstacle[];
  /**
   * Absent means the room's doors are not known, and the walkway rule is skipped. Present
   * (even empty) means they are known: with no entrance among them the room gets `ROOM_CONFIG`.
   */
  doors?: Door[];
  windows?: Window[];
}

export type RuleId =
  | "COLLISION" | "LOW_CLEARANCE" | "OUT_OF_ROOM" | "UNSUPPORTED" | "WALL_OPENING_CONFLICT"
  | "ACCESS_BLOCKED" | "CLEARANCE_CONFLICT" | "DOOR_BLOCKED" | "WINDOW_BLOCKED" | "ROOM_CONFIG" | "WALKWAY_NARROW"
  | "REVIEW_DIMENSIONS";

/** What is wrong with a door or window definition (ROOM_CONFIG). */
export type ConfigProblem = "missing-wall" | "invalid-size" | "past-wall-end" | "no-entrance";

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
  /** Unit of `measured` and `required`: millimetres unless this says degrees (DOOR_BLOCKED: the door's opening angle). */
  unit?: "mm" | "deg";
  basis: Basis;
  /** UNSUPPORTED only. */
  reason?: UnsupportedReason;
  /** ACCESS_BLOCKED only: `<itemId>/<zoneId>`, the zone that is blocked. The other entry in `items` is what blocks it (an item, `obstacle:<id>`, or `wall`). */
  zone?: string;
  /** ROOM_CONFIG only. */
  config?: ConfigProblem;
  /** REVIEW_DIMENSIONS only: the guessed params that were used, which the user should confirm. */
  params?: string[];
  /** UNSUPPORTED only: the root cause (a deleted support's id, the lowest id in a cycle, ...). */
  cause?: string;
}

export interface ValidateOptions {
  /** Overlaps smaller than this (mm) are ignored: touching is not colliding. */
  eps: Mm;
  /** Narrowest walkway that counts as passable (mm): 762 = 30 inches. */
  walkwayMin: Mm;
  /** Floor items whose lowest part is below this height block walking (mm). Space under a lower loft is not walkable. */
  walkHeadroom: Mm;
  /** Walkway grid cell size (mm). Smaller is more precise and slower. A route may be this much narrower than `walkwayMin` before it is reported. */
  gridMm: Mm;
  /**
   * A door that cannot open past this many degrees is completely blocked, which is an error (`conflict`);
   * one that can open further but not fully (90°) is only a warning.
   */
  doorErrorAngle: number;
  /**
   * Run the walkway rule. It is the expensive one, so the editor can turn it off while an item is being
   * dragged and run it once on drop. (Doors must be given for it to run: see `RoomGeometry.doors`.)
   */
  walkway: boolean;
}

/** A computed value and whether it rests only on confirmed inputs. */
export interface Derived<T> {
  value: T;
  basis: Basis;
}

export interface ItemStatus {
  item: ItemId;
  /** Clear height under the item's lowest overhead part (a loft platform, a desk top), measured from the floor. */
  clearUnder?: Derived<Mm>;
  /**
   * No physical problem, and none of the item's use zones is blocked, in conflict or unreachable.
   * An item that merely blocks someone else's zone, or a door, is still usable itself.
   */
  usable: Derived<boolean>;
  /** Guessed params that a rule evaluation actually used. The UI asks the user to confirm these. */
  unconfirmedInputs: string[];
}

export interface ValidationResult {
  issues: Issue[];
  /** One entry per placement, sorted by item id. */
  status: ItemStatus[];
}

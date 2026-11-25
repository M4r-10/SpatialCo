import { describe, expect, it } from "vitest";
import { buildSpec, confirmed, fromListing, validate } from "../src";
import type { Category, Door, ItemSpec, Obstacle, Param, Placement, RoomGeometry, ValidationResult, Vec2 } from "../src";

const rect4k = (): Vec2[] => [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
const room = (over: Partial<RoomGeometry> = {}): RoomGeometry => ({
  outline: rect4k(), ceiling: 2600, basis: "user-confirmed", obstacles: [], ...over,
});
const entrance = (): Door => ({ id: "E", wall: 0, offset: 2000, width: 900, height: 2000, hinge: "left", swing: "out", entrance: true });
/** A guessed value: what a template fills in when nobody has confirmed it. */
const guess = (value: number): Param => ({ value, source: "template-default" });
const spec = (id: string, cat: Category, w: number, d: number, h: number, extra: Record<string, Param> = {}): ItemSpec =>
  buildSpec(id, cat, { w: fromListing(w), d: fromListing(d), h: fromListing(h) }, extra);
const specsOf = (...s: ItemSpec[]) => new Map(s.map((x) => [x.specId, x]));
const put = (id: string, x: number, y: number, rotDeg = 0, specId = id): Placement => ({ id, specId, pos: { x, y }, rotDeg });
const on = (id: string, supportId: string, x: number, y: number, specId = id): Placement => ({
  id, specId, pos: { x, y }, rotDeg: 0, base: { kind: "on", supportId, surfaceId: "top" },
});
const ids = (r: ValidationResult) => r.issues.map((i) => i.id);
const real = (r: ValidationResult) => r.issues.filter((i) => i.rule !== "REVIEW_DIMENSIONS").map((i) => i.id);
const review = (r: ValidationResult) => r.issues.filter((i) => i.rule === "REVIEW_DIMENSIONS");
const st = (r: ValidationResult, item: string) => r.status.find((s) => s.item === item)!;
const usable = (r: ValidationResult, item: string) => `${st(r, item).usable.value}/${st(r, item).usable.basis}`;

// ---- The cast for the spec's chair, desk and loft tests ----
const deskOf = (extra: Record<string, Param> = { kneeW: confirmed(1000) }) => spec("desk", "desk", 1400, 700, 750, extra);
const chair = spec("chair", "chair", 450, 450, 900, { seatH: confirmed(460), backD: confirmed(60) });
/** Desk at (2000,3000) spans y 2650..3350 facing -y; the chair at (2000,2600) turned round is tucked under its top. */
const tucked = [put("desk", 2000, 3000), put("chair", 2000, 2600, 180)];

describe("status: one entry per item", () => {
  it("has an entry for every placement, sorted by id, including items that cannot be placed", () => {
    const b = spec("b", "other", 500, 500, 500);
    const r = validate(room(), [put("z", 1000, 1000, 0, "b"), on("a", "ghost", 0, 0, "b"), put("m", 3000, 3000, 0, "b")], specsOf(b));
    expect(r.status.map((s) => s.item)).toEqual(["a", "m", "z"]);
    expect(usable(r, "a")).toBe("false/confirmed"); // UNSUPPORTED is a physical problem, and a certain one
    expect(usable(r, "m")).toBe("true/confirmed");
    expect(validate(room(), [], specsOf()).status).toEqual([]);
  });
});

describe("spec 13, 21, 49: which guessed dimensions are used", () => {
  it("13: a desk with a default knee height and a tucked chair: no issue, but a notice, and the pass is unconfirmed", () => {
    const r = validate(room(), tucked, specsOf(deskOf(), chair));
    expect(real(r)).toEqual([]);
    expect(ids(r)).toEqual(["REVIEW_DIMENSIONS:desk"]);
    expect(review(r)[0]).toMatchObject({ layer: "physical", severity: "info", items: ["desk"], params: ["kneeH"], basis: "confirmed" });
    expect(st(r, "desk").unconfirmedInputs).toEqual(["kneeH"]); // kneeW is confirmed, so it is not listed
    expect(usable(r, "desk")).toBe("true/unconfirmed");
    expect(usable(r, "chair")).toBe("true/unconfirmed"); // its "fits under" rests on the desk's guessed knee height
    expect(st(r, "chair").unconfirmedInputs).toEqual([]); // its own dimensions are all confirmed
  });

  it("13: the same scene with the knee height confirmed has no notice and a confirmed pass, with identical results otherwise", () => {
    const guessed = validate(room(), tucked, specsOf(deskOf(), chair));
    const sure = validate(room(), tucked, specsOf(deskOf({ kneeW: confirmed(1000), kneeH: confirmed(720) }), chair));
    expect(ids(sure)).toEqual([]);
    expect(usable(sure, "desk")).toBe("true/confirmed");
    expect(usable(sure, "chair")).toBe("true/confirmed");
    // 48: confirming flips labels, never values.
    expect(real(sure)).toEqual(real(guessed));
    expect(sure.status.map((s) => s.usable.value)).toEqual(guessed.status.map((s) => s.usable.value));
  });

  it("49: a guess nothing used raises no notice, and the pass stays confirmed", () => {
    // A lone desk with a default knee height, and a box that does not touch it.
    const box = spec("box", "other", 600, 600, 700);
    const r = validate(room(), [put("desk", 2000, 2000), put("box", 2000, 3300)], specsOf(deskOf(), box));
    expect(ids(r)).toEqual([]);
    expect(st(r, "desk").unconfirmedInputs).toEqual([]);
    expect(usable(r, "desk")).toBe("true/confirmed");
  });

  it("49: neighbours that only come near, without overlapping, do not use each other's guesses", () => {
    const box = spec("box", "other", 600, 600, 700);
    // The box's edge is 50 mm from the desk's: close, but nothing is evaluated between them.
    const r = validate(room(), [put("desk", 2000, 2000), put("box", 2000, 2000 + 350 + 50 + 300)], specsOf(deskOf(), box));
    expect(ids(r)).toEqual([]);
  });

  it("a notice lists only the params of the parts that were used: a chair's armrest height is not used without arms", () => {
    const plain = spec("chair", "chair", 450, 450, 900); // seatH, backD and armTop all default
    const r = validate(room(), [put("desk", 2000, 3000), put("chair", 2000, 2600, 180)], specsOf(deskOf({ kneeW: confirmed(1000), kneeH: confirmed(720) }), plain));
    expect(review(r).map((i) => `${i.items[0]}:${i.params!.join(",")}`)).toEqual(["chair:backD,seatH"]);
  });

  it("one notice per item, however many comparisons used the guess", () => {
    const box = spec("box", "other", 500, 500, 500);
    const r = validate(room(), [put("desk", 2000, 3000), put("chair", 2000, 2600, 180), put("box", 1500, 2900), put("box2", 2500, 2900, 0, "box")], specsOf(deskOf(), chair, box));
    expect(review(r).map((i) => i.id)).toEqual(["REVIEW_DIMENSIONS:desk"]);
  });

  it("confirmed params are never listed, even when used", () => {
    const sure = deskOf({ kneeW: confirmed(1000), kneeH: confirmed(720) });
    expect(review(validate(room(), tucked, specsOf(sure, chair)))).toEqual([]);
  });

  it("21: a loft with a guessed clearance makes everything under it unconfirmed, and asks to confirm it", () => {
    const loft = spec("loft", "bed", 1000, 2000, 1900, { loftClear: guess(1500) });
    const dr = spec("dr", "other", 600, 400, 1400);
    const r = validate(room(), [put("loft", 1200, 2000), put("dr", 1200, 2000)], specsOf(loft, dr));
    expect(real(r)).toEqual([]); // 1400 fits under 1500
    expect(review(r).map((i) => `${i.items[0]}:${i.params!.join(",")}`)).toEqual(["loft:loftClear"]);
    expect(usable(r, "dr")).toBe("true/unconfirmed");
    expect(usable(r, "loft")).toBe("true/unconfirmed");
    expect(st(r, "loft").clearUnder).toEqual({ value: 1500, basis: "unconfirmed" });
    // Confirmed: all of it flips, and nothing else changes.
    const sure = validate(room(), [put("loft", 1200, 2000), put("dr", 1200, 2000)], specsOf(spec("loft", "bed", 1000, 2000, 1900, { loftClear: confirmed(1500) }), dr));
    expect(ids(sure)).toEqual([]);
    expect(usable(sure, "dr")).toBe("true/confirmed");
    expect(st(sure, "loft").clearUnder).toEqual({ value: 1500, basis: "confirmed" });
  });

  it("21: the verdict does not depend on which item comes first in the list", () => {
    const loft = spec("loft", "bed", 1000, 2000, 1900, { loftClear: guess(1500) });
    const dr = spec("dr", "other", 600, 400, 1400);
    for (const order of [[put("loft", 1200, 2000), put("dr", 1200, 2000)], [put("dr", 1200, 2000), put("loft", 1200, 2000)]]) {
      const r = validate(room(), order, specsOf(loft, dr));
      expect(usable(r, "dr")).toBe("true/unconfirmed");
      expect(usable(r, "loft")).toBe("true/unconfirmed");
    }
  });

  it("a platform above a seating zone uses the loft's clearance (the pass depends on it)", () => {
    const desk = spec("desk", "desk", 1000, 600, 750, { kneeH: confirmed(700), kneeW: confirmed(600) });
    const loft = spec("loft", "bed", 1000, 2000, 1900, { loftClear: guess(1500) });
    const r = validate(room(), [put("loft", 2000, 2800), put("desk", 2000, 2400)], specsOf(desk, loft));
    expect(real(r)).toEqual([]);
    expect(review(r).map((i) => i.items[0])).toEqual(["loft"]);
    expect(usable(r, "desk")).toBe("true/unconfirmed");
  });

  it("a loft platform hanging over only a drawer zone (the dresser is clear of it) uses the loft's clearance", () => {
    // Loft x 700..1700, y 1000..3000. The dresser's body is at y 3250.., clear of the platform, but its drawer zone (y 2850..3250)
    // reaches 150 mm under it: whether drawers can open there depends on how high the platform is.
    const loft = spec("loft", "bed", 1000, 2000, 1900, { loftClear: guess(1500) });
    const dresser = spec("dresser", "dresser", 1000, 500, 900, { drawerDepth: confirmed(400) });
    const r = validate(room(), [put("loft", 1200, 2000), put("dresser", 1200, 3500)], specsOf(loft, dresser));
    expect(real(r)).toEqual([]);
    expect(review(r).map((i) => `${i.items[0]}:${i.params!.join(",")}`)).toEqual(["loft:loftClear"]);
    expect(usable(r, "dresser")).toBe("true/unconfirmed");
  });

  it("an item stacked on a support uses the support's height: the support is asked to confirm it", () => {
    const base = buildSpec("base", "other", { w: fromListing(1200), d: fromListing(600), h: guess(750) });
    const lamp = spec("lamp", "lamp", 300, 300, 400), pc = spec("pc", "other", 400, 400, 400);
    const r = validate(room(), [put("base", 2000, 2000), on("lamp", "base", -100, 0), on("pc", "base", 0, 0)], specsOf(base, lamp, pc));
    expect(real(r)).toEqual(["COLLISION:lamp+pc"]);
    expect(review(r).map((i) => `${i.items[0]}:${i.params!.join(",")}`)).toEqual(["base:h"]);
    expect(st(r, "lamp").unconfirmedInputs).toEqual([]); // its own dimensions are fine
  });

  it("an estimated room raises no notice (it is not an item's dimension) but makes every verdict unconfirmed", () => {
    const b = spec("b", "other", 500, 500, 500);
    const r = validate(room({ basis: "estimated" }), [put("b", 2000, 2000)], specsOf(b));
    expect(ids(r)).toEqual([]);
    expect(usable(r, "b")).toBe("true/unconfirmed");
  });
});

describe("engagement: where a guessed dimension counts as used", () => {
  const onlyKeys = (r: ValidationResult, item: string) => review(r).filter((i) => i.items[0] === item).flatMap((i) => i.params!);
  const sureDesk = { kneeW: confirmed(1000), kneeH: confirmed(720) };

  it("a zone's own guess is used when something stands in the zone (a chair in the seating zone uses kneeW)", () => {
    // Only the seating zone depends on kneeW here: the chair sits in the knee space, clear of the pedestals.
    const r = validate(room(), tucked, specsOf(deskOf({ kneeH: confirmed(720) }), chair));
    expect(onlyKeys(r, "desk")).toEqual(["kneeW"]);
  });

  it("an unreachable zone uses its own guessed depth", () => {
    const left = spec("bl", "other", 2000, 400, 1000), right = spec("br", "other", 2000, 400, 1000);
    const dresser = spec("dresser", "dresser", 1000, 500, 900); // drawer depth guessed
    const r = validate(room({ doors: [entrance()] }), [put("dresser", 2000, 3000), put("bl", 1000, 1700), put("br", 3000, 1700)], specsOf(dresser, left, right));
    expect(real(r)).toEqual(["WALKWAY_NARROW:dresser:dresser/drawers"]);
    expect(onlyKeys(r, "dresser")).toEqual(["drawerDepth"]);
  });

  it("the items that set a walkway pinch have their guessed dimensions used", () => {
    // The right half of the barrier is a desk whose knee height is a guess.
    const left = spec("bl", "other", 2000, 400, 1000), blocker = spec("br", "desk", 2000, 400, 1000, { kneeW: confirmed(1500) });
    const dresser = spec("dresser", "dresser", 1000, 500, 900, { drawerDepth: confirmed(400) });
    const r = validate(room({ doors: [entrance()] }), [put("dresser", 2000, 3000), put("bl", 1000, 1700), put("br", 3000, 1700)], specsOf(dresser, left, blocker));
    expect(real(r)).toContain("WALKWAY_NARROW:dresser:dresser/drawers");
    expect(onlyKeys(r, "br")).toEqual(["kneeH"]);
    expect(onlyKeys(r, "dresser")).toEqual([]);
  });

  it("a guessed dimension is used when the item is through a wall, hits an obstacle, or sits in a door's swing", () => {
    const desk = deskOf({ kneeW: confirmed(1000) }); // knee height guessed
    // Turned to face +x so its seating zone stays inside the room: only the footprint through the left wall is evaluated.
    expect(onlyKeys(validate(room(), [put("desk", 100, 2000, 90)], specsOf(desk)), "desk")).toEqual(["kneeH"]);
    const rad: Obstacle = { id: "rad", pos: { x: 2600, y: 2000 }, rotDeg: 0, rect: { cx: 0, cy: 0, w: 300, d: 300 }, z0: 100, z1: 800 };
    expect(onlyKeys(validate(room({ obstacles: [rad] }), [put("desk", 2000, 2000)], specsOf(desk)), "desk")).toEqual(["kneeH"]);
    // Not an entrance: a desk blocking an entrance would also be evaluated by the walkway rule, hiding what this checks.
    const swing: Door = { id: "d", wall: 0, offset: 1000, width: 800, height: 2000, hinge: "left", swing: "in", entrance: false };
    // Facing +y, so its seating zone is in the room and only the desk itself meets the swing.
    expect(onlyKeys(validate(room({ doors: [swing] }), [put("desk", 1000, 400, 180)], specsOf(desk)), "desk")).toEqual(["kneeH"]);
    // And none of those without the contact (a radiator in a far corner, a door a long way off).
    const far: Obstacle = { ...rad, id: "far", pos: { x: 3500, y: 500 } };
    expect(onlyKeys(validate(room({ obstacles: [far], doors: [swing] }), [put("desk", 2000, 3000)], specsOf(desk)), "desk")).toEqual([]);
  });

  it("furniture in front of a window uses its guessed height", () => {
    const tall = buildSpec("tall", "other", { w: fromListing(600), d: fromListing(600), h: guess(2000) });
    const r = validate(room({ windows: [{ id: "w", wall: 0, offset: 2000, width: 1200, sill: 900, top: 1900 }] }), [put("tall", 2000, 500)], specsOf(tall));
    expect(real(r)).toEqual(["WINDOW_BLOCKED:tall+window:w"]);
    expect(onlyKeys(r, "tall")).toEqual(["h"]);
  });

  it("a narrow walkway set by the walls alone still uses the zone's guessed depth", () => {
    // An L-shaped room whose arm is 700 mm wide: the dresser's drawer zone is reached along a corridor too narrow
    // by itself. No item sets the pinch, so the zone is what the evaluation used.
    const arm: Vec2[] = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 2000 }, { x: 700, y: 2000 }, { x: 700, y: 4000 }, { x: 0, y: 4000 }];
    const dresser = spec("dresser", "dresser", 600, 400, 900); // drawer depth guessed (320)
    const r = validate(room({ outline: arm, doors: [entrance()] }), [put("dresser", 350, 3750)], specsOf(dresser));
    expect(real(r)).toEqual(["WALKWAY_NARROW:dresser:dresser/drawers"]);
    expect(onlyKeys(r, "dresser")).toEqual(["drawerDepth"]);
  });

  it("a wall shelf over a window uses its guessed dimensions", () => {
    const shelf = buildSpec("shelf", "shelf", { w: fromListing(1000), d: fromListing(250), h: guess(30) });
    const placed: Placement = { id: "shelf", specId: "shelf", pos: { x: 0, y: 0 }, rotDeg: 0, base: { kind: "wall", wall: 0, offset: 2000, mountZ: 1500 } };
    const r = validate(room({ windows: [{ id: "w", wall: 0, offset: 2000, width: 1200, sill: 900, top: 1900 }] }), [placed], specsOf(shelf));
    expect(onlyKeys(r, "shelf")).toEqual(["h"]);
  });

  it("with everything confirmed none of these raise a notice", () => {
    const desk = deskOf(sureDesk);
    const rad: Obstacle = { id: "rad", pos: { x: 2600, y: 2000 }, rotDeg: 0, rect: { cx: 0, cy: 0, w: 300, d: 300 }, z0: 100, z1: 800 };
    expect(review(validate(room({ obstacles: [rad] }), [put("desk", 2000, 2000)], specsOf(desk)))).toEqual([]);
  });
});

describe("provenance through stacks (the support's dimensions count)", () => {
  const lamp = spec("lamp", "lamp", 300, 300, 400), pc = spec("pc", "other", 400, 400, 400);
  const stack = (h: Param) => {
    const base = buildSpec("base", "other", { w: fromListing(1200), d: fromListing(600), h });
    return validate(room(), [put("base", 2000, 2000), on("lamp", "base", -100, 0), on("pc", "base", 0, 0)], specsOf(base, lamp, pc));
  };

  it("a collision between two items stacked on a guessed-height support is unconfirmed; with the height confirmed it is confirmed", () => {
    expect(stack(guess(750)).issues.find((i) => i.rule === "COLLISION")!.basis).toBe("unconfirmed");
    expect(stack(confirmed(750)).issues.find((i) => i.rule === "COLLISION")!.basis).toBe("confirmed");
  });

  it("is the same value either way: only the label changes", () => {
    const a = stack(guess(750)).issues.find((i) => i.rule === "COLLISION")!, b = stack(confirmed(750)).issues.find((i) => i.rule === "COLLISION")!;
    expect({ ...a, basis: "x" }).toEqual({ ...b, basis: "x" });
  });

  it("a stacked item's use zone is only as sure as its support's height", () => {
    const cab = spec("cab", "storage", 500, 400, 300), tall = spec("tall", "other", 500, 300, 2000);
    const run = (h: Param) => {
      const base = buildSpec("base", "other", { w: fromListing(1200), d: fromListing(600), h });
      // The cabinet's front zone (y 1200..1800) is blocked by a tall item standing in it.
      return validate(room(), [put("base", 2000, 2000), on("cab", "base", 0, 0), put("tall", 2000, 1500)], specsOf(base, cab, tall));
    };
    const blocked = (r: ValidationResult) => r.issues.find((i) => i.id === "ACCESS_BLOCKED:cab+tall:cab/front")!;
    expect(blocked(run(guess(750))).basis).toBe("unconfirmed");
    expect(blocked(run(confirmed(750))).basis).toBe("confirmed");
  });

  it("26: a chain fridge > microwave > box through the ceiling is unconfirmed if any link's height is a guess", () => {
    const mw = spec("mw", "microwave", 450, 350, 300), box = spec("box", "other", 300, 300, 400);
    const run = (fridgeH: Param, mwH: Param) => {
      const fridge = buildSpec("fridge", "fridge", { w: fromListing(600), d: fromListing(600), h: fridgeH });
      const microwave = buildSpec("mw", "microwave", { w: fromListing(450), d: fromListing(350), h: mwH });
      return validate(room({ ceiling: 2400 }), [put("fridge", 2000, 2000), on("mw", "fridge", 0, 0), on("box", "mw", 0, 0)], specsOf(fridge, microwave, box));
    };
    const basis = (r: ValidationResult) => r.issues.find((i) => i.id === "LOW_CLEARANCE:box+ceiling")!.basis;
    expect(basis(run(confirmed(1800), confirmed(300)))).toBe("confirmed");
    expect(basis(run(guess(1800), confirmed(300)))).toBe("unconfirmed");
    expect(basis(run(confirmed(1800), guess(300)))).toBe("unconfirmed");
    expect(mw.specId).toBe("mw");
  });
});

describe("usable (spec 3.3): what makes an item unusable", () => {
  const b = (id: string, w = 600, d = 600, h = 500) => spec(id, "other", w, d, h);
  const dresser = spec("dresser", "dresser", 1000, 500, 900, { drawerDepth: confirmed(400) });

  it("a collision makes both items unusable", () => {
    const r = validate(room(), [put("a", 2000, 2000), put("b", 2300, 2000)], specsOf(b("a"), b("b")));
    expect([usable(r, "a"), usable(r, "b")]).toEqual(["false/confirmed", "false/confirmed"]);
  });

  it("being through the ceiling, through a wall, or unsupported makes the item unusable", () => {
    expect(usable(validate(room(), [put("t", 2000, 2000)], specsOf(b("t", 600, 600, 3000))), "t")).toBe("false/confirmed");
    expect(usable(validate(room(), [put("w", 100, 2000)], specsOf(b("w"))), "w")).toBe("false/confirmed");
    expect(usable(validate(room(), [on("o", "ghost", 0, 0, "b")], specsOf(b("b"))), "o")).toBe("false/confirmed");
  });

  it("a wall shelf over a window is unusable", () => {
    const shelf = spec("shelf", "shelf", 1000, 250, 30);
    const placed: Placement = { id: "shelf", specId: "shelf", pos: { x: 0, y: 0 }, rotDeg: 0, base: { kind: "wall", wall: 0, offset: 2000, mountZ: 1500 } };
    const r = validate(room({ windows: [{ id: "w", wall: 0, offset: 2000, width: 1200, sill: 900, top: 1900 }] }), [placed], specsOf(shelf));
    expect(usable(r, "shelf")).toBe("false/confirmed");
  });

  it("blocked drawers make the dresser unusable, but not the item that blocks them", () => {
    // A box 300 mm in front of the drawers (400 deep).
    const r = validate(room(), [put("dresser", 2000, 1000, 180), put("blk", 2000, 1250 + 300 + 500)], specsOf(dresser, b("blk", 1000, 1000, 500)));
    expect(real(r)).toEqual(["ACCESS_BLOCKED:blk+dresser:dresser/drawers"]);
    expect(usable(r, "dresser")).toBe("false/confirmed");
    expect(usable(r, "blk")).toBe("true/confirmed"); // standing in someone's drawer zone is not a problem for the box itself
  });

  it("two dressers whose drawer zones overlap are both unusable", () => {
    const r = validate(room(), [put("a", 2000, 1000, 180, "dresser"), put("b", 2000, 2100, 0, "dresser")], specsOf(dresser));
    expect(real(r)).toEqual(["CLEARANCE_CONFLICT:a+b"]);
    expect([usable(r, "a"), usable(r, "b")]).toEqual(["false/confirmed", "false/confirmed"]);
  });

  it("a zone that can't be reached makes its owner unusable", () => {
    const wall = [spec("bl", "other", 2000, 400, 1000), spec("br", "other", 2000, 400, 1000)];
    const r = validate(room({ doors: [entrance()] }), [put("dresser", 2000, 3000), put("bl", 1000, 1700), put("br", 3000, 1700)], specsOf(dresser, ...wall));
    expect(real(r)).toEqual(["WALKWAY_NARROW:dresser:dresser/drawers"]);
    expect(usable(r, "dresser")).toBe("false/confirmed");
    expect(usable(r, "bl")).toBe("true/confirmed");
  });

  it("an item in a door's swing, or in front of a window, is still usable (that is a room problem, not its own)", () => {
    // Wall 2 runs along y = 4000 towards -x, so a window at offset 2500 is centred at x = 1500.
    const door: Door = { ...entrance(), swing: "in", width: 800, offset: 1000 };
    const r = validate(room({ doors: [door], windows: [{ id: "w", wall: 2, offset: 2500, width: 1200, sill: 900, top: 1900 }] }),
      [put("in-swing", 1350, 700, 0, "s"), put("by-window", 1500, 3700, 0, "tall")], specsOf(b("s", 100, 100, 500), b("tall", 600, 600, 2000)));
    expect(ids(r)).toEqual(expect.arrayContaining(["DOOR_BLOCKED:door:E+in-swing", "WINDOW_BLOCKED:by-window+window:w"]));
    expect(usable(r, "in-swing")).toBe("true/confirmed");
    expect(usable(r, "by-window")).toBe("true/confirmed");
  });

  it("17: a desk under a loft whose seating zone is reachable is usable and confirmed; with the platform too low it is not (18)", () => {
    const desk = spec("desk", "desk", 1000, 600, 750, { kneeH: confirmed(700), kneeW: confirmed(600) });
    const at = (clear: number) => validate(room({ doors: [entrance()] }), [put("loft", 2000, 2800), put("desk", 2000, 2400)],
      specsOf(desk, spec("loft", "bed", 1000, 2000, 1900, { loftClear: confirmed(clear) })));
    const ok = at(1500);
    expect(ids(ok)).toEqual([]);
    expect(usable(ok, "desk")).toBe("true/confirmed");
    // 18: platform at 1200, below the seated headroom of 1300: only the seating zone is blocked, there is no physical issue.
    const low = at(1200);
    expect(ids(low)).toEqual(["ACCESS_BLOCKED:desk+loft:desk/seating"]);
    expect(usable(low, "desk")).toBe("false/confirmed");
    expect(usable(low, "loft")).toBe("true/confirmed");
  });

  it("19: a desk whose seating zone is walled in is not usable", () => {
    const desk = spec("desk", "desk", 1000, 600, 750, { kneeH: confirmed(700), kneeW: confirmed(600) });
    // Desk at (2000,3000): front y 2700, seating zone y 1950..2700, x 1700..2300. Boxes touching (not overlapping) the zone
    // and the desk close it in on three sides, with the desk itself as the fourth.
    const walls = [spec("l", "other", 500, 750, 1000), spec("r", "other", 500, 750, 1000), spec("t", "other", 1600, 50, 1000)];
    const r = validate(room({ doors: [entrance()] }), [put("desk", 2000, 3000), put("l", 1450, 2325), put("r", 2550, 2325), put("t", 2000, 1925)], specsOf(desk, ...walls));
    expect(real(r)).toEqual(["WALKWAY_NARROW:desk:desk/seating"]);
    expect(usable(r, "desk")).toBe("false/confirmed");
  });
});

describe("usable: how sure the verdict is", () => {
  it("a 'no' is certain if any cause is; with only unconfirmed causes it is unconfirmed", () => {
    const box = spec("a", "other", 600, 600, 500), desk = spec("desk", "desk", 1400, 700, 750, { kneeW: confirmed(1000) }); // knee height guessed
    // The desk's right pedestal (x 1900..2100) overlaps the box; the desk's solids depend on the guessed knee height.
    const alone = validate(room(), [put("desk", 1400, 2000), put("a", 2000, 2000)], specsOf(desk, box));
    expect(real(alone)).toEqual(["COLLISION:a+desk"]);
    expect(usable(alone, "a")).toBe("false/unconfirmed");
    // Add a second, confirmed collision for the box: now it is certainly unusable.
    const other = spec("c", "other", 600, 600, 500);
    const both = validate(room(), [put("desk", 1400, 2000), put("a", 2000, 2000), put("c", 2300, 2500)], specsOf(desk, box, other));
    expect(real(both)).toEqual(expect.arrayContaining(["COLLISION:a+desk", "COLLISION:a+c"]));
    expect(usable(both, "a")).toBe("false/confirmed");
    expect(usable(both, "desk")).toBe("false/unconfirmed");
  });

  it("a 'yes' is only as sure as what it was compared against", () => {
    const loft = spec("loft", "bed", 1000, 2000, 1900, { loftClear: guess(1500) });
    const dr = spec("dr", "other", 600, 400, 1400), far = spec("far", "other", 500, 500, 500);
    const r = validate(room(), [put("loft", 1200, 2000), put("dr", 1200, 2000), put("far", 3200, 3200)], specsOf(loft, dr, far));
    expect(usable(r, "dr")).toBe("true/unconfirmed"); // fits under a platform whose height is a guess
    expect(usable(r, "far")).toBe("true/confirmed"); // never compared with it
  });
});

describe("clearUnder", () => {
  it("is the underside of the lowest overhead part, as a confirmed or unconfirmed value", () => {
    const guessed = validate(room(), [put("desk", 2000, 2000)], specsOf(deskOf()));
    expect(st(guessed, "desk").clearUnder).toEqual({ value: 720, basis: "unconfirmed" }); // 750 - 30 default
    const sure = validate(room(), [put("desk", 2000, 2000)], specsOf(deskOf({ kneeW: confirmed(1000), kneeH: confirmed(700) })));
    expect(st(sure, "desk").clearUnder).toEqual({ value: 700, basis: "confirmed" });
  });

  it("14: a loft with a confirmed 1500 mm clearance says so, and a 1400 dresser under it is fine", () => {
    const loft = spec("loft", "bed", 1000, 2000, 1900, { loftClear: confirmed(1500) });
    const r = validate(room(), [put("loft", 1200, 2000), put("dr", 1200, 2000)], specsOf(loft, spec("dr", "other", 600, 400, 1400)));
    expect(ids(r)).toEqual([]);
    expect(st(r, "loft").clearUnder).toEqual({ value: 1500, basis: "confirmed" });
    expect(st(r, "dr").clearUnder).toBeUndefined();
  });

  it("has none for an item with nothing overhead (a bed on the floor, a box)", () => {
    const r = validate(room(), [put("bed", 2000, 2000), put("box", 3200, 3200)], specsOf(spec("bed", "bed", 2000, 1000, 500), spec("box", "other", 500, 500, 500)));
    expect(r.status.every((s) => s.clearUnder === undefined)).toBe(true);
  });

  it("takes the lowest of several overhead parts, measured from the floor, including the height of what it stands on", () => {
    const twoDecks: ItemSpec = {
      specId: "bunk", category: "bed", params: {}, walkable: false,
      solids: [
        { id: "high", rect: { cx: 0, cy: 0, w: 1000, d: 2000 }, z0: 1800, z1: 1900, basis: "confirmed", overhead: true },
        { id: "low", rect: { cx: 0, cy: 0, w: 1000, d: 2000 }, z0: 1000, z1: 1100, basis: "unconfirmed", overhead: true },
      ],
      surfaces: [],
    };
    const r = validate(room(), [put("bunk", 2000, 2000)], specsOf(twoDecks));
    expect(st(r, "bunk").clearUnder).toEqual({ value: 1000, basis: "unconfirmed" }); // the lowest one, and its own basis
    // Standing on a 500 mm table, the desk's underside is 500 + 720 above the floor.
    const table = spec("table", "other", 2000, 1000, 500);
    const stacked = validate(room(), [put("table", 2000, 2000), on("desk", "table", 0, 0)], specsOf(table, deskOf({ kneeW: confirmed(1000), kneeH: confirmed(700) })));
    expect(st(stacked, "desk").clearUnder).toEqual({ value: 1200, basis: "confirmed" });
  });
});

describe("determinism and symmetry of status", () => {
  const specs = specsOf(
    deskOf(), chair, spec("loft", "bed", 1000, 2000, 1900, { loftClear: guess(1500) }),
    spec("dresser", "dresser", 1000, 500, 900), spec("box", "other", 600, 600, 700), spec("lamp", "lamp", 250, 250, 400),
  );
  const scene: Placement[] = [
    put("desk", 2000, 3000), put("chair", 2000, 2600, 180), put("loft", 700, 1000), put("dresser", 3300, 700, 180),
    put("box", 3300, 1500), on("lamp", "desk", 100, 0), put("box2", 1200, 3300, 0, "box"),
  ];
  const world = (): RoomGeometry => room({ doors: [entrance()] });
  const rad: Obstacle = { id: "r", pos: { x: 3900, y: 2000 }, rotDeg: 0, rect: { cx: 0, cy: 0, w: 150, d: 600 }, z0: 100, z1: 800 };

  it("results (issues and status) do not depend on the order of the placements", () => {
    const ref = JSON.stringify(validate(world(), scene, specs));
    expect(JSON.parse(ref).issues.some((i: { rule: string }) => i.rule === "REVIEW_DIMENSIONS")).toBe(true);
    for (let k = 1; k < scene.length; k++) {
      const rot = [...scene.slice(k), ...scene.slice(0, k)];
      expect(JSON.stringify(validate(world(), rot, specs))).toBe(ref);
      expect(JSON.stringify(validate(world(), [...rot].reverse(), specs))).toBe(ref);
    }
    expect(rad.id).toBe("r");
  });

  it("turning the whole room 90° leaves every item's status unchanged", () => {
    const turn = (p: Vec2): Vec2 => ({ x: 4000 - p.y, y: p.x });
    const w = world();
    const turned: RoomGeometry = { ...w, doors: w.doors!.map((d) => ({ ...d, wall: (d.wall + 1) % 4 })) };
    const items = scene.map((p): Placement => (p.base ? p : { ...p, pos: turn(p.pos), rotDeg: p.rotDeg + 90 }));
    const a = validate(w, scene, specs), b = validate(turned, items, specs);
    expect(b.status).toEqual(a.status);
    expect(review(b).map((i) => `${i.id}:${i.params}`)).toEqual(review(a).map((i) => `${i.id}:${i.params}`));
  });
});

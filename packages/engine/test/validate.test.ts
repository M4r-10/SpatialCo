import { describe, expect, it } from "vitest";
import { buildSpec, confirmed, fromListing, validate } from "../src";
import type { ItemSpec, Obstacle, Placement, RoomGeometry, Vec2 } from "../src";

const rect4k = (): Vec2[] => [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
const L: Vec2[] = [
  { x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 2000 }, { x: 2000, y: 2000 }, { x: 2000, y: 4000 }, { x: 0, y: 4000 },
];

function room(over: Partial<RoomGeometry> = {}): RoomGeometry {
  return { outline: rect4k(), ceiling: 2400, basis: "user-confirmed", obstacles: [], ...over };
}
const dims = (w: number, d: number, h: number) => ({ w: fromListing(w), d: fromListing(d), h: fromListing(h) });
const box = (id: string, w: number, d: number, h: number) => buildSpec(id, "other", dims(w, d, h));
const specsOf = (...s: ItemSpec[]) => new Map(s.map((x) => [x.specId, x]));
const at = (id: string, x: number, y: number, rotDeg = 0): Placement => ({ id, specId: id, pos: { x, y }, rotDeg });
const rules = (r: ReturnType<typeof validate>) => r.issues.map((i) => `${i.rule}:${i.items.join("+")}`);

describe("COLLISION", () => {
  const specs = specsOf(box("a", 1000, 1000, 500), box("b", 1000, 1000, 500));

  it("ignores touching and sub-tolerance overlap, flags real overlap", () => {
    expect(rules(validate(room(), [at("a", 1000, 1000), at("b", 2000, 1000)], specs))).toEqual([]); // 0 mm
    expect(rules(validate(room(), [at("a", 1000, 1000), at("b", 1999, 1000)], specs))).toEqual([]); // 1 mm
    expect(rules(validate(room(), [at("a", 1000, 1000), at("b", 1997, 1000)], specs))).toEqual(["COLLISION:a+b"]); // 3 mm
  });

  it("does not collide items that overlap in plan but not in height", () => {
    const s = specsOf(box("a", 1000, 1000, 500), buildSpec("b", "bed", dims(1000, 1000, 600), { loftClear: confirmed(500) }));
    // Centred in the room so the bed's access zone is inside it: this test is about height only.
    expect(rules(validate(room(), [at("a", 2000, 2000), at("b", 2000, 2000)], s))).toEqual([]);
  });

  it("uses oriented shapes, not bounding boxes", () => {
    const hit = validate(room(), [at("a", 1000, 1000), at("b", 1800, 1800, 45)], specs);
    const miss = validate(room(), [at("a", 1000, 1000), at("b", 2100, 2100, 45)], specs);
    expect(rules(hit)).toEqual(["COLLISION:a+b"]);
    expect(rules(miss)).toEqual([]);
  });

  it("lets an item sit in the notch of an L-shaped item without colliding, and collides with the arm", () => {
    const lShape: ItemSpec = {
      specId: "ldesk", category: "desk", params: {}, walkable: false,
      solids: [
        { id: "long", rect: { cx: 0, cy: -700, w: 2000, d: 600 }, z0: 0, z1: 500, basis: "confirmed" },
        { id: "short", rect: { cx: 700, cy: 100, w: 600, d: 1000 }, z0: 0, z1: 500, basis: "confirmed" },
      ],
    };
    const s = specsOf(lShape, box("n", 500, 500, 500));
    expect(rules(validate(room(), [at("ldesk", 2000, 2000), at("n", 1700, 2200)], s))).toEqual([]);
    expect(rules(validate(room(), [at("ldesk", 2000, 2000), at("n", 2700, 2100)], s))).toEqual(["COLLISION:ldesk+n"]);
  });

  it("collides with a room obstacle", () => {
    const rad: Obstacle = { id: "rad", pos: { x: 3500, y: 2000 }, rotDeg: 0, rect: { cx: 0, cy: 0, w: 300, d: 1000 }, z0: 100, z1: 900 };
    const r = room({ obstacles: [rad] });
    expect(rules(validate(r, [at("a", 3000, 2000)], specs))).toEqual(["COLLISION:a+obstacle:rad"]);
    expect(rules(validate(r, [at("a", 2000, 2000)], specs))).toEqual([]);
  });

  it("never reports an item colliding with itself, even when its own solids overlap", () => {
    // An L-shaped desk drawn as two rectangles that overlap in the corner (100 mm x 600 mm).
    // Without the same-owner guard this would be reported as the desk colliding with itself.
    const lDesk: ItemSpec = {
      specId: "ldesk", category: "desk", params: {}, walkable: false,
      solids: [
        { id: "long", rect: { cx: 0, cy: 0, w: 2000, d: 600 }, z0: 0, z1: 750, basis: "confirmed" },
        { id: "short", rect: { cx: 800, cy: 0, w: 600, d: 1600 }, z0: 0, z1: 750, basis: "confirmed" },
      ],
    };
    expect(rules(validate(room(), [at("ldesk", 2000, 2000)], specsOf(lDesk)))).toEqual([]);
    // And the regular desk template, whose parts only touch, is also clean.
    const desk = buildSpec("desk", "desk", dims(1400, 700, 750), { kneeH: confirmed(700), kneeW: confirmed(1000) });
    expect(rules(validate(room(), [at("desk", 2000, 2000)], specsOf(desk)))).toEqual([]);
  });

  it("ignores walkable items such as rugs", () => {
    const s = specsOf(buildSpec("rug", "rug", dims(2000, 1500, 15)), box("a", 1000, 1000, 500));
    expect(rules(validate(room(), [at("rug", 2000, 2000), at("a", 2000, 2000)], s))).toEqual([]);
  });

  it("reports one issue per pair even when many solids overlap", () => {
    const desk = buildSpec("desk", "desk", dims(1400, 700, 750), { kneeH: confirmed(700), kneeW: confirmed(1000) });
    const s = specsOf(desk, box("a", 3000, 3000, 2000));
    const r = validate(room(), [at("desk", 2000, 2000), at("a", 2000, 2000)], s);
    expect(r.issues.filter((i) => i.rule === "COLLISION").map((i) => i.id)).toEqual(["COLLISION:a+desk"]);
    expect(rules(r)).toContain("ACCESS_BLOCKED:a+desk"); // the giant box also stands in the desk's seating zone
  });
});

describe("chair under desk", () => {
  const desk = buildSpec("desk", "desk", dims(1400, 700, 750), { kneeH: confirmed(700), kneeW: confirmed(1000) });
  const chairSpec = (extra = {}) =>
    buildSpec("chair", "chair", dims(450, 450, 900), { seatH: confirmed(460), backD: confirmed(60), ...extra });
  // Desk at (2000,3000) spans y 2650..3350 with its front facing -y. A chair facing it is rotated 180°.
  const run = (chairX: number, chairY: number, extra = {}) =>
    validate(room(), [at("desk", 2000, 3000), at("chair", chairX, chairY, 180)], specsOf(desk, chairSpec(extra)));

  it("is fine when the seat is tucked under the top and the backrest stays outside", () => {
    expect(rules(run(2000, 2600))).toEqual([]);
  });

  it("is fine when the chair is pulled out in front of the desk", () => {
    expect(rules(run(2000, 2300))).toEqual([]);
  });

  it("collides when the chair runs into a desk pedestal", () => {
    expect(rules(run(1500, 2600))).toEqual(["COLLISION:chair+desk"]);
  });

  it("reports low clearance, with the numbers, when the backrest is pushed under the top", () => {
    const r = run(2000, 2820);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ rule: "LOW_CLEARANCE", items: ["chair", "desk"], measured: 700, required: 900 });
  });

  it("reports low clearance when the armrests are taller than the knee space", () => {
    const r = run(2000, 2600, { armTop: confirmed(760) });
    expect(r.issues[0]).toMatchObject({ rule: "LOW_CLEARANCE", items: ["chair", "desk"], measured: 700, required: 760 });
  });

  it("is fine when the armrests fit under the top", () => {
    expect(rules(run(2000, 2600, { armTop: confirmed(650) }))).toEqual([]);
  });
});

describe("furniture under a loft bed", () => {
  const loft = buildSpec("loft", "bed", dims(1000, 2000, 1900), { loftClear: confirmed(1500) });
  // The loft spans x 700..1700, leaving 700 mm to the left wall for getting in (the bed needs 600).
  const under = (h: number, x = 1200) =>
    validate(room(), [at("loft", 1200, 2000), at("dr", x, 2000)], specsOf(loft, box("dr", 600, 400, h)));

  it("allows a dresser shorter than the clearance", () => {
    expect(rules(under(1400))).toEqual([]);
  });
  it("reports low clearance for a dresser taller than the clearance", () => {
    expect(under(1550).issues[0]).toMatchObject({ rule: "LOW_CLEARANCE", items: ["dr", "loft"], measured: 1500, required: 1550 });
  });
  it("applies when the dresser is only half under the platform, and not when it is clear of it", () => {
    expect(rules(under(1550, 1700))).toEqual(["LOW_CLEARANCE:dr+loft"]);
    expect(rules(under(1550, 2100))).toEqual([]);
    expect(rules(under(1400, 1700))).toEqual([]);
  });
});

describe("OUT_OF_ROOM and ceiling", () => {
  const specs = specsOf(box("a", 1000, 1000, 500), box("tall", 500, 500, 2500));

  it("flags an item through a wall; allows flush and sub-tolerance contact", () => {
    expect(rules(validate(room(), [at("a", 100, 2000)], specs))).toEqual(["OUT_OF_ROOM:a"]);
    expect(rules(validate(room(), [at("a", 500, 2000)], specs))).toEqual([]);
    expect(rules(validate(room(), [at("a", 499, 2000)], specs))).toEqual([]);
    expect(rules(validate(room(), [at("a", 497, 2000)], specs))).toEqual(["OUT_OF_ROOM:a"]);
  });

  it("flags an item in the inner corner of an L-shaped room", () => {
    const r = room({ outline: L });
    expect(rules(validate(r, [at("a", 3000, 1000)], specs))).toEqual([]);
    expect(rules(validate(r, [at("a", 1000, 3000)], specs))).toEqual([]);
    expect(rules(validate(r, [at("a", 2000, 2000)], specs))).toEqual(["OUT_OF_ROOM:a"]);
  });

  it("flags an item taller than the ceiling", () => {
    const r = validate(room(), [at("tall", 2000, 2000)], specs);
    expect(r.issues[0]).toMatchObject({ rule: "LOW_CLEARANCE", items: ["ceiling", "tall"], measured: 2400, required: 2500 });
  });
});

describe("determinism", () => {
  it("returns identical output regardless of placement order", () => {
    const specs = specsOf(box("a", 900, 900, 500), box("b", 900, 900, 500), box("c", 900, 900, 700), box("d", 900, 900, 2500));
    const ps = [at("a", 1000, 1000), at("b", 1500, 1200), at("c", 1700, 1500), at("d", 300, 300), at("a2", 3500, 3900)]
      .map((p) => (p.id === "a2" ? { ...p, specId: "a" } : p));
    const base = JSON.stringify(validate(room(), ps, specs));
    expect(base).toContain("COLLISION");
    for (const order of [[...ps].reverse(), [ps[2]!, ps[4]!, ps[0]!, ps[3]!, ps[1]!], [ps[3]!, ps[1]!, ps[4]!, ps[2]!, ps[0]!]]) {
      expect(JSON.stringify(validate(room(), order, specs))).toBe(base);
    }
  });

  it("throws a clear error for an unknown spec", () => {
    expect(() => validate(room(), [{ id: "x", specId: "nope", pos: { x: 0, y: 0 }, rotDeg: 0 }], new Map())).toThrow(/unknown spec "nope"/);
  });
});

describe("provenance (confirmed vs unconfirmed)", () => {
  const twoBoxes = (unconfirmedDims = false) => {
    const d = unconfirmedDims
      ? { w: { value: 1000, source: "template-default" as const }, d: fromListing(1000), h: fromListing(500) }
      : dims(1000, 1000, 500);
    return specsOf(buildSpec("a", "other", d), box("b", 1000, 1000, 500));
  };
  const ps = [at("a", 1000, 1000), at("b", 1500, 1000)];

  it("marks results confirmed when every input is", () => {
    expect(validate(room(), ps, twoBoxes()).issues[0]!.basis).toBe("confirmed");
  });
  it("marks a result unconfirmed when an involved item's dimensions were guessed", () => {
    expect(validate(room(), ps, twoBoxes(true)).issues[0]!.basis).toBe("unconfirmed");
  });
  it("marks every result unconfirmed when the room geometry is only estimated", () => {
    const r = validate(room({ basis: "estimated" }), ps, twoBoxes());
    expect(r.issues.every((i) => i.basis === "unconfirmed")).toBe(true);
  });
  it("does not change the numbers when a guessed value is confirmed, only the basis", () => {
    const desk = (kneeH: ReturnType<typeof confirmed> | undefined) =>
      buildSpec("desk", "desk", dims(1400, 700, 750), { kneeW: confirmed(1000), ...(kneeH && { kneeH }) });
    const chair = buildSpec("chair", "chair", dims(450, 450, 900), { seatH: confirmed(460), backD: confirmed(60), armTop: confirmed(760) });
    const go = (d: ItemSpec) => validate(room(), [at("desk", 2000, 3000), at("chair", 2000, 2600, 180)], specsOf(d, chair)).issues[0]!;
    const guessed = go(desk(undefined)), sure = go(desk(confirmed(720)));
    expect({ ...guessed, basis: "x" }).toEqual({ ...sure, basis: "x" });
    expect(guessed.basis).toBe("unconfirmed");
    expect(sure.basis).toBe("confirmed");
  });
});

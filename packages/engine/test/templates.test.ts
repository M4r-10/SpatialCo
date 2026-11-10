import { describe, expect, it } from "vitest";
import { buildSpec, confirmed, fromListing } from "../src";

const dims = (w: number, d: number, h: number) => ({ w: fromListing(w), d: fromListing(d), h: fromListing(h) });

describe("buildSpec", () => {
  it("makes a plain box for categories without a template", () => {
    const s = buildSpec("dresser1", "dresser", dims(900, 450, 1000));
    expect(s.solids).toHaveLength(1);
    expect(s.solids[0]).toMatchObject({ rect: { cx: 0, cy: 0, w: 900, d: 450 }, z0: 0, z1: 1000, basis: "confirmed" });
    expect(s.walkable).toBe(false);
  });

  it("marks rugs walkable", () => {
    expect(buildSpec("rug", "rug", dims(2000, 1500, 15)).walkable).toBe(true);
  });

  it("builds a desk as a top slab on two side pedestals, leaving knee space between", () => {
    const s = buildSpec("desk", "desk", dims(1400, 700, 750), { kneeH: confirmed(700), kneeW: confirmed(1000) });
    const by = Object.fromEntries(s.solids.map((x) => [x.id, x]));
    expect(by.top).toMatchObject({ rect: { w: 1400, d: 700 }, z0: 700, z1: 750 });
    expect(by["pedestal-l"]).toMatchObject({ rect: { cx: -600, w: 200 }, z0: 0, z1: 700 });
    expect(by["pedestal-r"]).toMatchObject({ rect: { cx: 600, w: 200 }, z0: 0, z1: 700 });
  });

  it("builds a desk with no pedestals when the knee space spans the whole width", () => {
    const s = buildSpec("table", "desk", dims(1200, 600, 750), { kneeW: confirmed(1200), kneeH: confirmed(720) });
    expect(s.solids.map((x) => x.id)).toEqual(["top"]);
  });

  it("builds a chair as a seat plus a rear backrest, front facing -y", () => {
    const s = buildSpec("chair", "chair", dims(450, 450, 900), { seatH: confirmed(460), backD: confirmed(60) });
    const by = Object.fromEntries(s.solids.map((x) => [x.id, x]));
    expect(by.seat).toMatchObject({ z0: 380, z1: 460, rect: { w: 450, d: 390, cy: -30 } });
    expect(by.back).toMatchObject({ z0: 460, z1: 900, rect: { w: 450, d: 60, cy: 195 } });
    expect(s.solids).toHaveLength(2);
  });

  it("adds armrests only when an arm height above the seat is given", () => {
    const withArms = buildSpec("c", "chair", dims(450, 450, 900), { armTop: confirmed(650) });
    expect(withArms.solids.map((x) => x.id)).toEqual(["seat", "back", "arm-l", "arm-r"]);
    expect(withArms.solids.find((x) => x.id === "arm-l")).toMatchObject({ z0: 460, z1: 650 });
  });

  it("builds a floor bed as a full box and a loft bed as a raised platform", () => {
    const floor = buildSpec("bed", "bed", dims(1000, 2000, 600));
    expect(floor.solids[0]).toMatchObject({ z0: 0, z1: 600 });
    const loft = buildSpec("loft", "bed", dims(1000, 2000, 1900), { loftClear: confirmed(1500) });
    expect(loft.solids).toEqual([expect.objectContaining({ id: "platform", z0: 1500, z1: 1900 })]);
  });

  describe("provenance", () => {
    it("is confirmed when every contributing parameter is", () => {
      const s = buildSpec("d", "desk", dims(1400, 700, 750), { kneeH: confirmed(700), kneeW: confirmed(1000) });
      expect(s.solids.every((x) => x.basis === "confirmed")).toBe(true);
    });
    it("becomes unconfirmed when a parameter was left to the template default", () => {
      const s = buildSpec("d", "desk", dims(1400, 700, 750), { kneeH: confirmed(700) }); // kneeW defaulted
      const by = Object.fromEntries(s.solids.map((x) => [x.id, x]));
      expect(by.top!.basis).toBe("confirmed"); // top does not depend on kneeW
      expect(by["pedestal-l"]!.basis).toBe("unconfirmed");
      expect(s.params.kneeW!.source).toBe("template-default");
    });
    it("is unconfirmed if the listing dimensions themselves are", () => {
      const s = buildSpec("x", "other", { w: { value: 500, source: "template-default" }, d: fromListing(500), h: fromListing(500) });
      expect(s.solids[0]!.basis).toBe("unconfirmed");
    });
  });
});

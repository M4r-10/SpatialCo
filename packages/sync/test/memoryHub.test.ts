import { describe, expect, it } from "vitest";
import { MemoryHub, mulberry32 } from "../src";

function collect(hub: MemoryHub, peers: number) {
  const ts = Array.from({ length: peers }, () => hub.connect());
  const inbox: number[][] = ts.map(() => []);
  ts.forEach((t, i) => t.onMessage((m) => inbox[i]!.push(m[0]!)));
  return { ts, inbox };
}

describe("MemoryHub", () => {
  it("mulberry32 is deterministic per seed and differs across seeds", () => {
    const a = mulberry32(5), b = mulberry32(5), c = mulberry32(6);
    const xs = [a(), a(), a()], ys = [b(), b(), b()];
    expect(xs).toEqual(ys);
    expect(c()).not.toBe(xs[0]);
  });

  it("never sends to the sender and reaches all other peers", () => {
    const hub = new MemoryHub();
    const { ts, inbox } = collect(hub, 3);
    ts[0]!.send(new Uint8Array([1]));
    hub.flush();
    expect(inbox.map((i) => i.length)).toEqual([0, 1, 1]);
  });

  it("drops everything at dropRate 1 and duplicates everything at duplicateRate 1", () => {
    const drop = new MemoryHub({ dropRate: 1 });
    const d = collect(drop, 2);
    d.ts[0]!.send(new Uint8Array([1]));
    drop.flush();
    expect(d.inbox[1]).toEqual([]);

    const dup = new MemoryHub({ duplicateRate: 1 });
    const u = collect(dup, 2);
    u.ts[0]!.send(new Uint8Array([1]));
    dup.flush();
    expect(u.inbox[1]).toEqual([1, 1]);
  });

  it("delivers in the same order for the same seed, and can reorder", () => {
    const orderFor = (seed: number) => {
      const hub = new MemoryHub({ seed });
      const { ts, inbox } = collect(hub, 2);
      for (let i = 0; i < 20; i++) ts[0]!.send(new Uint8Array([i]));
      hub.flush();
      return inbox[1]!;
    };
    expect(orderFor(3)).toEqual(orderFor(3));
    expect(orderFor(3)).not.toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect([...orderFor(3)].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i));
  });

  it("timer mode applies the configured latency", async () => {
    const hub = new MemoryHub({ mode: "timer", latencyMs: 30 });
    const { ts } = collect(hub, 2);
    let at = 0;
    ts[1]!.onMessage(() => (at = performance.now()));
    const t0 = performance.now();
    ts[0]!.send(new Uint8Array([1]));
    await new Promise((r) => setTimeout(r, 80));
    hub.dispose();
    expect(at - t0).toBeGreaterThanOrEqual(28);
    expect(at - t0).toBeLessThan(60);
  });
});

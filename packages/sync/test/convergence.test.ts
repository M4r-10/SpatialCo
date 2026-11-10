import { describe, expect, it } from "vitest";
import { MemoryHub } from "../src";
import { allEqual, makeClients, randomEdits } from "./helpers";

const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);

async function run(seed: number, opts: { drop: number; dup: number; heal: boolean }) {
  const hub = new MemoryHub({ seed, dropRate: opts.drop, duplicateRate: opts.dup });
  const clients = await makeClients(hub, 4);
  hub.flush();
  randomEdits(clients, hub, seed, 120);
  hub.flush();
  if (opts.heal) {
    hub.setFaults({ dropRate: 0, duplicateRate: 0 });
    for (const c of clients) c.sync.resync();
    hub.flush();
  }
  return allEqual(clients);
}

describe("convergence under concurrent edits", () => {
  it("converges with reordering only", async () => {
    for (const seed of SEEDS) expect(await run(seed, { drop: 0, dup: 0, heal: false }), `seed ${seed}`).toBe(true);
  });

  it("converges with reordering and duplicates", async () => {
    for (const seed of SEEDS) expect(await run(seed, { drop: 0, dup: 0.3, heal: false }), `seed ${seed}`).toBe(true);
  });

  it("converges after resync when 25% of messages were dropped", async () => {
    for (const seed of SEEDS) expect(await run(seed, { drop: 0.25, dup: 0.1, heal: true }), `seed ${seed}`).toBe(true);
  });

  it("negative control: drops without resync do leave clients diverged", async () => {
    let diverged = 0;
    for (const seed of SEEDS) if (!(await run(seed, { drop: 0.25, dup: 0, heal: false }))) diverged++;
    // If this ever hits 0 the fault injection is not biting and the tests above prove nothing.
    expect(diverged).toBeGreaterThan(SEEDS.length / 2);
  });
});

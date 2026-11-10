import * as Y from "yjs";
import { DocSync, MemoryHub, mulberry32 } from "./index";

export interface Client {
  doc: Y.Doc;
  sync: DocSync;
}

export async function makeClients(hub: MemoryHub, n: number): Promise<Client[]> {
  const clients: Client[] = [];
  for (let i = 0; i < n; i++) {
    const doc = new Y.Doc();
    doc.clientID = i + 1; // stable ids keep seeded runs reproducible
    const sync = new DocSync(doc, hub.connect());
    clients.push({ doc, sync });
  }
  await Promise.all(clients.map((c) => c.sync.start()));
  return clients;
}

/** Canonical form: map keys sorted (insertion order is not part of the state), array order kept. */
export function snapshot(doc: Y.Doc): string {
  const items = Object.entries(doc.getMap("items").toJSON()).sort(([a], [b]) => (a < b ? -1 : 1));
  return JSON.stringify({ items, order: doc.getArray("order").toJSON() });
}

export function allEqual(clients: Client[]): boolean {
  const first = snapshot(clients[0]!.doc);
  return clients.every((c) => snapshot(c.doc) === first);
}

/** Random concurrent edits on a map (item placements) and an array (ordering). */
export function randomEdits(clients: Client[], hub: MemoryHub, seed: number, steps: number): void {
  const rng = mulberry32(seed * 7919 + 13);
  for (let s = 0; s < steps; s++) {
    const c = clients[Math.floor(rng() * clients.length)]!;
    const items = c.doc.getMap<number>("items");
    const order = c.doc.getArray<string>("order");
    const roll = rng();
    c.doc.transact(() => {
      if (roll < 0.5) items.set(`item${Math.floor(rng() * 6)}`, Math.floor(rng() * 1000));
      else if (roll < 0.65) items.delete(`item${Math.floor(rng() * 6)}`);
      else if (roll < 0.9) order.insert(Math.floor(rng() * (order.length + 1)), [`o${s}`]);
      else if (order.length > 0) order.delete(Math.floor(rng() * order.length), 1);
    });
    if (rng() < 0.3) hub.flush(); // sometimes let the network catch up mid-run
  }
}

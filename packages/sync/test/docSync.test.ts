import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import { DocSync, MemoryHub } from "../src";
import { allEqual, makeClients } from "./helpers";

describe("DocSync", () => {
  it("propagates edits between two clients", async () => {
    const hub = new MemoryHub();
    const [a, b] = await makeClients(hub, 2);
    hub.flush();
    a!.doc.getMap("items").set("desk", 42);
    hub.flush();
    expect(b!.doc.getMap("items").get("desk")).toBe(42);
  });

  it("brings a late joiner up to date, and pushes the joiner's offline edits", async () => {
    const hub = new MemoryHub();
    const [a] = await makeClients(hub, 1);
    a!.doc.getMap("items").set("bed", 1);

    const lateDoc = new Y.Doc();
    lateDoc.getMap("items").set("lamp", 2); // edit made before joining
    const late = new DocSync(lateDoc, hub.connect());
    await late.start();
    hub.flush();

    expect(lateDoc.getMap("items").get("bed")).toBe(1);
    expect(a!.doc.getMap("items").get("lamp")).toBe(2);
  });

  it("does not echo remote updates back onto the network (no feedback loop)", async () => {
    const hub = new MemoryHub();
    const [a] = await makeClients(hub, 3);
    hub.flush();
    a!.doc.getMap("items").set("x", 1);
    const first = hub.flush();
    expect(first).toBeLessThanOrEqual(2); // one update to each of the two peers
    expect(hub.pending).toBe(0);
  });

  it("stops sending and receiving after destroy", async () => {
    const hub = new MemoryHub();
    const [a, b] = await makeClients(hub, 2);
    hub.flush();
    b!.sync.destroy();
    a!.doc.getMap("items").set("x", 1);
    hub.flush();
    expect(b!.doc.getMap("items").get("x")).toBeUndefined();
  });

  it("survives malformed messages", async () => {
    const hub = new MemoryHub();
    const [a, b] = await makeClients(hub, 2);
    const rogue = hub.connect();
    rogue.send(new Uint8Array([0, 1, 2, 3, 99]));
    rogue.send(new Uint8Array([]));
    rogue.send(new Uint8Array([7, 7, 7]));
    hub.flush();
    a!.doc.getMap("items").set("ok", 1);
    hub.flush();
    expect(b!.doc.getMap("items").get("ok")).toBe(1);
    expect(allEqual([a!, b!])).toBe(true);
  });
});

import * as Y from "yjs";
import type { SyncTransport } from "./transport";

const enum Msg {
  /** Payload: a Yjs update. */
  Update = 0,
  /** Payload: sender's state vector. Receiver answers with the missing diff and asks for its own. */
  Request = 1,
  /** Payload: sender's state vector. Receiver answers with the missing diff only. */
  RequestReply = 2,
}

const REMOTE = Symbol("remote");

function frame(type: Msg, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(payload.length + 1);
  out[0] = type;
  out.set(payload, 1);
  return out;
}

/**
 * Keeps a Yjs document in sync over a lossy broadcast transport.
 *
 * Yjs updates are commutative and idempotent, so reordering and duplicates
 * are harmless. Drops are repaired by `resync()`, which exchanges state
 * vectors with every peer (also run once on `start()`).
 */
export class DocSync {
  private unsubscribe: (() => void) | undefined;
  private started = false;
  private destroyed = false;

  constructor(
    readonly doc: Y.Doc,
    private readonly transport: SyncTransport,
  ) {}

  private readonly onLocalUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === REMOTE || this.destroyed) return;
    this.transport.send(frame(Msg.Update, update));
  };

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    await this.transport.ready;
    if (this.destroyed) return;
    this.unsubscribe = this.transport.onMessage((m) => this.receive(m));
    this.doc.on("update", this.onLocalUpdate);
    this.resync();
  }

  /** Ask every peer for what we are missing (and let them ask us). */
  resync(): void {
    if (this.destroyed) return;
    this.transport.send(frame(Msg.Request, Y.encodeStateVector(this.doc)));
  }

  destroy(): void {
    this.destroyed = true;
    this.unsubscribe?.();
    this.doc.off("update", this.onLocalUpdate);
    this.transport.close();
  }

  private receive(message: Uint8Array): void {
    if (this.destroyed || message.length === 0) return;
    const type = message[0] as Msg;
    const payload = message.subarray(1);
    try {
      switch (type) {
        case Msg.Update:
          Y.applyUpdate(this.doc, payload, REMOTE);
          break;
        case Msg.Request:
        case Msg.RequestReply:
          this.transport.send(frame(Msg.Update, Y.encodeStateAsUpdate(this.doc, payload)));
          if (type === Msg.Request) {
            this.transport.send(frame(Msg.RequestReply, Y.encodeStateVector(this.doc)));
          }
          break;
      }
    } catch {
      // A malformed or truncated message must never take down the session.
    }
  }
}

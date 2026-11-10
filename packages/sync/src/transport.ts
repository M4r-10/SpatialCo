/**
 * A best-effort broadcast channel for one room. Messages may be dropped,
 * duplicated or reordered; the sync layer is built to tolerate all three.
 * `send` reaches every other peer in the room, never the sender.
 */
export interface SyncTransport {
  /** Resolves once the channel can send and receive. */
  readonly ready: Promise<void>;
  send(message: Uint8Array): void;
  onMessage(handler: (message: Uint8Array) => void): () => void;
  close(): void;
}

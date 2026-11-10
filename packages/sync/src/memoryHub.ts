import type { SyncTransport } from "./transport";

export interface HubOptions {
  /** `manual`: messages queue until `flush()`. `timer`: delivered after latency + jitter. */
  mode?: "manual" | "timer";
  latencyMs?: number;
  jitterMs?: number;
  /** Probability in [0,1] that a message to a given peer is lost. */
  dropRate?: number;
  /** Probability in [0,1] that a message to a given peer is delivered twice. */
  duplicateRate?: number;
  seed?: number;
}

type Handler = (message: Uint8Array) => void;
interface Peer {
  handlers: Set<Handler>;
  closed: boolean;
}

/** Small deterministic PRNG so faulty-network runs are reproducible from a seed. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** An in-process network for tests and baseline benchmarks, with injectable faults. */
export class MemoryHub {
  private readonly peers = new Set<Peer>();
  private queue: Array<{ to: Peer; message: Uint8Array }> = [];
  private readonly rng: () => number;
  private opts: Required<Omit<HubOptions, "seed">>;
  private timers = new Set<ReturnType<typeof setTimeout>>();

  constructor(options: HubOptions = {}) {
    this.rng = mulberry32(options.seed ?? 1);
    this.opts = {
      mode: options.mode ?? "manual",
      latencyMs: options.latencyMs ?? 0,
      jitterMs: options.jitterMs ?? 0,
      dropRate: options.dropRate ?? 0,
      duplicateRate: options.duplicateRate ?? 0,
    };
  }

  /** Change fault settings mid-run, e.g. heal the network before a final resync. */
  setFaults(faults: Pick<HubOptions, "dropRate" | "duplicateRate">): void {
    if (faults.dropRate !== undefined) this.opts.dropRate = faults.dropRate;
    if (faults.duplicateRate !== undefined) this.opts.duplicateRate = faults.duplicateRate;
  }

  get pending(): number {
    return this.queue.length;
  }

  connect(): SyncTransport {
    const peer: Peer = { handlers: new Set(), closed: false };
    this.peers.add(peer);
    return {
      ready: Promise.resolve(),
      send: (message) => this.broadcast(peer, message),
      onMessage: (handler) => {
        peer.handlers.add(handler);
        return () => peer.handlers.delete(handler);
      },
      close: () => {
        peer.closed = true;
        peer.handlers.clear();
        this.peers.delete(peer);
      },
    };
  }

  private broadcast(from: Peer, message: Uint8Array): void {
    if (from.closed) return;
    for (const to of this.peers) {
      if (to === from) continue;
      if (this.rng() < this.opts.dropRate) continue;
      const copies = this.rng() < this.opts.duplicateRate ? 2 : 1;
      for (let i = 0; i < copies; i++) this.schedule(to, message.slice());
    }
  }

  private schedule(to: Peer, message: Uint8Array): void {
    if (this.opts.mode === "manual") {
      this.queue.push({ to, message });
      return;
    }
    const delay = this.opts.latencyMs + this.rng() * this.opts.jitterMs;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.deliver(to, message);
    }, delay);
    this.timers.add(timer);
  }

  private deliver(to: Peer, message: Uint8Array): void {
    if (to.closed) return;
    for (const handler of [...to.handlers]) handler(message);
  }

  /**
   * Manual mode only. Delivers every queued message in a seeded random order
   * (modelling reordering), repeating until replies stop generating traffic.
   * Returns the number of messages delivered.
   */
  flush(maxRounds = 10_000): number {
    let delivered = 0;
    for (let round = 0; this.queue.length > 0; round++) {
      if (round >= maxRounds) throw new Error("flush did not quiesce");
      const batch = this.queue;
      this.queue = [];
      for (let i = batch.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [batch[i], batch[j]] = [batch[j]!, batch[i]!];
      }
      for (const { to, message } of batch) {
        this.deliver(to, message);
        delivered++;
      }
    }
    return delivered;
  }

  /** Cancel in-flight timer deliveries (timer mode). */
  dispose(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.queue = [];
  }
}

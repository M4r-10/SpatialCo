import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import type { SyncTransport } from "./transport";

const EVENT = "y";

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Realtime Broadcast carries JSON, so bytes travel as base64 (~33% overhead, 256 KB cap per message). */
export function createSupabaseTransport(
  client: SupabaseClient,
  roomId: string,
): SyncTransport {
  const channel: RealtimeChannel = client.channel(`room:${roomId}`, {
    config: { broadcast: { self: false, ack: false } },
  });
  const handlers = new Set<(m: Uint8Array) => void>();

  channel.on("broadcast", { event: EVENT }, ({ payload }) => {
    const b64 = (payload as { b?: unknown } | null)?.b;
    if (typeof b64 !== "string") return;
    const bytes = fromBase64(b64);
    for (const h of [...handlers]) h(bytes);
  });

  const ready = new Promise<void>((resolve, reject) => {
    channel.subscribe((status, err) => {
      if (status === "SUBSCRIBED") resolve();
      else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        reject(err ?? new Error(`Realtime channel ${status}`));
      }
    });
  });

  return {
    ready,
    send(message) {
      void channel.send({ type: "broadcast", event: EVENT, payload: { b: toBase64(message) } });
    },
    onMessage(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    close() {
      handlers.clear();
      void client.removeChannel(channel);
    },
  };
}

export function createSupabaseClient(url: string, anonKey: string): SupabaseClient {
  return createClient(url, anonKey, { auth: { persistSession: false } });
}

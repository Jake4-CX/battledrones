/**
 * A copy of a battle (copy.ts) squeezed into text a message can carry, by the
 * browser's own compression. It works beside the game, so a frame never waits
 * for it.
 */
export interface Zip {
  /** `done(null)`: it couldn't. */
  pack(text: string, done: (data: string | null) => void): void;
  unpack(data: string, done: (text: string | null) => void): void;
}

/** The longest text a copy may unpack to (the largest seen is under a million characters). */
export const MAX_TEXT = 4_000_000;

async function through(stream: GenericTransformStream, bytes: Uint8Array, most: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = (new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream) as ReadableStream<Uint8Array>).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > most) {
      void reader.cancel().catch(() => undefined);
      throw new Error("too long");
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

function toText(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** null: this browser has no compression, so its page neither makes copies nor reads them. */
export function browserZip(on: { CompressionStream?: unknown; DecompressionStream?: unknown } = globalThis): Zip | null {
  if (typeof on.CompressionStream !== "function" || typeof on.DecompressionStream !== "function") return null;
  const Pack = on.CompressionStream as typeof CompressionStream;
  const Unpack = on.DecompressionStream as typeof DecompressionStream;
  return {
    pack: (text, done) => void through(new Pack("gzip"), new TextEncoder().encode(text), MAX_TEXT).then(toText).then(done, () => done(null)),
    unpack: (data, done) => {
      let bytes: Uint8Array;
      try {
        bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      } catch {
        return done(null);
      }
      void through(new Unpack("gzip"), bytes, MAX_TEXT).then((b) => new TextDecoder().decode(b)).then(done, () => done(null));
    }
  };
}

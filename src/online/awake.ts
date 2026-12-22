/** Keep the screen on: a phone that locks loses its connection, and an AI plays its side. */

type Doc = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
interface Nav {
  wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> };
}

/**
 * Asks for a wake lock now and whenever the page comes back (the browser lets
 * it go while hidden). Returns its release. Nothing where there is none: an
 * old browser, or a plain http address.
 */
export function keepAwake(doc: Doc, nav: Nav): () => void {
  const { wakeLock } = nav;
  if (!wakeLock) return () => undefined;
  let lock: { release(): Promise<void> } | null = null;
  let done = false;
  const ask = () => {
    if (done || doc.visibilityState !== "visible") return;
    wakeLock.request("screen").then(
      (l) => {
        if (done) void l.release().catch(() => undefined);
        else lock = l;
      },
      () => undefined
    );
  };
  doc.addEventListener("visibilitychange", ask);
  ask();
  return () => {
    done = true;
    doc.removeEventListener("visibilitychange", ask);
    void lock?.release().catch(() => undefined);
    lock = null;
  };
}

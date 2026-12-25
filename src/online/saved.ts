/**
 * The seat this browser keeps in an online battle (ONLINE.md "Seats"): the
 * battle's code and the person's key. The tab keeps it through a reload; the
 * browser keeps it for a tab opened later (closed by mistake, or the menu's
 * "Back to your battle"). A tab opened beside one still in the battle is
 * somebody else: two people may play on one computer.
 */
export interface Saved {
  code: string;
  key: string;
  /** When its tab was last there (0: it said it was going). */
  seen: number;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** The browser's storage (null where blocked) and clock. */
export interface Stores {
  session: Store | null;
  local: Store | null;
  now(): number;
}

const NAME = "battledrones.online";
/** remember() at least this often while the tab is there. */
export const SEEN_MS = 2000;
/** A tab not seen for this long is gone. */
const GONE_MS = 10_000;

export function browserStores(): Stores {
  const get = (f: () => Storage): Storage | null => {
    try {
      return f();
    } catch {
      return null;
    }
  };
  return { session: get(() => sessionStorage), local: get(() => localStorage), now: () => Date.now() };
}

function read(s: Store | null): Saved | null {
  try {
    const v = JSON.parse(s?.getItem(NAME) ?? "null") as Saved | null;
    return v && typeof v.code === "string" && typeof v.key === "string" && typeof v.seen === "number" ? v : null;
  } catch {
    return null;
  }
}

function write(s: Store | null, v: Saved): void {
  try {
    s?.setItem(NAME, JSON.stringify(v));
  } catch {
    /* storage full or blocked: the seat lasts as long as the page */
  }
}

export const newKey = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/** This tab's key for a battle it held a seat in, or the browser's if no other tab is using it. */
export function savedKey(code: string, s: Stores): string | null {
  const mine = read(s.session);
  if (mine?.code === code) return mine.key;
  const last = read(s.local);
  return last?.code === code && s.now() - last.seen > GONE_MS ? last.key : null;
}

/** The key to enter battle `code` with, or to make one with (null). */
export const myKey = (code: string | null, s: Stores): string => (code ? savedKey(code, s) : null) ?? newKey();

/** This tab holds a seat in this battle, now. */
export function remember(code: string, key: string, s: Stores): void {
  const v = { code, key, seen: s.now() };
  write(s.session, v);
  write(s.local, v);
}

/** This tab is going (a reload, a close, Leave): the next one may take its seat over at once. */
export function letGo(s: Stores): void {
  const mine = read(s.session);
  if (mine && read(s.local)?.key === mine.key) write(s.local, { ...mine, seen: 0 });
}

/** The battle this browser last held a seat in. */
export const unfinished = (s: Stores): Saved | null => read(s.local);

/** Has a page whose sheet is closed done with its seat? Not if it only lost its way there: the battle may well go on. */
export const seatOver = (phase: "joining" | "lobby" | "playing" | "ended", ended: string | null): boolean => phase === "lobby" || ended === "gone" || ended === "full";

/** Done with this battle (another one left half way stays, and so does another tab's seat in this one). */
export function forget(code: string, s: Stores): void {
  const mine = read(s.session);
  for (const x of [s.session, s.local]) {
    const v = read(x);
    if (v?.code !== code || (mine && mine.key !== v.key)) continue;
    try {
      x?.removeItem(NAME);
    } catch {
      /* blocked */
    }
  }
}

const OUT = "battledrones.online.out";
/** The last so many games this browser was put out of. */
const OUT_MAX = 50;
/** The same, for as long as the page lasts (blocked storage). */
const outHere = new Set<string>();
const outOf = (s: Stores): string[] => {
  try {
    const v = JSON.parse(s.local?.getItem(OUT) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
};
/** Whoever leads this game put this person out of it (PUBLIC-GAMES.md): it is shut to them, and there is no seat to come back to. */
export function shutOut(code: string, s: Stores): void {
  forget(code, s);
  try {
    if (!s.local) throw new Error("none");
    s.local.setItem(OUT, JSON.stringify([...outOf(s).filter((x) => x !== code), code].slice(-OUT_MAX)));
  } catch {
    outHere.add(code);
  }
}
/** (Not to a tab with a seat in it: two people may play at one computer, and only one of them was put out.) */
export const isShutOut = (code: string, s: Stores): boolean => savedKey(code, s) === null && (outHere.has(code) || outOf(s).includes(code));

const WARY = "battledrones.online.nocopy";
/** A copy of this battle (REJOIN.md) broke the page: the next one plays it from the start. */
export function distrust(code: string, s: Stores): void {
  try {
    s.session?.setItem(WARY, code);
  } catch {
    /* blocked storage: it tries a copy again */
  }
}
/** Is this the page after such a one? (Asked once: a later one may try a newer copy.) */
export function distrusts(code: string, s: Stores): boolean {
  try {
    const was = s.session?.getItem(WARY) === code;
    s.session?.removeItem(WARY);
    return was;
  } catch {
    return false;
  }
}

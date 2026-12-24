/** What a person is called online: Guest and a number until they type a name. The browser remembers either (PUBLIC-GAMES.md). */
import { cleanName } from "./protocol";

type Store = Pick<Storage, "getItem" | "setItem">;
const NAME_KEY = "battledrones.name";

const browser = (): Store | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};

export const guestName = (random: () => number = Math.random): string => `Guest ${1000 + Math.floor(random() * 9000)}`;

/** This person's name; a guest's from here on, if they have none. */
export function loadName(store: Store | null = browser()): string {
  try {
    const name = cleanName(store?.getItem(NAME_KEY));
    if (name) return name;
  } catch {
    /* storage blocked */
  }
  return saveName(guestName(), store);
}

/** What they typed, as it will be shown (nothing: a guest again). */
export function saveName(typed: string, store: Store | null = browser()): string {
  const name = cleanName(typed) || guestName();
  try {
    store?.setItem(NAME_KEY, name);
  } catch {
    /* storage blocked: it lasts as long as the page */
  }
  return name;
}

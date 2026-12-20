/**
 * Hotkeys (MULTI-SELECT.md): which key presses which button of the open menu,
 * and where Tab and N go. By position, so one layout serves every building;
 * W A S D stay the camera's. src/ui/hud.ts presses them.
 */
import type { BuildingKind, Faction, World } from "../sim/types";
import { FACTORIES, type MenuPage, type PageId } from "./menus";

/** The menu's ten keys (KeyboardEvent.code), in button order: two rows of five, as the HQ's buttons stand. */
export const MENU_KEYS = ["KeyQ", "KeyE", "KeyR", "KeyT", "KeyF", "KeyZ", "KeyX", "KeyC", "KeyV", "KeyB"] as const;

/** The button `code` presses, counted from 0; -1 when it isn't one of the menu's keys. */
export const menuSlot = (code: string): number => (MENU_KEYS as readonly string[]).indexOf(code);

/** What button `i` shows in its corner ("" past the tenth). */
export const keyLabel = (i: number): string => MENU_KEYS[i]?.slice(3) ?? "";

/** The tab after (or before) `page`, round and round. */
export function nextPage(pages: readonly MenuPage[], page: PageId, back: boolean): PageId {
  const i = pages.findIndex((p) => p.id === page);
  return pages[(i + (back ? pages.length - 1 : 1)) % pages.length]?.id ?? page;
}

/** The factory after (or before) `at`, kind by kind as the queue strip lists them; from anywhere else, the first (or last). */
export function nextFactory(w: World, f: Faction, at: number | null, back: boolean, closed: (id: number) => boolean): number | null {
  const ids = FACTORIES.flatMap((kind: BuildingKind) =>
    [...w.buildings.values()].filter((b) => b.kind === kind && b.faction === f && !b.site && !closed(b.id)).map((b) => b.id).sort((a, b) => a - b)
  );
  if (ids.length === 0) return null;
  const i = at === null ? -1 : ids.indexOf(at);
  if (i < 0) return back ? ids[ids.length - 1]! : ids[0]!;
  return ids[(i + (back ? ids.length - 1 : 1)) % ids.length]!;
}

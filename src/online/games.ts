/**
 * The games to join (PUBLIC-GAMES.md): who you are, the public games waiting for
 * players, asked of the server every few seconds, and a game of your own. Each
 * leads into the lobby (lobby.ts), and leaving that comes back here. The menu
 * loads everything under src/online through this file.
 */
import { sfx } from "../game/audio";
import { openDialog } from "../ui/dialog";
import { BUILD, openBattle, type LobbyOptions } from "./lobby";
import { END_TEXT, esc, gameText } from "./lobby-text";
import { loadName, saveName } from "./names";
import { MAX_NAME, readList, type GameList, type Plan } from "./protocol";
import { browserStores, isShutOut } from "./saved";

export { openBattle, type LobbyOptions };

/** The list is asked for this often while it's on screen, and given up on after so long. */
const ASK_MS = 3000;
const WAIT_MS = 8000;
/** A tap this soon after the games moved was meant for another. */
const MOVED_MS = 400;

export interface GamesOptions extends Pick<LobbyOptions, "host" | "start" | "onClose"> {
  /** What a game of one's own plays: the menu's map, rules and opponents. */
  plan: Plan;
}

async function askList(): Promise<GameList | null> {
  const stop = new AbortController(), late = setTimeout(() => stop.abort(), WAIT_MS);
  try {
    const r = await fetch(new URL(`play/list?build=${encodeURIComponent(BUILD)}`, location.origin + location.pathname), { cache: "no-store", signal: stop.signal });
    return r.ok ? readList(await r.json()) : null;
  } catch {
    return null; // (no server here, or no connection)
  } finally {
    clearTimeout(late);
  }
}

export function openGames(o: GamesOptions): void {
  let next: (() => void) | null = null;
  let closed = false;
  const d = openDialog({
    host: o.host,
    cls: "on-sheet on-gamesheet",
    html: `<h2>🌐 Play online</h2>
      <label class="on-lbl on-myname">Playing as <input id="on-guest" maxlength="${MAX_NAME}" autocomplete="nickname" value="${esc(loadName())}" /></label>
      <p class="on-lbl">Games to join</p>
      <div class="on-games" id="on-games"><p class="on-none">Looking for games…</p></div>
      <p class="sh-note" id="on-fighting"></p>
      <p class="on-lbl on-newlbl">New game: ${esc(gameText({ code: "", by: "", people: 0, of: 0, teams: false, map: o.plan.map, mutators: o.plan.mutators }).title)}<small>chosen on the menu</small></p>
      <div class="on-new"><button class="cta" id="on-public">➕ New public game</button><button class="cta alt" id="on-private">🔗 Invite friends only</button></div>
      <div class="sh-actions"><button class="cta alt sheet-close">Close</button></div>`,
    onClose: () => {
      closed = true;
      clearInterval(asking);
      document.removeEventListener("visibilitychange", look);
      for (const e of ["pointerup", "pointercancel"]) window.removeEventListener(e, up);
      (next ?? o.onClose)();
    }
  });
  const $ = <T extends HTMLElement>(sel: string) => d.el.querySelector<T>(sel)!;
  const name = $<HTMLInputElement>("#on-guest"), games = $("#on-games");
  name.addEventListener("change", () => (name.value = saveName(name.value)));
  name.addEventListener("keydown", (e) => e.key === "Enter" && name.blur());

  let drawn = "";
  let codes: string[] = [];
  let movedAt = -Infinity;
  /** A finger is down on the list: what is under it stays, and `fresh` is shown once it's up. */
  let held = false;
  let fresh: (() => void) | null = null;
  let answered = false;
  const show = (list: GameList | null) => {
    const open = list?.games.filter((g) => !isShutOut(g.code, browserStores())) ?? [];
    const html = !list
      ? `<p class="on-none bad">${esc(answered ? "The game server doesn't answer. Trying again…" : END_TEXT.nobody)}</p>`
      : !open.length
        ? `<p class="on-none">No games are waiting for players right now. Make one, and everybody sees it here.</p>`
        : open
            .map((g) => {
              const { title, line } = gameText(g);
              return `<div class="on-game"><div class="on-what"><b>${esc(title)}</b><small>${esc(line)}</small></div><button class="cta" data-join="${g.code}" aria-label="Join ${esc(`${line}, ${title}`)}">Join</button></div>`;
            })
            .join("");
    answered ||= !!list;
    $("#on-fighting").textContent = list?.fighting ? `${list.fighting} ${list.fighting === 1 ? "battle" : "battles"} being fought right now` : "";
    if (html === drawn) return;
    const now = open.map((g) => g.code);
    if (codes.some((c, i) => now[i] !== c)) movedAt = performance.now();
    codes = now;
    // (the keyboard stays on the game it was on)
    const at = games.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.join : undefined;
    games.innerHTML = drawn = html;
    if (at) (games.querySelector<HTMLElement>(`[data-join="${at}"]`) ?? name).focus({ preventScroll: true });
  };
  let busy = false;
  const look = async () => {
    if (busy || document.hidden) return;
    busy = true;
    const list = await askList();
    busy = false;
    if (closed) return;
    if (held) fresh = () => show(list);
    else show(list);
  };
  const asking = setInterval(look, ASK_MS);
  games.addEventListener("pointerdown", () => (held = true));
  // (after the click that follows)
  const up = () => held && setTimeout(() => {
    held = false;
    if (!closed) fresh?.();
    fresh = null;
  });
  for (const e of ["pointerup", "pointercancel"]) window.addEventListener(e, up);
  document.addEventListener("visibilitychange", look);
  void look();

  /** On to a lobby, and back here from it. */
  const enter = (how: { plan: Plan; open: boolean } | { code: string; asked: true }) => {
    saveName(name.value);
    const { host, start } = o;
    next = () => openBattle({ host, start, onClose: () => openGames(o), ...how });
    d.close();
  };
  d.el.addEventListener("click", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!el || closed) return;
    if (el.dataset.join && performance.now() - movedAt < MOVED_MS) return;
    sfx.play("click", 0.5);
    if (el.dataset.join) enter({ code: el.dataset.join, asked: true });
    else if (el.id === "on-public" || el.id === "on-private") enter({ plan: o.plan, open: el.id === "on-public" });
  });
}

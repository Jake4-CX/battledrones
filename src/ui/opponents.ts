/**
 * The menu's Opponents row and panel (OPPONENTS.md): who sits in each rival
 * corner, at what difficulty and in what style. The row borrows the Mutators
 * button's look (a twin sits in the landscape side column); the panel is a
 * sheet, one line per corner.
 */
import { DIFFICULTY, STRATEGIES, type Difficulty, type StrategyName } from "../sim/ai/commander";
import { mapById } from "../sim/maps";
import { sfx } from "../game/audio";
import { gameMode } from "../game/mode";
import { DEFAULT_OPPONENTS, RIVALS, opponentsLine, teamsLine, type Rival, type Seat } from "../game/opponents";
import type { TeamId } from "../sim/types";
import { openDialog } from "./dialog";

const NAMES: Record<Rival, string> = { red: "Red", green: "Green", purple: "Purple" };
const CORNER: Record<Rival | "blue", string> = { blue: "bottom left", red: "top right", green: "top left", purple: "bottom right" };
const DIFFS = Object.keys(DIFFICULTY) as Difficulty[];
const STYLES = Object.keys(STRATEGIES) as StrategyName[];

const option = (v: string, label: string, on: boolean) => `<option value="${v}"${on ? " selected" : ""}>${label}</option>`;

/** Whose team this corner is on (four-player maps: TEAMS.md). */
const teamHtml = (who: string, t: TeamId | null, on = true) =>
  `<select class="opp-team" data-k="team" aria-label="${who} team"${on ? "" : " disabled"}>${option("", "No team", !t)}${option("a", "Team A", t === "a")}${option("b", "Team B", t === "b")}</select>`;

/** One rival corner's line: its team, plays or empty (not Red), difficulty, style. */
function seatHtml(r: Rival, s: Seat, four: boolean): string {
  const menuDiff = DIFFICULTY[gameMode.difficulty].label;
  const on = r === "red" || s.on;
  return `<div class="opp-row${four ? " four" : ""}${on ? "" : " off"}" data-r="${r}">
    <span class="opp-who"><i class="opp-dot ${r}"></i><b>${NAMES[r]}</b>${four ? `<small>${CORNER[r]}</small>` : ""}</span>
    ${four ? teamHtml(`${NAMES[r]}'s`, s.team, on) : ""}
    ${r === "red" ? `<span class="opp-fixed">AI</span>` : `<select data-k="on" aria-label="${NAMES[r]}">${option("1", "AI", s.on)}${option("0", "Empty", !s.on)}</select>`}
    <select data-k="difficulty" aria-label="${NAMES[r]}'s difficulty"${on ? "" : " disabled"}>${option("match", `${menuDiff} (menu)`, s.difficulty === "match")}${DIFFS.map((d) => option(d, DIFFICULTY[d].label, s.difficulty === d)).join("")}</select>
    <select data-k="style" aria-label="${NAMES[r]}'s style"${on ? "" : " disabled"}>${option("any", "Any style", s.style === "any")}${STYLES.map((n) => option(n, STRATEGIES[n].label, s.style === n)).join("")}</select>
  </div>`;
}

export interface MenuOpponents {
  sync(): void;
}

/** Fill every `.oppbtn` (main column, and its landscape twin) and open the panel from them. */
export function mountOpponents(menu: HTMLElement, changed: () => void): MenuOpponents {
  const btns = [...menu.querySelectorAll<HTMLElement>(".oppbtn")];
  const sync = () => {
    const def = mapById(gameMode.mapId);
    const four = def.players === 4;
    const line = opponentsLine(def, gameMode.opponents, gameMode.difficulty);
    /** Changed from the defaults in a way this map shows. */
    const custom =
      (four && gameMode.opponents.you !== null) ||
      RIVALS.some((r) => {
        const s = gameMode.opponents[r];
        return (four || r === "red") && (s.difficulty !== "match" || s.style !== "any" || (four && (!s.on || s.team !== null)));
      });
    for (const b of btns) {
      b.innerHTML = `<span class="mb-k">🤖 Opponents</span><span class="mb-v${custom ? " on" : ""}">${line}</span>`;
      b.classList.toggle("on", custom);
      // (Last Stand has its waves, ops their own enemy)
      b.hidden = gameMode.mode !== "skirmish";
    }
  };
  const open = () => {
    const def = mapById(gameMode.mapId);
    const four = def.players === 4;
    const rows = () => (four ? RIVALS : (["red"] as const)).map((r) => seatHtml(r, gameMode.opponents[r], four)).join("");
    const wrap = openDialog({ host: menu, cls: "oppsheet", html: `<h2>🤖 Opponents</h2>
       <p class="sh-sub">${four ? "Who sits in each corner of " : "Who you play on "}${def.name}, and how they play.</p>
       <div class="opp-row you${four ? " four" : ""}"><span class="opp-who"><i class="opp-dot blue"></i><b>You</b>${four ? `<small>${CORNER.blue}</small>` : ""}</span>${four ? teamHtml("Your", gameMode.opponents.you) : ""}</div>
       <div class="opp-rows">${rows()}</div>
       ${four ? `<p class="opp-teams" aria-live="polite">🤝 <span>${teamsLine(def, gameMode.opponents)}</span></p>` : ""}
       <p class="sh-note">${four ? "Red always plays: alone, it takes the corner opposite you. Sides on one team are allies: they share sight and win together. A match with teams or a corner empty earns XP but no map stars or medals. " : ""}A match counts at its easiest enemy's difficulty.</p>
       <div class="sh-actions"><button class="cta alt" id="opp-reset">Reset</button><button class="cta sheet-close">Done</button></div>` }).el;
    const host = wrap.querySelector<HTMLElement>(".opp-rows")!;
    const redraw = () => (host.innerHTML = rows());
    /** One row brought up to date where it is (a whole redraw would take the keyboard's focus away mid-choice). */
    const update = (r: Rival) => {
      const row = host.querySelector<HTMLElement>(`.opp-row[data-r="${r}"]`)!;
      const on = r === "red" || gameMode.opponents[r].on;
      row.classList.toggle("off", !on);
      row.querySelectorAll<HTMLSelectElement>('select:not([data-k="on"])').forEach((el) => (el.disabled = !on));
    };
    /** Any choice made: who is with whom, the menu's line, and saved. */
    const teamed = () => {
      const line = wrap.querySelector(".opp-teams span");
      if (line) line.textContent = teamsLine(def, gameMode.opponents);
      sync();
      changed();
    };
    host.addEventListener("change", (e) => {
      const el = e.target as HTMLSelectElement;
      const r = el.closest<HTMLElement>(".opp-row")?.dataset.r as Rival | undefined;
      if (!r) return;
      const seat = gameMode.opponents[r];
      if (el.dataset.k === "team") seat.team = (el.value || null) as TeamId | null;
      if (el.dataset.k === "on") seat.on = el.value === "1";
      if (el.dataset.k === "difficulty") seat.difficulty = el.value as Seat["difficulty"];
      if (el.dataset.k === "style") seat.style = el.value as Seat["style"];
      sfx.play("click", 0.5);
      update(r);
      teamed();
    });
    const you = wrap.querySelector<HTMLSelectElement>(".opp-row.you select");
    you?.addEventListener("change", () => {
      gameMode.opponents.you = (you.value || null) as TeamId | null;
      sfx.play("click", 0.5);
      teamed();
    });
    wrap.querySelector("#opp-reset")!.addEventListener("click", () => {
      gameMode.opponents = structuredClone(DEFAULT_OPPONENTS);
      if (you) you.value = "";
      redraw();
      teamed();
    });
  };
  for (const b of btns)
    b.addEventListener("click", () => {
      sfx.play("click", 0.5);
      open();
    });
  sync();
  return { sync };
}

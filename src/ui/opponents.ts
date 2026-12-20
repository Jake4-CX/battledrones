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
import { RIVALS, opponentsLine, type Rival, type Seat } from "../game/opponents";
import { openSheet } from "./career";

const NAMES: Record<Rival, string> = { red: "Red", green: "Green", purple: "Purple" };
const CORNER: Record<Rival | "blue", string> = { blue: "bottom left", red: "top right", green: "top left", purple: "bottom right" };
const DIFFS = Object.keys(DIFFICULTY) as Difficulty[];
const STYLES = Object.keys(STRATEGIES) as StrategyName[];

const option = (v: string, label: string, on: boolean) => `<option value="${v}"${on ? " selected" : ""}>${label}</option>`;

/** One rival corner's line: plays or empty (not Red), difficulty, style. */
function seatHtml(r: Rival, s: Seat, four: boolean): string {
  const menuDiff = DIFFICULTY[gameMode.difficulty].label;
  const on = r === "red" || s.on;
  return `<div class="opp-row${on ? "" : " off"}" data-r="${r}">
    <span class="opp-who"><i class="opp-dot ${r}"></i><b>${NAMES[r]}</b>${four ? `<small>${CORNER[r]}</small>` : ""}</span>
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
    const custom = RIVALS.some((r) => (four || r === "red") && JSON.stringify(gameMode.opponents[r]) !== JSON.stringify({ on: true, difficulty: "match", style: "any" }));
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
    const wrap = openSheet(
      menu,
      "oppsheet",
      `<h2>🤖 Opponents</h2>
       <p class="sh-sub">${four ? "Who sits in each corner of " : "Who you play on "}${def.name}, and how they play.</p>
       <div class="opp-row you"><span class="opp-who"><i class="opp-dot blue"></i><b>You</b>${four ? `<small>${CORNER.blue}</small>` : ""}</span></div>
       <div class="opp-rows">${rows()}</div>
       <p class="sh-note">${four ? "Red always plays: alone, it takes the corner opposite you. A match with a corner empty earns XP but no map stars or medals. " : ""}A match counts at its easiest opponent's difficulty.</p>
       <div class="sh-actions"><button class="cta alt" id="opp-reset">Reset</button><button class="cta sheet-close">Done</button></div>`
    );
    const host = wrap.querySelector<HTMLElement>(".opp-rows")!;
    const redraw = () => (host.innerHTML = rows());
    /** One row brought up to date where it is (a whole redraw would take the keyboard's focus away mid-choice). */
    const update = (r: Rival) => {
      const row = host.querySelector<HTMLElement>(`.opp-row[data-r="${r}"]`)!;
      const on = r === "red" || gameMode.opponents[r].on;
      row.classList.toggle("off", !on);
      row.querySelectorAll<HTMLSelectElement>('select:not([data-k="on"])').forEach((el) => (el.disabled = !on));
    };
    host.addEventListener("change", (e) => {
      const el = e.target as HTMLSelectElement;
      const r = el.closest<HTMLElement>(".opp-row")?.dataset.r as Rival | undefined;
      if (!r) return;
      const seat = gameMode.opponents[r];
      if (el.dataset.k === "on") seat.on = el.value === "1";
      if (el.dataset.k === "difficulty") seat.difficulty = el.value as Seat["difficulty"];
      if (el.dataset.k === "style") seat.style = el.value as Seat["style"];
      sfx.play("click", 0.5);
      update(r);
      sync();
      changed();
    });
    wrap.querySelector("#opp-reset")!.addEventListener("click", () => {
      for (const r of RIVALS) gameMode.opponents[r] = { on: true, difficulty: "match", style: "any" };
      redraw();
      sync();
      changed();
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

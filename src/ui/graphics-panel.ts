/**
 * The pause menu's graphics choices (GRAPHICS.md): battery saver, frame rate,
 * sharpness and shadows for this device, and a line saying how the game runs
 * with them. Every tap takes effect at once.
 */
import { describeNow, effective, graphics, onGraphics, setGraphics, type DrawingNow, type Graphics } from "../game/graphics";

const ROWS: { k: keyof Graphics; label: string; options: [Graphics[keyof Graphics], string][] }[] = [
  { k: "saver", label: "🔋 Battery saver", options: [[false, "Off"], [true, "On"]] },
  { k: "fps", label: "Frame rate", options: [[30, "30"], [60, "60"], ["screen", "Screen"]] },
  { k: "sharpness", label: "Sharpness", options: [["auto", "Auto"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]] },
  { k: "shadows", label: "Shadows", options: [["auto", "Auto"], ["on", "On"], ["off", "Off"]] }
];

/** Fill `host` with the choices; `now` says how the game is drawn at the moment. Returns a cleanup function. */
export function mountGraphicsPanel(host: HTMLElement, now: () => DrawingNow): () => void {
  host.innerHTML =
    ROWS.map(
      (r, i) => `<div class="gfx-row" data-i="${i}"><span class="gfx-k" id="gfx-${r.k}">${r.label}</span>
        <div class="gfx-seg" role="group" aria-labelledby="gfx-${r.k}">${r.options.map(([, label], j) => `<button data-j="${j}">${label}</button>`).join("")}</div></div>`
    ).join("") + `<p class="gfx-now"></p><p class="gfx-note">Battery saver draws less often, softer and without shadows, so a phone stays cooler. These are kept on this device.</p>`;
  const sync = () => {
    const g = graphics();
    const shown = effective(g);
    host.querySelectorAll<HTMLElement>(".gfx-row").forEach((row) => {
      const r = ROWS[Number(row.dataset.i)]!;
      // (battery saver on: the rest show what it draws by, and wait)
      const held = g.saver && r.k !== "saver";
      row.classList.toggle("held", held);
      row.querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
        const on = r.options[Number(b.dataset.j)]![0] === shown[r.k];
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", String(on));
        b.disabled = held;
      });
    });
  };
  // (one handler however often the panel is opened)
  host.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>(".gfx-seg button");
    const r = b && ROWS[Number(b.closest<HTMLElement>(".gfx-row")!.dataset.i)];
    if (b && r) setGraphics({ [r.k]: r.options[Number(b.dataset.j)]![0] });
  };
  const line = host.querySelector<HTMLElement>(".gfx-now")!;
  const tell = () => {
    const text = describeNow(now());
    if (line.textContent !== text) line.textContent = text;
  };
  const off = onGraphics(() => (sync(), tell()));
  const timer = window.setInterval(tell, 1000);
  sync();
  tell();
  return () => {
    off();
    window.clearInterval(timer);
  };
}

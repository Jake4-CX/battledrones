/**
 * The one dialog of the game: a panel over whatever is on screen (a sheet from
 * the bottom on an upright phone, centred elsewhere), used by the menu's panels
 * and the pause menu's. It closes by its own `.sheet-close` buttons, a tap
 * beside it, Escape, or `close()`; keys pressed while it's up stay in it, and
 * the keyboard's focus goes back to where it was.
 *
 *   const d = openDialog({ host, cls: "mysheet", html: `<h2>Title</h2>…
 *     <div class="sh-actions"><button class="cta sheet-close">Done</button></div>`, onClose });
 *   d.el.querySelector(…)
 */
export interface DialogOpts {
  /** What it is put into; a dialog already open there gives way. */
  host: HTMLElement;
  /** Its contents. The first <h2> names it for a screen reader. */
  html: string;
  /** A class of its own, for its styles. */
  cls?: string;
  /** See what is behind it clearly (settings that show there), not dimmed and blurred. */
  clear?: boolean;
  /** The screen it was opened from, out of the way while it's up. */
  aside?: HTMLElement;
  /** Once, however it is closed. */
  onClose?: () => void;
}

export interface Dialog {
  /** The backdrop, the panel in it: look for its parts here. */
  el: HTMLElement;
  close(): void;
}

const FOCUSABLE = "button, input, select, textarea, summary, a[href], [tabindex]:not([tabindex='-1'])";
const open = new Map<Element, Dialog>();
let named = 0;

export function openDialog(o: DialogOpts): Dialog {
  const before = o.host.querySelector(":scope > .sheet-wrap");
  if (before) (open.get(before)?.close ?? (() => before.remove()))();
  const back = document.activeElement as HTMLElement | null;
  const el = document.createElement("div");
  el.className = `sheet-wrap${o.clear ? " clear" : ""}`;
  el.innerHTML = `<div class="sheet ${o.cls ?? ""}" role="dialog" aria-modal="true" tabindex="-1">${o.html}</div>`;
  const panel = el.firstElementChild as HTMLElement;
  const title = panel.querySelector("h2");
  if (title) panel.setAttribute("aria-labelledby", (title.id ||= `dialog-${++named}`));
  o.host.appendChild(el);
  o.aside?.classList.add("aside");

  const close = () => {
    if (!open.delete(el)) return;
    window.removeEventListener("keydown", outside, true);
    el.remove();
    o.aside?.classList.remove("aside");
    if (back?.isConnected) back.focus({ preventScroll: true });
    o.onClose?.();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") {
      // (round and round inside it)
      const all = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => !(x as HTMLButtonElement).disabled && x.offsetParent !== null);
      const at = document.activeElement;
      const [first, last] = [all[0], all.at(-1)];
      if (first && (e.shiftKey ? at === first || at === panel : at === last)) {
        e.preventDefault();
        (e.shiftKey ? last! : first).focus();
      }
    }
    // (the game's own keys don't work under it)
    e.stopPropagation();
  };
  /** Focus slipped out of it (a tap on nothing): its keys still go to it. */
  const outside = (e: KeyboardEvent) => {
    if (!el.isConnected) return void window.removeEventListener("keydown", outside, true);
    if (!el.contains(e.target as Node)) key(e);
  };
  el.addEventListener("keydown", key);
  window.addEventListener("keydown", outside, true);
  el.addEventListener("pointerdown", (e) => e.stopPropagation()); // (nor does a tap reach the map)
  el.addEventListener("click", (e) => {
    if (e.target === el || (e.target as HTMLElement).closest(".sheet-close")) close();
  });
  const d = { el, close };
  open.set(el, d);
  panel.focus({ preventScroll: true });
  return d;
}

/**
 * An online battle's lobby (ONLINE.md "The lobby"): one sheet for everyone in
 * it, with the invite link, a row for each corner, and the starting builds.
 * When the battle starts it hands the page's feed to `start` (main.ts begins
 * the match with it). Loaded, with everything under src/online, when the menu
 * needs it.
 */
import qrcode from "qrcode-generator";
import { sfx } from "../game/audio";
import { CORNER } from "../game/opponents";
import { SIDE_CSS, SIDE_NAME } from "../game/side-style";
import { DIFFICULTY, type Difficulty } from "../sim/ai/commander";
import { mapById } from "../sim/maps";
import { OPENERS, OPENER_IDS, type OpenerId } from "../sim/openers";
import { MUTATORS } from "../sim/rules";
import type { Faction, TeamId } from "../sim/types";
import { OnlineClient, type LobbyState } from "./client";
import { OnlineFeed } from "./feed";
import { END_TEXT, startText, teamsText } from "./lobby-text";
import { MAX_NAME, battleUrl, cleanName, type Plan, type SeatView } from "./protocol";
import { SEEN_MS, browserStores, distrusts, forget, letGo, myKey, remember, savedKey, seatOver } from "./saved";
import { keepAwake } from "./awake";
import "./lobby.css";

declare const __ONLINE_HASH__: string | undefined;
/** Every page of a battle must be this build (vite.config.ts): the sim and this code. */
const BUILD = typeof __ONLINE_HASH__ === "string" ? __ONLINE_HASH__ : "dev";

/** Endings that may be over in a moment: no connection yet, a full server, or this browser's last page counted as still there. */
const AGAIN = new Set<string>(["nobody", "busy", "started", "flood", "ended"]);

const NAME_KEY = "battledrones.name";
const DIFFS = Object.keys(DIFFICULTY) as Difficulty[];

export type LobbyOptions = {
  /** Where the sheet goes (the menu). */
  host: HTMLElement;
  /** The battle starts on this page: begin the match with its feed. */
  start(feed: OnlineFeed): void;
  /** The lobby closed with no battle: the menu again. */
  onClose(): void;
} & (
  | { /** Make a battle. */ plan: Plan }
  | { /** Enter one. */ code: string }
);

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
const option = (v: string, label: string, on: boolean) => `<option value="${v}"${on ? " selected" : ""}>${label}</option>`;

function loadName(): string {
  try {
    return cleanName(localStorage.getItem(NAME_KEY));
  } catch {
    return "";
  }
}

function saveName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    /* storage blocked */
  }
}

/** The game server is beside the page that this is. */
const serverUrl = (): string => {
  const u = new URL("play", location.origin + location.pathname);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  return u.href;
};

/** A QR code of `text`, as an SVG that scales to its box. */
function qrSvg(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true });
}

/** Copy the link. Browsers keep the clipboard to https and localhost: on a home network's plain address, the old way. */
async function copyLink(box: HTMLInputElement, btn: HTMLElement): Promise<void> {
  let ok = true;
  try {
    await navigator.clipboard.writeText(box.value);
  } catch {
    box.focus();
    box.select();
    ok = document.execCommand("copy");
  }
  const label = "📋 Copy";
  btn.textContent = ok ? "✓ Copied" : "Copy it by hand";
  setTimeout(() => (btn.textContent = label), 1800);
}

const picksHtml = (pick: OpenerId | null): string =>
  OPENER_IDS.map((id) => `<button data-pick="${id}" class="${pick === id ? "on" : ""}" aria-pressed="${pick === id}" title="${esc(OPENERS[id].tagline)}">${OPENERS[id].name}</button>`).join("");

/** One corner: who sits there, or what plays it, and what this page may change of it. */
function seatHtml(v: SeatView, l: LobbyState): string {
  const four = l.seats.length > 2;
  const me = v.side === l.you;
  const leads = l.you === l.leader;
  const name = SIDE_NAME[v.side];
  const mayEmpty = v.side === "green" || v.side === "purple";
  const who =
    v.name !== null
      ? `<span class="on-name">${esc(v.name)}${me ? " (you)" : ""}</span><small>${[
          v.side === l.leader ? "starts the battle" : "", v.pick ? OPENERS[v.pick].name : "", me ? "" : v.online ? `<em class="on">● here</em>` : `<em class="off">● away</em>`
        ].filter(Boolean).join(" · ")}</small>`
      : `<span class="on-name on-free">${v.fill ? "Free" : "Empty"}</span><small>${v.fill ? `an AI plays if nobody comes (${DIFFICULTY[v.fill.difficulty].label})` : "nobody plays it"}</small>`;
  const fill =
    v.name === null && leads
      ? `<select data-k="fill" aria-label="Who plays ${name}">${DIFFS.map((d) => option(d, `${DIFFICULTY[d].label} AI`, v.fill?.difficulty === d)).join("")}${mayEmpty ? option("", "Nobody", !v.fill) : ""}</select>`
      : "";
  const team = !four
    ? ""
    : me || (v.name === null && leads)
      ? `<select data-k="team" aria-label="${me ? "Your" : `${name}'s`} team">${option("", "No team", !v.team)}${option("a", "Team A", v.team === "a")}${option("b", "Team B", v.team === "b")}</select>`
      : `<span class="on-team">${v.team ? `Team ${v.team.toUpperCase()}` : "No team"}</span>`;
  const sit = v.name === null ? `<button class="cta alt" data-sit>Sit here</button>` : "";
  return `<div class="on-seat${me ? " me" : ""}" data-side="${v.side}">
    <i class="on-dot" style="background:${SIDE_CSS[v.side]}"></i>
    <div class="on-who"><b style="color:${SIDE_CSS[v.side]}">${name}${four ? ` <small>${CORNER[v.side]}</small>` : ""}</b>${who}</div>
    <div class="on-acts">${fill}${team}${sit}</div>
  </div>`;
}

/** Open the sheet: make the battle or enter it, and stay until it starts or this person leaves. */
export function openBattle(o: LobbyOptions): void {
  const stores = browserStores();
  o.host.querySelector(".on-wrap")?.remove();
  const wrap = document.createElement("div");
  wrap.className = "sheet-wrap on-wrap";
  wrap.innerHTML = `<div class="sheet on-sheet" role="dialog" aria-modal="true" aria-labelledby="on-title">
    <h2 id="on-title">🌐 Online battle</h2>
    <div id="on-body"></div>
    <div class="sh-actions"><button class="cta alt" id="on-leave">Leave</button><button class="cta" id="on-go" hidden></button></div>
  </div>`;
  o.host.appendChild(wrap);
  const $ = <T extends HTMLElement>(sel: string) => wrap.querySelector<T>(sel)!;
  const body = $("#on-body");
  const leaveBtn = $<HTMLButtonElement>("#on-leave");
  const goBtn = $<HTMLButtonElement>("#on-go");

  let client: OnlineClient | null = null;
  let seen: ReturnType<typeof setInterval> | null = null;
  let done = false;
  /** (waiting for friends, and on through the battle: a phone that locks is away) */
  const sleep = keepAwake(document, navigator);

  const clearLink = () => history.replaceState(history.state, "", location.pathname + location.search);
  /** The sheet goes; the battle, if it started, goes on. */
  const finish = () => {
    done = true;
    wrap.remove();
  };
  const close = () => {
    if (done) return;
    finish();
    sleep();
    if (seen) clearInterval(seen);
    const over = !!client && seatOver(client.phase, client.ended);
    if (client?.phase !== "ended") client?.leave();
    if (client?.code && over) forget(client.code, stores);
    clearLink();
    o.onClose();
  };
  leaveBtn.addEventListener("click", close);

  const says = (text: string, bad = false) => {
    body.innerHTML = `<p class="on-says${bad ? " bad" : ""}" role="status">${esc(text)}</p>`;
    goBtn.hidden = true;
  };

  /** This page holds a seat: kept for a reload, and in the address bar as the link to send. */
  const keep = () => {
    if (client?.code && client.phase !== "ended") remember(client.code, client.key, stores);
  };
  /** (a reload, and so a rematch, comes back through it: also in a battle entered from the menu's button) */
  const showLink = () => {
    const hash = `#play=${client!.code}`;
    if (client!.code && location.hash !== hash) history.replaceState(history.state, "", location.pathname + location.search + hash);
  };
  addEventListener("pagehide", () => {
    if (client?.code) letGo(stores);
  });

  let link = "";
  const showLobby = (l: LobbyState) => {
    if (!body.querySelector("#on-seats")) {
      link = battleUrl(location, l.code);
      const rules = l.mutators.map((id) => `${MUTATORS[id].icon} ${MUTATORS[id].name}`).join(" · ");
      body.innerHTML = `
        <p class="sh-sub">${esc(mapById(l.map).name)}${rules ? ` · ${esc(rules)}` : ""}</p>
        <p class="on-lbl">Send this link to whoever should join (or let them scan the code)</p>
        <div class="on-link"><input id="on-link" readonly aria-label="The battle's link" value="${esc(link)}" />
          <button class="cta alt" id="on-copy">📋 Copy</button>${typeof navigator.share === "function" ? `<button class="cta alt" id="on-share">📤 Share</button>` : ""}<button class="cta alt" id="on-qr" aria-expanded="false">QR</button></div>
        <div class="on-qr" id="on-qrbox" hidden aria-label="The link as a QR code"></div>
        <label class="on-lbl on-myname">Your name <input id="on-name" maxlength="${MAX_NAME}" autocomplete="nickname" /></label>
        <div class="on-seats" id="on-seats"></div>
        <p class="on-teams" id="on-teams" aria-live="polite"></p>
        <p class="on-lbl">Your starting build</p>
        <div class="seg on-picks" id="on-picks"></div>
        <p class="sh-note" id="on-note"></p>`;
      const name = $<HTMLInputElement>("#on-name");
      name.value = l.seats.find((s) => s.side === l.you)?.name ?? "";
      name.addEventListener("keydown", (e) => e.key === "Enter" && name.blur());
      name.addEventListener("change", () => {
        name.value = cleanName(name.value) || name.defaultValue || "Player";
        saveName(name.value);
        client?.setName(name.value);
      });
    }
    const seats = $("#on-seats");
    const html = l.seats.map((v) => seatHtml(v, l)).join("");
    // (a list somebody has open isn't taken from under their finger: it's drawn when they're done)
    const busy = document.activeElement instanceof HTMLSelectElement && seats.contains(document.activeElement);
    if (!busy && seats.dataset.html !== html) {
      seats.dataset.html = html;
      seats.innerHTML = html;
    }
    const picks = picksHtml(l.seats.find((s) => s.side === l.you)?.pick ?? null);
    const row = $("#on-picks");
    if (row.dataset.html !== picks) {
      row.dataset.html = picks;
      row.innerHTML = picks;
    }
    const teams = teamsText(l.seats);
    $("#on-teams").textContent = teams && `${teams.includes(" vs ") ? "🤝" : "⚔"} ${teams}`;
    const leads = l.you === l.leader;
    goBtn.hidden = false;
    goBtn.disabled = !leads;
    goBtn.textContent = leads ? `▶ Start · ${startText(l.seats)}` : `Waiting for ${l.seats.find((s) => s.side === l.leader)?.name ?? "…"} to start`;
    $("#on-note").textContent = "Anyone can leave and come back through the link: an AI plays for them meanwhile.";
  };

  const show = () => {
    const c = client;
    if (!c || done) return;
    if (c.phase === "ended") {
      if (seen) clearInterval(seen);
      says(END_TEXT[c.ended ?? "ended"], true);
      leaveBtn.textContent = "Close";
      if (c.ended === "version") {
        goBtn.hidden = goBtn.disabled = false;
        goBtn.textContent = "Reload";
        goBtn.onclick = () => location.reload();
      } else if (c.ended && AGAIN.has(c.ended)) {
        goBtn.hidden = goBtn.disabled = false;
        goBtn.textContent = "Try again";
        goBtn.onclick = () => {
          finish();
          sleep();
          openBattle(o);
        };
      }
    } else if (c.waiting) says("The others are still finishing the last battle…");
    else if (c.phase === "lobby") {
      showLink();
      keep();
      showLobby(c.lobby!);
    }
  };

  body.addEventListener("click", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!el || !client) return;
    sfx.play("click", 0.5);
    if (el.dataset.pick) client.setPick(el.dataset.pick as OpenerId);
    else if (el.dataset.sit !== undefined) client.sit(el.closest<HTMLElement>("[data-side]")!.dataset.side as Faction);
    else if (el.id === "on-copy") void copyLink($<HTMLInputElement>("#on-link"), el);
    else if (el.id === "on-share") navigator.share({ title: "Battle Drones", text: "Join my Battle Drones battle!", url: link }).catch(() => undefined);
    else if (el.id === "on-qr") {
      const box = $("#on-qrbox");
      box.innerHTML ||= qrSvg(link);
      box.hidden = !box.hidden;
      el.setAttribute("aria-expanded", String(!box.hidden));
    }
  });
  body.addEventListener("focusin", (e) => (e.target as HTMLElement).id === "on-link" && (e.target as HTMLInputElement).select());
  body.addEventListener("focusout", (e) => e.target instanceof HTMLSelectElement && setTimeout(show));
  body.addEventListener("change", (e) => {
    const el = e.target;
    if (!(el instanceof HTMLSelectElement) || !client?.lobby) return;
    const side = el.closest<HTMLElement>("[data-side]")!.dataset.side as Faction;
    const old = client.lobby.seats.find((s) => s.side === side)?.fill;
    if (el.dataset.k === "team") client.setTeam(side, (el.value || null) as TeamId | null);
    else client.setFill(side, el.value ? { difficulty: el.value as Difficulty, style: old?.style ?? "any" } : null);
    sfx.play("click", 0.5);
    el.blur();
  });
  goBtn.addEventListener("click", () => {
    if (client?.phase === "lobby") client.start();
  });

  const connect = (name: string) => {
    says(("code" in o ? savedKey(o.code, stores) : null) ? "Getting back into your battle…" : "Connecting…");
    const key = myKey("code" in o ? o.code : null, stores);
    const c = (client = new OnlineClient({ url: serverUrl(), build: BUILD, name, key, ...("code" in o ? { code: o.code, noCopy: distrusts(o.code, stores) } : { plan: o.plan }) }));
    seen = setInterval(keep, SEEN_MS);
    c.onChange = show;
    c.onStart = () => {
      if (done) return;
      keep();
      showLink();
      finish();
      c.onChange = null;
      o.start(new OnlineFeed({ client: c }));
    };
  };

  const name = loadName();
  if ("plan" in o || savedKey(o.code, stores)) return connect(name);
  // somebody invited: their name, and in
  body.innerHTML = `<p class="sh-sub">You're invited to a battle.</p>
    <label class="on-lbl on-myname">Your name <input id="on-name" maxlength="${MAX_NAME}" autocomplete="nickname" value="${esc(name)}" placeholder="Player" /></label>
    <button class="cta big" id="on-join">⚔️ Join the battle</button>`;
  leaveBtn.textContent = "Menu";
  const box = $<HTMLInputElement>("#on-name");
  const join = () => {
    const n = cleanName(box.value);
    if (n) saveName(n);
    leaveBtn.textContent = "Leave";
    connect(n);
  };
  $("#on-join").addEventListener("click", join);
  box.addEventListener("keydown", (e) => e.key === "Enter" && join());
}

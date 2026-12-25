// Online battles in real browsers, through our own game server (ONLINE.md): this script runs the server
// over dist/, and three pages of the built game, one browser each, play through it.
//
//   1. The lobby: the host makes a two against two on Compass Rose from the menu; Ann and Bo open the link, give
//      their names, choose corners, teams and starting builds, and an AI is left the last corner.
//   2. The battle: every page plays the same world; allies share sight; Bo reloads and is back in the same
//      seat, through a copy of the battle (REJOIN.md); Ann leaves for the menu and comes back with "Back to your
//      battle"; the host goes offline for half a minute, and their page moves on to a copy in place.
//   3. The end: the host and Ann resign, so Bo and the AI win. Every page shows its report.
//   4. Rematch: the host and Ann are back in one lobby under the same link. Both leave.
//   5. Somebody alone against AIs reloads, and carries on where they were.
//   6. A duel of two on Riverlands, to a resignation.
//   7. The list of games (PUBLIC-GAMES.md): a public one is joined from it, its guest is removed, and it goes off
//      the list when it is for friends only.
//
// Fails on any console error. Prints "ONLINE SMOKE OK".
// Usage: npm run build && npx vite-node tools/online-smoke.ts [--shots] [--url=http://localhost:8080/]
// (--only=7: just the list of games. PW_CHANNEL=chrome for the installed Chrome, PW_GPU=1 to draw with the graphics card; SMOKE_SHOT_DIR for --shots)
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { chromium, type Page } from "playwright-core";
import { gameServer } from "../server/serve";
// @ts-ignore (plain JavaScript)
import { GL_ARGS } from "./gl.mjs";

const ROOT = path(import.meta.dirname ?? "tools", "../dist");
const SHOT_DIR = process.env.SMOKE_SHOT_DIR ?? tmpdir();
const shots = process.argv.includes("--shots");
/** A frame this often: the pages are stepped by hand, and only drawn for a picture. */
const RAF_MS = 250;
const STUCK_MS = 30_000;

interface Someone { name: string; page: Page; errors: string[]; offline(on: boolean): Promise<void>; }

const T0 = Date.now();
const log = (msg: string) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)} s] ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failed = false;
const fail = (msg: string) => { console.error(`FAIL: ${msg}`); failed = true; process.exitCode = 1; };
const check = (ok: unknown, msg: string) => { if (!ok) fail(msg); return !!ok; };

/** A server that already runs (the Docker image, say), instead of one of our own. */
const url = process.argv.find((a) => a.startsWith("--url="))?.slice(6);
if (!url && !existsSync(path(ROOT, "index.html"))) throw new Error("no dist/index.html: run `npm run build` first");
const server = url ? null : await gameServer({ root: ROOT, port: 0, max: 20, origins: [] });
const BASE = url ? new URL(url).href : `http://localhost:${server!.port}/`;
const browser = await chromium.launch({ ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}), args: [...GL_ARGS, "--autoplay-policy=no-user-gesture-required"] });

async function someone(name: string, map: string, width: number, height: number): Promise<Someone> {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: true, serviceWorkers: "block", permissions: ["clipboard-read", "clipboard-write"] });
  await context.addInitScript(([ms, settings]) => {
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), ms as number) as unknown as number;
    window.cancelAnimationFrame = (id) => clearTimeout(id);
    try {
      localStorage.getItem("battledrones.settings") ?? localStorage.setItem("battledrones.settings", settings as string);
    } catch { /* about:blank */ }
  }, [RAF_MS, JSON.stringify({ mapId: map, difficulty: "normal", mode: "skirmish", mutators: [] })] as const);
  const page = await context.newPage();
  const errors: string[] = [];
  let off = false;
  // (a page offline on purpose says so in the console)
  page.on("console", (m) => { if (m.type() === "error" && !off && !/ERR_INTERNET_DISCONNECTED/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`${name}: ${String(e)}`));
  return { name, page, errors, offline: async (on) => { off = on; await context.setOffline(on); } };
}

const text = (p: Someone, sel: string) => p.page.evaluate((q) => document.querySelector<HTMLElement>(q)?.innerText ?? "", sel).catch(() => "");
const shot = async (p: Someone, label: string) => {
  if (!shots) return;
  await p.page.evaluate(() => (window as any).__bd?.scene?.step(0, 1)).catch(() => undefined);
  await p.page.screenshot({ path: path(SHOT_DIR, `online-${label}-${p.name}.png`), animations: "disabled" });
};
const all = <T>(ps: Someone[], fn: (p: Someone) => Promise<T>) => Promise.all(ps.map(fn));
/** Two undrawn frames of 100 ms on each page in a battle. */
const stepAll = (ps: Someone[]) =>
  all(ps, (p) =>
    p.page.evaluate(() => {
      const w = window as any;
      if (w.__bd?.scene && w.__online) for (let i = 0; i < 2; i++) w.__bd.scene.step(100, 1, false);
    }).catch(() => undefined)
  );
const tick = (p: Someone): Promise<number> => p.page.evaluate(() => (window as any).__online?.tick ?? -1).catch(() => -1);
async function run(ps: Someone[], ms: number, until: () => Promise<unknown>): Promise<boolean> {
  for (const t = Date.now(); Date.now() - t < ms; await sleep(30)) {
    await stepAll(ps);
    if (await until()) return true;
  }
  return false;
}
async function goTo(ps: Someone[], what: string, to: number): Promise<void> {
  const t = Date.now();
  let last = await all(ps, tick);
  const held = ps.map(() => Date.now());
  for (;;) {
    await stepAll(ps);
    const now = await all(ps, tick);
    if (now.every((n) => n >= to)) return log(`${what}: ticks ${now.join(" / ")} after ${((Date.now() - t) / 1000).toFixed(1)} s`);
    for (const [i, p] of ps.entries()) {
      if (now[i] !== last[i]) held[i] = Date.now();
      else if (now[i]! < to && Date.now() - held[i]! > STUCK_MS) return fail(`${what}: ${p.name} was held on tick ${now[i]} for ${STUCK_MS / 1000} s`);
    }
    last = now;
    await sleep(30);
  }
}
/** Tap a button in a sheet: scrolled to the middle first (Playwright scrolls it to the edge, under the sheet's sticky buttons). */
async function tap(p: Someone, sel: string): Promise<void> {
  const l = p.page.locator(sel);
  await l.waitFor({ timeout: 30_000 });
  await l.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await l.tap();
}
/** The page is in its battle, drawn once, and from here stepped by hand. */
async function inBattle(p: Someone): Promise<void> {
  await p.page.waitForFunction(() => (window as any).__bd?.scene && (window as any).__online, null, { timeout: 120_000, polling: 250 });
  await p.page.evaluate(() => cancelAnimationFrame((window as any).__bd.scene.raf));
}
async function sameWorld(ps: Someone[], least: number): Promise<void> {
  const trails = await all(ps, (p) => p.page.evaluate(() => (window as any).__online.trail() as [number, string][]));
  const first = new Map(trails[0]);
  let compared = 0;
  for (const [i, t] of trails.slice(1).entries())
    for (const [at, hash] of t)
      if (first.has(at)) {
        compared++;
        check(first.get(at) === hash, `${ps[i + 1]!.name}'s world differs from ${ps[0]!.name}'s at tick ${at}`);
      }
  check(compared >= least, `only ${compared} check numbers to compare`);
  log(`the worlds agree at ${compared} checks`);
}
/** How a page came to its battle: played from the start, or from a copy, and what its screen knows of the time before. */
const came = (p: Someone): Promise<{ whole: boolean; tick: number; samples: number }> =>
  p.page.evaluate(() => {
    const { feed } = (window as any).__online;
    return { whole: feed.match.whole, tick: feed.world.tick, samples: (window as any).__bd.scene.chronicle.samples.length };
  });
async function throughCopy(p: Someone, who: string): Promise<void> {
  const c = await came(p);
  check(!c.whole && c.tick >= 100 && c.samples >= 2, `${who} didn't come back through a copy: ${JSON.stringify(c)}`);
  log(`${who} opened the battle at tick ${c.tick}, from a copy`);
}
/** Every page's list of seats an AI is playing for somebody. */
const standIns = (p: Someone): Promise<string[]> => p.page.evaluate(() => [...(window as any).__online.feed.standIns] as string[]).catch(() => ["?"]);
async function makeBattle(p: Someone, name: string): Promise<string> {
  await p.page.goto(BASE, { waitUntil: "networkidle" });
  await tap(p, "#play-online");
  await tap(p, "#on-private");
  await p.page.waitForSelector("#on-seats .on-seat", { timeout: 30_000 });
  await p.page.locator("#on-name").fill(name);
  await p.page.locator("#on-name").press("Enter");
  await tap(p, "#on-copy");
  await sleep(200);
  const link = await p.page.evaluate(() => navigator.clipboard?.readText() ?? document.querySelector<HTMLInputElement>("#on-link")!.value); // (no clipboard on a plain http address)
  check(new RegExp(`^${BASE}#play=[0-9A-HJKMNP-TV-Z]{8}$`).test(link), `the link to send: "${link}"`);
  return link;
}
async function join(p: Someone, link: string, name: string): Promise<void> {
  await p.page.goto(link, { waitUntil: "networkidle" });
  await p.page.waitForSelector("#on-join", { timeout: 30_000 });
  await p.page.locator("#on-name").fill(name);
  await shot(p, "0-invited");
  await tap(p, "#on-join");
  await p.page.waitForSelector("#on-seats .on-seat", { timeout: 30_000 });
}
async function resign(ps: Someone[], p: Someone, side: string): Promise<void> {
  await p.page.locator("#btn-menu").tap();
  await p.page.locator("#p-resign").tap();
  await p.page.locator("#p-yes").tap();
  const out = (q: Someone) => q.page.evaluate((s) => { const w = (window as any).__bd.world; return w.winner !== null || (w.out ?? []).some((o: any) => o.faction === s); }, side).catch(() => false);
  check(await run(ps, 30_000, async () => (await all(ps, out)).every(Boolean)), `${side} resigned and isn't out on every page`);
}
const reported = (ps: Someone[]) => run(ps, 60_000, async () => (await all(ps, (p) => p.page.locator("#again").isVisible())).every(Boolean));

const host = await someone("host", "compass-rose", 1280, 720);
const ann = await someone("ann", "compass-rose", 390, 844);
const bo = await someone("bo", "compass-rose", 844, 390);
const three = [host, ann, bo];
/** Parts 1 to 6. */
async function battles(): Promise<void> {
  log("1. the lobby");
  const link = await makeBattle(host, "Jo");
  await shot(host, "1-alone");
  await join(ann, link, "Ann");
  await join(bo, link, "Bo");
  const seat = (side: string) => `.on-seat[data-side="${side}"]`;
  // (they were given red and green: Ann takes purple, and Bo the red corner she left)
  await tap(ann, `${seat("purple")} [data-sit]`);
  await ann.page.waitForSelector(`${seat("purple")}.me`, { timeout: 10_000 });
  await tap(bo, `${seat("red")} [data-sit]`);
  await bo.page.waitForSelector(`${seat("red")}.me`, { timeout: 10_000 });
  await host.page.locator(`${seat("blue")} [data-k="team"]`).selectOption("a");
  await ann.page.locator(`${seat("purple")} [data-k="team"]`).selectOption("a");
  await bo.page.locator(`${seat("red")} [data-k="team"]`).selectOption("b");
  await host.page.locator(`${seat("green")} [data-k="team"]`).selectOption("b");
  await host.page.locator(`${seat("green")} [data-k="fill"]`).selectOption("easy");
  await tap(bo, `[data-pick="blitz"]`);
  await sleep(700);
  const teams = await text(host, "#on-teams"), go = await text(host, "#on-go");
  log(`${teams} | ${go}`);
  check(/Jo \+ Ann vs Bo \+ Green|Jo \+ Ann vs Bo/.test(teams), `the teams line: "${teams}"`);
  check(/3 players/.test(go) && /1 AI/.test(go), `Start: "${go}"`);
  check(/Waiting for Jo/.test(await text(ann, "#on-go")), `Ann's button: "${await text(ann, "#on-go")}"`);
  await all(three, (p) => shot(p, "1-lobby"));

  log("2. the battle");
  await tap(host, "#on-go");
  await all(three, inBattle);
  const sides = await all(three, (p) => p.page.evaluate(() => (window as any).__bd.player));
  check(sides.join() === "blue,purple,red", `the sides: ${sides.join()}`);
  await goTo(three, "it starts", 40);
  await all(three, (p) => shot(p, "2-battle"));
  for (const p of three)
    await p.page.evaluate(() => {
      const { world: w, ctrl, player: me } = (window as any).__bd;
      const ids = [...w.units.values()].filter((u: any) => u.faction === me && u.kind !== "harvester").map((u: any) => u.id);
      if (ids.length) ctrl.enqueue({ type: "attackMove", faction: me, unitIds: ids, x: w.width / 2, y: w.height / 2 });
    });
  await goTo(three, "on to 120", 120);
  await sameWorld(three, 2);

  await bo.page.reload({ waitUntil: "networkidle" });
  await inBattle(bo);
  await throughCopy(bo, "Bo");
  await shot(bo, "2-back");
  check((await bo.page.evaluate(() => (window as any).__bd.player)) === "red", "Bo came back in another seat");
  await goTo(three, "Bo reloaded the page and is back", (await tick(host)) + 60);
  check(await run(three, 20_000, async () => (await all(three, standIns)).every((s) => !s.length)), "an AI still plays for Bo");

  await ann.page.locator("#btn-menu").tap();
  await shot(ann, "2-pause");
  await ann.page.locator("#p-leave").tap();
  await ann.page.locator("#p-yes").tap();
  await ann.page.waitForSelector("#play-back:not([hidden])", { timeout: 30_000 });
  await shot(ann, "2-menu");
  check(await run([host, bo], 30_000, async () => (await standIns(host)).includes("purple")), "no AI took over for Ann");
  log("Ann left, and an AI plays for her");
  await tap(ann, "#play-back");
  await inBattle(ann);
  await goTo(three, "Ann came back from the menu", (await tick(host)) + 40);
  check(await run(three, 20_000, async () => (await all(three, standIns)).every((s) => !s.length)), "an AI still plays for Ann");

  await host.offline(true);
  check(await run(three, 40_000, async () => (await standIns(bo)).includes("blue")), "no AI took over for the host, who is offline");
  log("the host is offline, and an AI plays for them");
  await shot(host, "2-offline");
  // (long enough for a copy well ahead of the host's page)
  const left = await tick(host);
  check(await run([ann, bo], 60_000, async () => (await tick(bo)) > left + 330), "the battle didn't go on without the host");
  await host.offline(false);
  // (a page asks by itself once it is a minute behind; here it is told to)
  check(await run([ann, bo], 30_000, () => host.page.evaluate(() => { const { feed } = (window as any).__online; feed.client.catchUp(); return !feed.match.whole; })), "the host's page didn't move on to a copy");
  log(`the host's page moved on from tick ${left} to ${await tick(host)}`);
  await shot(host, "2-moved");
  check(await run(three, 40_000, async () => (await all(three, standIns)).every((s) => !s.length)), "the host's seat isn't theirs again");
  await goTo(three, "the host is back online", (await tick(bo)) + 40);
  await sameWorld(three, 2);

  log("3. the end");
  await resign(three, host, "blue");
  await resign(three, ann, "purple");
  check(await reported(three), "the report didn't show on every page");
  const heads = (await all(three, (p) => text(p, ".aar-head"))).map((h) => h.replace(/\s+/g, " "));
  log(heads.map((h) => JSON.stringify(h)).join(" | "));
  check(/DEFEAT/.test(heads[0]!) && /DEFEAT/.test(heads[1]!) && /VICTORY/.test(heads[2]!), "the reports");
  await all(three, (p) => shot(p, "3-report"));

  log("4. rematch");
  await host.page.locator("#again").tap();
  await host.page.waitForSelector("#on-seats .on-seat", { timeout: 60_000 });
  await ann.page.locator("#again").tap();
  await ann.page.waitForSelector("#on-seats .on-seat", { timeout: 60_000 });
  check(await run([], 20_000, async () => /Ann/.test(await text(host, "#on-seats"))), `the rematch's lobby doesn't show Ann: "${await text(host, "#on-seats")}"`);
  check(host.page.url() === link, `the rematch has another link: ${host.page.url()}`);
  check((await text(host, ".on-seat.me")).includes("Jo"), "the rematch's lobby forgot the host's name");
  await shot(host, "4-rematch");
  await tap(host, "#on-leave");
  await tap(ann, "#on-leave");
  check(!(await host.page.locator(".on-wrap").count()) && host.page.url() === BASE, `Leave: ${host.page.url()}`);
  check(await host.page.locator("#play-back").isHidden(), "the menu offers a battle the host left in its lobby");

  log("5. alone");
  await all(three, (p) => p.page.context().close());
  const eve = await someone("eve", "riverlands", 390, 844);
  three.push(eve);
  await makeBattle(eve, "Eve");
  await tap(eve, "#on-go");
  await inBattle(eve);
  await goTo([eve], "it starts", 125);
  await eve.page.reload({ waitUntil: "networkidle" });
  await inBattle(eve);
  await throughCopy(eve, "Eve");
  await goTo([eve], "Eve plays on", 160);
  check(await run([eve], 20_000, async () => !(await standIns(eve)).length), "an AI still plays for Eve");
  await eve.page.locator("#btn-menu").tap();
  await eve.page.locator("#p-resign").tap();
  await eve.page.locator("#p-yes").tap();
  check(await reported([eve]), "Eve's report didn't show");
  check(!(await eve.page.locator("#copy-replay").count()), "a page that didn't see it all offers its replay");
  await shot(eve, "5-report");
  await eve.page.context().close();

  log("6. a duel");
  const cy = await someone("cy", "riverlands", 360, 740), di = await someone("di", "riverlands", 844, 390);
  three.push(cy, di);
  await join(di, await makeBattle(cy, "Cy"), "Di");
  await sleep(500);
  check((await cy.page.locator(".on-seat").count()) === 2, "a duel has two seats");
  await all([cy, di], (p) => shot(p, "6-lobby"));
  await tap(cy, "#on-go");
  await all([cy, di], inBattle);
  await goTo([cy, di], "it starts", 110);
  await sameWorld([cy, di], 1);
  await resign([cy, di], di, "red");
  check(await reported([cy, di]), "the duel's report didn't show");
  const ends = (await all([cy, di], (p) => text(p, ".aar-head"))).map((h) => h.replace(/\s+/g, " "));
  check(/VICTORY/.test(ends[0]!) && /DEFEAT/.test(ends[1]!), `the duel's reports: ${ends.join(" | ")}`);
  check(await cy.page.locator("#copy-replay").count(), "a page that saw it all doesn't offer its replay");
  await all([cy, di], (p) => shot(p, "6-report"));
  await all([cy, di], (p) => p.page.context().close());
}

try {
  if (process.argv.includes("--only=7")) await all(three, (p) => p.page.context().close());
  else await battles();

  log("7. the list of games");
  const flo = await someone("flo", "compass-rose", 390, 844), gus = await someone("gus", "riverlands", 360, 740), hal = await someone("hal", "riverlands", 1280, 720);
  three.push(flo, gus, hal);
  const list = async (p: Someone) => {
    await p.page.goto(BASE, { waitUntil: "networkidle" });
    await tap(p, "#play-online");
  };
  const sees = (p: Someone, sel: string, what: RegExp) => p.page.waitForFunction(([q, re]) => new RegExp(re!).test(document.querySelector<HTMLElement>(q!)?.innerText ?? ""), [sel, what.source], { timeout: 15_000, polling: 100 }).catch(() => fail(`${p.name}: no ${what} in ${sel}`));
  await all([flo, gus, hal], list);
  await sees(flo, "#on-games", /No games are waiting/);
  const guest = await flo.page.locator("#on-guest").inputValue();
  check(/^Guest \d{4}$/.test(guest), `a guest's name: "${guest}"`);
  await shot(flo, "7-empty");
  await tap(flo, "#on-public");
  await flo.page.waitForSelector("#on-seats .on-seat", { timeout: 30_000 });
  await sees(flo, "#on-open .on", /Anyone/);
  for (const p of [gus, hal]) await sees(p, "#on-games", new RegExp(`Compass Rose[^]*${guest}'s game · 1 of 4 players`));
  await all([gus, hal], (p) => shot(p, "7-list"));
  await gus.page.locator("#on-guest").fill("Gus");
  await tap(gus, "[data-join]");
  await gus.page.waitForSelector(".on-seat.me", { timeout: 30_000 });
  await sees(flo, "#on-seats", /Gus/);
  await sees(hal, "#on-games", /2 of 4 players/);
  check(await gus.page.locator("#on-open button").first().isDisabled(), "a guest can change who may join");
  check(!(await gus.page.locator("[data-remove]").count()), "a guest can remove somebody");
  await shot(gus, "7-joined");
  await tap(flo, "[data-remove]");
  await shot(flo, "7-sure");
  await tap(flo, "[data-remove].sure");
  await sees(gus, "#on-body", /removed you/);
  await sees(flo, "#on-seats", /^(?![^]*Gus)/);
  await shot(gus, "7-removed");
  await tap(gus, "#on-leave");
  await sees(gus, "#on-games", /No games are waiting/);
  // (a second player at the same computer as whoever leads: put out, and the first plays on, through a reload too)
  const link = flo.page.url(), beside = await flo.page.context().newPage();
  await beside.goto(link, { waitUntil: "networkidle" });
  await beside.locator("#on-join").tap();
  await beside.waitForSelector("#on-seats .on-seat", { timeout: 30_000 });
  await tap(flo, "[data-remove]");
  await tap(flo, "[data-remove].sure");
  await beside.waitForFunction(() => /removed you/.test(document.querySelector<HTMLElement>("#on-body")?.innerText ?? ""), null, { timeout: 15_000 });
  await beside.close();
  await flo.page.reload({ waitUntil: "networkidle" });
  await flo.page.waitForSelector(".on-seat.me", { timeout: 30_000 });
  await sees(hal, "#on-games", /1 of 4 players/);
  await tap(flo, '#on-open [data-open=""]');
  await sees(hal, "#on-games", /No games are waiting/);
  // (the reload brought Flo in through the link: Leave leads to the menu. Gus came from the list)
  await tap(flo, "#on-leave");
  await tap(gus, ".on-gamesheet .sheet-close");
  for (const p of [flo, gus]) check(!(await p.page.locator(".sheet-wrap").count()) && (await p.page.locator("#play-online").isEnabled()) && p.page.url() === BASE, `${p.name}: the way out doesn't lead to the menu`);
} catch (e) {
  fail(e instanceof Error ? e.stack ?? e.message : String(e));
  await all(three, (p) => shot(p, "9-failed").catch(() => undefined));
}
for (const e of three.flatMap((p) => p.errors)) fail(`console: ${e}`);
await browser.close();
await server?.close();
if (!failed) console.log("ONLINE SMOKE OK");
process.exit();

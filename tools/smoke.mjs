// Headless smoke test: serves dist/ (or uses a given URL), boots the game
// and drives the REAL input paths with taps: pick an opener card, construct
// + place a building (tap moves the ghost, tapping the ghost builds), queue
// a Stinger, select it on the canvas, save it as squad 1 and order it around,
// open an info card, pause/resume; then the match so far as a battle record
// must replay exactly (tools/check-record.ts). Fails on any console error.
// --side=red plays the same flow as red against a blue AI (/?side=red, SOUND-DUEL.md
// "Playing red"); every check asks the page which side it plays (window.__bd.player).
// Usage: node tools/smoke.mjs [width] [height] [--shots] [url] [--side=red]
import { chromium } from "playwright-core";
import { GL_ARGS } from "./gl.mjs";
import { createServer } from "node:http";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join, extname, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../dist");
const SHOT_DIR = process.env.SMOKE_SHOT_DIR ?? "/tmp";
const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".png": "image/png", ".webp": "image/webp", ".json": "application/json",
  ".webmanifest": "application/manifest+json"
};
const sideArg = process.argv.slice(2).find((a) => a.startsWith("--side="));
const side = sideArg ? sideArg.slice("--side=".length) : "blue";
if (side !== "blue" && side !== "red") throw new Error(`--side must be blue or red, not ${side}`);
const [w = "390", h = "844", shots = "", urlArg] = process.argv.slice(2).filter((a) => a !== sideArg);
let server = null;
if (!urlArg) {
  server = createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    const file = join(ROOT, p);
    if (!existsSync(file)) { res.writeHead(404); res.end("nf"); return; }
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, r)); // (any free port: several sizes can run beside each other)
}
const target = new URL(urlArg ?? `http://localhost:${server.address().port}/`);
if (side === "red") target.searchParams.set("side", "red");
const url = target.href;

const exe = ["/opt/pw-browsers/chromium-1194/chrome-linux/chrome"].find((p) => existsSync(p));
const browser = await chromium.launch({
  executablePath: exe,
  // (no bundled Chromium here, e.g. on a Windows or Mac dev machine: PW_CHANNEL=chrome uses the installed one)
  ...(!exe && process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
  args: GL_ARGS
});
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 2, hasTouch: true });
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(String(e)));
const fail = (msg) => { console.error(`FAIL: ${msg}`); process.exitCode = 1; };
const shot = async (name) => { if (shots) await page.screenshot({ path: `${SHOT_DIR}/smoke-${name}-${w}x${h}${side === "red" ? "-red" : ""}.png` }); };
/** Run the game loop n × 100 ms of sim time without waiting in real time. */
const ff = (n) => page.evaluate((k) => window.__bd.scene.step(100, k), n);
const world = (fn, arg) => page.evaluate(fn, arg);

await page.goto(url, { waitUntil: "networkidle" });
await page.evaluate(() => localStorage.setItem("battledrones.settings", JSON.stringify({ mapId: "riverlands", difficulty: "easy" })));
await page.reload({ waitUntil: "networkidle" });
await shot("menu");
await page.tap("#play");
// the opener cards hold the clock until one is picked
await page.waitForSelector(".op-card", { timeout: 30000 });
await page.waitForTimeout(600);
await shot("openers");
if ((await world(() => window.__bd.world.tick)) !== 0) fail("the sim ran before an opener was picked");
const player = await world(() => window.__bd.player);
if (player !== side) fail(`the page plays ${player}, not ${side}`);
// the cards show our own side's paint
const cardArt = await page.locator(".op-card img").evaluateAll((els) => els.map((e) => e.getAttribute("src")));
if (!cardArt.length || !cardArt.every((src) => src.includes("/red/") === (side === "red"))) fail(`opener card art not in ${side}'s paint: ${JSON.stringify(cardArt)}`);
// Air Wing leaves the Fab Plant to build by hand below
await page.locator(".op-card[data-id=airwing]").tap();
await page.waitForFunction(() => window.__bd?.world?.tick > 5, null, { timeout: 30000 });
const opened = await world(() => {
  const { world: w, player: me } = window.__bd;
  const mine = (k) => [...w.units.values()].filter((u) => u.faction === me && u.kind === k).length;
  return { airpad: [...w.buildings.values()].some((b) => b.faction === me && b.kind === "airpad"), wasps: mine("wasp"), harvesters: mine("harvester") };
});
if (!opened.airpad || opened.wasps !== 3 || opened.harvesters !== 2) fail(`Air Wing opener not applied: ${JSON.stringify(opened)}`);
await page.waitForTimeout(500);
await shot("start");

// the sim advances at ~10 ticks/sec in real time (after texture-upload warm-up;
// headless Chrome renders in software, so be lenient)
await page.waitForTimeout(2500);
const t1 = await world(() => window.__bd.world.tick);
await page.waitForTimeout(3000);
const t2 = await world(() => window.__bd.world.tick);
if (t2 - t1 < 15) fail(`sim too slow: ${t2 - t1} ticks in 3s`);

// the starting harvester goes to work on its own
await ff(60);
const mining = await world(() => [...window.__bd.world.units.values()].some((u) => u.faction === window.__bd.player && u.kind === "harvester" && u.order.type === "harvest"));
if (!mining) fail("starting harvester is not harvesting");

// 1. construct a Fab Plant from the build bar (real tap): place it, and it goes up where it stands (CONSTRUCTION.md)
// news comes up over the map when it likes, and a tap on it flies the camera there: here the taps go through to the map
await page.addStyleTag({ content: "#banner, #banner *, .toast, .toast * { pointer-events: none !important; }" });
const btn = (name) => page.locator(".bb", { has: page.locator(".nm", { hasText: new RegExp(`^${name}$`) }) });
const camAt = () => world(() => ({ x: window.__bd.cam.x, y: window.__bd.cam.y }));
const cam0 = await camAt();
// nothing selected, no build bar; the queue strip's HQ opens it
const strip = (key) => page.locator(`.qs[data-key="${key}"]`);
if (await page.locator(".buildbar").isVisible()) fail("the build bar shows with nothing selected");
await strip("at:hq").tap();
await btn("Fab").tap();
await ff(2);
const placing = await world(() => window.__bd.ctrl.placing);
if (placing !== "fab-plant") fail(`Fab tap did not enter placement (placing=${placing})`);
// the opening shot already shows where the Fab goes: entering placement leaves the camera alone
await page.waitForTimeout(900);
const cam1 = await camAt();
if (Math.hypot(cam1.x - cam0.x, cam1.y - cam0.y) > 0.5) fail(`entering placement moved the camera: ${JSON.stringify(cam0)} → ${JSON.stringify(cam1)}`);
// tap a valid spot near the HQ, found via the sim's own rules
const spot = await world(() => {
  const { world: w, cam, toScreen } = window.__bd;
  const hq = [...w.buildings.values()].find((b) => b.faction === window.__bd.player && b.kind === "hq");
  for (let r = 1; r < 7; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const tx = hq.tx + dx, ty = hq.ty + dy;
        if (!window.__bd.canPlace(tx, ty)) continue;
        // the footprint centre (a 2×2 Fab) on the ground, put mid-screen
        cam.centerOn(tx + 1, ty + 1);
        const s = toScreen(tx + 1, ty + 1);
        return { sx: s.x, sy: s.y, tx, ty };
      }
  return null;
});
if (!spot) fail("no valid Fab spot found");
else {
  const isPlaced = () => world(() => [...window.__bd.world.buildings.values()].some((b) => b.faction === window.__bd.player && b.kind === "fab-plant"));
  // on touch a tap moves the ghost there (no build yet) …
  await page.touchscreen.tap(spot.sx, spot.sy);
  await page.waitForTimeout(350); // let the double-tap window lapse
  await ff(2);
  if (!(await isPlaced())) {
    const at = await world(() => window.__bd.ctrl.placeAt);
    if (!at || at.tx !== spot.tx || at.ty !== spot.ty) fail(`tapping the map did not move the ghost (placeAt=${JSON.stringify(at)})`);
    // … and tapping the ghost builds it
    await page.touchscreen.tap(spot.sx, spot.sy);
    await ff(3);
  }
  if (!(await isPlaced())) {
    const why = await world(() => {
      const { ctrl } = window.__bd;
      return { placing: ctrl.placing, at: ctrl.placeAt, problem: ctrl.placing && ctrl.placementProblem() };
    });
    fail(`tapping the ghost did not place the Fab Plant: ${JSON.stringify({ spot, ...why })}`);
  }
}
await shot("placed");
await ff(110); // 10 s build
const built = await world(() => [...window.__bd.world.buildings.values()].some((b) => b.faction === window.__bd.player && b.kind === "fab-plant" && !b.site));
if (!built) fail("the Fab Plant site did not finish building");
await shot("built");

// 2. queue a Stinger at the Fab Plant
await strip("at:fab-plant").tap();
await btn("Stinger").tap();
await ff(3);
const queued = await world(() => [...window.__bd.world.buildings.values()].some((b) => b.kind === "fab-plant" && b.faction === window.__bd.player && b.queue.length > 0));
if (!queued) fail("Stinger tap did not queue production");
await strip("train:stinger").waitFor({ timeout: 5000 }).catch(() => fail("the queue strip doesn't show the Stinger in training"));
await ff(80);
const sid = await world(() => [...window.__bd.world.units.values()].find((u) => u.faction === window.__bd.player && u.kind === "stinger")?.id);
if (!sid) fail("no Stinger was produced");

// 2b. each building's ⬆ page has its own upgrades, and another building opens on its first page: research Harvesters at the HQ (30 s)
const upgrades = page.locator('.tab[data-page="upgrade"]');
await upgrades.tap();
// (the menu follows on the next frame, which a software renderer takes its time over)
const shows = (key, why) => page.locator(`.bb[data-key="${key}"]`).waitFor({ timeout: 5000 }).catch(() => fail(why));
await shows("r:stinger", "the Fab Plant shows no Stinger upgrade");
await shot("upgrades");
await strip("at:hq").tap();
await shows("b:turret", "the HQ didn't open on its Build page");
await upgrades.tap();
// (saving up for it, as a player would: scrap handed out here would drift the battle record checked below)
const scrap = () => world(() => window.__bd.world.factions[window.__bd.player].scrap);
for (let i = 0; i < 60 && (await scrap()) < 225; i++) await ff(20);
await btn("Harvester").tap();
await ff(3);
const researching = await world(() => [...window.__bd.world.buildings.values()].find((b) => b.faction === window.__bd.player && b.research)?.research.track);
if (researching !== "harvester") fail(`the Harvester upgrade did not start (researching=${researching})`);
await ff(310);
const lv = await world(() => window.__bd.world.factions[window.__bd.player].upgrades.harvester);
if (lv !== 1) fail(`the Harvester upgrade did not finish (level=${lv})`);
await page.locator('#chips .chip[data-id="clear"]').tap();
await page.waitForFunction(() => document.querySelector(".buildbar").hidden, null, { timeout: 5000 }).catch(() => fail("✕ did not close the build bar"));

// 3. select it by tapping it on the canvas, then order it somewhere
if (sid) {
  await world((id) => {
    const u = window.__bd.world.units.get(id);
    window.__bd.cam.centerOn(u.x, u.y);
  }, sid);
  await ff(1);
  // where the tank is drawn (its body, on the tilted 3D view)
  const pos = await world((id) => {
    const s = window.__bd.screenOf(id);
    return { sx: s.x, sy: s.y };
  }, sid);
  await page.touchscreen.tap(pos.sx, pos.sy);
  await page.waitForTimeout(350); // let the double-tap window lapse
  const sel = await world(() => [...window.__bd.ctrl.selectedUnits]);
  if (!sel.includes(sid)) fail(`canvas tap did not select the Stinger (selected=${JSON.stringify(sel)})`);
  // hold squad chip 1: the selection is saved as squad 1
  const sq = await page.locator(".sq").first().boundingBox();
  await page.mouse.move(sq.x + sq.width / 2, sq.y + sq.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(550);
  await page.mouse.up();
  const squad = await world(() => window.__bd.ctrl.squads.slots[0]);
  if (!squad.includes(sid)) fail(`holding squad chip 1 did not save the Stinger (squad=${JSON.stringify(squad)})`);
  // the chip shows the squad's portrait, in our side's paint, from the next frame
  await page.waitForFunction(() => !!document.querySelector(".sq .sqi:not([hidden])"), null, { timeout: 5000 }).catch(() => {});
  const chip = await page.locator(".sq .sqi").first().getAttribute("src");
  if (!chip?.includes("stinger") || chip.includes("/red/") !== (side === "red")) fail(`squad chip not in ${side}'s paint: ${chip}`);
  // tap open ground: a spot next to the Stinger clear of the HUD, and of our buildings (a tap there opens them)
  const ground = await page.evaluate(({ sx, sy }) => {
    for (const [dx, dy] of [[60, -60], [60, 60], [-60, 60], [-60, -60], [90, 0], [-90, 0]]) {
      const el = document.elementFromPoint(sx + dx, sy + dy);
      if (el && el.tagName === "CANVAS" && window.__bd.scene.pick(sx + dx, sy + dy).kind === "ground") return { x: sx + dx, y: sy + dy };
    }
    return { x: sx + 60, y: sy - 60 };
  }, pos);
  await page.touchscreen.tap(ground.x, ground.y);
  await ff(2);
  const order = await world((id) => window.__bd.world.units.get(id)?.order.type, sid);
  if (order !== "attackMove" && order !== "idle") fail(`ground tap gave order ${order}`);
  if (order !== "attackMove") fail("ground tap did not issue attack-move");
  await shot("selected");
}

// 4. long-press a build button: the info card opens
await page.locator('#chips .chip[data-id="clear"]').tap(); // (the Stinger)
await strip("at:airpad").tap();
const wasp = btn("Wasp");
const box = await wasp.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
await page.waitForTimeout(600);
await page.mouse.up();
if (await page.locator("#card").isHidden()) fail("long-press did not open the info card");
await shot("card");
await page.locator("#card-x").click();

// 5. pause and resume
await page.locator("#btn-menu").tap();
const paused = await world(() => window.__bd.ctrl.paused);
if (!paused || (await page.locator("#pause").isHidden())) fail("pause button did not pause");
await shot("paused");
await page.locator("#p-resume").tap();
if (await world(() => window.__bd.ctrl.paused)) fail("resume did not unpause");

// 6. the AI must be doing something
await ff(600);
// (HQ + its opener factory are free: it must have built something since)
const aiActive = await world(() => [...window.__bd.world.buildings.values()].filter((b) => b.faction !== window.__bd.player).length > 2);
if (!aiActive) fail("AI built nothing in the first minutes");
await shot("late");

// 7. the match so far as a battle record (the end screen's Copy replay JSON): it replays exactly on this sim
{
  const json = await world(() => JSON.stringify(window.__bd.scene.battleRecord()));
  const file = join(tmpdir(), `smoke-record-${process.pid}.json`);
  writeFileSync(file, json);
  // (vite-node itself, not through npx, which may go to the network first)
  const tools = dirname(fileURLToPath(import.meta.url));
  const r = spawnSync(process.execPath, [join(tools, "../node_modules/vite-node/vite-node.mjs"), join(tools, "check-record.ts"), file], { encoding: "utf8" });
  const said = `${r.stdout}${r.stderr}`.trim().split("\n").filter((l) => /RECORD/.test(l)).join(" ");
  if (r.status !== 0 || !/RECORD OK/.test(said)) fail(`the battle record didn't replay: ${said || r.stderr}`);
  else console.log(said);
}

if (errors.length) fail(`console errors: ${JSON.stringify(errors.slice(0, 10))}`);
console.log(process.exitCode ? "SMOKE FAILED" : `SMOKE OK (${w}x${h}, ${side})`);
await browser.close();
server?.close();

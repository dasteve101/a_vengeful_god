import "./style.css";
import type { Decision } from "@avg/shared";
import { LlamaBrain, ScriptedBrain, Scheduler, VIEW_TILES, inventVillagers } from "@avg/brain";
import { connect, loadSettings } from "./brainSettings.ts";
import { SettingsPanel } from "./ui/settings.ts";
import { RitualModal } from "./ui/ritual.ts";
import {
  AIMED_SMITES,
  FAITH,
  DRIVE,
  describeFavourites,
  applyDecision,
  CREATIONS,
  SMITES,
  SMITE_RADIUS,
  damage,
  smite,
  type Smite,
  type Villager,
  TICK_HZ,
  bless,
  create,
  type Creation,
  buildingAtTile,
  generateWorld,
  inBounds,
  livingVillagers,
  stepWorld,
  type World,
  isIndoors,
} from "@avg/sim";
import type { Animal, Vec } from "@avg/shared";
import type { App, Selection, Tool } from "./app.ts";
import { Renderer, graveVisible, type Camera } from "./render/renderer.ts";
import { storeWorld, restoreWorld } from "./storage.ts";
import { el } from "./ui/dom.ts";
import { ForecastStrip, MetricsPanel, StatusBar, Toolbar } from "./ui/hud.ts";
import { InspectPanel } from "./ui/inspect.ts";
import { EventLog, Roster } from "./ui/side.ts";

const canvas = document.getElementById("map") as HTMLCanvasElement;
const params = new URLSearchParams(location.search);

async function initialWorld(): Promise<World> {
  if (!params.has("new") && !params.has("seed")) {
    const saved = await restoreWorld();
    if (saved) return saved;
  }
  return generateWorld(Number(params.get("seed")) || Math.floor(Math.random() * 1e6));
}

const world = await initialWorld();
const renderer = new Renderer(canvas, world);
const cam: Camera = { x: world.center.x, y: world.center.y, zoom: 26 };

// Created after the app (it needs it); the app checks it before then.
let ritual: RitualModal | undefined;
const app: App = {
  world,
  scheduler: new Scheduler(new ScriptedBrain()),
  renderer,
  cam,
  selection: null,
  tool: "inspect",
  // Held until the brain is connected, so scripted minds don't act in the meantime.
  paused: true,
  follow: false,
  brainStatus: "Starting…",
  brainOk: true,
  select(s: Selection) {
    app.selection = s;
    app.follow = false;
    inspect.update(true);
    roster.update();
  },
  setTool(t: Tool) {
    app.tool = t;
    canvas.classList.toggle("tool", t !== "inspect");
    toolbar.update();
  },
  setPaused(p: boolean) {
    if (!p && ritual?.active) return; // The Watcher must answer the ritual first
    app.paused = p;
    pausedBadge.classList.toggle("open", p);
    status.update();
  },
  newWorld(seed: number) {
    const w = generateWorld(seed);
    ritual?.cancel();
    app.world = w;
    app.scheduler.reset();
    renderer.setWorld(w);
    log.reset();
    roster.reset();
    lastSpeechSeq = -1;
    app.select(null);
    app.centerOn(w.center.x, w.center.y);
    banner.classList.remove("open");
    app.setPaused(false);
    void storeWorld(w);
    history.replaceState(null, "", location.pathname);
    void nameVillagers();
  },
  centerOn(x: number, y: number) {
    cam.x = x;
    cam.y = y;
  },
};

// ---------- UI ----------
const status = new StatusBar(app);
const metrics = new MetricsPanel(app);
const forecast = new ForecastStrip(app);
const toolbar = new Toolbar(app);
const inspect = new InspectPanel(app);
const log = new EventLog(app);
const roster = new Roster(app);
const pausedBadge = el("div", { class: "panel", attrs: { id: "paused" }, text: "Paused" });
const banner = el(
  "div",
  { class: "panel", attrs: { id: "banner" } },
  el("h1", { text: "The village is extinct" }),
  el("p", { text: "No one is left to pray to you." }),
  el("button", { text: "Begin a new village", on: { click: () => app.newWorld(Math.floor(Math.random() * 1e6)) } }),
);
const help = el(
  "div",
  { class: "panel", attrs: { id: "help" } },
  el("div", { text: "Drag to pan · scroll to zoom · click to inspect" }),
  el("div", { text: "Space: pause · Esc: close · F: follow selected" }),
  el("div", { text: "1–8: bless and create · Z X C V: smite · click a forecast day to change the weather (drought, storms, blizzards…) · creation tools paint when you drag · arrows/WASD pan" }),
  el("div", { text: "Click a forecast day to change the weather" }),
);
const helpBtn = el("button", { text: "?", title: "Help", on: { click: () => help.classList.toggle("open") } });
const settings = new SettingsPanel(applyBrain);
const settingsBtn = el("button", { text: "⚙", title: "Villager minds (model settings)", on: { click: () => settings.toggle() } });
ritual = new RitualModal(app, (born) => {
  if (born) {
    renderer.effects.push({ kind: "heal", pos: { ...born.pos }, villagerId: born.id, start: performance.now(), dur: 2500 });
    app.select({ kind: "villager", id: born.id });
    app.centerOn(born.pos.x, born.pos.y);
  }
  roster.update();
  log.update();
  void storeWorld(app.world);
});
const namingText = el("div", { text: "The villagers are waking up and wondering how they got here…" });
const naming = el("div", { class: "panel", attrs: { id: "naming" } }, namingText);
status.root.append(settingsBtn, helpBtn);
document.body.append(
  status.root, status.graph.root, metrics.root, forecast.root, forecast.menu, toolbar.root, inspect.root,
  log.root, roster.root, pausedBadge, banner, help, settings.root, naming, ritual!.root,
);

/** The forecast sits in the middle, or further right if the status bar would run into it. */
function placeForecast() {
  const half = forecast.root.offsetWidth / 2;
  const x = Math.max(innerWidth / 2, status.root.getBoundingClientRect().right + 8 + half);
  forecast.root.style.left = forecast.menu.style.left = `${Math.round(x)}px`;
}
const statusSize = new ResizeObserver(placeForecast);
statusSize.observe(status.root);
statusSize.observe(forecast.root);
addEventListener("resize", placeForecast);

/** Connect to the brain chosen in settings; returns a status line. */
async function applyBrain(): Promise<string> {
  const conn = await connect(loadSettings());
  // A model that takes images also sees the tiles around the villager (used only if it can).
  if (conn.brain instanceof LlamaBrain && conn.brain.vision) {
    conn.brain.view = (name) => {
      const v = app.world.villagers.find((x) => x.alive && x.name === name);
      return v ? renderer.renderView(v, VIEW_TILES) : undefined;
    };
  }
  app.scheduler.brain = conn.brain;
  app.brainStatus = conn.status;
  app.brainOk = conn.ok;
  app.llamaUrl = conn.llama?.url;
  settings.setStatus(conn.status);
  metrics.update();
  if (!conn.ok) settings.toggle(true);
  await nameVillagers();
  return conn.status;
}

/** Let the model invent names and personalities for a fresh village's founders. */
async function nameVillagers() {
  const w = app.world;
  if (!app.llamaUrl || w.named || w.tick > TICK_HZ * 5) return;
  const wasPaused = app.paused;
  app.setPaused(true);
  naming.classList.add("open");
  try {
    const ids = await inventVillagers(app.llamaUrl, w.villagers.map((v) => `${v.preference} Faith: ${FAITH[v.faith].label.toLowerCase()}.${v.favourites?.length ? ` ${describeFavourites(v.favourites)}.` : ""}${v.drive ? ` Drive: ${DRIVE[v.drive].label.toLowerCase()} (${DRIVE[v.drive].describe.split(": ")[1]}).` : ""}`));
    if (app.world !== w) return;
    w.villagers.forEach((v, i) => {
      v.name = ids[i]!.name;
      v.personality = ids[i]!.personality;
    });
    w.named = true;
    roster.update();
  } catch (e) {
    console.warn("Could not invent villagers; keeping the default names.", e);
  }
  try {
    if (app.world === w) await firstDecisions(w);
  } finally {
    naming.classList.remove("open");
    namingText.textContent = "The villagers are waking up and wondering how they got here…";
    if (app.world === w) app.setPaused(wasPaused);
  }
}

/**
 * Before the first day starts, every villager makes their first decision (with time stopped),
 * so the model is warmed up and nobody stands idle through the morning.
 */
async function firstDecisions(w: World) {
  namingText.textContent = "The villagers are getting their bearings…";
  const deadline = performance.now() + 120_000;
  while (app.world === w && performance.now() < deadline) {
    const living = livingVillagers(w);
    // Done when nobody is waiting on the model and everyone has either something to do or nothing left to ask.
    if (app.scheduler.metrics().inFlight === 0 && living.every((v) => v.task || !v.wantsDecision)) return;
    // Time is stopped: a short wait after a failed action would never pass, so let them choose again now.
    for (const v of living) if (!v.task && v.wantsDecision) v.decisionNotBefore = Math.min(v.decisionNotBefore, w.tick);
    app.scheduler.pump(w);
    await new Promise((r) => setTimeout(r, 200));
  }
}
toolbar.update();

// ---------- Input ----------
function resize() {
  const dpr = devicePixelRatio || 1;
  canvas.width = Math.round(innerWidth * dpr);
  canvas.height = Math.round(innerHeight * dpr);
}
addEventListener("resize", resize);
resize();

let down: { x: number; y: number; moved: boolean } | null = null;
let hover: Vec | undefined;
canvas.addEventListener("pointerdown", (e) => {
  down = { x: e.clientX, y: e.clientY, moved: false };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener("pointermove", (e) => {
  hover = renderer.screenToWorld(cam, e.clientX, e.clientY);
  if (!down) return;
  const dx = e.clientX - down.x, dy = e.clientY - down.y;
  if (!down.moved && Math.hypot(dx, dy) < 4) return;
  down.moved = true;
  app.follow = false;
  if (isCreation(app.tool)) {
    paint(renderer.screenToWorld(cam, e.clientX, e.clientY), app.tool);
  } else {
    cam.x -= dx / cam.zoom;
    cam.y -= dy / cam.zoom;
  }
  down.x = e.clientX;
  down.y = e.clientY;
});
canvas.addEventListener("pointerup", (e) => {
  if (down && !down.moved) click(renderer.screenToWorld(cam, e.clientX, e.clientY));
  down = null;
});
canvas.addEventListener("pointerleave", () => (hover = undefined));
canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const before = renderer.screenToWorld(cam, e.clientX, e.clientY);
    cam.zoom = Math.max(4, Math.min(80, cam.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    const after = renderer.screenToWorld(cam, e.clientX, e.clientY);
    cam.x += before.x - after.x;
    cam.y += before.y - after.y;
  },
  { passive: false },
);
addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).closest("textarea, input")) return;
  if (e.key === " ") {
    e.preventDefault();
    app.setPaused(!app.paused);
  } else if (e.key === "Escape") {
    if (app.tool !== "inspect") app.setTool("inspect");
    else app.select(null);
    forecast.close();
  } else if (PAN_KEYS[e.key]) {
    e.preventDefault();
    const [dx, dy] = PAN_KEYS[e.key]!;
    app.follow = false;
    cam.x += (dx * 120) / cam.zoom;
    cam.y += (dy * 120) / cam.zoom;
  } else if (e.key === "f" || e.key === "F") {
    app.follow = app.selection?.kind === "villager" ? !app.follow : false;
  }
});

const PAN_KEYS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  a: [-1, 0], d: [1, 0], w: [0, -1], s: [0, 1],
};

const isCreation = (t: Tool): t is Creation => (CREATIONS as readonly string[]).includes(t);
const isSmite = (t: Tool): t is Smite => (SMITES as readonly string[]).includes(t);
const hurtFn = (v: Villager, n: number, cause: string) => damage(app.world, v, n, cause);

function doSmite(p: Vec, kind: Smite) {
  const w = app.world;
  const now = performance.now();
  if (!(AIMED_SMITES as readonly string[]).includes(kind)) {
    // Drought and famine fall on the whole village; the tool goes back to inspect after.
    if (smite(w, kind, w.center, hurtFn)) renderer.effects.push({ kind, pos: { ...w.center }, start: now, dur: 2500 });
    app.setTool("inspect");
    return;
  }
  // Lightning snaps to the nearest villager (or failing that, animal) near the cursor.
  let at = p;
  if (kind === "lightning") {
    const t = lightningTarget(p);
    if (t) at = t;
  }
  if (kind === "meteor") {
    // The sim is hit when the falling star lands.
    renderer.effects.push({ kind, pos: { ...at }, start: now, dur: 1600 });
    setTimeout(() => {
      if (app.world === w) showDamage(() => smite(w, "meteor", at, hurtFn));
      renderer.updateTerrain();
    }, 420);
    return;
  }
  if (showDamage(() => smite(w, kind, at, hurtFn))) renderer.effects.push({ kind, pos: { ...at }, start: now, dur: kind === "lightning" ? 700 : 900 });
  renderer.updateTerrain();
}

const SNAP = 2;
function lightningTarget(p: Vec): Vec | undefined {
  const w = app.world;
  let best: Vec | undefined, bestD = SNAP;
  for (const v of w.villagers) {
    if (!v.alive || isIndoors(v)) continue; // indoors: hidden
    const d = Math.hypot(v.pos.x - p.x, v.pos.y - (p.y + 0.1));
    if (d < bestD) (bestD = d), (best = v.pos);
  }
  if (best) return { ...best };
  for (const a of w.animals) {
    const d = Math.hypot(a.pos.x - p.x, a.pos.y - p.y);
    if (d < bestD) (bestD = d), (best = a.pos);
  }
  return best && { ...best };
}

/** Run a smite and float the damage it did over each villager hurt. */
function showDamage<T>(f: () => T): T {
  const w = app.world;
  const before = new Map(w.villagers.filter((v) => v.alive).map((v) => [v.id, v.health]));
  const r = f();
  const now = performance.now();
  for (const v of w.villagers) {
    const h = before.get(v.id);
    if (h === undefined) continue;
    if (!v.alive) renderer.effects.push({ kind: "damage", text: "dead", pos: { ...v.pos }, villagerId: v.id, start: now, dur: 2200 });
    else if (h - v.health >= 1) renderer.effects.push({ kind: "damage", text: `−${Math.round(h - v.health)}`, pos: { ...v.pos }, villagerId: v.id, start: now, dur: 1800 });
  }
  return r;
}

function paint(p: Vec, kind: Creation) {
  if (create(app.world, Math.floor(p.x), Math.floor(p.y), kind)) renderer.updateTerrain();
}

function pickAnimal(p: Vec) {
  let best: Animal | undefined, bd = 0.9;
  for (const a of app.world.animals) {
    const d = Math.hypot(a.pos.x - p.x, a.pos.y - p.y);
    if (d < bd) {
      bd = d;
      best = a;
    }
  }
  return best;
}

function pickVillager(p: Vec) {
  let best: (typeof app.world.villagers)[number] | undefined;
  let bestD = 0.8;
  for (const v of app.world.villagers) {
    if (v.alive && isIndoors(v)) continue; // indoors
    if (!v.alive && !graveVisible(v, app.world.tick)) continue;
    const d = Math.hypot(v.pos.x - p.x, v.pos.y - (p.y + 0.1)) - (v.alive ? 0.2 : 0);
    if (d < bestD) {
      bestD = d;
      best = v;
    }
  }
  return best;
}

function click(p: Vec) {
  const w = app.world;
  if (isCreation(app.tool)) return paint(p, app.tool);
  if (isSmite(app.tool)) return doSmite(p, app.tool);
  const v = pickVillager(p);
  if (app.tool !== "inspect") {
    if (v && v.alive) {
      bless(w, v, app.tool);
      renderer.effects.push({ kind: app.tool, pos: { ...v.pos }, villagerId: v.id, start: performance.now(), dur: 1500 });
      app.select({ kind: "villager", id: v.id });
    }
    return;
  }
  if (v) return app.select({ kind: "villager", id: v.id });
  const an = pickAnimal(p);
  if (an) return app.select({ kind: "animal", id: an.id });
  const tx = Math.floor(p.x), ty = Math.floor(p.y);
  if (!inBounds(w, tx, ty)) return app.select(null);
  const b = buildingAtTile(w, tx, ty);
  app.select(b ? { kind: "building", id: b.id } : { kind: "tile", x: tx, y: ty });
}

// ---------- Loop ----------
let lastSpeechSeq = -1;
function collectSpeech() {
  for (const e of app.world.events) {
    if (e.seq <= lastSpeechSeq) continue;
    lastSpeechSeq = e.seq;
    if (e.kind !== "speech" || e.villagerId === undefined) continue;
    const v = app.world.villagers.find((x) => x.id === e.villagerId);
    if (!v) continue;
    renderer.bubbles = renderer.bubbles.filter((b) => b.villagerId !== v.id);
    renderer.bubbles.push({ villagerId: v.id, text: e.text, color: v.color, until: performance.now() + 4000 + 50 * e.text.length });
  }
}

/** Debug: ?speed=N runs the world N times faster. */
const speed = Math.max(0.1, Math.min(50, Number(params.get("speed")) || 1));
let acc = 0, last = performance.now(), saveAcc = 0;
/** Bring the village up to the present. Called for every frame drawn, and by a worker's clock when no frames are (window hidden or covered). */
function advance() {
  const now = performance.now();
  const dt = Math.min(1000, now - last);
  last = now;
  const w = app.world;
  if (!app.paused) {
    acc += dt * speed;
    while (acc >= 1000 / TICK_HZ) {
      if (w.ritual) {
        acc = 0;
        break;
      }
      acc -= 1000 / TICK_HZ;
      app.scheduler.pump(w);
      stepWorld(w);
    }
    collectSpeech();
    if (livingVillagers(w).length === 0 && !banner.classList.contains("open")) {
      banner.classList.add("open");
      app.setPaused(true);
    }
  }
  // A ritual has begun (or was under way when the game was saved): the Watcher must hear it.
  if (w.ritual && ritual && !ritual.active && w.named !== false && !naming.classList.contains("open")) ritual.start(w);
  saveAcc += dt;
  if (saveAcc >= 10000) {
    saveAcc = 0;
    void storeWorld(w);
  }
}

let lastUi = 0;
function frame(now: number) {
  advance();
  const w = app.world;
  if (app.follow && app.selection?.kind === "villager") {
    const id = app.selection.id;
    const v = w.villagers.find((x) => x.id === id);
    if (v) {
      cam.x += (v.pos.x - cam.x) * 0.15;
      cam.y += (v.pos.y - cam.y) * 0.15;
    }
  }
  if (now - lastUi >= 250) {
    lastUi = now;
    renderer.updateTerrain();
    status.update();
    metrics.update();
    forecast.update();
    roster.update();
    inspect.update();
    log.update();
  }
  renderer.draw(cam, now, app.selection?.kind === "villager" ? app.selection.id : undefined, hover, isSmite(app.tool) ? SMITE_RADIUS[app.tool] : 0);
  requestAnimationFrame(frame);
}

addEventListener("pagehide", () => void storeWorld(app.world));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) void storeWorld(app.world);
});

status.update();
forecast.update();
void applyBrain().then(() => app.setPaused(false));
metrics.update();
roster.update();
log.update();
renderer.draw(cam, performance.now(), undefined, undefined);
requestAnimationFrame(frame);
new Worker(new URL("./ticker.ts", import.meta.url), { type: "module" }).onmessage = advance;

// Exposed for debugging and automated browser tests.
(globalThis as unknown as { avg: App }).avg = app;
// Debug: make a villager act (e.g. avgAct(v, { type: "attend_ritual" })).
(globalThis as unknown as { avgAct: unknown }).avgAct = (v: Villager, action: Decision["action"]) => applyDecision(app.world, v, { thought: "", action });

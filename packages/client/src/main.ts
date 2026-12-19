import "./style.css";
import { ScriptedBrain, Scheduler } from "@avg/brain";
import {
  TICK_HZ,
  bless,
  buildingAtTile,
  generateWorld,
  inBounds,
  livingVillagers,
  stepWorld,
  type World,
} from "@avg/sim";
import type { Vec } from "@avg/shared";
import type { App, Selection, Tool } from "./app.ts";
import { Renderer, type Camera } from "./render/renderer.ts";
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

const app: App = {
  world,
  scheduler: new Scheduler(new ScriptedBrain()),
  renderer,
  cam,
  selection: null,
  tool: "inspect",
  paused: false,
  follow: false,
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
    app.paused = p;
    pausedBadge.classList.toggle("open", p);
    status.update();
  },
  newWorld(seed: number) {
    const w = generateWorld(seed);
    app.world = w;
    app.scheduler.reset();
    renderer.setWorld(w);
    log.reset();
    lastSpeechSeq = -1;
    app.select(null);
    app.centerOn(w.center.x, w.center.y);
    banner.classList.remove("open");
    app.setPaused(false);
    void storeWorld(w);
    history.replaceState(null, "", location.pathname);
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
  el("div", { text: "1–5: tools · click a forecast day to change the weather" }),
);
const helpBtn = el("button", { text: "?", title: "Help", on: { click: () => help.classList.toggle("open") } });
status.root.append(helpBtn);
document.body.append(
  status.root, metrics.root, forecast.root, forecast.menu, toolbar.root, inspect.root,
  log.root, roster.root, pausedBadge, banner, help,
);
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
  cam.x -= dx / cam.zoom;
  cam.y -= dy / cam.zoom;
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
  } else if (e.key === "f" || e.key === "F") {
    app.follow = app.selection?.kind === "villager" ? !app.follow : false;
  }
});

function pickVillager(p: Vec) {
  let best: (typeof app.world.villagers)[number] | undefined;
  let bestD = 0.8;
  for (const v of app.world.villagers) {
    if (v.alive && v.asleep && v.bedId !== undefined) continue; // indoors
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
let acc = 0, last = performance.now(), uiAcc = 0, saveAcc = 0;
function frame(now: number) {
  const dt = Math.min(1000, now - last);
  last = now;
  const w = app.world;
  if (!app.paused) {
    acc += dt * speed;
    while (acc >= 1000 / TICK_HZ) {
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
  if (app.follow && app.selection?.kind === "villager") {
    const id = app.selection.id;
    const v = w.villagers.find((x) => x.id === id);
    if (v) {
      cam.x += (v.pos.x - cam.x) * 0.15;
      cam.y += (v.pos.y - cam.y) * 0.15;
    }
  }
  uiAcc += dt;
  if (uiAcc >= 250) {
    uiAcc = 0;
    renderer.updateTerrain();
    status.update();
    metrics.update();
    forecast.update();
    roster.update();
    inspect.update();
    log.update();
  }
  saveAcc += dt;
  if (saveAcc >= 10000) {
    saveAcc = 0;
    void storeWorld(w);
  }
  renderer.draw(cam, now, app.selection?.kind === "villager" ? app.selection.id : undefined, hover);
  requestAnimationFrame(frame);
}

addEventListener("pagehide", () => void storeWorld(app.world));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) void storeWorld(app.world);
});

status.update();
forecast.update();
metrics.update();
roster.update();
log.update();
renderer.draw(cam, performance.now(), undefined, undefined);
requestAnimationFrame(frame);

// Exposed for debugging and automated browser tests.
(globalThis as unknown as { avg: App }).avg = app;

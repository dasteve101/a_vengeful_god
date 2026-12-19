// Early preview: runs the sim in the browser with scripted villagers and draws it on a canvas.
// The full client (PixiJS, panels, god tools, model brains) replaces this in step 3.
import {
  TICK_HZ,
  applyDecision,
  clock,
  dayNumber,
  featureAt,
  generateWorld,
  isNight,
  livingVillagers,
  scriptedDecide,
  stepWorld,
  takeObservation,
  terrainAt,
  villageSummary,
  wantingDecision,
  type World,
} from "@avg/sim";

const canvas = document.getElementById("map") as HTMLCanvasElement;
const hud = document.getElementById("hud") as HTMLDivElement;
const ctx = canvas.getContext("2d")!;

const seed = Number(new URLSearchParams(location.search).get("seed") ?? 42);
const world: World = generateWorld(seed);

// ---------- Camera ----------
let zoom = 8;
let camX = world.center.x, camY = world.center.y;
function resize() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  canvas.style.width = `${innerWidth}px`;
  canvas.style.height = `${innerHeight}px`;
}
addEventListener("resize", resize);
resize();
let drag: { x: number; y: number } | null = null;
canvas.addEventListener("pointerdown", (e) => (drag = { x: e.clientX, y: e.clientY }));
addEventListener("pointerup", () => (drag = null));
addEventListener("pointermove", (e) => {
  if (!drag) return;
  camX -= (e.clientX - drag.x) * devicePixelRatio / zoom;
  camY -= (e.clientY - drag.y) * devicePixelRatio / zoom;
  drag = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  zoom = Math.max(2, Math.min(40, zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
}, { passive: false });

// ---------- Terrain layer (1 px per tile, scaled up) ----------
const terrainCanvas = document.createElement("canvas");
terrainCanvas.width = world.width;
terrainCanvas.height = world.height;
const tctx = terrainCanvas.getContext("2d")!;
const COLORS: Record<string, [number, number, number]> = {
  grass: [86, 130, 62], water: [52, 92, 150], dirt: [120, 92, 60], sand: [196, 180, 120],
  tree: [34, 78, 38], sapling: [96, 150, 70], rock: [128, 128, 132], bush: [150, 60, 90],
};
function drawTerrain() {
  const img = tctx.createImageData(world.width, world.height);
  for (let y = 0; y < world.height; y++) {
    for (let x = 0; x < world.width; x++) {
      const f = featureAt(world, x, y);
      const c = COLORS[f !== "none" ? f : terrainAt(world, x, y)] ?? [255, 0, 255];
      const i = (y * world.width + x) * 4;
      img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255;
    }
  }
  tctx.putImageData(img, 0, 0);
}

const BUILDING_COLORS: Record<string, string> = {
  house: "#b5651d", log_pile: "#8b5a2b", stone_pile: "#9a9a9a", granary: "#d4a017",
  farm: "#a0782a", well: "#4a7fb5", palisade: "#6b4423", shrine: "#f0e68c", temple: "#fff8dc",
};

function render() {
  const W = canvas.width, H = canvas.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#111";
  ctx.fillRect(0, 0, W, H);
  ctx.setTransform(zoom, 0, 0, zoom, W / 2 - camX * zoom, H / 2 - camY * zoom);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(terrainCanvas, 0, 0);

  for (const b of world.buildings.values()) {
    ctx.globalAlpha = b.complete ? 1 : 0.45;
    ctx.fillStyle = BUILDING_COLORS[b.type] ?? "#f0f";
    ctx.fillRect(b.pos.x + 0.05, b.pos.y + 0.05, b.w - 0.1, b.h - 0.1);
    ctx.globalAlpha = 1;
  }

  for (const v of livingVillagers(world)) {
    if (v.asleep && v.bedId !== undefined) continue; // inside a house
    ctx.fillStyle = v.color;
    ctx.beginPath();
    ctx.arc(v.pos.x, v.pos.y, 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 0.08;
    ctx.strokeStyle = "#000";
    ctx.stroke();
    ctx.font = "0.7px system-ui";
    ctx.textAlign = "center";
    ctx.fillText(v.asleep ? `${v.name} z` : v.name, v.pos.x, v.pos.y - 0.6);
  }

  // Night tint.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (isNight(world)) {
    ctx.fillStyle = "rgba(10, 20, 60, 0.45)";
    ctx.fillRect(0, 0, W, H);
  }
}

function updateHud() {
  const s = villageSummary(world);
  hud.textContent =
    `Day ${dayNumber(world)} ${clock(world)} · ${world.weather.current} · pop ${s.population} · ` +
    `beds ${s.beds} · food ${s.foodDays} days · piety ${s.avgPiety}`;
}

// ---------- Loop: fixed 10 Hz sim, render every frame ----------
let acc = 0, last = performance.now(), terrainTick = -1;
function frame(now: number) {
  acc += Math.min(1000, now - last);
  last = now;
  while (acc >= 1000 / TICK_HZ) {
    acc -= 1000 / TICK_HZ;
    for (const v of wantingDecision(world)) applyDecision(world, v, scriptedDecide(takeObservation(world, v), v.role));
    stepWorld(world);
  }
  if (world.tick - terrainTick >= TICK_HZ) {
    drawTerrain();
    updateHud();
    terrainTick = world.tick;
  }
  render();
  requestAnimationFrame(frame);
}
drawTerrain();
updateHud();
render();
requestAnimationFrame(frame);

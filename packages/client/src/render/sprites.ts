// Procedurally drawn tiles and buildings, rendered once into offscreen canvases.
import type { Building, BuildingType } from "@avg/shared";

export const T = 16; // pixels per tile in sprite space

type Ctx = CanvasRenderingContext2D;

function canvas(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!];
}

/** Small deterministic hash for per-tile variation. */
export function hash2(x: number, y: number, s = 0): number {
  let h = (x * 374761393 + y * 668265263 + s * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ---------- Tiles ----------

export function drawGround(c: Ctx, px: number, py: number, terrain: string, x: number, y: number) {
  const r = (k: number) => hash2(x, y, k);
  switch (terrain) {
    case "water": {
      c.fillStyle = "#3b6ea5";
      c.fillRect(px, py, T, T);
      c.fillStyle = "#5a8cc2";
      for (let i = 0; i < 2; i++) c.fillRect(px + Math.floor(r(i) * 10), py + 3 + i * 7 + Math.floor(r(i + 5) * 3), 5, 1);
      return;
    }
    case "sand":
      c.fillStyle = "#d8c690";
      c.fillRect(px, py, T, T);
      c.fillStyle = "#c4b07a";
      for (let i = 0; i < 4; i++) c.fillRect(px + Math.floor(r(i) * 15), py + Math.floor(r(i + 9) * 15), 1, 1);
      return;
    case "dirt":
      c.fillStyle = "#7a5a3a";
      c.fillRect(px, py, T, T);
      c.fillStyle = "#664a2e";
      for (let i = 0; i < 4; i++) c.fillRect(px, py + 2 + i * 4, T, 1);
      return;
    case "ash":
      c.fillStyle = "#3d3a35";
      c.fillRect(px, py, T, T);
      c.fillStyle = "#57524a";
      for (let i = 0; i < 6; i++) c.fillRect(px + Math.floor(r(i) * 15), py + Math.floor(r(i + 9) * 15), 1, 1);
      c.fillStyle = "rgba(80,120,60,0.35)";
      for (let i = 0; i < 2; i++) c.fillRect(px + Math.floor(r(i + 20) * 15), py + Math.floor(r(i + 30) * 14), 1, 2);
      return;
    default: {
      const g = 118 + Math.floor(r(1) * 14);
      c.fillStyle = `rgb(${72 + Math.floor(r(2) * 10)},${g},${58})`;
      c.fillRect(px, py, T, T);
      c.fillStyle = "rgba(40,90,40,0.5)";
      for (let i = 0; i < 3; i++) c.fillRect(px + Math.floor(r(i + 3) * 15), py + Math.floor(r(i + 7) * 14), 1, 2);
    }
  }
}

export function drawFeature(c: Ctx, px: number, py: number, feature: string, amount: number, x: number, y: number) {
  const r = (k: number) => hash2(x, y, k + 20);
  const cx = px + T / 2 + (r(0) - 0.5) * 2, cy = py + T / 2 + (r(1) - 0.5) * 2;
  switch (feature) {
    case "tree": {
      c.fillStyle = "rgba(0,0,0,0.25)";
      c.beginPath();
      c.ellipse(cx + 2, cy + 3, 7, 5, 0, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#5a3d22";
      c.fillRect(cx - 1, cy + 1, 2, 5);
      c.fillStyle = r(2) < 0.5 ? "#2e6b34" : "#2a6230";
      c.beginPath();
      c.arc(cx, cy - 1, 6.5, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#3d8a44";
      c.beginPath();
      c.arc(cx - 2, cy - 3, 3.2, 0, Math.PI * 2);
      c.fill();
      return;
    }
    case "sapling":
      c.fillStyle = "#4f9a4a";
      c.beginPath();
      c.arc(cx, cy, 2.5, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#6cbf5f";
      c.fillRect(cx - 0.5, cy - 2, 1, 2);
      return;
    case "rock": {
      c.fillStyle = "rgba(0,0,0,0.25)";
      c.beginPath();
      c.ellipse(cx + 1, cy + 3, 7, 4, 0, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#8d8d92";
      c.beginPath();
      c.moveTo(cx - 7, cy + 3);
      c.lineTo(cx - 5, cy - 4);
      c.lineTo(cx + 1, cy - 6);
      c.lineTo(cx + 6, cy - 2);
      c.lineTo(cx + 7, cy + 4);
      c.closePath();
      c.fill();
      c.fillStyle = "#aeaeb4";
      c.beginPath();
      c.moveTo(cx - 4, cy - 3);
      c.lineTo(cx + 1, cy - 5);
      c.lineTo(cx + 3, cy - 1);
      c.lineTo(cx - 2, cy);
      c.closePath();
      c.fill();
      return;
    }
    case "bush": {
      c.fillStyle = "#3f7d3a";
      c.beginPath();
      c.arc(cx - 2, cy, 4, 0, Math.PI * 2);
      c.arc(cx + 2, cy + 1, 4, 0, Math.PI * 2);
      c.arc(cx, cy - 2, 4, 0, Math.PI * 2);
      c.fill();
      if (amount > 0) {
        c.fillStyle = "#c2304f";
        for (let i = 0; i < Math.min(6, amount); i++) {
          c.fillRect(Math.round(cx - 4 + r(i + 3) * 8), Math.round(cy - 4 + r(i + 11) * 8), 2, 2);
        }
      }
      return;
    }
  }
}

// ---------- Buildings ----------

const cache = new Map<string, HTMLCanvasElement>();

function cached(key: string, w: number, h: number, draw: (c: Ctx, W: number, H: number) => void) {
  let c = cache.get(key);
  if (!c) {
    const [cv, ctx] = canvas(w * T, h * T);
    draw(ctx, w * T, h * T);
    cache.set(key, cv);
    c = cv;
  }
  return c;
}

function roof(c: Ctx, W: number, H: number, colA: string, colB: string) {
  c.fillStyle = "rgba(0,0,0,0.3)";
  c.fillRect(3, 4, W - 4, H - 4);
  c.fillStyle = colA;
  c.fillRect(1, 1, W - 4, H / 2 - 1);
  c.fillStyle = colB;
  c.fillRect(1, H / 2, W - 4, H / 2 - 3);
  c.fillStyle = "rgba(0,0,0,0.25)";
  for (let y = 4; y < H - 3; y += 4) c.fillRect(1, y, W - 4, 1);
  c.fillStyle = "#3a2a1a";
  c.fillRect(1, H / 2 - 1, W - 4, 2);
}

const DRAW: Record<BuildingType, (c: Ctx, W: number, H: number, b?: Building) => void> = {
  house: (c, W, H) => roof(c, W, H, "#a5532e", "#8c4424"),
  granary: (c, W, H) => {
    roof(c, W, H, "#c9a23a", "#b08a2c");
    c.fillStyle = "#6b4a22";
    c.fillRect(W / 2 - 3, H - 7, 6, 4);
  },
  temple: (c, W, H) => drawTemple(c, W, H, true),
  witch_hut: (c, W, H) => {
    // Dark, mossy thatch with a crooked chimney puffing green smoke.
    roof(c, W, H, "#4a3d5c", "#3b3049");
    c.fillStyle = "rgba(96, 140, 70, 0.55)";
    for (const [x, y] of [[4, 5], [W - 10, 9], [7, H - 9], [W - 8, H - 8]] as const) c.fillRect(x, y, 3, 2);
    c.fillStyle = "#2a2230";
    c.fillRect(W - 10, 2, 4, 6);
    c.fillStyle = "rgba(120, 230, 120, 0.45)";
    c.beginPath();
    c.arc(W - 7, 1.5, 2.5, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#9cff8a";
    c.fillRect(W / 2 - 2, H - 7, 4, 3);
  },
  shrine: (c, W, H) => drawShrine(c, W, H, true),
  log_pile: (c) => {
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3 - i; j++) {
        const x = 4 + j * 4 + i * 2, y = 11 - i * 4;
        c.fillStyle = "#6b4526";
        c.beginPath();
        c.arc(x, y, 2.3, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = "#c89b62";
        c.beginPath();
        c.arc(x, y, 1.2, 0, Math.PI * 2);
        c.fill();
      }
    }
  },
  stone_pile: (c) => {
    const stones = [[4, 11], [9, 12], [13, 10], [6, 7], [11, 6], [8, 3]];
    for (const [x, y] of stones) {
      c.fillStyle = "#7f7f86";
      c.beginPath();
      c.arc(x!, y!, 2.6, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#a9a9b0";
      c.fillRect(x! - 1, y! - 2, 2, 1);
    }
  },
  farm: () => {},
  well: (c) => {
    c.fillStyle = "#8a8a90";
    c.beginPath();
    c.arc(8, 8, 7, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#2d5b8c";
    c.beginPath();
    c.arc(8, 8, 4, 0, Math.PI * 2);
    c.fill();
  },
  palisade: (c) => {
    c.fillStyle = "#6b4526";
    for (let x = 1; x < 16; x += 4) c.fillRect(x, 2, 3, 13);
    c.fillStyle = "#8b6136";
    for (let x = 1; x < 16; x += 4) c.fillRect(x, 2, 3, 2);
  },
};

function drawFarm(c: Ctx, W: number, H: number, stage: string, progress: number) {
  c.fillStyle = "#6e5033";
  c.fillRect(0, 0, W, H);
  c.fillStyle = "#5d4229";
  for (let y = 3; y < H; y += 5) c.fillRect(0, y, W, 2);
  if (stage === "empty") return;
  const ripe = stage === "ripe";
  const h = ripe ? 4 : 1 + Math.floor(progress * 3);
  c.fillStyle = ripe ? "#e0b83c" : progress > 0.6 ? "#8fb33c" : "#5f9a3a";
  for (let y = 2; y < H; y += 5) for (let x = 1; x < W; x += 3) c.fillRect(x, y - h + 2, 2, h);
}

/** A shrine: lit (gold flame, warm stone) when it can hold a ritual today, cold and dark when used. */
function drawShrine(c: Ctx, W: number, H: number, lit: boolean) {
  c.fillStyle = lit ? "#a89f86" : "#77736a";
  c.fillRect(2, 2, W - 4, H - 4);
  c.fillStyle = lit ? "#d6c99f" : "#8f8b80";
  c.fillRect(6, 6, W - 12, H - 12);
  c.fillStyle = lit ? "#6e6757" : "#4f4b44";
  c.fillRect(W / 2 - 3, H / 2 - 6, 6, 9);
  if (lit) {
    c.fillStyle = "rgba(255, 215, 94, 0.35)";
    c.beginPath();
    c.arc(W / 2, H / 2 - 7, 4.5, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#ffd75e";
    c.beginPath();
    c.arc(W / 2, H / 2 - 7, 2.5, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#fff4c2";
    c.fillRect(W / 2 - 0.5, H / 2 - 8, 1, 1.5);
  } else {
    // A cold, smoked-out wick.
    c.fillStyle = "#2e2b27";
    c.fillRect(W / 2 - 1, H / 2 - 8, 2, 2);
  }
}

function drawTemple(c: Ctx, W: number, H: number, lit: boolean) {
  c.fillStyle = lit ? "#cfc6b0" : "#8f8a7e";
  c.fillRect(1, 1, W - 2, H - 2);
  c.fillStyle = lit ? "#e8e0c8" : "#a6a093";
  c.fillRect(5, 5, W - 10, H - 10);
  c.fillStyle = lit ? "#f5d76e" : "#5a564e";
  c.beginPath();
  c.arc(W / 2, H / 2, 5, 0, Math.PI * 2);
  c.fill();
}

/** Sprite for a building in its current state. `lit`: a shrine that can hold a ritual today. */
export function buildingSprite(b: Building, lit = true): HTMLCanvasElement {
  if ((b.type === "shrine" || b.type === "temple") && !lit) {
    return cached(`${b.type}:dark`, b.w, b.h, (c, W, H) => (b.type === "shrine" ? drawShrine : drawTemple)(c, W, H, false));
  }
  if (b.type === "farm") {
    const stage = b.crop?.stage ?? "empty";
    const p = b.crop?.stage === "growing" ? Math.floor(b.crop.progress * 4) / 4 : 0;
    return cached(`farm:${stage}:${p}`, b.w, b.h, (c, W, H) => drawFarm(c, W, H, stage, p));
  }
  return cached(b.type, b.w, b.h, (c, W, H) => DRAW[b.type](c, W, H, b));
}

import type { Animal, Vec } from "@avg/shared";
import { BUILDINGS, CONFIG, TICK_HZ, amountAt, featureAt, isIndoors, minuteOfDay, shrineAvailable, terrainAt, type Villager, type World } from "@avg/sim";
import { T, buildingSprite, drawFeature, drawGround } from "./sprites.ts";

/** How long a gravestone stays after a death (real seconds at normal speed). */
export const GRAVE_SECONDS = 30;
export const graveVisible = (v: Villager, tick: number) => !v.alive && tick - (v.diedTick ?? -1e9) < GRAVE_SECONDS * TICK_HZ;

export interface Camera {
  /** Centre of view, in tiles. */
  x: number;
  y: number;
  /** CSS pixels per tile. */
  zoom: number;
}

export interface Bubble {
  villagerId: number;
  text: string;
  color: string;
  until: number;
}

export interface Effect {
  kind: "nourish" | "warmth" | "rest" | "heal" | "lightning" | "fire" | "meteor" | "drought" | "famine" | "damage";
  pos: Vec;
  /** For "damage": the number shown. */
  text?: string;
  villagerId?: number;
  start: number;
  dur: number;
}

const EFFECT_COLOR: Record<string, string> = {
  nourish: "255, 210, 90",
  warmth: "255, 140, 60",
  rest: "140, 180, 255",
  heal: "140, 255, 160",
  fire: "255, 110, 30",
};
const METEOR_FALL = 420 / 1600;

/** A new signpost springs up large, stays so for a moment to be noticed, then settles to its usual size (ms). */
const SIGN = { rise: 450, hold: 3000, settle: 3600, big: 1.7 };
/** How large a signpost is drawn, `age` ms after its place was named. */
export function signScale(age: number): number {
  if (age >= SIGN.settle) return 1;
  if (age >= SIGN.hold) return SIGN.big + ((1 - SIGN.big) * (age - SIGN.hold)) / (SIGN.settle - SIGN.hold);
  const t = Math.min(1, Math.max(0, age / SIGN.rise)) - 1;
  return SIGN.big * (1 + 2.7 * t ** 3 + 1.7 * t ** 2); // overshoots a little, then lands
}

/** How dark the night is, 0..1, with dusk 19–21 and dawn 5–7. */
export function darkness(minute: number): number {
  const h = minute / 60;
  if (h >= 21 || h < 5) return 1;
  if (h >= 19) return (h - 19) / 2;
  if (h < 7) return 1 - (h - 5) / 2;
  return 0;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private terrain: HTMLCanvasElement;
  private tctx: CanvasRenderingContext2D;
  /** Per-tile signature of what was drawn, to redraw only changed tiles. */
  private drawnSig: Int16Array;
  private rain: { x: number; y: number; s: number }[] = [];
  bubbles: Bubble[] = [];
  effects: Effect[] = [];
  /** When each named place's signpost went up (by performance.now()). */
  private signs = new Map<string, number>();

  private canvas: HTMLCanvasElement;
  private world: World;
  /** While drawing a villager's view: its size, in place of the on-screen canvas's. */
  private viewSize?: number;
  private viewCanvas?: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement, world: World) {
    this.canvas = canvas;
    this.world = world;
    this.ctx = canvas.getContext("2d")!;
    this.terrain = document.createElement("canvas");
    this.terrain.width = world.width * T;
    this.terrain.height = world.height * T;
    this.tctx = this.terrain.getContext("2d")!;
    this.drawnSig = new Int16Array(world.width * world.height).fill(-1);
    this.oldSigns();
    this.updateTerrain();
  }

  setWorld(w: World) {
    this.world = w;
    this.drawnSig.fill(-1);
    this.bubbles = [];
    this.effects = [];
    this.oldSigns();
    this.updateTerrain();
  }

  /** Places named before now already have their signposts: only new ones pop up. */
  private oldSigns() {
    this.signs = new Map(this.world.places.map((p) => [p.name, -Infinity]));
  }

  private sig(x: number, y: number): number {
    const w = this.world;
    const i = y * w.width + x;
    const berries = featureAt(w, x, y) === "bush" && amountAt(w, x, y) > 0 ? 1 : 0;
    return (w.terrain[i]! << 8) | (w.feature[i]! << 1) | berries;
  }

  /** Redraw tiles whose terrain/feature changed since last time. */
  updateTerrain() {
    const w = this.world;
    const c = this.tctx;
    for (let y = 0; y < w.height; y++) {
      for (let x = 0; x < w.width; x++) {
        const s = this.sig(x, y);
        const i = y * w.width + x;
        if (this.drawnSig[i] === s) continue;
        this.drawnSig[i] = s;
        drawGround(c, x * T, y * T, terrainAt(w, x, y), x, y);
        const f = featureAt(w, x, y);
        if (f !== "none") drawFeature(c, x * T, y * T, f, amountAt(w, x, y), x, y);
      }
    }
  }

  private get W() {
    return this.viewSize ?? this.canvas.clientWidth;
  }
  private get H() {
    return this.viewSize ?? this.canvas.clientHeight;
  }

  screenToWorld(cam: Camera, sx: number, sy: number): Vec {
    const W = this.W, H = this.H;
    return { x: (sx - W / 2) / cam.zoom + cam.x, y: (sy - H / 2) / cam.zoom + cam.y };
  }

  worldToScreen(cam: Camera, p: Vec): Vec {
    const W = this.W, H = this.H;
    return { x: (p.x - cam.x) * cam.zoom + W / 2, y: (p.y - cam.y) * cam.zoom + H / 2 };
  }

  draw(cam: Camera, now: number, selectedId: number | undefined, hover: Vec | undefined, hoverRadius = 0) {
    const w = this.world;
    const ctx = this.ctx;
    const dpr = this.viewSize ? 1 : devicePixelRatio || 1;
    const W = this.W, H = this.H;
    const k = (cam.zoom / T) * dpr;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#0d0f12";
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    // World space (sprite pixels).
    ctx.setTransform(k, 0, 0, k, (W / 2 - cam.x * cam.zoom) * dpr, (H / 2 - cam.y * cam.zoom) * dpr);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.terrain, 0, 0);

    for (const b of w.buildings.values()) {
      const x = b.pos.x * T, y = b.pos.y * T;
      if (b.complete) {
        const holy = b.type === "shrine";
        const lit = holy && (shrineAvailable(w, b) || w.ritual?.shrineId === b.id);
        if (lit) {
          // An open shrine glows softly; brighter while a ritual is held there.
          const cx = x + (b.w * T) / 2, cy = y + (b.h * T) / 2 - 3;
          const r = T * (2.2 + 0.25 * Math.sin(now / 500)) * (w.ritual?.shrineId === b.id ? 1.5 : 1);
          const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
          g.addColorStop(0, "rgba(255, 220, 110, 0.55)");
          g.addColorStop(0.5, "rgba(255, 200, 80, 0.18)");
          g.addColorStop(1, "rgba(255, 200, 80, 0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.drawImage(buildingSprite(b, !holy || lit), x, y);
        if (lit && b.type === "shrine") {
          // A flickering flame on the altar.
          const fx = x + (b.w * T) / 2, fy = y + (b.h * T) / 2 - 7;
          const f = 1 + 0.25 * Math.sin(now / 90) + 0.15 * Math.sin(now / 37);
          ctx.fillStyle = "rgba(255, 150, 40, 0.9)";
          ctx.beginPath();
          ctx.ellipse(fx, fy - 1, 2.2, 3.6 * f, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#fff1b0";
          ctx.beginPath();
          ctx.ellipse(fx, fy, 1.1, 2 * f, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        continue;
      }
      // Blueprint: ghost sprite, dashed outline, progress bar.
      ctx.globalAlpha = 0.35;
      ctx.drawImage(buildingSprite(b), x, y);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "#e8e2c8";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 2]);
      ctx.strokeRect(x + 0.5, y + 0.5, b.w * T - 1, b.h * T - 1);
      ctx.setLineDash([]);
      const spec = BUILDINGS[b.type];
      const total = Object.values(spec.cost).reduce((a, n) => a + (n ?? 0), 0);
      const left = Object.values(b.needs).reduce((a, n) => a + (n ?? 0), 0);
      const frac = 0.5 * (total ? 1 - left / total : 1) + 0.5 * (spec.work ? 1 - b.workLeft / spec.work : 1);
      ctx.fillStyle = "#222";
      ctx.fillRect(x + 1, y + b.h * T - 3, b.w * T - 2, 2);
      ctx.fillStyle = "#e6c35c";
      ctx.fillRect(x + 1, y + b.h * T - 3, (b.w * T - 2) * frac, 2);
    }

    // Damage from fire.
    for (const b of w.buildings.values()) {
      if (b.hp === undefined || b.hp >= 100) continue;
      ctx.fillStyle = `rgba(20, 12, 8, ${0.6 * (1 - b.hp / 100)})`;
      ctx.fillRect(b.pos.x * T, b.pos.y * T, b.w * T, b.h * T);
    }

    // Not in the picture a villager is sent: they know places only by being told of them.
    if (!this.viewSize) this.drawSigns(ctx, cam, now, dpr);

    for (const a of w.animals) this.drawAnimal(ctx, a, now);

    // Villagers.
    for (const v of w.villagers) {
      if (!v.alive) {
        if (graveVisible(v, w.tick)) this.drawGrave(ctx, v, w.tick);
        continue;
      }
      if (isIndoors(v)) continue; // inside a house
      this.drawVillager(ctx, v, now, v.id === selectedId);
    }

    this.drawFire(ctx, now);

    // Effects (blessings).
    this.effects = this.effects.filter((e) => now - e.start < e.dur);
    for (const e of this.effects) {
      if (e.kind === "lightning" || e.kind === "meteor") {
        this.drawStrike(ctx, e, now);
        continue;
      }
      if (e.kind === "drought" || e.kind === "famine" || e.kind === "damage") continue; // drawn in screen space
      const v = e.villagerId !== undefined ? w.villagers.find((x) => x.id === e.villagerId) : undefined;
      const p = v ? v.pos : e.pos;
      const t = (now - e.start) / e.dur;
      const r = (0.6 + t * 1.6) * T;
      const g = ctx.createRadialGradient(p.x * T, p.y * T, 0, p.x * T, p.y * T, r);
      const col = EFFECT_COLOR[e.kind];
      g.addColorStop(0, `rgba(${col}, ${0.8 * (1 - t)})`);
      g.addColorStop(1, `rgba(${col}, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x * T, p.y * T, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // What the selected villager sees (see observe() in the sim: whatever is within viewRadius of
    // them), in their colour. Not in the picture they are sent.
    const seer = this.viewSize || selectedId === undefined ? undefined : w.villagers.find((v) => v.id === selectedId && v.alive);
    if (seer) {
      const px = T / cam.zoom; // one screen pixel, so the line is as thick at any zoom
      ctx.beginPath();
      ctx.arc(seer.pos.x * T, seer.pos.y * T, CONFIG.villager.viewRadius * T, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
      ctx.lineWidth = 5 * px;
      ctx.stroke();
      ctx.strokeStyle = seer.color;
      ctx.lineWidth = 2.5 * px;
      ctx.stroke();
    }

    if (hover && hoverRadius > 0) {
      // Smite preview: the area it will hit.
      ctx.strokeStyle = `rgba(255, 90, 60, ${0.55 + 0.25 * Math.sin(now / 150)})`;
      ctx.fillStyle = "rgba(255, 90, 60, 0.12)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(hover.x * T, hover.y * T, hoverRadius * T, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (hover) {
      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.floor(hover.x) * T + 0.5, Math.floor(hover.y) * T + 0.5, T - 1, T - 1);
    }

    // Screen space (CSS pixels).
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawWeather(ctx, W, H);
    const dark = darkness(minuteOfDay(w));
    if (dark > 0) {
      ctx.fillStyle = `rgba(12, 18, 52, ${0.5 * dark})`;
      ctx.fillRect(0, 0, W, H);
    }
    this.drawScreenEffects(ctx, W, H, now);
    this.drawLabels(ctx, cam, now, selectedId);
    if (!this.viewSize) this.drawBubbles(ctx, cam, now); // a villager's view has no speech: they get it in words
    this.drawDamage(ctx, cam, now);
  }

  /**
   * What a villager sees: the tiles around them, drawn as on screen (with them ringed,
   * as if selected) but without speech bubbles, and black beyond their sight. A PNG data URL.
   */
  renderView(v: Villager, tiles: number, pxPerTile = 16): string {
    const size = tiles * pxPerTile;
    const canvas = (this.viewCanvas ??= document.createElement("canvas"));
    canvas.width = canvas.height = size;
    const screen = { canvas: this.canvas, ctx: this.ctx };
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d")!;
    this.viewSize = size;
    try {
      // Centre on the middle of their tile, so the view is whole tiles with theirs in the middle.
      this.draw({ x: Math.floor(v.pos.x) + 0.5, y: Math.floor(v.pos.y) + 0.5, zoom: pxPerTile }, performance.now(), v.id, undefined);
      // Black beyond what they see: the same circle as is drawn around them on screen.
      const at = (p: number) => size / 2 + (p - Math.floor(p) - 0.5) * pxPerTile;
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.fillStyle = "#000";
      this.ctx.beginPath();
      this.ctx.rect(0, 0, size, size);
      this.ctx.arc(at(v.pos.x), at(v.pos.y), CONFIG.villager.viewRadius * pxPerTile, 0, Math.PI * 2);
      this.ctx.fill("evenodd");
    } finally {
      this.canvas = screen.canvas;
      this.ctx = screen.ctx;
      this.viewSize = undefined;
    }
    return canvas.toDataURL("image/png");
  }

  /** Floating numbers over villagers hurt by a smite. */
  private drawDamage(ctx: CanvasRenderingContext2D, cam: Camera, now: number) {
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.font = "bold 15px system-ui, sans-serif";
    for (const e of this.effects) {
      if (e.kind !== "damage" || !e.text) continue;
      const t = (now - e.start) / e.dur;
      if (t < 0 || t > 1) continue;
      const v = e.villagerId !== undefined ? this.world.villagers.find((x) => x.id === e.villagerId) : undefined;
      const s = this.worldToScreen(cam, v ? v.pos : e.pos);
      const y = s.y - 0.9 * cam.zoom - 10 - t * 26;
      ctx.globalAlpha = Math.min(1, 2.5 * (1 - t));
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(0,0,0,0.75)";
      ctx.strokeText(e.text, s.x, y);
      ctx.fillStyle = e.text === "dead" ? "#ffffff" : "#ff5a4a";
      ctx.fillText(e.text, s.x, y);
      ctx.globalAlpha = 1;
    }
  }

  private drawVillager(ctx: CanvasRenderingContext2D, v: Villager, now: number, selected: boolean) {
    const x = v.pos.x * T, y = v.pos.y * T;
    const walking = v.task?.phase === "walk" && (v.task.path.length ?? 0) > 0;
    const bob = walking ? Math.sin(now / 90 + v.id) * 0.8 : 0;
    if (selected) {
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(x, y + 4, 7, 3.5, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.beginPath();
    ctx.ellipse(x, y + 4, 5, 2.5, 0, 0, Math.PI * 2);
    ctx.fill();
    if (v.asleep) {
      // Lying on the ground.
      ctx.fillStyle = v.color;
      ctx.fillRect(x - 6, y - 2, 9, 5);
      ctx.fillStyle = "#e9c39b";
      ctx.beginPath();
      ctx.arc(x + 4.5, y + 0.5, 2.5, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.fillStyle = v.color;
    ctx.strokeStyle = "rgba(0,0,0,0.6)";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.ellipse(x, y + bob, 4.5, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#e9c39b";
    ctx.beginPath();
    ctx.arc(x, y - 4 + bob, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Carrying something: a small bundle.
    const carried = Object.entries(v.inventory).find(([, n]) => (n ?? 0) > 0)?.[0];
    if (carried) {
      ctx.fillStyle = { wood: "#8b5a2b", stone: "#9a9aa0", berries: "#c2304f", grain: "#e0b83c", meat: "#b5523b" }[carried] ?? "#fff";
      ctx.fillRect(x + 3, y - 1 + bob, 4, 4);
    }
  }

  /** Lightning bolts and falling stars, in world space. */
  private drawStrike(ctx: CanvasRenderingContext2D, e: Effect, now: number) {
    const t = (now - e.start) / e.dur;
    const x = e.pos.x * T, y = e.pos.y * T;
    if (e.kind === "lightning") {
      // A jagged bolt from the sky, flickering, then a scorch glow.
      if (t < 0.45 && Math.floor(t * 20) % 3 !== 2) {
        const seed = Math.floor(e.start);
        const pts: Vec[] = [{ x: x + ((seed % 7) - 3) * 6, y: y - 14 * T }];
        for (let i = 1; i <= 12; i++) {
          const f = i / 12;
          const jitter = i === 12 ? 0 : (Math.sin(seed * 0.37 + i * 12.9) * 0.5 + Math.sin(i * 3.3 + seed)) * T * 0.6;
          pts.push({ x: pts[0]!.x + (x - pts[0]!.x) * f + jitter, y: pts[0]!.y + (y - pts[0]!.y) * f });
        }
        for (const [width, col] of [[5, "rgba(170, 200, 255, 0.35)"], [2, "rgba(235, 245, 255, 0.95)"]] as const) {
          ctx.strokeStyle = col;
          ctx.lineWidth = width;
          ctx.beginPath();
          pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
          ctx.stroke();
        }
      }
      const g = ctx.createRadialGradient(x, y, 0, x, y, T * 2);
      g.addColorStop(0, `rgba(255, 250, 220, ${0.9 * (1 - t)})`);
      g.addColorStop(1, "rgba(255, 250, 220, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, T * 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    // Meteor: a fireball streaking down, then a blast ring.
    if (t < METEOR_FALL) {
      const f = t / METEOR_FALL;
      const sx = x - 10 * T * (1 - f), sy = y - 16 * T * (1 - f);
      const tail = ctx.createLinearGradient(sx, sy, sx - 3 * T, sy - 5 * T);
      tail.addColorStop(0, "rgba(255, 200, 90, 0.9)");
      tail.addColorStop(1, "rgba(255, 80, 20, 0)");
      ctx.strokeStyle = tail;
      ctx.lineWidth = 6;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - 3 * T, sy - 5 * T);
      ctx.stroke();
      ctx.lineCap = "butt";
      ctx.fillStyle = "#fff3c4";
      ctx.beginPath();
      ctx.arc(sx, sy, 4, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    const f = (t - METEOR_FALL) / (1 - METEOR_FALL);
    const r = (0.5 + f * 3.5) * T;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255, 240, 200, ${0.9 * (1 - f)})`);
    g.addColorStop(0.5, `rgba(255, 120, 30, ${0.7 * (1 - f)})`);
    g.addColorStop(1, "rgba(80, 40, 20, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(255, 220, 160, ${0.8 * (1 - f)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.1, 0, Math.PI * 2);
    ctx.stroke();
  }

  /** Flashes for strikes, and washes for village-wide punishments. */
  private drawScreenEffects(ctx: CanvasRenderingContext2D, W: number, H: number, now: number) {
    for (const e of this.effects) {
      const t = (now - e.start) / e.dur;
      let col: string | undefined, a = 0;
      if (e.kind === "lightning" && t < 0.25) (col = "235, 240, 255"), (a = 0.35 * (1 - t / 0.25));
      else if (e.kind === "meteor" && t >= METEOR_FALL && t < METEOR_FALL + 0.2) (col = "255, 230, 190"), (a = 0.45 * (1 - (t - METEOR_FALL) / 0.2));
      else if (e.kind === "famine") (col = "95, 90, 40"), (a = 0.35 * Math.sin(Math.PI * Math.min(1, t)));
      else if (e.kind === "drought") (col = "255, 160, 50"), (a = 0.25 * Math.sin(Math.PI * Math.min(1, t)));
      if (!col || a <= 0) continue;
      ctx.fillStyle = `rgba(${col}, ${a})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  private drawAnimal(ctx: CanvasRenderingContext2D, a: Animal, now: number) {
    const x = a.pos.x * T, y = a.pos.y * T;
    const f = a.facing ?? 1;
    const moving = a.state !== "wander" || !!a.goal;
    const step = moving ? Math.sin(now / 70 + a.id) : 0;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(f, 1);
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.beginPath();
    ctx.ellipse(0, 4, a.kind === "rabbit" ? 3 : 6, 2, 0, 0, Math.PI * 2);
    ctx.fill();
    const legs = (col: string, h: number, xs: number[]) => {
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.beginPath();
      xs.forEach((lx, i) => {
        const s = (i % 2 ? step : -step) * 1.2;
        ctx.moveTo(lx, 0);
        ctx.lineTo(lx + s, h);
      });
      ctx.stroke();
    };
    switch (a.kind) {
      case "deer":
        legs("#5a3a22", 4, [-3.5, -2, 2.5, 4]);
        ctx.fillStyle = "#a8743f";
        ctx.beginPath(); ctx.ellipse(0, -1, 5.5, 3, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillRect(3.5, -6, 2, 4);
        ctx.beginPath(); ctx.ellipse(6, -6.5, 2.2, 1.6, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "#6b4a2c"; ctx.beginPath(); ctx.moveTo(5.5, -8); ctx.lineTo(4.5, -11); ctx.moveTo(6.5, -8); ctx.lineTo(8, -11); ctx.stroke();
        ctx.fillStyle = "#f1e6d2"; ctx.fillRect(-6, -2, 1.5, 1.5);
        break;
      case "rabbit":
        ctx.fillStyle = "#b9b2a6";
        ctx.beginPath(); ctx.ellipse(0, 1 - Math.abs(step), 2.8, 2, 0, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(2.6, -0.8 - Math.abs(step), 1.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillRect(2, -4.5 - Math.abs(step), 0.9, 3); ctx.fillRect(3.1, -4.5 - Math.abs(step), 0.9, 3);
        ctx.fillStyle = "#fff"; ctx.fillRect(-3.4, 0, 1.2, 1.2);
        break;
      case "boar":
        legs("#2e2219", 3, [-3.5, -1.5, 2, 3.5]);
        ctx.fillStyle = "#4b3628";
        ctx.beginPath(); ctx.ellipse(0, -0.5, 6, 3.6, 0, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.ellipse(5.5, 0, 2.6, 2.2, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#efe6cf"; ctx.fillRect(7, 0.5, 1.6, 0.8);
        ctx.fillStyle = "#2e2219"; ctx.fillRect(-3, -4.5, 5, 1.2);
        break;
      case "wolf":
        legs("#4a4c50", 4, [-4, -2, 2.5, 4]);
        ctx.fillStyle = "#7d8186";
        ctx.beginPath(); ctx.ellipse(0, -1, 5.5, 2.6, 0, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.ellipse(5.5, -3, 2.4, 2, 0, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.moveTo(4.5, -4.5); ctx.lineTo(5, -7); ctx.lineTo(6, -4.5); ctx.fill();
        ctx.fillRect(6.5, -3, 2.5, 1.6);
        ctx.strokeStyle = "#7d8186"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(-5, -1.5); ctx.lineTo(-8, 0.5 + step); ctx.stroke();
        ctx.fillStyle = a.state === "hunt" ? "#ff4030" : "#f2d36b";
        ctx.fillRect(6, -3.8, 1, 1);
        break;
    }
    // Recently attacking: a red flash.
    if (a.lastAttackTick !== undefined && this.world.tick - a.lastAttackTick < 5) {
      ctx.strokeStyle = "rgba(255,60,40,0.9)";
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(8, -6); ctx.lineTo(11, -2); ctx.moveTo(10, -7); ctx.lineTo(12, -4); ctx.stroke();
    }
    ctx.restore();
  }

  private drawFire(ctx: CanvasRenderingContext2D, now: number) {
    const w = this.world;
    for (const i of w.burning) {
      if ((w.fire[i] ?? 0) <= 0) continue;
      const tx = i % w.width, ty = Math.floor(i / w.width);
      const x = tx * T, y = ty * T;
      const glow = ctx.createRadialGradient(x + 8, y + 9, 1, x + 8, y + 9, 14);
      glow.addColorStop(0, "rgba(255,150,40,0.45)");
      glow.addColorStop(1, "rgba(255,90,20,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(x - 6, y - 6, T + 12, T + 12);
      for (let k = 0; k < 3; k++) {
        const ph = now / 110 + i * 1.7 + k * 2.1;
        const fx = x + 4 + k * 4 + Math.sin(ph) * 1.2;
        const h = 6 + Math.sin(ph * 1.3) * 2.5 + (k === 1 ? 3 : 0);
        ctx.fillStyle = "#e2491f";
        ctx.beginPath(); ctx.moveTo(fx - 3, y + 14); ctx.quadraticCurveTo(fx - 2, y + 14 - h * 0.6, fx, y + 14 - h); ctx.quadraticCurveTo(fx + 2, y + 14 - h * 0.6, fx + 3, y + 14); ctx.fill();
        ctx.fillStyle = "#ffc94a";
        ctx.beginPath(); ctx.moveTo(fx - 1.5, y + 14); ctx.quadraticCurveTo(fx - 1, y + 14 - h * 0.35, fx, y + 14 - h * 0.6); ctx.quadraticCurveTo(fx + 1, y + 14 - h * 0.35, fx + 1.5, y + 14); ctx.fill();
      }
      // Smoke.
      const sy = ((now / 40 + i * 13) % 24);
      ctx.fillStyle = `rgba(70,70,70,${0.35 * (1 - sy / 24)})`;
      ctx.beginPath(); ctx.arc(x + 8 + Math.sin(now / 300 + i) * 3, y - sy, 2 + sy / 6, 0, Math.PI * 2); ctx.fill();
    }
  }

  /** A wooden signpost at each named place (names given to the same tile share a post). */
  private drawSigns(ctx: CanvasRenderingContext2D, cam: Camera, now: number, dpr: number) {
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const onPost = new Map<string, number>();
    for (const p of this.world.places) {
      if (!this.signs.has(p.name)) this.signs.set(p.name, now);
      const key = `${p.pos.x},${p.pos.y}`;
      const below = onPost.get(key) ?? 0;
      onPost.set(key, below + 1);
      const scale = signScale(now - this.signs.get(p.name)!);
      if (scale <= 0) continue;
      // Drawn in screen pixels from the foot of the post, so the name stays sharp and readable at any zoom.
      const foot = this.worldToScreen(cam, { x: p.pos.x + 0.5, y: p.pos.y + 0.35 });
      const size = Math.max(0.75, Math.min(1.5, cam.zoom / 26)) * scale * dpr;
      ctx.setTransform(size, 0, 0, size, foot.x * dpr, foot.y * dpr);
      ctx.font = "600 11px Georgia, serif";
      const w = Math.max(30, ctx.measureText(p.name).width + 14), h = 17;
      const y = -44 - below * (h + 2); // top of this board: clear of the name of anyone standing here
      ctx.fillStyle = "rgba(0, 0, 0, 0.3)";
      ctx.beginPath();
      ctx.ellipse(0, 0, 6, 2.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#5f3f22";
      ctx.fillRect(-2, y - 3, 4, below ? h : -y + 3);
      ctx.fillStyle = "#b98a50";
      ctx.strokeStyle = "#4a2f18";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(-w / 2, y, w, h, 2.5);
      ctx.fill();
      ctx.stroke();
      // Grain and nails.
      ctx.fillStyle = "rgba(74, 47, 24, 0.25)";
      ctx.fillRect(-w / 2 + 3, y + 4, w - 6, 0.8);
      ctx.fillRect(-w / 2 + 3, y + 12.5, w - 6, 0.8);
      ctx.fillStyle = "#3a2412";
      for (const nx of [-w / 2 + 3.5, w / 2 - 3.5]) ctx.fillRect(nx - 0.8, y + h / 2 - 0.8, 1.6, 1.6);
      ctx.fillStyle = "#2a1a0c";
      ctx.fillText(p.name, 0, y + h / 2 + 0.5);
    }
    ctx.restore();
  }

  private drawGrave(ctx: CanvasRenderingContext2D, v: Villager, tick: number) {
    const x = v.pos.x * T, y = v.pos.y * T;
    // Fade out over the last 3 seconds.
    const left = GRAVE_SECONDS * TICK_HZ - (tick - (v.diedTick ?? tick));
    ctx.globalAlpha = Math.max(0, Math.min(1, left / (3 * TICK_HZ)));
    ctx.fillStyle = "#77736a";
    ctx.fillRect(x - 3, y - 5, 6, 8);
    ctx.fillStyle = "#5b5850";
    ctx.fillRect(x - 1, y - 4, 2, 5);
    ctx.fillRect(x - 3, y - 2, 6, 1.5);
    ctx.globalAlpha = 1;
  }

  private drawLabels(ctx: CanvasRenderingContext2D, cam: Camera, now: number, selectedId: number | undefined) {
    const w = this.world;
    const showNames = cam.zoom >= 14;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    for (const v of w.villagers) {
      if (!v.alive) continue;
      const indoors = isIndoors(v);
      if (indoors) continue;
      const s = this.worldToScreen(cam, v.pos);
      const top = s.y - cam.zoom * 0.6;
      if (showNames || v.id === selectedId) {
        ctx.font = "600 11px system-ui, sans-serif";
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(0,0,0,0.75)";
        ctx.strokeText(v.name, s.x, top);
        ctx.fillStyle = v.color;
        ctx.fillText(v.name, s.x, top);
      }
      if (v.asleep) {
        ctx.font = "italic 11px system-ui";
        ctx.fillStyle = "#cfe0ff";
        ctx.fillText("z".repeat(1 + (Math.floor(now / 500) % 3)), s.x + cam.zoom * 0.5, top - (showNames ? 10 : 0));
      }
    }
    // Who is inside each house or witch hut: names stacked above it (sleepers with "z").
    const inside = new Map<number, Villager[]>();
    for (const v of w.villagers) {
      if (!v.alive || !isIndoors(v)) continue;
      const id = v.asleep && v.bedId !== undefined ? v.bedId : v.task?.buildingId;
      if (id === undefined) continue;
      inside.set(id, [...(inside.get(id) ?? []), v]);
    }
    const zs = "z".repeat(1 + (Math.floor(now / 500) % 3));
    ctx.font = "600 11px system-ui, sans-serif";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(0,0,0,0.75)";
    for (const [id, people] of inside) {
      const b = w.buildings.get(id);
      if (!b) continue;
      const s = this.worldToScreen(cam, { x: b.pos.x + b.w / 2, y: b.pos.y });
      people.forEach((v, i) => {
        const text = v.asleep ? `${v.name} ${zs}` : v.name;
        const y = s.y - 2 - (people.length - 1 - i) * 12;
        ctx.strokeText(text, s.x, y);
        ctx.fillStyle = v.color;
        ctx.fillText(text, s.x, y);
      });
    }
  }

  private drawBubbles(ctx: CanvasRenderingContext2D, cam: Camera, now: number) {
    this.bubbles = this.bubbles.filter((b) => b.until > now);
    ctx.font = "12px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const lh = 15;
    // Lay out first, then nudge overlapping bubbles upwards so every one stays readable.
    const laid: { b: Bubble; lines: string[]; x: number; y: number; w: number; h: number; ax: number; ay: number }[] = [];
    for (const b of this.bubbles) {
      const v = this.world.villagers.find((x) => x.id === b.villagerId);
      if (!v) continue;
      const lines = wrap(ctx, b.text, 190);
      const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 14;
      const h = lines.length * lh + 10;
      const s = this.worldToScreen(cam, v.pos);
      const ay = s.y - cam.zoom * 0.9 - 6;
      laid.push({ b, lines, x: Math.round(s.x - w / 2), y: Math.round(ay - h - 8), w, h, ax: s.x, ay });
    }
    laid.sort((a, b) => b.y - a.y);
    for (let i = 0; i < laid.length; i++) {
      const me = laid[i]!;
      for (let guard = 0; guard < 20; guard++) {
        const hit = laid.slice(0, i).find((o) => me.x < o.x + o.w + 4 && o.x < me.x + me.w + 4 && me.y < o.y + o.h + 4 && o.y < me.y + me.h + 4);
        if (!hit) break;
        me.y = hit.y - me.h - 6;
      }
    }
    // Tails first, then bodies on top, so tails never cross another bubble's text.
    for (const { b, y, h, ax, ay } of laid) {
      ctx.globalAlpha = Math.min(1, (b.until - now) / 400);
      ctx.fillStyle = "rgba(250, 246, 235, 0.96)";
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ax - 4, y + h - 1);
      ctx.lineTo(ax, ay);
      ctx.lineTo(ax + 4, y + h - 1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    for (const { b, lines, x, y, w, h } of laid) {
      ctx.globalAlpha = Math.min(1, (b.until - now) / 400);
      ctx.fillStyle = "rgba(250, 246, 235, 0.98)";
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#1d1b16";
      lines.forEach((l, i) => ctx.fillText(l, x + 7, y + 5 + i * lh));
    }
    ctx.globalAlpha = 1;
  }

  private snow: { x: number; y: number; s: number }[] = [];
  private drawSnow(ctx: CanvasRenderingContext2D, W: number, H: number) {
    this.rain = [];
    while (this.snow.length < 520) this.snow.push({ x: Math.random() * W, y: Math.random() * H, s: 0.5 + Math.random() });
    ctx.fillStyle = "rgba(225, 235, 250, 0.32)";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    const t = performance.now() / 600;
    for (const f of this.snow) {
      f.y += 2.5 * f.s;
      f.x += 7 * f.s + Math.sin(t + f.y * 0.02) * 1.5;
      if (f.y > H) (f.y = -5), (f.x = Math.random() * W);
      if (f.x > W) f.x -= W;
      ctx.beginPath();
      ctx.arc(f.x, f.y, 1.2 + f.s, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawWeather(ctx: CanvasRenderingContext2D, W: number, H: number) {
    const wx = this.world.weather.current;
    if (wx === "drought") {
      ctx.fillStyle = "rgba(255, 170, 60, 0.12)";
      ctx.fillRect(0, 0, W, H);
      return;
    }
    if (wx === "blizzard") return this.drawSnow(ctx, W, H);
    if (wx !== "rain" && wx !== "storm") {
      this.rain = [];
      return;
    }
    const want = wx === "storm" ? 420 : 180;
    while (this.rain.length < want) this.rain.push({ x: Math.random() * W, y: Math.random() * H, s: 0.7 + Math.random() * 0.6 });
    this.rain.length = want;
    if (wx === "storm") {
      ctx.fillStyle = "rgba(20, 24, 40, 0.28)";
      ctx.fillRect(0, 0, W, H);
    }
    const slant = wx === "storm" ? 5 : 2;
    ctx.strokeStyle = "rgba(190, 210, 255, 0.45)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const d of this.rain) {
      d.y += 14 * d.s;
      d.x += slant * d.s;
      if (d.y > H) {
        d.y = -10;
        d.x = Math.random() * W;
      }
      if (d.x > W) d.x -= W;
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x - slant * 1.5, d.y - 10 * d.s);
    }
    ctx.stroke();
  }
}

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    const t = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(t).width > max && cur) {
      lines.push(cur);
      cur = word;
    } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

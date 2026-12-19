import { TERRAIN, type Building } from "@avg/shared";
import { CONFIG, MINUTES_PER_DAY, MINUTES_PER_TICK } from "./config.ts";
import {
  buildingAtTile,
  compass,
  dist,
  featureAt,
  idx,
  inBounds,
  livingVillagers,
  logEvent,
  remember,
  setFeature,
  terrainAt,
  tileOf,
  trigger,
  type Villager,
  type World,
} from "./world.ts";
import { WIND_VEC } from "./weather.ts";

/** What would burn on a tile, if anything. */
export function fuelAt(w: World, x: number, y: number): string | undefined {
  if (!inBounds(w, x, y)) return undefined;
  if (buildingAtTile(w, x, y)) return "building";
  const f = featureAt(w, x, y);
  if (f === "tree" || f === "sapling" || f === "bush") return f;
  if (f === "rock") return undefined;
  return terrainAt(w, x, y) === "grass" ? "grass" : undefined;
}

export const isBurning = (w: World, x: number, y: number) => inBounds(w, x, y) && (w.fire[idx(w, x, y)] ?? 0) > 0;

/** Set a tile alight. Returns false if there is nothing to burn, it's already burning, or it's soaked. */
export function ignite(w: World, x: number, y: number, divine = false): boolean {
  // Divine fire burns briefly even on bare ground (but not on water).
  const fuel = fuelAt(w, x, y) ?? (divine && inBounds(w, x, y) && terrainAt(w, x, y) !== "water" ? "divine" : undefined);
  if (!fuel || (w.fire[idx(w, x, y)] ?? 0) !== 0) return false;
  const i = idx(w, x, y);
  const b = buildingAtTile(w, x, y);
  if (b && !buildingBurning(w, b)) {
    const name = `${b.complete ? "" : "unfinished "}${b.type.replace(/_/g, " ")}`;
    logEvent(w, "danger", `The ${name} is on fire!`, { pos: { x: b.pos.x + b.w / 2, y: b.pos.y + b.h / 2 } });
    for (const v of livingVillagers(w)) {
      if (v.asleep && v.bedId !== b.id) continue;
      if (dist(v.pos, b.pos) > CONFIG.villager.viewRadius + 2 && v.bedId !== b.id) continue;
      remember(w, v, `The ${name} caught fire.`);
      trigger(v, `The ${name} is on fire (${Math.round(dist(v.pos, b.pos))} tiles ${compass(v.pos, b.pos)})!`);
    }
  }
  w.fire[i] = CONFIG.fire.burn[fuel] ?? 20;
  w.burning.push(i);
  return true;
}

/**
 * Throw a bucket of water: puts out the tile and soaks it (it can't catch fire again for a
 * while), and splashes the neighbours, which burn out sooner.
 */
export function extinguish(w: World, x: number, y: number) {
  if (!inBounds(w, x, y)) return;
  const soak = (i: number) => {
    const was = w.fire[i] ?? 0;
    w.fire[i] = -CONFIG.fire.soakMinutes;
    if (was === 0) w.burning.push(i); // track it so the soaking dries out
  };
  soak(idx(w, x, y));
  for (const [dx, dy] of N8) {
    if (!inBounds(w, x + dx, y + dy)) continue;
    const i = idx(w, x + dx, y + dy);
    const f = w.fire[i] ?? 0;
    if (f > 0) w.fire[i] = f > CONFIG.fire.splashLeaves ? CONFIG.fire.splashLeaves : 0.01;
  }
}

export function buildingBurning(w: World, b: Building): boolean {
  for (let y = b.pos.y; y < b.pos.y + b.h; y++) for (let x = b.pos.x; x < b.pos.x + b.w; x++) if (isBurning(w, x, y)) return true;
  return false;
}

/** Burning tiles within a radius of a point: count, nearest, and what is burning. */
export function fireNear(w: World, p: { x: number; y: number }, radius: number) {
  let count = 0, nearest = Infinity, at: { x: number; y: number } | undefined;
  const what = new Set<string>();
  for (const i of w.burning) {
    if ((w.fire[i] ?? 0) <= 0) continue;
    const x = i % w.width, y = Math.floor(i / w.width);
    const d = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y);
    if (d > radius) continue;
    count++;
    const b = buildingAtTile(w, x, y);
    what.add(b ? `the ${b.complete ? "" : "unfinished "}${b.type.replace(/_/g, " ")}` : (fuelAt(w, x, y) ?? "ground") === "grass" ? "grass" : `${featureAt(w, x, y)}s`);
    if (d < nearest) {
      nearest = d;
      at = { x, y };
    }
  }
  return { count, nearest, at, what: [...what] };
}

const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

/** Spread, burn down and weather-douse fires. Called every `minutes` game minutes. */
export function updateFire(w: World, minutes: number) {
  if (w.weather.current === "storm" && w.rng.chance(CONFIG.fire.stormLightning)) lightningStrike(w);
  if (!w.burning.length) return;
  const cfg = CONFIG.fire;
  const weather = w.weather.current;
  const wind = WIND_VEC[w.weather.wind];
  const spreadMul = cfg.weatherSpread[weather] ?? 1;
  const douse = cfg.weatherDouse[weather] ?? 0;
  const next: number[] = [];
  const lit: number[] = [];
  const damaged = new Set<Building>();
  for (const i of w.burning) {
    const f0 = w.fire[i] ?? 0;
    if (f0 < 0) {
      // Soaked: dries out over time.
      w.fire[i] = Math.min(0, f0 + minutes);
      if (w.fire[i]! < 0) next.push(i);
      continue;
    }
    if (f0 === 0) continue;
    const x = i % w.width, y = Math.floor(i / w.width);
    if (douse && w.rng.chance(douse)) {
      w.fire[i] = 0;
      continue;
    }
    // Spread to neighbours (more likely downwind).
    for (const [dx, dy] of N8) {
      const fuel = fuelAt(w, x + dx, y + dy);
      if (!fuel || isBurning(w, x + dx, y + dy)) continue;
      const along = wind ? (dx * wind.x + dy * wind.y) / Math.hypot(dx, dy) : 0;
      const windMul = 1 + Math.max(0, along) * cfg.windBoost * w.weather.windStrength - Math.max(0, -along) * 0.5;
      const diag = dx && dy ? 0.7 : 1;
      const p = (cfg.spread[fuel] ?? 0) * spreadMul * windMul * diag * (minutes / 12);
      if (w.rng.chance(Math.min(0.9, p))) lit.push(idx(w, x + dx, y + dy));
    }
    // Burn down.
    const b = buildingAtTile(w, x, y);
    if (b) {
      b.hp = (b.hp ?? 100) - cfg.buildingBurn * minutes;
      damaged.add(b);
    }
    const left = (w.fire[i] ?? 0) - minutes;
    if (left > 0) {
      w.fire[i] = left;
      next.push(i);
    } else burnOut(w, x, y);
  }
  w.burning = next;
  for (const i of lit) ignite(w, i % w.width, Math.floor(i / w.width));
  for (const b of damaged) if ((b.hp ?? 100) <= 0) destroyBuilding(w, b, "burned down");
}

/** A tile finished burning: trees become bare ground, grass becomes scorched dirt. */
function burnOut(w: World, x: number, y: number) {
  const i = idx(w, x, y);
  w.fire[i] = 0;
  if (buildingAtTile(w, x, y)) return;
  const f = featureAt(w, x, y);
  if (f === "tree" || f === "sapling" || f === "bush") {
    setFeature(w, x, y, "none");
    w.regrow[i] = 0;
  }
  // Burnt ground turns to ash, which grows back to grass in a few days.
  if (terrainAt(w, x, y) === "grass" || terrainAt(w, x, y) === "dirt") {
    w.terrain[i] = TERRAIN.indexOf("ash");
    w.regrow[i] = CONFIG.fire.ashRegrowDays * MINUTES_PER_DAY;
  }
}

/** Remove a building (fire, smiting). Sleepers wake, contents are lost. */
export function destroyBuilding(w: World, b: Building, how: string) {
  if (!w.buildings.has(b.id)) return;
  w.buildings.delete(b.id);
  for (let y = b.pos.y; y < b.pos.y + b.h; y++) {
    for (let x = b.pos.x; x < b.pos.x + b.w; x++) {
      const i = idx(w, x, y);
      if (w.buildingAt[i] === b.id) w.buildingAt[i] = 0;
      if (w.fire[i]! > 0) w.fire[i] = Math.min(w.fire[i]!, 20); // embers
    }
  }
  const name = b.type.replace(/_/g, " ");
  const lost = Object.entries(b.stock).filter(([, n]) => (n ?? 0) > 0).map(([k, n]) => `${n} ${k}`);
  for (const v of w.villagers) {
    if (v.bedId === b.id) {
      v.bedId = undefined;
      v.asleep = false;
      if (v.task?.action.type === "sleep") v.task = null;
    }
  }
  const text = `The ${b.complete ? "" : "unfinished "}${name} ${how}${lost.length ? `, with ${lost.join(", ")}` : ""}.`;
  logEvent(w, "danger", text, { pos: { x: b.pos.x + b.w / 2, y: b.pos.y + b.h / 2 } });
  for (const v of livingVillagers(w)) {
    remember(w, v, dist(v.pos, b.pos) <= CONFIG.villager.viewRadius ? `You saw it: ${text}` : `News: ${text}`);
  }
}

function lightningStrike(w: World) {
  // Lightning prefers trees; pick a few random tiles and use the first tree.
  for (let k = 0; k < 20; k++) {
    const x = w.rng.int(0, w.width), y = w.rng.int(0, w.height);
    if (featureAt(w, x, y) !== "tree") continue;
    if (!ignite(w, x, y)) continue;
    for (const v of livingVillagers(w)) {
      if (dist(v.pos, { x, y }) > CONFIG.villager.viewRadius * 1.5) continue;
      remember(w, v, `Lightning struck a tree ${compass(tileOf(v.pos), { x, y })} of you and set it on fire.`);
      trigger(v, "Lightning set a tree on fire nearby!");
    }
    logEvent(w, "danger", "Lightning set a tree on fire.", { pos: { x, y } });
    return;
  }
}

/** Damage villagers standing in fire, and alert those who see it. */
export function fireEffects(w: World, hurt: (v: Villager, amount: number) => void) {
  if (!w.burning.length) return;
  for (const v of livingVillagers(w)) {
    const t = tileOf(v.pos);
    if (isBurning(w, t.x, t.y) && !(v.asleep && v.bedId !== undefined)) {
      hurt(v, CONFIG.fire.damage * MINUTES_PER_TICK);
      if (!v.alive) continue;
      if (v.asleep) {
        v.asleep = false;
        if (v.task?.action.type === "sleep") v.task = null;
      }
      if (w.tick - (v.dangerTick ?? -1e9) > 15) {
        v.dangerTick = w.tick;
        trigger(v, "YOU ARE STANDING IN FIRE and burning!");
      }
    }
  }
}

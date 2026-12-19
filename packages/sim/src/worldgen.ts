import { spawnWildlife } from "./animals.ts";
import { TERRAIN, type BuildingType, type Drive, type Faith, type Skills, type Vec } from "@avg/shared";
import { rollFoundingFaiths } from "./faith.ts";
import { rollFoundingDrives } from "./drive.ts";
import { rollFavourites } from "./skills.ts";
import { workOf } from "./ritual.ts";
import { BUILDINGS, CONFIG } from "./config.ts";
import { Rng, valueNoise } from "./rng.ts";
import { createWeather } from "./weather.ts";
import { ROLE_SKILL, rollSkills } from "./skills.ts";
import {
  addBuilding,
  canPlace,
  createEmptyWorld,
  featureAt,
  idx,
  inBounds,
  invAdd,
  newVillager,
  passable,
  setFeature,
  terrainAt,
  villagerColor,
  type World,
} from "./world.ts";

export interface VillagerSpec {
  name: string;
  preference: string;
  personality: string;
  role?: string;
  skills?: Skills;
  faith?: Faith;
  drive?: Drive;
}

/** Placeholder founders; the server replaces names/personalities with model-generated ones. */
export const DEFAULT_VILLAGERS: VillagerSpec[] = [
  { name: "Aldric", role: "woodcutter", preference: "Prefers woodcutting: likes to keep the log pile well stocked.", personality: "Steady and blunt." },
  { name: "Maren", role: "mason", preference: "Prefers masonry: likes to keep the stone pile well stocked.", personality: "Patient and proud of her craft." },
  { name: "Osric", role: "builder", preference: "Prefers building: likes to see a bed for every villager.", personality: "Restless planner." },
  { name: "Wynn", role: "farmer", preference: "Prefers farming and foraging: likes a full granary.", personality: "Warm and worried." },
  { name: "Edda", role: "hunter", preference: "Prefers hunting and keeping the village safe from wild animals.", personality: "Watchful and brave." },
];

export function generateWorld(seed: number, villagers: VillagerSpec[] = DEFAULT_VILLAGERS): World {
  const { width, height } = CONFIG.world;
  const rng = new Rng(seed);
  const w = createEmptyWorld(seed, width, height, createWeather(rng));

  const water = valueNoise(seed + 1, 22);
  const water2 = valueNoise(seed + 2, 7);
  const forest = valueNoise(seed + 3, 14);
  const forest2 = valueNoise(seed + 4, 5);
  const rocky = valueNoise(seed + 5, 10);

  const G = TERRAIN.indexOf("grass");
  const W = TERRAIN.indexOf("water");
  const S = TERRAIN.indexOf("sand");

  // Terrain
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const wv = water(x, y) * 0.8 + water2(x, y) * 0.2;
      w.terrain[idx(w, x, y)] = wv < 0.2 ? W : wv < 0.24 ? S : G;
    }
  }

  // Features
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (terrainAt(w, x, y) !== "grass") continue;
      const f = forest(x, y) * 0.7 + forest2(x, y) * 0.3;
      const r = rocky(x, y);
      if (f > 0.62 && rng.chance(0.7)) setFeature(w, x, y, "tree", CONFIG.nodes.treeWood);
      else if (f > 0.5 && rng.chance(0.15)) setFeature(w, x, y, "tree", CONFIG.nodes.treeWood);
      else if (r > 0.78 && rng.chance(0.6)) setFeature(w, x, y, "rock", CONFIG.nodes.rockStone);
      else if (f > 0.4 && f < 0.6 && rng.chance(0.03)) setFeature(w, x, y, "bush", CONFIG.nodes.bushBerries);
      else if (rng.chance(0.004)) setFeature(w, x, y, "bush", CONFIG.nodes.bushBerries);
    }
  }

  w.center = chooseCenter(w);
  clearArea(w, w.center, 7);

  // Starting buildings around the shrine.
  const c = w.center;
  const placeNear = (type: BuildingType, dx: number, dy: number) => {
    const spot = findSpot(w, type, { x: c.x + dx, y: c.y + dy }, 6);
    if (!spot) throw new Error(`worldgen: no room for ${type}`);
    return addBuilding(w, type, spot.x, spot.y, true);
  };
  placeNear("shrine", -1, -1);
  const logPile = placeNear("log_pile", -4, 2);
  const stonePile = placeNear("stone_pile", -2, 3);
  const granary = placeNear("granary", 3, 2);
  placeNear("house", 3, -4);
  for (const [b, stock] of [
    [granary, CONFIG.startingStock.granary],
    [logPile, CONFIG.startingStock.log_pile],
    [stonePile, CONFIG.startingStock.stone_pile],
  ] as const) {
    for (const [item, n] of Object.entries(stock)) invAdd(b.stock, item as never, n ?? 0);
  }

  // Villagers in a ring around the centre.
  const faiths = rollFoundingFaiths(w.rng, villagers.length);
  const drives = rollFoundingDrives(w.rng, villagers.length);
  villagers.forEach((spec, i) => {
    const ang = (i / villagers.length) * Math.PI * 2;
    const spot = nearestPassable(w, { x: Math.round(c.x + Math.cos(ang) * 3), y: Math.round(c.y + Math.sin(ang) * 3) });
    const skills = spec.skills ?? rollSkills(w.rng, ROLE_SKILL[spec.role ?? ""] ?? "walking");
    newVillager(w, { ...spec, skills, faith: spec.faith ?? faiths[i], drive: spec.drive ?? drives[i], favourites: workOf(spec as never) === "building" ? rollFavourites(w.rng) : undefined }, spot, villagerColor(i));
  });
  spawnWildlife(w);

  return w;
}

/** Pick a grassy spot near the map middle with wood, stone, berries and water within reach. */
function chooseCenter(w: World): Vec {
  let best: Vec = { x: w.width >> 1, y: w.height >> 1 };
  let bestScore = -Infinity;
  for (let y = 20; y < w.height - 20; y += 4) {
    for (let x = 20; x < w.width - 20; x += 4) {
      let trees = 0, rocks = 0, bushes = 0, water = 0, blocked = 0;
      for (let dy = -22; dy <= 22; dy += 2) {
        for (let dx = -22; dx <= 22; dx += 2) {
          const xx = x + dx, yy = y + dy;
          if (!inBounds(w, xx, yy)) continue;
          const d = Math.hypot(dx, dy);
          if (d > 22) continue;
          if (d < 8 && (terrainAt(w, xx, yy) === "water" || featureAt(w, xx, yy) === "rock")) blocked++;
          const f = featureAt(w, xx, yy);
          if (f === "tree") trees++;
          else if (f === "rock") rocks++;
          else if (f === "bush") bushes++;
          if (terrainAt(w, xx, yy) === "water") water++;
        }
      }
      const score =
        Math.min(trees, 40) + Math.min(rocks, 15) * 2 + Math.min(bushes, 8) * 3 + Math.min(water, 10) * 1.5 -
        blocked * 10 -
        Math.hypot(x - w.width / 2, y - w.height / 2) * 0.5;
      if (score > bestScore) {
        bestScore = score;
        best = { x, y };
      }
    }
  }
  return best;
}

function clearArea(w: World, c: Vec, r: number) {
  for (let y = c.y - r; y <= c.y + r; y++) {
    for (let x = c.x - r; x <= c.x + r; x++) {
      if (!inBounds(w, x, y) || Math.hypot(x - c.x, y - c.y) > r) continue;
      if (featureAt(w, x, y) !== "bush") setFeature(w, x, y, "none");
      if (terrainAt(w, x, y) === "water") w.terrain[idx(w, x, y)] = TERRAIN.indexOf("grass");
    }
  }
}

/** Spiral search for a free footprint near a point. */
export function findSpot(w: World, type: BuildingType, near: Vec, radius: number): Vec | undefined {
  for (let r = 0; r <= radius; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = near.x + dx, y = near.y + dy;
        // Leave a 1-tile walkway around non-walkable buildings.
        if (canPlace(w, type, x, y) && hasMargin(w, type, x, y)) return { x, y };
      }
    }
  }
  return undefined;
}

function hasMargin(w: World, type: BuildingType, x: number, y: number): boolean {
  if (type === "palisade") return true;
  const { w: bw, h: bh } = BUILDINGS[type];
  for (let yy = y - 1; yy <= y + bh; yy++) {
    for (let xx = x - 1; xx <= x + bw; xx++) {
      if (xx >= x && xx < x + bw && yy >= y && yy < y + bh) continue;
      if (!inBounds(w, xx, yy)) return false;
      if (w.buildingAt[idx(w, xx, yy)]) return false;
    }
  }
  return true;
}

export function nearestPassable(w: World, p: Vec): Vec {
  for (let r = 0; r < 20; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (passable(w, p.x + dx, p.y + dy)) return { x: p.x + dx, y: p.y + dy };
      }
    }
  }
  return p;
}

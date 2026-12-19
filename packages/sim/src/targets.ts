import { BUILDING_TYPES, type Building, type BuildingType, type Vec } from "@avg/shared";
import { CONFIG } from "./config.ts";
import { findPath } from "./path.ts";
import {
  amountAt,
  buildingAtTile,
  featureAt,
  inBounds,
  terrainAt,
  tileOf,
  villagerByName,
  type Villager,
  type World,
} from "./world.ts";

export type TilePred = (x: number, y: number) => boolean;

export const SOURCE_PRED = {
  tree: (w: World): TilePred => (x, y) => featureAt(w, x, y) === "tree" && amountAt(w, x, y) > 0,
  rock: (w: World): TilePred => (x, y) => featureAt(w, x, y) === "rock" && amountAt(w, x, y) > 0,
  bush: (w: World): TilePred => (x, y) => featureAt(w, x, y) === "bush" && amountAt(w, x, y) > 0,
  sapling: (w: World): TilePred => (x, y) => featureAt(w, x, y) === "sapling",
  water: (w: World): TilePred => (x, y) => terrainAt(w, x, y) === "water",
} as const;
export type SourceKind = keyof typeof SOURCE_PRED;

/** First tile within one step (8-neighbourhood, including itself) matching pred. */
export function adjacentMatch(w: World, x: number, y: number, pred: TilePred): Vec | undefined {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (inBounds(w, xx, yy) && pred(xx, yy)) return { x: xx, y: yy };
    }
  }
  return undefined;
}

export interface Route {
  path: Vec[];
  /** The resource tile next to the destination, if any. */
  targetTile?: Vec;
  building?: Building;
  villager?: Villager;
  describe: string;
}

const MAX_SEARCH = 20000;

/** Walk to the nearest tile next to a resource source. */
export function routeToSource(w: World, v: Villager, kind: SourceKind, maxNodes = MAX_SEARCH): Route | undefined {
  const pred = SOURCE_PRED[kind](w);
  const path = findPath(w, tileOf(v.pos), (x, y) => adjacentMatch(w, x, y, pred) !== undefined, { maxNodes });
  if (!path) return undefined;
  const end = path[path.length - 1] ?? tileOf(v.pos);
  return { path, targetTile: adjacentMatch(w, end.x, end.y, pred), describe: `the nearest ${kind}` };
}

/** Walk to the nearest building satisfying a filter (standing on it if walkable, otherwise next to it). */
export function routeToBuilding(w: World, v: Villager, filter: (b: Building) => boolean, maxNodes = MAX_SEARCH): Route | undefined {
  let found: Building | undefined;
  const isGoal: TilePred = (x, y) => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const b = inBounds(w, x + dx, y + dy) ? buildingAtTile(w, x + dx, y + dy) : undefined;
        if (b && filter(b)) {
          found = b;
          return true;
        }
      }
    }
    return false;
  };
  const path = findPath(w, tileOf(v.pos), isGoal, { maxNodes });
  if (!path || !found) return undefined;
  return { path, building: found, describe: `the ${found.type.replace("_", " ")}` };
}

export function routeToVillager(w: World, v: Villager, other: Villager): Route | undefined {
  const t = tileOf(other.pos);
  const path = findPath(w, tileOf(v.pos), (x, y) => Math.max(Math.abs(x - t.x), Math.abs(y - t.y)) <= 1, {
    toward: t,
    maxNodes: MAX_SEARCH,
  });
  if (!path) return undefined;
  return { path, villager: other, describe: other.name };
}

export function routeToPoint(w: World, v: Villager, p: Vec, slack = 1, describe = `(${p.x},${p.y})`): Route | undefined {
  const path = findPath(w, tileOf(v.pos), (x, y) => Math.max(Math.abs(x - p.x), Math.abs(y - p.y)) <= slack, {
    toward: p,
    maxNodes: MAX_SEARCH,
  });
  if (!path) return undefined;
  return { path, describe };
}

const DIR_VEC: Record<string, Vec> = {
  N: { x: 0, y: -1 }, NE: { x: 1, y: -1 }, E: { x: 1, y: 0 }, SE: { x: 1, y: 1 },
  S: { x: 0, y: 1 }, SW: { x: -1, y: 1 }, W: { x: -1, y: 0 }, NW: { x: -1, y: -1 },
};

const isBuildingType = (s: string): s is BuildingType => (BUILDING_TYPES as readonly string[]).includes(s);

/**
 * Resolve a target spec into a route. Returns an error string the villager will see.
 * Specs: nearest:<kind>, building:<type>, villager:<name>, place:<name>, dir:<D>:<n>, pos:<x>,<y>
 */
export function resolveRoute(w: World, v: Villager, spec: string): Route | string {
  const [kindRaw, ...rest] = spec.split(":");
  const kind = (kindRaw ?? "").trim().toLowerCase();
  const arg = rest.join(":").trim();
  const argL = arg.toLowerCase().replace(/\s+/g, "_");
  switch (kind) {
    case "nearest":
    case "building": {
      if (argL in SOURCE_PRED && kind === "nearest") {
        return routeToSource(w, v, argL as SourceKind) ?? `No reachable ${arg} found.`;
      }
      if (argL === "villager") {
        const others = w.villagers.filter((o) => o.alive && o.id !== v.id);
        others.sort((a, b) => Math.hypot(a.pos.x - v.pos.x, a.pos.y - v.pos.y) - Math.hypot(b.pos.x - v.pos.x, b.pos.y - v.pos.y));
        const o = others[0];
        if (!o) return "There are no other villagers.";
        return routeToVillager(w, v, o) ?? `Cannot reach ${o.name}.`;
      }
      if (isBuildingType(argL)) {
        return routeToBuilding(w, v, (b) => b.type === argL) ?? `No reachable ${arg} found.`;
      }
      return `Unknown target "${arg}". Try tree, rock, bush, water, villager, or a building type.`;
    }
    case "villager": {
      const o = villagerByName(w, arg);
      if (!o) return `No living villager named "${arg}".`;
      if (o.id === v.id) return "That is you.";
      return routeToVillager(w, v, o) ?? `Cannot reach ${o.name}.`;
    }
    case "place": {
      const p = w.places.find((pl) => pl.name.toLowerCase() === arg.toLowerCase());
      if (!p || !v.knownPlaces.has(p.name)) return `You don't know a place called "${arg}".`;
      return routeToPoint(w, v, p.pos, 2, p.name) ?? `Cannot reach ${p.name}.`;
    }
    case "dir": {
      const [d, nRaw] = arg.split(":");
      const dv = DIR_VEC[(d ?? "").toUpperCase()];
      const n = Math.max(1, Math.min(40, Number(nRaw) || 5));
      if (!dv) return `Unknown direction "${d}". Use N, NE, E, SE, S, SW, W or NW.`;
      const t = tileOf(v.pos);
      const p = clampToMap(w, { x: t.x + dv.x * n, y: t.y + dv.y * n });
      return routeToPoint(w, v, p, 2, `${n} tiles ${d}`) ?? `Cannot walk ${d} from here.`;
    }
    case "pos": {
      const [xs, ys] = arg.split(",");
      const p = clampToMap(w, { x: Math.round(Number(xs)), y: Math.round(Number(ys)) });
      if (Number.isNaN(p.x) || Number.isNaN(p.y)) return `Bad position "${arg}".`;
      return routeToPoint(w, v, p, 1) ?? `Cannot reach (${p.x},${p.y}).`;
    }
    case "here":
      return { path: [], describe: "here" };
    default:
      return `Unknown target "${spec}". Use nearest:<thing>, building:<type>, villager:<name>, place:<name> or dir:<N|E|S|W...>:<tiles>.`;
  }
}

/** Resolve a target spec into a map point without walking (used for placing blueprints). */
export function resolvePoint(w: World, v: Villager, spec: string): Vec | string {
  const t = tileOf(v.pos);
  const [kindRaw, ...rest] = spec.split(":");
  const kind = (kindRaw ?? "").trim().toLowerCase();
  const arg = rest.join(":").trim();
  if (kind === "here" || spec.trim() === "") return t;
  if (kind === "dir") {
    const [d, nRaw] = arg.split(":");
    const dv = DIR_VEC[(d ?? "").toUpperCase()];
    if (!dv) return `Unknown direction "${d}".`;
    const n = Math.max(1, Math.min(CONFIG.villager.viewRadius, Number(nRaw) || 3));
    return clampToMap(w, { x: t.x + dv.x * n, y: t.y + dv.y * n });
  }
  if (kind === "pos") {
    const [xs, ys] = arg.split(",");
    const p = { x: Math.round(Number(xs)), y: Math.round(Number(ys)) };
    if (Number.isNaN(p.x) || Number.isNaN(p.y)) return `Bad position "${arg}".`;
    return clampToMap(w, p);
  }
  if (kind === "place") {
    const p = w.places.find((pl) => pl.name.toLowerCase() === arg.toLowerCase());
    if (!p || !v.knownPlaces.has(p.name)) return `You don't know a place called "${arg}".`;
    return p.pos;
  }
  // For anything else, use where the route would end.
  const r = resolveRoute(w, v, spec);
  if (typeof r === "string") return r;
  return r.path[r.path.length - 1] ?? t;
}

function clampToMap(w: World, p: Vec): Vec {
  return { x: Math.max(0, Math.min(w.width - 1, p.x)), y: Math.max(0, Math.min(w.height - 1, p.y)) };
}

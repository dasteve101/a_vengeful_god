import type { BuildingType, Inventory, Item, MemoryEntry, Belief, Vec } from "@avg/shared";
import { ritualInfo, shrineAvailable, type RitualInfo } from "./ritual.ts";
import { describeFavourites, describeSkills } from "./skills.ts";
import { faithOf } from "./faith.ts";
import { driveOf } from "./drive.ts";
import { coldPerMinute } from "./tick.ts";
import { BUILDINGS, CONFIG, MINUTES_PER_DAY, MINUTES_PER_TICK } from "./config.ts";
import { helpersOn } from "./actions.ts";
import { restingInBed } from "./world.ts";
import { fireNear } from "./fire.ts";
import { realSecondsToTicks } from "./config.ts";
import {
  amountAt,
  buildingCenter,
  clock,
  compass,
  dayNumber,
  dist,
  distToBuilding,
  featureAt,
  freeBeds,
  inBounds,
  invAdd,
  invCount,
  isNight,
  livingVillagers,
  terrainAt,
  tileOf,
  type Villager,
  type World,
} from "./world.ts";

export interface SeenResource {
  kind: "tree" | "rock" | "bush" | "water";
  count: number;
  nearest: number;
  dir: string;
}

export interface SeenAnimal {
  kind: string;
  count: number;
  nearest: number;
  dir: string;
  /** Names of villagers these animals are going after. */
  hunting: string[];
}

export interface SeenBuilding {
  type: BuildingType;
  dist: number;
  dir: string;
  complete: boolean;
  stock?: Inventory;
  needs?: Inventory;
  workLeftMinutes?: number;
  helpers?: number;
  freeBeds?: number;
  crop?: string;
  /** A finished shrine: can it still hold a ritual today? */
  ritualFree?: boolean;
}

export interface SeenVillager {
  name: string;
  dist: number;
  dir: string;
  health: number;
  hunger: number;
  energy: number;
  warmth: number;
  doing: string;
  preference: string;
  carrying: Inventory;
  asleep: boolean;
}

export interface VillageSummary {
  population: number;
  beds: number;
  /** Beds nobody is sleeping in right now. */
  freeBeds: number;
  houses: number;
  /** Completed buildings of each type. */
  built: Partial<Record<BuildingType, number>>;
  /** Completed shrines. */
  shrines: number;
  /** Completed witch huts, and how many have nobody being healed in them. */
  witchHuts: number;
  witchHutsFree: number;
  /** Each kind of store: how many, how full. */
  storage: Record<"granary" | "log_pile" | "stone_pile", { count: number; stored: number; capacity: number }>;
  farms: { total: number; empty: number; growing: number; ripe: number };
  stores: Inventory;
  /** Days the stored food lasts at current population. */
  foodDays: number;
  /** Who is doing what, by job. */
  jobs: Record<string, string[]>;
  blueprints: { type: BuildingType; needs: Inventory; helpers: number; workLeft: number }[];
}

export interface Observation {
  name: string;
  preference: string;
  personality: string;
  /** "Builds at 0.9× speed"… */
  abilities: string[];
  /** How they feel about the Watcher, as told to them. */
  faith: string;
  /** What they want for the village, as told to them (if anything). */
  drive?: string;
  self: {
    health: number;
    hunger: number;
    energy: number;
    warmth: number;
    inventory: Inventory;
    carryLeft: number;
    doing: string;
    asleep: boolean;
    inBed: boolean;
    pos: Vec;
    saySecondsLeft: number;
    /** Losing warmth where they are: game hours until it reaches 0 at this rate. */
    freezeHours?: number;
  };
  day: number;
  clock: string;
  night: boolean;
  weather: string;
  wind: string;
  resources: SeenResource[];
  buildings: SeenBuilding[];
  villagers: SeenVillager[];
  animals: SeenAnimal[];
  fire?: { count: number; nearest: number; dir: string; what: string[] };
  /** Kinds of animal attacking you right now. */
  attackedBy: string[];
  places: { name: string; dist: number; dir: string }[];
  recent: MemoryEntry[];
  divineWords: MemoryEntry[];
  notes: string[];
  beliefs: Belief[];
  village: VillageSummary;
  /** The shrine ritual (once a day), unless the village can't hold one at all. */
  ritual?: RitualInfo;
  triggers: string[];
  /** Their thought at their last decision. */
  thinking?: { text: string; tick: number };
}

const r = Math.round;

export function jobOf(v: Villager): string {
  if (v.asleep) return "sleeping";
  const a = v.task?.action;
  if (!a) return "idle";
  switch (a.type) {
    case "gather":
      return a.resource === "berries" ? "food" : a.resource;
    case "deposit":
    case "take":
      return a.item === "wood" || a.item === "stone" ? a.item : "food";
    case "plant":
    case "harvest":
      return "food";
    case "build":
    case "place_blueprint":
      return "building";
    case "attend_ritual":
      return "worship";
    case "eat":
      return "eating";
    case "hunt":
      return "hunting";
    case "douse":
      return "firefighting";
    case "flee":
      return "fleeing";
    case "shelter":
      return "sheltering";
    case "heal":
      return "healing";
    default:
      return "other";
  }
}

export function villageSummary(w: World): VillageSummary {
  const living = livingVillagers(w);
  const stores: Inventory = {};
  let beds = 0, houses = 0, freeBedCount = 0, shrines = 0, witchHuts = 0, witchHutsFree = 0;
  const storage: VillageSummary["storage"] = {
    granary: { count: 0, stored: 0, capacity: 0 },
    log_pile: { count: 0, stored: 0, capacity: 0 },
    stone_pile: { count: 0, stored: 0, capacity: 0 },
  };
  const farms = { total: 0, empty: 0, growing: 0, ripe: 0 };
  const blueprints: VillageSummary["blueprints"] = [];
  const built: VillageSummary["built"] = {};
  for (const b of w.buildings.values()) {
    if (!b.complete) {
      blueprints.push({ type: b.type, needs: { ...b.needs }, helpers: helpersOn(w, b), workLeft: Math.ceil(b.workLeft) });
      continue;
    }
    built[b.type] = (built[b.type] ?? 0) + 1;
    if (BUILDINGS[b.type].stores) for (const [k, n] of Object.entries(b.stock)) invAdd(stores, k as Item, n ?? 0);
    if (b.type === "house") {
      houses++;
      beds += BUILDINGS.house.beds ?? 0;
      freeBedCount += freeBeds(b);
    }
    if (b.type === "shrine") shrines++;
    if (b.type === "witch_hut") {
      witchHuts++;
      if (!living.some((o) => o.task?.action.type === "heal" && o.task.buildingId === b.id && o.task.phase === "work")) witchHutsFree++;
    }
    if (b.type === "granary" || b.type === "log_pile" || b.type === "stone_pile") {
      const s = storage[b.type];
      s.count++;
      s.capacity += BUILDINGS[b.type].capacity ?? 0;
      s.stored += Object.values(b.stock).reduce((a, n) => a + (n ?? 0), 0);
    }
    if (b.type === "farm") {
      farms.total++;
      farms[b.crop?.stage ?? "empty"]++;
    }
  }
  const foodValue =
    invCount(stores, "berries") * (CONFIG.food.berries ?? 0) +
    invCount(stores, "grain") * (CONFIG.food.grain ?? 0) +
    invCount(stores, "meat") * (CONFIG.food.meat ?? 0);
  const needPerDay = Math.max(1, living.length) * CONFIG.needs.hungerPerDay;
  const jobs: Record<string, string[]> = { wood: [], stone: [], food: [], hunting: [], building: [], worship: [] };
  for (const v of living) {
    const j = jobOf(v);
    (jobs[j] ??= []).push(v.name);
  }
  return {
    population: living.length,
    beds,
    freeBeds: freeBedCount,
    houses,
    built,
    shrines,
    witchHuts,
    witchHutsFree,
    storage,
    farms,
    stores,
    foodDays: Math.round((foodValue / needPerDay) * 10) / 10,
    jobs,
    blueprints,
  };
}

export function observe(w: World, v: Villager): Observation {
  const view = CONFIG.villager.viewRadius;
  const here = tileOf(v.pos);

  // Resources in view, grouped by kind.
  const res = new Map<SeenResource["kind"], SeenResource>();
  for (let dy = -view; dy <= view; dy++) {
    for (let dx = -view; dx <= view; dx++) {
      const x = here.x + dx, y = here.y + dy;
      if (!inBounds(w, x, y)) continue;
      const d = Math.hypot(dx, dy);
      if (d > view) continue;
      let kind: SeenResource["kind"] | undefined;
      const f = featureAt(w, x, y);
      if ((f === "tree" || f === "rock" || f === "bush") && amountAt(w, x, y) > 0) kind = f;
      else if (terrainAt(w, x, y) === "water") kind = "water";
      if (!kind) continue;
      const cur = res.get(kind);
      if (!cur) res.set(kind, { kind, count: 1, nearest: r(d), dir: compass(here, { x, y }) });
      else {
        cur.count++;
        if (d < cur.nearest) {
          cur.nearest = r(d);
          cur.dir = compass(here, { x, y });
        }
      }
    }
  }

  const buildings: SeenBuilding[] = [];
  for (const b of w.buildings.values()) {
    const d = distToBuilding(v.pos, b);
    if (d > view) continue;
    const sb: SeenBuilding = { type: b.type, dist: r(d), dir: compass(v.pos, buildingCenter(b)), complete: b.complete };
    if (!b.complete) {
      sb.needs = { ...b.needs };
      sb.workLeftMinutes = r(b.workLeft);
      sb.helpers = helpersOn(w, b);
    }
    if (BUILDINGS[b.type].stores) sb.stock = { ...b.stock };
    if (b.type === "house") sb.freeBeds = freeBeds(b);
    if (b.type === "shrine" && b.complete) sb.ritualFree = shrineAvailable(w, b);
    if (b.crop) sb.crop = b.crop.stage === "growing" ? `growing ${r(b.crop.progress * 100)}%` : b.crop.stage;
    buildings.push(sb);
  }
  buildings.sort((a, b) => a.dist - b.dist);

  const villagers: SeenVillager[] = livingVillagers(w)
    .filter((o) => o.id !== v.id && dist(o.pos, v.pos) <= view)
    .map((o) => ({
      name: o.name,
      dist: r(dist(o.pos, v.pos)),
      dir: compass(v.pos, o.pos),
      health: r(o.health),
      hunger: r(o.hunger),
      energy: r(o.energy),
      warmth: r(o.warmth),
      doing: o.asleep ? "sleeping" : (o.task?.label ?? "idle"),
      preference: o.preference,
      carrying: { ...o.inventory },
      asleep: o.asleep,
    }))
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 6);

  const animals = new Map<string, SeenAnimal>();
  const attackedBy: string[] = [];
  for (const a of w.animals) {
    const d = dist(a.pos, v.pos);
    if (d > view) continue;
    let s = animals.get(a.kind);
    if (!s) animals.set(a.kind, (s = { kind: a.kind, count: 0, nearest: Infinity, dir: "", hunting: [] }));
    s.count++;
    if (d < s.nearest) {
      s.nearest = r(d);
      s.dir = compass(v.pos, a.pos);
    }
    if (a.state === "hunt" && a.targetId !== undefined) {
      const prey = w.villagers.find((x) => x.id === a.targetId);
      if (prey && !s.hunting.includes(prey.id === v.id ? "YOU" : prey.name)) s.hunting.push(prey.id === v.id ? "YOU" : prey.name);
      if (prey?.id === v.id && d < 1.5 && !attackedBy.includes(a.kind)) attackedBy.push(a.kind);
    }
  }
  const f = fireNear(w, v.pos, view);

  const places = w.places
    .filter((p) => v.knownPlaces.has(p.name))
    .map((p) => ({ name: p.name, dist: r(dist(here, p.pos)), dir: compass(here, p.pos) }));

  const cd = realSecondsToTicks(CONFIG.villager.sayCooldownSeconds) - (w.tick - v.lastSayTick);

  return {
    name: v.name,
    preference: v.preference,
    personality: v.personality,
    abilities: [...describeSkills(v.skills), ...(describeFavourites(v.favourites) ? [describeFavourites(v.favourites)!] : [])],
    faith: faithOf(v).prompt,
    drive: driveOf(v)?.prompt,
    self: {
      health: r(v.health),
      hunger: r(v.hunger),
      energy: r(v.energy),
      warmth: r(v.warmth),
      inventory: { ...v.inventory },
      carryLeft: CONFIG.villager.carryCapacity - Object.values(v.inventory).reduce((a, b) => a + (b ?? 0), 0),
      doing: v.asleep ? "sleeping" : (v.task?.label ?? "idle"),
      asleep: v.asleep,
      inBed: v.bedId !== undefined,
      pos: here,
      saySecondsLeft: Math.max(0, Math.ceil(cd / 10)),
      freezeHours: (() => {
        const c = coldPerMinute(w, v);
        return c > 0 ? Math.round((v.warmth / c / 60) * 10) / 10 : undefined;
      })(),
    },
    day: dayNumber(w),
    clock: clock(w),
    night: isNight(w),
    weather: w.weather.current,
    wind: `${w.weather.windStrength > 0.6 ? "strong" : w.weather.windStrength > 0.3 ? "moderate" : "light"}`,
    resources: [...res.values()],
    buildings,
    villagers,
    animals: [...animals.values()].sort((a, b) => a.nearest - b.nearest),
    fire: f.count && f.at ? { count: f.count, nearest: r(f.nearest), dir: compass(v.pos, f.at), what: f.what } : undefined,
    attackedBy,
    places,
    recent: [...v.recent],
    divineWords: [...v.divineWords],
    notes: [...v.notes],
    beliefs: [...v.beliefs],
    village: villageSummary(w),
    ritual: (() => {
      const ri = ritualInfo(w);
      return ri.blocked ? undefined : ri;
    })(),
    triggers: [...v.triggers],
    ...(v.thinking ? { thinking: { ...v.thinking } } : {}),
  };
}

/** Villagers waiting for a decision. */
export function wantingDecision(w: World): Villager[] {
  // Too exhausted to get up, or asleep in a bed and not yet fully rested: they aren't asked
  // anything until then (their triggers wait), unless someone asks for their bed.
  return w.villagers.filter(
    (v) =>
      v.alive && v.wantsDecision && w.tick >= v.decisionNotBefore &&
      !(v.asleep && v.energy < CONFIG.needs.exhaustedBelow) &&
      !(restingInBed(v) && !v.bedRequest),
  );
}

/**
 * Take a villager's observation for a decision and clear its pending triggers.
 * Triggers arriving after this will request another decision.
 */
export function takeObservation(w: World, v: Villager): Observation {
  const obs = observe(w, v);
  v.wantsDecision = false;
  v.triggers = [];
  v.lastDecisionTick = w.tick;
  return obs;
}

export const minutesToDays = (m: number) => m / MINUTES_PER_DAY;

export interface DayPopulation {
  /** Day number (0 = the first day). */
  day: number;
  /** Living villagers at the end of the day (now, for today). */
  population: number;
  births: number;
  deaths: number;
}

/**
 * Population at the end of each day so far, rebuilt from when each villager appeared and died
 * (so it works for any save). Founders (there from the start) are not counted as births.
 */
export function populationHistory(w: World): DayPopulation[] {
  const tickOfMinute = (m: number) => (m - CONFIG.time.startMinute) / MINUTES_PER_TICK;
  const today = dayNumber(w);
  const out: DayPopulation[] = [];
  for (let d = 0; d <= today; d++) {
    const start = tickOfMinute(d * MINUTES_PER_DAY), end = Math.min(w.tick, tickOfMinute((d + 1) * MINUTES_PER_DAY));
    let population = 0, births = 0, deaths = 0;
    for (const v of w.villagers) {
      const died = v.alive ? undefined : v.diedTick;
      if (v.bornTick <= end && (died === undefined || died > end)) population++;
      if (v.bornTick > 0 && v.bornTick > start && v.bornTick <= end) births++;
      if (died !== undefined && died > start && died <= end) deaths++;
    }
    out.push({ day: d, population, births, deaths });
  }
  return out;
}

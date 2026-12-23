import {
  FEATURES,
  TERRAIN,
  type Action,
  type Animal,
  type Belief,
  type PendingReflection,
  type Building,
  type BuildingType,
  type Feature,
  type Inventory,
  type Item,
  type MemoryEntry,
  type Place,
  type Terrain,
  type Vec,
  type WeatherState,
  type WorldEvent,
  type WorldEventKind,
  type RitualState,
  type Skills,
  type Faith,
  type Drive,
} from "@avg/shared";
import { FAITH } from "./faith.ts";
import { BUILDINGS, CONFIG, MINUTES_PER_DAY, MINUTES_PER_TICK } from "./config.ts";
import { Rng } from "./rng.ts";

/** Per-action working state. Each action handler uses the fields it needs. */
export interface Task {
  action: Action;
  label: string;
  /** Remaining waypoints (tile coords) to walk. */
  path: Vec[];
  /** Resource tile or other tile being worked on. */
  targetTile?: Vec;
  /** Building currently walked to / worked at. */
  buildingId?: number;
  /** For `build`: the construction site (buildingId may point at a store while fetching). */
  siteId?: number;
  /** For `build`: fetching materials from a store, or delivering them to the site.
   *  For `douse`: fetching water, or carrying it to the fire. */
  stage?: "fetch" | "deliver";
  /** For `hunt`: the animal being chased. */
  animalId?: number;
  villagerId?: number;
  /** Accumulated game minutes of work on the current unit. */
  progress: number;
  /** Units produced/transferred so far. */
  count: number;
  /** Tick of the last re-path (for moving targets). */
  repathTick: number;
  phase: "walk" | "work";
  startedTick: number;
  untilTick?: number;
  /** For `attend_ritual`: when they reached the shrine (the first two become founders). */
  arrivedTick?: number;
  /** For `sleep`: lying on the floor inside the house (buildingId) with no bed: out of the cold, but no bed's rest. */
  onFloor?: boolean;
}

/** What a villager remembers of turns that have been let go of, in their own words. */
export interface Memory {
  diary: { when: string; text: string }[];
  people: Record<string, string>;
  lessons: string[];
  plan: string;
}

/** A villager's running conversation with the model (see brain/chat.ts). Kept here so it is saved with them. */
export interface Mind {
  /** What they wrote down when older turns were let go of. */
  memory?: Memory;
  /** What they were told, and the reply they gave, oldest first. */
  turns: { id: number; told: string; chose: string }[];
  /** The last thing said about each subject, and in which turn. */
  told: Record<string, { line: string; turn: number }>;
  /** Recent events they have been told of. */
  heard: string[];
  nextTurn: number;
  /** Tokens in the conversation at the last reply (0 = not known). */
  tokens: number;
}

export interface Villager {
  id: number;
  name: string;
  color: string;
  /** Continuous position in tile units (tile centre = x + 0.5). */
  pos: Vec;
  alive: boolean;
  causeOfDeath?: string;
  /** Tick of death (the gravestone shows for a while after). */
  diedTick?: number;
  health: number;
  hunger: number;
  energy: number;
  warmth: number;
  inventory: Inventory;
  preference: string;
  personality: string;
  role: string;
  /** Speed multipliers for work they are better or worse at (missing = 1). */
  skills: Skills;
  /** How much they care about the Watcher. */
  faith: Faith;
  /** What they want for the village, if anything in particular. */
  drive?: Drive;
  /** Builders: building types they especially like (and build a little faster). */
  favourites?: BuildingType[];
  /** Last time their drive nudged them (see drive.ts). */
  lastUrgeTick?: number;
  /** Fainted from hunger already (until they eat). */
  fainted?: boolean;
  /** Someone sheltering in the house asked for this sleeper's bed; answered by their next decision. */
  bedRequest?: { fromId: number; tick: number };
  /** Energy before this tick's update (to notice crossing a threshold). */
  lastEnergy?: number;
  /** Who they last failed to agree with at the ritual, and when. */
  ritualFailedWith?: { id: number; tick: number };
  beliefs: Belief[];
  notes: string[];
  recent: MemoryEntry[];
  /** Messages the Watcher spoke to this villager; kept apart so they don't scroll away. */
  divineWords: MemoryEntry[];
  /** Place names this villager knows. */
  knownPlaces: Set<string>;
  asleep: boolean;
  /** Divine warmth: no cold until this tick. */
  warmUntilTick?: number;
  /** House id while sleeping in a bed. */
  bedId?: number;
  task: Task | null;
  thought: string;
  /** Their thought at their last decision (their own words), and when: shown in their next prompt. */
  thinking?: { text: string; tick: number };
  mind?: Mind;
  lastSayTick: number;
  /** Decision bookkeeping. */
  wantsDecision: boolean;
  triggers: string[];
  lastDecisionTick: number;
  /** No new decision before this tick (short pause after a failure). */
  decisionNotBefore: number;
  /** Lowest need-alert thresholds already announced (reset when need recovers). */
  hungerAlert: number;
  energyAlert: number;
  warmthAlert: number;
  /** Tick when the villager started carrying meat (it rots after a while). */
  meatSince?: number;
  /** Last tick a danger (animal, fire) triggered a decision, to avoid spamming. */
  dangerTick?: number;
  /** Divine acts experienced but not yet reflected on (oldest first). */
  reflections: PendingReflection[];
  /** Last tick an animal bit this villager. */
  attackedTick?: number;
  /** Last tick seeing a fire triggered a decision. */
  fireTick?: number;
  bornTick: number;
}

export interface World {
  seed: number;
  rng: Rng;
  tick: number;
  width: number;
  height: number;
  terrain: Uint8Array;
  feature: Uint8Array;
  /** Units of resource left on the tile's feature. */
  amount: Uint8Array;
  /** Game minutes until a feature regrows (bush refill, sapling → tree). */
  regrow: Float32Array;
  /** Building id occupying the tile, 0 if none. */
  buildingAt: Int32Array;
  buildings: Map<number, Building>;
  villagers: Villager[];
  animals: Animal[];
  /** Game minutes each tile has left to burn (0 = not burning). */
  fire: Float32Array;
  /** Indices of burning tiles. */
  burning: number[];
  /** Day number of the last night wolves were considered. */
  wolfNight?: number;
  places: Place[];
  weather: WeatherState;
  events: WorldEvent[];
  /** Village centre (the shrine). */
  center: Vec;
  nextId: number;
  eventSeq: number;
  /** True once the founders' names and personalities have been invented by the model. */
  named?: boolean;
  /** A shrine ritual waiting to be talked through and judged by the Watcher. */
  ritual?: RitualState;
}

// ---------- Grid helpers ----------

export const idx = (w: World, x: number, y: number) => y * w.width + x;
export const inBounds = (w: World, x: number, y: number) => x >= 0 && y >= 0 && x < w.width && y < w.height;

export const terrainAt = (w: World, x: number, y: number): Terrain => TERRAIN[w.terrain[idx(w, x, y)] ?? 0] ?? "grass";
export const featureAt = (w: World, x: number, y: number): Feature => FEATURES[w.feature[idx(w, x, y)] ?? 0] ?? "none";
export const setFeature = (w: World, x: number, y: number, f: Feature, amount = 0) => {
  const i = idx(w, x, y);
  w.feature[i] = FEATURES.indexOf(f);
  w.amount[i] = amount;
};
export const amountAt = (w: World, x: number, y: number) => w.amount[idx(w, x, y)] ?? 0;
export const buildingAtTile = (w: World, x: number, y: number): Building | undefined => {
  const id = w.buildingAt[idx(w, x, y)] ?? 0;
  return id ? w.buildings.get(id) : undefined;
};

/** Buildings villagers can walk across. */
const WALKABLE_BUILDINGS = new Set<BuildingType>(["farm"]);

export function passable(w: World, x: number, y: number): boolean {
  if (!inBounds(w, x, y)) return false;
  const t = terrainAt(w, x, y);
  if (t === "water") return false;
  const f = featureAt(w, x, y);
  if (f === "tree" || f === "rock") return false;
  const b = buildingAtTile(w, x, y);
  if (b && !WALKABLE_BUILDINGS.has(b.type)) return false;
  return true;
}

/** Where an animal can go: wolves slip through trees and over rocks; water and buildings still stop them. */
export function animalPassable(w: World, kind: string, x: number, y: number): boolean {
  if (kind !== "wolf") return passable(w, x, y);
  if (!inBounds(w, x, y) || terrainAt(w, x, y) === "water") return false;
  const b = buildingAtTile(w, x, y);
  return !b || WALKABLE_BUILDINGS.has(b.type);
}

export const tileOf = (p: Vec): Vec => ({ x: Math.floor(p.x), y: Math.floor(p.y) });
export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** Distance from a point to the nearest tile of a building footprint. */
export function distToBuilding(p: Vec, b: Building): number {
  const cx = Math.max(b.pos.x, Math.min(p.x, b.pos.x + b.w - 1));
  const cy = Math.max(b.pos.y, Math.min(p.y, b.pos.y + b.h - 1));
  return Math.hypot(p.x - cx, p.y - cy);
}

export function buildingCenter(b: Building): Vec {
  return { x: b.pos.x + b.w / 2, y: b.pos.y + b.h / 2 };
}

const DIRS = ["E", "SE", "S", "SW", "W", "NW", "N", "NE"] as const;
/** Compass direction from a to b (y grows southwards). */
export function compass(a: Vec, b: Vec): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return "here";
  const ang = Math.atan2(dy, dx);
  const i = Math.round(ang / (Math.PI / 4));
  return DIRS[(i + 8) % 8] ?? "E";
}

// ---------- Time ----------

export function totalMinutes(w: World): number {
  return CONFIG.time.startMinute + w.tick * MINUTES_PER_TICK;
}
export function dayNumber(w: World): number {
  return Math.floor(totalMinutes(w) / MINUTES_PER_DAY);
}
export function minuteOfDay(w: World): number {
  return totalMinutes(w) % MINUTES_PER_DAY;
}
export function clock(w: World): string {
  const m = Math.floor(minuteOfDay(w));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
export function isNight(w: World): boolean {
  const m = minuteOfDay(w);
  return m >= CONFIG.time.nightStart || m < CONFIG.time.nightEnd;
}

// ---------- Inventory helpers ----------

export const invCount = (inv: Inventory, item: Item) => inv[item] ?? 0;
export const invTotal = (inv: Inventory) => Object.values(inv).reduce((a, b) => a + (b ?? 0), 0);
export function invAdd(inv: Inventory, item: Item, n: number) {
  const v = (inv[item] ?? 0) + n;
  if (v <= 0) delete inv[item];
  else inv[item] = v;
}
export function invString(inv: Inventory): string {
  const parts = Object.entries(inv)
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([k, n]) => `${n} ${k}`);
  return parts.length ? parts.join(", ") : "nothing";
}

// ---------- Buildings ----------

export function storesItem(b: Building, item: Item): boolean {
  return b.complete && (BUILDINGS[b.type].stores?.includes(item) ?? false);
}
export function storeSpace(b: Building): number {
  return Math.max(0, (BUILDINGS[b.type].capacity ?? 0) - invTotal(b.stock));
}
/**
 * Asleep in a house bed, not yet fully rested and not starving: left to sleep (not asked
 * anything unless someone asks for the bed).
 */
export function restingInBed(v: Villager): boolean {
  return v.asleep && v.bedId !== undefined && v.energy < 100 && v.hunger < CONFIG.needs.hungerAlerts[1]!; // 80: starving
}

export function freeBeds(b: Building): number {
  if (!b.complete) return 0;
  return (BUILDINGS[b.type].beds ?? 0) - b.sleepers.length;
}

export function canPlace(w: World, type: BuildingType, x: number, y: number): boolean {
  const spec = BUILDINGS[type];
  for (let yy = y; yy < y + spec.h; yy++) {
    for (let xx = x; xx < x + spec.w; xx++) {
      if (!inBounds(w, xx, yy)) return false;
      const t = terrainAt(w, xx, yy);
      if (t === "water") return false;
      if (featureAt(w, xx, yy) !== "none") return false;
      if (buildingAtTile(w, xx, yy)) return false;
      if (w.villagers.some((v) => v.alive && Math.floor(v.pos.x) === xx && Math.floor(v.pos.y) === yy)) return false;
    }
  }
  return true;
}

export function addBuilding(w: World, type: BuildingType, x: number, y: number, complete: boolean): Building {
  const spec = BUILDINGS[type];
  const b: Building = {
    id: w.nextId++,
    type,
    pos: { x, y },
    w: spec.w,
    h: spec.h,
    needs: complete ? {} : { ...spec.cost },
    workLeft: complete ? 0 : spec.work,
    complete,
    stock: {},
    sleepers: [],
  };
  if (type === "farm") b.crop = { stage: "empty" };
  w.buildings.set(b.id, b);
  for (let yy = y; yy < y + spec.h; yy++) {
    for (let xx = x; xx < x + spec.w; xx++) {
      w.buildingAt[idx(w, xx, yy)] = b.id;
      // Building on dirt looks nicer; farms become dirt.
      if (type === "farm") w.terrain[idx(w, xx, yy)] = TERRAIN.indexOf("dirt");
    }
  }
  return b;
}

// ---------- Events and memory ----------

const MAX_EVENTS = 1000;

export function logEvent(w: World, kind: WorldEventKind, text: string, extra: Partial<WorldEvent> = {}) {
  w.events.push({ seq: w.eventSeq++, tick: w.tick, kind, text, ...extra });
  if (w.events.length > MAX_EVENTS) w.events.splice(0, w.events.length - MAX_EVENTS);
}

export function remember(w: World, v: Villager, text: string) {
  v.recent.push({ tick: w.tick, text });
  if (v.recent.length > CONFIG.villager.recentMemory) v.recent.shift();
}

/**
 * Ask the brain for a new decision, with a reason it will see in the prompt. A reminder that
 * is given again and again takes the place of the last one (matching `instead`) if they haven't seen it yet.
 */
export function trigger(v: Villager, reason: string, instead?: RegExp) {
  if (!v.alive) return;
  v.wantsDecision = true;
  if (instead) v.triggers = v.triggers.filter((t) => !instead.test(t));
  if (!v.triggers.includes(reason)) v.triggers.push(reason);
  if (v.triggers.length > 6) v.triggers.shift();
}

export function villagerByName(w: World, name: string): Villager | undefined {
  const n = name.trim().toLowerCase();
  return w.villagers.find((v) => v.alive && v.name.toLowerCase() === n);
}

export function livingVillagers(w: World): Villager[] {
  return w.villagers.filter((v) => v.alive);
}

export function newVillager(
  w: World,
  spec: { name: string; preference: string; personality: string; role?: string; skills?: Skills; faith?: Faith; drive?: Drive; favourites?: BuildingType[] },
  pos: Vec,
  color: string,
): Villager {
  const v: Villager = {
    id: w.nextId++,
    name: spec.name,
    color,
    pos: { x: pos.x + 0.5, y: pos.y + 0.5 },
    alive: true,
    health: 100,
    hunger: 20,
    energy: 90,
    warmth: 100,
    inventory: {},
    preference: spec.preference,
    personality: spec.personality,
    role: spec.role ?? "villager",
    skills: { ...spec.skills },
    faith: spec.faith ?? "faithful",
    ...(spec.drive ? { drive: spec.drive } : {}),
    ...(spec.favourites?.length ? { favourites: spec.favourites } : {}),
    beliefs: [],
    reflections: [],
    notes: [],
    recent: [],
    divineWords: [],
    knownPlaces: new Set(),
    asleep: false,
    task: null,
    thought: "",
    lastSayTick: -1e9,
    wantsDecision: true,
    triggers: ["You have just arrived in the village."],
    lastDecisionTick: w.tick,
    decisionNotBefore: 0,
    hungerAlert: 101,
    energyAlert: 101,
    warmthAlert: 101,
    bornTick: w.tick,
  };
  w.villagers.push(v);
  return v;
}

/** Distinct, readable colours for up to ~50 villagers (golden-angle hues). */
export function villagerColor(index: number): string {
  const hue = (index * 137.508) % 360;
  const light = [62, 50, 72][index % 3] ?? 60;
  const sat = [75, 85, 65][Math.floor(index / 3) % 3] ?? 75;
  return hslToHex(hue, sat, light);
}

function hslToHex(h: number, s: number, l: number): string {
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const hex = (x: number) =>
    Math.round(x * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}

export function createEmptyWorld(seed: number, width: number, height: number, weather: WeatherState): World {
  const n = width * height;
  return {
    seed,
    rng: new Rng(seed ^ 0x9e3779b9),
    tick: 0,
    width,
    height,
    terrain: new Uint8Array(n),
    feature: new Uint8Array(n),
    amount: new Uint8Array(n),
    regrow: new Float32Array(n),
    buildingAt: new Int32Array(n),
    buildings: new Map(),
    villagers: [],
    animals: [],
    fire: new Float32Array(n),
    burning: [],
    places: [],
    weather,
    events: [],
    center: { x: 0, y: 0 },
    nextId: 1,
    eventSeq: 0,
  };
}

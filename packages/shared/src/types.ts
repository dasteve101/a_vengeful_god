// Shared vocabulary for sim, server and client.

export interface Vec {
  x: number;
  y: number;
}

// ---------- Terrain and features ----------

export const TERRAIN = ["grass", "water", "dirt", "sand", "ash"] as const;
export type Terrain = (typeof TERRAIN)[number];

/** Something standing on a tile. Trees, rocks and bushes are resource sources. */
export const FEATURES = ["none", "tree", "sapling", "rock", "bush"] as const;
export type Feature = (typeof FEATURES)[number];

// ---------- Items ----------

export const ITEMS = ["wood", "stone", "berries", "grain", "meat"] as const;
export type Item = (typeof ITEMS)[number];
export const FOOD_ITEMS = ["berries", "grain", "meat"] as const satisfies readonly Item[];
export type FoodItem = (typeof FOOD_ITEMS)[number];

/** Resources a villager can `gather` directly from the land. */
export const GATHERABLE = ["wood", "stone", "berries"] as const satisfies readonly Item[];
export type Gatherable = (typeof GATHERABLE)[number];

export type Inventory = Partial<Record<Item, number>>;

// ---------- Buildings ----------

export const BUILDING_TYPES = [
  "house",
  "log_pile",
  "stone_pile",
  "granary",
  "farm",
  "well",
  "palisade",
  "shrine",
  "temple",
  "witch_hut",
] as const;
export type BuildingType = (typeof BUILDING_TYPES)[number];

export type CropState = { stage: "empty" } | { stage: "growing"; progress: number } | { stage: "ripe" };

export interface Building {
  id: number;
  type: BuildingType;
  /** Top-left tile of the footprint. */
  pos: Vec;
  w: number;
  h: number;
  /** Materials still needed; empty when fully supplied. */
  needs: Inventory;
  /** Remaining build work in game minutes; 0 means complete. */
  workLeft: number;
  complete: boolean;
  /** Contents, for stores. */
  stock: Inventory;
  /** Villager ids sleeping here (houses). */
  sleepers: number[];
  crop?: CropState;
  /** Shrines and temples: offerings received, by item. */
  offered?: Inventory;
  /** Shrines and temples: the day they last held a ritual (one a day each). */
  ritualDay?: number;
  /** 0..100; fire damage. At 0 the building is destroyed. */
  hp?: number;
}

// ---------- Animals ----------

export const ANIMAL_KINDS = ["deer", "rabbit", "boar", "wolf"] as const;
export type AnimalKind = (typeof ANIMAL_KINDS)[number];

export interface Animal {
  id: number;
  kind: AnimalKind;
  /** Continuous position in tile units. */
  pos: Vec;
  health: number;
  /** wander: grazing/roaming; flee: running from someone; hunt: going for a villager; leave: heading off the map. */
  state: "wander" | "flee" | "hunt" | "leave";
  /** Villager being hunted or fled from. */
  targetId?: number;
  /** Current walking goal (tile). */
  goal?: Vec;
  /** When it started leaving (state "leave"). */
  leftTick?: number;
  path?: Vec[];
  repathTick: number;
  /** A villager fought it: it keeps going for them even among others. */
  provoked?: boolean;
  /** 1 = facing right, -1 = left (for drawing). */
  facing?: number;
  /** Tick the animal last attacked (for the attack effect). */
  lastAttackTick?: number;
}

// ---------- Weather ----------

export const WEATHER_KINDS = ["clear", "rain", "storm", "blizzard", "drought"] as const;
export type WeatherKind = (typeof WEATHER_KINDS)[number];

export interface DayForecast {
  /** Absolute day number this forecast is for. */
  day: number;
  weather: WeatherKind;
  /** 0..1 */
  windStrength: number;
  /** True if the Watcher edited this day. */
  edited: boolean;
}

export interface WeatherState {
  current: WeatherKind;
  windStrength: number;
  /** Weather we are transitioning to, and the tick it takes effect. */
  pending?: { weather: WeatherKind; atTick: number; divine: boolean };
  /** Today + next days. forecast[0] is today. */
  forecast: DayForecast[];
}

// ---------- Actions (what a brain may choose) ----------

/**
 * Target spec strings:
 *   nearest:<tree|rock|bush|water|farm|...building type|villager>
 *   villager:<name>
 *   place:<name>
 *   building:<type>     (nearest building of that type)
 *   dir:<N|NE|...>:<tiles>
 *   pos:<x>,<y>
 */
export type TargetSpec = string;

export type Action =
  | { type: "move_to"; target: TargetSpec }
  | { type: "gather"; resource: Gatherable }
  | { type: "deposit"; item: Item; qty: number; store?: TargetSpec }
  | { type: "take"; item: Item; qty: number; store?: TargetSpec }
  | { type: "eat"; item: FoodItem }
  | { type: "sleep" }
  | { type: "plant"; farm?: TargetSpec }
  | { type: "harvest"; farm?: TargetSpec }
  | { type: "place_blueprint"; building: BuildingType; target: TargetSpec }
  /** building: which kind of unfinished building to work on ("any" or omitted = the nearest). */
  | { type: "build"; building?: BuildingType | "any"; blueprint?: TargetSpec }
  | { type: "pray" }
  | { type: "offer"; item: Item; qty: number }
  /** Go to the shrine for the ritual (once a day) that asks the Watcher for a new villager. */
  | { type: "attend_ritual" }
  | { type: "say"; text: string }
  | { type: "give"; villager: string; item: Item; qty: number }
  | { type: "name_place"; name: string }
  | { type: "remember"; text: string }
  | { type: "wait"; seconds: number }
  /** Chase and attack the nearest animal of a kind (for meat, or to fight it off). */
  | { type: "hunt"; animal: AnimalKind }
  /** Run away from the nearest danger (animal or fire). */
  | { type: "flee" }
  /** Go inside the nearest house and stay there, warm, until the cold weather passes. */
  | { type: "shelter" }
  | { type: "heal" }
  | { type: "ask_for_bed"; villager: string }
  | { type: "give_bed" }
  | { type: "keep_bed" }
  /** Fetch water (lake or well) and throw it on the nearest fire, until no fire is near. */
  | { type: "douse" }
  /** Keep doing the current task (e.g. after being spoken to). */
  | { type: "continue" };

export type ActionType = Action["type"];

export interface Decision {
  thought: string;
  /** Spoken aloud alongside the action ("" = silence). Subject to the speech cooldown. */
  say?: string;
  action: Action;
}

// ---------- Villagers ----------

export interface Belief {
  text: string;
  place?: string;
  /** 0..100 */
  confidence: number;
  /** Tick the belief was formed or last revised. */
  tick?: number;
}

/** How a divine act looked to someone (a hint for the scripted brain and the log; models interpret for themselves). */
export type DivineKind = "punishment" | "blessing" | "protection" | "sign" | "refusal";

/** Something divine a villager experienced and has yet to reflect on. */
export interface PendingReflection {
  tick: number;
  /** What happened, in plain words, from this villager's point of view. */
  text: string;
  kind: DivineKind;
  /** Was it done to them, or did they see it? */
  role: "target" | "witness";
  /** Circumstances at the moment it happened: time, what they were doing, where. */
  when: string;
  doing: string;
  where: string;
  /** Maybe not the Watcher's doing at all (a collapse from exhaustion or hunger): they decide. */
  uncertain?: boolean;
}

/** A villager's interpretation of a divine act (from the brain). */
export interface Reflection {
  interpretation: string;
  belief: { text: string; place?: string; confidence: number };
  /** 1-based index of an existing belief this revises, or 0 for a new belief. */
  replaces: number;
}

export interface MemoryEntry {
  tick: number;
  text: string;
}

export interface Place {
  name: string;
  pos: Vec;
  namedBy: string;
}

export interface VillagerPublic {
  id: number;
  name: string;
  color: string;
  pos: Vec;
  alive: boolean;
  health: number;
  hunger: number;
  energy: number;
  warmth: number;
  piety: number;
  inventory: Inventory;
  preference: string;
  personality: string;
  /** Short label of current action, e.g. "gather wood". */
  doing: string;
  thought: string;
  asleep: boolean;
  beliefs: Belief[];
  notes: string[];
  recent: MemoryEntry[];
  /** Messages the Watcher has spoken to this villager (most recent last). */
  divineWords: MemoryEntry[];
}

// ---------- Events ----------

export type WorldEventKind =
  | "speech"
  | "death"
  | "birth"
  | "built"
  | "god"
  | "weather"
  | "danger"
  | "belief"
  | "ritual"
  | "info";

export interface WorldEvent {
  /** Increasing sequence number, so consumers can tell which events are new. */
  seq: number;
  tick: number;
  kind: WorldEventKind;
  text: string;
  pos?: Vec;
  villagerId?: number;
}

// ---------- The shrine ritual ----------

/** The kinds of work a villager can prefer. */
export const WORKS = ["woodcutting", "masonry", "building", "farming", "hunting"] as const;
export type Work = (typeof WORKS)[number];

/** Things a villager can be faster or slower at than most. */
export const SKILLS = ["wood", "stone", "berries", "farming", "building", "hunting", "walking"] as const;
export type Skill = (typeof SKILLS)[number];
/** Speed multipliers (missing = 1). */
export type Skills = Partial<Record<Skill, number>>;

/** Who the founders ask the Watcher for. */
export interface Proposal {
  name: string;
  personality: string;
  work: Work;
  /** What they will be faster at, and slower at. */
  strength: Skill;
  weakness: Skill;
}

/** A ritual under way: two founders at a shrine, talking until they agree or run out. */
export interface RitualState {
  day: number;
  shrineId: number;
  founders: [number, number];
  startedTick: number;
}

/** How much a villager cares about the Watcher (see sim/faith.ts). */
export const FAITHS = ["devout", "faithful", "practical", "doubting"] as const;
export type Faith = (typeof FAITHS)[number];

/** What a villager wants for the village (optional). */
export const DRIVES = ["expansionist"] as const;
export type Drive = (typeof DRIVES)[number];

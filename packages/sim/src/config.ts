import type { BuildingType, Inventory, Item } from "@avg/shared";

// All tunables in one place. Durations are in GAME minutes unless noted.

export const TICK_HZ = 10;
export const REAL_SECONDS_PER_DAY = 120;
export const TICKS_PER_DAY = TICK_HZ * REAL_SECONDS_PER_DAY; // 1200
export const MINUTES_PER_DAY = 1440;
export const MINUTES_PER_TICK = MINUTES_PER_DAY / TICKS_PER_DAY; // 1.2

export const realSecondsToTicks = (s: number) => Math.round(s * TICK_HZ);
export const gameMinutesToTicks = (m: number) => Math.round(m / MINUTES_PER_TICK);

export const CONFIG = {
  world: { width: 128, height: 128 },

  time: {
    startMinute: 6 * 60, // day 0 starts at 06:00
    nightStart: 21 * 60,
    nightEnd: 5 * 60,
  },

  villager: {
    /** Tiles per game minute (≈4 tiles per real second). */
    speed: 1 / 3,
    carryCapacity: 10,
    viewRadius: 10,
    hearingRadius: 6,
    sayMaxChars: 140,
    /** Real seconds between `say`s. */
    sayCooldownSeconds: 30,
    rememberMaxChars: 100,
    maxNotes: 6,
    recentMemory: 12,
    maxBeliefs: 8,
    /** Real seconds without a decision before one is requested anyway. */
    maxDecisionGapSeconds: 10,
  },

  needs: {
    /** Hunger runs 0 (full) to 100 (starved to death); it rises this much per day (~2.5 days to die). */
    hungerPerDay: 40,
    /** Health only regenerates below this hunger. */
    hungerHealsBelow: 70,
    /** Energy lost per awake game minute (≈100 over 20h). */
    energyPerMinute: 100 / (20 * 60),
    /** Energy gained per sleeping minute in a bed (full in ~8h) / outside. */
    sleepBedPerMinute: 100 / (8 * 60),
    sleepOutsidePerMinute: 100 / (16 * 60),
    healthRegenPerDay: 15,
    /** Resting in a house bed heals (and restores energy) this many times faster than outside. */
    bedRecoveryMultiplier: 2,
    pietyDecayPerDay: 5,
    /** Hunger levels (rising) that trigger a decision. */
    hungerAlerts: [60, 80, 95],
    energyAlerts: [25, 10],
    /** Warmth lost per game minute outside at night, by weather. */
    coldPerMinute: { clear: 100 / (10 * 60), drought: 100 / (12 * 60), rain: 100 / (6 * 60), storm: 100 / (4 * 60) } as Record<string, number>,
    /** Extra cold multiplier at full wind. */
    windChill: 0.5,
    /** Warmth regained per minute inside a house / outside in dry daylight. */
    warmIndoorsPerMinute: 100 / (2 * 60),
    warmDaylightPerMinute: 100 / (4 * 60),
    /** Below this warmth, health drains and sleep is halved. */
    coldThreshold: 30,
    coldDamagePerDay: 40,
    warmthAlerts: [40, 20],
  },

  food: { berries: 12, grain: 18, meat: 35 } as Record<string, number>,

  work: {
    /** Minutes to gather 1 unit. */
    gatherMinutes: { wood: 6, stone: 9, berries: 3 } as Record<string, number>,
    eatMinutes: 5,
    plantMinutes: 30,
    harvestMinutes: 30,
    prayMinutesPerPiety: 3,
    pietyPerOffering: { wood: 1, stone: 1, berries: 1, grain: 2, meat: 3 } as Record<Item, number>,
    farmGrowDays: 2,
    farmYield: 14,
    nameRadius: 5,
  },

  nodes: {
    treeWood: 5,
    rockStone: 12,
    bushBerries: 6,
    bushRegrowDays: 4,
    saplingGrowDays: 4,
  },

  startingStock: {
    granary: { berries: 25, grain: 10 } as Inventory,
    log_pile: { wood: 10 } as Inventory,
    stone_pile: { stone: 5 } as Inventory,
  },
};

export interface BuildingSpec {
  w: number;
  h: number;
  cost: Inventory;
  /** Build work in game minutes once materials are delivered. */
  work: number;
  /** Items this building stores (if a store). */
  stores?: readonly Item[];
  capacity?: number;
  beds?: number;
}

export const BUILDINGS: Record<BuildingType, BuildingSpec> = {
  house: { w: 2, h: 2, cost: { wood: 20, stone: 10 }, work: 180, beds: 2 },
  log_pile: { w: 1, h: 1, cost: { wood: 5 }, work: 30, stores: ["wood"], capacity: 100 },
  stone_pile: { w: 1, h: 1, cost: { wood: 5 }, work: 30, stores: ["stone"], capacity: 100 },
  granary: { w: 2, h: 2, cost: { wood: 15, stone: 5 }, work: 120, stores: ["berries", "grain", "meat"], capacity: 120 },
  farm: { w: 3, h: 3, cost: { wood: 8, stone: 4 }, work: 60 },
  well: { w: 1, h: 1, cost: { stone: 10 }, work: 60 },
  palisade: { w: 1, h: 1, cost: { wood: 4 }, work: 15 },
  shrine: { w: 2, h: 2, cost: { stone: 10, wood: 5 }, work: 90 },
  temple: { w: 3, h: 3, cost: { stone: 30, wood: 20 }, work: 360 },
};

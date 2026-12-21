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
    /** Notes and the Watcher's words: past this the villager is asked to choose one to forget. */
    maxNotes: 6,
    maxDivineWords: 5,
    /** If they don't choose, the oldest goes once a list is this far over. */
    forgetGrace: 2,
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
    /** Sleepers stir this often and choose whether to keep sleeping. */
    sleepCheckMinutes: 120,
    /** ...every hour while they are asleep outside and losing warmth. */
    sleepCheckColdMinutes: 60,
    /** Asleep below this energy you can't get up, and aren't asked to decide anything, until you reach it. */
    exhaustedBelow: 10,
    healthRegenPerDay: 15,
    /** Resting in a house bed restores energy this many times faster than outside. */
    bedRecoveryMultiplier: 2,
    /** Being in a house heals this many times faster than outside. */
    houseHealMultiplier: 4,
    /** People who can shelter in one house at once (besides those asleep in its beds). */
    shelterPerHouse: 2,
    /** Health restored per game hour while being healed in a witch's hut (one person at a time). */
    witchHealPerHour: 20,
    pietyDecayPerDay: 5,
    /** Hunger levels (rising) that trigger a decision. */
    hungerAlerts: [60, 80, 95],
    /** At this hunger a villager faints: drops their task (and may blame the Watcher). */
    faintHunger: 90,
    energyAlerts: [25, 10],
    /** Warmth lost per game minute outside at night, by weather. */
    coldPerMinute: { clear: 100 / (14 * 60), drought: 100 / (16 * 60), rain: 100 / (11 * 60), storm: 100 / (9 * 60), blizzard: 100 / (3 * 60) } as Record<string, number>,
    /** In a blizzard, daytime is only a little kinder than night (and it can kill by day). */
    blizzardDayFactor: 0.6,
    /** Extra cold multiplier at full wind. */
    windChill: 0.3,
    /** Warmth regained per minute inside a house / outside in dry daylight. */
    warmIndoorsPerMinute: 100 / (2 * 60),
    warmDaylightPerMinute: 100 / (4 * 60),
    /** Below this warmth, health drains and sleep is halved. */
    coldThreshold: 30,
    /** Daytime rain/storm can't take warmth below this. */
    dayWetFloor: 65,
    coldDamagePerDay: 40,
    warmthAlerts: [60, 40, 20],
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

  animals: {
    /** Wild population the world keeps topped up (outside the village). */
    population: { deer: 10, rabbit: 12, boar: 4 } as Record<string, number>,
    /** Tiles per game minute (villagers walk 1/3). */
    speed: { deer: 0.3, rabbit: 0.28, boar: 0.3, wolf: 0.36 } as Record<string, number>,
    wanderSpeedFactor: 0.4,
    health: { deer: 30, rabbit: 8, boar: 60, wolf: 40 } as Record<string, number>,
    meat: { deer: 6, rabbit: 2, boar: 8, wolf: 3 } as Record<string, number>,
    /** Health an attacking animal takes from a villager per game minute. */
    attack: { boar: 0.7, wolf: 0.5 } as Record<string, number>,
    /** Health a hunting villager takes from an animal per game minute. */
    villagerAttack: 1.5,
    /** Prey notice villagers this close and run. */
    fleeRadius: 5,
    /** Boars charge villagers this close. */
    boarRadius: 2.5,
    /** Wolves look for prey within this radius. */
    wolfSight: 18,
    /** A villager counts as alone with nobody awake within this radius. */
    aloneRadius: 4,
    /** Chance a wolf pack comes on a given night (from the second night on). */
    wolfNightChance: 0.6,
    packSize: [2, 3],
    /** Packs come out of a forest: the one nearest the village is this much more likely (0.9 = 90%) than the farthest. */
    wolfForestNearBias: 0.9,
    /** ...but never closer than this to anyone. */
    wolfSpawnAwayFromPeople: 20,
    /** A leaving animal still in sight after this long slips away anyway. */
    leaveGiveUpMinutes: 240,
    /** Wild animals don't spawn this close to the village centre. */
    spawnClear: 22,
    /** Meat rots after this many game days unless stored in a granary. */
    meatSpoilDays: 2,
  },

  fire: {
    /** Game minutes a tile burns, by fuel. */
    burn: { tree: 90, sapling: 20, bush: 30, grass: 12, building: 300, divine: 25 } as Record<string, number>,
    /** Chance per fire update (12 game minutes) a burning tile lights each neighbour, by the neighbour's fuel. */
    spread: { tree: 0.22, sapling: 0.1, bush: 0.15, grass: 0.04, building: 0.12 } as Record<string, number>,
    /** Extra spread at full wind strength (spread × (1 + windBoost × strength)). */
    windBoost: 1,
    weatherSpread: { clear: 1, drought: 2.2, rain: 0.25, storm: 0.35, blizzard: 0.2 } as Record<string, number>,
    /** Chance per update a burning tile is put out by the weather. */
    weatherDouse: { clear: 0, drought: 0, rain: 0.15, storm: 0.2, blizzard: 0.25 } as Record<string, number>,
    /** Health per game minute lost standing in fire. */
    damage: 1.5,
    /** Building hp lost per game minute per burning tile (hp 100). */
    buildingBurn: 0.1,
    /** Chance per fire update that a storm's lightning starts a fire somewhere. */
    stormLightning: 0.015,
    /** Game minutes to fill a bucket and to throw it. */
    fillMinutes: 3,
    /** A soaked tile can't catch fire for this long. */
    soakMinutes: 60,
    /** Splashed neighbours burn at most this much longer. */
    splashLeaves: 10,
    ashRegrowDays: 3,
    throwMinutes: 2,
  },

  ritual: {
    /** How long someone waits alone at the shrine before giving up (game minutes). */
    waitMinutes: 240,
    /** While the village is ready to grow, two villagers are nudged this often (daytime). */
    nudgeEveryMinutes: 240,
    /** After a deadlock, the two aren't nudged together again for this long. */
    avoidPartnerMinutes: 3 * 24 * 60,
    /** Conversation limits (real time). */
    maxMessages: 12,
    /** Agreement doesn't count before this many messages: they must talk it through first. */
    minMessagesBeforeAgree: 4,
    /** Shrines (built or planned) allowed: at least this many, or one per this many people. */
    minShrineCap: 2,
    peoplePerShrine: 3,
    /** The new person's description must be at least this long. */
    minPersonalityWords: 40,
    maxSeconds: 90,
    maxMessageChars: 600,
    /** Whole proposal (name + personality), in words. */
    maxProposalWords: 250,
    maxPopulation: 50,
    /** What the village should have before it asks for another mouth. */
    readyFoodDays: 2,
    /** A village this small (or smaller) needs hands most: ready with less food. */
    smallVillage: 3,
    smallVillageFoodDays: 1,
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
  granary: { w: 2, h: 2, cost: { wood: 15, stone: 5 }, work: 120, stores: ["berries", "grain", "meat"], capacity: 40 },
  farm: { w: 3, h: 3, cost: { wood: 8, stone: 4 }, work: 60 },
  well: { w: 1, h: 1, cost: { stone: 10 }, work: 60 },
  palisade: { w: 1, h: 1, cost: { wood: 4 }, work: 15 },
  shrine: { w: 2, h: 2, cost: { stone: 10, wood: 5 }, work: 90 },
  temple: { w: 3, h: 3, cost: { stone: 30, wood: 20 }, work: 360 },
  witch_hut: { w: 2, h: 2, cost: { wood: 15, stone: 8 }, work: 150 },
};

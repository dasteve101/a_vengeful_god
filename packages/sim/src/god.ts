import { clip } from "@avg/shared";
import { experience } from "./divine.ts";
import { CONFIG, gameMinutesToTicks, MINUTES_PER_DAY } from "./config.ts";
import { buildingAtTile, featureAt, inBounds, setFeature, terrainAt } from "./world.ts";
import { dist, livingVillagers, logEvent, minuteOfDay, remember, trigger, type Villager, type World } from "./world.ts";

/** Personal blessings: together they can keep a villager alive with no help from the village. */
export const PERSONAL_BLESSINGS = ["nourish", "warmth", "rest", "heal"] as const;
export type PersonalBlessing = (typeof PERSONAL_BLESSINGS)[number];

const DESCRIBE: Record<PersonalBlessing, { self: string; seen: (n: string) => string }> = {
  nourish: { self: "A golden light filled you; your hunger vanished.", seen: (n) => `A golden light filled ${n}.` },
  warmth: { self: "A divine warmth wrapped around you.", seen: (n) => `A glowing warmth wrapped around ${n}.` },
  rest: { self: "A gentle light washed over you; all tiredness left you.", seen: (n) => `A gentle light washed over ${n}.` },
  heal: { self: "A radiant light closed your wounds.", seen: (n) => `A radiant light healed ${n}'s wounds.` },
};

/** Ticks until the next dawn: warmth blessings last through the night. */
function ticksUntilDawn(w: World): number {
  const m = minuteOfDay(w);
  const dawn = CONFIG.time.nightEnd;
  const mins = m < dawn ? dawn - m : MINUTES_PER_DAY - m + dawn;
  return gameMinutesToTicks(mins);
}

export function bless(w: World, v: Villager, kind: PersonalBlessing): boolean {
  if (!v.alive) return false;
  switch (kind) {
    case "nourish":
      v.hunger = 0;
      break;
    case "warmth":
      v.warmth = 100;
      v.warmUntilTick = w.tick + ticksUntilDawn(w);
      break;
    case "rest":
      v.energy = 100;
      break;
    case "heal":
      v.health = 100;
      break;
  }
  const d = DESCRIBE[kind];
  logEvent(w, "god", `The Watcher blessed ${v.name} (${kind}).`, { villagerId: v.id, pos: { ...v.pos } });
  experience(w, v, d.self, "blessing", "target");
  for (const o of livingVillagers(w)) {
    if (o.id === v.id || o.asleep || dist(o.pos, v.pos) > CONFIG.villager.viewRadius) continue;
    experience(w, o, d.seen(v.name), "blessing", "witness");
  }
  return true;
}

export const GOD_MESSAGE_MAX_CHARS = 200;

/**
 * The Watcher speaks privately to one villager. It doesn't interrupt their task: it asks for a
 * new decision, and the villager may choose to `continue`.
 */
export function godSpeak(w: World, v: Villager, text: string): boolean {
  const t = clip(text.replace(/\s+/g, " ").trim(), GOD_MESSAGE_MAX_CHARS);
  if (!v.alive || !t) return false;
  v.divineWords.push({ tick: w.tick, text: t });
  // Over the limit they are asked to choose one to forget; only if they don't does the oldest go.
  if (v.divineWords.length > CONFIG.villager.maxDivineWords + CONFIG.villager.forgetGrace) v.divineWords.shift();
  remember(w, v, "The Watcher spoke to you.");
  trigger(v, `The Watcher spoke to you: "${t}"`);
  logEvent(w, "god", `The Watcher spoke to ${v.name}: "${t}"`, { villagerId: v.id, pos: { ...v.pos } });
  return true;
}

/** Things the Watcher can make appear on an empty tile. */
export const CREATIONS = ["tree", "bush", "rock"] as const;
export type Creation = (typeof CREATIONS)[number];

const CREATION_AMOUNT: Record<Creation, number> = {
  tree: CONFIG.nodes.treeWood,
  bush: CONFIG.nodes.bushBerries,
  rock: CONFIG.nodes.rockStone,
};
const CREATION_SEEN: Record<Creation, string> = {
  tree: "A tree suddenly grew out of the ground",
  bush: "A berry bush suddenly sprang up, heavy with berries",
  rock: "A boulder suddenly rose out of the earth",
};

/**
 * The Watcher makes a tree, berry bush or rock appear on an empty land tile. Villagers who
 * see it remember it (without being interrupted, so painting many tiles isn't disruptive).
 */
export function create(w: World, x: number, y: number, kind: Creation): boolean {
  if (!inBounds(w, x, y)) return false;
  if (terrainAt(w, x, y) === "water" || featureAt(w, x, y) !== "none" || buildingAtTile(w, x, y)) return false;
  // Trees and rocks block movement, so don't trap anyone inside one.
  if (kind !== "bush" && w.villagers.some((v) => v.alive && Math.floor(v.pos.x) === x && Math.floor(v.pos.y) === y)) return false;
  setFeature(w, x, y, kind, CREATION_AMOUNT[kind]);
  for (const o of livingVillagers(w)) {
    if (o.asleep || dist(o.pos, { x: x + 0.5, y: y + 0.5 }) > CONFIG.villager.viewRadius) continue;
    const last = o.recent[o.recent.length - 1];
    const text = `${CREATION_SEEN[kind]} nearby.`;
    // Collapse repeats from painting into one memory.
    if (last?.text === text && w.tick - last.tick < 50) continue;
    remember(w, o, text);
  }
  return true;
}

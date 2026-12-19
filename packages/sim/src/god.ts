import { CONFIG, gameMinutesToTicks, MINUTES_PER_DAY } from "./config.ts";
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
      v.hunger = 100;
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
  logEvent(w, "god", `The god blessed ${v.name} (${kind}).`, { villagerId: v.id, pos: { ...v.pos } });
  remember(w, v, d.self);
  trigger(v, "The god blessed you.");
  for (const o of livingVillagers(w)) {
    if (o.id === v.id || o.asleep || dist(o.pos, v.pos) > CONFIG.villager.viewRadius) continue;
    remember(w, o, d.seen(v.name));
    trigger(o, `You witnessed the god bless ${v.name}.`);
  }
  return true;
}

export const GOD_MESSAGE_MAX_CHARS = 200;
const DIVINE_WORDS_KEPT = 5;

/**
 * The god speaks privately to one villager. It doesn't interrupt their task: it asks for a
 * new decision, and the villager may choose to `continue`.
 */
export function godSpeak(w: World, v: Villager, text: string): boolean {
  const t = text.replace(/\s+/g, " ").trim().slice(0, GOD_MESSAGE_MAX_CHARS);
  if (!v.alive || !t) return false;
  v.divineWords.push({ tick: w.tick, text: t });
  if (v.divineWords.length > DIVINE_WORDS_KEPT) v.divineWords.shift();
  remember(w, v, "The god spoke to you.");
  trigger(v, `The god spoke to you: "${t}"`);
  logEvent(w, "god", `The god spoke to ${v.name}: "${t}"`, { villagerId: v.id, pos: { ...v.pos } });
  return true;
}

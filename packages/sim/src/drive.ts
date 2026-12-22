/**
 * Drives: what a villager wants for the village, beyond their work and faith. Optional: most
 * villagers have none. Each changes what they are nudged towards and how they read in prompts.
 */
import { DRIVES, type Drive } from "@avg/shared";
import { BUILDINGS, CONFIG, MINUTES_PER_TICK } from "./config.ts";
import type { Rng } from "./rng.ts";
import { livingVillagers, minuteOfDay, trigger, type Villager, type World } from "./world.ts";

export { DRIVES };

export interface DriveSpec {
  label: string;
  icon: string;
  /** Shown in the inspector. */
  describe: string;
  /** How it reads in their prompt. */
  prompt: string;
}

/** People one house keeps safe in a blizzard: in its beds, and sheltering. */
export const PLACES_PER_HOUSE = (BUILDINGS.house.beds ?? 0) + CONFIG.needs.shelterPerHouse;

export const DRIVE: Record<Drive, DriveSpec> = {
  expansionist: {
    label: "Expansionist",
    icon: "🌱",
    describe: "Expansionist: wants the village to grow; always thinks the village can take one more, and urges others to the shrine",
    prompt:
      "Expansionist: more than anything you want the village to grow. Every new person is more hands and a stronger village; you think it can always afford one more. " +
      "You go to the shrine for the ritual whenever you can (attend_ritual), talk others into coming with you, and at the ritual you would rather compromise than leave with nobody.",
  },
  blizzard_wary: {
    label: "Blizzard-wary",
    icon: "❄️",
    describe: "Blizzard-wary: dreads the next blizzard; wants a place indoors for every person in the village before it comes",
    prompt:
      "Blizzard-wary: you dread the next blizzard. It can come any day without warning, and whoever is left outside freezes to death. " +
      `A house keeps ${PLACES_PER_HOUSE} people safe (${BUILDINGS.house.beds} in its beds, ${CONFIG.needs.shelterPerHouse} sheltering). While there are fewer places than people, you want another house built: you plan it, gather for it, build it, and ask others to help. ` +
      "Before anyone new comes to the village, you ask where they would shelter. Once everyone has a place indoors, you are at ease and get on with your own work.",
  },
};

/** How often a drive nudges someone (daytime, game minutes). */
const URGE_EVERY_MINUTES = 120;

export const driveOf = (v: { drive?: Drive }): DriveSpec | undefined => (v.drive ? DRIVE[v.drive] : undefined);

/** One of the founders is an expansionist, and another is blizzard-wary. */
export function rollFoundingDrives(rng: Rng, n: number): (Drive | undefined)[] {
  const out: (Drive | undefined)[] = Array.from({ length: n }, () => undefined);
  if (!n) return out;
  const first = rng.int(0, n);
  out[first] = "expansionist";
  if (n > 1) out[(first + rng.int(1, n)) % n] = "blizzard_wary";
  return out;
}

/** A newcomer is sometimes an expansionist, and as often blizzard-wary. */
export function rollDrive(rng: Rng): Drive | undefined {
  const r = rng.next();
  return r < 0.15 ? "expansionist" : r < 0.3 ? "blizzard_wary" : undefined;
}

/** Those with this drive who are free to be nudged by it now (daytime, not in need or in danger, not nudged lately). */
function readyForUrge(w: World, drive: Drive): Villager[] {
  const m = minuteOfDay(w);
  if (m < 7 * 60 || m >= 19 * 60) return [];
  return livingVillagers(w).filter(
    (v) =>
      v.drive === drive && !v.asleep && v.hunger < 60 && v.energy > 30 &&
      !["attend_ritual", "douse", "flee", "hunt", "shelter"].includes(v.task?.action.type ?? "") &&
      (v.lastUrgeTick === undefined || (w.tick - v.lastUrgeTick) * MINUTES_PER_TICK >= URGE_EVERY_MINUTES),
  );
}

/**
 * An expansionist's urge: every couple of daytime hours, while a
 * shrine is free with nobody waiting, they feel it is time to go and ask someone to come.
 */
export function expansionistUrge(w: World, info: { shrinesFree: number; waiting: string[] }) {
  if (!info.shrinesFree || info.waiting.length) return;
  const living = livingVillagers(w);
  for (const v of readyForUrge(w, "expansionist")) {
    v.lastUrgeTick = w.tick;
    const partner = pickPartner(v, living);
    trigger(
      v,
      `You long for the village to grow: a shrine is free. Two people at the shrine (attend_ritual) could ask the Watcher for a new person${partner ? `; ${partner.name} might come with you` : ""}.`,
    );
  }
}

/**
 * A blizzard-wary villager's worry: every couple of daytime hours, while the houses can't keep
 * everyone safe in a blizzard, they are told how many would be left outside. They don't know the forecast.
 */
export function shelterUrge(w: World) {
  if (w.weather.current === "blizzard") return;
  const people = livingVillagers(w).length;
  let places = 0, unfinished = false;
  for (const b of w.buildings.values()) {
    if (b.type !== "house") continue;
    if (b.complete) places += PLACES_PER_HOUSE;
    else unfinished = true;
  }
  const out = people - places;
  if (out <= 0) return;
  for (const v of readyForUrge(w, "blizzard_wary")) {
    const a = v.task?.action;
    if ((a?.type === "build" || a?.type === "place_blueprint") && a.building === "house") continue; // already on it
    v.lastUrgeTick = w.tick;
    trigger(
      v,
      `You worry about a blizzard: the houses have room for only ${places} of the ${people} people, so ${out} would be left outside to freeze. ` +
        (unfinished ? "There is an unfinished house: finishing it (build house) would shelter more." : "Another house is needed (place_blueprint house, then build it)."),
    );
  }
}

function pickPartner(v: Villager, living: Villager[]): Villager | undefined {
  return living
    .filter((o) => o !== v && !o.asleep && o.ritualFailedWith?.id !== v.id && v.ritualFailedWith?.id !== o.id)
    .sort((a, b) => Math.hypot(a.pos.x - v.pos.x, a.pos.y - v.pos.y) - Math.hypot(b.pos.x - v.pos.x, b.pos.y - v.pos.y))[0];
}

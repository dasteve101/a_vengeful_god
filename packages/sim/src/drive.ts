/**
 * Drives: what a villager wants for the village, beyond their work and faith. Optional: most
 * villagers have none. Each changes what they are nudged towards and how they read in prompts.
 */
import { DRIVES, type Drive } from "@avg/shared";
import { MINUTES_PER_TICK } from "./config.ts";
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

export const DRIVE: Record<Drive, DriveSpec> = {
  expansionist: {
    label: "Expansionist",
    icon: "🌱",
    describe: "Expansionist: wants the village to grow; feels it can afford a new person sooner, and urges others to the shrine",
    prompt:
      "Expansionist: more than anything you want the village to grow. Every new person is more hands and a stronger village; you think it can afford one as soon as there is a day's food in store. " +
      "You go to the shrine for the ritual whenever you can (attend_ritual), talk others into coming with you, and at the ritual you would rather compromise than leave with nobody.",
  },
};

export const EXPANSIONIST_FOOD_DAYS = 1;
/** How often an expansionist feels the urge to go to the shrine (daytime, game minutes). */
const URGE_EVERY_MINUTES = 120;

export const driveOf = (v: { drive?: Drive }): DriveSpec | undefined => (v.drive ? DRIVE[v.drive] : undefined);

/** One of the founders is an expansionist. */
export function rollFoundingDrives(rng: Rng, n: number): (Drive | undefined)[] {
  const out: (Drive | undefined)[] = Array.from({ length: n }, () => undefined);
  if (n) out[rng.int(0, n - 1)] = "expansionist";
  return out;
}

/** A newcomer is sometimes an expansionist. */
export const rollDrive = (rng: Rng): Drive | undefined => (rng.chance(0.15) ? "expansionist" : undefined);

/**
 * An expansionist's urge: every couple of daytime hours, while the village has a day's food and a
 * shrine is free with nobody waiting, they feel it is time to go and ask someone to come.
 */
export function expansionistUrge(w: World, info: { shrinesFree: number; waiting: string[]; foodDays: number }) {
  if (!info.shrinesFree || info.waiting.length || info.foodDays < EXPANSIONIST_FOOD_DAYS) return;
  const m = minuteOfDay(w);
  if (m < 7 * 60 || m >= 19 * 60) return;
  const living = livingVillagers(w);
  for (const v of living) {
    if (v.drive !== "expansionist" || v.asleep || v.hunger >= 60 || v.energy <= 30) continue;
    if (v.task?.action.type === "attend_ritual" || ["douse", "flee", "hunt", "shelter"].includes(v.task?.action.type ?? "")) continue;
    if (v.lastUrgeTick !== undefined && (w.tick - v.lastUrgeTick) * MINUTES_PER_TICK < URGE_EVERY_MINUTES) continue;
    v.lastUrgeTick = w.tick;
    const partner = pickPartner(v, living);
    trigger(
      v,
      `You long for the village to grow: there is food in store and a shrine is free. Two people at the shrine (attend_ritual) could ask the Watcher for a new person${partner ? `; ${partner.name} might come with you` : ""}.`,
    );
  }
}

function pickPartner(v: Villager, living: Villager[]): Villager | undefined {
  return living
    .filter((o) => o !== v && !o.asleep && o.ritualFailedWith?.id !== v.id && v.ritualFailedWith?.id !== o.id)
    .sort((a, b) => b.piety - a.piety)[0];
}

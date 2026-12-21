/**
 * Faith: how much a villager cares about the Watcher. It sets how fast prayer and offerings raise their
 * piety, where they start, and how often they long to pray (an alert, like hunger).
 */
import { FAITHS, type Faith } from "@avg/shared";
import type { Rng } from "./rng.ts";
import { TICKS_PER_DAY } from "./config.ts";
import { trigger, type Villager } from "./world.ts";

export { FAITHS };

export interface FaithSpec {
  label: string;
  /** Multiplier on piety gained from praying and offering. */
  gain: number;
  /** They long to pray when this many days pass without praying or offering (0 = never). */
  prayEveryDays: number;
  startPiety: number;
  /** How it reads in their prompt. */
  prompt: string;
}

export const FAITH: Record<Faith, FaithSpec> = {
  devout: {
    label: "Devout",
    gain: 1.5,
    prayEveryDays: 1,
    startPiety: 60,
    prompt: "Devout: the Watcher matters deeply to you. You feel uneasy unless you pray at the shrine every day, and your prayers and offerings count for more.",
  },
  faithful: {
    label: "Faithful",
    gain: 1.2,
    prayEveryDays: 2,
    startPiety: 40,
    prompt: "Faithful: you believe in the Watcher and like to pray at the shrine now and then, especially in hard times.",
  },
  practical: {
    label: "Practical",
    gain: 1,
    prayEveryDays: 4,
    startPiety: 25,
    prompt: "Practical: you believe, but work comes first; you pray when you have time or when you need the Watcher's help.",
  },
  doubting: {
    label: "Doubting",
    gain: 0.6,
    prayEveryDays: 0,
    startPiety: 10,
    prompt: "Doubting: you are not sure the Watcher is listening. Prayer feels awkward to you and does you less good.",
  },
};

export const faithOf = (v: { faith?: Faith }): FaithSpec => FAITH[v.faith ?? "faithful"];

/** "Devout: prayers and offerings count 1.5×; longs to pray every day". */
export function describeFaith(f: Faith | undefined): string {
  const s = FAITH[f ?? "faithful"];
  const gain = s.gain === 1 ? "" : `prayers and offerings count ${s.gain}×`;
  const longs = !s.prayEveryDays ? "never misses the shrine" : s.prayEveryDays === 1 ? "longs to pray every day" : `longs to pray every ${s.prayEveryDays} days`;
  return `${s.label}: ${[gain, longs].filter(Boolean).join("; ")}`;
}

/** The starting five: a spread from devout to doubting, in random order. */
export function rollFoundingFaiths(rng: Rng, n: number): Faith[] {
  const base: Faith[] = ["devout", "faithful", "practical", "doubting", "faithful"];
  const out = Array.from({ length: n }, (_, i) => base[i % base.length]!);
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(0, i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function rollFaith(rng: Rng): Faith {
  return (["devout", "faithful", "faithful", "practical", "practical", "doubting"] as Faith[])[rng.int(0, 6)]!;
}

/** Each tick: long for the shrine when it has been too long since they prayed (once, until they do). */
export function updateFaith(w: { tick: number }, v: Villager) {
  const s = faithOf(v);
  if (!s.prayEveryDays || v.longing || v.asleep) return;
  const days = (w.tick - (v.lastPrayedTick ?? 0)) / TICKS_PER_DAY;
  if (days >= s.prayEveryDays) {
    v.longing = true;
    trigger(v, `You feel far from the Watcher: you have not prayed for ${days < 1.5 ? "a day" : `${Math.floor(days)} days`} (piety ${Math.round(v.piety)}). You long to pray at the shrine.`);
  }
}

/** Praying or making an offering eases the longing. */
export function prayed(w: { tick: number }, v: Villager) {
  v.lastPrayedTick = w.tick;
  v.longing = false;
}

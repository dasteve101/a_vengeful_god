/**
 * Faith: how much a villager cares about the Watcher. A trait in their prompt.
 */
import { FAITHS, type Faith } from "@avg/shared";
import type { Rng } from "./rng.ts";

export { FAITHS };

export interface FaithSpec {
  label: string;
  /** How it reads in their prompt. */
  prompt: string;
}

export const FAITH: Record<Faith, FaithSpec> = {
  devout: {
    label: "Devout",
    prompt: "Devout: the Watcher matters deeply to you.",
  },
  faithful: {
    label: "Faithful",
    prompt: "Faithful: you believe in the Watcher, especially in hard times.",
  },
  practical: {
    label: "Practical",
    prompt: "Practical: you believe in the Watcher, but work comes first.",
  },
  doubting: {
    label: "Doubting",
    prompt: "Doubting: you are not sure the Watcher is listening.",
  },
};

export const faithOf = (v: { faith?: Faith }): FaithSpec => FAITH[v.faith ?? "faithful"];

/** "Devout: the Watcher matters deeply to you." */
export function describeFaith(f: Faith | undefined): string {
  return FAITH[f ?? "faithful"].prompt;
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

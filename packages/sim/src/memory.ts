// Keeping things in mind: notes and the Watcher's words have limits. Past a limit the villager
// is asked (by the brain) which one to let go of; only if that never happens does the oldest go
// (see CONFIG.villager.forgetGrace).
import { CONFIG } from "./config.ts";
import { faithOf } from "./faith.ts";
import { livingVillagers, type Villager, type World } from "./world.ts";

export type MemoryList = "notes" | "watcher";

export interface ForgetInput {
  name: string;
  personality: string;
  faith: string;
  list: MemoryList;
  /** The items, in order (numbered from 1 in the prompt). */
  items: string[];
  keep: number;
}

const limit = (list: MemoryList) => (list === "notes" ? CONFIG.villager.maxNotes : CONFIG.villager.maxDivineWords);
const itemsOf = (v: Villager, list: MemoryList) => (list === "notes" ? v.notes : v.divineWords.map((m) => m.text));

/** The list this villager holds too much of, if any. */
export function overfull(v: Villager): MemoryList | undefined {
  if (v.notes.length > limit("notes")) return "notes";
  if (v.divineWords.length > limit("watcher")) return "watcher";
  return undefined;
}

export function wantingForget(w: World): Villager[] {
  return livingVillagers(w).filter((v) => overfull(v) !== undefined);
}

export function forgetInput(v: Villager): ForgetInput | undefined {
  const list = overfull(v);
  if (!list) return undefined;
  return { name: v.name, personality: v.personality, faith: faithOf(v).prompt, list, items: [...itemsOf(v, list)], keep: limit(list) };
}

/** Let go of item `number` (from 1) of a list, if it is still the same item the villager chose from. */
export function applyForget(v: Villager, input: ForgetInput, number: number) {
  const i = Math.round(number) - 1;
  const chosen = input.items[i];
  if (chosen === undefined) return;
  if (input.list === "notes") {
    const at = v.notes.indexOf(chosen);
    if (at >= 0) v.notes.splice(at, 1);
  } else {
    const at = v.divineWords.findIndex((m) => m.text === chosen);
    if (at >= 0) v.divineWords.splice(at, 1);
  }
}

import { tidyBeliefs } from "./divine.ts";
import { Rng } from "./rng.ts";
import type { World } from "./world.ts";

export const SAVE_VERSION = 2;

/**
 * A saved world: structured-clone friendly (typed arrays, Maps and Sets are kept as is),
 * so it can go straight into IndexedDB.
 */
export interface SavedWorld {
  version: number;
  savedAt: number;
  world: Omit<World, "rng"> & { rng: { state: number } };
}

export function saveWorld(w: World): SavedWorld {
  const { rng, ...rest } = w;
  return { version: SAVE_VERSION, savedAt: Date.now(), world: structuredClone({ ...rest, rng: { state: rng.state } }) };
}

/** Older saves called the player "God"; now they are the Watcher. */
const renameGod = (t: string) => t.replace(/(^|[.!?"]\s*)God\b/g, "$1The Watcher").replace(/\bGod\b/g, "the Watcher");

export function loadWorld(s: SavedWorld): World {
  if (s.version !== SAVE_VERSION && s.version !== 1) throw new Error(`Unsupported save version ${s.version}`);
  const data = structuredClone(s.world);
  // v1 had no animals or fire; wildlife repopulates over time.
  data.animals ??= [];
  data.fire ??= new Float32Array(data.width * data.height);
  data.burning ??= [];
  for (const e of data.events ?? []) e.text = renameGod(e.text);
  for (const v of data.villagers) {
    v.reflections ??= [];
    v.skills ??= {};
    v.faith ??= "faithful";
    // The player was "God" in older saves: villagers now know them as the Watcher.
    for (const b of v.beliefs ?? []) b.text = renameGod(b.text);
    v.beliefs = tidyBeliefs(v.beliefs ?? []);
    for (const m of v.recent ?? []) m.text = renameGod(m.text);
    for (const m of v.divineWords ?? []) m.text = renameGod(m.text);
    v.notes = (v.notes ?? []).map(renameGod);
  }
  const rng = new Rng(0);
  rng.state = data.rng.state;
  return { ...data, rng };
}

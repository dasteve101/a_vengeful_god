import { Rng } from "./rng.ts";
import type { World } from "./world.ts";

export const SAVE_VERSION = 1;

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

export function loadWorld(s: SavedWorld): World {
  if (s.version !== SAVE_VERSION) throw new Error(`Unsupported save version ${s.version}`);
  const data = structuredClone(s.world);
  const rng = new Rng(0);
  rng.state = data.rng.state;
  return { ...data, rng };
}

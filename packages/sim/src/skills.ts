/**
 * Strengths and weaknesses: each villager is faster at one thing and slower at another. They are
 * plain speed multipliers on work (and walking), shown in the villager's description and prompt.
 */
import { SKILLS, type BuildingType, type Skill, type Skills, type Work } from "@avg/shared";
import type { Rng } from "./rng.ts";

export { SKILLS };

/** The skill each kind of preferred work uses most. */
export const WORK_SKILL: Record<Work, Skill> = {
  woodcutting: "wood",
  masonry: "stone",
  building: "building",
  farming: "farming",
  hunting: "hunting",
};

/** The same, by scripted role. */
export const ROLE_SKILL: Record<string, Skill> = { woodcutter: "wood", mason: "stone", builder: "building", farmer: "farming", hunter: "hunting" };

/** Verb phrases for descriptions: "Builds at 0.9× speed". */
export const SKILL_VERB: Record<Skill, string> = {
  wood: "Cuts wood",
  stone: "Quarries stone",
  berries: "Gathers berries",
  farming: "Plants and harvests",
  building: "Builds",
  hunting: "Hunts and fights",
  walking: "Walks",
};

/** Short names for prompts: "berries", "building"… */
export const SKILL_WORDS: Record<Skill, string> = {
  wood: "cutting wood",
  stone: "quarrying stone",
  berries: "gathering berries",
  farming: "planting and harvesting",
  building: "building",
  hunting: "hunting and fighting",
  walking: "walking",
};

/** Multipliers for villagers made at the ritual (the founders pick which skills). */
export const RITUAL_STRENGTH = 1.2;
export const RITUAL_WEAKNESS = 0.8;

export const skill = (v: { skills?: Skills }, s: Skill): number => v.skills?.[s] ?? 1;

/** A strength (1.1–1.3×) in `strength`, and a matching weakness in some other skill. */
export function rollSkills(rng: Rng, strength: Skill): Skills {
  const up = [1.1, 1.2, 1.3][rng.int(0, 3)]!;
  const others = SKILLS.filter((s) => s !== strength);
  const weak = others[rng.int(0, others.length)]!;
  return { [strength]: up, [weak]: Math.round((2 - up) * 10) / 10 };
}

const fmt = (m: number) => `${m.toFixed(1)}×`;

/** "Gathers berries at 1.1× speed", strengths first. */
export function describeSkills(skills: Skills | undefined): string[] {
  return Object.entries(skills ?? {})
    .filter(([, m]) => m !== undefined && Math.abs(m - 1) > 1e-6)
    .sort((a, b) => b[1]! - a[1]!)
    .map(([s, m]) => `${SKILL_VERB[s as Skill]} at ${fmt(m!)} speed`);
}

// ---------- Builders' favourite buildings ----------

/** Buildings a builder can be especially fond of. */
export const FAVOURITE_CHOICES = ["house", "farm", "granary", "log_pile", "stone_pile", "shrine", "well", "palisade"] as const satisfies readonly BuildingType[];
/** Speed on a favourite building. */
export const FAVOURITE_SPEED = 1.15;

const plural = (t: BuildingType) => (t === "log_pile" ? "log piles" : t === "stone_pile" ? "stone piles" : `${t}s`);

/** One or two favourites. */
export function rollFavourites(rng: Rng): BuildingType[] {
  const pool = [...FAVOURITE_CHOICES] as BuildingType[];
  const n = rng.chance(0.5) ? 2 : 1;
  const out: BuildingType[] = [];
  for (let i = 0; i < n; i++) out.push(pool.splice(rng.int(0, pool.length - 1), 1)[0]!);
  return out;
}

/** "Likes building farms and wells (1.15× faster)". */
export function describeFavourites(f: BuildingType[] | undefined): string | undefined {
  if (!f?.length) return undefined;
  return `Likes building ${f.map(plural).join(" and ")} (${FAVOURITE_SPEED}× faster)`;
}

export const favouriteSpeed = (v: { favourites?: BuildingType[] }, t: BuildingType) => (v.favourites?.includes(t) ? FAVOURITE_SPEED : 1);

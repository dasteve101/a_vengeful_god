/**
 * The shrine ritual (DESIGN.md section 8). Once a day, at any time, villagers who chose `attend_ritual` wait at a
 * shrine; once two are there, the first two become founders and `w.ritual` is set. The game then
 * pauses while the founders talk (driven by the brain, outside the sim), and the Watcher approves or
 * denies what they agreed, or the talk fails. `resolveRitual` applies the outcome.
 */
import { SKILLS, WORKS, type Building, type Proposal, type Skills, type Work } from "@avg/shared";
import { rollFaith } from "./faith.ts";
import { expansionistUrge, rollDrive } from "./drive.ts";
import { RITUAL_STRENGTH, RITUAL_WEAKNESS, WORK_SKILL, describeSkills, rollFavourites } from "./skills.ts";
import { CONFIG, MINUTES_PER_TICK } from "./config.ts";
import { experience } from "./divine.ts";
import {
  minuteOfDay,
  buildingCenter,
  dayNumber,
  livingVillagers,
  logEvent,
  newVillager,
  remember,
  tileOf,
  trigger,
  villagerColor,
  type Villager,
  type World,
} from "./world.ts";
import { nearestPassable } from "./worldgen.ts";
import { villageSummary } from "./observe.ts";

export { WORKS };

/** Role (used by scripted villagers) and preference text for each kind of work. */
export const WORK_SPEC: Record<Work, { role: string; preference: string }> = {
  woodcutting: { role: "woodcutter", preference: "Prefers woodcutting: likes to keep the log pile well stocked." },
  masonry: { role: "mason", preference: "Prefers masonry: likes to keep the stone pile well stocked." },
  building: { role: "builder", preference: "Prefers building: likes to see a bed for every villager." },
  farming: { role: "farmer", preference: "Prefers farming and foraging: likes a full granary." },
  hunting: { role: "hunter", preference: "Prefers hunting and keeping the village safe from wild animals." },
};

export function workOf(v: { role: string; preference: string }): Work | undefined {
  return WORKS.find((k) => WORK_SPEC[k].role === v.role) ?? WORKS.find((k) => WORK_SPEC[k].preference === v.preference);
}

const R = () => CONFIG.ritual;

export interface RitualInfo {
  /** Every shrine has held its ritual today (whatever the outcome). */
  held: boolean;
  /** Shrines that can still hold one today. */
  shrinesFree: number;
  /** Names waiting at a shrine for it. */
  waiting: string[];
  /** Why the village can't hold one at all (no shrine, too many people), if so. */
  blocked?: string;
  /** The village has food to spare and a spare bed: it can afford another person. */
  ready: boolean;
}

/** Can the village afford another person? Enough food; a small village needs less. Beds can come later. */
export function readyToGrow(s: { population: number; foodDays: number }): boolean {
  return s.foodDays >= (s.population <= R().smallVillage ? R().smallVillageFoodDays : R().readyFoodDays);
}

/** Why not yet, in plain words (for the prompt). */
export function notReadyReason(s: { population: number; foodDays: number }): string {
  return `${s.population <= R().smallVillage ? R().smallVillageFoodDays : R().readyFoodDays}+ days of food stored`;
}

export const isShrine = (b: Building) => (b.type === "shrine" || b.type === "temple") && b.complete;

/** A shrine that can still hold today's ritual (each holds one a day). */
export const shrineAvailable = (w: World, b: Building) => isShrine(b) && b.ritualDay !== dayNumber(w) && w.ritual?.shrineId !== b.id;

export function ritualInfo(w: World): RitualInfo {
  const blocked = ![...w.buildings.values()].some(isShrine)
    ? "There is no shrine."
    : livingVillagers(w).length >= R().maxPopulation
      ? "The village is as large as it can be."
      : undefined;
  const s = villageSummary(w);
  const free = [...w.buildings.values()].filter((b) => shrineAvailable(w, b)).length;
  return {
    ready: readyToGrow(s),
    held: free === 0,
    shrinesFree: free,
    waiting: attendees(w).map((v) => v.name),
    blocked,
  };
}

/** Villagers at a shrine, waiting for the ritual (in order of arrival). */
function attendees(w: World): Villager[] {
  return livingVillagers(w)
    .filter((v) => v.task?.action.type === "attend_ritual" && v.task.arrivedTick !== undefined)
    .sort((a, b) => a.task!.arrivedTick! - b.task!.arrivedTick!);
}

/**
 * The shrine a villager should go to for the ritual: the open shrine where the most others are
 * already waiting (or on their way), earliest arrival first. Undefined if nobody is: go to the nearest.
 */
export function ritualShrineFor(w: World, v: Villager): Building | undefined {
  const score = new Map<number, number>();
  for (const o of livingVillagers(w)) {
    if (o.id === v.id || o.task?.action.type !== "attend_ritual" || o.task.buildingId === undefined) continue;
    const b = w.buildings.get(o.task.buildingId);
    if (!b || !shrineAvailable(w, b)) continue;
    // Someone already there counts for more than someone on their way.
    score.set(b.id, (score.get(b.id) ?? 0) + (o.task.arrivedTick !== undefined ? 10 : 1));
  }
  let best: Building | undefined, bestScore = 0;
  for (const [id, s] of score) if (s > bestScore) (best = w.buildings.get(id)), (bestScore = s);
  return best;
}

/** Can a villager set off for the ritual now? Null if so, else why not. */
export function cannotAttend(w: World): string | null {
  const r = ritualInfo(w);
  if (r.blocked) return r.blocked;
  if (r.held) return "Every shrine has held its ritual today (each can hold one a day, so the next can be tomorrow).";
  return null;
}

/** Called when a villager reaches the shrine for the ritual. */
export function arriveAtRitual(w: World, v: Villager) {
  const others = attendees(w).filter((o) => o.id !== v.id);
  v.task!.arrivedTick = w.tick;
  logEvent(w, "ritual", `${v.name} is waiting at the shrine for the ritual${others.length ? "" : "; one more person is needed"}.`, { villagerId: v.id, pos: { ...v.pos } });
  if (others.length === 0) {
    // Let the village know someone is waiting: one more is needed.
    for (const o of livingVillagers(w)) {
      if (o.id === v.id || o.asleep) continue;
      trigger(o, `${v.name} is waiting at the shrine for the ritual; one more person is needed to ask the Watcher for a new villager.`);
    }
  }
}

/** While attending: keep waiting, or finish if the ritual can't happen. */
export function waitAtRitual(w: World, v: Villager): "running" | "move" | { done: string } {
  if (w.ritual?.founders.includes(v.id)) return "running"; // talking (the game is paused)
  const shrine = v.task?.buildingId !== undefined ? w.buildings.get(v.task.buildingId) : undefined;
  if (!shrine || !shrineAvailable(w, shrine)) return "move";
  // Alone here while someone waits at another open shrine: go and join them.
  const here = attendees(w).filter((o) => o.task!.buildingId === shrine.id);
  const best = ritualShrineFor(w, v);
  if (here.length <= 1 && best && best.id !== shrine.id) {
    // Only the later of two lone waiters moves, or they would swap shrines for ever.
    const mine = [v.task!.arrivedTick ?? w.tick, v.id] as const;
    const earlierThere = attendees(w).some(
      (o) => o.task!.buildingId === best.id && (o.task!.arrivedTick! < mine[0] || (o.task!.arrivedTick === mine[0] && o.id < mine[1])),
    );
    if (earlierThere) return "move";
  }
  const r = ritualInfo(w);
  if (r.blocked) return { done: r.blocked };
  const waited = (w.tick - (v.task?.arrivedTick ?? w.tick)) * MINUTES_PER_TICK;
  if (waited >= R().waitMinutes) return { done: `Nobody else came to the ritual after ${Math.round(waited / 60)} hours of waiting, so it could not be held.` };
  return "running";
}

/**
 * Each tick: start a ritual when two villagers are waiting at the same shrine. Also, once a day,
 * tell everyone awake when the village becomes able to afford another person.
 */
export function updateRitual(w: World) {
  if (w.ritual) return;
  // Nudges now and then; pairing every tick, so a ritual starts the moment the second person arrives.
  if (w.tick % 10 === 0) {
    const r = ritualInfo(w);
    if (!r.held && !r.blocked) {
      nudgePair(w, r);
      expansionistUrge(w, { shrinesFree: r.shrinesFree, waiting: r.waiting, foodDays: villageSummary(w).foodDays });
    }
  }
  const byShrine = new Map<number, Villager[]>();
  for (const v of attendees(w)) {
    const id = v.task!.buildingId ?? -1;
    byShrine.set(id, [...(byShrine.get(id) ?? []), v]);
  }
  for (const [shrineId, list] of byShrine) {
    const sh = w.buildings.get(shrineId);
    if (list.length < 2 || !sh || !shrineAvailable(w, sh)) continue;
    const [a, b] = list as [Villager, Villager];
    w.ritual = { day: dayNumber(w), shrineId, founders: [a.id, b.id], startedTick: w.tick };
    const shrine = w.buildings.get(shrineId);
    if (shrine) shrine.ritualDay = dayNumber(w);
    logEvent(w, "ritual", `${a.name} and ${b.name} began the ritual at the shrine, to ask the Watcher for a new soul.`, { pos: { ...a.pos } });
    for (const o of list.slice(2)) {
      o.task = null;
      remember(w, o, `${a.name} and ${b.name} came first, so they lead the ritual; you watched.`);
      trigger(o, `${a.name} and ${b.name} are leading the ritual.`);
    }
    return;
  }
}

/** The speed multipliers a proposal's strength and weakness give. */
export const proposalSkills = (p: Proposal): Skills => ({ [p.strength]: RITUAL_STRENGTH, [p.weakness]: RITUAL_WEAKNESS });

const SCRIPTED_PERSONALITY =
  "Born in a charcoal-burner's hut at the forest edge, they are steady and patient, slow to anger and quick to laugh. They rise before the sun, keep their tools clean, and hum old songs while they work. They are wary of strangers at first but fiercely loyal once they trust you, and they still leave a crust out for the birds each morning.";

/** A plain proposal without a model: someone for the least-preferred kind of work. */
export function scriptedProposal(w: World): Proposal {
  const counts = new Map<Work, number>(WORKS.map((k) => [k, 0]));
  for (const v of livingVillagers(w)) {
    const k = workOf(v);
    if (k) counts.set(k, counts.get(k)! + 1);
  }
  const work = (["farming", ...WORKS] as Work[]).reduce((best, k) => (counts.get(k)! < counts.get(best)! ? k : best), "farming");
  const names = ["Hild", "Bran", "Ysolde", "Cuthbert", "Agnes", "Odo", "Mildred", "Rowan", "Elswith", "Godric", "Tamsin", "Wulf"];
  const name = names.find((n) => checkProposal(w, { name: n, work, strength: "walking", weakness: "stone", personality: SCRIPTED_PERSONALITY }) === null) ?? "Newborn";
  const strength = WORK_SKILL[work];
  return { name, work, strength, weakness: strength === "walking" ? "stone" : "walking", personality: SCRIPTED_PERSONALITY };
}

/**
 * While the village can afford another person and nobody is waiting at a shrine, every few daytime
 * hours two villagers (the most devout of those free to go) each feel it is time, and are named to
 * each other. Just a thought in their heads: they may still say no.
 */
function nudgePair(w: World, r: RitualInfo) {
  if (!r.ready || r.waiting.length) return;
  const m = minuteOfDay(w);
  if (m < 7 * 60 || m >= 19 * 60) return;
  if (w.ritualNudgeTick !== undefined && (w.tick - w.ritualNudgeTick) * MINUTES_PER_TICK < R().nudgeEveryMinutes) return;
  const free = livingVillagers(w)
    .filter((v) => !v.asleep && v.hunger < 60 && v.energy > 30 && v.task?.action.type !== "attend_ritual" && !["douse", "flee", "hunt"].includes(v.task?.action.type ?? ""))
    .sort((a, b) => Number(b.drive === "expansionist") - Number(a.drive === "expansionist") || b.piety - a.piety);
  if (free.length < 2) return;
  // Not two who recently deadlocked together, if anyone else will do.
  const clash = (x: Villager, y: Villager) =>
    [[x, y], [y, x]].some(([p, q]) => p!.ritualFailedWith?.id === q!.id && (w.tick - p!.ritualFailedWith.tick) * MINUTES_PER_TICK < R().avoidPartnerMinutes);
  let pair: [Villager, Villager] | undefined;
  for (let i = 0; i < free.length && !pair; i++)
    for (let j = i + 1; j < free.length && !pair; j++) if (!clash(free[i]!, free[j]!)) pair = [free[i]!, free[j]!];
  if (!pair) return;
  const [a, b] = pair;
  w.ritualNudgeTick = w.tick;
  for (const [v, other] of [[a, b], [b, a]] as const) {
    trigger(
      v,
      `You feel the village is ready for a new person: there is food to spare${livingVillagers(w).length <= R().smallVillage ? ", and so few of you are left" : ""}. You could go to the shrine with ${other.name} and ask the Watcher for one (attend_ritual).`,
    );
  }
}

/** Words in a proposal (what the 250-word limit counts). */
export const proposalWords = (p: Proposal) => `${p.name} ${p.personality}`.split(/\s+/).filter(Boolean).length;

/** Null if the proposal is acceptable, else why not (shown to the founders). */
export function checkProposal(w: World, p: Proposal): string | null {
  if (!/^[A-Z][a-z]{1,11}$/.test(p.name)) return `"${p.name}" is not a name (one word, capitalised).`;
  if (w.villagers.some((v) => v.name.toLowerCase() === p.name.toLowerCase())) return `The name ${p.name} is already taken.`;
  if (!WORKS.includes(p.work)) return `"${p.work}" is not a kind of work.`;
  if (!SKILLS.includes(p.strength) || !SKILLS.includes(p.weakness)) return "Choose a strength and a weakness from the list.";
  if (p.strength === p.weakness) return "Their strength and weakness must be different things.";
  const pw = p.personality.split(/\s+/).filter(Boolean).length;
  if (pw < R().minPersonalityWords)
    return `The description of who they are is only ${pw} words: give at least ${R().minPersonalityWords} (where they come from, their temperament, habits, what they care about, how they treat others, something particular about them).`;
  const words = proposalWords(p);
  if (words > R().maxProposalWords) return `The proposal is ${words} words; it must be ${R().maxProposalWords} or fewer.`;
  return null;
}

export type RitualOutcome = "approved" | "denied" | "failed";

/**
 * Apply the outcome of the ritual under way: create the new villager (approved), or tell the
 * founders the Watcher refused (denied), or that they could not agree (failed). Returns the newcomer.
 */
export function resolveRitual(w: World, outcome: RitualOutcome, proposal?: Proposal): Villager | undefined {
  const rit = w.ritual;
  if (!rit) return undefined;
  w.ritual = undefined;
  const founders = rit.founders.map((id) => w.villagers.find((v) => v.id === id)!).filter(Boolean);
  const [a, b] = founders as [Villager, Villager];
  for (const f of founders) {
    if (f.task?.action.type === "attend_ritual") f.task = null;
    f.wantsDecision = true;
  }
  const other = (f: Villager) => (f.id === a.id ? b : a);
  const shrine = w.buildings.get(rit.shrineId);

  if (outcome === "failed" || !proposal) {
    logEvent(w, "ritual", `${a.name} and ${b.name} could not agree; the ritual failed.`, { pos: { ...a.pos } });
    for (const f of founders) {
      const o = other(f);
      remember(w, f, `At the ritual you and ${o.name} could not agree on a new person in time; the ritual failed. Next time you will try with someone other than ${o.name}.`);
      f.ritualFailedWith = { id: o.id, tick: w.tick };
    }
    return undefined;
  }
  const desc = `${proposal.name}, ${proposal.work === "hunting" ? "a hunter" : `who will prefer ${proposal.work}`}: "${proposal.personality}" (${describeSkills(proposalSkills(proposal)).join("; ").toLowerCase()})`;
  for (const f of founders) remember(w, f, `At the ritual you and ${other(f).name} asked the Watcher for ${desc}.`);

  if (outcome === "denied") {
    logEvent(w, "ritual", `The Watcher refused ${a.name} and ${b.name}'s request for ${proposal.name}.`, { pos: { ...a.pos } });
    for (const f of founders) {
      experience(w, f, `You and ${other(f).name} asked the Watcher for a new villager, ${proposal.name}, and the Watcher REFUSED: nobody appeared at the shrine.`, "refusal", "target");
    }
    return undefined;
  }

  const spec = WORK_SPEC[proposal.work];
  const at = shrine ? buildingCenter(shrine) : { ...a.pos };
  const spot = nearestPassable(w, tileOf({ x: at.x, y: at.y + 1.5 }));
  const nv = newVillager(
    w,
    { name: proposal.name, personality: proposal.personality, preference: spec.preference, role: spec.role, skills: proposalSkills(proposal), faith: rollFaith(w.rng), drive: rollDrive(w.rng), favourites: proposal.work === "building" ? rollFavourites(w.rng) : undefined },
    spot,
    villagerColor(w.villagers.length),
  );
  nv.hunger = 0;
  nv.energy = 100;
  nv.piety = Math.max(nv.piety, 30); // fresh from the Watcher's hand
  nv.knownPlaces = new Set([...a.knownPlaces, ...b.knownPlaces]);
  nv.triggers = [
    `You have just come into being at the shrine, by the Watcher's will, at the request of ${a.name} and ${b.name}. They asked for someone like you: "${proposal.personality}" Look around, find out what the village needs, and get to work.`,
  ];
  remember(w, nv, `You came into being at the shrine, asked for by ${a.name} and ${b.name}.`);
  logEvent(w, "birth", `${nv.name} came into being at the shrine, asked for by ${a.name} and ${b.name}.`, { villagerId: nv.id, pos: { ...nv.pos } });
  for (const f of founders) {
    experience(w, f, `The Watcher granted what you and ${other(f).name} asked for at the ritual: ${nv.name} appeared at the shrine.`, "blessing", "target");
  }
  for (const v of livingVillagers(w)) {
    if (v.id === nv.id || founders.includes(v)) continue;
    remember(w, v, `A new villager, ${nv.name}, appeared at the shrine, asked for by ${a.name} and ${b.name}.`);
    if (!v.asleep) trigger(v, `${nv.name} has joined the village.`);
  }
  return nv;
}

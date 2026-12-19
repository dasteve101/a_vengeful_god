/**
 * The shrine ritual (DESIGN.md section 8). At dawn, villagers who chose `attend_ritual` wait at a
 * shrine; once two are there, the first two become founders and `w.ritual` is set. The game then
 * pauses while the founders talk (driven by the brain, outside the sim), and God approves or
 * denies what they agreed, or the talk fails. `resolveRitual` applies the outcome.
 */
import { SKILLS, WORKS, type Building, type Proposal, type Skills, type Work } from "@avg/shared";
import { RITUAL_STRENGTH, RITUAL_WEAKNESS, WORK_SKILL, describeSkills } from "./skills.ts";
import { CONFIG } from "./config.ts";
import { experience } from "./divine.ts";
import {
  buildingCenter,
  clock,
  dayNumber,
  livingVillagers,
  logEvent,
  minuteOfDay,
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
  /** Within the dawn window now. */
  open: boolean;
  /** Villagers may set off now (shortly before the window, or during it). */
  canAttend: boolean;
  /** Already held today (whatever the outcome). */
  held: boolean;
  /** Names waiting at a shrine for it. */
  waiting: string[];
  /** Why the village can't hold one at all (no shrine, too many people), if so. */
  blocked?: string;
  /** The village has food to spare and a spare bed: it can afford another person. */
  ready: boolean;
}

export const isShrine = (b: Building) => (b.type === "shrine" || b.type === "temple") && b.complete;

export function ritualInfo(w: World): RitualInfo {
  const m = minuteOfDay(w);
  const open = m >= R().start && m < R().end;
  const blocked = ![...w.buildings.values()].some(isShrine)
    ? "There is no shrine."
    : livingVillagers(w).length >= R().maxPopulation
      ? "The village is as large as it can be."
      : undefined;
  const s = villageSummary(w);
  return {
    ready: s.foodDays >= R().readyFoodDays && s.beds > s.population,
    open,
    canAttend: m >= R().start - R().earlyMinutes && m < R().end,
    held: w.lastRitualDay === dayNumber(w) || !!w.ritual,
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

/** Can a villager set off for the ritual now? Null if so, else why not. */
export function cannotAttend(w: World): string | null {
  const r = ritualInfo(w);
  if (r.blocked) return r.blocked;
  if (r.held) return "The ritual has already been held today; it is held again tomorrow at dawn (05:00-09:00).";
  if (!r.canAttend) return `The ritual is held at dawn, between 05:00 and 09:00 (it is now ${clock(w)}).`;
  return null;
}

/** Called when a villager reaches the shrine for the ritual. */
export function arriveAtRitual(w: World, v: Villager) {
  const others = attendees(w).filter((o) => o.id !== v.id);
  v.task!.arrivedTick = w.tick;
  if (others.length === 0) {
    // Let the village know someone is waiting: one more is needed.
    for (const o of livingVillagers(w)) {
      if (o.id === v.id || o.asleep) continue;
      trigger(o, `${v.name} is waiting at the shrine for the dawn ritual; one more person is needed to ask God for a new villager.`);
    }
  }
}

/** While attending: keep waiting, or finish if the ritual can't happen. */
export function waitAtRitual(w: World, v: Villager): "running" | { done: string } {
  if (w.ritual?.founders.includes(v.id)) return "running"; // talking (the game is paused)
  const r = ritualInfo(w);
  if (r.held) return { done: "The ritual has been held today." };
  if (r.blocked) return { done: r.blocked };
  if (minuteOfDay(w) >= R().end) return { done: "Nobody else came to the ritual before 09:00, so it could not be held." };
  return "running";
}

/** Each tick: start a ritual when two villagers are waiting at the same shrine in the window. */
export function updateRitual(w: World) {
  if (w.ritual) return;
  const r = ritualInfo(w);
  if (!r.open || r.held || r.blocked) return;
  const byShrine = new Map<number, Villager[]>();
  for (const v of attendees(w)) {
    const id = v.task!.buildingId ?? -1;
    byShrine.set(id, [...(byShrine.get(id) ?? []), v]);
  }
  for (const [shrineId, list] of byShrine) {
    if (list.length < 2) continue;
    const [a, b] = list as [Villager, Villager];
    w.ritual = { day: dayNumber(w), shrineId, founders: [a.id, b.id], startedTick: w.tick };
    w.lastRitualDay = dayNumber(w);
    logEvent(w, "ritual", `${a.name} and ${b.name} began the ritual at the shrine, to ask God for a new soul.`, { pos: { ...a.pos } });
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

/** A plain proposal without a model: someone for the least-preferred kind of work. */
export function scriptedProposal(w: World): Proposal {
  const counts = new Map<Work, number>(WORKS.map((k) => [k, 0]));
  for (const v of livingVillagers(w)) {
    const k = workOf(v);
    if (k) counts.set(k, counts.get(k)! + 1);
  }
  const work = (["farming", ...WORKS] as Work[]).reduce((best, k) => (counts.get(k)! < counts.get(best)! ? k : best), "farming");
  const names = ["Hild", "Bran", "Ysolde", "Cuthbert", "Agnes", "Odo", "Mildred", "Rowan", "Elswith", "Godric", "Tamsin", "Wulf"];
  const name = names.find((n) => checkProposal(w, { name: n, work, strength: "walking", weakness: "stone", personality: "x x x x x" }) === null) ?? "Newborn";
  const strength = WORK_SKILL[work];
  return { name, work, strength, weakness: strength === "walking" ? "stone" : "walking", personality: "Willing and steady, glad to be alive." };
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
  if (p.personality.trim().length < 5) return "Describe who they are.";
  const words = proposalWords(p);
  if (words > R().maxProposalWords) return `The proposal is ${words} words; it must be ${R().maxProposalWords} or fewer.`;
  return null;
}

export type RitualOutcome = "approved" | "denied" | "failed";

/**
 * Apply the outcome of the ritual under way: create the new villager (approved), or tell the
 * founders God refused (denied), or that they could not agree (failed). Returns the newcomer.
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
    for (const f of founders) remember(w, f, `At the ritual you and ${other(f).name} could not agree on a new person in time; the ritual failed.`);
    return undefined;
  }
  const desc = `${proposal.name}, ${proposal.work === "hunting" ? "a hunter" : `who will prefer ${proposal.work}`}: "${proposal.personality}" (${describeSkills(proposalSkills(proposal)).join("; ").toLowerCase()})`;
  for (const f of founders) remember(w, f, `At the ritual you and ${other(f).name} asked God for ${desc}.`);

  if (outcome === "denied") {
    logEvent(w, "ritual", `God refused ${a.name} and ${b.name}'s request for ${proposal.name}.`, { pos: { ...a.pos } });
    for (const f of founders) {
      experience(w, f, `You and ${other(f).name} asked God for a new villager, ${proposal.name}, and God REFUSED: nobody appeared at the shrine.`, "refusal", "target");
    }
    return undefined;
  }

  const spec = WORK_SPEC[proposal.work];
  const at = shrine ? buildingCenter(shrine) : { ...a.pos };
  const spot = nearestPassable(w, tileOf({ x: at.x, y: at.y + 1.5 }));
  const nv = newVillager(
    w,
    { name: proposal.name, personality: proposal.personality, preference: spec.preference, role: spec.role, skills: proposalSkills(proposal) },
    spot,
    villagerColor(w.villagers.length),
  );
  nv.hunger = 0;
  nv.energy = 100;
  nv.piety = 40;
  nv.knownPlaces = new Set([...a.knownPlaces, ...b.knownPlaces]);
  nv.triggers = [
    `You have just come into being at the shrine, by God's will, at the request of ${a.name} and ${b.name}. They asked for someone like you: "${proposal.personality}" Look around, find out what the village needs, and get to work.`,
  ];
  remember(w, nv, `You came into being at the shrine, asked for by ${a.name} and ${b.name}.`);
  logEvent(w, "birth", `${nv.name} came into being at the shrine, asked for by ${a.name} and ${b.name}.`, { villagerId: nv.id, pos: { ...nv.pos } });
  for (const f of founders) {
    experience(w, f, `God granted what you and ${other(f).name} asked for at the ritual: ${nv.name} appeared at the shrine.`, "blessing", "target");
  }
  for (const v of livingVillagers(w)) {
    if (v.id === nv.id || founders.includes(v)) continue;
    remember(w, v, `A new villager, ${nv.name}, appeared at the shrine, asked for by ${a.name} and ${b.name}.`);
    if (!v.asleep) trigger(v, `${nv.name} has joined the village.`);
  }
  return nv;
}

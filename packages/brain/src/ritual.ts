/**
 * The founders' conversation at the shrine ritual (DESIGN.md section 8): two villagers take turns
 * until both agree to the same proposal, or they run out of messages or time.
 */
import { SKILLS, WORKS, type Proposal, type Skill, type Work } from "@avg/shared";
import { CONFIG, RITUAL_STRENGTH, RITUAL_WEAKNESS, SKILL_WORDS, WORK_SKILL, WORK_SPEC, checkProposal, describeSkills, livingVillagers, observe, workOf, type Observation, type Villager, type World } from "@avg/sim";
import { villageLines } from "./prompt.ts";
import type { JsonSchema } from "./schema.ts";
import type { RequestStats } from "./index.ts";

export interface RitualLine {
  /** Speaker's villager id; undefined for notes from the ritual itself. */
  speakerId?: number;
  speaker: string;
  text: string;
}

export type RitualAction = "propose" | "agree" | "discuss";

export interface RitualTurn {
  message: string;
  action: RitualAction;
  proposal: Proposal;
}

export interface CurrentProposal {
  proposal: Proposal;
  by: string;
  /** Names of founders who back it (the proposer, then whoever agrees). */
  supporters: string[];
}

export interface RitualTurnInput {
  obs: Observation;
  partner: { name: string; personality: string; preference: string; abilities: string[] };
  /** Everyone living, with the work they prefer and what they are faster or slower at. */
  villagers: { name: string; work: string; abilities: string[] }[];
  transcript: RitualLine[];
  current?: CurrentProposal;
  messagesLeft: number;
  /** Why this speaker's last proposal was turned away, if it was. */
  note?: string;
}

export interface RitualTurnResult {
  turn: RitualTurn;
  stats?: RequestStats;
}

// ---------- Prompt ----------

const WORK_WORDS: Record<Work, string> = {
  woodcutting: "woodcutting (keeps the log pile stocked)",
  masonry: "masonry (keeps the stone pile stocked)",
  building: "building (houses, farms and other buildings)",
  farming: "farming and foraging (food)",
  hunting: "hunting (meat, and keeping wild animals away)",
};

export function ritualMessage(r: RitualTurnInput): string {
  const o = r.obs;
  const lines = [`YOU ARE ${o.name}.`, `Personality: ${o.personality}`, `Preferred work: ${o.preference}`];
  if (o.abilities.length) lines.push(`Abilities: ${o.abilities.join("; ")}.`);
  lines.push(`Faith: ${o.faith}`);
  if (o.beliefs.length) lines.push(`Your beliefs about God:\n${o.beliefs.map((b) => `- ${b.text} (${Math.round(b.confidence)}% sure)`).join("\n")}`);
  lines.push(
    `\nIt is ${o.clock}. You and ${r.partner.name} are at the shrine for the ritual: together you will ask God for a new person to join the village. ` +
      `${r.partner.name}: ${r.partner.personality} ${r.partner.preference}${r.partner.abilities.length ? ` ${r.partner.abilities.join("; ")}.` : ""}`,
  );
  lines.push(
    "Talk it over and agree on ONE new person: a new first name, the work they will prefer, who they are " +
      '(personality: one or two full sentences in plain words, e.g. "A fisherman\'s son who works from dawn to dusk and sings while he works."), ' +
      `their STRENGTH (one thing they will do at ${RITUAL_STRENGTH}x speed) and their WEAKNESS (one other thing they will do at only ${RITUAL_WEAKNESS}x speed). ` +
      "Think about what the village needs most: pick a strength that fills a gap, and a weakness the village can live with. God hears everything you say, and then decides whether to grant it.",
  );
  lines.push(`Kinds of work: ${WORKS.map((k) => WORK_WORDS[k]).join("; ")}.`);
  lines.push(`Strengths and weaknesses: ${SKILLS.map((s) => `${s} (${SKILL_WORDS[s]})`).join(", ")}.`);
  lines.push(...villageLines(o).filter((l) => !l.startsWith("RITUAL")));
  lines.push(`The villagers now:\n${r.villagers.map((v) => `- ${v.name}: prefers ${v.work}${v.abilities.length ? `; ${v.abilities.join("; ").toLowerCase()}` : ""}`).join("\n")}`);
  lines.push(
    r.transcript.length
      ? `\nTHE CONVERSATION SO FAR:\n${r.transcript.map((l) => (l.speakerId === undefined ? `(${l.text})` : `${l.speaker}: ${l.text}`)).join("\n")}`
      : "\nNobody has spoken yet: you speak first. Open the ritual: say to God why you have come and what you think the village needs, and ask " +
          `${r.partner.name} what they think. Don't propose anyone yet (action "discuss").`,
  );
  if (r.current) {
    const p = r.current.proposal;
    lines.push(
      `CURRENT PROPOSAL (by ${r.current.by}; agreed by ${r.current.supporters.join(" and ")}): ${p.name}, prefers ${p.work}, strength ${p.strength}, weakness ${p.weakness}: "${p.personality}"`,
    );
  } else lines.push("CURRENT PROPOSAL: none yet.");
  if (r.note) lines.push(`Your last proposal was turned away: ${r.note}`);
  lines.push(
    `${r.messagesLeft} message${r.messagesLeft === 1 ? "" : "s"} left between you. If you have not both agreed by then, the ritual fails and nobody new comes.`,
  );
  lines.push(
    `\nYour turn. Speak to ${r.partner.name} (under 60 words, plain words, in character: you may disagree, ask questions or suggest changes). Then choose an action:\n` +
      '- "propose": put forward a person, or change the current proposal. Fill in "proposal".\n' +
      '- "agree": accept the current proposal exactly as it is. Agree as soon as it is good enough.\n' +
      '- "discuss": only talk.\n' +
      'With "agree" or "discuss", "proposal" is ignored: copy the current one.\n' +
      'Reply with only JSON: {"message": "...", "action": "propose|agree|discuss", "proposal": {"name": "...", "work": "...", "strength": "...", "weakness": "...", "personality": "..."}}',
  );
  return lines.join("\n");
}

export const RITUAL_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    message: { type: "string", minLength: 1, maxLength: CONFIG.ritual.maxMessageChars },
    action: { enum: ["propose", "agree", "discuss"] },
    proposal: {
      type: "object",
      properties: {
        name: { type: "string", pattern: "^[A-Z][a-z]{1,11}$" },
        work: { enum: [...WORKS] },
        strength: { enum: [...SKILLS] },
        weakness: { enum: [...SKILLS] },
        personality: { type: "string", minLength: 5, maxLength: 400 },
      },
      required: ["name", "work", "strength", "weakness", "personality"],
      additionalProperties: false,
    },
  },
  required: ["message", "action", "proposal"],
  additionalProperties: false,
};

export function parseRitualTurn(raw: unknown): RitualTurn {
  const r = raw as Partial<RitualTurn> | null;
  if (!r || typeof r.message !== "string" || !["propose", "agree", "discuss"].includes(r.action as string) || !r.proposal) {
    throw new Error("bad ritual turn");
  }
  return {
    message: r.message.slice(0, CONFIG.ritual.maxMessageChars),
    action: r.action as RitualAction,
    proposal: {
      name: String(r.proposal.name),
      work: r.proposal.work as Work,
      strength: r.proposal.strength as Skill,
      weakness: r.proposal.weakness as Skill,
      personality: String(r.proposal.personality).trim(),
    },
  };
}

// ---------- Scripted founders ----------

const NAMES = ["Hild", "Bran", "Ysolde", "Cuthbert", "Agnes", "Odo", "Mildred", "Rowan", "Elswith", "Godric", "Tamsin", "Wulf", "Isolde", "Piers", "Bertha", "Leofric"];
const TRAITS = [
  "Hard-working and cheerful, always humming an old song.",
  "Quiet and careful, and watches before speaking.",
  "Big and willing, the first to lend a hand.",
  "Clever with their hands, always mending something.",
  "Kind to everyone, and fond of animals.",
];
const WEAK: Skill[] = ["walking", "stone", "wood", "hunting", "berries"];

export function scriptedRitualTurn(r: RitualTurnInput): RitualTurn {
  if (r.current && !r.current.supporters.includes(r.obs.name)) {
    return { message: `Yes. ${r.current.proposal.name} would do well here.`, action: "agree", proposal: r.current.proposal };
  }
  // Ask for the work fewest people prefer, farming first.
  const counts = new Map<Work, number>(WORKS.map((k) => [k, 0]));
  for (const v of r.villagers) if (counts.has(v.work as Work)) counts.set(v.work as Work, counts.get(v.work as Work)! + 1);
  const work = (["farming", ...WORKS] as Work[]).reduce((best, k) => (counts.get(k)! < counts.get(best)! ? k : best), "farming");
  const taken = new Set(r.villagers.map((v) => v.name.toLowerCase()));
  const seed = r.obs.name.length + r.villagers.length + r.transcript.length;
  const free = NAMES.filter((n) => !taken.has(n.toLowerCase()));
  const name = free[seed % Math.max(1, free.length)] ?? `Nameless${"abcdefghijklmnop"[r.villagers.length % 16]}`;
  const strength = WORK_SKILL[work];
  const weakness = WEAK.find((s, i) => s !== strength && i >= seed % WEAK.length) ?? WEAK.find((s) => s !== strength)!;
  const proposal: Proposal = { name, work, strength, weakness, personality: TRAITS[seed % TRAITS.length]! };
  return { message: `We need more ${work}. Let us ask for ${name}.`, action: "propose", proposal };
}

// ---------- Running the conversation ----------

export interface RitualResult {
  agreed: boolean;
  proposal?: Proposal;
  transcript: RitualLine[];
  /** Why it failed. */
  reason?: string;
}

export interface RitualCallbacks {
  onLine?(line: RitualLine): void;
  onProposal?(current: CurrentProposal): void;
  /** A founder is thinking (for a "…" indicator). */
  onThinking?(name: string): void;
  onStats?(stats: RequestStats): void;
}

export interface RitualOptions {
  maxMessages?: number;
  maxMs?: number;
  /** Slow scripted turns down so they can be read. */
  minTurnMs?: number;
  signal?: AbortSignal;
}

type TurnFn = (input: RitualTurnInput, v: Villager) => Promise<RitualTurnResult>;

const sameProposal = (a: Proposal, b: Proposal) =>
  a.name.toLowerCase() === b.name.toLowerCase() && a.work === b.work && a.strength === b.strength && a.weakness === b.weakness && a.personality.trim() === b.personality.trim();

/** Talk the ritual under way in `w` through to agreement or failure. Doesn't change the world. */
export async function runRitual(w: World, turn: TurnFn, cb: RitualCallbacks = {}, opts: RitualOptions = {}): Promise<RitualResult> {
  const rit = w.ritual;
  if (!rit) throw new Error("no ritual under way");
  const founders = rit.founders.map((id) => w.villagers.find((v) => v.id === id)!);
  const maxMessages = opts.maxMessages ?? CONFIG.ritual.maxMessages;
  const maxMs = opts.maxMs ?? CONFIG.ritual.maxSeconds * 1000;
  const start = performance.now();
  const transcript: RitualLine[] = [];
  const notes = new Map<number, string>();
  let current: CurrentProposal | undefined;
  const say = (l: RitualLine) => {
    transcript.push(l);
    cb.onLine?.(l);
  };

  for (let n = 0; n < maxMessages; n++) {
    if (opts.signal?.aborted) return { agreed: false, transcript, reason: "interrupted" };
    const left = maxMs - (performance.now() - start);
    if (left <= 0) return { agreed: false, transcript, reason: "time ran out" };
    const v = founders[n % 2]!;
    const partner = founders[(n + 1) % 2]!;
    const input: RitualTurnInput = {
      obs: observe(w, v),
      partner: { name: partner.name, personality: partner.personality, preference: partner.preference, abilities: describeSkills(partner.skills) },
      villagers: livingVillagers(w).map((o) => ({ name: o.name, work: workOf(o) ?? o.role, abilities: describeSkills(o.skills) })),
      transcript: [...transcript],
      current: current && { ...current, supporters: [...current.supporters] },
      messagesLeft: maxMessages - n,
      note: notes.get(v.id),
    };
    cb.onThinking?.(v.name);
    const t0 = performance.now();
    let t: RitualTurn;
    try {
      const r = await Promise.race([
        turn(input, v),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), left)),
      ]);
      t = r.turn;
      if (r.stats) cb.onStats?.(r.stats);
    } catch (e) {
      if ((e as Error).message === "timeout") return { agreed: false, transcript, reason: "time ran out" };
      t = scriptedRitualTurn(input);
    }
    const wait = (opts.minTurnMs ?? 0) - (performance.now() - t0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (opts.signal?.aborted) return { agreed: false, transcript, reason: "interrupted" };
    notes.delete(v.id);
    say({ speakerId: v.id, speaker: v.name, text: t.message.trim() || "…" });

    let action = t.action;
    if (n === 0 && action === "propose") action = "discuss"; // the opening is talk, not a proposal
    if (action === "propose" && current && sameProposal(t.proposal, current.proposal)) action = "agree";
    if (action === "propose") {
      const err = checkProposal(w, t.proposal);
      if (err) {
        notes.set(v.id, err);
        say({ speaker: "", text: err });
      } else {
        current = { proposal: t.proposal, by: v.name, supporters: [v.name] };
        cb.onProposal?.({ ...current, supporters: [...current.supporters] });
      }
    } else if (action === "agree" && current && !current.supporters.includes(v.name)) {
      current.supporters.push(v.name);
      cb.onProposal?.({ ...current, supporters: [...current.supporters] });
      if (current.supporters.length >= 2) return { agreed: true, proposal: current.proposal, transcript };
    }
  }
  return { agreed: false, transcript, reason: "they ran out of words" };
}

export { WORK_SPEC };

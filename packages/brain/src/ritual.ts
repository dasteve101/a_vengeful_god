/**
 * The founders' conversation at the shrine ritual (DESIGN.md section 8): two villagers take turns
 * until both agree to the same proposal, or they run out of messages or time.
 */
import { clip, SKILLS, WORKS, type Proposal, type Skill, type Work } from "@avg/shared";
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
  /** Agreement now wouldn't count yet. */
  tooSoonToAgree?: boolean;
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
  if (o.drive) lines.push(`Drive: ${o.drive}`);
  if (o.beliefs.length) lines.push(`Your beliefs about the Watcher:\n${o.beliefs.map((b) => `- ${b.text} (${Math.round(b.confidence)}% sure)`).join("\n")}`);
  lines.push(
    `\nIt is ${o.clock}. You and ${r.partner.name} are at the shrine for the ritual: together you will ask the Watcher for a new person to join the village. ` +
      `${r.partner.name}: ${r.partner.personality} ${r.partner.preference}${r.partner.abilities.length ? ` ${r.partner.abilities.join("; ")}.` : ""}`,
  );
  lines.push(
    "Talk it over and agree on ONE new person: a new first name, the work they will prefer, who they are " +
      `(personality: a short portrait of 3 to 5 full sentences, ${CONFIG.ritual.minPersonalityWords} to 120 words, in plain words: where they come from, their temperament, ` +
      "their habits, what they care about and fear, how they treat others, and one particular thing about them that makes them a real person; " +
      'e.g. "A fisherman\'s son from the river bend, he works from dawn to dusk and sings while he works. He is gentle with children and animals but sharp with anyone who wastes food, ' +
      "because he remembers the hungry winter that took his mother. He talks to the river as if it could hear him, and he never forgets a kindness.\"), " +
      `their STRENGTH (one thing they will do at ${RITUAL_STRENGTH}x speed) and their WEAKNESS (one other thing they will do at only ${RITUAL_WEAKNESS}x speed). ` +
      "Think about what the village needs most: pick a strength that fills a gap, and a weakness the village can live with. The Watcher hears everything you say, and then decides whether to grant it. " +
      `This person will live with you for the rest of your life, so do not settle for the first idea. Speak for what YOU think the village needs, from your own work and character; ${r.partner.name} may see it differently. ` +
      "Question the other's ideas and suggest changes before you agree; but a good compromise is better than nobody at all. Talk about real people, not types: put forward a whole person with \"propose\", and improve on each other's proposals. " +
      "When you propose someone, say their name in your message. If you like the current person but want something changed, keep their name and change only that part: don't rename the same person.",
  );
  lines.push(`Kinds of work: ${WORKS.map((k) => WORK_WORDS[k]).join("; ")}.`);
  lines.push(`Strengths and weaknesses: ${SKILLS.map((s) => `${s} (${SKILL_WORDS[s]})`).join(", ")}.`);
  lines.push(...villageLines(o).filter((l) => !l.startsWith("RITUAL")));
  lines.push(`The villagers now:\n${r.villagers.map((v) => `- ${v.name}: prefers ${v.work}${v.abilities.length ? `; ${v.abilities.join("; ").toLowerCase()}` : ""}`).join("\n")}`);
  lines.push(
    r.transcript.length
      ? `\nTHE CONVERSATION SO FAR:\n${r.transcript.map((l) => (l.speakerId === undefined ? `(${l.text})` : `${l.speaker}: ${l.text}`)).join("\n")}`
      : "\nNobody has spoken yet: you speak first. Open the ritual: say to the Watcher why you have come and what you think the village needs, and ask " +
          `${r.partner.name} what they think. Don't propose anyone yet (action "discuss").`,
  );
  if (r.current) {
    const p = r.current.proposal;
    lines.push(
      `CURRENT PROPOSAL (by ${r.current.by}; agreed by ${r.current.supporters.join(" and ")}): ${p.name}, prefers ${p.work}, strength ${p.strength}, weakness ${p.weakness}: "${p.personality}"`,
    );
  } else lines.push("CURRENT PROPOSAL: none yet.");
  if (r.note) lines.push(`Your last proposal was turned away: ${r.note}`);
  if (r.current && r.current.supporters.length >= 2)
    lines.push(
      `You have BOTH agreed on ${r.current.proposal.name}. Confirm it (action "agree") and the Watcher will be asked for ${r.current.proposal.name}. Propose someone else only if you have truly changed your mind, and say so plainly.`,
    );
  if (!r.current && r.transcript.some((l) => l.speakerId !== undefined))
    lines.push('Nobody has put forward a person yet. Do it now: action "propose", with a whole person in "proposal" (you can change them later).');
  if (r.current && r.messagesLeft <= 2)
    lines.push(
      `THIS IS YOUR LAST CHANCE: unless you agree to ${r.current.proposal.name} now, nobody new will come at all. If ${r.current.proposal.name} would be any help to the village, agree.`,
    );
  else if (r.current && r.messagesLeft <= 5)
    lines.push("Time is running short. Settle your differences now: agree, or meet them halfway with a compromise you can both accept, or nobody new will come.");
  lines.push(
    `${r.messagesLeft} message${r.messagesLeft === 1 ? "" : "s"} left between you. If you have not both agreed by then, the ritual fails and nobody new comes.`,
  );
  lines.push(
    `\nYour turn. Speak to ${r.partner.name} (under 60 words, plain words, in character: you may disagree, ask questions or suggest changes). Then choose an action:\n` +
      '- "propose": put forward a person, or change the current proposal. Fill in "proposal".\n' +
      '- "agree": accept the current proposal exactly as it is, only once you have questioned it and are truly happy with every part of it' +
      (r.tooSoonToAgree && !(r.current && r.current.supporters.length >= 2) ? " (it is early: talk it through before you agree)" : "") +
      '.\n' +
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
        personality: { type: "string", minLength: 5, maxLength: 1000 },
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
    message: clip(r.message, CONFIG.ritual.maxMessageChars),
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
  "A miller's child from the valley, hard-working and cheerful, always humming an old song. They are up before dawn and rarely sit still, and they cannot bear to see food wasted. They tease the people they love and fall silent around the ones they don't, and they keep a smooth river stone in their pocket for luck.",
  "Quiet and careful, they watch before speaking and think before acting. They grew up minding sheep on the hills and learned patience there. They are kind but blunt, never flatter anyone, and keep their promises even when it costs them. At night they like to name the stars to whoever will listen.",
  "Big and willing, the first to lend a hand and the last to complain. They were a smith's apprentice once, and still love the ring of a hammer. They laugh loudly, eat a lot, and are gentle with children and animals, but a bully will find them hard as stone. They fear deep water.",
  "Clever with their hands and always mending something, they cannot pass a broken thing without stopping. A tinker's child who has walked many roads, they are curious about everyone and trust easily. They talk too much when nervous, and they keep every scrap of rope and leather in case it is useful one day.",
  "Kind to everyone and fond of animals, they grew up on a farm where every creature had a name. They are soft-spoken and slow to judge, and they would give away their last meal. They worry about others more than themselves, and they pray each night for the ones they have lost.",
];
const WEAK: Skill[] = ["walking", "stone", "wood", "hunting", "berries"];

export function scriptedRitualTurn(r: RitualTurnInput): RitualTurn {
  if (r.current && r.tooSoonToAgree) {
    return { message: `${r.current.proposal.name}... Tell me more. Would they truly fit with us?`, action: "discuss", proposal: r.current.proposal };
  }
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
      tooSoonToAgree: n + 1 < CONFIG.ritual.minMessagesBeforeAgree,
      note: notes.get(v.id),
    };
    cb.onThinking?.(v.name);
    const t0 = performance.now();
    let t: RitualTurn;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const r = await Promise.race([
        turn(input, v),
        new Promise<never>((_, rej) => {
          timer = setTimeout(() => rej(new Error("timeout")), left);
        }),
      ]);
      t = r.turn;
      if (r.stats) cb.onStats?.(r.stats);
    } catch (e) {
      if ((e as Error).message === "timeout") return { agreed: false, transcript, reason: "time ran out" };
      // No stand-in answer: if a founder's reply fails, they could not agree.
      console.warn(`ritual turn failed for ${v.name}:`, e);
      return { agreed: false, transcript, reason: "they could not agree" };
    } finally {
      clearTimeout(timer);
    }
    const wait = (opts.minTurnMs ?? 0) - (performance.now() - t0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (opts.signal?.aborted) return { agreed: false, transcript, reason: "interrupted" };
    notes.delete(v.id);
    // Models sometimes start with their own name, as in a script.
    const text = t.message.trim().replace(new RegExp(`^(${v.name}\\s*:\\s*)+`, "i"), "");
    say({ speakerId: v.id, speaker: v.name, text: text || "…" });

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
        say({ speaker: "", text: `${v.name} proposes ${t.proposal.name} (${t.proposal.work}).` });
      }
    } else if (action === "agree" && current && !current.supporters.includes(v.name)) {
      current.supporters.push(v.name);
      cb.onProposal?.({ ...current, supporters: [...current.supporters] });
    }
    // Both agree (an early agreement counts too): it is settled once they have talked long enough.
    // Until then the next speaker is asked to confirm; only a new proposal undoes it.
    if (current && current.supporters.length >= 2 && n + 1 >= CONFIG.ritual.minMessagesBeforeAgree) {
      return { agreed: true, proposal: current.proposal, transcript };
    }
  }
  return { agreed: false, transcript, reason: "they ran out of words" };
}

export { WORK_SPEC };

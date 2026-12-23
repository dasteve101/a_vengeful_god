// Each villager as one long chat, compacted when it fills up.
//
//   [rules + who they are]  [memory]  [turns: what they were told, what they chose]  [what is new]
//
// The start is fixed: it is never summarised or changed. After it the conversation only grows, so
// the server has nearly all of it cached and reads just the news. When it gets long the villager is
// asked, in the same conversation, to write down what matters; that memory replaces all but the
// last few turns. Compaction waits for bedtime if it can, so nobody stands about while they do it.
//
// The conversation is kept on the villager (Villager.mind), so it is saved with the village.
import type { Memory, Mind, Observation } from "@avg/sim";
import type { BrainResult, Thinker } from "./index.ts";
import { LlamaBrain, chatJson, statsOf, type ChatMessage, type ServerInfo } from "./llama.ts";
import { CHAT_SYSTEM_PROMPT, PICTURE_NOTE, stateBlock } from "./prompt.ts";
import { CHAT_DECISION_SCHEMA, parseDecision, type JsonSchema } from "./schema.ts";
import { changingIdentity, fixedIdentity, newsOf } from "./stream.ts";

/** Fewest tokens per server slot for a chat to be worth having. */
export const CHAT_MIN_CTX = 6000;
/** Compact when this much of the context is used (it takes the model as long as several decisions: not too often)... */
const COMPACT_AT = 0.85;
/** ...or this much, when they are going to sleep anyway, or the context is too small to go further. */
const COMPACT_AT_BEDTIME = 0.75;
/** Going to bed is no reason to compact fewer turns than this. */
const BEDTIME_TURNS = 8;
/** Turns kept word for word after compaction. */
const KEEP_TURNS = 3;
/** Tokens kept free for the next turn's news and the reply. */
const TURN_ROOM = 1500;
const CHARS_PER_TOKEN = 3.5;

/** Most a memory holds; beyond this the oldest goes. */
const MAX_DIARY = 8;
const MAX_LESSONS = 6;
const MAX_PEOPLE = 12;

/**
 * Plain English characters without figures: amounts in a memory are soon wrong, and the villager is
 * told the current ones anyway. (Limits are generous: a model cut off mid-sentence writes nonsense.)
 */
const noFigures = (max: number): JsonSchema => ({ type: "string", pattern: `^[ !#-/:-Z_a-z]{0,${max}}$` });

/** Only what is new: it is merged into the memory by code, as a model asked to rewrite its memory just copies it. */
export const MEMORY_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    happened: noFigures(500),
    people: {
      type: "array",
      maxItems: 5,
      items: { type: "object", properties: { name: { type: "string", pattern: "^[A-Z][a-z]{1,15}$" }, about: noFigures(240) }, required: ["name", "about"], additionalProperties: false },
    },
    lessons: { type: "array", maxItems: 2, items: noFigures(200) },
    plan: noFigures(400),
  },
  required: ["happened", "people", "lessons", "plan"],
  additionalProperties: false,
};

export const COMPACT_MESSAGE = `Do not choose an action now. You are about to forget the messages above, except the memory you already had and what you write down here. Write for yourself, in your own words, short and plain.
- happened: what happened since that memory that you will still care about in a week: things built, people who came or died, dangers, quarrels, kindnesses. Do not repeat what the memory already says, and do not report that nothing happened: "" if there is nothing new. Under 40 words.
- people: only those you learned something new about: what they are like to you, who helped or refused, and what was said that still matters (a request, a promise, an offer, and who made it). This replaces what you remembered about them, so keep what still matters. Under 20 words each. Not yourself; not what they are doing or how hungry or tired they are now. [] if nobody.
- lessons: at most two new ones, true in general and useful next week, learned from how your own choices turned out, such as "Empty my hands before gathering". Under 15 words each. [] if none.
- plan: what you want to get done next and why, given how things are now. Leave out what is already finished. Under 30 words.
You will be told again how hungry or tired you are and what is in the stores, so leave that out. Use no numerals. Write only what really happened.
Reply with only JSON: {"happened": "...", "people": [{"name": "...", "about": "..."}], "lessons": ["..."], "plan": "..."}.`;

/** Do two sentences say much the same? (Half their longer words are shared.) */
export function alike(a: string, b: string): boolean {
  const words = (t: string) => new Set(t.toLowerCase().match(/[a-z']{4,}/g) ?? []);
  const x = words(a), y = words(b);
  const shared = [...x].filter((t) => y.has(t)).length;
  return shared >= 0.5 * Math.min(x.size, y.size) && shared > 0 || a === b;
}

/** Add what a villager wrote down to what they remember. */
export function mergeMemory(old: Memory | undefined, raw: unknown, me: string, when: string): Memory {
  const r = raw as { happened?: unknown; people?: { name?: unknown; about?: unknown }[]; lessons?: unknown[]; plan?: unknown };
  // Text that ran into its limit ends mid-sentence: keep the whole sentences.
  const text = (x: unknown) => {
    const t = typeof x === "string" ? x.replace(/\s+/g, " ").trim() : "";
    return t.length > 190 && !/[.!?]$/.test(t) ? t.slice(0, Math.max(t.lastIndexOf("."), t.lastIndexOf("!"), t.lastIndexOf("?")) + 1) || t : t;
  };
  const people = { ...old?.people };
  for (const p of r.people ?? []) {
    const name = text(p.name), about = text(p.about);
    if (!name || !about || name === me) continue;
    delete people[name]; // to the end: the most recently thought of
    people[name] = about;
  }
  // Said again in other words: the newer wording takes the place of the older.
  let lessons = [...(old?.lessons ?? [])];
  for (const l of (r.lessons ?? []).map(text)) if (l) lessons = [...lessons.filter((x) => !alike(x, l)), l];
  let diary = [...(old?.diary ?? [])];
  const happened = text(r.happened);
  if (happened) diary = [...diary.filter((d) => !alike(d.text, happened)), { when, text: happened }];
  return {
    people: Object.fromEntries(Object.entries(people).slice(-MAX_PEOPLE)),
    diary: diary.slice(-MAX_DIARY),
    lessons: lessons.slice(-MAX_LESSONS),
    plan: text(r.plan),
  };
}

export function memoryText(m: Memory): string {
  const lines = ["YOUR MEMORY OF EARLIER (your own words; the rest you have forgotten):"];
  if (m.diary.length) lines.push("What happened:", ...m.diary.map((d) => `- ${d.when}: ${d.text}`));
  const people = Object.entries(m.people);
  if (people.length) lines.push("People:", ...people.map(([n, a]) => `- ${n}: ${a}`));
  if (m.lessons.length) lines.push("What you learned:", ...m.lessons.map((l) => `- ${l}`));
  if (m.plan) lines.push(`What you meant to do next: ${m.plan}`);
  return lines.join("\n");
}

export const newMind = (): Mind => ({ turns: [], told: {}, heard: [], nextTurn: 0, tokens: 0 });

/** The whole conversation so far, after the fixed start. */
export function chatHistory(m: Mind): ChatMessage[] {
  return m.turns.flatMap((t, i): ChatMessage[] => [
    { role: "user", content: i === 0 && m.memory ? `${memoryText(m.memory)}\n\n${t.told}` : t.told },
    { role: "assistant", content: t.chose },
  ]);
}

/** What happened since the last turn, without what they already know (their own words) or are told twice. */
export function newEvents(o: Observation, heard: ReadonlySet<string>): { recent: Observation["recent"]; triggers: string[] } {
  const recent: Observation["recent"] = [];
  for (const e of o.recent) {
    if (heard.has(eventKey(e)) || e.text.startsWith("You said: ") || e.text === "Arrived at here.") continue;
    if (recent.at(-1)?.text === e.text) continue;
    recent.push(e);
  }
  const known = new Set(o.recent.map((e) => e.text));
  return { recent, triggers: o.triggers.filter((t) => !known.has(t) && !known.has(t.replace(/^Finished: /, ""))) };
}
const eventKey = (e: { tick: number; text: string }) => `${e.tick}|${e.text}`;

/** The next message to a villager, and what they will have been told once they have read it. */
export function nextTurn(o: Observation, m: Mind): { text: string; told: Mind["told"] } {
  const { thinking: _thinking, ...rest } = o; // their last thought is already in the conversation
  const lines = [...changingIdentity(o), ...stateBlock({ ...rest, ...newEvents(o, new Set(m.heard)) }).split("\n")];
  const told = new Map(Object.entries(m.told));
  const text = newsOf(lines, told, m.nextTurn, m.turns[0]?.id ?? m.nextTurn)
    .join("\n")
    .replace(/^RECENT:$/m, m.nextTurn ? "SINCE YOUR LAST CHOICE:" : "RECENT:");
  return { text, told: Object.fromEntries(told) };
}

/** Replace all but the last few turns with a memory. */
export function forgetTurns(m: Mind, memory: Memory | undefined, keep = KEEP_TURNS) {
  if (memory) m.memory = memory;
  m.turns = m.turns.slice(-keep);
  m.tokens = 0; // unknown until the next reply; estimated meanwhile
}

/**
 * Most requests at once, however many slots there are (more slots than this still help: each
 * villager's conversation stays put). Browsers open no more than 6 connections to a server, and
 * a request held back by the browser would be about a moment long gone by the time it is sent.
 */
const MAX_AT_ONCE = 6;

export class ChatBrain extends LlamaBrain {
  /** They share the one slot that is not part of a chat. */
  readonly maxReflections = 1;
  private readonly ctx: number;
  /** Which villager each slot belongs to, least recently used first. */
  private owners: { slot: number; who?: string }[];
  private compacting = new WeakMap<object, Promise<void>>();

  /** Is this server big enough to keep a chat for each villager? */
  static fits(info: ServerInfo): boolean {
    return info.slots >= 2 && info.ctxPerSlot >= CHAT_MIN_CTX;
  }

  constructor(url: string, info: ServerInfo) {
    // One slot is left for everything that is not part of a chat (reflections, rituals, forgetting).
    super(url, { ...info, slots: Math.min(info.slots - 1, MAX_AT_ONCE) });
    this.ctx = info.ctxPerSlot;
    this.sideSlot = info.slots - 1;
    this.owners = Array.from({ length: info.slots - 1 }, (_, slot) => ({ slot }));
  }

  private slotFor(who: string): number {
    const i = Math.max(0, this.owners.findIndex((o) => o.who === who));
    const [o] = this.owners.splice(i, 1);
    o!.who = who;
    this.owners.push(o!);
    return o!.slot;
  }

  private start(o: Observation): string {
    // Only the newest message has a picture: older ones aren't kept.
    const picture = this.vision && this.view ? `\n\nA picture comes with the newest message. ${PICTURE_NOTE}` : "";
    return `${CHAT_SYSTEM_PROMPT}${picture}\n\n${fixedIdentity(o)}`;
  }

  private size(m: Mind, start: string): number {
    if (m.tokens) return m.tokens;
    return Math.ceil(chatHistory(m).reduce((n, x) => n + x.content.length, start.length) / CHARS_PER_TOKEN);
  }

  override async decide(obs: Observation, v: Thinker): Promise<BrainResult> {
    const t0 = performance.now();
    const m = (v.mind ??= newMind());
    const start = this.start(obs);
    await this.compacting.get(v);
    if (this.size(m, start) + TURN_ROOM > this.ctx) {
      await this.compact(v, start, `day ${obs.day + 1}, ${obs.clock}`);
      // Still no room (it failed, or the turns are huge): let the oldest go unremembered.
      while (m.turns.length > 1 && this.size(m, start) + TURN_ROOM > this.ctx) forgetTurns(m, undefined, m.turns.length - 1);
    }

    const { text, told } = nextTurn(obs, m);
    const user = m.turns.length === 0 && m.memory ? `${memoryText(m.memory)}\n\n${text}` : text;
    const image = this.vision ? this.view?.(v.name) : undefined;
    const r = await chatJson(this.url, start, user, CHAT_DECISION_SCHEMA, {
      maxTokens: 600,
      who: v.name,
      kind: "decision",
      think: this.thinking,
      sampling: this.decisionSampling,
      slot: this.slotFor(v.name),
      history: chatHistory(m),
      ...(image ? { image } : {}),
    });
    const decision = parseDecision(r.value);
    const stats = statsOf(r.timings, t0);
    // Only now is it part of the conversation: a failed request is asked afresh.
    m.turns.push({ id: m.nextTurn++, told: text, chose: r.content });
    m.told = told;
    m.heard = obs.recent.map(eventKey);
    m.tokens = stats.promptTokens + stats.genTokens;
    this.lastExchange.set(v.name, { prompt: user, reply: r.content });
    this.onExchange?.({ kind: "decision", who: v.name, system: start, user, ...(r.reasoning ? { reasoning: r.reasoning } : {}), reply: r.content, stats });

    const used = m.tokens / this.ctx;
    // Before the next turn would no longer fit: they would have to wait for it then.
    const full = Math.max(COMPACT_AT_BEDTIME, Math.min(COMPACT_AT, 1 - (1.3 * TURN_ROOM) / this.ctx));
    if (used > full || (decision.action.type === "sleep" && used > COMPACT_AT_BEDTIME && m.turns.length >= BEDTIME_TURNS)) void this.compact(v, start, `day ${obs.day + 1}, ${obs.clock}`);
    return { decision, stats };
  }

  /** Have a villager write their memory of the conversation so far, in place of all but the last few turns. */
  private compact(v: Thinker, start: string, when: string): Promise<void> {
    const running = this.compacting.get(v);
    if (running) return running;
    const m = v.mind!;
    if (m.turns.length <= KEEP_TURNS) return Promise.resolve();
    const work = (async () => {
      const t0 = performance.now();
      const r = await chatJson(this.url, start, COMPACT_MESSAGE, MEMORY_SCHEMA, {
        maxTokens: 700,
        temperature: 0.3,
        who: v.name,
        kind: "compact memory",
        slot: this.slotFor(v.name),
        history: chatHistory(m),
      });
      forgetTurns(m, mergeMemory(m.memory, r.value, v.name, when));
      this.onExchange?.({ kind: "memory", who: v.name, system: start, user: COMPACT_MESSAGE, reply: r.content, stats: statsOf(r.timings, t0) });
    })()
      .catch((e: unknown) => console.warn(`could not compact ${v.name}'s memory:`, e)) // tried again after the next decision
      .finally(() => this.compacting.delete(v));
    this.compacting.set(v, work);
    return work;
  }
}

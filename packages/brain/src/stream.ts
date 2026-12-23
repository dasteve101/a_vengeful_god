// Villagers who are never re-prompted (an experiment, for models with linear attention).
//
// Each villager has one running stream of tokens in their own server slot: the rules and who
// they are (pinned, never dropped), then turn after turn of what changed and what they chose.
// Only the last few turns are kept: each new one pushes the oldest out of the attention
// (llama-server's cache reuse shifts the rest down, nothing is processed again). In a hybrid
// model the recurrent layers are not rewound, so dropped turns fade rather than vanish.
//
// The server needs --ctx-checkpoints 0 --cache-ram 0: both restore a state saved at some
// token position, which is the wrong state once turns have been dropped.
import type { Observation } from "@avg/sim";
import type { BrainResult } from "./index.ts";
import { LlamaBrain, statsOf, type ServerInfo } from "./llama.ts";
import { SYSTEM_PROMPT, identityBlock, stateBlock } from "./prompt.ts";
import { DECISION_SCHEMA, parseDecision } from "./schema.ts";

const MAX_REPLY = 300;
/** Tokens kept free for the next turn's news (the reply comes on top). */
const NEWS_ROOM = 700;
/** Shortest run of tokens the server may keep when turns are dropped. */
const CACHE_REUSE = 64;

/** The text the chat template puts around messages. */
interface Wrap {
  beforeSystem: string;
  systemToUser: string;
  userToReply: string;
  replyToUser: string;
}

interface Turn {
  id: number;
  tokens: number[];
}

/** Lines that describe the moment: when one of these is no longer true, the villager is told so. */
const PASSING = ["FIRE", "Animals", "People", "In earshot", "Unfinished", "RITUAL"];
/** Lines sent every turn, changed or not. */
const ALWAYS = /^(NOW:|YOU:|Carrying:|RECENT:|- |!!!|IT IS NIGHT|You are |Choose your next action)/;

/** What a line is about, so a newer one replaces it. */
const labelOf = (line: string) => / can hear you if you say something\.$/.test(line) ? "In earshot" : /^([A-Za-z ]{2,32}):/.exec(line)?.[1] ?? line;

/**
 * The lines a villager needs to be told: new, changed, or last said in a turn they can no
 * longer attend to. `told` (what they have been told, and in which turn) is updated.
 */
export function newsOf(lines: string[], told: Map<string, { line: string; turn: number }>, turn: number, oldestTurn: number): string[] {
  const out: string[] = [];
  const now = new Set<string>();
  for (const line of lines) {
    if (ALWAYS.test(line)) {
      out.push(line);
      continue;
    }
    const label = labelOf(line);
    now.add(label);
    const last = told.get(label);
    if (last && last.line === line && last.turn >= oldestTurn) continue;
    told.set(label, { line, turn });
    out.push(line);
  }
  for (const label of PASSING) {
    if (told.has(label) && !now.has(label)) {
      told.delete(label);
      out.splice(out.length - 1, 0, `${label}: none now.`);
    }
  }
  return out;
}

class Stream {
  readonly pin: number[];
  readonly turns: Turn[] = [];
  readonly told = new Map<string, { line: string; turn: number }>();
  /** Recent events already told. */
  heard = new Set<string>();
  nextTurn = 0;
  dropped = 0;
  constructor(pin: number[]) {
    this.pin = pin;
  }
  get size() {
    return this.turns.reduce((s, t) => s + t.tokens.length, this.pin.length);
  }
  get oldestTurn() {
    return this.turns[0]?.id ?? this.nextTurn;
  }
}

/** What stays true of a villager, for the pinned start of their stream. */
export function fixedIdentity(o: Observation): string {
  return identityBlock({ ...o, beliefs: [], notes: [], places: [], divineWords: [] }).replace(/\nYour beliefs about the Watcher: none yet\.$/, "");
}

/** The rest of the identity block: beliefs, notes, places and the Watcher's words, one line each. */
export function changingIdentity(o: Observation): string[] {
  const lines: string[] = [];
  if (o.beliefs.length) lines.push(`Your beliefs about the Watcher: ${o.beliefs.map((b) => `${b.text}${b.place ? ` (at ${b.place})` : ""} (${Math.round(b.confidence)}% sure)`).join("; ")}`);
  if (o.notes.length) lines.push(`Your notes: ${o.notes.join("; ")}`);
  if (o.places.length) lines.push(`Places you know: ${o.places.map((p) => p.name).join(", ")}`);
  if (o.divineWords.length) lines.push(`THE WATCHER HAS SPOKEN TO YOU: ${o.divineWords.map((m) => `"${m.text}"`).join("; ")}`);
  return lines;
}

export interface StreamOptions {
  /** How many past turns (what they were told, and what they chose) a villager can attend to. */
  keep: number;
}

export class StreamBrain extends LlamaBrain {
  readonly keep: number;
  /** Most tokens a stream can hold: if turns are unusually long, fewer than `keep` fit. */
  private readonly maxTokens: number;
  private streams = new Map<string, Stream>();
  /** Which villager each stream slot belongs to, least recently used first. */
  private owners: { slot: number; who?: string }[];
  private wrap?: Promise<Wrap>;

  constructor(url: string, info: ServerInfo, opts: StreamOptions) {
    super(url, info);
    if (info.slots < 2) throw new Error("streaming villagers need at least 2 server slots");
    this.keep = Math.max(1, opts.keep);
    this.maxTokens = info.ctxPerSlot;
    // The last slot is for everything that is not a decision (reflections, rituals, forgetting).
    this.sideSlot = info.slots - 1;
    this.owners = Array.from({ length: info.slots - 1 }, (_, slot) => ({ slot }));
  }

  /** Turns dropped from a villager's attention so far. */
  droppedTurns(who: string): number {
    return this.streams.get(who)?.dropped ?? 0;
  }

  private async post<T>(path: string, body: unknown, timeoutMs = 60000): Promise<T> {
    const res = await fetch(`${this.url}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`llama-server ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  }

  private async tokens(content: string): Promise<number[]> {
    return (await this.post<{ tokens: number[] }>("/tokenize", { content, parse_special: true })).tokens;
  }

  /** Ask the server to render a conversation of placeholders, and see what it puts between them. */
  private async wrapping(): Promise<Wrap> {
    const marks = ["@@S@@", "@@U@@", "@@A@@", "@@V@@"];
    const messages = marks.map((content, i) => ({ role: ["system", "user", "assistant", "user"][i], content }));
    const { prompt } = await this.post<{ prompt: string }>("/apply-template", { messages, chat_template_kwargs: { enable_thinking: false } });
    const parts = prompt.split(/@@[SUAV]@@/);
    if (parts.length !== 5) throw new Error("unexpected chat template");
    return { beforeSystem: parts[0]!, systemToUser: parts[1]!, replyToUser: parts[3]!, userToReply: parts[4]! };
  }

  private slotFor(who: string): number {
    const i = Math.max(0, this.owners.findIndex((o) => o.who === who));
    const [o] = this.owners.splice(i, 1);
    o!.who = who;
    this.owners.push(o!);
    return o!.slot;
  }

  override async decide(obs: Observation, v: { name: string }): Promise<BrainResult> {
    const t0 = performance.now();
    this.wrap ??= this.wrapping();
    const wrap = await this.wrap;
    let s = this.streams.get(v.name);
    if (!s) {
      s = new Stream(await this.tokens(`${wrap.beforeSystem}${SYSTEM_PROMPT}\n\n${fixedIdentity(obs)}${wrap.systemToUser}`));
      this.streams.set(v.name, s);
    }

    // Make room first, so that whatever is about to drop out of attention is said again if it still matters.
    const room = MAX_REPLY + NEWS_ROOM;
    while (s.turns.length > this.keep || (s.turns.length > 1 && s.size + room > this.maxTokens)) {
      s.turns.shift();
      s.dropped++;
    }

    const key = (m: { tick: number; text: string }) => `${m.tick}|${m.text}`;
    const recent = obs.recent.filter((m) => !s.heard.has(key(m)));
    const triggers = obs.triggers.filter((t) => !obs.recent.some((m) => m.text === t && s.heard.has(key(m))));
    const { thinking: _thinking, ...rest } = obs; // their last thought is already in the stream
    const lines = [...changingIdentity(obs), ...stateBlock({ ...rest, recent, triggers }).split("\n")];
    const user = newsOf(lines, s.told, s.nextTurn, s.oldestTurn).join("\n");
    const said = await this.tokens(`${user}${wrap.userToReply}`);

    const r = await this.post<{ content: string; tokens: number[]; timings?: { prompt_n?: number; cache_n?: number; predicted_n?: number } }>("/completion", {
      prompt: [...s.pin, ...s.turns.flatMap((t) => t.tokens), ...said],
      id_slot: this.slotFor(v.name),
      cache_prompt: true,
      n_cache_reuse: CACHE_REUSE,
      n_predict: MAX_REPLY,
      ...this.decisionSampling,
      json_schema: DECISION_SCHEMA,
      return_tokens: true,
    });

    const next = await this.tokens(wrap.replyToUser);
    const reply = r.tokens.at(-1) === next[0] ? r.tokens.slice(0, -1) : r.tokens;
    s.turns.push({ id: s.nextTurn++, tokens: [...said, ...reply, ...next] });
    s.heard = new Set(obs.recent.map(key));

    this.lastExchange.set(v.name, { prompt: user, reply: r.content });
    const stats = statsOf(r.timings, t0);
    this.onExchange?.({ kind: "decision", who: v.name, system: SYSTEM_PROMPT, user, reply: r.content, stats });
    return { decision: parseDecision(JSON.parse(r.content)), stats };
  }
}

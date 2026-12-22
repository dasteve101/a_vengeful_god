import type { ForgetInput, Observation, ReflectionInput } from "@avg/sim";
import type { Brain, BrainResult, ForgetResult, ReflectResult, RequestStats } from "./index.ts";
import { RITUAL_SCHEMA, parseRitualTurn, ritualMessage, type RitualTurnInput, type RitualTurnResult } from "./ritual.ts";
import { PICTURE_NOTE, SYSTEM_PROMPT, forgetMessage, reflectionMessage, userMessage } from "./prompt.ts";
import { DECISION_SCHEMA, FORGET_SCHEMA, REFLECTION_SCHEMA, parseDecision, parseReflection, type JsonSchema } from "./schema.ts";
import { SchemaConverter } from "./third_party/json-schema-to-grammar.mjs";

export interface ServerInfo {
  model: string;
  slots: number;
  ctxPerSlot: number;
  /** The model can take images (llama-server started with a vision projector). */
  vision: boolean;
  /** The model has a thinking mode (its chat template can open a <think> block). */
  thinking: boolean;
}

interface ChatResponse {
  choices: { message: { content: string; reasoning_content?: string } }[];
  timings?: { prompt_n?: number; cache_n?: number; predicted_n?: number };
}

/** An earlier message of a conversation. */
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

const trimSlash = (u: string) => u.replace(/\/+$/, "");

/** Check a llama-server is up; returns its model and slot count. */
export async function probeServer(url: string, timeoutMs = 2000): Promise<ServerInfo> {
  const base = trimSlash(url);
  const health = await fetch(`${base}/health`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!health.ok) throw new Error(`llama-server not ready (${health.status})`);
  const props = (await (await fetch(`${base}/props`, { signal: AbortSignal.timeout(timeoutMs) })).json()) as {
    model_path?: string;
    total_slots?: number;
    default_generation_settings?: { n_ctx?: number };
    modalities?: { vision?: boolean };
  };
  return {
    model: (props.model_path ?? "unknown").split(/[\\/]/).pop()!.replace(/\.gguf$/i, ""),
    slots: props.total_slots ?? 1,
    ctxPerSlot: props.default_generation_settings?.n_ctx ?? 0,
    vision: props.modalities?.vision ?? false,
    thinking: await hasThinkingMode(base, timeoutMs),
  };
}

/**
 * Whether the model has a thinking mode: its chat template starts a reply differently with
 * thinking switched on, or always opens a <think> block. (Searching the template for "<think>"
 * is not enough: some templates without thinking mention it to tidy up old messages.)
 */
async function hasThinkingMode(base: string, timeoutMs: number): Promise<boolean> {
  const render = async (on: boolean) => {
    const res = await fetch(`${base}/apply-template`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ messages: [{ role: "user", content: "Hello" }], chat_template_kwargs: { enable_thinking: on } }),
    });
    if (!res.ok) throw new Error(`apply-template ${res.status}`);
    return ((await res.json()) as { prompt?: string }).prompt ?? "";
  };
  try {
    const [on, off] = await Promise.all([render(true), render(false)]);
    return on !== off || /<think>\s*$/.test(on);
  } catch {
    return false; // an older server without /apply-template: no thinking
  }
}

/**
 * How the model's thinking starts. Left to itself, a small model spends its thinking
 * reciting the state it was just given; starting it off past that gets it to the choice.
 */
export const THINK_PREFILL = "<think>\nI already know where I stand. What the village needs, and what I will do: ";
/** Most characters of thinking (the grammar caps it, so it works for models without a thinking mode; the server's --reasoning-budget of 200 tokens usually ends it first). */
export const THINK_MAX_CHARS = 1000;

const thinkGrammars = new Map<JsonSchema, string>();
/** A GBNF grammar for: free thinking (no "<", capped), then "</think>", then JSON matching the schema. */
export function thinkThenJsonGrammar(schema: JsonSchema): string {
  let g = thinkGrammars.get(schema);
  if (!g) {
    const order = Object.fromEntries(Object.keys((schema.properties as object) ?? {}).map((k, i) => [k, i + 1]));
    const c = new SchemaConverter({ prop_order: order });
    c.visit(schema, "reply");
    g = `root ::= [^<]{0,${THINK_MAX_CHARS}} "</think>" [ \\n]{0,3} reply\n${c.formatGrammar()}`;
    thinkGrammars.set(schema, g);
  }
  return g;
}

/** Split a reply made under thinkThenJsonGrammar into the thinking and the JSON. */
export function splitThinking(content: string, reasoningContent?: string): { reasoning?: string; json: string } {
  const end = content.lastIndexOf("</think>");
  if (end < 0) return { ...(reasoningContent ? { reasoning: reasoningContent } : {}), json: content };
  let think = content.slice(0, end);
  // The server may or may not echo the pre-filled start back.
  const lead = THINK_PREFILL.replace(/^<think>\n/, "");
  think = think.replace(/^\s*<think>\s*/, "");
  if (!think.startsWith(lead)) think = lead + think;
  return { reasoning: think.trim(), json: content.slice(end + "</think>".length).trim() };
}

/** One chat completion constrained to a JSON schema. */
export async function chatJson(
  url: string,
  system: string,
  user: string,
  schema: JsonSchema,
  opts: { maxTokens?: number; temperature?: number; timeoutMs?: number; who?: string; kind?: string; think?: boolean; image?: string; slot?: number; sampling?: object; history?: ChatMessage[] } = {},
): Promise<{ value: unknown; timings: ChatResponse["timings"]; reasoning?: string; content: string }> {
  const res = await fetch(`${trimSlash(url)}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(opts.timeoutMs ?? 60000),
    body: JSON.stringify({
      messages: [
        { role: "system", content: system },
        ...(opts.history ?? []),
        // An image (data URL) goes after the text, so the text before it stays in the prompt cache.
        { role: "user", content: opts.image ? [{ type: "text", text: user }, { type: "image_url", image_url: { url: opts.image } }] : user },
        // Thinking: the reply is pre-filled with the start of it, and the grammar allows free text up to "</think>", then the JSON.
        ...(opts.think ? [{ role: "assistant", content: THINK_PREFILL }] : []),
      ],
      ...(opts.sampling ?? { temperature: opts.temperature ?? 0.7 }),
      max_tokens: opts.maxTokens ?? 200,
      cache_prompt: true,
      ...(opts.slot !== undefined ? { id_slot: opts.slot } : {}),
      ...(opts.think
        ? { grammar: thinkThenJsonGrammar(schema) }
        : { response_format: { type: "json_schema", json_schema: { name: "reply", strict: true, schema } } }),
      // Models with a thinking mode get it switched on (the server's --reasoning-budget also caps it).
      chat_template_kwargs: { enable_thinking: opts.think ?? false },
      // Who is asking and why: ignored by llama-server, used by tools/promptlog.mjs.
      ...(opts.who ? { user: opts.kind ? `${opts.who}|${opts.kind}` : opts.who } : {}),
    }),
  });
  if (!res.ok) throw new Error(`llama-server ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as ChatResponse;
  const msg = data.choices[0]?.message;
  if (opts.think) {
    const { reasoning, json } = splitThinking(msg?.content ?? "", msg?.reasoning_content || undefined);
    return { value: JSON.parse(json), timings: data.timings, ...(reasoning ? { reasoning } : {}), content: json };
  }
  const content = msg?.content ?? "";
  const reasoning = msg?.reasoning_content || undefined;
  return { value: JSON.parse(content), timings: data.timings, ...(reasoning ? { reasoning } : {}), content };
}

/** One model call, in full: for logging trajectories (tools, training data). */
export interface Exchange {
  kind: "decision" | "reflection" | "forget" | "ritual" | "memory";
  who: string;
  system: string;
  user: string;
  /** The model's thinking before the reply, when the server returns it. */
  reasoning?: string;
  /** The raw JSON reply. */
  reply: string;
  stats: RequestStats;
}

export class LlamaBrain implements Brain {
  /** Called after every successful model call (prompt, reasoning, reply). */
  onExchange?: (e: Exchange) => void;
  readonly name: string;
  readonly concurrency: number;
  /** The last prompt and reply per villager, for the inspect panel / debugging. */
  readonly lastExchange = new Map<string, { prompt: string; reply: string }>();
  /** The last reflection prompt and reply per villager. */
  readonly lastReflection = new Map<string, { prompt: string; reply: string }>();
  /**
   * What a villager can see, as an image (a PNG data URL), when the game can draw it.
   * Only used if the model takes images; otherwise decisions are text only.
   */
  view?: (name: string) => string | undefined;
  /** The model can take images. */
  readonly vision: boolean;
  /** The model has a thinking mode: decisions think before the JSON. Otherwise they reply with JSON straight away. */
  readonly thinking: boolean;
  protected url: string;
  /** The server slot for everything but decisions, when villagers have slots of their own (StreamBrain). */
  protected sideSlot?: number;

  constructor(url: string, info: ServerInfo) {
    this.url = trimSlash(url);
    this.name = `${info.model} (${info.slots} slots${info.thinking ? ", thinks" : ""}${info.vision ? ", sees" : ""})`;
    this.concurrency = info.slots;
    this.vision = info.vision;
    this.thinking = info.thinking;
  }

  /** How decisions are sampled. */
  protected decisionSampling: object = { temperature: 0.7 };

  /**
   * More (or less) varied decisions. By default llama-server drops unlikely tokens before it
   * applies the temperature, so a villager who is sure of a choice stays sure at any temperature.
   * Here the temperature comes first.
   */
  setTemperature(temperature: number) {
    this.decisionSampling = { temperature, samplers: ["temperature", "top_k", "min_p"], top_k: 40, min_p: 0.05 };
  }

  private side(): { slot?: number } {
    return this.sideSlot !== undefined ? { slot: this.sideSlot } : {};
  }

  async decide(obs: Observation, v: { name: string }): Promise<BrainResult> {
    const t0 = performance.now();
    const image = this.vision ? this.view?.(v.name) : undefined;
    const user = userMessage(obs) + (image ? `\n\n${PICTURE_NOTE}` : "");
    const r = await chatJson(this.url, SYSTEM_PROMPT, user, DECISION_SCHEMA, { maxTokens: 600, who: v.name, kind: "decision", think: this.thinking, sampling: this.decisionSampling, ...(image ? { image } : {}) });
    this.lastExchange.set(v.name, { prompt: user, reply: r.content });
    const decision = parseDecision(r.value);
    const stats = statsOf(r.timings, t0);
    this.onExchange?.({ kind: "decision", who: v.name, system: SYSTEM_PROMPT, user, ...(r.reasoning ? { reasoning: r.reasoning } : {}), reply: r.content, stats });
    return { decision, stats };
  }

  async reflect(input: ReflectionInput, v: { name: string }): Promise<ReflectResult> {
    const t0 = performance.now();
    const user = reflectionMessage(input);
    const r = await chatJson(this.url, SYSTEM_PROMPT, user, REFLECTION_SCHEMA, { maxTokens: 160, temperature: 0.8, who: v.name, kind: "reflection", ...this.side() });
    this.lastReflection.set(v.name, { prompt: user, reply: r.content });
    const reflection = parseReflection(r.value, input.obs.beliefs.length);
    const stats = statsOf(r.timings, t0);
    this.onExchange?.({ kind: "reflection", who: v.name, system: SYSTEM_PROMPT, user, reply: r.content, stats });
    return { reflection, stats };
  }

  async chooseForget(input: ForgetInput): Promise<ForgetResult> {
    const t0 = performance.now();
    const user = forgetMessage(input);
    const r = await chatJson(this.url, SYSTEM_PROMPT, user, FORGET_SCHEMA, { maxTokens: 12, temperature: 0.7, who: input.name, kind: `forget ${input.list}`, ...this.side() });
    const n = Number((r.value as { forget?: unknown }).forget);
    const stats = statsOf(r.timings, t0);
    this.onExchange?.({ kind: "forget", who: input.name, system: SYSTEM_PROMPT, user, reply: r.content, stats });
    return { forget: Number.isFinite(n) && n >= 1 && n <= input.items.length ? n : 1, stats };
  }

  async ritualTurn(input: RitualTurnInput): Promise<RitualTurnResult> {
    const t0 = performance.now();
    const user = ritualMessage(input);
    const r = await chatJson(this.url, SYSTEM_PROMPT, user, RITUAL_SCHEMA, { maxTokens: 800, temperature: 0.9, who: input.obs.name, kind: `ritual with ${input.partner.name}`, ...this.side() });
    const turn = parseRitualTurn(r.value);
    const stats = statsOf(r.timings, t0);
    this.onExchange?.({ kind: "ritual", who: input.obs.name, system: SYSTEM_PROMPT, user, reply: r.content, stats });
    return { turn, stats };
  }
}

export function statsOf(timings: ChatResponse["timings"], t0: number): RequestStats {
  return {
    promptTokens: (timings?.prompt_n ?? 0) + (timings?.cache_n ?? 0),
    cachedTokens: timings?.cache_n ?? 0,
    genTokens: timings?.predicted_n ?? 0,
    latencyMs: performance.now() - t0,
  };
}

// ---------- Founding villagers ----------

export interface Identity {
  name: string;
  personality: string;
}

/** One villager; the name must start with the given letter, so villagers invented in parallel never share a name. */
const identitySchema = (letter: string): JsonSchema => ({
  type: "object",
  properties: {
    name: { type: "string", pattern: `^${letter}[a-z]{2,9}$` },
    personality: { type: "string", minLength: 120, maxLength: 700 },
  },
  required: ["name", "personality"],
  additionalProperties: false,
});

/**
 * Ask the model to invent names and personalities for villagers with the given
 * preferred work. One request per villager, all at once (each on its own server slot);
 * each name starts with a different letter, so they are all different.
 */
export async function inventVillagers(url: string, preferences: string[]): Promise<Identity[]> {
  const letters = "ABCDEFGHIJKLMNOPRSTVW".split("").sort(() => Math.random() - 0.5);
  return Promise.all(
    preferences.map(async (pref, i) => {
      const letter = letters[i % letters.length]!;
      const others = preferences.filter((_, j) => j !== i);
      const user =
        `Invent one villager for a small, poor medieval village. Give them a short, old-fashioned first name beginning with "${letter}", ` +
        `and a personality: a short portrait of 3 to 4 full sentences (40 to 90 words) in plain words: where they come from, their temperament, habits, what they care about and fear, how they treat others, and one particular thing that makes them a real person. Don't list weaknesses. ` +
        `Their preferred work and their faith in the Watcher (let the personality fit both): ${pref}\n` +
        (others.length ? `The other villagers are quite different people: ${others.map((o) => o.split(".")[0]).join("; ")}.\n` : "") +
        `Reply with JSON: {"name": "...", "personality": "..."}.`;
      const { value } = await chatJson(url, "You write characters for a medieval village game.", user, identitySchema(letter), {
        maxTokens: 260,
        temperature: 1.0,
        who: "_founders",
        kind: `invent villager ${i + 1}`,
      });
      return value as Identity;
    }),
  );
}

import type { ForgetInput, Observation, ReflectionInput } from "@avg/sim";
import type { Brain, BrainResult, ForgetResult, ReflectResult } from "./index.ts";
import { RITUAL_SCHEMA, parseRitualTurn, ritualMessage, type RitualTurnInput, type RitualTurnResult } from "./ritual.ts";
import { SYSTEM_PROMPT, forgetMessage, reflectionMessage, userMessage } from "./prompt.ts";
import { DECISION_SCHEMA, FORGET_SCHEMA, REFLECTION_SCHEMA, parseDecision, parseReflection, type JsonSchema } from "./schema.ts";

export interface ServerInfo {
  model: string;
  slots: number;
  ctxPerSlot: number;
}

interface ChatResponse {
  choices: { message: { content: string } }[];
  timings?: { prompt_n?: number; cache_n?: number; predicted_n?: number };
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
  };
  return {
    model: (props.model_path ?? "unknown").split(/[\\/]/).pop()!.replace(/\.gguf$/i, ""),
    slots: props.total_slots ?? 1,
    ctxPerSlot: props.default_generation_settings?.n_ctx ?? 0,
  };
}

/** One chat completion constrained to a JSON schema. */
export async function chatJson(
  url: string,
  system: string,
  user: string,
  schema: JsonSchema,
  opts: { maxTokens?: number; temperature?: number; timeoutMs?: number; who?: string; kind?: string } = {},
): Promise<{ value: unknown; timings: ChatResponse["timings"] }> {
  const res = await fetch(`${trimSlash(url)}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(opts.timeoutMs ?? 60000),
    body: JSON.stringify({
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: opts.temperature ?? 0.7,
      max_tokens: opts.maxTokens ?? 200,
      cache_prompt: true,
      response_format: { type: "json_schema", json_schema: { name: "reply", strict: true, schema } },
      chat_template_kwargs: { enable_thinking: false },
      // Who is asking and why: ignored by llama-server, used by tools/promptlog.mjs.
      ...(opts.who ? { user: opts.kind ? `${opts.who}|${opts.kind}` : opts.who } : {}),
    }),
  });
  if (!res.ok) throw new Error(`llama-server ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as ChatResponse;
  const content = data.choices[0]?.message.content ?? "";
  return { value: JSON.parse(content), timings: data.timings };
}

export class LlamaBrain implements Brain {
  readonly name: string;
  readonly concurrency: number;
  /** The last prompt and reply per villager, for the inspect panel / debugging. */
  readonly lastExchange = new Map<string, { prompt: string; reply: string }>();
  /** The last reflection prompt and reply per villager. */
  readonly lastReflection = new Map<string, { prompt: string; reply: string }>();
  private url: string;

  constructor(url: string, info: ServerInfo) {
    this.url = url;
    this.name = `${info.model} (${info.slots} slots)`;
    this.concurrency = info.slots;
  }

  async decide(obs: Observation, v: { name: string }): Promise<BrainResult> {
    const t0 = performance.now();
    const user = userMessage(obs);
    const { value, timings } = await chatJson(this.url, SYSTEM_PROMPT, user, DECISION_SCHEMA, { maxTokens: 240, who: v.name, kind: "decision" });
    this.lastExchange.set(v.name, { prompt: user, reply: JSON.stringify(value) });
    return {
      decision: parseDecision(value),
      stats: {
        // llama-server's prompt_n excludes tokens reused from the cache (cache_n).
        promptTokens: (timings?.prompt_n ?? 0) + (timings?.cache_n ?? 0),
        cachedTokens: timings?.cache_n ?? 0,
        genTokens: timings?.predicted_n ?? 0,
        latencyMs: performance.now() - t0,
      },
    };
  }

  async reflect(input: ReflectionInput, v: { name: string }): Promise<ReflectResult> {
    const t0 = performance.now();
    const user = reflectionMessage(input);
    const { value, timings } = await chatJson(this.url, SYSTEM_PROMPT, user, REFLECTION_SCHEMA, { maxTokens: 160, temperature: 0.8, who: v.name, kind: "reflection" });
    this.lastReflection.set(v.name, { prompt: user, reply: JSON.stringify(value) });
    return { reflection: parseReflection(value, input.obs.beliefs.length), stats: statsOf(timings, t0) };
  }

  async chooseForget(input: ForgetInput): Promise<ForgetResult> {
    const t0 = performance.now();
    const { value, timings } = await chatJson(this.url, SYSTEM_PROMPT, forgetMessage(input), FORGET_SCHEMA, { maxTokens: 12, temperature: 0.7, who: input.name, kind: `forget ${input.list}` });
    const n = Number((value as { forget?: unknown }).forget);
    return { forget: Number.isFinite(n) && n >= 1 && n <= input.items.length ? n : 1, stats: statsOf(timings, t0) };
  }

  async ritualTurn(input: RitualTurnInput): Promise<RitualTurnResult> {
    const t0 = performance.now();
    const { value, timings } = await chatJson(this.url, SYSTEM_PROMPT, ritualMessage(input), RITUAL_SCHEMA, { maxTokens: 800, temperature: 0.9, who: input.obs.name, kind: `ritual with ${input.partner.name}` });
    return { turn: parseRitualTurn(value), stats: statsOf(timings, t0) };
  }
}

export function statsOf(timings: ChatResponse["timings"], t0: number) {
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

const IDENTITY_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    villagers: {
      type: "array",
      minItems: 1,
      maxItems: 12,
      items: {
        type: "object",
        properties: {
          name: { type: "string", pattern: "^[A-Z][a-z]{2,9}$" },
          personality: { type: "string", minLength: 120, maxLength: 700 },
        },
        required: ["name", "personality"],
        additionalProperties: false,
      },
    },
  },
  required: ["villagers"],
  additionalProperties: false,
};

/**
 * Ask the model to invent names and personalities for villagers with the given
 * preferred work. Returns one identity per preference, with unique names.
 */
export async function inventVillagers(url: string, preferences: string[]): Promise<Identity[]> {
  const user =
    `Invent ${preferences.length} villagers for a small, poor medieval village. Give each a short, ` +
    `old-fashioned first name (all different) and a personality: a short portrait of 3 to 4 full sentences (40 to 90 words) in plain words: where they come from, their temperament, habits, what they care about and fear, how they treat others, and one particular thing that makes them a real person. Don't list weaknesses. Make each villager clearly different. ` +
    `Their preferred work and their faith in the Watcher, in order (let the personality fit both):\n${preferences.map((p, i) => `${i + 1}. ${p}`).join("\n")}\n` +
    `Reply with JSON: {"villagers": [{"name": "...", "personality": "..."}]}, in the same order.`;
  const { value } = await chatJson(url, "You write characters for a medieval village game.", user, IDENTITY_SCHEMA, {
    maxTokens: 220 * preferences.length,
    temperature: 1.0,
    who: "_founders",
    kind: "invent villagers",
  });
  const list = (value as { villagers: Identity[] }).villagers;
  const seen = new Set<string>();
  return preferences.map((_, i) => {
    const id = list[i];
    if (!id || seen.has(id.name)) throw new Error("model returned too few or duplicate names");
    seen.add(id.name);
    return id;
  });
}

// Villager-decision benchmark for llama-server.
// Usage: node tools/bench/src/bench.ts --label qwen3-1.7b-np8 [--url http://127.0.0.1:8080] [--concurrency 8] [--requests 48]
//        [--no-pattern] [--no-schema] [--no-warmup] [--temperature 0.7] [--seed 1]

import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decisionSchema, reflectionSchema, type JsonSchema } from "./schema.ts";
import { SCENARIOS, VILLAGERS, buildMessages, type Scenario } from "./prompts.ts";
import { validate } from "./validate.ts";

type Args = {
  url: string;
  concurrency: number;
  requests: number;
  label: string;
  pattern: boolean;
  schema: boolean;
  warmup: boolean;
  temperature: number;
  seed: number;
};

function parseArgs(argv: string[]): Args {
  const a: Args = { url: "http://127.0.0.1:8080", concurrency: 8, requests: 48, label: "run", pattern: true, schema: true, warmup: true, temperature: 0.7, seed: 1 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    switch (k) {
      case "--url": a.url = String(v); i++; break;
      case "--concurrency": a.concurrency = Number(v); i++; break;
      case "--requests": a.requests = Number(v); i++; break;
      case "--label": a.label = String(v); i++; break;
      case "--temperature": a.temperature = Number(v); i++; break;
      case "--seed": a.seed = Number(v); i++; break;
      case "--no-pattern": a.pattern = false; break;
      case "--no-schema": a.schema = false; break; // plain JSON mode (no grammar), to measure grammar overhead
      case "--no-warmup": a.warmup = false; break;
      default: throw new Error(`unknown arg ${k}`);
    }
  }
  return a;
}

type Timings = {
  cache_n?: number;
  prompt_n?: number;
  prompt_ms?: number;
  prompt_per_second?: number;
  predicted_n?: number;
  predicted_ms?: number;
  predicted_per_second?: number;
};

type Result = {
  index: number;
  scenario: string;
  kind: Scenario["kind"];
  villager: string;
  other: string;
  startMs: number;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  timings: Timings | null;
  finishReason: string | null;
  content: string;
  parsed: unknown;
  valid: boolean;
  errors: string[];
  sensible: boolean;
  httpError?: string;
};

// --- VRAM (AMD amdgpu sysfs): pick the card with the most VRAM ---
function findVramFile(): string | null {
  try {
    let best: { file: string; total: number } | null = null;
    for (const c of readdirSync("/sys/class/drm")) {
      if (!/^card\d+$/.test(c)) continue;
      const totalF = `/sys/class/drm/${c}/device/mem_info_vram_total`;
      if (!existsSync(totalF)) continue;
      const total = Number(readFileSync(totalF, "utf8"));
      if (!best || total > best.total) best = { file: `/sys/class/drm/${c}/device/mem_info_vram_used`, total };
    }
    return best?.file ?? null;
  } catch {
    return null;
  }
}
const vramFile = findVramFile();
const readVramMiB = (): number | null => (vramFile ? Math.round(Number(readFileSync(vramFile, "utf8")) / 2 ** 20) : null);

// --- request ---
async function runOne(args: Args, index: number, schemas: { decision: JsonSchema; reflection: JsonSchema }, t0: number): Promise<Result> {
  // Deterministic spread: scenario cycles fastest, villager advances with a stride so pairs vary.
  const scenario = SCENARIOS[index % SCENARIOS.length]!;
  const vi = (index * 3 + Math.floor(index / SCENARIOS.length)) % VILLAGERS.length;
  const v = VILLAGERS[vi]!;
  const other = VILLAGERS[(vi + 1 + (index % (VILLAGERS.length - 1))) % VILLAGERS.length]!;
  const schema = scenario.kind === "reflection" ? schemas.reflection : schemas.decision;

  const body = {
    messages: buildMessages(scenario, v, other === v ? VILLAGERS[(vi + 1) % VILLAGERS.length]! : other),
    max_tokens: scenario.kind === "reflection" ? 220 : 140,
    temperature: args.temperature,
    top_p: 0.9,
    seed: args.seed + index,
    response_format: args.schema ? { type: "json_schema", json_schema: { name: scenario.kind, strict: true, schema } } : { type: "json_object" },
    chat_template_kwargs: { enable_thinking: false },
    cache_prompt: true,
  };

  const start = performance.now();
  const base: Omit<Result, "latencyMs" | "content" | "parsed" | "valid" | "errors" | "sensible" | "promptTokens" | "completionTokens" | "timings" | "finishReason"> = {
    index,
    scenario: scenario.id,
    kind: scenario.kind,
    villager: v.name,
    other: other.name,
    startMs: Math.round(start - t0),
  };
  try {
    const res = await fetch(`${args.url}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    const latencyMs = performance.now() - start;
    if (!res.ok) {
      return { ...base, latencyMs, promptTokens: 0, completionTokens: 0, timings: null, finishReason: null, content: "", parsed: null, valid: false, errors: [`HTTP ${res.status}`], sensible: false, httpError: text.slice(0, 2000) };
    }
    const json = JSON.parse(text) as {
      choices: { message: { content: string | null }; finish_reason: string | null }[];
      usage?: { prompt_tokens: number; completion_tokens: number };
      timings?: Timings;
    };
    const content = json.choices[0]?.message.content ?? "";
    let parsed: unknown = null;
    let errors: string[] = [];
    try {
      parsed = JSON.parse(content);
      errors = validate(parsed, schema);
    } catch (e) {
      errors = [`JSON parse: ${(e as Error).message}`];
    }
    const valid = errors.length === 0;
    return {
      ...base,
      latencyMs,
      promptTokens: json.usage?.prompt_tokens ?? 0,
      completionTokens: json.usage?.completion_tokens ?? 0,
      timings: json.timings ?? null,
      finishReason: json.choices[0]?.finish_reason ?? null,
      content,
      parsed,
      valid,
      errors,
      sensible: valid && scenario.sensible(parsed as Record<string, unknown>),
    };
  } catch (e) {
    return { ...base, latencyMs: performance.now() - start, promptTokens: 0, completionTokens: 0, timings: null, finishReason: null, content: "", parsed: null, valid: false, errors: [String(e)], sensible: false, httpError: String(e) };
  }
}

const pct = (xs: number[], p: number): number => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
};
const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const f = (n: number, d = 0): string => (Number.isFinite(n) ? n.toFixed(d) : "-");

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const schemas = { decision: decisionSchema(args.pattern), reflection: reflectionSchema() };

  const health = await fetch(`${args.url}/health`).then((r) => r.status).catch(() => 0);
  if (health !== 200) throw new Error(`llama-server not healthy at ${args.url} (status ${health})`);
  const props = (await fetch(`${args.url}/props`).then((r) => r.json()).catch(() => ({}))) as Record<string, unknown>;
  const model = String((props["model_path"] as string | undefined) ?? (props["model_alias"] as string | undefined) ?? "?");
  const slots = (props["total_slots"] as number | undefined) ?? null;
  const nCtx = ((props["default_generation_settings"] as Record<string, unknown> | undefined)?.["n_ctx"] as number | undefined) ?? null;

  console.log(`bench ${args.label}: model=${model} slots=${slots} n_ctx(per slot)=${nCtx} concurrency=${args.concurrency} requests=${args.requests} pattern=${args.pattern} schema=${args.schema}`);

  if (args.warmup) {
    // One request so the shared prefix is cached and shaders are compiled, as it would be in a running game.
    const w = await runOne(args, 0, schemas, performance.now());
    console.log(`warmup: ${f(w.latencyMs)} ms, valid=${w.valid}${w.httpError ? ` error=${w.httpError}` : ""}`);
  }

  const vramBefore = readVramMiB();
  let vramPeak = vramBefore ?? 0;
  const vramTimer = setInterval(() => {
    const v = readVramMiB();
    if (v !== null && v > vramPeak) vramPeak = v;
  }, 200);

  const t0 = performance.now();
  const results: Result[] = [];
  let next = 0;
  async function worker(): Promise<void> {
    while (next < args.requests) {
      const i = next++;
      results.push(await runOne(args, i, schemas, t0));
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, args.concurrency) }, () => worker()));
  const wallMs = performance.now() - t0;
  clearInterval(vramTimer);
  results.sort((a, b) => a.index - b.index);

  const ok = results.filter((r) => !r.httpError);
  const lat = ok.map((r) => r.latencyMs);
  const genTok = ok.reduce((s, r) => s + r.completionTokens, 0);
  const promptTok = ok.reduce((s, r) => s + r.promptTokens, 0);
  const promptEval = ok.reduce((s, r) => s + (r.timings?.prompt_n ?? r.promptTokens), 0);
  const cached = ok.reduce((s, r) => s + (r.timings?.cache_n ?? 0), 0);
  const validN = results.filter((r) => r.valid).length;
  const sensibleN = results.filter((r) => r.sensible).length;

  const summary = {
    label: args.label,
    model,
    slots,
    nCtxPerSlot: nCtx,
    concurrency: args.concurrency,
    requests: args.requests,
    pattern: args.pattern,
    schema: args.schema,
    wallMs: Math.round(wallMs),
    latencyMeanMs: Math.round(mean(lat)),
    latencyP50Ms: Math.round(pct(lat, 50)),
    latencyP95Ms: Math.round(pct(lat, 95)),
    latencyMaxMs: Math.round(Math.max(...lat)),
    decisionsPerSec: Number(((ok.length / wallMs) * 1000).toFixed(2)),
    aggGenTokPerSec: Number(((genTok / wallMs) * 1000).toFixed(1)),
    aggPromptEvalTokPerSec: Number(((promptEval / wallMs) * 1000).toFixed(1)),
    meanPerReqGenTokPerSec: Number(mean(ok.map((r) => r.timings?.predicted_per_second ?? NaN).filter(Number.isFinite)).toFixed(1)),
    meanPerReqPromptTokPerSec: Number(mean(ok.map((r) => r.timings?.prompt_per_second ?? NaN).filter(Number.isFinite)).toFixed(1)),
    meanPromptTokens: Math.round(promptTok / Math.max(1, ok.length)),
    meanPromptEvaluated: Math.round(promptEval / Math.max(1, ok.length)),
    meanCachedTokens: Math.round(cached / Math.max(1, ok.length)),
    meanGenTokens: Number((genTok / Math.max(1, ok.length)).toFixed(1)),
    validRate: Number((validN / results.length).toFixed(3)),
    sensibleRate: Number((sensibleN / results.length).toFixed(3)),
    httpErrors: results.length - ok.length,
    vramBeforeMiB: vramBefore,
    vramPeakMiB: vramPeak || null,
  };

  const here = dirname(fileURLToPath(import.meta.url));
  const outDir = join(here, "..", "results");
  mkdirSync(outDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const outFile = join(outDir, `${args.label}-${ts}.json`);
  writeFileSync(outFile, JSON.stringify({ summary, schemas, results }, null, 2));

  console.log("\n=== summary ===");
  for (const [k, v] of Object.entries(summary)) console.log(`${k.padEnd(26)} ${v}`);

  const invalid = results.filter((r) => !r.valid);
  if (invalid.length) {
    console.log(`\n=== invalid (${invalid.length}) ===`);
    for (const r of invalid.slice(0, 5)) console.log(`#${r.index} ${r.scenario} ${r.errors.join("; ")} :: ${(r.httpError ?? r.content).slice(0, 300)}`);
  }

  console.log("\n=== samples ===");
  for (const s of SCENARIOS) {
    const rs = results.filter((r) => r.scenario === s.id);
    const sens = rs.filter((r) => r.sensible).length;
    console.log(`-- ${s.id} (sensible ${sens}/${rs.length})`);
    for (const r of rs.slice(0, 2)) console.log(`   ${r.villager}: ${r.content.replace(/\s+/g, " ").slice(0, 400)}`);
  }
  console.log(`\nsaved ${outFile}`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});

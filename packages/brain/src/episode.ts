// Play whole villages with the model, as fast as it can answer, and score them: a benchmark,
// and the data for training (every prompt, the model's reasoning and its reply, with the
// reward that followed).
//
// Usage: node packages/brain/src/episode.ts [--episodes 2] [--parallel 2] [--days 10] [--seed 1000]
//          [--delay 40] [--url http://127.0.0.1:8080] [--out runs/<time>] [--keep 0] [--realtime 0] [--temperature 0]
//
// - The Watcher is absent: no smites, blessings or words; a ritual the founders agree on is granted.
// - Time stops for nobody, as in the game: a villager's decision takes --delay ticks of game time
//   (40 = 48 game minutes, about what the model takes in play). If the model is slower than that,
//   the world waits for it, so results don't depend on how fast the GPU is.
// - --keep N: villagers are never re-prompted; each attends to their last N turns (see stream.ts).
//   One village at a time, as each villager keeps a server slot.
// - --chat 1: each villager is one long chat, compacted when it fills up, as in the game (see chat.ts). One village at a time.
// - --realtime 1: the village runs at the game's own speed, one at a time, and a decision takes as
//   long as the model really takes (--delay is ignored). Slower answers cost game time, as in play.
// - --temperature T: decisions are sampled at T, applied before unlikely tokens are dropped (0: the game's own setting).
// - Writes <out>/summary.json (every episode's reward) and <out>/ep<N>.jsonl (one line per model call).
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import {
  FAITH,
  DRIVE,
  RewardTracker,
  TICKS_PER_DAY,
  TICK_HZ,
  clock,
  dayNumber,
  describeFavourites,
  generateWorld,
  livingVillagers,
  resolveRitual,
  stepWorld,
  type World,
} from "@avg/sim";
import { ChatBrain, LlamaBrain, Scheduler, StreamBrain, inventVillagers, probeServer, runRitual, type Brain, type Exchange } from "./index.ts";

// ---------- Arguments ----------

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i]!.replace(/^--/, ""), process.argv[i + 1] ?? "");
const num = (k: string, d: number) => (args.has(k) ? Number(args.get(k)) : d);
const episodes = num("episodes", 2);
const keep = num("keep", 0);
const chat = num("chat", 0) === 1;
const realtime = num("realtime", 0) === 1;
const temperature = num("temperature", 0);
const parallel = keep || chat || realtime ? 1 : Math.max(1, num("parallel", 2));
const days = num("days", 10);
const seed0 = num("seed", 1000);
const delay = num("delay", 40);
const url = args.get("url") ?? "http://127.0.0.1:8080";
const out = args.get("out") ?? join("runs", new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(out, { recursive: true });

const info = await probeServer(url);
console.log(`server: ${info.model}, ${info.slots} slots | ${episodes} episodes of up to ${days} days, ${parallel} at a time, ${realtime ? "real time" : `decision delay ${delay} ticks`} -> ${out}`);

// ---------- One request in flight ----------

/** Wraps a brain so the episode knows which requests are still out, and since which tick. */
class TimedBrain implements Brain {
  readonly name: string;
  readonly concurrency: number;
  private pending = new Map<Promise<unknown>, number>();
  private inner: Brain;
  private w: World;
  constructor(inner: Brain, w: World, concurrency: number) {
    this.inner = inner;
    this.w = w;
    this.name = inner.name;
    this.concurrency = concurrency;
  }
  private track<T>(p: Promise<T>): Promise<T> {
    const tick = this.w.tick;
    const done = p.finally(() => this.pending.delete(done));
    this.pending.set(done, tick);
    return done;
  }
  decide: Brain["decide"] = (o, v) => this.track(this.inner.decide(o, v));
  reflect: Brain["reflect"] = (i, v) => this.track(this.inner.reflect(i, v));
  ritualTurn: Brain["ritualTurn"] = (i, v) => this.track(this.inner.ritualTurn(i, v));
  chooseForget: Brain["chooseForget"] = (i, v) => this.track(this.inner.chooseForget(i, v));
  /** A request that has had its share of game time and still isn't back. */
  overdue(): Promise<unknown>[] {
    return [...this.pending].filter(([, t]) => this.w.tick - t >= delay).map(([p]) => p);
  }
}

const settle = () => new Promise((r) => setImmediate(r));

const perDecision = (calls: Exchange[]) => {
  const avg = (f: (e: Exchange) => number) => Math.round(calls.reduce((s, c) => s + f(c), 0) / Math.max(1, calls.length));
  return { promptTokens: avg((c) => c.stats.promptTokens), processed: avg((c) => c.stats.promptTokens - c.stats.cachedTokens), genTokens: avg((c) => c.stats.genTokens), latencyMs: avg((c) => c.stats.latencyMs) };
};

// ---------- One village ----------

async function episode(n: number) {
  const seed = seed0 + n;
  const w = generateWorld(seed);
  const file = join(out, `ep${n}.jsonl`);
  writeFileSync(file, "");
  // The founders get names and personalities from the model, as in the game.
  try {
    const ids = await inventVillagers(
      url,
      w.villagers.map((v) => `${v.preference} Faith: ${FAITH[v.faith].label.toLowerCase()}.${v.favourites?.length ? ` ${describeFavourites(v.favourites)}.` : ""}${v.drive ? ` Drive: ${DRIVE[v.drive].label.toLowerCase()} (${DRIVE[v.drive].describe.split(": ")[1]}).` : ""}`),
    );
    w.villagers.forEach((v, i) => {
      v.name = ids[i]!.name;
      v.personality = ids[i]!.personality;
    });
  } catch (e) {
    console.warn(`ep${n}: could not invent founders, keeping default names`, e);
  }
  w.named = true;

  const llama = chat ? new ChatBrain(url, info) : keep ? new StreamBrain(url, info, { keep }) : new LlamaBrain(url, info);
  if (temperature) llama.setTemperature(temperature);
  const brain = new TimedBrain(llama, w, Math.max(1, Math.floor(info.slots / parallel) - (keep || chat ? 1 : 0)));
  const sched = new Scheduler(brain);
  const reward = new RewardTracker(w);
  const calls: (Exchange & { tick: number; day: number; clock: string; villagerId?: number })[] = [];
  llama.onExchange = (e) => calls.push({ ...e, tick: w.tick, day: dayNumber(w) + 1, clock: clock(w), villagerId: w.villagers.find((v) => v.name === e.who)?.id });

  const t0 = performance.now();
  const end = days * TICKS_PER_DAY;
  let rituals = 0;
  if (realtime) {
    // As in the game, a new village waits at dawn until everyone has made their first decision.
    const deadline = performance.now() + 120_000;
    while (performance.now() < deadline) {
      const living = livingVillagers(w);
      if (sched.metrics().inFlight === 0 && living.every((v) => v.task || !v.wantsDecision)) break;
      for (const v of living) if (!v.task && v.wantsDecision) v.decisionNotBefore = Math.min(v.decisionNotBefore, w.tick);
      sched.pump(w);
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  // Real time: when the clock would have started for the current tick to be due now.
  let started = performance.now() - (w.tick / TICK_HZ) * 1000;
  while (livingVillagers(w).length > 0 && w.tick < end) {
    if (w.ritual) {
      // The Watcher is absent: whatever the founders agree on is granted.
      const paused = performance.now(); // the game stops for a ritual
      const res = await runRitual(w, (i) => brain.ritualTurn(i, { name: "", role: "" }), {}, { maxMs: 600_000 });
      resolveRitual(w, res.agreed ? "approved" : "failed", res.proposal);
      rituals++;
      started += performance.now() - paused;
      continue;
    }
    sched.pump(w);
    // Anyone who has thought for long enough holds up time until their answer arrives.
    for (let late = realtime ? [] : brain.overdue(); late.length; late = brain.overdue()) {
      await Promise.race(late).catch(() => undefined);
      await settle();
    }
    if (realtime) {
      const wait = started + ((w.tick + 1) / TICK_HZ) * 1000 - performance.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
    stepWorld(w);
    reward.update(w);
    if (w.tick % TICKS_PER_DAY === 0) {
      const s = reward.summary();
      console.log(`ep${n} day ${dayNumber(w)}: ${livingVillagers(w).length} alive, reward ${s.total} (person-days ${s.personDays}, deaths ${s.deaths}, births ${s.births}), ${((performance.now() - t0) / 60000).toFixed(1)} min`);
    }
    if (w.tick % 50 === 0) await settle(); // let the other villages run too
  }

  // Each model call, with the reward that followed it (village and the villager's own).
  for (const c of calls) {
    const toGo = c.villagerId !== undefined ? reward.toGo(c.tick, c.villagerId) : undefined;
    appendFileSync(file, JSON.stringify({ episode: n, seed, ...c, ...(toGo ? { rewardToGo: { village: Math.round(toGo.village * 100) / 100, self: Math.round(toGo.self * 100) / 100 } } : {}) }) + "\n");
  }
  const result = {
    episode: n,
    seed,
    days: Math.round((w.tick / TICKS_PER_DAY) * 100) / 100,
    survivors: livingVillagers(w).length,
    rituals,
    calls: calls.length,
    // Mean per decision: tokens in the prompt, how many had to be processed, and how long it took.
    perDecision: perDecision(calls.filter((c) => c.kind === "decision")),
    minutes: Math.round((performance.now() - t0) / 600) / 100,
    deathCauses: w.villagers.filter((v) => !v.alive).map((v) => `${v.name}: ${v.causeOfDeath ?? "?"} (day ${Math.floor((v.diedTick ?? 0) / TICKS_PER_DAY) + 1})`),
    ...reward.summary(),
  };
  console.log(`ep${n} done: ${JSON.stringify({ ...result, villagers: undefined })}`);
  return result;
}

// ---------- All of them ----------

const results: Awaited<ReturnType<typeof episode>>[] = [];
let next = 0;
await Promise.all(
  Array.from({ length: Math.min(parallel, episodes) }, async () => {
    while (next < episodes) results.push(await episode(next++));
  }),
);
results.sort((a, b) => a.episode - b.episode);
const mean = (f: (r: (typeof results)[number]) => number) => Math.round((results.reduce((s, r) => s + f(r), 0) / results.length) * 100) / 100;
const summary = {
  model: info.model,
  settings: { episodes, days, seed: seed0, delay, parallel, keep, chat, realtime, temperature },
  mean: { total: mean((r) => r.total), personDays: mean((r) => r.personDays), deaths: mean((r) => r.deaths), births: mean((r) => r.births), daysSurvived: mean((r) => r.days) },
  episodes: results,
};
writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 2));
console.log(`\nmean over ${results.length}: ${JSON.stringify(summary.mean)}\nwritten to ${out}/`);

import type { Decision } from "@avg/shared";
import {
  observe,
  applyDecision,
  scriptedDecide,
  takeObservation,
  wantingDecision,
  type Observation,
  type Villager,
  type World,
} from "@avg/sim";

/** Timing for one model request, as reported by the backend. */
export interface RequestStats {
  promptTokens: number;
  cachedTokens: number;
  genTokens: number;
  /** Wall-clock ms from sending to receiving. */
  latencyMs: number;
}

export interface BrainResult {
  decision: Decision;
  stats?: RequestStats;
}

/** Something that turns an observation into a decision (a model, or scripted code). */
export interface Brain {
  readonly name: string;
  /** Max requests in flight at once (llama-server slots). */
  readonly concurrency: number;
  decide(obs: Observation, villager: { name: string; role: string }): Promise<BrainResult>;
}

export class ScriptedBrain implements Brain {
  readonly name = "scripted (no model)";
  readonly concurrency = Infinity;
  async decide(obs: Observation, v: { role: string }): Promise<BrainResult> {
    return { decision: scriptedDecide(obs, v.role) };
  }
}

export interface Metrics {
  brain: string;
  /** Generated tokens per second (rolling window). */
  genTps: number;
  /** Prompt tokens processed per second, excluding cached ones. */
  promptTps: number;
  /** Villagers waiting for a request slot. */
  queued: number;
  inFlight: number;
  /** Mean ms from a villager needing a decision to the decision being applied. */
  avgDecisionMs: number;
  decisionsPerSec: number;
  errors: number;
}

interface Done {
  at: number;
  waitMs: number;
  stats?: RequestStats;
}

const WINDOW_MS = 5000;

/**
 * Sends villagers who need a decision to the brain, at most `concurrency` at a time, in
 * the order they asked (first in, first out). Results are applied to the world when they
 * arrive; the world keeps running meanwhile.
 */
export class Scheduler {
  private inFlight = new Set<number>();
  private queue: { id: number; since: number }[] = [];
  private done: Done[] = [];
  private errors = 0;
  /** Bumped when the world is replaced, so late results from the old world are dropped. */
  private epoch = 0;

  brain: Brain;
  private now: () => number;

  constructor(brain: Brain, now: () => number = () => performance.now()) {
    this.brain = brain;
    this.now = now;
  }

  reset() {
    this.epoch++;
    this.inFlight.clear();
    this.queue = [];
    this.done = [];
  }

  /** Call every sim tick. */
  pump(w: World) {
    const t = this.now();
    for (const v of wantingDecision(w)) {
      if (!this.inFlight.has(v.id) && !this.queue.some((q) => q.id === v.id)) this.queue.push({ id: v.id, since: t });
    }
    while (this.queue.length && this.inFlight.size < this.brain.concurrency) {
      const q = this.queue.shift()!;
      const v = w.villagers.find((x) => x.id === q.id);
      if (!v || !v.alive || !v.wantsDecision) continue;
      this.send(w, v, q.since);
    }
  }

  private send(w: World, v: Villager, since: number) {
    const epoch = this.epoch;
    const obs = takeObservation(w, v);
    this.inFlight.add(v.id);
    this.brain
      .decide(obs, { name: v.name, role: v.role })
      .then((r) => {
        if (epoch !== this.epoch) return;
        if (v.alive) applyDecision(w, v, r.decision);
        this.done.push({ at: this.now(), waitMs: this.now() - since, stats: r.stats });
      })
      .catch((e: unknown) => {
        if (epoch !== this.epoch) return;
        this.errors++;
        console.warn(`brain error for ${v.name}:`, e);
        // Ask again later rather than leaving the villager without a mind.
        v.wantsDecision = true;
        v.decisionNotBefore = w.tick + 20;
      })
      .finally(() => {
        if (epoch === this.epoch) this.inFlight.delete(v.id);
      });
  }

  metrics(): Metrics {
    const t = this.now();
    this.done = this.done.filter((d) => t - d.at <= WINDOW_MS);
    const secs = WINDOW_MS / 1000;
    let gen = 0, prompt = 0, wait = 0;
    for (const d of this.done) {
      gen += d.stats?.genTokens ?? 0;
      prompt += (d.stats?.promptTokens ?? 0) - (d.stats?.cachedTokens ?? 0);
      wait += d.waitMs;
    }
    return {
      brain: this.brain.name,
      genTps: gen / secs,
      promptTps: prompt / secs,
      queued: this.queue.length,
      inFlight: this.inFlight.size,
      avgDecisionMs: this.done.length ? wait / this.done.length : 0,
      decisionsPerSec: this.done.length / secs,
      errors: this.errors,
    };
  }
}

export * from "./schema.ts";
export * from "./prompt.ts";
export * from "./llama.ts";

/** Observation without consuming the villager's triggers (for previews and debugging). */
export function takeObservationPreview(w: World, v: Villager): Observation {
  return observe(w, v);
}

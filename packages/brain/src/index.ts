import type { Decision, Reflection } from "@avg/shared";
import { scriptedRitualTurn, type RitualTurnInput, type RitualTurnResult } from "./ritual.ts";
import {
  observe,
  applyDecision,
  applyReflection,
  applyForget,
  forgetInput,
  wantingForget,
  type ForgetInput,
  takeReflection,
  wantingReflection,
  type ReflectionInput,
  scriptedDecide,
  takeObservation,
  wantingDecision,
  type Mind,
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

export interface ForgetResult {
  /** Which item (from 1) to let go of. */
  forget: number;
  stats?: RequestStats;
}

export interface ReflectResult {
  reflection: Reflection;
  stats?: RequestStats;
}

/** Who is deciding: a villager. A brain that keeps a conversation with them keeps it in `mind`. */
export interface Thinker {
  name: string;
  role: string;
  mind?: Mind;
}

/** Something that turns an observation into a decision (a model, or scripted code). */
export interface Brain {
  readonly name: string;
  /** Max requests in flight at once (llama-server slots). */
  readonly concurrency: number;
  /** Most reflections worth sending at once, if fewer than that (they may share one slot). */
  readonly maxReflections?: number;
  decide(obs: Observation, villager: Thinker): Promise<BrainResult>;
  /** Make sense of a divine act: returns a new or revised belief. */
  reflect(input: ReflectionInput, villager: { name: string; role: string }): Promise<ReflectResult>;
  /** One founder's turn in the shrine ritual conversation. */
  ritualTurn(input: RitualTurnInput, villager: { name: string; role: string }): Promise<RitualTurnResult>;
  /** Too much to keep in mind: which note or saying of the Watcher's to let go of. */
  chooseForget(input: ForgetInput, villager: { name: string; role: string }): Promise<ForgetResult>;
}

/** A simple belief from the kind of act and what the villager was doing (no model). */
export function scriptedReflect(r: ReflectionInput): Reflection {
  const doing = r.obs.self.doing === "idle" ? "standing idle" : r.obs.self.doing;
  const text =
    r.kind === "blessing" ? `The Watcher rewards those who are ${doing}.`
    : r.kind === "protection" ? "The Watcher protects us from wild beasts."
    : r.kind === "punishment" ? (r.obs.night ? "The Watcher punishes those who are out at night." : `The Watcher is angered by ${doing}.`)
    : "The Watcher is watching us.";
  const same = r.obs.beliefs.findIndex((b) => b.text === text);
  return {
    interpretation: `It happened while I was ${doing}.`,
    belief: { text, confidence: same >= 0 ? Math.min(100, r.obs.beliefs[same]!.confidence + 15) : 40 },
    replaces: same + 1,
  };
}

export class ScriptedBrain implements Brain {
  readonly name = "scripted (no model)";
  readonly concurrency = Infinity;
  async decide(obs: Observation, v: { role: string }): Promise<BrainResult> {
    return { decision: scriptedDecide(obs, v.role) };
  }
  async reflect(input: ReflectionInput): Promise<ReflectResult> {
    return { reflection: scriptedReflect(input) };
  }
  async ritualTurn(input: RitualTurnInput): Promise<RitualTurnResult> {
    return { turn: scriptedRitualTurn(input) };
  }
  async chooseForget(): Promise<ForgetResult> {
    return { forget: 1 }; // the oldest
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
  reflectionsPerSec: number;
  errors: number;
}

interface Done {
  at: number;
  waitMs: number;
  stats?: RequestStats;
  reflection?: boolean;
  /** Other model calls (the ritual): count tokens only. */
  other?: boolean;
}

const WINDOW_MS = 5000;

/**
 * Sends villagers who need a decision to the brain, at most `concurrency` at a time, in
 * the order they asked (first in, first out). Results are applied to the world when they
 * arrive; the world keeps running meanwhile.
 *
 * Reflections don't hold decisions up: while anyone waits for a decision only one reflection
 * runs at a time. (Not none, or in a busy village nobody would ever come to believe anything.)
 */
export class Scheduler {
  private inFlight = new Set<number>();
  private queue: { id: number; since: number; reflect?: boolean }[] = [];
  private reflecting = new Set<number>();
  private forgetting = new Set<number>();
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
    this.reflecting.clear();
    this.forgetting.clear();
    this.queue = [];
    this.done = [];
  }

  /** Call every sim tick. */
  pump(w: World) {
    const t = this.now();
    for (const v of wantingDecision(w)) {
      if (!this.inFlight.has(v.id) && !this.queue.some((q) => q.id === v.id && !q.reflect)) this.queue.push({ id: v.id, since: t });
    }
    // Reflections run alongside decisions (they don't change what the villager is doing).
    for (const v of wantingReflection(w)) {
      if (!this.reflecting.has(v.id) && !this.queue.some((q) => q.id === v.id && q.reflect)) this.queue.push({ id: v.id, since: t, reflect: true });
    }
    const busy = () => this.inFlight.size + this.reflecting.size + this.forgetting.size;
    this.queue = this.queue.filter((q) => {
      const v = w.villagers.find((x) => x.id === q.id);
      return v?.alive && (q.reflect ? v.reflections.length > 0 : v.wantsDecision);
    });
    const sendNext = (reflect: boolean): boolean => {
      const i = this.queue.findIndex((q) => !!q.reflect === reflect);
      if (i < 0 || busy() >= this.brain.concurrency) return false;
      const [q] = this.queue.splice(i, 1);
      const v = w.villagers.find((x) => x.id === q!.id)!;
      if (reflect) this.sendReflection(w, v);
      else this.send(w, v, q!.since);
      return true;
    };
    if (this.reflecting.size === 0) sendNext(true);
    while (sendNext(false));
    while (this.reflecting.size < (this.brain.maxReflections ?? Infinity) && sendNext(true));
    if (this.queue.length === 0) this.sendForgets(w, busy);
  }

  /** Choosing what to forget: only with a slot to spare after decisions and reflections. */
  private sendForgets(w: World, busy: () => number) {
    for (const v of wantingForget(w)) {
      if (busy() >= this.brain.concurrency) return;
      if (this.forgetting.has(v.id)) continue;
      const input = forgetInput(v);
      if (!input) continue;
      const epoch = this.epoch;
      this.forgetting.add(v.id);
      this.brain
        .chooseForget(input, { name: v.name, role: v.role })
        .catch((e: unknown) => {
          console.warn(`forget error for ${v.name}:`, e);
          this.errors++;
          return { forget: 1, stats: undefined } as ForgetResult;
        })
        .then((r) => {
          if (epoch !== this.epoch) return;
          applyForget(v, input, r.forget);
          this.done.push({ at: this.now(), waitMs: 0, stats: r.stats, other: true });
        })
        .finally(() => {
          if (epoch === this.epoch) this.forgetting.delete(v.id);
        });
    }
  }

  private sendReflection(w: World, v: Villager) {
    const epoch = this.epoch;
    const input = takeReflection(w, v);
    if (!input) return;
    this.reflecting.add(v.id);
    this.brain
      .reflect(input, { name: v.name, role: v.role })
      .catch((e: unknown) => {
        console.warn(`reflection error for ${v.name}:`, e);
        this.errors++;
        return { reflection: scriptedReflect(input), stats: undefined };
      })
      .then((r) => {
        if (epoch !== this.epoch) return;
        applyReflection(w, v, r.reflection);
        this.done.push({ at: this.now(), waitMs: 0, stats: r.stats, reflection: true });
      })
      .finally(() => {
        if (epoch === this.epoch) this.reflecting.delete(v.id);
      });
  }

  private send(w: World, v: Villager, since: number) {
    const epoch = this.epoch;
    const obs = takeObservation(w, v);
    this.inFlight.add(v.id);
    this.brain
      .decide(obs, v)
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

  /** Count a model call made outside the scheduler (e.g. the ritual) in the token rates. */
  record(stats: RequestStats) {
    this.done.push({ at: this.now(), waitMs: 0, stats, other: true });
  }

  metrics(): Metrics {
    const t = this.now();
    this.done = this.done.filter((d) => t - d.at <= WINDOW_MS);
    const secs = WINDOW_MS / 1000;
    let gen = 0, prompt = 0, wait = 0, decisions = 0, reflections = 0;
    for (const d of this.done) {
      gen += d.stats?.genTokens ?? 0;
      prompt += (d.stats?.promptTokens ?? 0) - (d.stats?.cachedTokens ?? 0);
      if (d.other) continue;
      if (d.reflection) reflections++;
      else {
        wait += d.waitMs;
        decisions++;
      }
    }
    return {
      brain: this.brain.name,
      genTps: gen / secs,
      promptTps: prompt / secs,
      queued: this.queue.length,
      inFlight: this.inFlight.size + this.reflecting.size,
      avgDecisionMs: decisions ? wait / decisions : 0,
      decisionsPerSec: decisions / secs,
      reflectionsPerSec: reflections / secs,
      errors: this.errors,
    };
  }
}

export * from "./schema.ts";
export * from "./prompt.ts";
export * from "./llama.ts";
export * from "./stream.ts";
export * from "./chat.ts";
export * from "./ritual.ts";

/** Observation without consuming the villager's triggers (for previews and debugging). */
export function takeObservationPreview(w: World, v: Villager): Observation {
  return observe(w, v);
}

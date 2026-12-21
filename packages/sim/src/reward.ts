/**
 * Scoring a village for training and benchmarks (DESIGN: reinforcement learning).
 * Updated once per tick; nothing here changes the world.
 *
 * - Village: every living person earns a little each day; a death costs a lot; a birth adds.
 * - Each villager: time spent on the work they prefer, and the things they like collected.
 */
import type { Item, Work } from "@avg/shared";
import { MINUTES_PER_TICK, TICKS_PER_DAY } from "./config.ts";
import { workOf } from "./ritual.ts";
import type { Villager, World } from "./world.ts";

export interface RewardWeights {
  /** Per living person per game day. */
  aliveDay: number;
  /** Per death. Usually negative. */
  death: number;
  /** Per new villager. */
  birth: number;
  /** Per game hour spent doing their preferred work. */
  preferredHour: number;
  /** Per unit of their preferred item collected (gathered, harvested, hunted). */
  preferredItem: number;
}

export const DEFAULT_REWARD_WEIGHTS: RewardWeights = {
  aliveDay: 1,
  death: -10,
  birth: 5,
  preferredHour: 0.25,
  preferredItem: 0.05,
};

/** What each kind of work likes to collect. */
const LIKED_ITEMS: Record<Work, Item[]> = {
  woodcutting: ["wood"],
  masonry: ["stone"],
  farming: ["berries", "grain"],
  hunting: ["meat"],
  building: [],
};

/** Is this villager doing the work they prefer right now? */
export function doingPreferredWork(v: Villager, work: Work | undefined = workOf(v)): boolean {
  const a = v.task?.action;
  if (!a || v.asleep || !work) return false;
  const working = v.task!.phase === "work";
  switch (work) {
    case "woodcutting":
      return (a.type === "gather" && a.resource === "wood" && working) || (a.type === "deposit" && a.item === "wood");
    case "masonry":
      return (a.type === "gather" && a.resource === "stone" && working) || (a.type === "deposit" && a.item === "stone");
    case "farming":
      return (a.type === "gather" && a.resource === "berries" && working) || ((a.type === "plant" || a.type === "harvest") && working);
    case "hunting":
      return a.type === "hunt";
    case "building":
      return a.type === "build" && working;
  }
}

export interface VillagerScore {
  id: number;
  name: string;
  work?: Work;
  preferredHours: number;
  preferredItems: number;
  reward: number;
}

/** A point on the village's reward curve. */
export interface RewardEvent {
  tick: number;
  /** Reward earned at this tick by the whole village (survival, deaths, births). */
  village: number;
  /** Reward earned at this tick by one villager's preferences. */
  villager?: { id: number; reward: number };
}

export class RewardTracker {
  readonly weights: RewardWeights;
  personDays = 0;
  deaths = 0;
  births = 0;
  villageReward = 0;
  readonly villagers = new Map<number, VillagerScore>();
  /** Reward per game hour, for working out what each decision led to (village and per villager). */
  readonly hourly: { tick: number; village: number; villagers: Record<number, number> }[] = [];
  private alive = new Set<number>();
  private carried = new Map<number, number>();
  /** What each was doing last tick: items count as collected only from gathering, harvesting or hunting. */
  private lastAction = new Map<number, string | undefined>();
  private hourAcc: { village: number; villagers: Record<number, number> } = { village: 0, villagers: {} };

  constructor(w: World, weights: Partial<RewardWeights> = {}) {
    this.weights = { ...DEFAULT_REWARD_WEIGHTS, ...weights };
    for (const v of w.villagers) {
      if (!v.alive) continue;
      this.alive.add(v.id);
      this.track(v);
    }
  }

  private track(v: Villager) {
    const work = workOf(v);
    this.villagers.set(v.id, { id: v.id, name: v.name, ...(work ? { work } : {}), preferredHours: 0, preferredItems: 0, reward: 0 });
    this.carried.set(v.id, likedCarried(v, work));
  }

  /** Call once after every tick. */
  update(w: World) {
    const W = this.weights;
    let village = 0;
    for (const v of w.villagers) {
      const known = this.villagers.has(v.id);
      if (!known && v.alive) {
        // Someone new: a birth (founders were tracked at the start).
        this.track(v);
        this.alive.add(v.id);
        this.births++;
        village += W.birth;
      }
      if (this.alive.has(v.id) && !v.alive) {
        this.alive.delete(v.id);
        this.deaths++;
        village += W.death;
        continue;
      }
      if (!v.alive) continue;
      const s = this.villagers.get(v.id)!;
      s.name = v.name; // founders are named by the model after the tracker starts
      let mine = 0;
      if (doingPreferredWork(v, s.work)) {
        const h = MINUTES_PER_TICK / 60;
        s.preferredHours += h;
        mine += h * W.preferredHour;
      }
      const now = likedCarried(v, s.work);
      const was = this.lastAction.get(v.id);
      const collecting = was === "gather" || was === "harvest" || was === "hunt";
      const gained = collecting ? Math.max(0, now - (this.carried.get(v.id) ?? 0)) : 0;
      this.carried.set(v.id, now);
      this.lastAction.set(v.id, v.task?.action.type);
      if (gained > 0) {
        s.preferredItems += gained;
        mine += gained * W.preferredItem;
      }
      if (mine) {
        s.reward += mine;
        this.hourAcc.villagers[v.id] = (this.hourAcc.villagers[v.id] ?? 0) + mine;
      }
    }
    const living = this.alive.size;
    this.personDays += living / TICKS_PER_DAY;
    village += (living / TICKS_PER_DAY) * W.aliveDay;
    this.villageReward += village;
    this.hourAcc.village += village;
    if (w.tick % Math.round(60 / MINUTES_PER_TICK) === 0) {
      this.hourly.push({ tick: w.tick, ...this.hourAcc });
      this.hourAcc = { village: 0, villagers: {} };
    }
  }

  /** Total: the village's reward plus every villager's own. */
  get total(): number {
    let t = this.villageReward;
    for (const s of this.villagers.values()) t += s.reward;
    return t;
  }

  /**
   * Reward from `tick` to the end of the episode, for one villager's decision: the village's
   * reward plus their own, discounted by `perDay` for each game day later it came.
   */
  toGo(tick: number, villagerId: number, perDay = 0.9): { village: number; self: number } {
    let village = 0, self = 0;
    for (const h of this.hourly) {
      if (h.tick < tick) continue;
      const d = Math.pow(perDay, (h.tick - tick) / TICKS_PER_DAY);
      village += h.village * d;
      self += (h.villagers[villagerId] ?? 0) * d;
    }
    return { village, self };
  }

  summary() {
    return {
      total: round(this.total),
      village: round(this.villageReward),
      personDays: round(this.personDays),
      deaths: this.deaths,
      births: this.births,
      villagers: [...this.villagers.values()].map((s) => ({ ...s, preferredHours: round(s.preferredHours), reward: round(s.reward) })),
    };
  }
}

const round = (x: number) => Math.round(x * 100) / 100;

function likedCarried(v: Villager, work: Work | undefined): number {
  if (!work) return 0;
  return LIKED_ITEMS[work].reduce((n, i) => n + ((v.inventory as Record<string, number>)[i] ?? 0), 0);
}

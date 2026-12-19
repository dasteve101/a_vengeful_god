import { CONFIG, MINUTES_PER_DAY, MINUTES_PER_TICK, realSecondsToTicks } from "./config.ts";
import { collapse, updateTask, wake } from "./actions.ts";
import { updateWeather } from "./weather.ts";
import {
  dist,
  featureAt,
  invAdd,
  isNight,
  livingVillagers,
  logEvent,
  remember,
  setFeature,
  trigger,
  type Villager,
  type World,
} from "./world.ts";

const NODE_UPDATE_EVERY = 10; // ticks

/** Advance the world by one tick (0.1 s real, 1.2 game minutes). */
export function stepWorld(w: World) {
  w.tick++;
  const m = MINUTES_PER_TICK;
  updateWeather(w);
  for (const v of w.villagers) {
    if (!v.alive) continue;
    updateNeeds(w, v, m);
    if (!v.alive) continue;
    updateTask(w, v, m);
    checkDecisionGap(w, v);
  }
  if (w.tick % NODE_UPDATE_EVERY === 0) {
    updateNodes(w, m * NODE_UPDATE_EVERY);
    updateFarms(w, m * NODE_UPDATE_EVERY);
  }
}

function updateNeeds(w: World, v: Villager, m: number) {
  const n = CONFIG.needs;
  const perDay = m / MINUTES_PER_DAY;
  const night = isNight(w);
  const weather = w.weather.current;
  const indoors = v.asleep && v.bedId !== undefined;
  const cold = v.warmth < n.coldThreshold;

  // Hunger: 0 = full, 100 = starved to death.
  v.hunger = Math.min(100, v.hunger + n.hungerPerDay * perDay);
  if (v.hunger >= 100) {
    die(w, v, "starvation");
    return;
  }

  // Warmth: lose heat outside at night or in rain/storm; regain indoors or in dry daylight.
  const blessed = v.warmUntilTick !== undefined && w.tick < v.warmUntilTick;
  if (indoors || blessed) v.warmth = Math.min(100, v.warmth + n.warmIndoorsPerMinute * m);
  else if (night || weather === "rain" || weather === "storm") {
    const base = n.coldPerMinute[weather] ?? n.coldPerMinute.clear!;
    const dayFactor = night ? 1 : 0.5;
    v.warmth = Math.max(0, v.warmth - base * dayFactor * (1 + n.windChill * w.weather.windStrength) * m);
  } else v.warmth = Math.min(100, v.warmth + n.warmDaylightPerMinute * m);
  if (v.warmth <= 0) {
    die(w, v, "cold");
    return;
  }
  if (v.warmth < n.coldThreshold) damage(w, v, n.coldDamagePerDay * perDay * (1 - v.warmth / n.coldThreshold), "cold");
  if (!v.alive) return;

  // Energy
  if (v.asleep) {
    const rate = indoors ? n.sleepBedPerMinute : n.sleepOutsidePerMinute;
    v.energy = Math.min(100, v.energy + rate * (cold ? 0.5 : 1) * m);
  } else {
    v.energy = Math.max(0, v.energy - n.energyPerMinute * m);
    if (v.energy <= 0) collapse(w, v);
  }

  // Slow healing when fed and warm.
  if (v.hunger < n.hungerHealsBelow && !cold && (v.energy > 10 || v.asleep)) {
    const rest = indoors ? n.bedRecoveryMultiplier : 1;
    v.health = Math.min(100, v.health + n.healthRegenPerDay * rest * perDay);
  }

  v.piety = Math.max(0, v.piety - n.pietyDecayPerDay * perDay);

  // Alerts, so the brain gets a chance to react.
  // alert() works on falling "goodness" values, so hunger is passed as 100 - hunger.
  v.hungerAlert = alert(v, 100 - v.hunger, v.hungerAlert, n.hungerAlerts.map((h) => 100 - h), (x) =>
    100 - x >= 95 ? `You are starving and about to die (hunger ${100 - x}).` : `You are hungry (hunger ${100 - x}).`,
  );
  v.energyAlert = alert(v, v.energy, v.energyAlert, n.energyAlerts, (x) => `You are tired (energy ${x}).`);
  v.warmthAlert = alert(v, v.warmth, v.warmthAlert, n.warmthAlerts, (x) => `You are cold (warmth ${x}).`);
}

function alert(v: Villager, value: number, last: number, thresholds: number[], msg: (x: number) => string): number {
  if (value >= 60) return 101; // recovered: re-arm
  for (const t of [...thresholds].sort((a, b) => a - b)) {
    if (value < t && last > t) {
      // Sleeping villagers are woken by severe hunger/cold only.
      if (!v.asleep || t <= 20) trigger(v, msg(Math.round(value)));
      return t;
    }
  }
  return last;
}

export function damage(w: World, v: Villager, amount: number, cause: string) {
  if (!v.alive || amount <= 0) return;
  v.health -= amount;
  if (v.health <= 0) die(w, v, cause);
}

export function die(w: World, v: Villager, cause: string) {
  v.health = 0;
  v.alive = false;
  v.causeOfDeath = cause;
  v.diedTick = w.tick;
  if (v.asleep) wake(w, v);
  v.task = null;
  v.wantsDecision = false;
  v.triggers = [];
  const how = cause === "starvation" ? "starved to death" : cause === "cold" ? "froze to death" : `died (${cause})`;
  logEvent(w, "death", `${v.name} ${how}.`, { villagerId: v.id, pos: { ...v.pos } });
  for (const o of livingVillagers(w)) {
    if (dist(o.pos, v.pos) <= CONFIG.villager.viewRadius) {
      remember(w, o, `You saw ${v.name} die: ${how}.`);
      trigger(o, `${v.name} just died nearby.`);
    } else {
      remember(w, o, `News: ${v.name} ${how}.`);
    }
  }
  // What they carried falls to the ground and is lost (for now).
  for (const k of Object.keys(v.inventory)) invAdd(v.inventory, k as never, -(v.inventory as Record<string, number>)[k]!);
}

function checkDecisionGap(w: World, v: Villager) {
  if (v.wantsDecision || v.asleep) return;
  const gap = realSecondsToTicks(CONFIG.villager.maxDecisionGapSeconds);
  if (w.tick - v.lastDecisionTick >= gap) {
    trigger(v, v.task ? `You have been busy (${v.task.label}) for a while; continue or change plans.` : "You are idle.");
  }
}

function updateNodes(w: World, minutes: number) {
  const n = w.width * w.height;
  for (let i = 0; i < n; i++) {
    const r = w.regrow[i]!;
    if (r <= 0) continue;
    const left = r - minutes;
    if (left > 0) {
      w.regrow[i] = left;
      continue;
    }
    w.regrow[i] = 0;
    const x = i % w.width, y = Math.floor(i / w.width);
    const f = featureAt(w, x, y);
    if (f === "sapling") {
      // Don't grow a tree on top of someone standing there.
      const blocked = w.villagers.some((v) => v.alive && Math.floor(v.pos.x) === x && Math.floor(v.pos.y) === y);
      if (blocked) w.regrow[i] = 60;
      else setFeature(w, x, y, "tree", CONFIG.nodes.treeWood);
    } else if (f === "bush") {
      w.amount[i] = CONFIG.nodes.bushBerries;
    }
  }
}

function updateFarms(w: World, minutes: number) {
  const weatherRate = { clear: 1, rain: 1.5, storm: 1.2, drought: 0.3 }[w.weather.current];
  for (const b of w.buildings.values()) {
    if (b.type !== "farm" || !b.complete || b.crop?.stage !== "growing") continue;
    const p = b.crop.progress + (minutes / (CONFIG.work.farmGrowDays * MINUTES_PER_DAY)) * weatherRate;
    if (p >= 1) {
      b.crop = { stage: "ripe" };
      invAdd(b.stock, "grain", CONFIG.work.farmYield);
    } else b.crop = { stage: "growing", progress: p };
  }
}

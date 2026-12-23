import { CONFIG, MINUTES_PER_DAY, MINUTES_PER_TICK, TICKS_PER_DAY, realSecondsToTicks } from "./config.ts";
import { shelterUrge } from "./drive.ts";
import { updateRitual } from "./ritual.ts";
import { experience } from "./divine.ts";
import { updateAnimals } from "./animals.ts";
import { fireEffects, fireNear, updateFire } from "./fire.ts";
import { collapse, updateTask, wake } from "./actions.ts";
import { updateWeather } from "./weather.ts";
import {
  compass,
  dist,
  invCount,
  featureAt,
  invAdd,
  isNight,
  clock,
  livingVillagers,
  logEvent,
  minuteOfDay,
  restingInBed,
  remember,
  setFeature,
  terrainAt,
  totalMinutes,
  trigger,
  type Villager,
  type World,
} from "./world.ts";

const NODE_UPDATE_EVERY = 10; // ticks

/** Advance the world by one tick (0.1 s real, 1.2 game minutes). */
export function stepWorld(w: World) {
  w.tick++;
  const m = MINUTES_PER_TICK;
  const wasWeather = w.weather.current;
  updateWeather(w);
  const blizzardStarts = w.weather.current === "blizzard" && wasWeather !== "blizzard";
  // Every whole hour of the night after nightfall, those still up are reminded to sleep.
  const newHour = Math.floor(totalMinutes(w) / 60) !== Math.floor((CONFIG.time.startMinute + (w.tick - 1) * MINUTES_PER_TICK) / 60);
  const nightHour = isNight(w) && newHour && Math.floor(minuteOfDay(w)) !== CONFIG.time.nightStart;
  const nightfall = Math.floor(minuteOfDay(w)) === CONFIG.time.nightStart && Math.floor(minuteOfDay(w) - m) < CONFIG.time.nightStart;
  for (const v of w.villagers) {
    if (!v.alive) continue;
    // Blizzard: told when it starts, and every hour while they are out in it.
    if (w.weather.current === "blizzard" && !v.asleep && !isIndoors(v) && (blizzardStarts || newHour)) {
      trigger(
        v,
        `${blizzardStarts ? "A BLIZZARD has begun" : "The blizzard rages on"}: you are outside and freezing fast (warmth ${Math.round(v.warmth)}). Only inside a house or in a house bed are you safe until it passes.`,
        /^The blizzard rages on/,
      );
    } else if (nightHour && !v.asleep && v.task?.action.type !== "sleep") {
      trigger(v, `It is ${clock(w)} at night and you are still up (energy ${Math.round(v.energy)}, warmth ${Math.round(v.warmth)}). Outside, the night keeps getting colder.`, /^It is [\d:]+ at night and you are still up/);
    }
    // Every couple of hours asleep (every hour if freezing outside), they stir and decide whether to
    // sleep on, unless too exhausted to rise. Someone who collapsed comes to once they can get up.
    // In a house bed they sleep on undisturbed until fully rested.
    const low = CONFIG.needs.exhaustedBelow;
    if (restingInBed(v)) {
      // left to sleep
    } else if (v.asleep && v.task?.action.type === "sleep" && v.energy >= low && v.lastEnergy !== undefined && v.lastEnergy < low) {
      trigger(
        v,
        `You come to, able to get up again (energy ${Math.round(v.energy)}, warmth ${Math.round(v.warmth)}, hunger ${Math.round(v.hunger)}; it is ${clock(w)}${isNight(w) ? ", night" : ""}, ${w.weather.current}${isIndoors(v) ? "" : ", outside"}). Keep sleeping (continue), or get up?`,
      );
    } else if (v.asleep && v.task?.action.type === "sleep" && v.energy >= low) {
      const slept = (w.tick - v.task.startedTick) * m;
      const freezing = !isIndoors(v) && coldPerMinute(w, v) > 0;
      const every = freezing ? CONFIG.needs.sleepCheckColdMinutes : CONFIG.needs.sleepCheckMinutes;
      if (slept >= every && Math.floor(slept / every) !== Math.floor((slept - m) / every)) {
        const hours = Math.round(slept / 60);
        trigger(
          v,
          `You stir after ${hours} hours of sleep${v.bedId === undefined ? " on the ground" : ""} (energy ${Math.round(v.energy)}, warmth ${Math.round(v.warmth)}, hunger ${Math.round(v.hunger)}; it is ${clock(w)}${isNight(w) ? ", night" : ""}, ${w.weather.current}). Keep sleeping (continue), or get up and do something?`,
        );
      }
    }
    if (nightfall && !v.asleep) trigger(v, `Night has fallen (21:00). It gets cold outside${w.weather.current === "storm" || w.weather.current === "rain" || w.weather.current === "blizzard" ? `, and in this ${w.weather.current} dangerously so` : ""}; wolves may come.`);
    v.lastEnergy = v.energy;
    updateNeeds(w, v, m);
    if (!v.alive) continue;
    // Fully rested in bed at night (by day they get up by themselves): they may sleep on or get up.
    if (v.asleep && v.bedId !== undefined && v.lastEnergy < 100 && v.energy >= 100 && isNight(w)) {
      trigger(v, `You wake fully rested in your bed (energy 100; it is ${clock(w)}, night, ${w.weather.current}, warmth ${Math.round(v.warmth)}, hunger ${Math.round(v.hunger)}). Keep sleeping (continue), or get up?`);
    }
    updateTask(w, v, m);
    checkDecisionGap(w, v);
  }
  updateRitual(w);
  if (w.tick % 10 === 0) shelterUrge(w);
  updateAnimals(w, m, (v, amount, cause) => damage(w, v, amount, cause));
  fireEffects(w, (v, amount) => damage(w, v, amount, "fire"));
  if (w.tick % NODE_UPDATE_EVERY === 0) {
    updateNodes(w, m * NODE_UPDATE_EVERY);
    updateFarms(w, m * NODE_UPDATE_EVERY);
    updateFire(w, m * NODE_UPDATE_EVERY);
    noticeFire(w);
  }
}

/** In a house bed, or sheltering inside a house. */
export function isIndoors(v: Villager): boolean {
  return (
    (v.asleep && v.bedId !== undefined) ||
    (v.asleep && v.task?.action.type === "sleep" && v.task.onFloor === true) ||
    ((v.task?.action.type === "shelter" || v.task?.action.type === "heal") && v.task.phase === "work")
  );
}

/** Warmth a villager is losing per game minute where they are now (0 if not losing any). */
export function coldPerMinute(w: World, v: Villager): number {
  const n = CONFIG.needs;
  if (isIndoors(v)) return 0;
  if (v.warmUntilTick !== undefined && w.tick < v.warmUntilTick) return 0;
  const weather = w.weather.current;
  const night = isNight(w);
  const base = n.coldPerMinute[weather] ?? n.coldPerMinute.clear!;
  const chill = 1 + n.windChill * w.weather.windStrength;
  if (weather === "blizzard") return base * (night ? 1 : n.blizzardDayFactor) * chill;
  if (!night && weather !== "rain" && weather !== "storm") return 0;
  if (!night && v.warmth <= n.dayWetFloor) return 0;
  return base * (night ? 1 : 0.5) * chill;
}

function updateNeeds(w: World, v: Villager, m: number) {
  const n = CONFIG.needs;
  const perDay = m / MINUTES_PER_DAY;
  const night = isNight(w);
  const weather = w.weather.current;
  const indoors = isIndoors(v);
  const cold = v.warmth < n.coldThreshold;

  // Hunger: 0 = full, 100 = starved to death.
  v.hunger = Math.min(100, v.hunger + n.hungerPerDay * perDay);
  if (v.hunger >= 100) {
    die(w, v, "starvation");
    return;
  }

  // Warmth: lose heat outside at night or in rain/storm; regain indoors or in dry daylight.
  const blessed = v.warmUntilTick !== undefined && w.tick < v.warmUntilTick;
  const chill = coldPerMinute(w, v);
  if (indoors || blessed) v.warmth = Math.min(100, v.warmth + n.warmIndoorsPerMinute * m);
  else if (chill > 0) {
    // By day, rain and storms leave you cold and wet but can't freeze you.
    const floor = night || weather === "blizzard" ? 0 : Math.min(v.warmth, n.dayWetFloor);
    v.warmth = Math.max(floor, v.warmth - chill * m);
  } else v.warmth = Math.min(100, v.warmth + n.warmDaylightPerMinute * m);
  if (v.warmth <= 0) {
    die(w, v, "cold");
    return;
  }
  if (v.warmth < n.coldThreshold) damage(w, v, n.coldDamagePerDay * perDay * (1 - v.warmth / n.coldThreshold), "cold");
  if (!v.alive) return;

  // Energy
  if (v.asleep) {
    const rate = v.bedId !== undefined ? n.sleepBedPerMinute : n.sleepOutsidePerMinute; // a house floor is warm, but no bed
    v.energy = Math.min(100, v.energy + rate * (cold ? 0.5 : 1) * m);
  } else {
    v.energy = Math.max(0, v.energy - n.energyPerMinute * m);
    if (v.energy <= 0) collapse(w, v);
  }

  // In a witch's hut: heal fast (but no rest: energy keeps falling).
  if (v.task?.action.type === "heal" && v.task.phase === "work") {
    v.health = Math.min(100, v.health + (n.witchHealPerHour / 60) * m);
  } else if (v.hunger < n.hungerHealsBelow && !cold && (v.energy > 10 || v.asleep)) {
    const rest = indoors ? n.houseHealMultiplier : 1;
    v.health = Math.min(100, v.health + n.healthRegenPerDay * rest * perDay);
  }


  // Carried meat rots after a while (meat in the granary keeps).
  if (invCount(v.inventory, "meat") > 0) {
    v.meatSince ??= w.tick;
    if (w.tick - v.meatSince > CONFIG.animals.meatSpoilDays * TICKS_PER_DAY) {
      invAdd(v.inventory, "meat", -invCount(v.inventory, "meat"));
      v.meatSince = undefined;
      remember(w, v, "The meat you were carrying has rotted; you threw it away.");
    }
  } else v.meatSince = undefined;

  // Faint with hunger: they drop what they are doing (once, until they have eaten).
  if (v.hunger < 70) v.fainted = false;
  else if (v.hunger >= n.faintHunger && !v.fainted && !v.asleep) {
    v.fainted = true;
    v.task = null;
    experience(
      w,
      v,
      `You grew faint with hunger (hunger ${Math.round(v.hunger)}) and fell to your knees, dropping what you were doing. Perhaps it was only your empty belly; perhaps it was a slight punishment from the Watcher for not eating when you needed to.`,
      "punishment",
      "target",
      { uncertain: true },
    );
  }

  // Alerts, so the brain gets a chance to react.
  // alert() works on falling "goodness" values, so hunger is passed as 100 - hunger.
  v.hungerAlert = alert(v, 100 - v.hunger, v.hungerAlert, n.hungerAlerts.map((h) => 100 - h), (x) =>
    100 - x >= 95 ? `You are starving and about to die (hunger ${100 - x}).` : `You are hungry (hunger ${100 - x}).`,
  );
  v.energyAlert = alert(v, v.energy, v.energyAlert, n.energyAlerts, (x) =>
    x <= n.exhaustedBelow ? `You are very tired and about to collapse (energy ${x}).` : `You are tired (energy ${x}).`,
  );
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
  const how =
    cause === "starvation" ? "starved to death"
    : cause === "cold" ? "froze to death"
    : cause === "fire" ? "burned to death"
    : cause === "wolf" || cause === "boar" ? `was killed by a ${cause}`
    : cause === "lightning" ? "was struck down by lightning"
    : cause === "meteor" ? "was crushed by a falling star"
    : `died (${cause})`;
  logEvent(w, "death", `${v.name} ${how}.`, { villagerId: v.id, pos: { ...v.pos } });
  for (const o of livingVillagers(w)) {
    if (dist(o.pos, v.pos) <= CONFIG.villager.viewRadius) {
      const seen = `${v.name} just died nearby: ${v.name} ${how}.`;
      remember(w, o, seen);
      trigger(o, seen);
    } else {
      remember(w, o, `News: ${v.name} ${how}.`);
      if (!o.asleep) trigger(o, `News: ${v.name} ${how}.`);
    }
  }
  // What they carried falls to the ground and is lost (for now).
  for (const k of Object.keys(v.inventory)) invAdd(v.inventory, k as never, -(v.inventory as Record<string, number>)[k]!);
}

/** Villagers who see a fire start thinking about it (at most every 30 s each). */
function noticeFire(w: World) {
  if (!w.burning.length) return;
  for (const v of livingVillagers(w)) {
    if (v.asleep) continue;
    const f = fireNear(w, v.pos, CONFIG.villager.viewRadius);
    if (!f.count || !f.at) continue;
    if (w.tick - (v.fireTick ?? -1e9) < realSecondsToTicks(30)) continue;
    v.fireTick = w.tick;
    trigger(v, `FIRE: ${f.count} tiles burning (${f.what.join(", ")}), nearest ${Math.round(f.nearest)} tiles ${compass(v.pos, f.at)} of you.`);
  }
}

function checkDecisionGap(w: World, v: Villager) {
  if (v.wantsDecision || v.asleep) return;
  // Waiting at the shrine for a partner: let them wait (they give up by themselves after a while).
  if (v.task?.action.type === "attend_ritual" && v.task.arrivedTick !== undefined) return;
  const gap = realSecondsToTicks(CONFIG.villager.maxDecisionGapSeconds);
  if (w.tick - v.lastDecisionTick >= gap) {
    trigger(v, v.task ? `You have been busy (${v.task.label}) for a while. Carry on, or change plans?` : "You are idle.");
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
    } else if (terrainAt(w, x, y) === "ash") {
      w.terrain[i] = 0; // grass again
    }
  }
}

function updateFarms(w: World, minutes: number) {
  const weatherRate = { clear: 1, rain: 1.5, storm: 1.2, blizzard: 0, drought: 0.3 }[w.weather.current];
  for (const b of w.buildings.values()) {
    if (b.type !== "farm" || !b.complete || b.crop?.stage !== "growing") continue;
    const p = b.crop.progress + (minutes / (CONFIG.work.farmGrowDays * MINUTES_PER_DAY)) * weatherRate;
    if (p >= 1) {
      b.crop = { stage: "ripe" };
      invAdd(b.stock, "grain", CONFIG.work.farmYield);
    } else b.crop = { stage: "growing", progress: p };
  }
}

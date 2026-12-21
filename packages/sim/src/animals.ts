import type { Animal, AnimalKind, Vec } from "@avg/shared";
import { CONFIG, gameMinutesToTicks } from "./config.ts";
import { findPath } from "./path.ts";
import {
  compass,
  dayNumber,
  dist,
  featureAt,
  inBounds,
  isNight,
  livingVillagers,
  logEvent,
  passable,
  animalPassable,
  remember,
  tileOf,
  trigger,
  invAdd,
  invTotal,
  type Villager,
  type World,
} from "./world.ts";

const A = CONFIG.animals;
export const PREDATORS: readonly AnimalKind[] = ["wolf", "boar"];
export const isPredator = (a: Animal) => PREDATORS.includes(a.kind);

type Hurt = (v: Villager, amount: number, cause: string) => void;

// ---------- Spawning ----------

function newAnimal(w: World, kind: AnimalKind, p: Vec): Animal {
  const a: Animal = {
    id: w.nextId++,
    kind,
    pos: { x: p.x + 0.5, y: p.y + 0.5 },
    health: A.health[kind] ?? 20,
    state: "wander",
    repathTick: 0,
  };
  w.animals.push(a);
  return a;
}

/** A random walkable tile far from the village and from every villager. */
function wildSpot(w: World): Vec | undefined {
  for (let k = 0; k < 60; k++) {
    const x = w.rng.int(2, w.width - 2), y = w.rng.int(2, w.height - 2);
    if (!passable(w, x, y)) continue;
    if (dist({ x, y }, w.center) < A.spawnClear) continue;
    if (livingVillagers(w).some((v) => dist(v.pos, { x, y }) < 20)) continue;
    return { x, y };
  }
  return undefined;
}

/**
 * Where a wolf pack comes in at night: a walkable spot in a forest (several trees around it),
 * outside the village and away from everyone, more likely the closer it is to the village:
 * the nearest forest is about 90% more likely than the farthest (wolfForestNearBias).
 */
function forestSpot(w: World): Vec | undefined {
  const far = Math.hypot(Math.max(w.center.x, w.width - w.center.x), Math.max(w.center.y, w.height - w.center.y));
  const near = A.spawnClear;
  const living = livingVillagers(w);
  for (let k = 0; k < 2000; k++) {
    const x = w.rng.int(2, w.width - 2), y = w.rng.int(2, w.height - 2);
    const d = dist({ x, y }, w.center);
    if (d < near || !passable(w, x, y)) continue;
    let trees = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (featureAt(w, x + dx, y + dy) === "tree") trees++;
    if (trees < 3) continue;
    if (living.some((v) => dist(v.pos, { x, y }) < A.wolfSpawnAwayFromPeople)) continue;
    const weight = 1 + A.wolfForestNearBias * (1 - Math.min(1, (d - near) / (far - near)));
    if (w.rng.next() * (1 + A.wolfForestNearBias) > weight) continue;
    return { x, y };
  }
  return undefined;
}

/** A nearby walkable forest tile beyond everyone's sight, to retreat into. */
function nearestCover(w: World, a: Animal): Vec | undefined {
  const living = livingVillagers(w);
  const far = CONFIG.villager.viewRadius + 4;
  let best: Vec | undefined, bd = Infinity;
  for (let k = 0; k < 600; k++) {
    const x = Math.floor(a.pos.x) + w.rng.int(-30, 31), y = Math.floor(a.pos.y) + w.rng.int(-30, 31);
    if (!passable(w, x, y)) continue;
    if (living.some((v) => dist(v.pos, { x, y }) < far)) continue;
    let trees = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (featureAt(w, x + dx, y + dy) === "tree") trees++;
    if (trees < 2) continue;
    const d = dist(a.pos, { x, y });
    if (d < bd) (bd = d), (best = { x, y });
  }
  return best;
}

function edgeSpot(w: World): Vec | undefined {
  for (let k = 0; k < 60; k++) {
    const side = w.rng.int(0, 4);
    const t = w.rng.int(1, (side < 2 ? w.width : w.height) - 1);
    const p = side === 0 ? { x: t, y: 1 } : side === 1 ? { x: t, y: w.height - 2 } : side === 2 ? { x: 1, y: t } : { x: w.width - 2, y: t };
    if (passable(w, p.x, p.y)) return p;
  }
  return undefined;
}

/** Fill the wild population at world creation. */
export function spawnWildlife(w: World) {
  for (const [kind, n] of Object.entries(A.population)) {
    for (let i = 0; i < n; i++) {
      const p = wildSpot(w);
      if (p) newAnimal(w, kind as AnimalKind, p);
    }
  }
}

function topUp(w: World) {
  for (const [kind, n] of Object.entries(A.population)) {
    if (w.animals.filter((a) => a.kind === kind).length >= n) continue;
    const p = wildSpot(w);
    if (p) newAnimal(w, kind as AnimalKind, p);
    return; // one per check
  }
}

function wolfNight(w: World) {
  const day = dayNumber(w);
  // Consider once per night, at nightfall (night starts before midnight, so day is the evening's day).
  if (!isNight(w) || w.wolfNight === day) return;
  w.wolfNight = day;
  if (day < 1 || !w.rng.chance(A.wolfNightChance)) return;
  const p = forestSpot(w) ?? edgeSpot(w);
  if (!p) return;
  const n = w.rng.int(A.packSize[0]!, A.packSize[1]! + 1);
  for (let i = 0; i < n; i++) newAnimal(w, "wolf", p).state = "wander";
}

// ---------- Movement ----------

/** Step towards a point, sliding around obstacles. Returns true if it moved. */
function stepToward(w: World, a: Animal, to: Vec, budget: number): boolean {
  const dx = to.x - a.pos.x, dy = to.y - a.pos.y;
  const d = Math.hypot(dx, dy);
  if (d < 0.05) return false;
  const base = Math.atan2(dy, dx);
  const step = Math.min(budget, d);
  for (const off of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8]) {
    const ang = base + off;
    const nx = a.pos.x + Math.cos(ang) * step, ny = a.pos.y + Math.sin(ang) * step;
    if (!animalPassable(w, a.kind, Math.floor(nx), Math.floor(ny))) continue;
    a.facing = Math.cos(ang) >= 0 ? 1 : -1;
    a.pos.x = nx;
    a.pos.y = ny;
    return true;
  }
  return false;
}

/** Follow a path (re-planned every 2 s) towards a moving point. */
function chase(w: World, a: Animal, to: Vec, budget: number) {
  if (w.tick - a.repathTick > 20) {
    a.repathTick = w.tick;
    const t = tileOf(to);
    // Far goals (like the map edge) may be out of search range: then just head straight for them.
    a.path = findPath(w, tileOf(a.pos), (x, y) => Math.max(Math.abs(x - t.x), Math.abs(y - t.y)) <= 1, { toward: t, maxNodes: 1500, passable: (w, x, y) => animalPassable(w, a.kind, x, y) }) ?? undefined;
  }
  const next = a.path?.[0];
  if (!next || dist(a.pos, to) < 1.5) {
    stepToward(w, a, to, budget);
    return;
  }
  const c = { x: next.x + 0.5, y: next.y + 0.5 };
  if (dist(a.pos, c) <= budget) {
    a.path!.shift();
  }
  if (!stepToward(w, a, c, budget)) a.path = undefined; // re-plans within 2 s
}

function wander(w: World, a: Animal, budget: number) {
  if (!a.goal || dist(a.pos, a.goal) < 0.5 || w.rng.chance(0.005)) {
    // Wolves drift towards the village while hunting for prey.
    const pull = a.kind === "wolf" ? 0.35 : 0;
    const gx = a.pos.x + (w.center.x - a.pos.x) * pull * w.rng.next() + w.rng.int(-6, 7);
    const gy = a.pos.y + (w.center.y - a.pos.y) * pull * w.rng.next() + w.rng.int(-6, 7);
    a.goal = { x: Math.max(1, Math.min(w.width - 2, gx)), y: Math.max(1, Math.min(w.height - 2, gy)) };
  }
  if (!stepToward(w, a, a.goal, budget * A.wanderSpeedFactor)) a.goal = undefined;
}

function fleeFrom(w: World, a: Animal, from: Vec, budget: number) {
  const dx = a.pos.x - from.x, dy = a.pos.y - from.y;
  const d = Math.hypot(dx, dy) || 1;
  stepToward(w, a, { x: a.pos.x + (dx / d) * 3, y: a.pos.y + (dy / d) * 3 }, budget);
}

// ---------- Behaviour ----------

const sleepingIndoors = (v: Villager) => v.asleep && v.bedId !== undefined;

/** Nobody else awake nearby: easy prey for wolves. */
function alone(w: World, v: Villager): boolean {
  return !livingVillagers(w).some((o) => o.id !== v.id && !o.asleep && dist(o.pos, v.pos) <= A.aloneRadius);
}

function nearestVillager(w: World, a: Animal, radius: number, ok: (v: Villager) => boolean): Villager | undefined {
  let best: Villager | undefined, bd = radius;
  for (const v of livingVillagers(w)) {
    if (sleepingIndoors(v) || !ok(v)) continue;
    const d = dist(v.pos, a.pos);
    if (d <= bd) {
      bd = d;
      best = v;
    }
  }
  return best;
}

const nameOf = (k: AnimalKind) => (k === "wolf" ? "wolf" : k);

/** Advance every animal by `minutes`. */
export function updateAnimals(w: World, minutes: number, hurt: Hurt) {
  if (w.tick % gameMinutesToTicks(60) === 0) topUp(w);
  wolfNight(w);
  const night = isNight(w);
  for (const a of w.animals) {
    const speed = (A.speed[a.kind] ?? 0.3) * minutes;
    const target = a.targetId !== undefined ? w.villagers.find((v) => v.id === a.targetId && v.alive) : undefined;
    const hurtBadly = a.health < (A.health[a.kind] ?? 1) * 0.4;

    if (a.kind === "deer" || a.kind === "rabbit") {
      const threat = target && dist(target.pos, a.pos) < A.fleeRadius * 2 ? target : nearestVillager(w, a, A.fleeRadius, (v) => !v.asleep);
      if (threat) {
        a.state = "flee";
        a.targetId = threat.id;
        fleeFrom(w, a, threat.pos, speed);
      } else {
        a.state = "wander";
        a.targetId = undefined;
        wander(w, a, speed);
      }
      continue;
    }

    // Wolves leave at dawn, and any predator leaves when badly hurt.
    if (a.state === "leave" || (a.kind === "wolf" && !night) || hurtBadly) {
      if (a.state !== "leave") {
        a.state = "leave";
        a.targetId = undefined;
        a.leftTick = w.tick;
        // Back into the nearest forest out of sight (the map edge may be out of reach).
        a.goal = nearestCover(w, a) ?? edgeSpot(w) ?? { x: 1, y: 1 };
        a.path = undefined;
      }
      chase(w, a, a.goal!, speed);
      continue;
    }

    let prey = target;
    if (a.kind === "boar") {
      // Boars charge anyone who comes too close, and give up once they're away.
      if (prey && dist(prey.pos, a.pos) > 7) prey = undefined;
      prey ??= nearestVillager(w, a, A.boarRadius, () => true);
    } else {
      // Wolves pick off villagers who are alone and outside (asleep on the ground counts),
      // and back off when their prey reaches other people (unless it fought them).
      if (prey && (dist(prey.pos, a.pos) > A.wolfSight * 1.3 || (!alone(w, prey) && !a.provoked))) prey = undefined;
      prey ??= nearestVillager(w, a, A.wolfSight, (v) => alone(w, v));
    }
    if (!prey) {
      a.state = "wander";
      a.targetId = undefined;
      wander(w, a, speed);
      continue;
    }
    if (a.state !== "hunt" || a.targetId !== prey.id) announceHunt(w, a, prey);
    a.state = "hunt";
    a.targetId = prey.id;
    if (dist(a.pos, prey.pos) > 0.9) {
      chase(w, a, prey.pos, speed);
      continue;
    }
    attack(w, a, prey, minutes, hurt);
  }
  // Leaving animals slip away into the forest once nobody can see them (or at the edge).
  const unseen = (a: Animal) => !livingVillagers(w).some((v) => dist(v.pos, a.pos) <= CONFIG.villager.viewRadius + 3);
  // Stuck leaving for hours (cornered by trees or water): give up and slip away anyway.
  const stuck = (a: Animal) => w.tick - (a.leftTick ?? w.tick) > gameMinutesToTicks(A.leaveGiveUpMinutes);
  w.animals = w.animals.filter(
    (a) => !(a.state === "leave" && (unseen(a) || stuck(a) || a.pos.x < 2 || a.pos.y < 2 || a.pos.x > w.width - 2 || a.pos.y > w.height - 2)),
  );
}

function announceHunt(w: World, a: Animal, prey: Villager) {
  for (const v of livingVillagers(w)) {
    if (sleepingIndoors(v) || (v.asleep && v.id !== prey.id)) continue;
    const d = dist(v.pos, a.pos);
    if (d > CONFIG.villager.viewRadius) continue;
    if (w.tick - (v.dangerTick ?? -1e9) < 50) continue;
    v.dangerTick = w.tick;
    const where = `${Math.round(d)} tiles ${compass(v.pos, a.pos)}`;
    if (v.id === prey.id) trigger(v, `A ${nameOf(a.kind)} is coming for you (${where})!`);
    else trigger(v, `A ${nameOf(a.kind)} is going after ${prey.name} (${where} of you).`);
  }
}

function attack(w: World, a: Animal, v: Villager, minutes: number, hurt: Hurt) {
  a.lastAttackTick = w.tick;
  // One event per villager per attack, however many animals join in.
  const first = w.tick - (v.attackedTick ?? -1e9) > 30;
  v.attackedTick = w.tick;
  if (v.asleep) {
    // The pain jolts you awake, even if you were exhausted: enough to fight or run.
    v.energy = Math.max(v.energy, 20);
    v.asleep = false;
    if (v.bedId !== undefined) {
      const b = w.buildings.get(v.bedId);
      if (b) b.sleepers = b.sleepers.filter((id) => id !== v.id);
      v.bedId = undefined;
    }
    if (v.task?.action.type === "sleep") v.task = null;
    remember(w, v, `You woke to a ${nameOf(a.kind)} biting you!`);
  }
  if (first) {
    logEvent(w, "danger", `A ${nameOf(a.kind)} is attacking ${v.name}!`, { villagerId: v.id, pos: { ...v.pos } });
    remember(w, v, `A ${nameOf(a.kind)} attacked you.`);
  }
  if (w.tick - (v.dangerTick ?? -1e9) > 25) {
    v.dangerTick = w.tick;
    trigger(v, `A ${nameOf(a.kind)} IS ATTACKING YOU (health ${Math.round(v.health)})!`);
    for (const o of livingVillagers(w)) {
      if (o.id === v.id || o.asleep || dist(o.pos, v.pos) > CONFIG.villager.viewRadius) continue;
      trigger(o, `A ${nameOf(a.kind)} is attacking ${v.name} ${Math.round(dist(o.pos, v.pos))} tiles ${compass(o.pos, v.pos)} of you!`);
    }
  }
  hurt(v, (A.attack[a.kind] ?? 0.5) * minutes, a.kind);
}

/** A villager (or the Watcher, with no villager) hurts an animal. Returns true if it died. */
export function hurtAnimal(w: World, a: Animal, amount: number, by?: Villager): boolean {
  a.health -= amount;
  if (by) {
    a.targetId = by.id;
    a.provoked = true;
    if (isPredator(a) && a.health >= (A.health[a.kind] ?? 1) * 0.4) a.state = "hunt";
  }
  if (a.health > 0) return false;
  w.animals = w.animals.filter((x) => x.id !== a.id);
  if (by) {
    const meat = A.meat[a.kind] ?? 1;
    const room = CONFIG.villager.carryCapacity - invTotal(by.inventory);
    const got = Math.min(meat, room);
    if (got > 0) {
      invAdd(by.inventory, "meat", got);
      by.meatSince ??= w.tick;
    }
    logEvent(w, "info", `${by.name} killed a ${nameOf(a.kind)}.`, { villagerId: by.id, pos: { ...a.pos } });
    for (const o of livingVillagers(w)) {
      if (o.id !== by.id && !o.asleep && dist(o.pos, a.pos) <= CONFIG.villager.viewRadius) remember(w, o, `${by.name} killed a ${nameOf(a.kind)}.`);
    }
    remember(
      w,
      by,
      `You killed the ${nameOf(a.kind)}${got > 0 ? ` and took ${got} meat${got < meat ? ` (left ${meat - got}; your hands were full)` : ""}` : "; your hands were too full to take any meat"}.`,
    );
  }
  return true;
}

export function animalById(w: World, id: number | undefined): Animal | undefined {
  return id === undefined ? undefined : w.animals.find((a) => a.id === id);
}

export function nearestAnimal(w: World, p: Vec, kind: AnimalKind, radius: number): Animal | undefined {
  let best: Animal | undefined, bd = radius;
  for (const a of w.animals) {
    if (a.kind !== kind || a.state === "leave") continue;
    const d = dist(a.pos, p);
    if (d <= bd) {
      bd = d;
      best = a;
    }
  }
  return best;
}

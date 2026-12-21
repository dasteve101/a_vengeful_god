import { FOOD_ITEMS, type Action, type Building, type Decision, type Item, type Vec } from "@avg/shared";
import { BUILDINGS, CONFIG, MINUTES_PER_DAY, realSecondsToTicks } from "./config.ts";
import {
  resolvePoint,
  resolveRoute,
  routeToBuilding,
  routeToSource,
  routeToVillager,
  type Route,
  type SourceKind,
} from "./targets.ts";
import { findSpot } from "./worldgen.ts";
import { animalById, hurtAnimal, isPredator, nearestAnimal } from "./animals.ts";
import { extinguish, fireNear, isBurning } from "./fire.ts";
import { findPath } from "./path.ts";
import { routeToPoint } from "./targets.ts";
import { favouriteSpeed, skill } from "./skills.ts";
import { faithOf, prayed } from "./faith.ts";
import { experience } from "./divine.ts";
import { arriveAtRitual, cannotAttend, ritualShrineFor, shrineAvailable, waitAtRitual } from "./ritual.ts";
import {
  addBuilding,
  amountAt,
  dist,
  distToBuilding,
  featureAt,
  freeBeds,
  idx,
  invAdd,
  invCount,
  invString,
  livingVillagers,
  invTotal,
  isNight,
  logEvent,
  passable,
  remember,
  setFeature,
  storeSpace,
  storesItem,
  tileOf,
  trigger,
  villagerByName,
  type Task,
  type Villager,
  type World,
} from "./world.ts";

const SOURCE_FOR: Record<string, SourceKind> = { wood: "tree", stone: "rock", berries: "bush" };
const INSTANT = new Set<Action["type"]>(["say", "remember", "name_place", "ask_for_bed"]);
const MAX_OPEN_BLUEPRINTS = 3;
const MAX_OPEN_OF_A_KIND = 2;
/** Pause after a failed action before the next decision (real seconds). */
const FAIL_PAUSE_SECONDS = 1;
/** A sleeping villager below this energy can't get up. */
const EXHAUSTED = CONFIG.needs.exhaustedBelow;

function failed(w: World, v: Villager, label: string, err: string) {
  remember(w, v, `Could not ${label}: ${err}`);
  trigger(v, `Your last action failed: ${err}`);
  v.decisionNotBefore = w.tick + realSecondsToTicks(FAIL_PAUSE_SECONDS);
}

const nice = (s: string) => s.replace(/_/g, " ");
/** Whole-word, case-insensitive mention of a name in some text. */
export function mentions(text: string, name: string): boolean {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}])${esc}($|[^\\p{L}])`, "iu").test(text);
}
const space = (v: Villager) => CONFIG.villager.carryCapacity - invTotal(v.inventory);

export function actionLabel(a: Action): string {
  switch (a.type) {
    case "move_to": return `walk to ${a.target}`;
    case "gather": return `gather ${a.resource}`;
    case "deposit": return `deposit ${a.item}`;
    case "take": return `take ${a.item}`;
    case "eat": return `eat ${a.item}`;
    case "place_blueprint": return `plan a ${nice(a.building)}`;
    case "build": return a.building && a.building !== "any" ? `build the ${nice(a.building)}` : "build";
    case "offer": return `offer ${a.item}`;
    case "give": return `give ${a.item} to ${a.villager}`;
    case "say": return "talk";
    case "name_place": return "name a place";
    case "wait": return "wait";
    case "continue": return "continue";
    case "hunt": return `hunt ${a.animal}`;
    case "flee": return "flee";
    case "douse": return "fight the fire";
    case "shelter": return "shelter in a house";
    case "heal": return "be healed at the witch hut";
    case "ask_for_bed": return `ask ${a.villager} for their bed`;
    case "give_bed": return "give up your bed";
    case "keep_bed": return "keep your bed";
    case "attend_ritual": return "attend the ritual";
    default: return a.type;
  }
}

// ---------- The ritual: which shrine ----------

/** To the open shrine where others wait, else the nearest open one. */
function routeToRitual(w: World, v: Villager): Route | undefined {
  const join = ritualShrineFor(w, v);
  return (join && routeToBuilding(w, v, (b) => b.id === join.id)) || routeToBuilding(w, v, (b) => shrineAvailable(w, b));
}

/** This shrine can't hold the ritual (used today, or the others wait elsewhere): walk to the right one. */
function moveToRitual(w: World, v: Villager, t: Task): Step {
  const r = routeToRitual(w, v);
  if (!r) return { done: "No shrine that can still hold a ritual today can be reached." };
  if (r.building?.id === t.buildingId) return "running";
  remember(w, v, `You went on to the other shrine for the ritual${ritualShrineFor(w, v) ? ", where someone is waiting" : ""}.`);
  t.path = r.path;
  t.buildingId = r.building!.id;
  t.phase = "walk";
  t.arrivedTick = undefined;
  return "running";
}

// ---------- Applying a decision ----------

/**
 * Apply a brain's decision. Instant actions (say, remember, name_place) don't interrupt
 * the current task. Returns an error message if the action could not start.
 */
export function applyDecision(w: World, v: Villager, d: Decision): string | null {
  if (!v.alive) return "dead";
  // Someone asked for this sleeper's bed: this decision is the answer.
  const req = v.bedRequest;
  if (req && d.action.type === "give_bed") return giveBed(w, v, req);
  if (d.action.type === "give_bed" || d.action.type === "keep_bed") {
    if (!req) {
      failed(w, v, actionLabel(d.action), "Nobody has asked for your bed.");
      return "Nobody has asked for your bed.";
    }
    // Refusing: sleep on.
    d = { ...d, action: { type: "continue" } };
  }
  v.bedRequest = undefined;
  const bed = v.bedId;
  const err = applyDecisionInner(w, v, d);
  if (req) {
    const o = w.villagers.find((x) => x.id === req.fromId);
    if (o?.alive) {
      const kept = v.asleep && v.bedId !== undefined && v.bedId === bed;
      remember(w, o, kept ? `${v.name} refused to give up their bed.` : `${v.name} got up: their bed is free now.`);
      trigger(o, kept ? `${v.name} refused to give you their bed.` : `${v.name} got up: their bed is free now (sleep).`);
    }
  }
  return err;
}

/** The sleeper agrees: they get up and stay in the house sheltering; the one who asked takes the bed. */
function giveBed(w: World, v: Villager, req: { fromId: number }): string | null {
  v.bedRequest = undefined;
  v.lastDecisionTick = w.tick;
  const house = v.bedId !== undefined ? w.buildings.get(v.bedId) : undefined;
  if (!v.asleep || !house) return "You are not in a bed.";
  const o = w.villagers.find((x) => x.id === req.fromId);
  const stillThere = o?.alive && o.task?.action.type === "shelter" && o.task.buildingId === house.id && o.task.phase === "work";
  if (!o || !stillThere) {
    remember(w, v, `${o?.name ?? "They"} had already gone; you kept your bed.`);
    return null;
  }
  wake(w, v);
  v.task = { ...newTask(w, { type: "shelter" }, { path: [], building: house, describe: "the house" }), phase: "work", arrivedTick: w.tick };
  o.task = { ...newTask(w, { type: "sleep" }, { path: [], building: house, describe: "the house" }), phase: "work" };
  house.sleepers.push(o.id);
  o.bedId = house.id;
  o.asleep = true;
  remember(w, v, `You gave your bed to ${o.name}; you stay up in the house, warm.`);
  remember(w, o, `${v.name} gave you their bed; you lie down in it.`);
  logEvent(w, "info", `${v.name} gave their bed to ${o.name}.`, { villagerId: v.id, pos: { ...house.pos } });
  return null;
}

function applyDecisionInner(w: World, v: Villager, d: Decision): string | null {
  v.thought = (d.thought ?? "").slice(0, 120);
  v.lastDecisionTick = w.tick;
  const a = d.action;
  // Speech that comes with the decision. Too soon after the last time: it stays unsaid.
  if (d.say?.trim() && a.type !== "say" && !v.asleep) doInstant(w, v, { type: "say", text: d.say });

  if (INSTANT.has(a.type)) {
    const err = doInstant(w, v, a);
    if (err) failed(w, v, actionLabel(a), err);
    else if (!v.task) {
      trigger(v, "You are free to act.");
    }
    return err;
  }

  if (a.type === "continue") {
    if (!v.task) trigger(v, "You have nothing to continue; choose something to do.");
    return null;
  }
  if (v.asleep && a.type !== "sleep" && v.energy < EXHAUSTED) {
    // Not a reflex: the body simply can't get up yet. No new decision is requested.
    remember(w, v, `You tried to ${actionLabel(a)} but are too exhausted to get up (energy ${Math.round(v.energy)}).`);
    return "too exhausted to get up";
  }
  if (v.asleep && a.type !== "sleep") wake(w, v);
  if (a.type === "sleep" && v.asleep) return null; // already sleeping
  v.task = null;
  const t = startTask(w, v, a);
  if (typeof t === "string") {
    failed(w, v, actionLabel(a), t);
    return t;
  }
  v.task = t;
  return null;
}

/** How many others are sheltering inside this house. */
function shelterersIn(w: World, b: Building, v: Villager): number {
  return w.villagers.filter((o) => o.alive && o.id !== v.id && o.task?.action.type === "shelter" && o.task.buildingId === b.id && o.task.phase === "work").length;
}

/** Who else is inside (being healed in) this witch hut, if anyone. */
function witchHutTaken(w: World, b: Building, v: Villager): Villager | undefined {
  return w.villagers.find((o) => o.alive && o.id !== v.id && o.task?.action.type === "heal" && o.task.buildingId === b.id && o.task.phase === "work");
}

function newTask(w: World, a: Action, route?: Route): Task {
  return {
    action: a,
    label: actionLabel(a),
    path: route?.path ?? [],
    targetTile: route?.targetTile,
    buildingId: route?.building?.id,
    villagerId: route?.villager?.id,
    progress: 0,
    count: 0,
    // Always start in "walk": an empty path arrives on the first update, so arrival
    // effects (lying down in a bed, depositing at a store) happen even with no steps.
    phase: "walk",
    startedTick: w.tick,
    repathTick: w.tick,
  };
}

const storeFor = (item: Item, needSpace: boolean) => (b: Building) =>
  storesItem(b, item) && (needSpace ? storeSpace(b) > 0 : invCount(b.stock, item) > 0);

function routeToStore(w: World, v: Villager, item: Item, needSpace: boolean, spec?: string): Route | string {
  if (spec) {
    const r = resolveRoute(w, v, spec);
    if (typeof r === "string") return r;
    if (!r.building || !storesItem(r.building, item)) return `${r.describe} does not store ${item}.`;
    return r;
  }
  return (
    routeToBuilding(w, v, storeFor(item, needSpace)) ??
    (needSpace
      ? `Every store for ${item} is full (or unreachable). Use it to build, give it away, or place a new ${item === "wood" ? "log_pile" : item === "stone" ? "stone_pile" : "granary"} blueprint.`
      : `No store has any ${item}.`)
  );
}

function startTask(w: World, v: Villager, a: Action): Task | string {
  switch (a.type) {
    case "move_to": {
      const r = resolveRoute(w, v, a.target);
      return typeof r === "string" ? r : newTask(w, a, r);
    }
    case "gather": {
      const kind = SOURCE_FOR[a.resource];
      if (!kind) return `You can't gather ${a.resource}. Gatherable: wood, stone, berries.`;
      if (space(v) <= 0) return `Your hands are full (${invString(v.inventory)}). Deposit something first.`;
      const r = routeToSource(w, v, kind);
      return r ? newTask(w, a, r) : `No reachable ${kind} with ${a.resource} left.`;
    }
    case "deposit": {
      if (invCount(v.inventory, a.item) <= 0) return `You aren't carrying any ${a.item}.`;
      const r = routeToStore(w, v, a.item, true, a.store);
      return typeof r === "string" ? r : newTask(w, a, r);
    }
    case "take": {
      if (space(v) <= 0) return "Your hands are full.";
      const r = routeToStore(w, v, a.item, false, a.store);
      return typeof r === "string" ? r : newTask(w, a, r);
    }
    case "eat": {
      if (!(FOOD_ITEMS as readonly string[]).includes(a.item)) return `${a.item} is not food.`;
      if (invCount(v.inventory, a.item) > 0) return newTask(w, a);
      // Walk to a store that has it and eat there.
      const r = routeToBuilding(w, v, storeFor(a.item, false));
      return r ? newTask(w, a, r) : `You carry no ${a.item} and no store has any.`;
    }
    case "sleep": {
      const r = routeToBuilding(w, v, (b) => b.type === "house" && freeBeds(b) > 0, 4000);
      return newTask(w, a, r);
    }
    case "plant":
    case "harvest": {
      const want = a.type === "plant" ? "empty" : "ripe";
      const ok = (b: Building) => b.type === "farm" && b.complete && b.crop?.stage === want;
      let r: Route | string | undefined;
      if (a.farm) {
        r = resolveRoute(w, v, a.farm);
        if (typeof r !== "string" && !(r.building && ok(r.building))) r = `That is not a farm ready to ${a.type}.`;
      } else {
        const farms = [...w.buildings.values()].filter((b) => b.type === "farm");
        const done = farms.filter((b) => b.complete);
        r =
          routeToBuilding(w, v, ok) ??
          (!farms.length ? "There are no farms yet: place a farm blueprint (place_blueprint farm), then build it."
          : !done.length ? 'The farm is not built yet: build it first (build {"building":"farm"}).'
          : a.type === "plant" ? `No farm is empty and ready to plant (${done.map((b) => b.crop?.stage === "growing" ? "growing" : b.crop?.stage).join(", ")}).`
          : `No farm is ripe yet (${done.map((b) => b.crop?.stage === "growing" ? `growing ${Math.round((b.crop.progress ?? 0) * 100)}%` : b.crop?.stage).join(", ")}).`);
      }
      return typeof r === "string" ? r : newTask(w, a, r);
    }
    case "place_blueprint":
      return placeBlueprint(w, v, a.building, a.target);
    case "build": {
      const ok = (b: Building) => !b.complete;
      let r: Route | string | undefined;
      if (a.blueprint) {
        r = resolveRoute(w, v, a.blueprint);
        if (typeof r !== "string" && !(r.building && ok(r.building))) r = "That is not an unfinished building.";
      } else {
        const kind = a.building && a.building !== "any" ? a.building : undefined;
        const want = (b: Building) => ok(b) && (!kind || b.type === kind);
        // The one nearest to finished first, so nothing is left almost done.
        const best = [...w.buildings.values()].filter(want).sort((x, y) => remainingWork(x) - remainingWork(y))[0];
        r =
          (best && routeToBuilding(w, v, (b) => b.id === best.id)) ??
          routeToBuilding(w, v, want) ??
          (kind ? `There is no unfinished ${nice(kind)}. Place a blueprint first.` : "There are no unfinished buildings. Place a blueprint first.");
      }
      if (typeof r === "string") return r;
      const t = newTask(w, a, r);
      t.siteId = r.building!.id;
      return t;
    }
    case "pray": {
      const r = routeToBuilding(w, v, (b) => (b.type === "shrine" || b.type === "temple") && b.complete);
      return r ? newTask(w, a, r) : "There is no shrine to pray at.";
    }
    case "shelter": {
      const houses = [...w.buildings.values()].filter((b) => b.type === "house" && b.complete);
      if (!houses.length) return "There is no house to shelter in.";
      const r = routeToBuilding(w, v, (b) => b.type === "house" && b.complete && shelterersIn(w, b, v) < CONFIG.needs.shelterPerHouse);
      return r ? newTask(w, a, r) : `Every house is full (${CONFIG.needs.shelterPerHouse} can shelter in each). Sleep in a free bed, or build another house.`;
    }
    case "heal": {
      if (v.health >= 100) return "You are not hurt.";
      const huts = [...w.buildings.values()].filter((b) => b.type === "witch_hut" && b.complete);
      if (!huts.length) return "There is no witch hut. One can be built (place_blueprint witch_hut).";
      const r = routeToBuilding(w, v, (b) => b.type === "witch_hut" && b.complete && !witchHutTaken(w, b, v));
      return r ? newTask(w, a, r) : "Someone is already being healed in the witch hut; only one person fits. Try again later.";
    }
    case "offer": {
      if (invCount(v.inventory, a.item) <= 0) return `You aren't carrying any ${a.item} to offer.`;
      const r = routeToBuilding(w, v, (b) => (b.type === "shrine" || b.type === "temple") && b.complete);
      return r ? newTask(w, a, r) : "There is no shrine.";
    }
    case "attend_ritual": {
      if (v.task?.action.type === "attend_ritual") return "You are already going to the ritual.";
      const why = cannotAttend(w);
      if (why) return why;
      const r = routeToRitual(w, v);
      return r ? newTask(w, a, r) : "No shrine that can still hold a ritual today can be reached.";
    }
    case "give": {
      const o = villagerByName(w, a.villager);
      if (!o) return `No living villager named "${a.villager}".`;
      if (o.id === v.id) return "You can't give to yourself.";
      if (invCount(v.inventory, a.item) <= 0) return `You aren't carrying any ${a.item}.`;
      const r = routeToVillager(w, v, o);
      return r ? newTask(w, a, r) : `Cannot reach ${o.name}.`;
    }
    case "hunt": {
      const an = nearestAnimal(w, v.pos, a.animal, HUNT_RANGE);
      if (!an) return `There is no ${a.animal} within ${HUNT_RANGE} tiles.`;
      const r = routeToPoint(w, v, tileOf(an.pos), 1);
      if (!r) return `You can't reach the ${a.animal}.`;
      const t = newTask(w, a, r);
      t.animalId = an.id;
      t.phase = "walk";
      return t;
    }
    case "flee": {
      const away = dangerDirection(w, v);
      if (!away) return "There is no danger near you to flee from.";
      const r = fleeRoute(w, v, away);
      return r ? newTask(w, a, r) : "There is nowhere to run.";
    }
    case "douse": {
      if (fireNear(w, v.pos, DOUSE_RANGE).count === 0) return `There is no fire within ${DOUSE_RANGE} tiles.`;
      const r = routeToWater(w, v);
      if (!r) return "There is no water (lake or well) you can reach.";
      const t = newTask(w, a, r);
      t.stage = "fetch";
      return t;
    }
    case "wait": {
      const t = newTask(w, a);
      t.untilTick = w.tick + realSecondsToTicks(Math.max(1, Math.min(30, a.seconds || 5)));
      return t;
    }
    default:
      return `Unknown action.`;
  }
}

/** Rough work still to do on a site: building time plus fetching what it still needs. */
function remainingWork(b: Building): number {
  return b.workLeft + invTotal(b.needs) * 3;
}

function placeBlueprint(w: World, v: Villager, type: Building["type"], target: string): Task | string {
  if (!BUILDINGS[type]) return `Unknown building "${type}".`;
  const open = [...w.buildings.values()].filter((b) => !b.complete).length;
  if (open >= MAX_OPEN_BLUEPRINTS) return `There are already ${open} unfinished buildings. Finish one first.`;
  const same = [...w.buildings.values()].filter((b) => !b.complete && b.type === type).length;
  if (same >= MAX_OPEN_OF_A_KIND) return `There are already ${same} unfinished ${nice(type)}s. Finish one, or plan something else the village needs.`;
  if (type === "shrine" || type === "temple") {
    const shrines = [...w.buildings.values()].filter((b) => b.type === "shrine" || b.type === "temple").length;
    const pop = livingVillagers(w).length;
    const max = Math.max(CONFIG.ritual.minShrineCap, Math.ceil(pop / CONFIG.ritual.peoplePerShrine));
    if (shrines >= max)
      return `The village already has ${shrines} shrines (built or planned) for ${pop} people; that is plenty. Each holds one ritual a day. Build what else the village needs (food, houses, stores).`;
  }
  const p = resolvePoint(w, v, target || "here");
  if (typeof p === "string") return p;
  const spot = findSpot(w, type, p, 10);
  if (!spot) return `No free space for a ${nice(type)} near there.`;
  const b = addBuilding(w, type, spot.x, spot.y, false);
  const msg = `Planned a ${nice(type)} at (${spot.x},${spot.y}); it needs ${invString(b.needs)}.`;
  logEvent(w, "info", `${v.name} planned a ${nice(type)}.`, { pos: spot, villagerId: v.id });
  const t = newTask(w, { type: "place_blueprint", building: type, target });
  t.untilTick = w.tick; // completes on the next update
  t.count = b.id;
  remember(w, v, msg);
  return t;
}

// ---------- Instant actions ----------

function doInstant(w: World, v: Villager, a: Action): string | null {
  switch (a.type) {
    case "say": {
      const cd = realSecondsToTicks(CONFIG.villager.sayCooldownSeconds) - (w.tick - v.lastSayTick);
      if (cd > 0) return `You must wait ${Math.ceil(cd / 10)}s before speaking again.`;
      const text = a.text.replace(/\s+/g, " ").trim().slice(0, CONFIG.villager.sayMaxChars);
      if (!text) return "You said nothing.";
      v.lastSayTick = w.tick;
      remember(w, v, `You said: "${text}"`);
      logEvent(w, "speech", text, { villagerId: v.id, pos: { ...v.pos } });
      const hearers = w.villagers.filter(
        (o) => o.alive && o.id !== v.id && !o.asleep && dist(o.pos, v.pos) <= CONFIG.villager.hearingRadius,
      );
      // If the speaker names people, only they are prompted to respond; others just overhear.
      const named = hearers.filter((o) => mentions(text, o.name));
      for (const o of hearers) {
        const addressed = named.length === 0 || named.includes(o);
        remember(w, o, `${v.name} said${addressed && named.length ? " to you" : ""}: "${text}"`);
        if (addressed) trigger(o, `${v.name} said${named.length ? " to you" : ""}: "${text}"`);
        for (const p of w.places) if (mentions(text, p.name)) o.knownPlaces.add(p.name);
      }
      return null;
    }
    case "ask_for_bed": {
      const o = villagerByName(w, a.villager);
      if (!o) return `No living villager named "${a.villager}".`;
      if (o.id === v.id) return "That is you.";
      const house = v.task?.action.type === "shelter" && v.task.phase === "work" && v.task.buildingId !== undefined ? w.buildings.get(v.task.buildingId) : undefined;
      if (!house) return "You can only ask for a bed from inside its house: shelter there first.";
      if (freeBeds(house) > 0) return "A bed in this house is free: just sleep.";
      if (!(o.asleep && o.bedId === house.id)) return `${o.name} is not asleep in a bed in this house.`;
      if (o.energy < EXHAUSTED) return `${o.name} is too deeply asleep to wake.`;
      if (o.bedRequest && w.tick - o.bedRequest.tick < 300) return `${o.name} has already been asked.`;
      o.bedRequest = { fromId: v.id, tick: w.tick };
      remember(w, v, `You woke ${o.name} and asked for their bed.`);
      trigger(
        o,
        `${v.name}, sheltering here in the house, wakes you and asks for your bed. ${v.name}: energy ${Math.round(v.energy)}, warmth ${Math.round(v.warmth)}, health ${Math.round(v.health)}. ` +
          `You need sleep too (your energy ${Math.round(o.energy)}): giving it up means no more rest tonight, and you will be ${o.energy < 40 ? "exhausted" : "tired"} tomorrow. ` +
          "Most people keep their own bed unless the other is in real danger (freezing, badly hurt, or near collapse) and they themselves can spare the rest. " +
          "Refuse and sleep on (keep_bed), or give it up (give_bed: you get up and stay in the house, warm but awake). Decide as the person you are.",
      );
      return null;
    }
    case "remember": {
      const text = a.text.trim().slice(0, CONFIG.villager.rememberMaxChars);
      if (!text) return "Nothing to remember.";
      v.notes.push(text);
      // Over the limit they are asked to choose one to forget; only if they don't does the oldest go.
      if (v.notes.length > CONFIG.villager.maxNotes + CONFIG.villager.forgetGrace) v.notes.shift();
      return null;
    }
    case "name_place": {
      const name = a.name.replace(/[^\p{L}\p{N}' -]/gu, "").trim().slice(0, 30);
      if (name.length < 2) return "That name is too short.";
      if (w.places.some((p) => p.name.toLowerCase() === name.toLowerCase())) return `"${name}" already names a place.`;
      const pos = tileOf(v.pos);
      w.places.push({ name, pos, namedBy: v.name });
      v.knownPlaces.add(name);
      remember(w, v, `You named this place "${name}".`);
      logEvent(w, "info", `${v.name} named a place "${name}".`, { pos, villagerId: v.id });
      for (const o of w.villagers) {
        if (o.alive && o.id !== v.id && !o.asleep && dist(o.pos, v.pos) <= CONFIG.villager.hearingRadius) {
          o.knownPlaces.add(name);
          remember(w, o, `${v.name} named this place "${name}".`);
        }
      }
      return null;
    }
    default:
      return "not an instant action";
  }
}

// ---------- Running tasks ----------

type Step = "running" | { done: string } | { fail: string };

export function updateTask(w: World, v: Villager, minutes: number) {
  const t = v.task;
  if (!t) return;
  let res: Step;
  if (t.phase === "walk") {
    res = walk(w, v, t, minutes);
    if (res === "running" && t.path.length === 0) t.phase = "work";
    if (res !== "running") return finish(w, v, res);
    if (t.phase === "walk") return;
    res = arrive(w, v, t);
    if (res !== "running") return finish(w, v, res);
    return;
  }
  res = work(w, v, t, minutes);
  if (res !== "running") finish(w, v, res);
}

function finish(w: World, v: Villager, r: { done: string } | { fail: string }) {
  const t = v.task;
  v.task = null;
  if ("done" in r) {
    remember(w, v, r.done);
    trigger(v, `Finished: ${r.done}`);
  } else failed(w, v, t ? t.label : "act", r.fail);
}

function walk(w: World, v: Villager, t: Task, minutes: number): Step {
  // Follow a moving villager: re-path every 2 real seconds.
  if (t.villagerId !== undefined && w.tick - t.repathTick > 20) {
    t.repathTick = w.tick;
    const o = w.villagers.find((x) => x.id === t.villagerId);
    if (!o || !o.alive) return { fail: "they are gone." };
    const r = routeToVillager(w, v, o);
    if (!r) return { fail: `cannot reach ${o.name}.` };
    t.path = r.path;
  }
  if (t.animalId !== undefined && w.tick - t.repathTick > 15) {
    t.repathTick = w.tick;
    const an = animalById(w, t.animalId);
    if (!an) return { done: t.action.type === "hunt" ? `The ${t.action.animal} is gone.` : "It is gone." };
    if (w.tick - t.startedTick > HUNT_GIVE_UP_TICKS) return { done: `You gave up chasing the ${an.kind}.` };
    const r = routeToPoint(w, v, tileOf(an.pos), 1);
    if (!r) return { fail: `the ${an.kind} got away.` };
    t.path = r.path;
  }
  let budget = CONFIG.villager.speed * skill(v, "walking") * minutes;
  while (budget > 0 && t.path.length > 0) {
    const next = t.path[0]!;
    if (!passable(w, next.x, next.y)) return { fail: "the way is blocked." };
    const tx = next.x + 0.5, ty = next.y + 0.5;
    const dx = tx - v.pos.x, dy = ty - v.pos.y;
    const d = Math.hypot(dx, dy);
    if (d <= budget) {
      v.pos.x = tx;
      v.pos.y = ty;
      budget -= d;
      t.path.shift();
    } else {
      v.pos.x += (dx / d) * budget;
      v.pos.y += (dy / d) * budget;
      budget = 0;
    }
  }
  return "running";
}

/** Called once when the walk ends. May finish immediately. */
function arrive(w: World, v: Villager, t: Task): Step {
  const a = t.action;
  if (a.type === "attend_ritual") {
    const here = t.buildingId !== undefined ? w.buildings.get(t.buildingId) : undefined;
    if (!here || !shrineAvailable(w, here)) return moveToRitual(w, v, t);
    arriveAtRitual(w, v);
    return "running";
  }
  const b = t.buildingId !== undefined ? w.buildings.get(t.buildingId) : undefined;
  switch (a.type) {
    case "move_to": {
      // Walking to someone who waits at the shrine doesn't join the ritual: say how.
      const o = t.villagerId !== undefined ? w.villagers.find((x) => x.id === t.villagerId) : undefined;
      if (o?.alive && o.task?.action.type === "attend_ritual" && o.task.arrivedTick !== undefined) {
        return { done: `Arrived at ${o.name}, who is waiting at the shrine for the ritual. Standing beside them does nothing: to join the ritual you must use attend_ritual.` };
      }
      // An unfinished building: say so, and how to help finish it.
      if (b && !b.complete) {
        const needs = invTotal(b.needs) ? `it still needs ${invString(b.needs)} and ${Math.ceil(b.workLeft)} min of work` : `it needs ${Math.ceil(b.workLeft)} min of work`;
        return { done: `Arrived at the ${nice(b.type)} (unfinished: ${needs}). Standing here does nothing: to deliver materials and build it, use build.` };
      }
      // Standing at a shrine does nothing by itself: say how to pray or ask for a new person.
      if (b && (b.type === "shrine" || b.type === "temple") && b.complete) {
        const waiting = livingVillagers(w).filter((o) => o.task?.action.type === "attend_ritual" && o.task.buildingId === b.id && o.task.arrivedTick !== undefined);
        const how = shrineAvailable(w, b)
          ? `To ask the Watcher for a new person you must use attend_ritual${waiting.length ? ` (${waiting.map((o) => o.name).join(" and ")} ${waiting.length > 1 ? "are" : "is"} waiting here for the ritual)` : ""}; to pray, use pray.`
          : "This shrine has held its ritual today; to pray here, use pray.";
        return { done: `Arrived at the ${nice(b.type)}. Just standing here does nothing. ${how}` };
      }
      if (b && b.type === "witch_hut" && b.complete) {
        return { done: "Arrived at the witch hut. Standing outside does nothing: to go in and be healed, use heal." };
      }
      // Walking to a house means going inside: they shelter there, warm, until the cold passes.
      if (b && b.type === "house" && b.complete) {
        if (shelterersIn(w, b, v) >= CONFIG.needs.shelterPerHouse) {
          return { done: `Arrived at the house, but it is full: ${CONFIG.needs.shelterPerHouse} people are already sheltering inside.` };
        }
        t.action = { type: "shelter" };
        t.label = actionLabel(t.action);
        remember(w, v, "You went inside the house to shelter (you stay in until the cold passes).");
        return "running";
      }
      return { done: `Arrived at ${a.target}.` };
    }
    case "deposit": {
      if (!b) return { fail: "the store is gone." };
      const n = Math.min(a.qty > 0 ? a.qty : Infinity, invCount(v.inventory, a.item), storeSpace(b));
      if (n <= 0) return { fail: `the ${nice(b.type)} is full.` };
      invAdd(v.inventory, a.item, -n);
      invAdd(b.stock, a.item, n);
      return { done: `Deposited ${n} ${a.item} in the ${nice(b.type)} (it now holds ${invCount(b.stock, a.item)}).` };
    }
    case "take": {
      if (!b) return { fail: "the store is gone." };
      const n = Math.min(a.qty > 0 ? a.qty : Infinity, invCount(b.stock, a.item), space(v));
      if (n <= 0) return { fail: `the ${nice(b.type)} has no ${a.item}.` };
      invAdd(b.stock, a.item, -n);
      invAdd(v.inventory, a.item, n);
      return { done: `Took ${n} ${a.item} from the ${nice(b.type)} (${invCount(b.stock, a.item)} left).` };
    }
    case "sleep": {
      if (b && b.type === "house" && freeBeds(b) > 0) {
        b.sleepers.push(v.id);
        v.bedId = b.id;
      } else if (b && t.count < 3) {
        // Someone took the bed on the way: try the next house with room.
        const r = routeToBuilding(w, v, (x) => x.type === "house" && freeBeds(x) > 0, 4000);
        if (r) {
          t.count++;
          t.path = r.path;
          t.buildingId = r.building!.id;
          t.phase = "walk";
          return "running";
        }
      }
      if (v.bedId === undefined && b) remember(w, v, "Every bed was taken, so you lay down on the ground.");
      v.asleep = true;
      return "running";
    }
    case "offer": {
      const n = Math.min(a.qty > 0 ? a.qty : Infinity, invCount(v.inventory, a.item));
      if (n <= 0) return { fail: `you have no ${a.item}.` };
      invAdd(v.inventory, a.item, -n);
      if (b) invAdd((b.offered ??= {}), a.item, n);
      const gain = n * (CONFIG.work.pietyPerOffering[a.item] ?? 1) * faithOf(v).gain;
      prayed(w, v);
      v.piety = Math.min(100, v.piety + gain);
      logEvent(w, "god", `${v.name} offered ${n} ${a.item} at the ${b ? nice(b.type) : "shrine"}.`, { villagerId: v.id, pos: { ...v.pos } });
      return { done: `Offered ${n} ${a.item} to the Watcher (piety ${Math.round(v.piety)}).` };
    }
    case "give": {
      const o = w.villagers.find((x) => x.id === t.villagerId);
      if (!o || !o.alive) return { fail: "they are gone." };
      if (dist(o.pos, v.pos) > 2) {
        t.phase = "walk";
        t.repathTick = -1e9; // re-path now
        return "running";
      }
      const n = Math.min(a.qty > 0 ? a.qty : Infinity, invCount(v.inventory, a.item), space(o));
      if (n <= 0) return { fail: `${o.name}'s hands are full.` };
      invAdd(v.inventory, a.item, -n);
      invAdd(o.inventory, a.item, n);
      remember(w, o, `${v.name} gave you ${n} ${a.item}.`);
      trigger(o, `${v.name} gave you ${n} ${a.item}.`);
      return { done: `Gave ${n} ${a.item} to ${o.name}.` };
    }
    case "build":
      return arriveBuild(w, v, t);
    default:
      return "running";
  }
}

/**
 * Build: deliver what you carry; if the site still needs materials, fetch them from the
 * stores (looping between store and site); once everything is delivered, work on it.
 */
function arriveBuild(w: World, v: Villager, t: Task): Step {
  const site = w.buildings.get(t.siteId ?? t.buildingId ?? -1);
  if (!site) return { fail: "the building site is gone." };
  if (site.complete) return { done: `The ${nice(site.type)} is already finished.` };
  const goTo = (id: number, stage: Task["stage"]): Step => {
    const r = routeToBuilding(w, v, (x) => x.id === id);
    if (!r) return { fail: "cannot reach it." };
    t.path = r.path;
    t.buildingId = id;
    t.stage = stage;
    t.phase = "walk"; // an empty path re-arrives on the next tick
    return "running";
  };

  if (t.stage === "fetch") {
    // At a store: take what the site still needs.
    const store = t.buildingId !== undefined ? w.buildings.get(t.buildingId) : undefined;
    const took: string[] = [];
    if (store) {
      for (const [item, need] of Object.entries(site.needs) as [Item, number][]) {
        const n = Math.min(need - invCount(v.inventory, item), invCount(store.stock, item), space(v));
        if (n > 0) {
          invAdd(store.stock, item, -n);
          invAdd(v.inventory, item, n);
          took.push(`${n} ${item}`);
        }
      }
    }
    if (took.length) remember(w, v, `Took ${took.join(", ")} from the ${store ? nice(store.type) : "store"} for the ${nice(site.type)}.`);
    return goTo(site.id, "deliver");
  }

  // At the site: deliver what we carry.
  const delivered: string[] = [];
  for (const [item, need] of Object.entries(site.needs) as [Item, number][]) {
    const n = Math.min(need, invCount(v.inventory, item));
    if (n > 0) {
      invAdd(v.inventory, item, -n);
      invAdd(site.needs, item, -n);
      delivered.push(`${n} ${item}`);
    }
  }
  if (delivered.length) remember(w, v, `Delivered ${delivered.join(", ")} to the ${nice(site.type)}.`);
  t.buildingId = site.id;
  t.stage = undefined;
  if (invTotal(site.needs) === 0) return "running"; // start working

  // Still short: fetch from a store that has some of what's missing.
  const missing = (Object.entries(site.needs) as [Item, number][]).filter(([, n]) => n > 0).map(([i]) => i);
  if (space(v) <= 0) return { done: `The ${nice(site.type)} still needs ${invString(site.needs)}, but your hands are full of other things.` };
  const store = routeToBuilding(w, v, (x) => x.complete && missing.some((i) => storesItem(x, i) && invCount(x.stock, i) > 0));
  if (!store) {
    return { done: `The ${nice(site.type)} still needs ${invString(site.needs)}, and no store has any. Someone must gather it.` };
  }
  return goTo(store.building!.id, "fetch");
}

function work(w: World, v: Villager, t: Task, minutes: number): Step {
  if (t.action.type === "attend_ritual") {
    const s = waitAtRitual(w, v);
    return s === "move" ? moveToRitual(w, v, t) : s;
  }
  const a = t.action;
  const b = t.buildingId !== undefined ? w.buildings.get(t.buildingId) : undefined;
  switch (a.type) {
    case "gather": {
      const tile = t.targetTile;
      const kind = SOURCE_FOR[a.resource]!;
      if (!tile || amountAt(w, tile.x, tile.y) <= 0 || featureAt(w, tile.x, tile.y) !== kind) {
        // Source used up (maybe by someone else): look for another one nearby.
        if (space(v) <= 0) return { done: `Gathered ${t.count} ${a.resource}; hands full.` };
        const r = routeToSource(w, v, kind, 3000);
        if (!r) return { done: `Gathered ${t.count} ${a.resource}; no more ${kind}s nearby.` };
        t.path = r.path;
        t.targetTile = r.targetTile;
        t.phase = r.path.length ? "walk" : "work";
        return "running";
      }
      t.progress += minutes * skill(v, a.resource);
      const per = CONFIG.work.gatherMinutes[a.resource] ?? 5;
      while (t.progress >= per) {
        t.progress -= per;
        const i = idx(w, tile.x, tile.y);
        w.amount[i] = (w.amount[i] ?? 1) - 1;
        invAdd(v.inventory, a.resource, 1);
        t.count++;
        if ((w.amount[i] ?? 0) <= 0) depleteSource(w, tile, kind);
        if (space(v) <= 0) return { done: `Gathered ${t.count} ${a.resource}; hands full (${invString(v.inventory)}).` };
        if (amountAt(w, tile.x, tile.y) <= 0) break;
      }
      return "running";
    }
    case "eat": {
      t.progress += minutes;
      while (t.progress >= CONFIG.work.eatMinutes) {
        t.progress -= CONFIG.work.eatMinutes;
        const fromInv = invCount(v.inventory, a.item) > 0;
        const store = !fromInv && b && distToBuilding(v.pos, b) < 2.5 && invCount(b.stock, a.item) > 0 ? b : undefined;
        if (!fromInv && !store) {
          return t.count ? { done: `Ate ${t.count} ${a.item} (hunger ${Math.round(v.hunger)}).` } : { fail: `no ${a.item} left.` };
        }
        if (fromInv) invAdd(v.inventory, a.item, -1);
        else invAdd(store!.stock, a.item, -1);
        v.hunger = Math.max(0, v.hunger - (CONFIG.food[a.item] ?? 10));
        t.count++;
        if (v.hunger <= 5) return { done: `Ate ${t.count} ${a.item}; you are full (hunger ${Math.round(v.hunger)}).` };
      }
      return "running";
    }
    case "sleep":
      // Needs code handles energy. Night sleep lasts until dawn; naps end when rested. In a bed, a blizzard is slept through.
      if (v.energy >= 100 && !isNight(w) && !(v.bedId !== undefined && w.weather.current === "blizzard")) {
        wake(w, v);
        return { done: "Woke up fully rested." };
      }
      return "running";
    case "plant": {
      if (!b || b.crop?.stage !== "empty") return { fail: "the farm is no longer empty." };
      t.progress += minutes * skill(v, "farming");
      if (t.progress >= CONFIG.work.plantMinutes) {
        b.crop = { stage: "growing", progress: 0 };
        return { done: `Planted grain; it will be ripe in about ${CONFIG.work.farmGrowDays} days.` };
      }
      return "running";
    }
    case "harvest": {
      if (!b || b.crop?.stage !== "ripe") return { fail: "nothing ripe to harvest." };
      t.progress += minutes * skill(v, "farming");
      if (t.progress < CONFIG.work.harvestMinutes) return "running";
      const n = Math.min(invCount(b.stock, "grain"), space(v));
      if (n <= 0) return { fail: "your hands are full." };
      invAdd(b.stock, "grain", -n);
      invAdd(v.inventory, "grain", n);
      if (invCount(b.stock, "grain") <= 0) b.crop = { stage: "empty" };
      const left = invCount(b.stock, "grain");
      return { done: `Harvested ${n} grain${left ? ` (${left} still in the field)` : "; the field is empty and can be planted"}.` };
    }
    case "build": {
      if (!b) return { fail: "the building site is gone." };
      if (b.complete) return { done: `The ${nice(b.type)} is finished.` };
      // Every builder subtracts their own work time, so helpers speed it up.
      b.workLeft -= minutes * skill(v, "building") * favouriteSpeed(v, b.type);
      if (b.workLeft <= 0) {
        b.workLeft = 0;
        b.complete = true;
        logEvent(w, "built", `A ${nice(b.type)} was finished.`, { pos: { ...b.pos }, villagerId: v.id });
        // Other helpers see b.complete on their next update and finish too.
        return { done: `Finished building the ${nice(b.type)}.` };
      }
      return "running";
    }
    case "heal": {
      if (!b) return { fail: "the witch hut is gone." };
      const other = witchHutTaken(w, b, v);
      if (other) return { fail: `${other.name} is already being healed in the witch hut; only one person fits.` };
      if (v.health >= 100) return { done: "You are fully healed (health 100)." };
      if (v.energy < 10) return { done: `You are exhausted: healing is no rest. Go and sleep (health ${Math.round(v.health)}).` };
      return "running";
    }
    case "shelter": {
      if (!b) return { fail: "the house is gone." };
      if (t.arrivedTick === undefined) {
        t.arrivedTick = w.tick;
        if (shelterersIn(w, b, v) >= CONFIG.needs.shelterPerHouse)
          return { fail: `the house is full: ${CONFIG.needs.shelterPerHouse} people are already sheltering in it. Try another house (shelter), or a free bed.` };
      }
      if (v.energy < 10) return { done: "You are exhausted: lie down in a bed (sleep)." };
      // Stay in until it is safe out: no cold weather (and day), and warm again.
      const cold = isNight(w) || ["rain", "storm", "blizzard"].includes(w.weather.current);
      if (!cold && v.warmth >= 90) return { done: `The cold has passed; you are warm again (warmth ${Math.round(v.warmth)}).` };
      return "running";
    }
    case "pray": {
      const temple = b?.type === "temple" ? 2 : 1;
      v.piety = Math.min(100, v.piety + (minutes / CONFIG.work.prayMinutesPerPiety) * temple * faithOf(v).gain);
      if (t.progress === 0) prayed(w, v);
      t.progress += minutes;
      if (t.progress >= 60 || v.piety >= 100) return { done: `Prayed for an hour (piety ${Math.round(v.piety)}).` };
      return "running";
    }
    case "place_blueprint": {
      const nb = w.buildings.get(t.count);
      return { done: nb ? `The ${nice(nb.type)} blueprint is placed; it needs ${invString(nb.needs)}.` : "Blueprint placed." };
    }
    case "wait":
      return w.tick >= (t.untilTick ?? 0) ? { done: "Finished waiting." } : "running";
    case "hunt": {
      const an = animalById(w, t.animalId);
      if (!an) return { done: `The ${a.animal} is gone.` };
      const d = dist(an.pos, v.pos);
      if (d > 1.6) {
        // Close: step straight at it (paths only reach the next tile, which can still be 2 tiles off).
        if (d < 3.5) {
          const step = Math.min(CONFIG.villager.speed * skill(v, "walking") * minutes, d - 1.2);
          const nx = v.pos.x + ((an.pos.x - v.pos.x) / d) * step, ny = v.pos.y + ((an.pos.y - v.pos.y) / d) * step;
          if (passable(w, Math.floor(nx), Math.floor(ny))) {
            v.pos.x = nx;
            v.pos.y = ny;
            if (w.tick - t.startedTick > HUNT_GIVE_UP_TICKS) return { done: `You gave up chasing the ${an.kind}.` };
            return "running";
          }
          const r = routeToPoint(w, v, tileOf(an.pos), 1);
          if (!r || r.path.length === 0) return { fail: `the ${an.kind} is out of reach (among rocks or trees).` };
        }
        t.phase = "walk";
        t.repathTick = -1e9;
        return "running";
      }
      if (hurtAnimal(w, an, CONFIG.animals.villagerAttack * skill(v, "hunting") * minutes, v)) {
        return { done: `Killed the ${a.animal}. You carry ${invString(v.inventory)}.` };
      }
      return "running";
    }
    case "flee": {
      const away = dangerDirection(w, v);
      return { done: away ? "You ran, but danger is still near." : "You got away; no danger in sight." };
    }
    case "douse":
      return workDouse(w, v, t, minutes);
    default:
      return { done: `${t.label} done.` };
  }
}

function depleteSource(w: World, tile: Vec, kind: SourceKind) {
  const i = idx(w, tile.x, tile.y);
  if (kind === "tree") {
    setFeature(w, tile.x, tile.y, "sapling");
    w.regrow[i] = CONFIG.nodes.saplingGrowDays * MINUTES_PER_DAY;
  } else if (kind === "bush") {
    w.amount[i] = 0;
    w.regrow[i] = CONFIG.nodes.bushRegrowDays * MINUTES_PER_DAY;
  } else if (kind === "rock") {
    setFeature(w, tile.x, tile.y, "none");
  }
}

// ---------- Danger: fleeing and firefighting ----------

const HUNT_RANGE = 25;
const HUNT_GIVE_UP_TICKS = 600; // a minute of real time (2 game hours)
const DOUSE_RANGE = 15;
const FLEE_DISTANCE = 10;

/** Unit vector pointing away from nearby threats (predators, fire), or undefined if safe. */
function dangerDirection(w: World, v: Villager): Vec | undefined {
  let x = 0, y = 0, any = false;
  const view = CONFIG.villager.viewRadius;
  for (const an of w.animals) {
    if (!isPredator(an) || an.state === "leave") continue;
    const d = dist(an.pos, v.pos);
    if (d > view) continue;
    any = true;
    x += (v.pos.x - an.pos.x) / Math.max(0.5, d * d);
    y += (v.pos.y - an.pos.y) / Math.max(0.5, d * d);
  }
  const here = tileOf(v.pos);
  for (let dy = -6; dy <= 6; dy++) {
    for (let dx = -6; dx <= 6; dx++) {
      if (!isBurning(w, here.x + dx, here.y + dy)) continue;
      const d = Math.max(0.5, Math.hypot(dx, dy));
      any = true;
      x -= dx / (d * d);
      y -= dy / (d * d);
    }
  }
  if (!any) return undefined;
  const n = Math.hypot(x, y);
  if (n < 1e-6) return { x: 1, y: 0 };
  return { x: x / n, y: y / n };
}

function fleeRoute(w: World, v: Villager, away: Vec): Route | undefined {
  const here = tileOf(v.pos);
  // Try straight away first, then angles either side.
  for (const off of [0, 0.5, -0.5, 1, -1, 1.5, -1.5]) {
    const c = Math.cos(off), s = Math.sin(off);
    const dx = away.x * c - away.y * s, dy = away.x * s + away.y * c;
    const p = { x: Math.round(here.x + dx * FLEE_DISTANCE), y: Math.round(here.y + dy * FLEE_DISTANCE) };
    if (p.x < 0 || p.y < 0 || p.x >= w.width || p.y >= w.height) continue;
    const r = routeToPoint(w, v, p, 2, "safety");
    if (r && r.path.length) return r;
  }
  return undefined;
}

function routeToWater(w: World, v: Villager): Route | undefined {
  const lake = routeToSource(w, v, "water", 6000);
  const well = routeToBuilding(w, v, (b) => b.type === "well" && b.complete, 6000);
  if (lake && well) return lake.path.length <= well.path.length ? lake : well;
  return lake ?? well;
}

function routeToFire(w: World, v: Villager): Route | undefined {
  // Stand next to the fire, not in it.
  const path = findPath(w, tileOf(v.pos), (x, y) => {
    if (isBurning(w, x, y)) return false;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (isBurning(w, x + dx, y + dy) && (dx || dy)) return true;
    return false;
  }, { maxNodes: 6000 });
  if (!path) return undefined;
  const end = path[path.length - 1] ?? tileOf(v.pos);
  let target: Vec | undefined;
  for (let dy = -1; dy <= 1 && !target; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && isBurning(w, end.x + dx, end.y + dy)) { target = { x: end.x + dx, y: end.y + dy }; break; }
  return { path, targetTile: target, describe: "the fire" };
}

/** Douse loop: fill a bucket at water, carry it to the fire, throw, repeat until no fire is near. */
function workDouse(w: World, v: Villager, t: Task, minutes: number): Step {
  t.progress += minutes;
  if (t.stage === "fetch") {
    if (t.progress < CONFIG.fire.fillMinutes) return "running";
    t.progress = 0;
    const r = routeToFire(w, v);
    if (!r || fireNear(w, v.pos, DOUSE_RANGE * 1.5).count === 0) return { done: `The fire is out (${t.count} buckets thrown).` };
    t.path = r.path;
    t.targetTile = r.targetTile;
    t.stage = "deliver";
    t.phase = r.path.length ? "walk" : "work";
    return "running";
  }
  if (t.progress < CONFIG.fire.throwMinutes) return "running";
  t.progress = 0;
  // Throw on the target tile (or any burning neighbour if that one went out).
  const here = tileOf(v.pos);
  let tile = t.targetTile && isBurning(w, t.targetTile.x, t.targetTile.y) ? t.targetTile : undefined;
  for (let dy = -1; dy <= 1 && !tile; dy++) for (let dx = -1; dx <= 1; dx++) if (isBurning(w, here.x + dx, here.y + dy)) { tile = { x: here.x + dx, y: here.y + dy }; break; }
  if (tile) {
    extinguish(w, tile.x, tile.y);
    t.count++;
  }
  if (fireNear(w, v.pos, DOUSE_RANGE).count === 0) return { done: `Put out the fire (${t.count} buckets thrown).` };
  const r = routeToWater(w, v);
  if (!r) return { done: "No water left to reach; the fire still burns." };
  t.path = r.path;
  t.stage = "fetch";
  t.phase = r.path.length ? "walk" : "work";
  return "running";
}

export function wake(w: World, v: Villager) {
  if (v.bedId !== undefined) {
    const b = w.buildings.get(v.bedId);
    if (b) b.sleepers = b.sleepers.filter((id) => id !== v.id);
    v.bedId = undefined;
  }
  v.asleep = false;
  if (v.task?.action.type === "sleep") v.task = null;
}

/** Villager collapses where they stand (energy hit 0). */
export function collapse(w: World, v: Villager) {
  // Recorded before they drop, so the reflection knows what they were doing.
  experience(
    w,
    v,
    `You pushed yourself too hard without resting, and your body gave out: you collapsed from exhaustion and fell asleep on the ground${isNight(w) ? " in the night" : ""}. Perhaps it was only your body; perhaps it was a slight punishment from the Watcher for not resting when you needed to.`,
    "punishment",
    "target",
    { uncertain: true, noTrigger: true },
  );
  v.task = { ...newTask(w, { type: "sleep" }), phase: "work" };
  v.asleep = true;
  logEvent(w, "info", `${v.name} collapsed from exhaustion.`, { villagerId: v.id, pos: { ...v.pos } });
}

/** Count villagers currently working on a building (for the UI). */
export function helpersOn(w: World, b: Building): number {
  return w.villagers.filter((v) => v.alive && v.task?.action.type === "build" && (v.task.siteId ?? v.task.buildingId) === b.id).length;
}

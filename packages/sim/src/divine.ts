// The Watcher's punishments, and how villagers come to think about divine acts.
import { clip, FOOD_ITEMS as FOOD, type Animal, type Building, type DivineKind, type Reflection, type Vec } from "@avg/shared";
import { CONFIG, MINUTES_PER_DAY } from "./config.ts";
import { hurtAnimal, isPredator } from "./animals.ts";
import { destroyBuilding, ignite } from "./fire.ts";
import { observe, type Observation } from "./observe.ts";
import {
  buildingAtTile,
  compass,
  dayNumber,
  dist,
  distToBuilding,
  featureAt,
  idx,
  inBounds,
  invAdd,
  invCount,
  invString,
  livingVillagers,
  logEvent,
  remember,
  setFeature,
  terrainAt,
  tileOf,
  trigger,
  type Villager,
  type World,
} from "./world.ts";

export const SMITES = ["lightning", "fire", "meteor", "famine"] as const;
export type Smite = (typeof SMITES)[number];
/** Smites that hit one place; the others affect the whole village. */
export const AIMED_SMITES: readonly Smite[] = ["lightning", "fire", "meteor"];

/** Area of effect, in tiles, for previews. */
export const SMITE_RADIUS: Record<Smite, number> = { lightning: 1.5, fire: 1.5, meteor: 3, famine: 0 };

const MAX_PENDING = 3;
/** How far away people notice a lightning strike or a falling star. */
const SEEN_FROM = CONFIG.villager.viewRadius * 1.5;

// ---------- Experiencing divine acts ----------

function circumstances(w: World, v: Villager) {
  const o = observe(w, v);
  const doing = v.asleep
    ? v.bedId !== undefined ? "asleep in a house bed" : "asleep on the ground"
    : v.task ? v.task.label.replace(/^sleep$/, "going to sleep")
    : "standing idle";
  const near = [
    ...o.places.filter((p) => p.dist <= 5).map((p) => p.name),
    ...o.buildings.filter((b) => b.dist <= 3).slice(0, 2).map((b) => `the ${b.complete ? "" : "unfinished "}${nice(b.type)}`),
  ];
  return {
    when: `${o.clock}${o.night ? " at night" : ""} on day ${o.day + 1}, weather ${o.weather}`,
    doing: `${doing}${Object.keys(v.inventory).length ? `, carrying ${invString(v.inventory)}` : ""}`,
    where: near.length ? `near ${near.join(" and ")}` : "away from the village buildings",
  };
}

/**
 * Record that a villager experienced something divine: they remember it, are prompted
 * to react, and will reflect on what it meant.
 */
export function experience(
  w: World,
  v: Villager,
  text: string,
  kind: DivineKind,
  role: "target" | "witness",
  opts: { uncertain?: boolean; noTrigger?: boolean } = {},
) {
  if (!v.alive) return;
  remember(w, v, text);
  if (!opts.noTrigger) trigger(v, text);
  v.reflections.push({ tick: w.tick, text, kind, role, ...circumstances(w, v), ...(opts.uncertain ? { uncertain: true } : {}) });
  if (v.reflections.length > MAX_PENDING) v.reflections.shift();
}

/** Villagers who can see a point (awake, or woken by something loud). */
function witnesses(w: World, p: Vec, radius: number, wake = false): Villager[] {
  return livingVillagers(w).filter((v) => {
    if (dist(v.pos, p) > radius) return false;
    if (v.asleep && v.bedId !== undefined && !wake) return false;
    return !v.asleep || wake;
  });
}

const where = (v: Villager, p: Vec) => {
  const d = Math.round(dist(v.pos, p));
  return d <= 1 ? "right next to you" : `${d} tiles ${compass(v.pos, p)} of you`;
};
const nice = (s: string) => s.replace(/_/g, " ");

/** What a smite hit, for describing it. */
interface Hits {
  harmed: { v: Villager; dmg: number; died: boolean }[];
  /** Animals killed, with who (if anyone) they were going after. */
  animals: { a: Animal; prey?: Villager }[];
  buildings: { b: Building; what: string }[];
  /** A thing struck when nothing else was: "a tree", "the grass". */
  ground: string;
}

function hurtVillager(w: World, v: Villager, dmg: number, cause: string, hits: Hits, hurt: (v: Villager, n: number, cause: string) => void) {
  hurt(v, dmg, cause);
  hits.harmed.push({ v, dmg, died: !v.alive });
}

function killAnimals(w: World, p: Vec, r: number, hits: Hits) {
  for (const a of [...w.animals]) {
    if (dist(a.pos, p) > r) continue;
    const prey = a.state === "hunt" && a.targetId !== undefined ? w.villagers.find((v) => v.id === a.targetId && v.alive) : undefined;
    hurtAnimal(w, a, 1000);
    hits.animals.push({ a, prey });
  }
}

function groundAt(w: World, x: number, y: number): string {
  const f = featureAt(w, x, y);
  if (f === "tree" || f === "sapling") return "a tree";
  if (f === "rock") return "a rock";
  if (f === "bush") return "a berry bush";
  return terrainAt(w, x, y) === "water" ? "the water" : "the ground";
}

/**
 * Tell each villager what they saw, framed by what it did to them and to what they care
 * about. Harming anyone is a punishment; killing a predator that threatened someone is
 * protection; anything else is a sign to be read.
 */
function tellEveryone(w: World, p: Vec, verb: string, hits: Hits, seenFrom: number) {
  const harmedIds = new Set(hits.harmed.map((h) => h.v.id));
  const preyIds = new Set(hits.animals.flatMap((x) => (x.prey ? [x.prey.id] : [])));
  for (const v of livingVillagers(w)) {
    const near = dist(v.pos, p) <= seenFrom && (!v.asleep || harmedIds.has(v.id));
    const isPrey = preyIds.has(v.id);
    if (!near && !harmedIds.has(v.id) && !isPrey) continue;
    const parts: string[] = [];
    const mine = hits.harmed.find((h) => h.v.id === v.id);
    if (mine) parts.push(`${verb} hit YOU (you lost ${Math.round(mine.dmg)} health)`);
    for (const h of hits.harmed) if (h.v.id !== v.id) parts.push(`${verb} hit ${h.v.name}${h.died ? ", who died" : ""}`);
    for (const { a, prey } of hits.animals) {
      if (!isPredator(a)) parts.push(`${verb} killed a ${a.kind}`);
      else parts.push(`${verb} killed a ${a.kind}${prey ? ` that was attacking ${prey.id === v.id ? "YOU" : prey.name}` : ""}`);
    }
    for (const { b, what } of hits.buildings) parts.push(`${verb} ${what} the ${nice(b.type)}`);
    if (!parts.length) parts.push(`${verb} struck ${hits.ground}`);
    const text = `${parts.join("; ")}, ${where(v, p)}, out of a clear sky.`.replace(/^./, (c) => c.toUpperCase());
    const protectedSomeone = hits.animals.some((x) => isPredator(x.a));
    const kind: DivineKind = mine || hits.harmed.length ? "punishment" : protectedSomeone ? "protection" : hits.buildings.length ? "punishment" : "sign";
    experience(w, v, text, kind, mine || isPrey ? "target" : "witness");
  }
  // Being hit wakes you (after the moment was recorded, so reflection knows you were asleep).
  for (const { v } of hits.harmed) {
    if (!v.alive || !v.asleep) continue;
    v.asleep = false;
    if (v.bedId !== undefined) {
      const b = w.buildings.get(v.bedId);
      if (b) b.sleepers = b.sleepers.filter((id) => id !== v.id);
      v.bedId = undefined;
    }
    if (v.task?.action.type === "sleep") v.task = null;
  }
}

// ---------- Smiting ----------

/**
 * Strike the world. Aimed smites hit near `p`; famine affects the whole village.
 * (A drought is no longer a smite: the Watcher can set it in the forecast.)
 * `hurt` applies damage to a villager (so deaths go through the normal path).
 */
export function smite(w: World, kind: Smite, p: Vec, hurt: (v: Villager, n: number, cause: string) => void): boolean {
  switch (kind) {
    case "lightning":
      return lightning(w, p, hurt);
    case "fire":
      return godFire(w, p);
    case "meteor":
      return meteor(w, p, hurt);
    case "famine":
      return famine(w);
  }
}

function lightning(w: World, p: Vec, hurt: (v: Villager, n: number, cause: string) => void): boolean {
  const t = tileOf(p);
  if (!inBounds(w, t.x, t.y)) return false;
  const hits: Hits = { harmed: [], animals: [], buildings: [], ground: groundAt(w, t.x, t.y) };
  for (const v of livingVillagers(w)) {
    const d = dist(v.pos, p);
    if (d <= 0.9) hurtVillager(w, v, 70, "lightning", hits, hurt);
    else if (d <= 1.8) hurtVillager(w, v, 12, "lightning", hits, hurt);
  }
  killAnimals(w, p, 1.2, hits);
  const b = buildingAtTile(w, t.x, t.y);
  if (b) {
    b.hp = (b.hp ?? 100) - 35;
    const lost = scorchStock(b, 0.25);
    hits.buildings.push({ b, what: lost ? `struck and scorched ${lost} in` : "struck" });
  }
  ignite(w, t.x, t.y, true);
  logEvent(w, "god", `The Watcher sent lightning${hits.harmed.length ? ` on ${hits.harmed.map((h) => h.v.name).join(", ")}` : hits.animals.length ? ` on a ${hits.animals[0]!.a.kind}` : ""}.`, { pos: { ...p } });
  if (b && (b.hp ?? 100) <= 0) destroyBuilding(w, b, "was destroyed by lightning");
  tellEveryone(w, p, "Lightning", hits, SEEN_FROM);
  return true;
}

function godFire(w: World, p: Vec): boolean {
  const t = tileOf(p);
  let lit = 0;
  const burning: string[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const b = buildingAtTile(w, t.x + dx, t.y + dy);
      const what = b ? `the ${nice(b.type)}` : groundAt(w, t.x + dx, t.y + dy);
      if ((dx === 0 && dy === 0) || w.rng.chance(0.5)) {
        if (ignite(w, t.x + dx, t.y + dy, dx === 0 && dy === 0)) {
          lit++;
          if (!burning.includes(what)) burning.push(what);
        }
      }
    }
  }
  if (!lit) return false;
  logEvent(w, "god", `The Watcher set fire to ${burning.join(", ")}.`, { pos: { ...p } });
  for (const v of witnesses(w, p, CONFIG.villager.viewRadius)) {
    const onThem = dist(v.pos, p) <= 1.5;
    experience(
      w,
      v,
      `Fire burst out of nothing and set ${burning.join(", ")} alight, ${where(v, p)}.`,
      onThem || burning.some((b) => b.startsWith("the ")) ? "punishment" : "sign",
      onThem ? "target" : "witness",
    );
  }
  return true;
}

function meteor(w: World, p: Vec, hurt: (v: Villager, n: number, cause: string) => void): boolean {
  const t = tileOf(p);
  if (!inBounds(w, t.x, t.y)) return false;
  const R = SMITE_RADIUS.meteor;
  const hits: Hits = { harmed: [], animals: [], buildings: [], ground: "the ground" };
  for (const v of livingVillagers(w)) {
    const d = dist(v.pos, p);
    if (d <= 1.5) hurtVillager(w, v, 100, "meteor", hits, hurt);
    else if (d <= R) hurtVillager(w, v, 45, "meteor", hits, hurt);
  }
  killAnimals(w, p, R, hits);
  for (const b of [...w.buildings.values()]) {
    const d = distToBuilding(p, b);
    if (d <= R - 0.5) hits.buildings.push({ b, what: `smashed${invString(b.stock) !== "nothing" ? ` (and all it held)` : ""}` });
    else if (d <= R + 0.5) {
      b.hp = (b.hp ?? 100) - 40;
      hits.buildings.push({ b, what: "damaged" });
    }
  }
  // A crater: scorched ground, trees flattened, a smoking stone in the middle.
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const x = t.x + dx, y = t.y + dy;
      if (!inBounds(w, x, y) || Math.hypot(dx, dy) > 2.2 || terrainAt(w, x, y) === "water" || buildingAtTile(w, x, y)) continue;
      setFeature(w, x, y, "none");
      w.terrain[idx(w, x, y)] = 4; // ash
      w.regrow[idx(w, x, y)] = CONFIG.fire.ashRegrowDays * MINUTES_PER_DAY;
    }
  }
  logEvent(w, "god", `A falling star struck${hits.harmed.length ? `, hitting ${hits.harmed.map((h) => h.v.name).join(", ")}` : ""}.`, { pos: { ...p } });
  for (const { b, what } of hits.buildings) if (what.startsWith("smashed") || (b.hp ?? 100) <= 0) destroyBuilding(w, b, "was smashed by a falling star");
  // Fire around the rim.
  for (let k = 0; k < 10; k++) {
    const ang = w.rng.next() * Math.PI * 2, r = 2.5 + w.rng.next();
    ignite(w, Math.floor(t.x + Math.cos(ang) * r), Math.floor(t.y + Math.sin(ang) * r));
  }
  if (!buildingAtTile(w, t.x, t.y) && terrainAt(w, t.x, t.y) !== "water" && !w.villagers.some((v) => v.alive && tileOf(v.pos).x === t.x && tileOf(v.pos).y === t.y)) {
    setFeature(w, t.x, t.y, "rock", 25);
  }
  // Everyone hears it; those nearby are woken.
  tellEveryone(w, p, "A falling star", hits, SEEN_FROM * 1.5);
  for (const v of livingVillagers(w)) if (dist(v.pos, p) > SEEN_FROM * 1.5 && !v.asleep) remember(w, v, `You heard a great crash ${compass(v.pos, p)} of you.`);
  return true;
}

function famine(w: World): boolean {
  const lost: string[] = [];
  for (const b of w.buildings.values()) {
    let n = 0;
    for (const f of FOOD) {
      const k = Math.ceil(invCount(b.stock, f) * 0.6);
      if (k > 0 && b.type !== "farm") {
        invAdd(b.stock, f, -k);
        n += k;
      }
    }
    if (n) lost.push(`${n} food in the ${nice(b.type)}`);
    if (b.type === "farm" && b.crop && b.crop.stage !== "empty") {
      b.crop = { stage: "empty" };
      invAdd(b.stock, "grain", -invCount(b.stock, "grain"));
      lost.push("a field of grain");
    }
  }
  // Wild berries near the village wither too.
  for (let y = Math.max(0, w.center.y - 25); y < Math.min(w.height, w.center.y + 25); y++) {
    for (let x = Math.max(0, w.center.x - 25); x < Math.min(w.width, w.center.x + 25); x++) {
      if (featureAt(w, x, y) === "bush" && w.amount[idx(w, x, y)]! > 0) {
        w.amount[idx(w, x, y)] = 0;
        w.regrow[idx(w, x, y)] = CONFIG.nodes.bushRegrowDays * MINUTES_PER_DAY;
      }
    }
  }
  // Carried food rots as well.
  for (const v of livingVillagers(w)) for (const f of FOOD) invAdd(v.inventory, f, -Math.ceil(invCount(v.inventory, f) * 0.6));
  logEvent(w, "god", `The Watcher sent a famine: food rotted (${lost.join(", ") || "what little there was"}) and the berry bushes withered.`);
  const text = `Blight struck: ${lost.length ? lost.join(", ") : "the stored food"} rotted or withered in a single night, and the berry bushes near the village are bare.`;
  for (const v of livingVillagers(w)) experience(w, v, text, "punishment", "witness");
  return true;
}

function scorchStock(b: Building, frac: number): string {
  const parts: string[] = [];
  for (const [k, n] of Object.entries(b.stock)) {
    const lose = Math.ceil((n ?? 0) * frac);
    if (lose > 0) {
      invAdd(b.stock, k as never, -lose);
      parts.push(`${lose} ${k}`);
    }
  }
  return parts.join(", ");
}

// ---------- Reflection ----------

/** Something else that happened before the villager got round to thinking about it. */
export interface EarlierAct {
  event: string;
  minutesAgo: number;
  when: string;
  doing: string;
  where: string;
  uncertain?: boolean;
}

export interface ReflectionInput {
  event: string;
  role: "target" | "witness";
  kind: DivineKind;
  /** How long ago it happened, in game minutes. */
  minutesAgo: number;
  /** What the villager was doing and remembers from just before (oldest first). */
  before: string[];
  when: string;
  doing: string;
  where: string;
  /** It may not have been the Watcher's doing at all. */
  uncertain?: boolean;
  /** What else they have still to make sense of (oldest first): they think about it all at once. */
  earlier: EarlierAct[];
  obs: Observation;
}

export function wantingReflection(w: World): Villager[] {
  return w.villagers.filter((v) => v.alive && v.reflections.length > 0);
}

/** Take everything a villager has still to reflect on (the latest act, and those before it), with the context they would think about. */
export function takeReflection(w: World, v: Villager): ReflectionInput | undefined {
  const all = v.reflections.splice(0);
  const r = all.pop();
  if (!r) return undefined;
  const ago = (tick: number) => Math.round((w.tick - tick) * 1.2);
  const earlier = all.map((e) => ({ event: e.text, minutesAgo: ago(e.tick), when: e.when, doing: e.doing, where: e.where, ...(e.uncertain ? { uncertain: true } : {}) }));
  const told = new Set([r, ...all].map((e) => e.text));
  const window = 300; // ~30 s real before the event
  const before = v.recent.filter((m) => m.tick <= r.tick && m.tick >= r.tick - window && !told.has(m.text)).map((m) => m.text);
  return { event: r.text, role: r.role, kind: r.kind, minutesAgo: ago(r.tick), before, when: r.when, doing: r.doing, where: r.where, uncertain: r.uncertain, earlier, obs: observe(w, v) };
}

const sameWords = (a: string, b: string) => {
  const plain = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return plain(a) === plain(b);
};

/** Each belief once (the latest of any said twice), and no more than a villager can hold: the weakest go. */
export function tidyBeliefs(beliefs: Villager["beliefs"]): Villager["beliefs"] {
  const later = (o: number, b: number) => (beliefs[o]!.tick ?? 0) - (beliefs[b]!.tick ?? 0) || o - b;
  const kept = beliefs.filter((b, i) => !beliefs.some((o, j) => sameWords(o.text, b.text) && later(j, i) > 0));
  while (kept.length > CONFIG.villager.maxBeliefs) {
    let weakest = 0;
    kept.forEach((b, i) => {
      if (b.confidence < kept[weakest]!.confidence) weakest = i;
    });
    kept.splice(weakest, 1);
  }
  return kept;
}

/** Store what a villager concluded: a new or revised belief about the Watcher. One they already hold is revised, not held twice. */
export function applyReflection(w: World, v: Villager, r: Reflection) {
  if (!v.alive) return;
  const text = clip(r.belief.text.replace(/\s+/g, " ").trim(), 120);
  if (!text) return;
  const place = r.belief.place?.trim() || undefined;
  const confidence = Math.max(0, Math.min(100, Math.round(r.belief.confidence)));
  const belief = { text, place: place && w.places.some((p) => p.name.toLowerCase() === place.toLowerCase()) ? place : undefined, confidence, tick: w.tick };
  const held = v.beliefs.findIndex((b) => sameWords(b.text, text));
  // Saying again what they already believe pushes nothing else out.
  const at = held >= 0 ? held : r.replaces - 1;
  const old = v.beliefs[at];
  if (old) v.beliefs[at] = belief;
  else v.beliefs.push(belief);
  v.beliefs = tidyBeliefs(v.beliefs);
  const interp = clip(r.interpretation.replace(/\s+/g, " ").trim(), 160);
  if (interp) remember(w, v, `You thought about it: ${interp}`);
  if (held < 0) logEvent(w, "belief", `${v.name} ${old ? "now believes" : "came to believe"}: "${text}"`, { villagerId: v.id, pos: { ...v.pos } });
}


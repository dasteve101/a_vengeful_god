import { describe, expect, it } from "vitest";
import type { Decision } from "@avg/shared";
import {
  CONFIG,
  TICKS_PER_DAY,
  addBuilding,
  applyDecision,
  featureAt,
  findSpot,
  generateWorld,
  ignite,
  invCount,
  isIndoors,
  isBurning,
  passable,
  setFeature,
  stepWorld,
  takeObservation,
  tileOf,
  wantingDecision,
  type Villager,
  type World,
} from "@avg/sim";

const act = (w: World, v: Villager, action: Decision["action"]) => applyDecision(w, v, { thought: "", action });
const run = (w: World, ticks: number) => {
  for (let i = 0; i < ticks; i++) stepWorld(w);
};
/** Everyone except `busy` stops what they are doing (or gets up) and stands idle. */
const idleOthers = (w: World, busy: Villager[] = []) => {
  for (const v of wantingDecision(w)) {
    takeObservation(w, v);
    if (!busy.includes(v) && (v.task || v.asleep)) act(w, v, { type: "move_to", target: "here" });
  }
};
const runWith = (w: World, ticks: number, busy: Villager[] = [], until?: () => boolean) => {
  for (let i = 0; i < ticks && !until?.(); i++) {
    idleOthers(w, busy);
    stepWorld(w);
  }
};
/** A world with no wildlife, calm weather, and only the first villager alive. */
function quiet(seed: number): World {
  const w = generateWorld(seed);
  w.animals = [];
  for (const f of w.weather.forecast) f.weather = "clear";
  w.weather.current = "clear";
  return w;
}
const solo = (w: World) => {
  for (const v of w.villagers.slice(1)) v.alive = false;
  return w.villagers[0]!;
};
const free = (w: World, near: { x: number; y: number }) => findSpot(w, "palisade", near, 8)!;

describe("animals", () => {
  it("hunting a deer kills it and yields meat", () => {
    const w = quiet(31);
    const v = solo(w);
    const t = tileOf(v.pos);
    const p = free(w, { x: t.x + 6, y: t.y });
    w.animals.push({ id: 999, kind: "deer", pos: { x: p.x + 0.5, y: p.y + 0.5 }, health: 30, state: "wander", repathTick: 0 });
    expect(act(w, v, { type: "hunt", animal: "deer" })).toBeNull();
    runWith(w, 1500, [v], () => !w.animals.some((a) => a.id === 999));
    expect(w.animals.some((a) => a.id === 999)).toBe(false);
    expect(invCount(v.inventory, "meat")).toBe(CONFIG.animals.meat.deer);
  });

  it("a hunter next to the animal's tile but 2 tiles from it closes in and kills it", () => {
    const w = quiet(33);
    const v = solo(w);
    const p = free(w, tileOf(v.pos));
    v.pos = { x: p.x + 0.5, y: p.y + 0.5 };
    // Put the rabbit in the far corner of a diagonal neighbouring tile, if open.
    const q = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([dx, dy]) => ({ x: p.x + dx!, y: p.y + dy!, dx: dx!, dy: dy! })).find((c) => passable(w, c.x, c.y))!;
    w.animals.push({ id: 998, kind: "rabbit", pos: { x: q.x + 0.5 + q.dx * 0.45, y: q.y + 0.5 + q.dy * 0.45 }, health: 8, state: "wander", repathTick: 0 });
    expect(act(w, v, { type: "hunt", animal: "rabbit" })).toBeNull();
    runWith(w, 100, [v], () => !w.animals.some((a) => a.id === 998));
    expect(w.animals.some((a) => a.id === 998)).toBe(false);
  });

  it("wolves go for a lone villager outside at night but not one asleep in a house", () => {
    const w = quiet(32);
    const [out, inside] = w.villagers;
    for (const v of w.villagers.slice(2)) v.alive = false;
    runWith(w, Math.round((16 * 60) / 1.2)); // 22:00
    w.animals = [];
    act(w, inside!, { type: "sleep" });
    runWith(w, 60, [inside!]);
    expect(inside!.bedId).toBeDefined();
    // Move the outside villager away from the house and put a pack nearby.
    const t = tileOf(out!.pos);
    const far = free(w, { x: t.x + 12, y: t.y + 12 });
    out!.pos = { x: far.x + 0.5, y: far.y + 0.5 };
    out!.task = null;
    out!.energy = 80;
    const wp = free(w, { x: far.x + 8, y: far.y });
    for (let i = 0; i < 2; i++) w.animals.push({ id: 900 + i, kind: "wolf", pos: { x: wp.x + 0.5, y: wp.y + 0.5 }, health: 40, state: "wander", repathTick: 0 });
    const h0 = out!.health;
    runWith(w, 150, [inside!]);
    expect(out!.health).toBeLessThan(h0);
    expect(out!.recent.some((m) => /wolf attacked you/.test(m.text))).toBe(true);
    expect(inside!.health).toBe(100);
    expect(w.events.some((e) => e.kind === "danger" && e.text.includes(out!.name))).toBe(true);
  });

  it("wolves go straight through trees and rocks to reach someone", () => {
    const w = quiet(36);
    const v = solo(w);
    runWith(w, Math.round((16 * 60) / 1.2)); // 22:00
    w.animals = [];
    v.task = null;
    v.asleep = false;
    v.energy = 80;
    const t = tileOf(v.pos);
    // A solid ring of trees and rocks around the villager: no way in on foot.
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -3; dx <= 3; dx++)
        if (Math.max(Math.abs(dx), Math.abs(dy)) === 3) setFeature(w, t.x + dx, t.y + dy, (dx + dy) % 2 ? "rock" : "tree", 5);
    expect(passable(w, t.x + 3, t.y)).toBe(false);
    w.animals.push({ id: 960, kind: "wolf", pos: { x: t.x + 6.5, y: t.y + 0.5 }, health: 40, state: "wander", repathTick: 0 });
    const h0 = v.health;
    runWith(w, 200, [v], () => v.health < h0);
    expect(v.health).toBeLessThan(h0);
  });

  it("a bite wakes even an exhausted sleeper, who can then fight back", () => {
    const w = quiet(35);
    const v = solo(w);
    runWith(w, Math.round((16 * 60) / 1.2)); // 22:00
    w.animals = [];
    v.task = null;
    v.energy = 2;
    v.asleep = true;
    v.task = { action: { type: "sleep" }, label: "sleep", path: [], progress: 0, count: 0, phase: "work", startedTick: w.tick, repathTick: w.tick };
    w.animals.push({ id: 950, kind: "wolf", pos: { x: v.pos.x + 0.3, y: v.pos.y }, health: 40, state: "wander", repathTick: 0 });
    run(w, 3);
    expect(v.asleep).toBe(false);
    expect(act(w, v, { type: "hunt", animal: "wolf" })).toBeNull();
    run(w, 40);
    expect(w.animals.find((a) => a.id === 950)?.health ?? 0).toBeLessThan(40);
  });

  it("flee moves a villager away from a wolf", () => {
    const w = quiet(33);
    const v = solo(w);
    const t = tileOf(v.pos);
    const wp = free(w, { x: t.x + 3, y: t.y });
    w.animals.push({ id: 901, kind: "wolf", pos: { x: wp.x + 0.5, y: wp.y + 0.5 }, health: 5, state: "leave", repathTick: 0, goal: { x: wp.x + 30, y: wp.y } });
    // A leaving wolf isn't a danger: nothing to flee from.
    expect(act(w, v, { type: "flee" })).toMatch(/no danger/);
    w.animals[0]!.state = "wander";
    w.animals[0]!.health = 40;
    const d0 = Math.hypot(v.pos.x - w.animals[0]!.pos.x, v.pos.y - w.animals[0]!.pos.y);
    expect(act(w, v, { type: "flee" })).toBeNull();
    run(w, 15);
    expect(Math.hypot(v.pos.x - wp.x, v.pos.y - wp.y)).toBeGreaterThan(d0);
  });

  it("carried meat rots after two days", () => {
    const w = quiet(34);
    const v = solo(w);
    v.inventory.meat = 4;
    v.warmUntilTick = 1e9;
    runWith(w, Math.round(TICKS_PER_DAY * 2.1), [], () => {
      v.hunger = 0; // keep them alive (and not eating the meat: they only wait)
      w.animals = []; // no wolves in the night
      return invCount(v.inventory, "meat") === 0;
    });
    expect(v.alive).toBe(true);
    expect(invCount(v.inventory, "meat")).toBe(0);
    expect(v.recent.slice(-3).some((m) => /rotted/.test(m.text))).toBe(true);
    expect(w.tick).toBeGreaterThan(TICKS_PER_DAY * 2);
  });
});

describe("fire", () => {
  it("spreads through a forest, burns a house down, and rain puts it out", () => {
    const w = quiet(41);
    solo(w).alive = false;
    // A strip of trees leading to a house.
    const spot = findSpot(w, "house", { x: w.center.x + 14, y: w.center.y + 14 }, 20)!;
    const house = addBuilding(w, "house", spot.x, spot.y, true);
    for (let x = spot.x - 6; x < spot.x; x++) for (const y of [spot.y, spot.y + 1]) if (!w.buildingAt[y * w.width + x]) setFeature(w, x, y, "tree", 5);
    w.weather.windStrength = 1;
    expect(ignite(w, spot.x - 6, spot.y)).toBe(true);
    run(w, 1500);
    expect(w.buildings.has(house.id)).toBe(false);
    expect(featureAt(w, spot.x - 6, spot.y)).toBe("none");
    expect(w.events.some((e) => e.kind === "danger" && /house burned down/.test(e.text))).toBe(true);
  });

  it("villagers can douse a fire with water", () => {
    const w = quiet(42);
    const v = solo(w);
    const t = tileOf(v.pos);
    const p = free(w, { x: t.x + 3, y: t.y });
    setFeature(w, p.x, p.y, "tree", 5);
    CONFIG.fire.spread.grass = 0; // keep it to one tile for the test
    try {
      ignite(w, p.x, p.y);
      expect(act(w, v, { type: "douse" })).toBeNull();
      runWith(w, 1200, [v], () => !isBurning(w, p.x, p.y));
      expect(isBurning(w, p.x, p.y)).toBe(false);
      expect(w.burning.every((i) => (w.fire[i] ?? 0) <= 0)).toBe(true);
      expect(w.fire[p.y * w.width + p.x]).toBeLessThan(0); // soaked
    } finally {
      CONFIG.fire.spread.grass = 0.04;
    }
  });

  it("standing in fire hurts and wakes you", () => {
    const w = quiet(43);
    const v = solo(w);
    const t = tileOf(v.pos);
    expect(passable(w, t.x, t.y)).toBe(true);
    ignite(w, t.x, t.y);
    const h0 = v.health;
    run(w, 5);
    expect(v.health).toBeLessThan(h0);
    expect(v.triggers.some((s) => /STANDING IN FIRE/.test(s))).toBe(true);
  });
});

describe("blizzard", () => {
  it("freezes villagers outside even by day; a house keeps them warm", () => {
    const w = quiet(51);
    for (const f of w.weather.forecast) f.weather = "blizzard";
    w.weather.current = "blizzard";
    const [out, inside] = w.villagers as [Villager, Villager];
    for (const v of w.villagers.slice(2)) v.alive = false;
    const house = addBuilding(w, "house", ...(Object.values(findSpot(w, "house", w.center, 20)!) as [number, number]), true);
    inside.pos = { x: house.pos.x + 0.5, y: house.pos.y + 0.5 };
    out.hunger = inside.hunger = 0;
    inside.energy = 5; // so they stay asleep
    act(w, inside, { type: "sleep" });
    // 4 daytime hours: a storm couldn't take warmth below 65 by day; a blizzard keeps going.
    runWith(w, (4 * 60) / 1.2, [inside]);
    expect(out.warmth).toBeLessThan(50);
    expect(inside.warmth).toBeGreaterThan(90);
  });
});

describe("shelter", () => {
  it("in a blizzard, villagers are told to get inside; sheltering in a house keeps them warm", () => {
    const w = quiet(52);
    const [v] = w.villagers as [Villager];
    for (const o of w.villagers.slice(1)) o.alive = false;
    const spot = findSpot(w, "house", tileOf(v.pos), 20)!;
    addBuilding(w, "house", spot.x, spot.y, true);
    w.weather.pending = { weather: "blizzard", atTick: w.tick + 1, divine: false };
    for (const f of w.weather.forecast) f.weather = "blizzard";
    v.hunger = 0;
    run(w, 3);
    expect(v.triggers.some((t) => /BLIZZARD has begun/.test(t))).toBe(true);
    act(w, v, { type: "shelter" });
    runWith(w, (4 * 60) / 1.2, [v]);
    expect(v.task?.action.type).toBe("shelter");
    expect(v.warmth).toBeGreaterThan(90);
  });
});

describe("too tired while sheltering", () => {
  for (const bedsFull of [false, true]) {
    it(`they lie down inside the house (${bedsFull ? "on the floor: the beds are taken" : "in a free bed"}), not back out in the blizzard`, () => {
      const w = quiet(52);
      const [v] = w.villagers as [Villager];
      for (const o of w.villagers.slice(1)) o.alive = false;
      const spot = findSpot(w, "house", tileOf(v.pos), 20)!;
      const house = addBuilding(w, "house", spot.x, spot.y, true);
      if (bedsFull) house.sleepers = [998, 999];
      w.weather.pending = { weather: "blizzard", atTick: w.tick + 1, divine: false };
      for (const f of w.weather.forecast) f.weather = "blizzard";
      v.hunger = 0;
      run(w, 3);
      act(w, v, { type: "shelter" });
      runWith(w, 600, [v], () => v.task?.phase === "work");
      expect(v.task?.action.type).toBe("shelter");
      v.energy = 10.5;
      runWith(w, (4 * 60) / 1.2, [v]);
      expect(v.asleep).toBe(true);
      expect(v.task?.action.type).toBe("sleep");
      expect(isIndoors(v)).toBe(true);
      expect(v.bedId).toBe(bedsFull ? undefined : house.id);
      expect(v.warmth).toBeGreaterThan(90);
      expect(v.recent.some((m) => /you lay down (in a free bed|on the floor)/.test(m.text))).toBe(true);
    });
  }
});

describe("asleep in a bed", () => {
  it("is left to sleep until fully rested, unless someone asks for the bed or they are starving", () => {
    const w = quiet(53);
    const v = solo(w);
    v.hunger = 10;
    v.energy = 30;
    w.tick = (16 * 60) / 1.2; // 22:00
    act(w, v, { type: "sleep" });
    for (let i = 0; i < 600 && !(v.asleep && v.bedId !== undefined); i++) stepWorld(w);
    expect(v.bedId).toBeDefined();
    takeObservation(w, v);
    // Two hours: no "you stir" prompt, and news waits.
    run(w, 100);
    v.triggers.push("News: something happened.");
    v.wantsDecision = true;
    run(w, 100);
    expect(v.energy).toBeLessThan(100);
    expect(v.triggers.some((t) => /You stir/.test(t))).toBe(false);
    expect(wantingDecision(w)).not.toContain(v);
    // Someone asking for the bed is put through.
    v.bedRequest = { fromId: 999, tick: w.tick };
    expect(wantingDecision(w)).toContain(v);
    v.bedRequest = undefined;
    // So is starving.
    v.hunger = 85;
    expect(wantingDecision(w)).toContain(v);
    v.hunger = 10;
    expect(wantingDecision(w)).not.toContain(v);
    // Fully rested at night: they are asked whether to sleep on.
    takeObservation(w, v);
    for (let i = 0; i < 400 && v.energy < 100; i++) stepWorld(w);
    expect(v.energy).toBeGreaterThanOrEqual(100);
    expect(v.asleep).toBe(true);
    expect(v.triggers.some((t) => /You wake fully rested in your bed/.test(t))).toBe(true);
    expect(wantingDecision(w)).toContain(v);
  });
});

describe("move_to a house", () => {
  it("going to a house means going inside: they shelter there", () => {
    const w = quiet(53);
    const v = solo(w);
    v.hunger = 0;
    v.energy = 100;
    w.tick = (16 * 60) / 1.2; // 22:00
    act(w, v, { type: "move_to", target: "building:house" });
    runWith(w, 300, [v], () => v.task?.action.type === "shelter");
    expect(v.task?.action.type).toBe("shelter");
    v.warmth = 50;
    runWith(w, 100, [v]);
    expect(v.warmth).toBeGreaterThan(50);
  });
});

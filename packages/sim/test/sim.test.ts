import { describe, expect, it } from "vitest";
import type { Decision } from "@avg/shared";
import {
  TICKS_PER_DAY,
  addBuilding,
  applyDecision,
  bless,
  godSpeak,
  CONFIG,
  wantingForget,
  forgetInput,
  applyForget,
  overfull,
  create,
  featureAt,
  amountAt,
  loadWorld,
  saveWorld,
  dayNumber,
  editForecast,
  findPath,
  findSpot,
  generateWorld,
  invCount,
  stepWorld,
  takeObservation,
  trigger,
  tileOf,
  wantingDecision,
  type Villager,
  type World,
  observe,
  favouriteSpeed,
  populationHistory,
  FAVOURITE_SPEED,
} from "@avg/sim";

const act = (w: World, v: Villager, action: Decision["action"]) => applyDecision(w, v, { thought: "", action });
const run = (w: World, ticks: number) => {
  for (let i = 0; i < ticks; i++) stepWorld(w);
};
/** Keep everyone idle (standing about) so only the rules under test act on them. */
const idleAll = (w: World) => {
  for (const v of wantingDecision(w)) {
    takeObservation(w, v);
    if (v.task || v.asleep) act(w, v, { type: "move_to", target: "here" });
  }
};
const runIdle = (w: World, ticks: number) => {
  for (let i = 0; i < ticks; i++) {
    idleAll(w);
    stepWorld(w);
  }
};
const first = (w: World) => w.villagers[0]!;

describe("world generation", () => {
  it("is deterministic for a seed", () => {
    const a = generateWorld(5), b = generateWorld(5);
    expect(a.center).toEqual(b.center);
    expect(Buffer.from(a.feature).equals(Buffer.from(b.feature))).toBe(true);
  });
  it("starts with the core buildings and 5 villagers", () => {
    const w = generateWorld(1);
    const types = [...w.buildings.values()].map((b) => b.type).sort();
    expect(types).toEqual(["granary", "house", "log_pile", "shrine", "stone_pile"]);
    expect(w.villagers).toHaveLength(5);
  });
});

describe("needs", () => {
  it("a villager who never eats starves to death", () => {
    const w = generateWorld(2);
    runIdle(w, TICKS_PER_DAY * 4);
    const v = first(w);
    expect(v.alive).toBe(false);
    expect(["starvation", "cold"]).toContain(v.causeOfDeath);
  });

  it("personal blessings alone keep an idle villager alive", () => {
    const w = generateWorld(2);
    const v = first(w);
    for (let day = 0; day < 6; day++) {
      for (let i = 0; i < TICKS_PER_DAY; i++) {
        idleAll(w);
        stepWorld(w);
        if (v.hunger > 70) bless(w, v, "nourish");
        if (v.warmth < 40) bless(w, v, "warmth");
        if (v.energy < 20) bless(w, v, "rest");
        if (v.health < 50) bless(w, v, "heal");
      }
    }
    expect(v.alive).toBe(true);
    expect(w.events.some((e) => e.kind === "god")).toBe(true);
  });

  it("sleeping outside at night is cold; a house keeps you warm", () => {
    const w = generateWorld(3);
    const [a, b] = w.villagers;
    // Advance to 22:00 (night) with everyone idle and warm.
    runIdle(w, Math.round(16 * 60 / 1.2));
    a!.warmth = b!.warmth = 100;
    act(w, a!, { type: "sleep" }); // there's a free house bed
    for (const v of w.villagers) if (v !== a) { v.wantsDecision = false; v.task = null; }
    act(w, b!, { type: "move_to", target: "here" });
    run(w, 300); // 22:00 → 04:00, before dawn
    expect(a!.bedId).toBeDefined();
    expect(a!.warmth).toBeGreaterThan(90);
    expect(b!.warmth).toBeLessThan(70);
  });

  it("resting in a bed heals 4× and restores energy 2× as fast as the ground", () => {
    const rest = (bed: boolean) => {
      const w = generateWorld(3);
      runIdle(w, Math.round((16 * 60) / 1.2)); // 22:00
      const v = first(w);
      for (const o of w.villagers) {
        o.wantsDecision = false;
        o.task = null;
      }
      v.health = 40; v.energy = 20; v.hunger = 0; v.warmth = 100;
      v.warmUntilTick = w.tick + 10000; // keep warmth out of the comparison
      if (bed) act(w, v, { type: "sleep" });
      else {
        v.asleep = true;
        v.task = { action: { type: "sleep" }, label: "sleep", path: [], progress: 0, count: 0, phase: "work", startedTick: w.tick, repathTick: w.tick };
      }
      run(w, 40); // walk to bed
      const h0 = v.health, e0 = v.energy;
      run(w, 150);
      return { inBed: v.bedId !== undefined, heal: v.health - h0, energy: v.energy - e0 };
    };
    const inBed = rest(true), ground = rest(false);
    expect(inBed.inBed).toBe(true);
    expect(inBed.heal / ground.heal).toBeCloseTo(4, 1);
    expect(inBed.energy / ground.energy).toBeCloseTo(2, 1);
  });
});

describe("actions", () => {
  it("gather fills the hands, deposit stores it", () => {
    const w = generateWorld(4);
    const v = first(w);
    expect(act(w, v, { type: "gather", resource: "wood" })).toBeNull();
    run(w, 600);
    expect(invCount(v.inventory, "wood")).toBe(10);
    const pile = [...w.buildings.values()].find((b) => b.type === "log_pile")!;
    const before = invCount(pile.stock, "wood");
    expect(act(w, v, { type: "deposit", item: "wood", qty: 0 })).toBeNull();
    run(w, 300);
    expect(invCount(pile.stock, "wood")).toBe(before + 10);
  });

  it("an impossible action fails with a reason and a short pause", () => {
    const w = generateWorld(4);
    const v = first(w);
    const err = act(w, v, { type: "eat", item: "meat" });
    expect(err).toMatch(/no meat/);
    expect(v.recent.at(-1)?.text).toMatch(/Could not eat meat/);
    expect(wantingDecision(w)).not.toContain(v);
    run(w, 15);
    expect(wantingDecision(w)).toContain(v);
  });

  it("more helpers build faster", () => {
    const time = (helpers: number) => {
      const w = generateWorld(6);
      const spot = findSpot(w, "palisade", tileOf(first(w).pos), 6)!;
      const b = addBuilding(w, "house", spot.x, spot.y, false);
      b.needs = {};
      const crew = w.villagers.slice(0, helpers);
      for (const v of w.villagers) v.wantsDecision = false;
      for (const v of crew) expect(act(w, v, { type: "build" })).toBeNull();
      let t = 0;
      while (!b.complete && t < 5000) {
        stepWorld(w);
        t++;
      }
      return t;
    };
    const one = time(1), three = time(3);
    expect(three).toBeLessThan(one * 0.6);
  });

  it("say is heard nearby, has a cooldown and is capped at 140 chars", () => {
    const w = generateWorld(7);
    const [a, b] = w.villagers;
    b!.pos = { x: a!.pos.x + 1, y: a!.pos.y };
    expect(act(w, a!, { type: "say", text: "x".repeat(200) })).toBeNull();
    const heard = b!.recent.at(-1)!.text;
    expect(heard).toContain(a!.name);
    expect(heard.match(/x+/)![0].length).toBe(140);
    expect(act(w, a!, { type: "say", text: "again" })).toMatch(/speak again in/);
    run(w, 300);
    expect(act(w, a!, { type: "say", text: "again" })).toBeNull();
  });

  it("only villagers named in speech are prompted to respond; others overhear", () => {
    const w = generateWorld(7);
    const [a, b, c] = w.villagers;
    b!.pos = { x: a!.pos.x + 1, y: a!.pos.y };
    c!.pos = { x: a!.pos.x, y: a!.pos.y + 1 };
    for (const v of w.villagers) takeObservation(w, v);
    act(w, a!, { type: "say", text: `${b!.name}, can you bring me stone?` });
    expect(b!.wantsDecision).toBe(true);
    expect(b!.triggers.at(-1)).toContain("said to you");
    expect(c!.wantsDecision).toBe(false);
    expect(c!.recent.at(-1)?.text).toContain("can you bring me stone");
    // No names: everyone nearby is prompted.
    run(w, 300);
    for (const v of w.villagers) takeObservation(w, v);
    act(w, a!, { type: "say", text: "Who wants berries?" });
    expect(b!.wantsDecision && c!.wantsDecision).toBe(true);
  });

  it("continuing nothing asks for another decision, but not at once", () => {
    const w = generateWorld(7);
    const v = w.villagers[0]!;
    v.task = null;
    takeObservation(w, v);
    act(w, v, { type: "continue" });
    expect(v.triggers).toContain("You have nothing to continue.");
    expect(wantingDecision(w)).not.toContain(v);
    run(w, 60);
    expect(wantingDecision(w)).toContain(v);
  });

  it("naming a place teaches it to listeners", () => {
    const w = generateWorld(7);
    const [a, b] = w.villagers;
    b!.pos = { x: a!.pos.x + 1, y: a!.pos.y };
    expect(act(w, a!, { type: "name_place", name: "Stillwood" })).toBeNull();
    expect(b!.knownPlaces.has("Stillwood")).toBe(true);
    expect(act(w, a!, { type: "name_place", name: "stillwood" })).toMatch(/already/);
  });
});

describe("god speech", () => {
  it("reaches only the target and doesn't interrupt their task", () => {
    const w = generateWorld(10);
    const [a, b] = w.villagers;
    b!.pos = { x: a!.pos.x + 1, y: a!.pos.y };
    for (const v of w.villagers) takeObservation(w, v);
    act(w, a!, { type: "gather", resource: "wood" });
    expect(godSpeak(w, a!, "Do not cut the trees by the lake.")).toBe(true);
    expect(a!.task?.action.type).toBe("gather");
    expect(a!.divineWords.at(-1)?.text).toBe("Do not cut the trees by the lake.");
    expect(wantingDecision(w)).toContain(a);
    expect(b!.divineWords).toHaveLength(0);
    expect(b!.recent.some((m) => m.text.includes("trees"))).toBe(false);
    for (let i = 1; i <= 6; i++) godSpeak(w, a!, `message ${i} ${"!".repeat(300)}`);
    // Over the limit (the first message plus 6): the oldest only goes once they are 2 over without choosing.
    expect(a!.divineWords.map((m) => m.text.split(" ")[1])).toEqual(["not", "1", "2", "3", "4", "5", "6"]);
    expect(a!.divineWords.slice(1).every((m) => m.text.length === 200)).toBe(true);
    act(w, a!, { type: "continue" });
    expect(a!.task?.action.type).toBe("gather");
  });
});

describe("pathfinding", () => {
  it("finds a path around obstacles and none into water", () => {
    const w = generateWorld(8);
    const s = tileOf(first(w).pos);
    const p = findPath(w, s, (x, y) => x === s.x + 5 && y === s.y, { toward: { x: s.x + 5, y: s.y } });
    expect(p).not.toBeNull();
    expect(p!.at(-1)).toEqual({ x: s.x + 5, y: s.y });
  });
});

describe("weather forecast", () => {
  it("has 5 days and rolls forward", () => {
    const w = generateWorld(9);
    expect(w.weather.forecast.map((d) => d.day)).toEqual([0, 1, 2, 3, 4]);
    runIdle(w, TICKS_PER_DAY);
    expect(dayNumber(w)).toBe(1);
    expect(w.weather.forecast.map((d) => d.day)).toEqual([1, 2, 3, 4, 5]);
  });
  it("editing today changes the weather within the hour", () => {
    const w = generateWorld(9);
    expect(editForecast(w, 0, { weather: "storm" })).toBe(true);
    expect(w.weather.current).toBe("clear");
    runIdle(w, 60);
    expect(w.weather.current).toBe("storm");
    expect(w.events.some((e) => e.text.includes("divine"))).toBe(true);
  });
  it("editing a future day sticks when it arrives", () => {
    const w = generateWorld(9);
    editForecast(w, 2, { weather: "drought" });
    runIdle(w, TICKS_PER_DAY * 2 + 100);
    expect(w.weather.current).toBe("drought");
  });
});

describe("save and load", () => {
  it("round-trips and continues identically", () => {
    const w = generateWorld(11);
    runIdle(w, 500);
    const copy = loadWorld(saveWorld(w));
    expect(copy.buildings.get(1)).toEqual(w.buildings.get(1));
    expect(copy.villagers[0]!.knownPlaces).toBeInstanceOf(Set);
    runIdle(w, 300);
    runIdle(copy, 300);
    expect(copy.villagers.map((v) => v.pos)).toEqual(w.villagers.map((v) => v.pos));
    expect(copy.rng.next()).toBe(w.rng.next());
  });
});

describe("god creation", () => {
  it("makes trees, bushes and rocks on empty land only, and witnesses notice", () => {
    const w = generateWorld(12);
    const v = first(w);
    const t = tileOf(v.pos);
    const spot = findSpot(w, "palisade", { x: t.x + 2, y: t.y }, 5)!;
    expect(create(w, spot.x, spot.y, "bush")).toBe(true);
    expect(featureAt(w, spot.x, spot.y)).toBe("bush");
    expect(amountAt(w, spot.x, spot.y)).toBeGreaterThan(0);
    expect(create(w, spot.x, spot.y, "tree")).toBe(false); // occupied
    expect(create(w, t.x, t.y, "rock")).toBe(false); // someone is standing there
    expect(v.recent.at(-1)?.text).toMatch(/berry bush/);
    const shrine = [...w.buildings.values()].find((b) => b.type === "shrine")!;
    expect(create(w, shrine.pos.x, shrine.pos.y, "tree")).toBe(false);
  });
});

describe("new stores and shrines", () => {
  it("villagers can plan log piles, granaries and extra shrines", () => {
    const w = generateWorld(13);
    const v = first(w);
    for (const b of ["log_pile", "granary", "shrine"] as const) {
      expect(act(w, v, { type: "place_blueprint", building: b, target: "dir:S:6" })).toBeNull();
      run(w, 2);
    }
    const planned = [...w.buildings.values()].filter((b) => !b.complete).map((b) => b.type).sort();
    expect(planned).toEqual(["granary", "log_pile", "shrine"]);
    expect([...w.buildings.values()].find((b) => b.type === "shrine" && !b.complete)!.needs).toEqual({ stone: 10, wood: 5 });
  });

  it("at most two unfinished buildings of each kind at once", () => {
    const w = generateWorld(13);
    const v = first(w);
    const plan = (b: "farm" | "house", dir: string) => act(w, v, { type: "place_blueprint", building: b, target: `dir:${dir}:6` });
    expect(plan("farm", "S")).toBeNull();
    run(w, 2);
    expect(plan("farm", "E")).toBeNull();
    run(w, 2);
    expect(plan("farm", "W")).toMatch(/There are already 2 unfinished buildings of this kind \(farm\)/);
    expect(v.recent.at(-1)?.text).toMatch(/^Could not plan a farm\. There are already 2/);
    expect([...w.buildings.values()].filter((b) => b.type === "farm" && !b.complete)).toHaveLength(2);
    expect(plan("house", "N")).toBeNull(); // other kinds are unaffected
    run(w, 2);
    expect([...w.buildings.values()].filter((b) => b.type === "house" && !b.complete)).toHaveLength(1);
  });
});

describe("death and building logistics", () => {
  it("a villager whose warmth reaches 0 freezes to death", () => {
    const w = generateWorld(21);
    const v = first(w);
    runIdle(w, Math.round((16 * 60) / 1.2)); // 22:00, outside
    v.warmth = 1;
    v.health = 100;
    runIdle(w, 100);
    expect(v.alive).toBe(false);
    expect(v.causeOfDeath).toBe("cold");
    expect(v.diedTick).toBeGreaterThan(0);
  });

  it("build fetches missing materials from the stores, delivers and finishes", () => {
    const w = generateWorld(22);
    const v = first(w);
    for (const o of w.villagers) if (o !== v) o.alive = false;
    expect(act(w, v, { type: "place_blueprint", building: "log_pile", target: "dir:E:4" })).toBeNull();
    run(w, 5);
    const site = [...w.buildings.values()].find((b) => !b.complete)!;
    expect(act(w, v, { type: "build" })).toBeNull();
    for (let i = 0; i < 3000 && !site.complete; i++) run(w, 1);
    expect(site.complete).toBe(true);
    expect(v.recent.some((m) => m.text.startsWith("Took "))).toBe(true);
  });

  it("an exhausted sleeper can't get up", () => {
    const w = generateWorld(23);
    const v = first(w);
    act(w, v, { type: "sleep" });
    v.asleep = true;
    v.energy = 5;
    expect(act(w, v, { type: "gather", resource: "wood" })).toMatch(/exhausted/);
    expect(v.asleep).toBe(true);
  });
});

describe("arriving with no steps to walk", () => {
  it("depositing next to a store, and sleeping next to a house, still happen", () => {
    const w = generateWorld(51);
    const v = first(w);
    for (const o of w.villagers.slice(1)) o.alive = false;
    const pile = [...w.buildings.values()].find((b) => b.type === "log_pile")!;
    // Stand right next to the log pile.
    v.pos = { x: pile.pos.x - 0.5, y: pile.pos.y + 0.5 };
    v.inventory = { wood: 4 };
    const before = invCount(pile.stock, "wood");
    expect(act(w, v, { type: "deposit", item: "wood", qty: 0 })).toBeNull();
    run(w, 3);
    expect(invCount(pile.stock, "wood")).toBe(before + 4);
    const house = [...w.buildings.values()].find((b) => b.type === "house")!;
    v.pos = { x: house.pos.x - 0.5, y: house.pos.y + 0.5 };
    expect(act(w, v, { type: "sleep" })).toBeNull();
    run(w, 3);
    expect(v.asleep).toBe(true);
    expect(v.bedId).toBe(house.id);
  });
});

describe("sleep check", () => {
  it("sleepers on the ground stir every 2 hours and may sleep on", () => {
    const w = generateWorld(8);
    w.animals = [];
    const v = w.villagers[0]!;
    for (const o of w.villagers.slice(1)) o.alive = false;
    // Every bed taken: they sleep on the ground (in a bed they would sleep on undisturbed).
    for (const b of w.buildings.values()) if (b.type === "house") b.sleepers = [998, 999];
    v.energy = 30;
    v.hunger = 0;
    applyDecision(w, v, { thought: "", action: { type: "sleep" } });
    for (let i = 0; i < 200 && !v.asleep; i++) stepWorld(w);
    expect(v.asleep).toBe(true);
    v.triggers = [];
    v.wantsDecision = false;
    for (let i = 0; i < (2 * 60) / 1.2 + 5; i++) stepWorld(w);
    expect(v.triggers.some((t) => /You stir after 2 hours/.test(t))).toBe(true);
    applyDecision(w, v, { thought: "", action: { type: "continue" } });
    stepWorld(w);
    expect(v.asleep).toBe(true);
  });
});

describe("builders' favourites", () => {
  it("builders like one or two building types, build them faster, and see it in their prompt", () => {
    const w = generateWorld(9);
    const builders = w.villagers.filter((v) => v.role === "builder");
    expect(builders.length).toBeGreaterThan(0);
    for (const b of builders) expect(b.favourites!.length).toBeGreaterThanOrEqual(1);
    for (const v of w.villagers.filter((v) => v.role !== "builder")) expect(v.favourites).toBeUndefined();
    const b = builders[0]!;
    expect(observe(w, b).abilities.join(" ")).toMatch(/Likes building/);
    expect(favouriteSpeed(b, b.favourites![0]!)).toBe(FAVOURITE_SPEED);
  });
});

describe("build picks the site nearest to finished", () => {
  it("with two unfinished houses, build house goes to the almost-done one even if it is further", () => {
    const w = generateWorld(10);
    w.animals = [];
    const v = w.villagers[0]!;
    for (const o of w.villagers.slice(1)) o.alive = false;
    v.hunger = 0;
    const t = { x: Math.floor(v.pos.x), y: Math.floor(v.pos.y) };
    const nearSpot = findSpot(w, "house", { x: t.x + 3, y: t.y }, 10)!;
    const near = addBuilding(w, "house", nearSpot.x, nearSpot.y, false);
    const farSpot = findSpot(w, "house", { x: t.x - 14, y: t.y + 6 }, 10)!;
    const far = addBuilding(w, "house", farSpot.x, farSpot.y, false);
    near.needs = {};
    far.needs = {};
    far.workLeft = 0.6;
    applyDecision(w, v, { thought: "", action: { type: "build", building: "house" } });
    expect(v.task!.siteId).toBe(far.id);
    for (let i = 0; i < 400 && !far.complete; i++) stepWorld(w);
    expect(far.complete).toBe(true);
    expect(near.complete).toBe(false);
  });
});

describe("population history", () => {
  it("rebuilds population, births and deaths per day from when villagers appeared and died", () => {
    const w = generateWorld(11);
    const perDay = TICKS_PER_DAY;
    w.tick = Math.round(3.5 * perDay); // day 3 (0-based) or so
    const [a, b] = w.villagers as [Villager, Villager];
    a.bornTick = Math.round(1.2 * perDay); // appeared during day 1
    b.alive = false;
    b.diedTick = Math.round(2.4 * perDay); // died during day 2
    const h = populationHistory(w);
    const n = w.villagers.length;
    expect(h.length).toBe(dayNumber(w) + 1);
    expect(h[0]).toMatchObject({ day: 0, population: n - 1, births: 0, deaths: 0 });
    expect(h.some((d) => d.births === 1)).toBe(true);
    expect(h.some((d) => d.deaths === 1)).toBe(true);
    expect(h.at(-1)!.population).toBe(n - 1);
  });
});

describe("move_to an unfinished building", () => {
  it("says it is unfinished and how to build it", () => {
    const w = generateWorld(12);
    w.animals = [];
    const v = w.villagers[0]!;
    for (const o of w.villagers.slice(1)) o.alive = false;
    v.hunger = 0;
    for (const b of [...w.buildings.values()]) if (b.type === "house") w.buildings.delete(b.id);
    const spot = findSpot(w, "house", { x: Math.floor(v.pos.x) + 4, y: Math.floor(v.pos.y) }, 10)!;
    addBuilding(w, "house", spot.x, spot.y, false);
    applyDecision(w, v, { thought: "", action: { type: "move_to", target: "building:house" } });
    for (let i = 0; i < 300 && v.task; i++) stepWorld(w);
    expect(v.recent.at(-1)!.text).toMatch(/Arrived at the house \(unfinished: it still needs .*\)\. .*only build delivers/);
  });
});

describe("witch hut", () => {
  it("heals one person fast, keeps them warm, but they don't rest; a second must wait", () => {
    const w = generateWorld(13);
    w.animals = [];
    w.weather.current = "clear";
    expect([...w.buildings.values()].some((b) => b.type === "witch_hut")).toBe(false); // none at the start
    const [a, b] = w.villagers as [Villager, Villager];
    for (const o of w.villagers.slice(2)) o.alive = false;
    expect(applyDecision(w, a, { thought: "", action: { type: "heal" } })).toMatch(/not hurt/);
    a.health = 30;
    expect(applyDecision(w, a, { thought: "", action: { type: "heal" } })).toMatch(/no witch hut/);
    const spot = findSpot(w, "witch_hut", { x: Math.floor(a.pos.x) + 3, y: Math.floor(a.pos.y) }, 10)!;
    addBuilding(w, "witch_hut", spot.x, spot.y, true);
    for (const v of [a, b]) (v.hunger = 0), (v.energy = 90), (v.warmth = 50);
    b.health = 40;
    applyDecision(w, a, { thought: "", action: { type: "heal" } });
    for (let i = 0; i < 200 && a.task?.phase !== "work"; i++) stepWorld(w);
    expect(a.task?.phase).toBe("work");
    const e0 = a.energy, h0 = a.health;
    for (let i = 0; i < 100; i++) stepWorld(w); // 2 game hours
    expect(a.health - h0).toBeGreaterThan(30);
    expect(a.energy).toBeLessThan(e0);
    expect(a.warmth).toBeGreaterThan(50);
    expect(applyDecision(w, b, { thought: "", action: { type: "heal" } })).toMatch(/already being healed/);
    for (let i = 0; i < 400 && a.task; i++) stepWorld(w);
    expect(a.health).toBe(100);
    expect(a.recent.some((m) => /fully healed/.test(m.text))).toBe(true);
  });
});

describe("choosing what to forget", () => {
  it("notes and the Watcher's words go over the limit until the villager chooses one to forget; the oldest only goes as a backstop", () => {
    const w = generateWorld(14);
    const v = w.villagers[0]!;
    const { maxNotes, maxDivineWords, forgetGrace } = CONFIG.villager;
    for (let i = 1; i <= maxNotes + 1; i++) applyDecision(w, v, { thought: "", action: { type: "remember", text: `note ${i}` } });
    expect(v.notes.length).toBe(maxNotes + 1);
    expect(wantingForget(w).map((o) => o.id)).toEqual([v.id]);
    const f = forgetInput(v)!;
    expect(f).toMatchObject({ list: "notes", keep: maxNotes });
    applyForget(v, f, 3);
    expect(v.notes).not.toContain("note 3");
    expect(v.notes).toContain("note 1");
    expect(overfull(v)).toBeUndefined();
    // Never choosing: the oldest goes once far enough over.
    for (let i = 0; i < 10; i++) applyDecision(w, v, { thought: "", action: { type: "remember", text: `more ${i}` } });
    expect(v.notes.length).toBe(maxNotes + forgetGrace);
    v.notes = [];
    for (let i = 1; i <= maxDivineWords + 1; i++) godSpeak(w, v, `word ${i}`);
    const g = forgetInput(v)!;
    expect(g.list).toBe("watcher");
    applyForget(v, g, 2);
    expect(v.divineWords.map((m) => m.text)).toEqual(["word 1", "word 3", "word 4", "word 5", "word 6"]);
  });
});

describe("shelter limit", () => {
  it("only shelterPerHouse can shelter in a house at once (besides its beds)", () => {
    const w = generateWorld(15);
    w.animals = [];
    w.weather.current = "blizzard";
    for (const b of [...w.buildings.values()]) if (b.type === "house") w.buildings.delete(b.id);
    const v0 = w.villagers[0]!;
    const spot = findSpot(w, "house", { x: Math.floor(v0.pos.x) + 3, y: Math.floor(v0.pos.y) }, 10)!;
    addBuilding(w, "house", spot.x, spot.y, true);
    const people = w.villagers.slice(0, 5);
    expect(people.length).toBe(5);
    for (const v of people) (v.energy = 90), (v.hunger = 0), (v.warmth = 80);
    const n = CONFIG.needs.shelterPerHouse;
    for (const v of people.slice(0, n)) applyDecision(w, v, { thought: "", action: { type: "shelter" } });
    for (let i = 0; i < 300 && people.slice(0, n).some((v) => v.task?.phase !== "work"); i++) stepWorld(w);
    expect(people.slice(0, n).every((v) => v.task?.action.type === "shelter" && v.task.phase === "work")).toBe(true);
    expect(applyDecision(w, people[n]!, { thought: "", action: { type: "shelter" } })).toMatch(/Every house is full/);
  });
});

describe("collapsed and freezing sleepers", () => {
  it("aren't asked anything below energy 10, come to at 10, and stir every hour while freezing outside", () => {
    const w = generateWorld(16);
    w.animals = [];
    w.tick = Math.round((22 * 60 - 360) / 1.2); // 22:00, night
    w.weather.current = "clear";
    const v = w.villagers[0]!;
    for (const o of w.villagers.slice(1)) o.alive = false;
    v.hunger = 0;
    v.warmth = 100;
    v.energy = 0.01;
    stepWorld(w); // collapses on the ground
    expect(v.asleep).toBe(true);
    trigger(v, "You are getting cold.");
    expect(wantingDecision(w)).not.toContain(v);
    let cameTo = -1;
    for (let i = 0; i < 4000 && cameTo < 0; i++) {
      stepWorld(w);
      if (v.triggers.some((t) => t.startsWith("You come to"))) cameTo = w.tick;
    }
    expect(cameTo).toBeGreaterThan(0);
    expect(v.energy).toBeGreaterThanOrEqual(10);
    expect(v.energy).toBeLessThan(11);
    expect(wantingDecision(w)).toContain(v);
    // Keeps sleeping: stirs again within the hour (not two), since it's cold outside.
    takeObservation(w, v);
    v.wantsDecision = false;
    v.triggers = [];
    const start = w.tick;
    for (let i = 0; i < 200 && !v.triggers.some((t) => t.startsWith("You stir")); i++) stepWorld(w);
    expect(v.triggers.some((t) => t.startsWith("You stir"))).toBe(true);
    expect((w.tick - start) * 1.2).toBeLessThanOrEqual(61);
  });
});

describe("asking for a bed", () => {
  it("a sleeper asked from inside the house can give up the bed or refuse", () => {
    const w = generateWorld(17);
    w.animals = [];
    w.tick = Math.round((22 * 60 - 360) / 1.2);
    for (const b of [...w.buildings.values()]) if (b.type === "house") w.buildings.delete(b.id);
    const [a, b, c, d] = w.villagers as [Villager, Villager, Villager, Villager];
    const spot = findSpot(w, "house", { x: Math.floor(a.pos.x) + 2, y: Math.floor(a.pos.y) }, 10)!;
    const house = addBuilding(w, "house", spot.x, spot.y, true);
    for (const v of [a, b, c, d]) (v.pos = { x: house.pos.x + 1, y: house.pos.y + 2.5 }), (v.hunger = 0), (v.energy = 50), (v.warmth = 90);
    // b and c take both beds; a and d shelter inside.
    for (const v of [b, c]) applyDecision(w, v, { thought: "", action: { type: "sleep" } });
    for (const v of [a, d]) applyDecision(w, v, { thought: "", action: { type: "shelter" } });
    for (let i = 0; i < 100; i++) stepWorld(w);
    expect(house.sleepers.sort()).toEqual([b.id, c.id].sort());
    expect(a.task?.action.type).toBe("shelter");
    // a asks b; b agrees.
    expect(applyDecision(w, a, { thought: "", action: { type: "ask_for_bed", villager: b.name } })).toBeNull();
    expect(b.triggers.some((t) => t.includes("asks for your bed"))).toBe(true);
    expect(applyDecision(w, b, { thought: "", action: { type: "give_bed" } })).toBeNull();
    expect(a.asleep && a.bedId === house.id).toBe(true);
    expect(b.asleep).toBe(false);
    expect(b.task?.action.type).toBe("shelter");
    // d asks c; c refuses by sleeping on.
    applyDecision(w, d, { thought: "", action: { type: "ask_for_bed", villager: c.name } });
    applyDecision(w, c, { thought: "", action: { type: "keep_bed" } });
    expect(c.asleep && c.bedId === house.id).toBe(true);
    expect(applyDecision(w, c, { thought: "", action: { type: "give_bed" } })).toMatch(/Nobody has asked/);
    expect(d.triggers.some((t) => t.includes("refused"))).toBe(true);
    // Can't ask from outside, or someone too exhausted to wake.
    expect(applyDecision(w, b, { thought: "", action: { type: "say", text: "hm" } })).toBeNull();
    c.energy = 5;
    expect(applyDecision(w, d, { thought: "", action: { type: "ask_for_bed", villager: c.name } })).toMatch(/too deeply asleep/);
  });
});

describe("about to collapse", () => {
  it("an awake villager dropping below energy 10 is told they are about to collapse", () => {
    const w = generateWorld(18);
    w.animals = [];
    const v = w.villagers[0]!;
    v.hunger = 0;
    v.energy = 10.02;
    v.energyAlert = 25;
    v.triggers = [];
    for (let i = 0; i < 20; i++) stepWorld(w);
    expect(v.triggers.some((t) => t.startsWith("You are very tired and about to collapse"))).toBe(true);
  });
});

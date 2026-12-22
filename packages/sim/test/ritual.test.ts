import { describe, expect, it } from "vitest";
import {
  CONFIG,
  TICKS_PER_DAY,
  addBuilding,
  applyDecision,
  checkProposal,
  findSpot,
  generateWorld,
  livingVillagers,
  observe,
  resolveRitual,
  ritualInfo,
  scriptedDecide,
  stepWorld,
  type Villager,
  type World,
} from "@avg/sim";

const calm = (seed: number) => {
  const w = generateWorld(seed);
  w.animals = [];
  return w;
};
const attend = (w: World, v: Villager) => expect(applyDecision(w, v, { thought: "", action: { type: "attend_ritual" } })).toBeNull();
const run = (w: World, ticks: number, until?: () => boolean) => {
  for (let i = 0; i < ticks && !until?.(); i++) stepWorld(w);
};
const proposal = { name: "Brannoc", personality:
    "A cheerful giant from the river bend who sings while he works. He is gentle with children and animals but sharp with anyone who wastes food, because he remembers the hungry winter that took his mother. He talks to the river as if it could hear him.", work: "farming" as const, strength: "farming" as const, weakness: "walking" as const };

describe("the shrine ritual", () => {
  it("the first two at the shrine become founders, once a day", () => {
    const w = calm(81);
    const [a, b, c] = w.villagers;
    attend(w, a!);
    attend(w, b!);
    attend(w, c!);
    run(w, 300, () => !!w.ritual);
    expect(w.ritual).toBeDefined();
    expect(w.ritual!.founders).toHaveLength(2);
    expect(w.events.some((e) => e.kind === "ritual" && /began the ritual/.test(e.text))).toBe(true);
    // Only one ritual a day.
    expect(ritualInfo(w).held).toBe(true);
  });

  it("approval brings the agreed villager to the shrine; the founders feel blessed", () => {
    const w = calm(82);
    const [a, b] = w.villagers;
    attend(w, a!);
    attend(w, b!);
    run(w, 300, () => !!w.ritual);
    const before = livingVillagers(w).length;
    const nv = resolveRitual(w, "approved", proposal)!;
    expect(nv.name).toBe("Brannoc");
    expect(nv.role).toBe("farmer");
    expect(nv.skills).toEqual({ farming: 1.2, walking: 0.8 });
    expect(livingVillagers(w).length).toBe(before + 1);
    expect(w.ritual).toBeUndefined();
    expect(a!.task).toBeNull();
    expect(a!.reflections.at(-1)).toMatchObject({ kind: "blessing" });
    expect(w.events.some((e) => e.kind === "birth")).toBe(true);
    // The new person's name is now taken.
    expect(checkProposal(w, proposal)).toMatch(/taken/);
  });

  it("a denial creates nobody and the founders reflect on the refusal", () => {
    const w = calm(83);
    const [a, b] = w.villagers;
    attend(w, a!);
    attend(w, b!);
    run(w, 300, () => !!w.ritual);
    const before = livingVillagers(w).length;
    expect(resolveRitual(w, "denied", proposal)).toBeUndefined();
    expect(livingVillagers(w).length).toBe(before);
    expect(b!.reflections.at(-1)).toMatchObject({ kind: "refusal" });
  });

  it("can be held in the afternoon, only once that day, and again the next day", () => {
    const w = calm(87);
    const [a, b, c, d] = w.villagers;
    w.tick = 450; // day 0, 15:00
    attend(w, a!);
    attend(w, b!);
    run(w, 300, () => !!w.ritual);
    expect(w.ritual).toBeDefined();
    resolveRitual(w, "denied", proposal);
    expect(applyDecision(w, c!, { thought: "", action: { type: "attend_ritual" } })).toMatch(/Every shrine has held its ritual today/);
    w.tick = TICKS_PER_DAY + 200; // the next day
    attend(w, c!);
    attend(w, d!);
    run(w, 300, () => !!w.ritual);
    expect(w.ritual).toBeDefined();
  });

  it("a second shrine can hold its own ritual the same day", () => {
    const w = calm(88);
    const [a, b, c, d] = w.villagers;
    attend(w, a!);
    attend(w, b!);
    run(w, 300, () => !!w.ritual);
    const first = w.ritual!.shrineId;
    resolveRitual(w, "denied", proposal);
    // The village's only shrine is used up for today.
    expect(applyDecision(w, c!, { thought: "", action: { type: "attend_ritual" } })).toMatch(/Every shrine/);
    const t = findSpot(w, "shrine", w.center, 15)!;
    const second = addBuilding(w, "shrine", t.x, t.y, true);
    expect(ritualInfo(w).shrinesFree).toBe(1);
    attend(w, c!);
    attend(w, d!);
    expect(c!.task!.buildingId).toBe(second.id);
    run(w, 400, () => !!w.ritual);
    expect(w.ritual?.shrineId).toBe(second.id);
    expect(second.id).not.toBe(first);
  });

  it("someone alone waits a while, then gives up", () => {
    const w = calm(84);
    const [a] = w.villagers;
    attend(w, a!);
    run(w, TICKS_PER_DAY / 4);
    expect(w.ritual).toBeUndefined();
    expect(a!.task).toBeNull();
    expect(a!.recent.some((m) => /Nobody else came/.test(m.text))).toBe(true);
    // Any time of day will do.
    expect(applyDecision(w, a!, { thought: "", action: { type: "attend_ritual" } })).toBeNull();
  });

  it("checks proposals: name, length", () => {
    const w = calm(85);
    expect(checkProposal(w, proposal)).toBeNull();
    expect(checkProposal(w, { ...proposal, name: "two words" })).toMatch(/not a name/);
    expect(checkProposal(w, { ...proposal, name: w.villagers[0]!.name })).toMatch(/taken/);
    expect(checkProposal(w, { ...proposal, personality: "word ".repeat(CONFIG.ritual.maxProposalWords) })).toMatch(/fewer/);
    expect(checkProposal(w, { ...proposal, weakness: "farming" })).toMatch(/different/);
  });

  it("scripted villagers go to the ritual when there is food and a spare bed", () => {
    const w = calm(86);
    const t = findSpot(w, "house", w.center, 12)!;
    addBuilding(w, "house", t.x, t.y, true);
    addBuilding(w, "house", findSpot(w, "house", w.center, 12)!.x, findSpot(w, "house", w.center, 12)!.y, true);
    const granary = [...w.buildings.values()].find((b) => b.type === "granary")!;
    granary.stock.grain = 200;
    const builder = w.villagers.find((v) => v.role === "builder")!;
    const d = scriptedDecide(observe(w, builder), builder.role);
    expect(d.action.type).toBe("attend_ritual");
  });
});

describe("faith", () => {
  it("founders span devout to doubting", async () => {
    const { describeFaith } = await import("@avg/sim");
    const w = calm(90);
    const faiths = w.villagers.map((v) => v.faith).sort();
    expect(faiths).toEqual(["devout", "doubting", "faithful", "faithful", "practical"]);
    expect(describeFaith("devout")).toMatch(/matters deeply/);
  });
});

describe("expansionist", () => {
  it("one founder is an expansionist, who feels the urge to go to the shrine even with no food in store", () => {
    const w = calm(61);
    const exp = w.villagers.filter((v) => v.drive === "expansionist");
    expect(exp.length).toBe(1);
    // No food at all: nothing stops anyone choosing a ritual.
    for (const b of w.buildings.values()) if (b.type === "granary") b.stock = {};
    for (const v of w.villagers) v.inventory = {};
    expect(observe(w, w.villagers[0]!).village.foodDays).toBe(0);
    w.tick = 100; // 08:00
    for (const v of w.villagers) (v.triggers = []), (v.hunger = 0), (v.energy = 90);
    run(w, 20);
    expect(exp[0]!.triggers.some((t) => /long for the village to grow/.test(t))).toBe(true);
    const others = w.villagers.filter((v) => v !== exp[0]);
    expect(others.some((v) => v.triggers.some((t) => /shrine/.test(t)))).toBe(false);
    expect(observe(w, exp[0]!).drive).toMatch(/Expansionist/);
  });
});

describe("blizzard-wary", () => {
  const isWorried = (v: Villager) => v.triggers.some((t) => /worry about a blizzard/.test(t));
  const morning = (w: World) => {
    w.tick = 100; // 08:00
    w.weather.current = "clear";
    for (const v of w.villagers) (v.triggers = []), (v.hunger = 0), (v.energy = 90), (v.lastUrgeTick = undefined);
  };

  it("one founder, never the expansionist, worries while some would be left outside, and is at ease once all fit", () => {
    const w = calm(61);
    const wary = w.villagers.filter((v) => v.drive === "blizzard_wary");
    expect(wary.length).toBe(1);
    expect(w.villagers.filter((v) => v.drive === "expansionist").length).toBe(1);
    expect(observe(w, wary[0]!).drive).toMatch(/keeps 4 people safe/);
    // One house for five people: one is left out.
    morning(w);
    run(w, 20);
    expect(wary[0]!.triggers.find((t) => /worry/.test(t))).toMatch(/room for only 4 of the 5 people, so 1 would be left outside.*place_blueprint house/);
    expect(w.villagers.filter(isWorried)).toEqual(wary);
    // Not again until 2 hours (100 ticks) later.
    wary[0]!.triggers = [];
    run(w, 60);
    expect(isWorried(wary[0]!)).toBe(false);
    // A house under way: they are pointed at it.
    const spot = findSpot(w, "house", w.center, 20)!;
    const house = addBuilding(w, "house", spot.x, spot.y, false);
    morning(w);
    run(w, 20);
    expect(wary[0]!.triggers.find((t) => /worry/.test(t))).toMatch(/unfinished house/);
    // Finished: room for eight.
    house.complete = true;
    morning(w);
    run(w, 20);
    expect(w.villagers.some(isWorried)).toBe(false);
  });
});

describe("two shrines", () => {
  it("a villager goes to the shrine where someone is already waiting, and leaves a used one", () => {
    const w = calm(62);
    w.tick = 100;
    const s1 = [...w.buildings.values()].find((b) => b.type === "shrine")!;
    const spot = findSpot(w, "shrine", { x: s1.pos.x - 12, y: s1.pos.y + 8 }, 20)!;
    const s2 = addBuilding(w, "shrine", spot.x, spot.y, true);
    for (const v of w.villagers) (v.hunger = 0), (v.energy = 100);
    const [a, b] = w.villagers as [Villager, Villager];
    expect(ritualInfo(w)).toMatchObject({ shrines: 2, shrinesFree: 2 });
    // a waits at the far shrine.
    a.pos = { x: s2.pos.x - 1, y: s2.pos.y + 0.5 };
    attend(w, a);
    expect(a.task!.buildingId).toBe(s2.id);
    run(w, 30, () => a.task?.arrivedTick !== undefined);
    // b stands next to the other shrine, but joins a.
    b.pos = { x: s1.pos.x - 1, y: s1.pos.y + 0.5 };
    attend(w, b);
    expect(b.task!.buildingId).toBe(s2.id);
    // If s2 is used up before b gets there, b goes on to s1.
    s2.ritualDay = Math.floor((CONFIG.time.startMinute + w.tick * 1.2) / 1440);
    run(w, 400, () => b.task?.buildingId === s1.id && b.task.arrivedTick !== undefined);
    expect(b.task?.buildingId).toBe(s1.id);
  });
});

describe("shrine visits", () => {
  it("walking to a shrine with move_to says to use attend_ritual; shrines are not capped", () => {
    const w = calm(63);
    const v = w.villagers[0]!;
    v.hunger = 0;
    applyDecision(w, v, { thought: "", action: { type: "move_to", target: "building:shrine" } });
    run(w, 300, () => v.task === null);
    expect(v.recent.some((m) => /Just standing here does nothing.*attend_ritual/.test(m.text))).toBe(true);
    // No cap: more shrines can always be planned.
    const plan = () => applyDecision(w, v, { thought: "", action: { type: "place_blueprint", building: "shrine", target: "dir:S:6" } });
    expect(plan()).toBeNull();
  });
});

describe("ritual start", () => {
  it("starts the moment the second person arrives; waiters aren't asked to change plans; walking to a waiter hints", () => {
    const w = calm(64);
    w.tick = 100;
    const [a, b, c] = w.villagers as [Villager, Villager, Villager];
    for (const v of w.villagers) (v.hunger = 0), (v.energy = 100);
    attend(w, a);
    run(w, 400, () => a.task?.arrivedTick !== undefined);
    a.triggers = [];
    a.wantsDecision = false;
    a.lastDecisionTick = w.tick;
    // c walks to a, not to the ritual (c starts close by).
    c.pos = { x: a.pos.x + 3, y: a.pos.y };
    applyDecision(w, c, { thought: "", action: { type: "move_to", target: `villager:${a.name}` } });
    run(w, 150, () => c.task === null);
    expect(c.recent.some((m) => /waiting at the shrine for the ritual.*attend_ritual/.test(m.text))).toBe(true);
    a.lastDecisionTick = w.tick - 1000; // long since they last decided
    run(w, 2);
    expect(a.triggers.some((t) => /busy .* for a while/.test(t))).toBe(false);
    b.pos = { x: a.pos.x + 2, y: a.pos.y };
    // b joins properly: the ritual starts on arrival.
    attend(w, b);
    let started = -1;
    for (let i = 0; i < 400 && !w.ritual; i++) {
      stepWorld(w);
      if (b.task?.arrivedTick !== undefined && started < 0) started = w.tick;
    }
    expect(w.ritual?.founders).toEqual([a.id, b.id]);
    expect(w.tick - (b.task?.arrivedTick ?? w.tick)).toBeLessThanOrEqual(1);
  });
});

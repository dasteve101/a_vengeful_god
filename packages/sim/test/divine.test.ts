import { describe, expect, it } from "vitest";
import {
  applyReflection,
  dayNumber,
  editForecast,
  bless,
  damage,
  featureAt,
  findSpot,
  generateWorld,
  invCount,
  isBurning,
  isNight,
  loadWorld,
  saveWorld,
  smite,
  stepWorld,
  takeReflection,
  tileOf,
  wantingReflection,
  type Villager,
  type World,
} from "@avg/sim";

const hurt = (w: World) => (v: Villager, n: number, cause: string) => damage(w, v, n, cause);
const calm = (seed: number) => {
  const w = generateWorld(seed);
  w.animals = [];
  return w;
};

describe("smiting", () => {
  it("lightning on a villager hurts them; witnesses see a punishment and will reflect", () => {
    const w = calm(61);
    const [a, b] = w.villagers;
    b!.pos = { x: a!.pos.x + 3, y: a!.pos.y };
    expect(smite(w, "lightning", a!.pos, hurt(w))).toBe(true);
    expect(a!.health).toBeLessThanOrEqual(30);
    expect(a!.reflections[0]).toMatchObject({ kind: "punishment", role: "target" });
    expect(a!.reflections[0]!.text).toMatch(/hit YOU/);
    expect(b!.reflections[0]).toMatchObject({ kind: "punishment", role: "witness" });
    expect(b!.reflections[0]!.text).toContain(a!.name);
    expect(wantingReflection(w)).toContain(b);
  });

  it("striking a wolf that is attacking someone is protection", () => {
    const w = calm(62);
    const v = w.villagers[0]!;
    w.animals.push({ id: 700, kind: "wolf", pos: { x: v.pos.x + 2, y: v.pos.y }, health: 40, state: "hunt", targetId: v.id, repathTick: 0 });
    smite(w, "lightning", { x: v.pos.x + 2, y: v.pos.y }, hurt(w));
    expect(w.animals.some((a) => a.id === 700)).toBe(false);
    expect(v.health).toBe(100);
    expect(v.reflections.at(-1)).toMatchObject({ kind: "protection", role: "target" });
    expect(v.reflections.at(-1)!.text).toMatch(/wolf that was attacking YOU/);
  });

  it("a meteor destroys buildings and their contents and leaves a crater", () => {
    const w = calm(63);
    const granary = [...w.buildings.values()].find((b) => b.type === "granary")!;
    for (const v of w.villagers) v.pos = { x: granary.pos.x + 15, y: granary.pos.y + 15 };
    const c = { x: granary.pos.x + 1, y: granary.pos.y + 1 };
    smite(w, "meteor", c, hurt(w));
    expect(w.buildings.has(granary.id)).toBe(false);
    expect(w.events.some((e) => /granary was smashed/.test(e.text))).toBe(true);
    expect(featureAt(w, Math.floor(c.x), Math.floor(c.y))).toBe("rock");
  });

  it("fire sets things alight; famine rots stored food and blights crops", () => {
    const w = calm(64);
    const v = w.villagers[0]!;
    const t = tileOf(v.pos);
    const spot = findSpot(w, "palisade", { x: t.x + 5, y: t.y }, 6)!;
    expect(smite(w, "fire", { x: spot.x + 0.5, y: spot.y + 0.5 }, hurt(w))).toBe(true);
    expect(isBurning(w, spot.x, spot.y)).toBe(true);
    const granary = [...w.buildings.values()].find((b) => b.type === "granary")!;
    const before = invCount(granary.stock, "berries");
    smite(w, "famine", w.center, hurt(w));
    expect(invCount(granary.stock, "berries")).toBeLessThan(before * 0.5);
    expect(w.villagers.every((x) => x.reflections.some((r) => /Blight/.test(r.text)))).toBe(true);
  });

  it("a drought set in today's forecast arrives within an hour, without telling the villagers", () => {
    const w = calm(65);
    editForecast(w, dayNumber(w), { weather: "drought", windStrength: 0.5 });
    for (let i = 0; i < 60; i++) stepWorld(w);
    expect(w.weather.current).toBe("drought");
    expect(w.villagers.some((v) => v.reflections.length || v.triggers.some((t) => /sky|drought/i.test(t)))).toBe(false);
  });
});

describe("reflection", () => {
  it("blessings queue reflections; a reflection becomes a belief, and can revise one", () => {
    const w = calm(66);
    const v = w.villagers[0]!;
    v.recent.push({ tick: w.tick, text: "Watched the sunrise at the shrine." });
    bless(w, v, "heal");
    const input = takeReflection(w, v)!;
    expect(input.kind).toBe("blessing");
    expect(input.role).toBe("target");
    expect(input.before.join(" ")).toMatch(/sunrise at the shrine/);
    applyReflection(w, v, { interpretation: "God liked my offering.", belief: { text: "Offering berries earns God's healing.", confidence: 60 }, replaces: 0 });
    expect(v.beliefs).toHaveLength(1);
    applyReflection(w, v, { interpretation: "It was the berries.", belief: { text: "God loves berry offerings.", confidence: 80 }, replaces: 1 });
    expect(v.beliefs).toHaveLength(1);
    expect(v.beliefs[0]!.text).toBe("God loves berry offerings.");
    expect(w.events.some((e) => e.kind === "belief" && e.text.includes(v.name))).toBe(true);
  });
});

describe("beliefs", () => {
  const think = (w: World, v: Villager, text: string, confidence: number, replaces = 0) => applyReflection(w, v, { interpretation: "", belief: { text, confidence }, replaces });

  it("the same belief is never held twice, however it is punctuated", () => {
    const w = calm(66);
    const v = w.villagers[0]!;
    think(w, v, "The Watcher guards the shrine.", 60);
    think(w, v, "The Watcher hates idlers.", 50);
    w.tick++;
    think(w, v, "The Watcher guards the shrine", 75);
    w.tick++;
    think(w, v, "The watcher guards the shrine!", 80, 2); // must not push out the one about idlers
    expect(v.beliefs.map((b) => [b.text, b.confidence])).toEqual([["The watcher guards the shrine!", 80], ["The Watcher hates idlers.", 50]]);
    expect(w.events.filter((e) => e.kind === "belief")).toHaveLength(2);
  });

  it("at most four are held: the weakest goes", () => {
    const w = calm(66);
    const v = w.villagers[0]!;
    [70, 20, 60, 50, 40].forEach((c, i) => think(w, v, `Belief ${"abcde"[i]}.`, c));
    expect(v.beliefs.map((b) => b.confidence)).toEqual([70, 60, 50, 40]);
  });

  it("older saves are tidied when loaded", () => {
    const w = calm(66);
    w.villagers[0]!.beliefs = Array.from({ length: 7 }, (_, i) => ({ text: `The Watcher guards the shrine${i % 2 ? "." : ""}`, confidence: 70 + i, tick: i }));
    w.villagers[1]!.beliefs = Array.from({ length: 6 }, (_, i) => ({ text: `Belief ${"abcdef"[i]}`, confidence: 10 * i, tick: i }));
    const l = loadWorld(saveWorld(w));
    expect(l.villagers[0]!.beliefs.map((b) => b.confidence)).toEqual([76]);
    expect(l.villagers[1]!.beliefs.map((b) => b.confidence)).toEqual([20, 30, 40, 50]);
  });
});

describe("several acts at once", () => {
  it("are all thought about in one go, the latest last", () => {
    const w = calm(66);
    const v = w.villagers[0]!;
    bless(w, v, "heal");
    w.tick += 50;
    bless(w, v, "warmth");
    const [first, second] = v.reflections.map((r) => r.text);
    const input = takeReflection(w, v)!;
    expect(input.event).toBe(second);
    expect(input.earlier).toHaveLength(1);
    expect(input.earlier[0]).toMatchObject({ event: first, minutesAgo: 60 });
    expect(input.before).not.toContain(first);
    expect(v.reflections).toHaveLength(0);
    expect(takeReflection(w, v)).toBeUndefined();
  });
});

describe("night reminders", () => {
  it("come once an hour, and only the latest waits to be read", () => {
    const w = calm(66);
    const v = w.villagers[0]!;
    v.energy = 100;
    while (!isNight(w)) w.tick++;
    let given = 0, last = "";
    for (let i = 0; i < 150; i++) {
      Object.assign(v, { warmth: 100, hunger: 0, energy: 100, asleep: false });
      stepWorld(w);
      const up = v.triggers.filter((t) => t.includes("you are still up"));
      expect(up.length).toBeLessThanOrEqual(1);
      if (up[0] && up[0] !== last) given++, (last = up[0]);
    }
    expect(given).toBe(3); // 150 ticks are 3 hours
  });
});

describe("collapse and hunger", () => {
  it("collapsing from exhaustion or fainting with hunger may be taken as a slight punishment", () => {
    const w = calm(95);
    const [a, b] = w.villagers;
    a!.energy = 0.01;
    b!.hunger = 89.99;
    for (let i = 0; i < 3; i++) stepWorld(w);
    expect(a!.asleep).toBe(true);
    expect(a!.reflections.at(-1)).toMatchObject({ kind: "punishment", uncertain: true });
    expect(a!.reflections.at(-1)!.text).toMatch(/collapsed from exhaustion/);
    expect(b!.fainted).toBe(true);
    expect(b!.reflections.at(-1)).toMatchObject({ kind: "punishment", uncertain: true });
    expect(b!.recent.at(-1)!.text).toMatch(/faint with hunger/);
  });
});

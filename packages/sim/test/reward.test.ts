import { describe, expect, it } from "vitest";
import { RewardTracker, TICKS_PER_DAY, applyDecision, generateWorld, scriptedDecide, stepWorld, takeObservation, wantingDecision, type World } from "@avg/sim";

const run = (w: World, r: RewardTracker, ticks: number) => {
  for (let i = 0; i < ticks; i++) {
    for (const v of wantingDecision(w)) applyDecision(w, v, scriptedDecide(takeObservation(w, v), v.role));
    stepWorld(w);
    r.update(w);
  }
};

describe("reward", () => {
  it("scores survival per person-day, and each villager's preferred work and items", () => {
    const w = generateWorld(70);
    w.animals = [];
    const r = new RewardTracker(w);
    run(w, r, TICKS_PER_DAY);
    const s = r.summary();
    // Five people for a day: about five person-days.
    expect(s.personDays).toBeGreaterThan(4.5);
    expect(s.village).toBeCloseTo(s.personDays, 0);
    const cutter = s.villagers.find((v) => v.work === "woodcutting")!;
    expect(cutter.preferredHours).toBeGreaterThan(0);
    expect(cutter.preferredItems).toBeGreaterThan(0);
    expect(cutter.reward).toBeGreaterThan(0);
    expect(r.hourly.length).toBe(24);
    expect(r.toGo(0, cutter.id).self).toBeGreaterThan(0);
  });

  it("a death costs the village, and a newcomer earns a birth", () => {
    const w = generateWorld(71);
    w.animals = [];
    const r = new RewardTracker(w);
    run(w, r, 10);
    const before = r.villageReward;
    w.villagers[0]!.alive = false;
    run(w, r, 1);
    expect(r.deaths).toBe(1);
    expect(r.villageReward - before).toBeLessThan(-9);
    w.villagers.push({ ...w.villagers[1]!, id: 999, name: "Newcomer", inventory: {}, recent: [], triggers: [] });
    run(w, r, 1);
    expect(r.births).toBe(1);
  });
});

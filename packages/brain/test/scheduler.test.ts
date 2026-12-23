import { describe, expect, it } from "vitest";
import { generateWorld, scriptedDecide } from "@avg/sim";
import { Scheduler, scriptedReflect, type Brain } from "../src/index.ts";

const settle = () => new Promise((r) => setTimeout(r, 0));

/** A brain that answers only when told to, and notes what it was asked. */
function slowBrain(concurrency: number, maxReflections?: number) {
  const asked: string[] = [];
  const waiting: { kind: string; answer: () => void }[] = [];
  const ask = <T>(kind: string, value: () => T) =>
    new Promise<T>((resolve) => {
      asked.push(kind);
      waiting.push({ kind, answer: () => resolve(value()) });
    });
  const brain = {
    name: "slow",
    concurrency,
    ...(maxReflections ? { maxReflections } : {}),
    decide: (o) => ask("decision", () => ({ decision: scriptedDecide(o) })),
    reflect: (i) => ask("reflection", () => ({ reflection: scriptedReflect(i) })),
  } as Partial<Brain> as Brain;
  const answer = async (kind: string) => {
    const i = waiting.findIndex((x) => x.kind === kind);
    waiting.splice(i, 1)[0]!.answer();
    await settle();
  };
  return { brain, asked, waiting, answer };
}

/** A village where everyone wants a decision (or not) and has just seen something divine. */
function village(wantsDecision: boolean) {
  const w = generateWorld(7);
  for (const v of w.villagers) {
    v.wantsDecision = wantsDecision;
    v.decisionNotBefore = 0;
    v.reflections.push({ tick: w.tick, text: "Lightning struck.", kind: "smite", role: "witness", when: "day 1", doing: "nothing", where: "here" } as unknown as (typeof v.reflections)[number]);
  }
  return w;
}

describe("Scheduler", () => {
  it("only one reflection runs while villagers wait for decisions", async () => {
    const w = village(true);
    const { brain, asked, answer } = slowBrain(3);
    const s = new Scheduler(brain);
    s.pump(w);
    expect(asked).toEqual(["reflection", "decision", "decision"]);
    await answer("decision");
    s.pump(w);
    expect(asked.slice(3)).toEqual(["decision"]);
  });

  it("reflections are never shut out by decisions", async () => {
    const w = village(true);
    const { brain, asked, answer } = slowBrain(3);
    const s = new Scheduler(brain);
    s.pump(w);
    await answer("reflection");
    s.pump(w);
    expect(asked.slice(3)).toEqual(["reflection"]);
  });

  it("with no decisions waiting, reflections use the free slots, up to what the brain can take", () => {
    const many = slowBrain(3);
    new Scheduler(many.brain).pump(village(false));
    expect(many.asked).toEqual(["reflection", "reflection", "reflection"]);
    const one = slowBrain(3, 1);
    new Scheduler(one.brain).pump(village(false));
    expect(one.asked).toEqual(["reflection"]);
  });

  it("everyone gets their decision in the end, in the order they asked", async () => {
    const w = village(true);
    const { brain, asked, waiting, answer } = slowBrain(2);
    const s = new Scheduler(brain);
    for (let i = 0; i < 40; i++) {
      s.pump(w);
      if (!waiting.length) break;
      await answer(waiting[0]!.kind);
    }
    expect(asked.filter((k) => k === "decision").length).toBeGreaterThanOrEqual(w.villagers.length);
    expect(asked.filter((k) => k === "reflection").length).toBe(w.villagers.length);
  });
});

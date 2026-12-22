import { describe, expect, it } from "vitest";
import { newsOf } from "../src/stream.ts";
import { parseDecision } from "../src/schema.ts";

const told = () => new Map<string, { line: string; turn: number }>();
const END = "Choose your next action.";

describe("what a streaming villager is told", () => {
  it("says everything once, then only what changed", () => {
    const t = told();
    const a = ["NOW: day 1", "BUILDINGS: house 1", "YOU SEE: tree x3", END];
    expect(newsOf(a, t, 0, 0)).toEqual(a);
    expect(newsOf(["NOW: day 1", "BUILDINGS: house 1", "YOU SEE: tree x2", END], t, 1, 0)).toEqual(["NOW: day 1", "YOU SEE: tree x2", END]);
  });

  it("repeats a fact once the turn that held it has been dropped", () => {
    const t = told();
    const lines = ["BUILDINGS: house 1", END];
    newsOf(lines, t, 0, 0);
    expect(newsOf(lines, t, 5, 0)).toEqual([END]);
    expect(newsOf(lines, t, 6, 1)).toEqual(lines);
    expect(newsOf(lines, t, 7, 1)).toEqual([END]);
  });

  it("says when a passing danger is over, once", () => {
    const t = told();
    newsOf(["FIRE: 3 tiles burning", END], t, 0, 0);
    expect(newsOf([END], t, 1, 0)).toEqual(["FIRE: none now.", END]);
    expect(newsOf([END], t, 2, 0)).toEqual([END]);
  });
});

describe("text cut to a length", () => {
  it("never keeps half an emoji", () => {
    const d = parseDecision({ thought: "x".repeat(119) + "🙂 more", say: "🙂".repeat(80), action: { type: "wait", seconds: 1 } });
    expect(d.thought).toBe("x".repeat(119));
    expect(d.say).toBe("🙂".repeat(70));
  });
});

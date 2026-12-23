import { afterEach, describe, expect, it, vi } from "vitest";
import { addBuilding, dayNumber, findSpot, generateWorld, loadWorld, observe, remember, saveWorld, type Villager, type World } from "@avg/sim";
import { CHAT_SYSTEM_PROMPT, COMPACT_MESSAGE, ChatBrain, SYSTEM_PROMPT, identityBlock, mergeMemory, nextTurn, newMind, parseDecision, reflectionMessage, stateBlock } from "../src/index.ts";

const info = { model: "test", slots: 3, ctxPerSlot: 8000, vision: false, thinking: false };
type Sent = { messages: { role: string; content: string }[]; id_slot: number };

/** A stand-in for llama-server: records what it is sent, and reports as many tokens used as told to. */
function server(opts: { used: () => number; action?: () => object; fail?: () => boolean }) {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Sent;
    if (opts.fail?.()) return new Response("down", { status: 503 });
    sent.push(body);
    const compact = body.messages.at(-1)!.content === COMPACT_MESSAGE;
    const reply = compact ? { happened: "We built a house.", people: [{ name: "Maren", about: "Promised me stone." }], lessons: [], plan: "Build a farm." } : { thought: "t", say: "", action: opts.action?.() ?? { type: "gather", resource: "wood" } };
    return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }], timings: { prompt_n: opts.used(), cache_n: 0, predicted_n: 0 } });
  });
  return sent;
}
afterEach(() => vi.unstubAllGlobals());

describe("shrines", () => {
  it("villagers are told how many are free, how many are used, and which", () => {
    const [w, v] = village();
    expect(stateBlock(observe(w, v))).toMatch(/RITUAL: the shrine can still hold a ritual today/);
    const first = [...w.buildings.values()].find((b) => b.type === "shrine")!;
    const spot = findSpot(w, "shrine", w.center, 8)!;
    addBuilding(w, "shrine", spot.x, spot.y, true);
    expect(stateBlock(observe(w, v))).toMatch(/RITUAL: 2 of 2 shrines can still hold a ritual today \(/);
    first.ritualDay = dayNumber(w);
    const text = stateBlock(observe(w, v));
    expect(text).toMatch(/RITUAL: 1 of 2 shrines can still hold a ritual today; 1 has been used/);
    expect(text).toMatch(/shrine \d+ \w+ \[ritual used today\]/);
    expect(text).toMatch(/shrine \d+ \w+ \[ritual still free today\]/);
  });
});

describe("the player's name", () => {
  it("is the Watcher in everything villagers are told, never God", () => {
    const [w, v] = village();
    v.divineWords.push({ tick: w.tick, text: "Build a farm." });
    const obs = observe(w, v);
    const act = { event: "Lightning struck a tree.", role: "witness", kind: "punishment", minutesAgo: 0, before: [], when: "12:00", doing: "resting", where: "at home", earlier: [], obs } as const;
    const chat = nextTurn(obs, newMind()).text;
    expect(chat).toMatch(/^THE WATCHER HAS SPOKEN TO YOU: "Build a farm\."$/m);
    const all = [SYSTEM_PROMPT, CHAT_SYSTEM_PROMPT, COMPACT_MESSAGE, identityBlock(obs), chat, reflectionMessage({ ...act, earlier: [], before: [] }), reflectionMessage({ ...act, earlier: [], before: [], uncertain: true })];
    for (const text of all) expect(text).not.toMatch(/\bgods?\b/i);
  });
});

describe("food", () => {
  it("they are told they are full, then not that hungry, then hungry", () => {
    const [w, v] = village();
    for (const [hunger, word] of [[0, "full"], [19, "full"], [20, "not that hungry"], [34, "not that hungry"], [35, "hungry"]] as const) {
      v.hunger = hunger;
      expect(stateBlock(observe(w, v))).toContain(`YOU: hunger ${hunger} (${word}),`);
    }
  });

  it("villagers are warned at half a day of food or less, again if it runs low again, and not once there is more", () => {
    const [w, v] = village();
    const warning = /VILLAGE: .*Granaries are critically low, not enough food for today\. Some will starve\./;
    const granary = [...w.buildings.values()].find((b) => b.type === "granary")!;
    // One grain is 18 hunger, and each person needs 40 a day.
    const days = (d: number) => (granary.stock = { grain: Math.round((d * 40 * w.villagers.length) / 18) });
    const m = newMind();
    const told = () => {
      const o = observe(w, v);
      const turn = nextTurn(o, m);
      m.told = turn.told;
      m.nextTurn++;
      return { text: turn.text, days: o.village.foodDays };
    };
    for (const [d, warned] of [[2, false], [0.5, true], [0.7, false], [0, true]] as const) {
      days(d);
      const t = told();
      expect(t.days).toBeCloseTo(d, 0.5);
      expect(warning.test(t.text)).toBe(warned);
    }
  });
});

const village = (): [World, Villager] => {
  const w = generateWorld(61);
  return [w, w.villagers[0]!];
};

describe("a villager's chat", () => {
  it("only grows: every request starts with the whole of the one before it", async () => {
    const sent = server({ used: () => 100 });
    const [w, v] = village();
    const brain = new ChatBrain("http://x", info);
    for (let i = 0; i < 4; i++) {
      w.tick += 10;
      remember(w, v, `Event ${i}.`);
      await brain.decide(observe(w, v), v);
    }
    for (let i = 1; i < sent.length; i++) expect(sent[i]!.messages.slice(0, sent[i - 1]!.messages.length)).toEqual(sent[i - 1]!.messages);
    // Each event is told once, in the turn after it happened.
    const last = sent.at(-1)!.messages.map((m) => m.content);
    for (let i = 0; i < 4; i++) expect(last.filter((c) => c.includes(`Event ${i}.`)).length).toBe(1);
    expect(last.at(-1)).toMatch(/SINCE YOUR LAST CHOICE:\n- \[\d\d:\d\d\] Event 3\./);
    expect(last.at(-1)).not.toMatch(/BUILDINGS:/); // unchanged
    expect(new Set(sent.map((s) => s.id_slot)).size).toBe(1);
  });

  it("is compacted when full: the start stays as it was, the memory replaces all but the last turns", async () => {
    let used = 100;
    const sent = server({ used: () => used });
    const [w, v] = village();
    const brain = new ChatBrain("http://x", info);
    for (let i = 0; i < 6; i++) {
      w.tick += 10;
      if (i === 5) used = 6100; // over three quarters
      await brain.decide(observe(w, v), v);
    }
    used = 100;
    await brain.decide(observe(w, v), v);
    const [compact, after] = sent.slice(-2) as [Sent, Sent];
    expect(compact.messages.at(-1)!.content).toBe(COMPACT_MESSAGE);
    expect(compact.messages.length).toBe(1 + 6 * 2 + 1);
    expect(after.messages[0]).toEqual(sent[0]!.messages[0]); // rules and identity, untouched
    expect(after.messages.length).toBe(1 + 3 * 2 + 1);
    expect(after.messages[1]!.content).toMatch(/^YOUR MEMORY OF EARLIER.*\nWhat happened:\n- day 1, \d\d:\d\d: We built a house\.\nPeople:\n- Maren: Promised me stone\.\nWhat you meant to do next: Build a farm\.\n\n/);
    expect(after.messages.at(-1)!.content).toMatch(/BUILDINGS:/); // told again: the turn that said so is gone
  });

  it("is compacted earlier at bedtime", async () => {
    const [w, v] = village();
    let action: object = { type: "gather", resource: "wood" };
    const sleepy = server({ used: () => 12_800, action: () => action as { type: string } });
    const brain = new ChatBrain("http://x", { ...info, ctxPerSlot: 16_384 });
    for (let i = 0; i < 8; i++) await brain.decide(observe(w, v), v);
    expect(v.mind!.memory).toBeUndefined(); // 78% full: not yet
    action = { type: "sleep" };
    await brain.decide(observe(w, v), v);
    await vi.waitFor(() => expect(v.mind!.memory).toBeDefined());
    expect(sleepy.filter((s) => s.messages.at(-1)!.content === COMPACT_MESSAGE).length).toBe(1);
  });

  it("memory grows by what is new; the plan is always the latest", () => {
    const a = mergeMemory(undefined, { happened: "Built a house.", people: [{ name: "Maren", about: "Kind." }, { name: "Hanne", about: "Me." }], lessons: ["Empty my hands first before gathering."], plan: "Farm." }, "Hanne", "day 1");
    const b = mergeMemory(a, { happened: "Maren died.", people: [{ name: "Maren", about: "Died of cold." }], lessons: ["I must empty both hands before gathering."], plan: "" }, "Hanne", "day 2");
    expect(b).toEqual({ diary: [{ when: "day 1", text: "Built a house." }, { when: "day 2", text: "Maren died." }], people: { Maren: "Died of cold." }, lessons: ["I must empty both hands before gathering."], plan: "" });
    let m = b;
    for (let i = 3; i < 20; i++) m = mergeMemory(m, { happened: `Thing${"abcdefghijklmnopqrstuvwxyz"[i]}.`, people: [], lessons: [], plan: "" }, "Hanne", `day ${i}`);
    expect(m.diary.length).toBe(8);
    expect(m.people).toEqual({ Maren: "Died of cold." });
  });

  it("a failed request leaves the chat as it was, so nothing goes untold", async () => {
    let down = false;
    const sent = server({ used: () => 100, fail: () => down });
    const [w, v] = village();
    const brain = new ChatBrain("http://x", info);
    await brain.decide(observe(w, v), v);
    w.tick += 10;
    remember(w, v, "A wolf bit you.");
    down = true;
    await expect(brain.decide(observe(w, v), v)).rejects.toThrow(/503/);
    down = false;
    await brain.decide(observe(w, v), v);
    expect(sent.at(-1)!.messages.length).toBe(4);
    expect(sent.at(-1)!.messages.at(-1)!.content).toMatch(/A wolf bit you\./);
  });

  it("a model that takes images gets a picture with the newest message only, explained at the start", async () => {
    const sent = server({ used: () => 100 });
    const [w, v] = village();
    const brain = new ChatBrain("http://x", { ...info, vision: true });
    brain.view = () => "data:image/png;base64,AAAA";
    for (let i = 0; i < 3; i++) await brain.decide(observe(w, v), v);
    const last = sent.at(-1)!.messages;
    expect(last[0]!.content).toMatch(/THE PICTURE: what you can see, 10 tiles in every direction/);
    expect(last.map((m) => typeof m.content !== "string")).toEqual([false, false, false, false, false, true]);
  });

  it("is saved with the village", async () => {
    server({ used: () => 100 });
    const [w, v] = village();
    await new ChatBrain("http://x", info).decide(observe(w, v), v);
    expect(loadWorld(saveWorld(w)).villagers[0]!.mind).toEqual(v.mind);
  });

  it("leaves out their own words and repeats, and keeps what others say", () => {
    const [w, v] = village();
    for (const t of ['You said: "Hello."', 'Maren said: "Bring me stone?"', "Arrived at here.", "Woke up fully rested."]) remember(w, v, t);
    v.triggers = ["Finished: Woke up fully rested."];
    const { text } = nextTurn(observe(w, v), newMind());
    expect(text).toMatch(/Bring me stone/);
    expect(text).not.toMatch(/Hello|Arrived at here/);
    expect(text.match(/Woke up fully rested/g)!.length).toBe(1);
  });

  it("waiting is not something they can choose", () => {
    expect(CHAT_SYSTEM_PROMPT).toMatch(/^- continue: keep doing/m);
    expect(CHAT_SYSTEM_PROMPT).not.toMatch(/^- wait/m);
    expect(() => parseDecision({ thought: "", say: "", action: { type: "wait", seconds: 5 } })).toThrow(/unknown action/);
  });

  it("the rules don't offer notes, which they don't need", () => {
    expect(CHAT_SYSTEM_PROMPT).not.toMatch(/remember \{text\}/);
    expect(CHAT_SYSTEM_PROMPT).toMatch(/one long conversation/);
  });
});

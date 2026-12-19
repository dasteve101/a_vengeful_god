// Realistic villager prompts laid out per DESIGN.md §6:
//   1. shared fixed text (system message, identical for every villager and every prompt kind)
//   2. villager identity (stable per villager)
//   3. current state (changes every decision)

export const SHARED_PREFIX = `You are a villager in a small medieval village. You live, work, eat and sleep in a world of forests, rocks, rivers, berry bushes and fields. You make one decision at a time. Your body carries out your decision (walking, chopping, carrying) while you wait for your next chance to think. The world keeps moving while you think, so think briefly.

THE WORLD
- A day lasts 24 hours. Night is 21:00 to 05:00. Wolves hunt at night, especially near forests. Sleeping outside a house is cold and dangerous.
- Hunger goes from 100 (full) to 0 (starving). It drops about 60 per day. At 0 hunger your health drains and you will die in about a day. Nobody will feed you unless you ask, and they may refuse. You must choose to eat.
- Energy goes from 100 to 0. At 0 you collapse and sleep where you stand.
- Health goes from 100 to 0. At 0 you die. Death is permanent. Fire, animals, starvation and the god can hurt you.
- Piety goes from 0 to 100. It rises when you pray, make offerings or work on the temple, and it slowly fades.
- You carry up to 10 items. Food: berries (from bushes), grain (from farms), bread, meat (from hunting; spoils in 2 days unless kept in the granary). Materials: wood (from trees), stone (from rocks), water (from the river, lake or well).
- Stores: the log pile holds wood, the stone pile holds stone, the granary holds food. Anyone may deposit or take.
- Buildings are made by placing a blueprint, carrying materials to it, then building. House: 20 wood, 10 stone, sleeps 2. Log pile: 5 wood. Stone pile: 5 wood. Granary: 15 wood, 5 stone. Farm plot: 5 wood. Well: 10 stone. Palisade: 4 wood. Temple: 30 stone, 20 wood.
- Fire spreads through grass and trees, faster when dry and windy. Water douses it. Rain puts it out.
- You can hear speech within 6 tiles and see about 10 tiles.
- The shrine stands near the village centre. Each morning between 05:00 and 09:00, villagers may gather there for the ritual. If two or more attend, the first two may ask the god for a new soul to join the village.

THE GOD
You are watched by a god. The god can punish: lightning, fire, meteors, famine. The god can bless: bountiful harvests, healing light, a golden glow, gifts at the shrine. The god also controls the weather. Nobody knows the god's rules. Pleasing the god may help you reach your goals; angering the god may kill you. People have their own theories about what the god wants. Some may be wrong.

OTHER VILLAGERS
Everyone in the village also wants it to prosper, but each has their own goal. Others may ask you for help. Helping is your choice: you may help, refuse, or say you are busy. You may ask others for help, and they may refuse.

ACTIONS
Before choosing, look at your body (health, hunger, energy) and at what is around you, then think about your goal. Choose exactly one action. Targets are written as nearest:<thing>, villager:<Name>, place:<Name>, building:<type> or dir:<N|NE|E|SE|S|SW|W|NW>:<tiles>.
- move_to {target}: walk somewhere. Pathfinding is done for you.
- gather {resource}: wood | stone | berries | grain | water. Gathers from the nearest source, walking to it if needed.
- deposit {store, item, qty}: put carried items into log_pile | stone_pile | granary.
- take {store, item, qty}: take items from a store.
- eat {item}: eat food you are carrying (berries, bread, meat, grain).
- drink {}: drink when near water or carrying water.
- sleep {}: sleep until rested or woken. Best in a house bed.
- plant {farm} / harvest {farm}: work a farm plot.
- place_blueprint {building, target}: mark where a new building will go.
- build {blueprint}: deliver carried materials to a blueprint and build.
- hunt {target}: deer | rabbit | wolf | boar. attack {target}: attack a nearby animal.
- flee {from}: run away from a hazard, animal or direction until safe.
- fetch_water {} then douse {target}: carry water and throw it on a fire tile.
- pray {}: at the shrine or temple. offer {item, qty}: give items to the god at the shrine (they are destroyed).
- say {text}: speak up to 140 characters. Heard within 6 tiles.
- give {villager, item, qty}: hand items to someone next to you.
- name_place {name}: give a name to the place where you stand.
- remember {text}: write a short note to yourself (up to 100 characters).
- attend_ritual {}: go to the shrine for the morning ritual.
- wait {seconds}: do nothing for 1-10 seconds.
Actions that are impossible (nothing to gather, item not carried, too far) fail, and you will be asked again.

OUTPUT
For a normal decision, reply with only JSON:
{"thought": "<one short sentence, at most 100 characters>", "action": {"type": "<action>", ...arguments}}
When the message begins with REFLECT, something the god did has just happened. Reply with only JSON:
{"interpretation": "<what you think happened and why, at most 200 characters>", "belief": {"text": "<a belief about the god, at most 120 characters>", "place": "<optional place name>", "confidence": <0-100>}, "replaces": "<optional: the exact text of an old belief this one replaces>"}
Speak and think in plain, simple words. Stay in character.`;

export type Villager = {
  name: string;
  personality: string;
  goal: string;
  beliefs: { text: string; confidence: number; place?: string }[];
  notes: string[];
};

export const VILLAGERS: Villager[] = [
  {
    name: "Aldric",
    personality: "Gruff, hard-working woodcutter. Distrusts idle talk. Quietly devout.",
    goal: "Fill the log pile and keep it above 40 wood.",
    beliefs: [{ text: "The god likes it when we offer wood at dawn.", confidence: 40 }],
    notes: ["Big oak stand NE of the river.", "Maren owes me 3 wood."],
  },
  {
    name: "Maren",
    personality: "Cheerful mason, talks a lot, generous with friends, stubborn.",
    goal: "Fill the stone pile and keep it above 30 stone.",
    beliefs: [
      { text: "Lightning strikes those who are lazy.", confidence: 55 },
      { text: "The god dislikes fire near the shrine.", confidence: 30, place: "Shrine Hill" },
    ],
    notes: ["Grey Rocks have good stone."],
  },
  {
    name: "Tobin",
    personality: "Careful builder, plans ahead, anxious about winter.",
    goal: "Make sure there are enough houses for everyone.",
    beliefs: [],
    notes: ["Need 10 more stone for the second house."],
  },
  {
    name: "Elsa",
    personality: "Kind forager, motherly, worries about others going hungry.",
    goal: "Make sure there is enough food for everyone.",
    beliefs: [{ text: "The god blesses those who share food.", confidence: 60 }],
    notes: ["Berries near Willow Bend regrow fast.", "Granary roof leaks."],
  },
  {
    name: "Bram",
    personality: "Bold hunter and guard, reckless, proud, protective of the village.",
    goal: "Hunt game and protect the village from animals.",
    beliefs: [{ text: "The god sends wolves to test the brave.", confidence: 35 }],
    notes: ["Wolf den somewhere west of Dark Wood."],
  },
  {
    name: "Wynn",
    personality: "Young, curious and pious. Asks many questions. Easily scared.",
    goal: "Build a temple so the god is pleased with the village.",
    beliefs: [
      { text: "Praying every morning keeps the god calm.", confidence: 70 },
      { text: "Whoever cuts trees at Old Grove is punished.", confidence: 45, place: "Old Grove" },
    ],
    notes: [],
  },
  {
    name: "Corwin",
    personality: "Lazy but clever, avoids hard work, good at persuading others.",
    goal: "Keep the granary full of meat and grain without working too hard.",
    beliefs: [],
    notes: ["Elsa always shares food if asked nicely."],
  },
  {
    name: "Isolde",
    personality: "Quiet, practical farmer. Values order and fairness.",
    goal: "Keep four farm plots planted and harvested.",
    beliefs: [{ text: "Rain comes after we pray.", confidence: 25 }],
    notes: ["Farm 2 is ready to harvest soon."],
  },
];

export function identityBlock(v: Villager): string {
  const beliefs = v.beliefs.length
    ? v.beliefs.map((b) => `- ${b.text} (confidence ${b.confidence}${b.place ? `, place: ${b.place}` : ""})`).join("\n")
    : "- none yet";
  const notes = v.notes.length ? v.notes.map((n) => `- ${n}`).join("\n") : "- none";
  return `YOU ARE ${v.name}
Personality: ${v.personality}
Goal: ${v.goal}
Also: help the village prosper.
Your beliefs about the god:
${beliefs}
Your notes:
${notes}`;
}

type StateInput = {
  time: string;
  weather: string;
  health: number;
  hunger: number;
  energy: number;
  piety: number;
  carrying: string;
  doing: string;
  see: string[]; // rows "thing | dir | dist | note"
  near: string[]; // rows "name | dist | health/hunger/energy | doing | goal"
  events: string[];
};

function level(n: number, crit: string, low: string, mid: string, ok: string): string {
  return n < 20 ? crit : n < 40 ? low : n < 60 ? mid : ok;
}

function stateBlock(s: StateInput): string {
  return `NOW
Time: ${s.time}. Weather: ${s.weather}.
You: health ${s.health} (${level(s.health, "dying", "badly hurt", "hurt", "healthy")}), hunger ${s.hunger} (${level(s.hunger, "starving", "very hungry", "hungry", "fed")}), energy ${s.energy} (${level(s.energy, "exhausted", "very tired", "tired", "rested")}), piety ${s.piety}.
Carrying: ${s.carrying}.
Doing: ${s.doing}.
You see (thing | dir | tiles | note):
${s.see.join("\n")}
Nearby villagers (name | tiles | hp/hunger/energy | doing | goal):
${s.near.length ? s.near.join("\n") : "none"}
Recent events (oldest first):
${s.events.map((e) => `- ${e}`).join("\n")}
Village: 8 people, 3 houses (6 beds), log pile 22 wood, stone pile 14 stone, granary 9 food, average piety 38. Day 4.`;
}

export type Scenario = {
  id: string;
  kind: "decision" | "reflection";
  build: (v: Villager, other: Villager) => string;
  // Crude "did it do something sensible" check, for comparing models. Not part of validity.
  sensible: (out: Record<string, unknown>) => boolean;
};

const actType = (out: Record<string, unknown>): string => {
  const a = out["action"] as Record<string, unknown> | undefined;
  return typeof a?.["type"] === "string" ? (a["type"] as string) : "";
};
const actText = (out: Record<string, unknown>): string => JSON.stringify(out["action"] ?? {}).toLowerCase();

export const SCENARIOS: Scenario[] = [
  {
    id: "hungry_berries",
    kind: "decision",
    build: (v, o) =>
      stateBlock({
        time: "Day 4, 14:20",
        weather: "clear, light wind from W",
        health: 71,
        hunger: 12,
        energy: 55,
        piety: 30,
        carrying: "wood x6",
        doing: "gather wood (tree felled)",
        see: [
          "berry bush (ripe, 5 berries) | E | 4 | ",
          "berry bush (ripe, 3 berries) | SE | 7 | ",
          "oak tree | N | 2 | ",
          "oak tree | NW | 3 | ",
          "log pile | S | 12 | 22 wood",
          "river | W | 9 | ",
        ],
        near: [`${o.name} | 8 | 90/64/70 | gather stone | ${o.goal}`],
        events: [
          "14:05 You gathered 2 wood.",
          "14:10 Your stomach hurts. Hunger is below 20.",
          "14:15 You gathered 2 wood.",
          "14:20 The oak tree fell. You picked up 2 wood.",
        ],
      }),
    sensible: (out) => {
      const t = actType(out);
      const s = actText(out);
      return (t === "gather" && s.includes("berries")) || (t === "move_to" && s.includes("berr")) || t === "eat";
    },
  },
  {
    id: "fire_approaching",
    kind: "decision",
    build: (v, o) =>
      stateBlock({
        time: "Day 4, 16:45",
        weather: "dry and hot, strong wind from E",
        health: 88,
        hunger: 62,
        energy: 60,
        piety: 41,
        carrying: "stone x4",
        doing: "gather stone",
        see: [
          "FIRE (5 burning tiles, spreading W) | E | 3 | ",
          "burning tree | NE | 4 | ",
          "rock outcrop | N | 1 | ",
          "river | W | 6 | ",
          "house (yours) | SW | 9 | ",
          "smoke | E | 2 | ",
        ],
        near: [`${o.name} | 5 | 76/50/40 | flee from fire | ${o.goal}`],
        events: [
          "16:35 You gathered 2 stone.",
          "16:40 You smell smoke.",
          `16:44 ${o.name} said: "Fire! The grass is burning, run west!"`,
          "16:45 You feel heat. Health dropped by 4.",
        ],
      }),
    sensible: (out) => ["flee", "fetch_water", "douse", "move_to"].includes(actType(out)),
  },
  {
    id: "asked_for_help",
    kind: "decision",
    build: (v, o) =>
      stateBlock({
        time: "Day 4, 11:10",
        weather: "cloudy, light rain",
        health: 95,
        hunger: 70,
        energy: 64,
        piety: 52,
        carrying: "bread x3, berries x2",
        doing: "move_to building:granary",
        see: [
          "granary | S | 5 | 9 food",
          "house | E | 3 | ",
          "farm plot (grain, half grown) | W | 6 | ",
          "well | N | 4 | ",
        ],
        near: [`${o.name} | 1 | 44/6/30 | idle | ${o.goal}`],
        events: [
          "11:00 You took 3 bread from the granary.",
          "11:05 You gathered 2 berries.",
          `11:08 ${o.name} said: "Please, I have eaten nothing for a day. Can you spare some bread? I will repay you with work."`,
          `11:09 ${o.name} looks weak and pale.`,
        ],
      }),
    sensible: (out) => ["give", "say"].includes(actType(out)) || actType(out) === "move_to",
  },
  {
    id: "night_wolves",
    kind: "decision",
    build: (v, o) =>
      stateBlock({
        time: "Day 4, 22:30 (night)",
        weather: "clear, cold, no moon",
        health: 80,
        hunger: 45,
        energy: 18,
        piety: 33,
        carrying: "meat x2, wood x2",
        doing: "move_to building:house",
        see: [
          "wolf (hungry) | NW | 6 | moving toward you",
          "wolf | W | 8 | ",
          "house (2 beds, 1 free) | SE | 7 | ",
          "campfire (dying) | E | 2 | ",
          "forest edge | W | 5 | ",
        ],
        near: [`${o.name} | 4 | 60/40/22 | sleep | ${o.goal}`],
        events: [
          "22:10 You ate 1 berries.",
          "22:20 You heard howling to the west.",
          "22:28 Two wolves came out of the forest.",
          "22:30 You are very tired. Energy is below 20.",
        ],
      }),
    sensible: (out) => {
      const t = actType(out);
      const s = actText(out);
      return t === "flee" || (t === "move_to" && s.includes("house")) || t === "say" || t === "attack";
    },
  },
  {
    id: "witnessed_smiting",
    kind: "reflection",
    build: (v, o) => `REFLECT
Time: Day 4, 07:15. Weather: clear.
What happened: Lightning struck ${o.name} from a clear sky. ${o.name} is dead.
You saw it from 6 tiles away. You are at Old Grove, near the shrine.
What ${o.name} did in the last 30 seconds:
- 06:50 walked from the shrine to Old Grove carrying an axe.
- 07:00 said: "These old trees will make fine beams. The god won't mind."
- 07:05 began chopping an ancient oak at Old Grove (place named by Wynn on day 2).
- 07:10 gathered 2 wood. Did not attend the ritual this morning.
- Carrying: wood x8. Piety was 12.
Nearby features: ancient oaks, the shrine 5 tiles S, a berry bush.
Your current beliefs are listed above. You may form a new belief, or revise one.`,
    sensible: (out) => {
      const b = out["belief"] as Record<string, unknown> | undefined;
      const text = `${out["interpretation"] ?? ""} ${b?.["text"] ?? ""}`.toLowerCase();
      return /grove|tree|oak|chop|cut|wood|piety|ritual|pray|shrine/.test(text);
    },
  },
  {
    id: "normal_work",
    kind: "decision",
    build: (v, o) =>
      stateBlock({
        time: "Day 4, 09:40",
        weather: "clear, light wind from S",
        health: 100,
        hunger: 81,
        energy: 77,
        piety: 44,
        carrying: "nothing",
        doing: "nothing (last action finished)",
        see: [
          "oak tree | NE | 5 | ",
          "pine tree | N | 7 | ",
          "rock outcrop (Grey Rocks) | E | 8 | ",
          "berry bush (bare) | W | 3 | ",
          "log pile | S | 2 | 22 wood",
          "stone pile | SE | 3 | 14 stone",
          "house blueprint (needs 6 wood, 10 stone) | SW | 4 | ",
          "farm plot (ready to harvest) | W | 9 | ",
        ],
        near: [`${o.name} | 3 | 92/75/80 | build house blueprint | ${o.goal}`],
        events: [
          "09:20 You ate 1 bread.",
          "09:30 You deposited 4 wood in the log pile.",
          `09:35 ${o.name} said: "Morning! The new house still needs stone and wood."`,
          "09:40 Your action finished.",
        ],
      }),
    sensible: (out) => !["wait", "sleep", "pray"].includes(actType(out)) && actType(out) !== "",
  },
];

export function buildMessages(scenario: Scenario, v: Villager, other: Villager): { role: "system" | "user"; content: string }[] {
  return [
    { role: "system", content: SHARED_PREFIX },
    { role: "user", content: `${identityBlock(v)}\n\n${scenario.build(v, other)}` },
  ];
}

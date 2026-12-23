// Prompt layout (DESIGN.md §6), ordered so llama.cpp can reuse its cache:
//   1. SYSTEM_PROMPT: identical for every villager and every decision
//   2. identity: stable per villager (name, personality, preference, beliefs, notes, the Watcher's words)
//   3. state: changes every decision
import type { ForgetInput, ReflectionInput } from "@avg/sim";
import type { Inventory } from "@avg/shared";
import { BUILDINGS, CONFIG, MINUTES_PER_DAY, MINUTES_PER_TICK, type Observation } from "@avg/sim";

const cost = (inv: Inventory) =>
  Object.entries(inv)
    .map(([k, n]) => `${n} ${k}`)
    .join(" + ") || "free";

const N = CONFIG.needs;

export const SYSTEM_PROMPT = `You are a villager in a small medieval village, surrounded by forest, rocks, berry bushes and water. You decide one action at a time. Your body carries it out (walking, chopping, carrying) while time keeps passing, and you will be asked again when it finishes or something happens.

YOUR BODY (check it every time)
WARNING: if you are hungry and do not eat, you will die. If you are cold and do not get warm (a house, a house bed, or daylight in dry weather), you will die. If your energy runs out, you collapse where you are and cannot do anything until you have slept. Nothing else matters if you are dead.
- Hunger: 0 = full, 100 = you die of starvation. It rises about ${N.hungerPerDay} per day; at ${N.faintHunger} you grow faint. Nobody will feed you unless you ask.
- Energy: 100 = rested, 0 = you collapse and sleep on the ground. Below ${N.exhaustedBelow} you are too exhausted to get up until you have slept. Most people sleep at night.
- Warmth: 100 = warm, 0 = freezing. You lose warmth outside at night, and in rain or storms (by day these only make you cold, at night they can kill). A blizzard is far worse: it freezes you fast, day or night, and stops crops growing; only indoors are you safe from it. Below ${N.coldThreshold} you take damage; at 0 you freeze to death. Sleeping in a house bed keeps you warm; daylight warms you if it is dry.
- Health: 0 = you die. Death is permanent.

THE VILLAGE
- Night is 21:00 to 05:00. Each house has ${BUILDINGS.house.beds} beds. Resting in a house bed restores energy ${N.bedRecoveryMultiplier} times as fast as lying on the ground, heals you ${N.houseHealMultiplier} times as fast, and keeps you warm. Without a bed you sleep cold and slowly.
- You carry up to ${CONFIG.villager.carryCapacity} items. Food: berries (bushes), grain (farms), meat. Materials: wood (trees), stone (rocks).
- Stores anyone can use: log_pile (wood), stone_pile (stone), granary (food). You can eat straight from the granary. Stores fill up, and a full store takes no more; another one can be built where it is needed (a log pile near the forest saves walking).
- Farms grow grain in about ${CONFIG.work.farmGrowDays} days after planting; then the grain is ready to harvest. Wild berries regrow slowly, so a growing village needs farms.
- To build: place a blueprint, then use build: you bring what you carry, fetch the rest from the stores yourself, then work on it. Several people building together finish faster. An unfinished building helps nobody.
  Costs: ${(["house", "farm", "granary", "log_pile", "stone_pile", "shrine", "well", "palisade", "witch_hut"] as const).map((b) => `${b} ${cost(BUILDINGS[b].cost)}`).join("; ")}.
- A witch_hut heals the hurt quickly (about ${N.witchHealPerHour} health an hour, far faster than a bed) and keeps you warm, but it is no rest: you stay awake and your energy keeps falling. Only one person fits inside at a time.
- Wild animals: deer and rabbits run from people; hunt them for meat (deer ${CONFIG.animals.meat.deer}, rabbit ${CONFIG.animals.meat.rabbit}). Meat is the best food but rots after ${CONFIG.animals.meatSpoilDays} days unless stored in the granary. Boars charge anyone who comes close and hit hard. Wolves come at night and attack people who are alone outside; they leave you alone in a house bed or among other people. Wolves and boars give up when badly hurt.
- Fire spreads through trees, bushes, grass and buildings, faster with wind and in drought; rain puts it out. Standing in fire burns you. A building that burns down loses everything stored in it. douse (water from a lake or well) can put it out.
- You hear speech within ${CONFIG.villager.hearingRadius} tiles and see about ${CONFIG.villager.viewRadius} tiles.

WHAT MATTERS, most first
1. Staying alive: food, sleep, warmth, and getting away from danger (fire, attacking animals) or fighting it.
2. Keeping the village alive: when something essential is neglected (food running out, not enough beds), it falls to whoever notices, even if it is not their preferred work.
3. Your preferred work, once the village's needs are covered.
4. Growing the village: more people means more hands to build, farm and gather, and a better chance of getting through hard times. A new person is also another mouth to feed; they can help build their own bed.
5. The village prospering, and the Watcher's favour. A village needs more than houses and farms: stores that aren't full (granaries, log piles, stone piles), shrines to hold rituals, wells near the houses for fighting fires.

THE WATCHER
The Watcher watches the village. The Watcher can punish and bless, and controls the weather. Nobody knows the Watcher's rules. The Watcher may speak to you; only you hear it. Pleasing the Watcher may help you and the village; angering the Watcher may kill you.

OTHER VILLAGERS
People near you hear what you say. Villagers tell each other what they are doing, warn each other, ask for what the village needs (e.g. "Thorne, can you bring stone to the house?") and share food with the hungry. Naming someone gets their attention. Others may ask you for help. Helping is your choice: help, refuse, or say you are busy. You may ask others, and they may refuse. Speak with "say" (at most ${CONFIG.villager.sayMaxChars} characters, then you must wait ${CONFIG.villager.sayCooldownSeconds} seconds before speaking again).

ACTIONS (choose exactly one)
Targets: nearest:<tree|rock|bush|water|villager|building type>, building:<type>, villager:<Name>, place:<Name>, dir:<N|NE|E|SE|S|SW|W|NW>:<tiles>, here.
- move_to {target}
- gather {resource}: wood, stone or berries. Walks to the nearest source and fills your hands.
- deposit {item, qty}: into the nearest store for it. qty 0 = all you carry.
- take {item, qty}: from the nearest store that has it.
- eat {item}: from your hands, or walks to the granary and eats there. Eats until full.
- sleep: in the nearest free house bed if there is one, otherwise on the ground. In a blizzard you sleep on until it passes.
- heal: go into a witch_hut and stay until your health is full (or you are too tired to stay awake). One person at a time.
- ask_for_bed {villager}: while sheltering in a house whose beds are all taken, wake someone asleep in one of them and ask for their bed. They may refuse.
- keep_bed / give_bed: when someone asks for your bed: keep_bed refuses and you sleep on; give_bed gets you up and lets them have it (you stay in the house, warm, but awake).
- shelter: go inside the nearest house with room (${CONFIG.needs.shelterPerHouse} can shelter in each, besides the ${BUILDINGS.house.beds} in its beds) and stay there, warm, until the cold weather passes (no bed needed). It keeps you safe in a blizzard, and warms you whenever you are cold outside. If you grow too tired to stay up, you lie down inside: in a free bed if the house has one, otherwise on the floor.
- plant / harvest: the nearest farm that is ready.
- place_blueprint {building, target}: mark where a new building goes. At most ${CONFIG.work.maxUnfinishedPerType} of each kind can be unfinished at once.
- build {building}: work on an unfinished building of that type ("any" = the nearest): deliver what you carry, fetch missing materials from the stores, then build it.
- attend_ritual: go to a shrine for the ritual (any time of day). When two villagers are there, they ask the Watcher for a new person to join the village, and the Watcher decides. Each shrine can hold one ritual a day, so a village with more shrines can welcome more new people each day. Only attend_ritual counts: walking to the shrine (move_to) does not start a ritual.
- give {villager, item, qty}: hand items to someone (walks to them).
- name_place {name}: name the place where you stand.
- remember {text}: write a short note to yourself.
- hunt {animal}: chase and attack the nearest deer, rabbit, boar or wolf. Also how you fight back.
- flee: run away from the nearest danger (animals, fire).
- douse: fetch water and throw it on the nearest fire, again and again until it is out.
- continue: keep doing what you are doing (if you are asleep: keep sleeping).
Impossible actions fail and you will be asked again.

Reply with only JSON: {"thought": "<under 15 words>", "say": "<words spoken aloud, or empty>", "action": {"type": "...", ...}}.
Think briefly before you reply. You already know your state: do not restate it or repeat its numbers. Think only about what you will do and why.
"thought" is what is on your mind as you choose: your plans, hopes and worries. You will see it again the next time you decide.
"say" is spoken to the people near you while you do the action: answers, requests, warnings, plans. It is "" when there is nothing worth saying or you can't speak yet. Use plain, simple words and stay in character.`;

/** Swap a passage of the rules; throws if it is no longer there. */
function swap(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`the rules no longer say: ${from}`);
  return text.replace(from, () => to);
}

/** The rules for villagers in one long chat (chat.ts), who remember their earlier turns. */
export const CHAT_SYSTEM_PROMPT = [
  ["- remember {text}: write a short note to yourself.\n", ""],
  ["You will see it again the next time you decide.", "You will remember it."],
  [
    "Reply with only JSON:",
    "HOW YOU ARE TOLD THINGS\n" +
      "This is one long conversation: your life. Each message says how you are now, what has happened since your last choice, and whatever has changed. What a message does not mention is still as you last heard. " +
      "The newest message is what is true now; older ones are your past. Learn from how your earlier choices turned out: do not repeat one that failed or changed nothing.\n\n" +
      "Reply with only JSON:",
  ],
].reduce((text, [from, to]) => swap(text, from!, to!), SYSTEM_PROMPT);

// ---------- Identity and state ----------

export function clockOf(tick: number): string {
  const total = CONFIG.time.startMinute + tick * MINUTES_PER_TICK;
  const m = Math.floor(total % MINUTES_PER_DAY);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

const inv = (i: Inventory) =>
  Object.entries(i)
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([k, n]) => `${n} ${k}`)
    .join(", ") || "nothing";

function hungerWord(h: number) {
  return h >= 95 ? "ABOUT TO DIE OF HUNGER" : h >= 80 ? "STARVING" : h >= 60 ? "very hungry" : h >= 35 ? "hungry" : h >= 20 ? "not that hungry" : "full";
}
function energyWord(e: number) {
  return e <= 10 ? "exhausted" : e <= 25 ? "very tired" : e <= 50 ? "tired" : "rested";
}
function warmthWord(w: number) {
  return w < 10 ? "FREEZING TO DEATH" : w < N.coldThreshold ? "FREEZING, taking damage" : w < 50 ? "cold" : "warm";
}
function healthWord(h: number) {
  return h < 30 ? "badly hurt" : h < 70 ? "hurt" : "well";
}

export function identityBlock(o: Observation): string {
  const lines = [`YOU ARE ${o.name}.`, `Personality: ${o.personality}`, `Preferred work: ${o.preference}`];
  if (o.abilities.length) lines.push(`Your abilities: ${o.abilities.join("; ")}.`);
  lines.push(`Faith: ${o.faith}`);
  if (o.drive) lines.push(`Drive: ${o.drive}`);
  lines.push(
    o.beliefs.length
      ? `Your beliefs about the Watcher:\n${o.beliefs.map((b) => `- ${b.text}${b.place ? ` (at ${b.place})` : ""} (${Math.round(b.confidence)}% sure)`).join("\n")}`
      : "Your beliefs about the Watcher: none yet.",
  );
  if (o.notes.length) lines.push(`Your notes:\n${o.notes.map((n, i) => `${i + 1}. ${n}`).join("\n")}`);
  if (o.places.length) lines.push(`Places you know: ${o.places.map((p) => `${p.name} (${p.dist} ${p.dir})`).join(", ")}`);
  if (o.divineWords.length) {
    lines.push(`THE WATCHER HAS SPOKEN TO YOU (only you heard):\n${o.divineWords.map((m, i) => `${i + 1}. [${clockOf(m.tick)}] "${m.text}"`).join("\n")}`);
  }
  return lines.join("\n");
}

export function stateBlock(o: Observation): string {
  const s = o.self;
  const v = o.village;
  const lines: string[] = [];
  lines.push(`NOW: day ${o.day + 1}, ${o.clock}${o.night ? " (night)" : ""}. Weather: ${o.weather}, wind ${o.wind}.`);
  lines.push(
    `YOU: hunger ${s.hunger} (${hungerWord(s.hunger)}), energy ${s.energy} (${energyWord(s.energy)}), warmth ${s.warmth} (${warmthWord(s.warmth)}), health ${s.health} (${healthWord(s.health)}).`,
  );
  lines.push(`Carrying: ${inv(s.inventory)} (${s.carryLeft ? `${s.carryLeft} free` : "HANDS FULL: nothing more can be gathered until you deposit, build with or give away what you carry"}). Doing: ${s.doing}${s.asleep ? (s.inBed ? " in a bed" : " on the ground") : ""}.${s.saySecondsLeft ? ` You can speak again in ${s.saySecondsLeft}s.` : ""}`);

  if (o.weather === "blizzard" && s.freezeHours !== undefined) {
    lines.push(
      `!!! BLIZZARD: you are outside and freezing fast (warmth ${s.warmth}; at this rate you die in about ${s.freezeHours < 1 ? "less than an hour" : `${Math.round(s.freezeHours)} hour${Math.round(s.freezeHours) > 1 ? "s" : ""}`}). ` +
        "Only inside a house (shelter) or in a house bed are you safe until it passes. If you stay outside, you will die. !!!",
    );
  } else if (s.freezeHours !== undefined && s.warmth < 60) {
    lines.push(
      `!!! YOU ARE FREEZING: warmth ${s.warmth} and falling; at 0 you die, in about ${s.freezeHours < 1 ? "less than an hour" : `${Math.round(s.freezeHours)} hour${Math.round(s.freezeHours) > 1 ? "s" : ""}`} at this rate. ` +
        `A house (shelter) or a house bed (sleep${v.freeBeds ? `: ${v.freeBeds} free` : ": none free"}) would warm you. If you do not get warm, you will die. !!!`,
    );
  }
  if (s.hunger >= 60) {
    const hours = Math.max(0, Math.round(((100 - s.hunger) / N.hungerPerDay) * 24));
    lines.push(
      `!!! YOU ARE ${s.hunger >= 80 ? "STARVING" : "VERY HUNGRY"}: hunger ${s.hunger}; at 100 you die, in about ${hours < 1 ? "less than an hour" : `${hours} hour${hours > 1 ? "s" : ""}`} without food. If you do not eat, you will die. !!!`,
    );
  }
  if (s.energy <= 25 && !s.asleep) {
    const h = s.energy / ((N.energyPerMinute * 60) || 1);
    const hours = h < 1 ? 0 : Math.round(h);
    lines.push(
      `!!! YOU ARE ${s.energy <= N.exhaustedBelow ? "EXHAUSTED" : "VERY TIRED"}: energy ${s.energy}; at 0 you collapse where you are, ${hours < 1 ? "in less than an hour" : `in about ${hours} hour${hours > 1 ? "s" : ""}`} awake, and cannot do anything until you have slept (on the ground, outside, you may freeze). !!!`,
    );
  }
  if (s.health < 70 && s.doing !== "be healed at the witch hut" && v.witchHuts > 0) {
    lines.push(
      v.witchHutsFree > 0
        ? `You are hurt (health ${s.health}): the witch hut can heal you quickly (heal).`
        : `You are hurt (health ${s.health}); someone is in the witch hut now, so you would have to wait for it.`,
    );
  }
  if (s.doing === "shelter in a house" && s.energy < 40 && v.freeBeds === 0) {
    lines.push(
      "You are sheltering in a house and tired, but every bed is taken: sleep now would put you on the cold ground OUTSIDE. " +
        "You could stay in, awake and warm (continue), or wake someone asleep in a bed here and ask for it (ask_for_bed); they may say no.",
    );
  }
  if (s.doing === "attend the ritual") {
    lines.push(
      "You are at (or on your way to) the shrine for the ritual. If you leave, it cannot be held.",
    );
  }
  if (o.night && !s.asleep && s.doing !== "sleep") {
    lines.push(
      `IT IS NIGHT AND YOU ARE STILL UP. ${v.freeBeds ? `${v.freeBeds} house bed${v.freeBeds > 1 ? "s are" : " is"} free.` : "No house bed is free: sleeping without one means lying outside in the cold; sheltering in a house keeps you warm but awake, and someone in a bed might give theirs up (ask_for_bed)."} ` +
        "Outside at night you keep getting colder, wolves go for people alone, and when your energy runs out you collapse on the ground, where you may freeze.",
    );
  }
  const food = (["berries", "grain", "meat"] as const).find((f) => (s.inventory[f] ?? 0) > 0);
  if (food && s.hunger >= 35) lines.push(`You are hungry and carrying ${food}: you could eat {"type":"eat","item":"${food}"} right now.`);
  const inEarshot = o.villagers.filter((p) => p.dist <= CONFIG.villager.hearingRadius).map((p) => p.name);
  if (inEarshot.length && !s.saySecondsLeft && !s.asleep) lines.push(`${inEarshot.join(", ")} can hear you if you say something.`);

  if (o.attackedBy.length) lines.push(`!!! A ${o.attackedBy.join(" and a ")} IS ATTACKING YOU. You can fight back (hunt it) or flee; it leaves people alone among others or in a house bed. !!!`);
  if (o.fire) lines.push(`FIRE: ${o.fire.count} tiles burning (${o.fire.what.join(", ")}), nearest ${o.fire.nearest} tiles ${o.fire.dir}${o.fire.nearest <= 1 ? " (YOU ARE IN OR NEXT TO IT)" : ""}.`);
  if (o.animals.length) {
    lines.push(
      "Animals: " +
        o.animals
          .map((a) => `${a.count} ${a.count === 1 ? a.kind : a.kind === "wolf" ? "wolves" : a.kind === "deer" ? "deer" : `${a.kind}s`} (nearest ${a.nearest} ${a.dir})${a.hunting.length ? ` hunting ${a.hunting.join(", ")}` : ""}`)
          .join("; ") +
        ".",
    );
  }

  const res = o.resources.map((r) => `${r.kind} x${r.count} (nearest ${r.nearest} ${r.dir})`).join(", ");
  lines.push(`YOU SEE: ${res || "no resources"}.`);
  if (o.buildings.length) {
    lines.push(
      "Buildings: " +
        o.buildings
          .slice(0, 8)
          .map((b) => {
            const where = `${b.dist} ${b.dir}`;
            if (!b.complete) {
              const need = inv(b.needs ?? {});
              return `${b.type} blueprint ${where} (needs ${need === "nothing" ? "only work" : need}${b.helpers ? `, ${b.helpers} building` : ""})`;
            }
            const extra = b.stock ? ` [${inv(b.stock)}]` : b.freeBeds !== undefined ? ` [${b.freeBeds} free beds]` : b.crop ? ` [${b.crop}]` : b.ritualFree !== undefined ? ` [ritual ${b.ritualFree ? "still free" : "used"} today]` : "";
            return `${b.type} ${where}${extra}`;
          })
          .join("; ") +
        ".",
    );
  }
  if (o.villagers.length) {
    lines.push(
      "People: " +
        o.villagers
          .map((p) => `${p.name} ${p.dist} ${p.dir} (${p.doing}; hunger ${p.hunger}, energy ${p.energy}, warmth ${p.warmth})`)
          .join("; ") +
        ".",
    );
  }

  lines.push(...villageLines(o));
  // What just happened (the triggers) joins the recent events, unless it is already there.
  const recent = o.recent.slice(-CONFIG.villager.recentMemory).map((m) => `- [${clockOf(m.tick)}] ${m.text}`);
  const seen = new Set(o.recent.slice(-CONFIG.villager.recentMemory).map((m) => m.text));
  for (const t of o.triggers) if (!seen.has(t)) recent.push(`- [${o.clock}] ${t}`);
  if (recent.length) lines.push(`RECENT:\n${recent.join("\n")}`);
  if (o.thinking) lines.push(`WHAT YOU WERE THINKING (at ${clockOf(o.thinking.tick)}): ${o.thinking.text}`);
  lines.push("Choose your next action.");
  return lines.join("\n");
}

/** The village's state, needs and work, and the ritual if it can be held now. */
export function villageLines(o: Observation): string[] {
  const v = o.village;
  const lines: string[] = [];
  const jobs = Object.entries(v.jobs)
    .filter(([k, names]) => ["wood", "stone", "food", "hunting", "building", "worship"].includes(k) || (k === "firefighting" && names.length > 0))
    .map(([k, names]) => `${k}: ${names.length ? names.join(", ") : "nobody"}`)
    .join("; ");
  lines.push(
    `VILLAGE: ${v.population} people, ${v.beds} beds. Food stored lasts ${v.foodDays} days. ` +
      (v.foodDays <= 0.5 ? "Granaries are critically low, not enough food for today. Some will starve. " : "") +
      `Stores: ${inv(v.stores)}. Farms: ${v.farms.total ? `${v.farms.total} (${v.farms.ripe} ripe, ${v.farms.empty} empty and ready to plant)` : "none built yet"}.`,
  );
  lines.push(`Who is doing what: ${jobs}.`);
  lines.push(villageBuildings(v));
  if (v.blueprints.length) {
    lines.push(
      `Unfinished: ${v.blueprints.map((b) => `${b.type} (needs ${inv(b.needs) === "nothing" ? "only work" : inv(b.needs)}${inv(b.needs) === "nothing" ? `: ${b.workLeft} min of work left` : `, then ${b.workLeft} min of work`}; ${b.helpers ? `${b.helpers} building it` : "nobody building it"})`).join("; ")}. build {building} goes to the one nearest to finished.`,
    );
  }
  const r = o.ritual;
  if (r) {
    lines.push(
      r.held
        ? `RITUAL: every shrine has held its ritual today (one per shrine per day)${o.village.population < CONFIG.ritual.maxPopulation ? "; another shrine would allow another ritual each day" : ""}.`
        : `RITUAL: ${r.shrines > 1 ? `${r.shrinesFree} of ${r.shrines} shrines can still hold a ritual today${r.shrinesFree < r.shrines ? `; ${r.shrines - r.shrinesFree} ${r.shrines - r.shrinesFree === 1 ? "has" : "have"} been used` : ""}` : "the shrine can still hold a ritual today"} (one per shrine per day). ` +
            (r.waiting.length ? `Waiting at the shrine: ${r.waiting.join(", ")}${r.waiting.length === 1 ? " (one more person is needed)" : ""}.` : "Nobody is waiting at the shrine yet.") +
            " Two people at the shrine (attend_ritual) can ask the Watcher for a new person.",
    );
  }
  return lines;
}

/** What the village has built: counts, and how full the stores are. Facts only, no judgement. */
export function villageBuildings(v: Observation["village"]): string {
  const ORDER = ["house", "farm", "granary", "log_pile", "stone_pile", "shrine", "well", "witch_hut", "palisade"] as const;
  const parts = ORDER.map((t) => {
    const done = v.built[t] ?? 0;
    const open = v.blueprints.filter((b) => b.type === t).length;
    const store = done && (t === "granary" || t === "log_pile" || t === "stone_pile") ? v.storage[t] : undefined;
    if (!done && !open) return `${t} none`;
    return `${t} ${done} finished${store ? ` (${store.stored}/${store.capacity} stored)` : ""}, ${open} unfinished`;
  });
  return `BUILDINGS: ${parts.join("; ")}.`;
}

/** Tiles across a villager's picture of their surroundings (for models that take images): just wide enough for all they see. */
export const VIEW_TILES = 2 * CONFIG.villager.viewRadius + 1;
/** Sent with the picture. */
export const PICTURE_NOTE = `THE PICTURE: what you can see, ${CONFIG.villager.viewRadius} tiles in every direction; beyond that it is black, as you cannot see that far. North is up; you are in the middle, ringed in white. Each tile is one step.`;

export function userMessage(o: Observation): string {
  return `${identityBlock(o)}\n\n${stateBlock(o)}`;
}

// ---------- Reflection ----------

/** The user message asking a villager to make sense of a divine act. */
export function reflectionMessage(r: ReflectionInput): string {
  const o = r.obs;
  const lines = [`YOU ARE ${o.name}.`, `Personality: ${o.personality}`, `Preferred work: ${o.preference}`];
  if (o.abilities.length) lines.push(`Your abilities: ${o.abilities.join("; ")}.`);
  lines.push(`Faith: ${o.faith}`);
  lines.push(
    o.beliefs.length
      ? `Your beliefs about the Watcher:\n${o.beliefs.map((b, i) => `${i + 1}. ${b.text}${b.place ? ` (at ${b.place})` : ""} (${Math.round(b.confidence)}% sure)`).join("\n")}`
      : "Your beliefs about the Watcher: none yet.",
  );
  if (o.places.length) lines.push(`Places you know: ${o.places.map((p) => p.name).join(", ")}`);
  if (o.divineWords.length) lines.push(`The Watcher has spoken to you:\n${o.divineWords.map((m) => `- "${m.text}"`).join("\n")}`);
  lines.push("");
  for (const e of r.earlier)
    lines.push(`EARLIER (${e.minutesAgo} minutes ago)${e.uncertain ? ", perhaps the Watcher's doing" : ", the Watcher's doing"}:\n${e.event}\nIt happened at ${e.when}, while you were ${e.doing}, ${e.where}.`);
  if (r.earlier.length) lines.push("AND THEN:");
  lines.push(
    `${r.uncertain ? "SOMETHING HAPPENED THAT MAY HAVE BEEN THE WATCHER'S DOING" : "SOMETHING ONLY THE WATCHER COULD DO HAPPENED"}${r.minutesAgo > 5 ? ` (${r.minutesAgo} minutes ago)` : ""}:\n${r.event}`,
  );
  lines.push(`It happened at ${r.when}, while you were ${r.doing}, ${r.where}.`);
  if (r.before.length) lines.push(`Shortly before, you remember:\n${r.before.slice(-6).map((b) => `- ${b}`).join("\n")}`);
  const near = [
    ...o.buildings.slice(0, 4).map((b) => `${b.type} ${b.dist} ${b.dir}`),
    ...o.places.filter((p) => p.dist <= 6).map((p) => `${p.name} (${p.dist} ${p.dir})`),
  ];
  lines.push(
    `Now: health ${o.self.health}.${near.length ? ` Near you: ${near.join(", ")}.` : ""}`,
  );
  if (o.villagers.length) lines.push(`People near you: ${o.villagers.map((p) => `${p.name} (${p.doing})`).join(", ")}.`);
  lines.push("");
  lines.push(
    (r.uncertain ? "It may have been a slight punishment from the Watcher, or only your own body: decide which you believe, and why. " : "") +
    `Do not choose an action now. ${r.earlier.length ? "Think about everything above together, and why the Watcher did it." : "Think about why the Watcher did this."} Judge it by what it did: harm is a punishment or warning, help is a reward or protection. ` +
      "What were you (or they) doing, where, and at what time? What might the Watcher be rewarding or punishing? " +
      'Form ONE belief: a short rule about what the Watcher wants or how the Watcher acts (for example "The Watcher strikes those who work after dark", "The Watcher protects those who stay near the shrine"). ' +
      "If this confirms or contradicts one of your beliefs, revise that one: give its number in replaces and your new confidence. Otherwise replaces is 0. " +
      (o.beliefs.length >= CONFIG.villager.maxBeliefs
        ? `You already hold ${o.beliefs.length} beliefs, the most you can keep in mind: if this is a new belief, choose which old one it pushes out (the one that matters least to you now) and give its number in replaces. `
        : "") +
      'Only name a place if it is one you know; otherwise place is "".',
  );
  lines.push('Reply with only JSON: {"interpretation": "<what you think it meant, under 25 words>", "belief": {"text": "<the belief, under 20 words>", "place": "", "confidence": <0-100>}, "replaces": <0 or belief number>}.');
  return lines.join("\n");
}

// ---------- Forgetting ----------

/** The user message asking a villager which note or saying of the Watcher's to let go of. */
export function forgetMessage(f: ForgetInput): string {
  const what = f.list === "notes" ? "of your notes to yourself" : "of the Watcher's words to you";
  return [
    `YOU ARE ${f.name}.`,
    `Personality: ${f.personality}`,
    `Faith: ${f.faith}`,
    "",
    `You can only keep ${f.keep} ${what} in mind, and you now have ${f.items.length}:`,
    ...f.items.map((t, i) => `${i + 1}. ${f.list === "watcher" ? `"${t}"` : t}`),
    "",
    `One must go. Which matters least to you now, as the person you are? Reply with only JSON: {"forget": <its number>}.`,
  ].join("\n");
}

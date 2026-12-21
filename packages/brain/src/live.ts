// Run the village in real time with model-driven villagers and print what they decide.
// Usage: node packages/brain/src/live.ts [seconds=60] [seed=42] [url=http://127.0.0.1:8080]
// FIRE_AT=<seconds>: start a fire in trees near the village at that time (FIRE_ON=<building type> to set a building alight).
// WOLVES_AT=<seconds>: send a pack of 3 wolves at the loneliest villager.
import { FAITH, TICK_HZ, ritualInfo, villageSummary, addBuilding, describeSkills, findSpot, resolveRitual, clock, dayNumber, featureAt, generateWorld, ignite, invString, livingVillagers, passable, stepWorld } from "@avg/sim";
import { LlamaBrain, runRitual, Scheduler, inventVillagers, probeServer, userMessage, SYSTEM_PROMPT, takeObservationPreview } from "./index.ts";

const seconds = Number(process.argv[2] ?? 60);
const seed = Number(process.argv[3] ?? 42);
const url = process.argv[4] ?? "http://127.0.0.1:8080";

const info = await probeServer(url);
console.log(`server: ${info.model}, ${info.slots} slots, ctx ${info.ctxPerSlot}/slot`);
const w = generateWorld(seed);
const ids = await inventVillagers(url, w.villagers.map((v) => `${v.preference} Faith: ${FAITH[v.faith].label.toLowerCase()}.`));
w.villagers.forEach((v, i) => {
  v.name = ids[i]!.name;
  v.personality = ids[i]!.personality;
});
if (process.env.RICH) {
  // RICH=1: two spare houses and a full granary, so the village is ready to grow at once.
  for (let i = 0; i < 3; i++) {
    const t = findSpot(w, "house", w.center, 14);
    if (t) addBuilding(w, "house", t.x, t.y, true);
  }
  [...w.buildings.values()].find((b) => b.type === "granary")!.stock.grain = 150;
}
// START_TICK=<n>: jump the clock (e.g. 1125 = day 2, 04:30) before anyone thinks.
if (process.env.START_TICK) w.tick = Number(process.env.START_TICK);
for (const v of w.villagers) console.log(`  ${v.name}: ${v.personality} | ${v.preference} | ${describeSkills(v.skills).join("; ")} | ${v.faith}`);

const sample = userMessage(takeObservationPreview(w, w.villagers[0]!));
console.log(`\nprompt sizes: system ~${Math.round(SYSTEM_PROMPT.length / 4)} tokens, user ~${Math.round(sample.length / 4)} tokens (chars/4)\n`);

const fireAt = Number(process.env.FIRE_AT ?? 0);
function startFire() {
  // FIRE_ON=<building type>: set that building alight instead of a tree.
  const on = process.env.FIRE_ON && [...w.buildings.values()].find((b) => b.type === process.env.FIRE_ON);
  if (on) {
    ignite(w, on.pos.x, on.pos.y);
    console.log(`[${clock(w)}]   ** (test) set the ${on.type} on fire`);
    return;
  }
  // The nearest tree to the village centre.
  for (let r = 3; r < 30; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = w.center.x + dx, y = w.center.y + dy;
        if (Math.max(Math.abs(dx), Math.abs(dy)) === r && featureAt(w, x, y) === "tree" && ignite(w, x, y)) {
          console.log(`[${clock(w)}]   ** (test) fire started at ${x},${y}`);
          return;
        }
      }
    }
  }
}

const wolvesAt = Number(process.env.WOLVES_AT ?? 0);
function sendWolves() {
  // A pack 8 tiles from the villager furthest from everyone else.
  const alive = livingVillagers(w);
  const lone = alive
    .map((v) => ({ v, d: Math.min(...alive.filter((o) => o !== v).map((o) => Math.hypot(o.pos.x - v.pos.x, o.pos.y - v.pos.y))) }))
    .sort((a, b) => b.d - a.d)[0]?.v;
  if (!lone) return;
  for (let k = 0; k < 40; k++) {
    const ang = (k / 40) * Math.PI * 2;
    const x = Math.floor(lone.pos.x + Math.cos(ang) * 8), y = Math.floor(lone.pos.y + Math.sin(ang) * 8);
    if (!passable(w, x, y)) continue;
    for (let i = 0; i < 3; i++) w.animals.push({ id: w.nextId++, kind: "wolf", pos: { x: x + 0.5, y: y + 0.5 }, health: 40, state: "wander", repathTick: 0 });
    console.log(`[${clock(w)}]   ** (test) 3 wolves near ${lone.name}${lone.asleep ? " (asleep)" : ""}`);
    return;
  }
}

const brain = new LlamaBrain(url, info);
const sched = new Scheduler(brain);
const seen = new Map<number, string>();
let lastEvent = -1;
const t0 = performance.now();
let ticks = 0;
let paused = 0; // ms spent in rituals (the game is paused then)
while (performance.now() - t0 - paused < seconds * 1000) {
  if (w.ritual) {
    const r0 = performance.now();
    const [a, b] = w.ritual.founders.map((id) => w.villagers.find((v) => v.id === id)!);
    console.log(`[${clock(w)}]   ** RITUAL: ${a!.name} and ${b!.name} (game paused)`);
    const res = await runRitual(w, (inp) => brain.ritualTurn(inp), {
      onLine: (l) => console.log(l.speakerId === undefined ? `        (${l.text})` : `        ${l.speaker}: ${l.text}`),
      onProposal: (c) => console.log(`        >> ${c.proposal.name} [${c.proposal.work}; strong: ${c.proposal.strength}; weak: ${c.proposal.weakness}] "${c.proposal.personality}" (agreed: ${c.supporters.join(", ")})`),
    });
    const outcome = !res.agreed ? "failed" : process.env.RITUAL === "deny" ? "denied" : "approved";
    console.log(`        -> ${res.agreed ? "agreed" : `failed (${res.reason})`} in ${((performance.now() - r0) / 1000).toFixed(1)} s; the Watcher: ${outcome}`);
    resolveRitual(w, outcome, res.proposal);
    paused += performance.now() - r0;
  }
  const due = Math.floor(((performance.now() - t0 - paused) / 1000) * TICK_HZ);
  while (ticks < due && !w.ritual) {
    sched.pump(w);
    stepWorld(w);
    ticks++;
    if (fireAt && ticks === fireAt * TICK_HZ) startFire();
    if (wolvesAt && ticks === wolvesAt * TICK_HZ) sendWolves();
    if (w.tick % 1200 === 0) {
      const s = villageSummary(w);
      const ri = ritualInfo(w);
      console.log(`[${clock(w)}] == DAY ${dayNumber(w) + 1}: pop ${s.population}, beds ${s.beds}, farms ${s.farms.total} (${s.farms.ripe} ripe), food ${s.foodDays} days, stores {${invString(s.stores)}}, shrines free ${ri.shrinesFree}`);
      for (const v of livingVillagers(w)) console.log(`      ${v.name.padEnd(9)} hp ${Math.round(v.health)} hun ${Math.round(v.hunger)} en ${Math.round(v.energy)} warm ${Math.round(v.warmth)} piety ${Math.round(v.piety)} ${v.asleep ? (v.bedId !== undefined ? "in bed" : "asleep on ground") : (v.task?.label ?? "idle")}`);
    }
  }
  for (const v of w.villagers) {
    const key = `${v.thought}|${v.task?.label ?? ""}`;
    if (v.thought && seen.get(v.id) !== key) {
      seen.set(v.id, key);
      console.log(`[${clock(w)}] ${v.name.padEnd(8)} ${(v.task?.label ?? (v.asleep ? "sleep" : "idle")).padEnd(22)} "${v.thought}"`);
    }
  }
  for (const e of w.events) {
    if (e.seq <= lastEvent) continue;
    lastEvent = e.seq;
    const who = e.villagerId !== undefined ? w.villagers.find((v) => v.id === e.villagerId)?.name : undefined;
    console.log(`[${clock(w)}]   ** ${e.kind === "speech" ? `${who} says: "${e.text}"` : e.text}`);
  }
  await new Promise((r) => setTimeout(r, 50));
}
const m = sched.metrics();
console.log(`\nday ${dayNumber(w) + 1} ${clock(w)} | metrics (last 5 s): ${m.decisionsPerSec.toFixed(2)} decisions/s, ${m.genTps.toFixed(0)} gen tok/s, ${m.promptTps.toFixed(0)} prompt tok/s, avg wait ${(m.avgDecisionMs / 1000).toFixed(1)} s, errors ${m.errors}`);
for (const v of livingVillagers(w)) {
  console.log(`  ${v.name.padEnd(8)} hunger ${Math.round(v.hunger)} energy ${Math.round(v.energy)} warmth ${Math.round(v.warmth)} | ${invString(v.inventory)} | recent: ${v.recent.slice(-2).map((r) => r.text).join(" / ")}`);
}
const ash = w.terrain.reduce((n, t) => n + (t === 4 ? 1 : 0), 0);
console.log(`fire: ${w.burning.length} tiles burning now, ${ash} burnt; animals: ${w.animals.map((a) => a.kind).join(", ")}`);
const fails = w.villagers.flatMap((v) => v.recent.filter((r) => r.text.startsWith("Could not")).map((r) => `${v.name}: ${r.text}`));
console.log(`\nrecent failures (${fails.length}):\n${fails.slice(-10).join("\n")}`);

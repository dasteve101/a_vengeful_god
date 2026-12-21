// Run the sim at full speed with scripted brains and print a daily report.
// Usage: node packages/sim/src/headless.ts [days=5] [seed=42]
import { TICKS_PER_DAY } from "./config.ts";
import { applyDecision } from "./actions.ts";
import { takeObservation, villageSummary, wantingDecision } from "./observe.ts";
import { scriptedDecide } from "./scripted.ts";
import { stepWorld } from "./tick.ts";
import { resolveRitual, scriptedProposal } from "./ritual.ts";
import { generateWorld } from "./worldgen.ts";
import { clock, dayNumber, invString, livingVillagers } from "./world.ts";

const days = Number(process.argv[2] ?? 5);
const seed = Number(process.argv[3] ?? 42);
const w = generateWorld(seed);
console.log(`seed ${seed}, centre (${w.center.x},${w.center.y}), ${w.villagers.length} villagers`);

const t0 = performance.now();
let decisions = 0, failures = 0;
let lastEvent = 0;
for (let i = 0; i < days * TICKS_PER_DAY; i++) {
  for (const v of wantingDecision(w)) {
    const obs = takeObservation(w, v);
    if (applyDecision(w, v, scriptedDecide(obs, v.role))) failures++;
    decisions++;
  }
  stepWorld(w);
  // The Watcher approves every ritual (no model here to talk it through).
  if (w.ritual) resolveRitual(w, "approved", scriptedProposal(w));
  for (; lastEvent < w.events.length; lastEvent++) {
    const e = w.events[lastEvent]!;
    if (e.kind !== "speech") console.log(`  [day ${dayNumber(w)} ${clock(w)}] ${e.text}`);
  }
  if (w.tick % TICKS_PER_DAY === 0 || livingVillagers(w).length === 0) {
    const s = villageSummary(w);
    console.log(
      `== day ${dayNumber(w)} ${clock(w)}: pop ${s.population}, beds ${s.beds}, farms ${s.farms.total}, ` +
        `food ${s.foodDays} days, stores {${invString(s.stores)}}, piety ${s.avgPiety}, weather ${w.weather.current}`,
    );
    for (const v of livingVillagers(w)) {
      console.log(
        `   ${v.name.padEnd(7)} hp ${Math.round(v.health)} hun ${Math.round(v.hunger)} en ${Math.round(v.energy)} ` +
          `warm ${Math.round(v.warmth)} piety ${Math.round(v.piety)} | ${v.asleep ? "sleeping" : (v.task?.label ?? "idle")} | ${invString(v.inventory)}`,
      );
    }
    if (livingVillagers(w).length === 0) {
      console.log("The village is extinct.");
      break;
    }
  }
}
const ms = performance.now() - t0;
console.log(`${w.tick} ticks in ${ms.toFixed(0)} ms (${((w.tick / ms) * 1000).toFixed(0)} ticks/s); ${decisions} decisions, ${failures} failed`);

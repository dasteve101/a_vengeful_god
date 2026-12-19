// Run the village in real time with model-driven villagers and print what they decide.
// Usage: node packages/brain/src/live.ts [seconds=60] [seed=42] [url=http://127.0.0.1:8080]
import { TICK_HZ, clock, dayNumber, generateWorld, invString, livingVillagers, stepWorld } from "@avg/sim";
import { LlamaBrain, Scheduler, inventVillagers, probeServer, userMessage, SYSTEM_PROMPT, takeObservationPreview } from "./index.ts";

const seconds = Number(process.argv[2] ?? 60);
const seed = Number(process.argv[3] ?? 42);
const url = process.argv[4] ?? "http://127.0.0.1:8080";

const info = await probeServer(url);
console.log(`server: ${info.model}, ${info.slots} slots, ctx ${info.ctxPerSlot}/slot`);
const w = generateWorld(seed);
const ids = await inventVillagers(url, w.villagers.map((v) => v.preference));
w.villagers.forEach((v, i) => {
  v.name = ids[i]!.name;
  v.personality = ids[i]!.personality;
});
for (const v of w.villagers) console.log(`  ${v.name}: ${v.personality} | ${v.preference}`);

const sample = userMessage(takeObservationPreview(w, w.villagers[0]!));
console.log(`\nprompt sizes: system ~${Math.round(SYSTEM_PROMPT.length / 4)} tokens, user ~${Math.round(sample.length / 4)} tokens (chars/4)\n`);

const brain = new LlamaBrain(url, info);
const sched = new Scheduler(brain);
const seen = new Map<number, string>();
let lastEvent = -1;
const t0 = performance.now();
let ticks = 0;
while (performance.now() - t0 < seconds * 1000) {
  const due = Math.floor(((performance.now() - t0) / 1000) * TICK_HZ);
  while (ticks < due) {
    sched.pump(w);
    stepWorld(w);
    ticks++;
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
const fails = w.villagers.flatMap((v) => v.recent.filter((r) => r.text.startsWith("Could not")).map((r) => `${v.name}: ${r.text}`));
console.log(`\nrecent failures (${fails.length}):\n${fails.slice(-10).join("\n")}`);

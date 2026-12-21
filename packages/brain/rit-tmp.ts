import { generateWorld } from "@avg/sim";
import { LlamaBrain } from "./src/llama.ts";
import { runRitual } from "./src/ritual.ts";
const brain = new LlamaBrain("http://127.0.0.1:8080", { model: "q", slots: 8 } as any);
for (let k = 0; k < 3; k++) {
  const w = generateWorld(40 + k);
  const [a, b] = w.villagers;
  const shrine = [...w.buildings.values()].find((x) => x.type === "shrine")!;
  w.ritual = { day: 0, founders: [a.id, b.id], shrineId: shrine.id, startedTick: w.tick };
  const r = await runRitual(w, (input, v) => brain.ritualTurn(input, v), {}, { maxMs: 300000 });
  console.log(`=== ${r.agreed ? "AGREED " + r.proposal!.name : "FAILED " + r.reason} after ${r.transcript.filter((l) => l.speakerId !== undefined).length} messages`);
}

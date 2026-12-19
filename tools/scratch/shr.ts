import { TICKS_PER_DAY, addBuilding, applyDecision, clock, dayNumber, findSpot, generateWorld, livingVillagers, resolveRitual, scriptedDecide, scriptedProposal, stepWorld, takeObservation, wantingDecision, distToBuilding } from "@avg/sim";
const w = generateWorld(42); w.animals = [];
const s1 = [...w.buildings.values()].find((b) => b.type === "shrine")!;
const sp = findSpot(w, "shrine", { x: s1.pos.x + 10, y: s1.pos.y - 6 }, 20)!;
const s2 = addBuilding(w, "shrine", sp.x, sp.y, true);
const g = [...w.buildings.values()].find((b) => b.type === "granary")!; g.stock = { grain: 120 };
console.log("shrines", s1.id, s2.id);
let last = "";
for (let i = 0; i < 3 * TICKS_PER_DAY; i++) {
  for (const v of wantingDecision(w)) applyDecision(w, v, scriptedDecide(takeObservation(w, v), v.role));
  stepWorld(w);
  if (w.ritual) { console.log(`[d${dayNumber(w)} ${clock(w)}] RITUAL at ${w.ritual.shrineId}`); resolveRitual(w, "approved", scriptedProposal(w)); }
  if (i % 25 === 0) {
    const near = livingVillagers(w).filter((v) => !v.asleep && [s1, s2].some((s) => distToBuilding(v.pos, s) < 2.5))
      .map((v) => `${v.name}@${[s1, s2].find((s) => distToBuilding(v.pos, s) < 2.5)!.id}:${v.task ? `${v.task.label}/${v.task.phase}/b${v.task.buildingId}/arr${v.task.arrivedTick ?? "-"}` : "IDLE"}${v.wantsDecision ? "*" : ""}`).join("  ");
    const k = `${near}|${s1.ritualDay},${s2.ritualDay}`;
    if (k !== last) console.log(`[d${dayNumber(w)} ${clock(w)}] days ${s1.ritualDay},${s2.ritualDay} | ${near}`), (last = k);
  }
}

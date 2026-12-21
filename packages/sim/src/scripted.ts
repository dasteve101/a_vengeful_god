import type { Action, Decision, FoodItem } from "@avg/shared";
import { invCount } from "./world.ts";
import type { Observation } from "./observe.ts";

/**
 * Hand-written stand-in brains used to test the simulation without a model.
 * They only see the Observation, the same information a model will get.
 */
export function scriptedDecide(o: Observation, role: string): Decision {
  const s = o.self;
  const d = (thought: string, action: Action): Decision => ({ thought, action });
  const carrying = (item: string) => invCount(s.inventory, item as never);
  const v = o.village;
  const food: FoodItem | undefined = (["meat", "grain", "berries"] as const).find((f) => carrying(f) > 0);

  // Occasionally say something about the village's needs (so speech can be seen without a model).
  if (s.saySecondsLeft === 0 && o.villagers.length > 0 && o.triggers.some((t) => t.startsWith("Finished"))) {
    const line = remark(o);
    if (line) return d("Telling the others.", { type: "say", text: line });
  }

  // Danger first.
  if (o.attackedBy.length) {
    const kind = o.attackedBy[0] as "wolf" | "boar";
    if (role === "hunter" || s.health > 60) return d(`Fighting off the ${kind}!`, { type: "hunt", animal: kind });
    return d(`Running from the ${kind}!`, { type: "flee" });
  }
  if (o.fire && o.fire.nearest <= 2) return d("Fire! Getting away.", { type: "flee" });
  if (o.fire && (role === "builder" || role === "mason") && s.doing !== "fight the fire") {
    return d("Putting out the fire.", { type: "douse" });
  }

  // Survival.
  if (o.weather === "blizzard" && s.freezeHours !== undefined && s.doing !== "shelter in a house") {
    return d("A blizzard! Getting inside.", { type: "shelter" });
  }
  if (s.hunger > 65) {
    if (food) return d("I'm hungry, eating what I carry.", { type: "eat", item: food });
    const stored = (["grain", "berries", "meat"] as const).find((f) => invCount(v.stores, f) > 0);
    if (stored) return d("I'm hungry, going to eat at the granary.", { type: "eat", item: stored });
    return d("No food anywhere, foraging.", { type: "gather", resource: "berries" });
  }
  if (s.energy < 20 || (o.night && s.energy < 70) || (o.night && s.warmth < 50)) {
    return d("Time to rest.", { type: "sleep" });
  }

  // Feeling far from the Watcher (their faith decides when): go and pray.
  if (o.triggers.some((t) => t.startsWith("You feel far from the Watcher")) && s.doing !== "pray" && !o.night) {
    return d("I feel far from the Watcher; I'll pray.", { type: "pray" });
  }

  // The ritual: when the village can feed and house another, the builder and the farmer go
  // (or anyone, once someone is already waiting).
  const ready = v.foodDays >= 2; // the scripted villagers keep their own rule of thumb
  if (o.ritual && !o.ritual.held && ready && s.doing !== "attend the ritual" && (role === "builder" || role === "farmer" || o.ritual.waiting.length === 1)) {
    return d("The village can feed another; going to the ritual.", { type: "attend_ritual" });
  }
  if (s.doing === "attend the ritual") return d("Waiting for the ritual.", { type: "continue" });

  // Carrying something a blueprint needs? Deliver it.
  const needy = v.blueprints.find((b) => (["wood", "stone"] as const).some((i) => (b.needs[i] ?? 0) > 0 && carrying(i) > 0));
  if (needy) return d(`Bringing materials to the ${needy.type}.`, { type: "build" });

  // Unload if the hands are full (if there's room in a store).
  if (s.carryLeft <= 0) {
    const item = (["wood", "stone", "berries", "grain", "meat"] as const).find((i) => carrying(i) > 0)!;
    const cap = item === "wood" || item === "stone" ? 100 : 120;
    const stored = invCount(v.stores, item) + (item === "berries" || item === "grain" || item === "meat"
      ? invCount(v.stores, item === "berries" ? "grain" : "berries") + invCount(v.stores, "meat") : 0);
    if (stored < cap) return d(`Hands full, storing ${item}.`, { type: "deposit", item, qty: 0 });
    if (v.blueprints.length) return d("Stores are full; helping build.", { type: "build" });
    if (s.piety < 60) return d(`Stores are full; offering ${item} to the Watcher.`, { type: "offer", item, qty: 3 });
    return d("Stores are full; resting a moment.", { type: "wait", seconds: 10 });
  }

  // Village needs before preference.
  if (v.foodDays < 1.5 && v.jobs.food!.length === 0 && role !== "farmer") {
    return d("Nobody is getting food and stores are low.", { type: "gather", resource: "berries" });
  }

  const blueprint = v.blueprints[0];
  switch (role) {
    case "woodcutter":
      if (invCount(v.stores, "wood") >= 95 && blueprint) return d("Log pile is full; helping build.", { type: "build" });
      if (carrying("wood") >= 8) return d("Storing wood.", { type: "deposit", item: "wood", qty: 0 });
      return d("Cutting wood.", { type: "gather", resource: "wood" });
    case "mason":
      if (invCount(v.stores, "stone") >= 95 && blueprint) return d("Stone pile is full; helping build.", { type: "build" });
      if (carrying("stone") >= 8) return d("Storing stone.", { type: "deposit", item: "stone", qty: 0 });
      return d("Quarrying stone.", { type: "gather", resource: "stone" });
    case "farmer": {
      const farms = v.farms;
      if (carrying("grain") + carrying("berries") >= 8) {
        return d("Storing food.", { type: "deposit", item: carrying("grain") ? "grain" : "berries", qty: 0 });
      }
      if (farms.ripe > 0) return d("Harvest time.", { type: "harvest" });
      if (farms.empty > 0) return d("Planting the field.", { type: "plant" });
      if (farms.total < Math.ceil(v.population / 3) && !v.blueprints.some((b) => b.type === "farm")) {
        return d("We need more farms.", { type: "place_blueprint", building: "farm", target: "dir:S:5" });
      }
      return d("Foraging berries.", { type: "gather", resource: "berries" });
    }
    case "builder": {
      if (v.beds < v.population && !v.blueprints.some((b) => b.type === "house")) {
        return d("Not enough beds, planning a house.", { type: "place_blueprint", building: "house", target: "dir:E:4" });
      }
      if (blueprint) {
        const need = (["wood", "stone"] as const).find((i) => (blueprint.needs[i] ?? 0) > 0);
        if (need && carrying(need) === 0) {
          if (invCount(v.stores, need) > 0) {
            return d(`Fetching ${need} for the ${blueprint.type}.`, {
              type: "take",
              item: need,
              qty: Math.min(blueprint.needs[need] ?? 0, s.carryLeft),
            });
          }
          return d(`Gathering ${need} myself.`, { type: "gather", resource: need });
        }
        return d(`Working on the ${blueprint.type}.`, { type: "build" });
      }
      return d("Nothing to build, cutting wood.", { type: "gather", resource: "wood" });
    }
    case "hunter": {
      if (carrying("meat") > 0) return d("Storing the meat before it rots.", { type: "deposit", item: "meat", qty: 0 });
      const game = o.animals.find((a) => a.kind === "deer") ?? o.animals.find((a) => a.kind === "rabbit");
      if (game) return d(`Hunting the ${game.kind}.`, { type: "hunt", animal: game.kind as "deer" | "rabbit" });
      return d("Looking for game.", { type: "move_to", target: `dir:${["N", "E", "S", "W"][o.day % 4]}:12` });
    }
    default:
      if (s.piety < 40) return d("I should pray.", { type: "pray" });
      if (carrying("berries") >= 6) return d("Storing berries.", { type: "deposit", item: "berries", qty: 0 });
      return d("Foraging.", { type: "gather", resource: "berries" });
  }
}

function remark(o: Observation): string | undefined {
  const v = o.village;
  const near = o.villagers[0]?.name;
  if (v.foodDays < 1.5) return `${near}, the granary is nearly empty. We need berries or a harvest soon!`;
  if (v.beds < v.population) return `There are ${v.population} of us and only ${v.beds} beds. Help build a house?`;
  if (o.self.hunger > 60) return "My stomach is growling. I should eat soon.";
  if (o.self.piety < 15) return "I haven't prayed in a while. I hope the Watcher isn't angry.";
  return undefined;
}

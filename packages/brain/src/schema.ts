// JSON schema for a villager decision, sent to llama-server (which turns it into a grammar,
// so the model can only produce valid JSON in this shape). Kept to the subset llama.cpp's
// json-schema-to-grammar handles well: const, enum, oneOf, maxLength, pattern, integer bounds.
import { clip, ANIMAL_KINDS, BUILDING_TYPES, FOOD_ITEMS, GATHERABLE, ITEMS, type Action, type Decision, type Reflection } from "@avg/shared";
import { CONFIG } from "@avg/sim";

export type JsonSchema = Record<string, unknown>;

export const THOUGHT_MAX = 120;
const BUILDABLE = [...BUILDING_TYPES];
const TARGET_KINDS = ["tree", "rock", "bush", "water", "villager", ...BUILDABLE];

/** nearest:<thing> | building:<type> | villager:<Name> | place:<Name> | dir:<D>:<n> | here */
export const TARGET_PATTERN =
  `^(nearest:(${TARGET_KINDS.join("|")})|building:(${BUILDABLE.join("|")})|villager:[A-Za-z' -]{1,20}|place:[A-Za-z0-9' -]{2,30}|dir:(N|NE|E|SE|S|SW|W|NW):[1-9][0-9]?|here)$`;

const str = (maxLength: number, extra: JsonSchema = {}): JsonSchema => ({ type: "string", minLength: 1, maxLength, ...extra });
const int = (minimum: number, maximum: number): JsonSchema => ({ type: "integer", minimum, maximum });
const en = (values: readonly string[]): JsonSchema => ({ type: "string", enum: [...values] });
const target = str(48, { pattern: TARGET_PATTERN });

function act(type: string, args: Record<string, JsonSchema> = {}): JsonSchema {
  return { type: "object", properties: { type: { const: type }, ...args }, required: ["type", ...Object.keys(args)], additionalProperties: false };
}

export const ACTION_SCHEMAS: JsonSchema[] = [
  act("move_to", { target }),
  act("gather", { resource: en(GATHERABLE) }),
  act("deposit", { item: en(ITEMS), qty: int(0, 10) }),
  act("take", { item: en(ITEMS), qty: int(1, 10) }),
  act("eat", { item: en(FOOD_ITEMS) }),
  act("sleep"),
  act("plant"),
  act("harvest"),
  act("place_blueprint", { building: en(BUILDABLE), target }),
  act("build", { building: en(["any", ...BUILDABLE]) }),
  act("attend_ritual"),
  act("say", { text: str(140) }),
  act("give", { villager: str(20, { pattern: "^[A-Za-z' -]{1,20}$" }), item: en(ITEMS), qty: int(1, 10) }),
  act("name_place", { name: str(30, { pattern: "^[A-Za-z0-9' -]{2,30}$" }) }),
  act("remember", { text: str(100) }),
  act("hunt", { animal: en(ANIMAL_KINDS) }),
  act("flee"),
  act("douse"),
  act("shelter"),
  act("heal"),
  act("ask_for_bed", { villager: str(20, { pattern: "^[A-Za-z' -]{1,20}$" }) }),
  act("give_bed"),
  act("keep_bed"),
  act("wait", { seconds: int(1, 30) }),
  act("continue"),
];

export const ACTION_TYPES: string[] = ACTION_SCHEMAS.map((s) => (s.properties as Record<string, { const: string }>)["type"]!.const);

export const DECISION_SCHEMA: JsonSchema = {
  type: "object",
  properties: { thought: str(THOUGHT_MAX), say: { type: "string", maxLength: 140 }, action: { oneOf: ACTION_SCHEMAS } },
  required: ["thought", "say", "action"],
  additionalProperties: false,
};

/** For villagers in one long chat: they remember, so there are no notes to write. */
export const CHAT_DECISION_SCHEMA: JsonSchema = {
  ...DECISION_SCHEMA,
  properties: {
    // Plain English characters only: some models slip into another language now and then.
    thought: { type: "string", pattern: `^[ !#-Z_a-z]{1,${THOUGHT_MAX}}$` },
    say: { type: "string", pattern: "^[ !#-Z_a-z]{0,140}$" },
    action: { oneOf: ACTION_SCHEMAS.filter((s) => (s.properties as Record<string, { const: string }>)["type"]!.const !== "remember") },
  },
};

/** Check and normalise a parsed decision. Throws on anything unusable. */
export function parseDecision(raw: unknown): Decision {
  if (!raw || typeof raw !== "object") throw new Error("decision is not an object");
  const r = raw as { thought?: unknown; say?: unknown; action?: unknown };
  const a = r.action as Record<string, unknown> | undefined;
  if (!a || typeof a.type !== "string") throw new Error("decision has no action type");
  const known = ACTION_TYPES.includes(a.type);
  if (!known) throw new Error(`unknown action "${a.type}"`);
  return {
    thought: typeof r.thought === "string" ? clip(r.thought, THOUGHT_MAX) : "",
    say: typeof r.say === "string" ? clip(r.say, 140) : "",
    action: a as unknown as Action,
  };
}

// ---------- Reflection ----------

export const REFLECTION_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    interpretation: str(160),
    belief: {
      type: "object",
      properties: { text: str(120), place: { type: "string", maxLength: 30 }, confidence: int(0, 100) },
      required: ["text", "place", "confidence"],
      additionalProperties: false,
    },
    replaces: int(0, CONFIG.villager.maxBeliefs),
  },
  required: ["interpretation", "belief", "replaces"],
  additionalProperties: false,
};

export function parseReflection(raw: unknown, beliefCount: number): Reflection {
  const r = raw as { interpretation?: unknown; belief?: { text?: unknown; place?: unknown; confidence?: unknown }; replaces?: unknown };
  const text = typeof r?.belief?.text === "string" ? r.belief.text : "";
  if (!text.trim()) throw new Error("reflection has no belief");
  const replaces = typeof r.replaces === "number" && r.replaces >= 1 && r.replaces <= beliefCount ? Math.floor(r.replaces) : 0;
  return {
    interpretation: typeof r.interpretation === "string" ? r.interpretation : "",
    belief: {
      text,
      place: typeof r.belief?.place === "string" && r.belief.place.trim() ? r.belief.place.trim() : undefined,
      confidence: typeof r.belief?.confidence === "number" ? r.belief.confidence : 50,
    },
    replaces,
  };
}

export const FORGET_SCHEMA: JsonSchema = {
  type: "object",
  properties: { forget: int(1, 20) },
  required: ["forget"],
  additionalProperties: false,
};

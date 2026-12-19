// JSON schemas sent to llama-server (converted to a grammar there) and used by our validator.
// Keep to the subset llama.cpp's json-schema-to-grammar handles well:
// object/properties/required/additionalProperties:false, const, enum, oneOf,
// string maxLength/pattern, integer minimum/maximum.

export type JsonSchema = {
  type?: "object" | "string" | "integer" | "number" | "boolean" | "array";
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  const?: unknown;
  enum?: unknown[];
  oneOf?: JsonSchema[];
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minimum?: number;
  maximum?: number;
};

const ITEMS = ["wood", "stone", "berries", "grain", "bread", "meat", "water"] as const;
const FOODS = ["berries", "bread", "meat", "grain"] as const;
const RESOURCES = ["wood", "stone", "berries", "grain", "water"] as const;
const STORES = ["log_pile", "stone_pile", "granary", "shrine_gift"] as const;
const BUILDINGS = ["house", "log_pile", "stone_pile", "granary", "farm_plot", "well", "palisade", "temple"] as const;
const ANIMALS = ["deer", "rabbit", "wolf", "boar"] as const;

// nearest:<thing> | villager:<Name> | place:<Name> | building:<type> | dir:<N..NW>:<tiles>
export const TARGET_PATTERN =
  "^(nearest:[a-z_]{2,20}|villager:[A-Z][a-z]{1,15}|place:[A-Za-z' ]{2,24}|building:[a-z_]{2,20}|dir:(N|NE|E|SE|S|SW|W|NW):[1-9][0-9]?)$";

const str = (maxLength: number, extra: Partial<JsonSchema> = {}): JsonSchema => ({ type: "string", minLength: 1, maxLength, ...extra });
const int = (minimum: number, maximum: number): JsonSchema => ({ type: "integer", minimum, maximum });
const en = (values: readonly string[]): JsonSchema => ({ type: "string", enum: [...values] });

function act(type: string, args: Record<string, JsonSchema> = {}): JsonSchema {
  return {
    type: "object",
    properties: { type: { const: type }, ...args },
    required: ["type", ...Object.keys(args)],
    additionalProperties: false,
  };
}

export function actionSchemas(usePattern: boolean): JsonSchema[] {
  const target = usePattern ? str(40, { pattern: TARGET_PATTERN }) : str(40);
  return [
    act("move_to", { target }),
    act("gather", { resource: en(RESOURCES) }),
    act("deposit", { store: en(STORES), item: en(ITEMS), qty: int(1, 20) }),
    act("take", { store: en(STORES), item: en(ITEMS), qty: int(1, 20) }),
    act("eat", { item: en(FOODS) }),
    act("drink"),
    act("sleep"),
    act("plant", { farm: target }),
    act("harvest", { farm: target }),
    act("place_blueprint", { building: en(BUILDINGS), target }),
    act("build", { blueprint: target }),
    act("hunt", { target: en(ANIMALS) }),
    act("attack", { target }),
    act("flee", { from: target }),
    act("fetch_water"),
    act("douse", { target }),
    act("pray"),
    act("offer", { item: en(ITEMS), qty: int(1, 20) }),
    act("say", { text: str(140) }),
    act("give", { villager: str(16), item: en(ITEMS), qty: int(1, 20) }),
    act("name_place", { name: str(24) }),
    act("remember", { text: str(100) }),
    act("attend_ritual"),
    act("wait", { seconds: int(1, 10) }),
  ];
}

export function decisionSchema(usePattern = true): JsonSchema {
  return {
    type: "object",
    properties: {
      thought: str(100),
      action: { oneOf: actionSchemas(usePattern) },
    },
    required: ["thought", "action"],
    additionalProperties: false,
  };
}

export function reflectionSchema(): JsonSchema {
  return {
    type: "object",
    properties: {
      interpretation: str(200),
      belief: {
        type: "object",
        properties: {
          text: str(120),
          place: str(24),
          // 0-100 rather than 0-1: integer bounds are enforced by the grammar, number bounds are not.
          confidence: int(0, 100),
        },
        required: ["text", "confidence"],
        additionalProperties: false,
      },
      replaces: str(120),
    },
    required: ["interpretation", "belief"],
    additionalProperties: false,
  };
}

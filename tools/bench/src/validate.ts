import type { JsonSchema } from "./schema.ts";

// Minimal validator for the schema subset in schema.ts. Returns a list of error strings.
export function validate(value: unknown, schema: JsonSchema, path = "$"): string[] {
  const errs: string[] = [];

  if (schema.oneOf) {
    const matches = schema.oneOf.filter((s) => validate(value, s, path).length === 0).length;
    if (matches !== 1) errs.push(`${path}: matched ${matches} of oneOf (expected exactly 1)`);
    return errs;
  }
  if ("const" in schema && value !== schema.const) {
    errs.push(`${path}: expected const ${JSON.stringify(schema.const)}`);
    return errs;
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errs.push(`${path}: ${JSON.stringify(value)} not in enum`);
    return errs;
  }

  switch (schema.type) {
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        errs.push(`${path}: expected object`);
        break;
      }
      const obj = value as Record<string, unknown>;
      for (const key of schema.required ?? []) {
        if (!(key in obj)) errs.push(`${path}: missing required "${key}"`);
      }
      for (const [key, v] of Object.entries(obj)) {
        const sub = schema.properties?.[key];
        if (sub) errs.push(...validate(v, sub, `${path}.${key}`));
        else if (schema.additionalProperties === false) errs.push(`${path}: unexpected property "${key}"`);
      }
      break;
    }
    case "array":
      if (!Array.isArray(value)) errs.push(`${path}: expected array`);
      else if (schema.items) value.forEach((v, i) => errs.push(...validate(v, schema.items as JsonSchema, `${path}[${i}]`)));
      break;
    case "string":
      if (typeof value !== "string") {
        errs.push(`${path}: expected string`);
        break;
      }
      if (schema.minLength !== undefined && value.length < schema.minLength) errs.push(`${path}: shorter than ${schema.minLength}`);
      if (schema.maxLength !== undefined && value.length > schema.maxLength) errs.push(`${path}: longer than ${schema.maxLength}`);
      if (schema.pattern && !new RegExp(schema.pattern).test(value)) errs.push(`${path}: ${JSON.stringify(value)} fails pattern`);
      break;
    case "integer":
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) {
        errs.push(`${path}: expected number`);
        break;
      }
      if (schema.type === "integer" && !Number.isInteger(value)) errs.push(`${path}: expected integer`);
      if (schema.minimum !== undefined && value < schema.minimum) errs.push(`${path}: below ${schema.minimum}`);
      if (schema.maximum !== undefined && value > schema.maximum) errs.push(`${path}: above ${schema.maximum}`);
      break;
    case "boolean":
      if (typeof value !== "boolean") errs.push(`${path}: expected boolean`);
      break;
    case undefined:
      break;
  }
  return errs;
}

export class SchemaConverter {
  constructor(options: { prop_order?: Record<string, number>; allow_fetch?: boolean; dotall?: boolean });
  resolveRefs(schema: unknown, url: string): Promise<unknown>;
  visit(schema: unknown, name: string): string;
  formatGrammar(): string;
}

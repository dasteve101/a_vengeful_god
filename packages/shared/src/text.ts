/** The first `max` characters of a text, never ending in half an emoji (llama-server refuses text with half a character in it). */
export function clip(text: string, max: number): string {
  const t = text.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(t) ? t.slice(0, -1) : t;
}

/** Minimal element builder. Text is always set via textContent (model output is untrusted). */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { class?: string; text?: string; title?: string; style?: Partial<CSSStyleDeclaration>; on?: Record<string, (e: Event) => void>; attrs?: Record<string, string> } = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (props.class) e.className = props.class;
  if (props.text !== undefined) e.textContent = props.text;
  if (props.title) e.title = props.title;
  if (props.style) Object.assign(e.style, props.style);
  if (props.attrs) for (const [k, v] of Object.entries(props.attrs)) e.setAttribute(k, v);
  if (props.on) for (const [k, f] of Object.entries(props.on)) e.addEventListener(k, f);
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    e.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return e;
}

export function bar(value: number, color: string, label: string): HTMLElement {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return el(
    "div",
    { class: "stat" },
    el("span", { class: "stat-label", text: label }),
    el("div", { class: "stat-bar" }, el("div", { class: "stat-fill", style: { width: `${v}%`, background: color } })),
    el("span", { class: "stat-val", text: String(v) }),
  );
}

export const fmt = (n: number, d = 0) => (Number.isFinite(n) ? n.toFixed(d) : "–");

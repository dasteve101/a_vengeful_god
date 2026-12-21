// Population by day: a line chart (one series) with a crosshair tooltip, and a table view.
import { populationHistory, type DayPopulation } from "@avg/sim";
import type { App } from "../app.ts";
import { el } from "./dom.ts";

const SVG = "http://www.w3.org/2000/svg";
const W = 440, H = 200;
const M = { top: 12, right: 14, bottom: 26, left: 34 };
const LINE = "#338ced"; // categorical slot 1 (blue), dark-surface step

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/** About `n` round tick values from 0 to max. */
function ticks(max: number, n: number): number[] {
  const raw = Math.max(1, max / n);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let t = 0; t <= max + 1e-9; t += step) out.push(t);
  if (out.at(-1)! < max) out.push(out.at(-1)! + step); // the top tick covers the data
  return out;
}

export class PopulationGraph {
  root = el("div", { class: "panel", attrs: { id: "popgraph" } });
  private chart = el("div", { class: "chart" });
  private tip = el("div", { class: "tip" });
  private table = el("div", { class: "table" });
  private tableBtn: HTMLButtonElement;
  private app: App;
  private key = "";
  private data: DayPopulation[] = [];

  constructor(app: App) {
    this.app = app;
    this.tableBtn = el("button", { text: "Table", title: "Show the numbers as a table", on: { click: () => this.toggleTable() } });
    const close = el("button", { class: "close", text: "×", title: "Close", on: { click: () => this.toggle(false) } });
    this.root.append(
      el("div", { class: "head" }, el("b", { text: "Population by day" }), el("span", { class: "grow" }), this.tableBtn, close),
      this.chart,
      this.table,
      this.tip,
    );
  }

  get open() {
    return this.root.classList.contains("open");
  }

  toggle(open = !this.open) {
    this.root.classList.toggle("open", open);
    this.key = "";
    if (open) this.update();
  }

  private toggleTable() {
    this.table.classList.toggle("open");
    this.tableBtn.classList.toggle("on", this.table.classList.contains("open"));
    this.key = "";
    this.update();
  }

  update() {
    if (!this.open) return;
    const data = populationHistory(this.app.world);
    const key = data.map((d) => `${d.population}.${d.births}.${d.deaths}`).join(",");
    if (key === this.key) return;
    this.key = key;
    this.data = data;
    this.renderChart();
    if (this.table.classList.contains("open")) this.renderTable();
  }

  private renderChart() {
    const data = this.data;
    const maxDay = Math.max(1, data.length - 1);
    const maxPop = Math.max(5, ...data.map((d) => d.population));
    const yt = ticks(maxPop, 4);
    const top = yt.at(-1)!;
    const x = (day: number) => M.left + (day / maxDay) * (W - M.left - M.right);
    const y = (p: number) => H - M.bottom - (p / top) * (H - M.top - M.bottom);

    const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": "Population at the end of each day" });
    // Recessive grid and y labels.
    for (const t of yt) {
      s.append(svg("line", { x1: M.left, x2: W - M.right, y1: y(t), y2: y(t), class: "grid" }));
      const lbl = svg("text", { x: M.left - 6, y: y(t) + 4, "text-anchor": "end", class: "axis" });
      lbl.textContent = String(t);
      s.append(lbl);
    }
    // Day labels (1-based, as the clock shows them).
    for (const t of ticks(maxDay, 6)) {
      const lbl = svg("text", { x: x(t), y: H - 8, "text-anchor": "middle", class: "axis" });
      lbl.textContent = `Day ${t + 1}`;
      s.append(lbl);
    }
    // The line (a step would hide nothing: values are end-of-day counts).
    const path = data.map((d, i) => `${i ? "L" : "M"}${x(d.day).toFixed(1)},${y(d.population).toFixed(1)}`).join("");
    s.append(svg("path", { d: path, fill: "none", stroke: LINE, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    // Direct label on the last point: today's population.
    const last = data.at(-1)!;
    s.append(svg("circle", { cx: x(last.day), cy: y(last.population), r: 4, fill: LINE, stroke: "#12141a", "stroke-width": 2 }));
    const lv = svg("text", { x: x(last.day) - 6, y: y(last.population) - 8, "text-anchor": "end", class: "value" });
    lv.textContent = String(last.population);
    s.append(lv);

    // Hover: crosshair, marker, tooltip.
    const cross = svg("line", { y1: M.top, y2: H - M.bottom, class: "cross", visibility: "hidden" });
    const dot = svg("circle", { r: 4, fill: LINE, stroke: "#12141a", "stroke-width": 2, visibility: "hidden" });
    const hit = svg("rect", { x: M.left, y: 0, width: W - M.left - M.right, height: H - M.bottom, fill: "transparent" });
    s.append(cross, dot, hit);
    const hide = () => {
      cross.setAttribute("visibility", "hidden");
      dot.setAttribute("visibility", "hidden");
      this.tip.classList.remove("open");
    };
    hit.addEventListener("pointerleave", hide);
    hit.addEventListener("pointermove", (e) => {
      const r = s.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * W;
      const day = Math.max(0, Math.min(maxDay, Math.round(((px - M.left) / (W - M.left - M.right)) * maxDay)));
      const d = data[day];
      if (!d) return hide();
      cross.setAttribute("x1", String(x(d.day)));
      cross.setAttribute("x2", String(x(d.day)));
      cross.setAttribute("visibility", "visible");
      dot.setAttribute("cx", String(x(d.day)));
      dot.setAttribute("cy", String(y(d.population)));
      dot.setAttribute("visibility", "visible");
      this.tip.replaceChildren(
        el("b", { text: `Day ${d.day + 1}${d.day === data.length - 1 ? " (today)" : ""}` }),
        el("div", { text: `${d.population} villager${d.population === 1 ? "" : "s"}` }),
        el("div", { class: "dim", text: `${d.births} born · ${d.deaths} died` }),
      );
      this.tip.classList.add("open");
      const box = this.root.getBoundingClientRect();
      const left = Math.min(box.width - 140, Math.max(8, e.clientX - box.left + 12));
      this.tip.style.left = `${left}px`;
      this.tip.style.top = `${Math.max(30, e.clientY - box.top - 50)}px`;
    });
    this.chart.replaceChildren(s);
  }

  private renderTable() {
    const rows = [...this.data].reverse();
    this.table.replaceChildren(
      el(
        "table",
        {},
        el("tr", {}, el("th", { text: "Day" }), el("th", { text: "Villagers" }), el("th", { text: "Born" }), el("th", { text: "Died" })),
        ...rows.map((d) =>
          el("tr", {}, el("td", { text: String(d.day + 1) }), el("td", { text: String(d.population) }), el("td", { text: String(d.births) }), el("td", { text: String(d.deaths) })),
        ),
      ),
    );
  }
}

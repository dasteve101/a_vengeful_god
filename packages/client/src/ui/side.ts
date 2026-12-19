import type { WorldEvent } from "@avg/shared";
import type { App } from "../app.ts";
import { el } from "./dom.ts";
import { tickTime } from "./inspect.ts";

const MAX_LINES = 9;

export class EventLog {
  root = el("div", { class: "panel", attrs: { id: "log" } });
  private lastSeq = -1;
  private lines: WorldEvent[] = [];
  private app: App;
  constructor(app: App) {
    this.app = app;
  }
  reset() {
    this.lastSeq = -1;
    this.lines = [];
    this.root.replaceChildren();
  }
  update() {
    const fresh = this.app.world.events.filter((e) => e.seq > this.lastSeq);
    if (!fresh.length) return;
    this.lastSeq = fresh[fresh.length - 1]!.seq;
    // Speech goes in bubbles, not the log.
    this.lines.push(...fresh.filter((e) => e.kind !== "speech"));
    this.lines = this.lines.slice(-MAX_LINES);
    this.root.replaceChildren(
      ...this.lines.map((e) =>
        el(
          "div",
          {
            class: `ev ${e.kind}`,
            on: e.pos ? { click: () => this.app.centerOn(e.pos!.x, e.pos!.y) } : undefined,
            style: e.pos ? { cursor: "pointer" } : undefined,
          },
          el("span", { class: "t", text: tickTime(e.tick) }),
          e.text,
        ),
      ),
    );
  }
}

export class Roster {
  root = el("div", { class: "panel", attrs: { id: "roster" } });
  private app: App;
  /** One row per villager, kept between updates so clicks are never lost to a rebuild. */
  private rows = new Map<number, { row: HTMLElement; name: HTMLElement; warn: HTMLElement }>();
  private order = "";
  constructor(app: App) {
    this.app = app;
  }
  reset() {
    this.rows.clear();
    this.order = "";
    this.root.replaceChildren();
  }
  update() {
    const sel = this.app.selection;
    const vs = [...this.app.world.villagers].sort((a, b) => Number(b.alive) - Number(a.alive));
    for (const v of vs) {
      let r = this.rows.get(v.id);
      if (!r) {
        const name = el("span");
        const warn = el("span", { class: "warn" });
        const row = el(
          "div",
          {
            class: "who",
            on: {
              click: () => {
                const cur = this.app.world.villagers.find((x) => x.id === v.id);
                if (!cur) return;
                this.app.select({ kind: "villager", id: cur.id });
                this.app.centerOn(cur.pos.x, cur.pos.y);
              },
            },
          },
          el("span", { class: "dot", style: { background: v.color } }),
          name,
          warn,
        );
        r = { row, name, warn };
        this.rows.set(v.id, r);
      }
      const warns: string[] = [];
      if (v.alive) {
        if (v.hunger > 75) warns.push("🍽");
        if (v.warmth < 35) warns.push("🥶");
        if (v.energy < 15) warns.push("😴");
        if (v.health < 40) warns.push("❤");
      }
      if (r.name.textContent !== v.name) r.name.textContent = v.name;
      const w = warns.join("");
      if (r.warn.textContent !== w) r.warn.textContent = w;
      r.row.title = v.alive ? v.preference : `Died of ${v.causeOfDeath}`;
      r.row.classList.toggle("sel", sel?.kind === "villager" && sel.id === v.id);
      r.row.classList.toggle("dead", !v.alive);
    }
    const order = vs.map((v) => v.id).join(",");
    if (order !== this.order) {
      this.order = order;
      this.root.replaceChildren(...vs.map((v) => this.rows.get(v.id)!.row));
    }
  }
}

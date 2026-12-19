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
  constructor(app: App) {
    this.app = app;
  }
  update() {
    const sel = this.app.selection;
    const vs = [...this.app.world.villagers].sort((a, b) => Number(b.alive) - Number(a.alive));
    this.root.replaceChildren(
      ...vs.map((v) => {
        const warns: string[] = [];
        if (v.alive) {
          if (v.hunger > 75) warns.push("🍽");
          if (v.warmth < 35) warns.push("🥶");
          if (v.energy < 15) warns.push("😴");
          if (v.health < 40) warns.push("❤");
        }
        return el(
          "div",
          {
            class: `who${sel?.kind === "villager" && sel.id === v.id ? " sel" : ""}${v.alive ? "" : " dead"}`,
            title: v.alive ? v.preference : `Died of ${v.causeOfDeath}`,
            on: {
              click: () => {
                this.app.select({ kind: "villager", id: v.id });
                this.app.centerOn(v.pos.x, v.pos.y);
              },
            },
          },
          el("span", { class: "dot", style: { background: v.color } }),
          el("span", { text: v.name }),
          el("span", { class: "warn", text: warns.join("") }),
        );
      }),
    );
  }
}

import { TICKS_PER_DAY } from "@avg/sim";
import type { WorldEvent } from "@avg/shared";
import type { App } from "../app.ts";
import { el } from "./dom.ts";
import { tickTime } from "./inspect.ts";

const MAX_EVENTS = 9;
const MAX_TALK = 60;

/** Bottom-left panel with two tabs: world events, and a history of what villagers said. */
export class EventLog {
  root = el("div", { class: "panel", attrs: { id: "log" } });
  private list = el("div", { class: "list" });
  private tabs: Record<"events" | "talk", HTMLButtonElement>;
  private tab: "events" | "talk" = "events";
  private lastSeq = -1;
  private events: WorldEvent[] = [];
  private talk: WorldEvent[] = [];
  private unread = 0;
  private app: App;
  constructor(app: App) {
    this.app = app;
    const mk = (t: "events" | "talk", label: string) =>
      el("button", { text: label, on: { click: () => this.show(t) } });
    this.tabs = { events: mk("events", "Events"), talk: mk("talk", "Talk") };
    this.root.append(el("div", { class: "tabs" }, this.tabs.events, this.tabs.talk), this.list);
    this.show("events");
  }
  reset() {
    this.lastSeq = -1;
    this.events = [];
    this.talk = [];
    this.unread = 0;
    this.render();
  }
  private show(t: "events" | "talk") {
    this.tab = t;
    if (t === "talk") this.unread = 0;
    this.tabs.events.classList.toggle("on", t === "events");
    this.tabs.talk.classList.toggle("on", t === "talk");
    this.root.classList.toggle("talk", t === "talk");
    this.render();
  }
  update() {
    const fresh = this.app.world.events.filter((e) => e.seq > this.lastSeq);
    if (!fresh.length) return;
    this.lastSeq = fresh[fresh.length - 1]!.seq;
    const said = fresh.filter((e) => e.kind === "speech");
    this.talk = [...this.talk, ...said].slice(-MAX_TALK);
    this.events = [...this.events, ...fresh.filter((e) => e.kind !== "speech")].slice(-MAX_EVENTS);
    if (this.tab !== "talk") this.unread += said.length;
    this.render();
  }
  private render() {
    this.tabs.talk.textContent = this.unread ? `Talk (${this.unread})` : "Talk";
    const w = this.app.world;
    const rows = (this.tab === "talk" ? this.talk : this.events).map((e) => {
      const v = e.villagerId !== undefined ? w.villagers.find((x) => x.id === e.villagerId) : undefined;
      return el(
        "div",
        {
          class: `ev ${e.kind}`,
          on: e.pos ? { click: () => this.app.centerOn(e.pos!.x, e.pos!.y) } : undefined,
          style: e.pos ? { cursor: "pointer" } : undefined,
        },
        el("span", { class: "t", text: tickTime(e.tick) }),
        e.kind === "speech" && v ? el("b", { text: `${v.name}: `, style: { color: v.color } }) : null,
        e.text,
      );
    });
    const atBottom = this.list.scrollTop + this.list.clientHeight >= this.list.scrollHeight - 4;
    this.list.replaceChildren(...rows);
    if (atBottom || this.tab === "events") this.list.scrollTop = this.list.scrollHeight;
  }
}

/** Days a dead villager's name stays in the roster. */
const DEAD_LISTED_DAYS = 7;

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
    const w = this.app.world;
    // The dead stay listed for a week, then their names fade from the list.
    const vs = [...w.villagers]
      .filter((v) => v.alive || w.tick - (v.diedTick ?? w.tick) < DEAD_LISTED_DAYS * TICKS_PER_DAY)
      .sort((a, b) => Number(b.alive) - Number(a.alive));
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

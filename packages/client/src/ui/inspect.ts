import {
  CONFIG,
  GOD_MESSAGE_MAX_CHARS,
  MINUTES_PER_DAY,
  MINUTES_PER_TICK,
  amountAt,
  featureAt,
  freeBeds,
  godSpeak,
  helpersOn,
  invString,
  isBurning,
  terrainAt,
  type Villager,
  describeSkills,
  describeFavourites,
  shrineAvailable,
  describeFaith,
  driveOf,
} from "@avg/sim";
import type { Animal, Building } from "@avg/shared";
import type { App } from "../app.ts";
import { bar, el } from "./dom.ts";

export function tickTime(tick: number): string {
  const total = CONFIG.time.startMinute + tick * MINUTES_PER_TICK;
  const day = Math.floor(total / MINUTES_PER_DAY) + 1;
  const m = Math.floor(total % MINUTES_PER_DAY);
  return `D${day} ${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

const nice = (s: string) => s.replace(/_/g, " ");

export class InspectPanel {
  root = el("div", { class: "panel", attrs: { id: "inspect" } });
  private body = el("div", { class: "body" });
  private speak = el("div", { attrs: { id: "speak" } });
  private text = el("textarea", { attrs: { maxlength: String(GOD_MESSAGE_MAX_CHARS), placeholder: "Speak to this villager as the Watcher…" } });
  private count = el("span", { class: "count" });
  private sendBtn: HTMLButtonElement;
  private lastKey = "";

  private app: App;
  constructor(app: App) {
    this.app = app;
    const close = el("button", { class: "close", text: "×", title: "Close (Esc)", on: { click: () => app.select(null) } });
    this.sendBtn = el("button", { text: "Send", on: { click: () => this.send() } });
    this.text.addEventListener("input", () => this.updateCount());
    this.text.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        this.send();
      }
    });
    this.speak.append(this.text, el("div", { class: "row" }, this.count, this.sendBtn));
    this.root.append(close, this.body, this.speak);
    this.updateCount();
  }

  private updateCount() {
    const n = this.text.value.length;
    this.count.textContent = `${n} / ${GOD_MESSAGE_MAX_CHARS} · only they will hear you`;
    this.sendBtn.disabled = n === 0;
  }

  private send() {
    const sel = this.app.selection;
    if (sel?.kind !== "villager") return;
    const v = this.app.world.villagers.find((x) => x.id === sel.id);
    if (v && godSpeak(this.app.world, v, this.text.value)) {
      this.text.value = "";
      this.updateCount();
      this.update(true);
    }
  }

  update(force = false) {
    const sel = this.app.selection;
    this.root.classList.toggle("open", sel !== null);
    if (!sel) return;
    const w = this.app.world;
    let content: HTMLElement[] = [];
    let speakable = false;
    if (sel.kind === "villager") {
      const v = w.villagers.find((x) => x.id === sel.id);
      if (!v) return this.app.select(null);
      content = this.villager(v);
      speakable = v.alive;
    } else if (sel.kind === "building") {
      const b = w.buildings.get(sel.id);
      if (!b) return this.app.select(null);
      content = this.building(b);
    } else if (sel.kind === "animal") {
      const a = w.animals.find((x) => x.id === sel.id);
      if (!a) return this.app.select(null);
      content = this.animal(a);
    } else {
      content = this.tile(sel.x, sel.y);
    }
    this.speak.classList.toggle("open", speakable);
    // Avoid rebuilding (and losing scroll position) when nothing visible changed.
    const key = JSON.stringify(content.map((c) => c.textContent));
    if (!force && key === this.lastKey) return;
    this.lastKey = key;
    const scroll = this.body.scrollTop;
    this.body.replaceChildren(...content);
    this.body.scrollTop = scroll;
  }

  private villager(v: Villager): HTMLElement[] {
    const out: HTMLElement[] = [];
    out.push(el("h2", { text: v.name, style: { color: v.color } }));
    out.push(el("div", { class: "sub", text: v.preference }));
    out.push(el("div", { class: "sub", text: v.personality }));
    out.push(el("div", { class: "faith", text: `🙏 ${describeFaith(v.faith)}` }));
    const fav = describeFavourites(v.favourites);
    if (fav) out.push(el("div", { class: "faith", text: `🔨 ${fav}` }));
    const drive = driveOf(v);
    if (drive) out.push(el("div", { class: "faith", text: `${drive.icon} ${drive.describe}` }));
    const abilities = describeSkills(v.skills);
    if (abilities.length) {
      out.push(el("div", { class: "abilities" }, ...abilities.map((t) => el("div", { class: Number(/at ([\d.]+)×/.exec(t)?.[1]) < 1 ? "weak" : "strong", text: t }))));
    }
    if (!v.alive) {
      out.push(el("h3", { text: "Dead" }));
      out.push(el("div", { text: `Died of ${v.causeOfDeath ?? "unknown causes"}.` }));
      return out;
    }
    const doing = v.asleep ? (v.bedId !== undefined ? "sleeping in a house" : "sleeping outside") : (v.task?.label ?? "idle");
    out.push(el("h3", { text: "Doing" }));
    out.push(el("div", { text: doing + (v.wantsDecision ? " · thinking…" : "") }));
    if (v.thought) out.push(el("div", { class: "thought", text: `“${v.thought}”` }));
    out.push(el("h3", { text: "Condition" }));
    out.push(
      el(
        "div",
        {},
        bar(v.health, "#e57373", "health"),
        bar(v.hunger, "#ffb74d", "hunger"),
        bar(v.energy, "#64b5f6", "energy"),
        bar(v.warmth, "#ff8a65", "warmth"),
        bar(v.piety, "#e6c35c", "piety"),
      ),
    );
    out.push(el("h3", { text: "Carrying" }));
    out.push(el("div", { text: invString(v.inventory) }));
    if (v.divineWords.length) {
      out.push(el("h3", { text: "Your words to them" }));
      out.push(el("ul", {}, ...[...v.divineWords].reverse().map((m) => el("li", { class: "divine", text: `${tickTime(m.tick)} “${m.text}”` }))));
    }
    if (v.beliefs.length || v.reflections.length) {
      out.push(el("h3", { text: "Beliefs" }));
      if (v.beliefs.length) {
        out.push(el("ul", {}, ...v.beliefs.map((b) => el("li", { class: "belief", text: `${b.text}${b.place ? ` (at ${b.place})` : ""} · ${Math.round(b.confidence)}% sure` }))));
      }
      if (v.reflections.length) out.push(el("div", { class: "sub", text: `Thinking about what you did… (${v.reflections.length})` }));
    }
    if (v.notes.length) {
      out.push(el("h3", { text: "Notes" }));
      out.push(el("ul", {}, ...v.notes.map((n) => el("li", { text: n }))));
    }
    if (v.knownPlaces.size) {
      out.push(el("h3", { text: "Places they know" }));
      out.push(el("div", { text: [...v.knownPlaces].join(", ") }));
    }
    return out;
  }

  private building(b: Building): HTMLElement[] {
    const w = this.app.world;
    const out: HTMLElement[] = [el("h2", { text: nice(b.type) + (b.complete ? "" : " (blueprint)") })];
    const burning = Array.from({ length: b.w * b.h }, (_, k) => isBurning(w, b.pos.x + (k % b.w), b.pos.y + Math.floor(k / b.w))).some(Boolean);
    if (burning || (b.hp ?? 100) < 100) out.push(el("div", { class: "bad", text: `${burning ? "🔥 On fire · " : ""}condition ${Math.max(0, Math.round(b.hp ?? 100))}%` }));
    if (!b.complete) {
      const needs = invString(b.needs);
      out.push(el("h3", { text: "Construction" }));
      out.push(el("div", { text: needs === "nothing" ? "All materials delivered." : `Still needs ${needs}.` }));
      out.push(el("div", { text: `Work left: ${Math.round(b.workLeft)} min · ${helpersOn(w, b)} helping` }));
    }
    if (Object.keys(b.stock).length || ["log_pile", "stone_pile", "granary"].includes(b.type)) {
      out.push(el("h3", { text: "Holds" }));
      out.push(el("div", { text: invString(b.stock) }));
    }
    if (b.type === "house" && b.complete) {
      const names = b.sleepers.map((id) => w.villagers.find((v) => v.id === id)?.name).filter(Boolean);
      out.push(el("h3", { text: "Beds" }));
      out.push(el("div", { text: `${freeBeds(b)} free${names.length ? ` · sleeping: ${names.join(", ")}` : ""}` }));
    }
    if ((b.type === "shrine" || b.type === "temple") && b.complete) {
      out.push(el("h3", { text: "Ritual" }));
      out.push(
        el("div", {
          text: w.ritual?.shrineId === b.id
            ? "A ritual is being held here now."
            : shrineAvailable(w, b)
              ? "Open: two villagers can ask you for a new soul here today."
              : "Held today. It can be used again tomorrow.",
        }),
      );
    }
    if (b.type === "shrine" || b.type === "temple") {
      out.push(el("h3", { text: "Offerings to you" }));
      out.push(el("div", { text: b.offered ? invString(b.offered) : "none yet" }));
    }
    if (b.crop) {
      out.push(el("h3", { text: "Crop" }));
      out.push(el("div", { text: b.crop.stage === "growing" ? `growing (${Math.round(b.crop.progress * 100)}%)` : b.crop.stage }));
    }
    return out;
  }

  private animal(a: Animal): HTMLElement[] {
    const w = this.app.world;
    const prey = a.targetId !== undefined ? w.villagers.find((v) => v.id === a.targetId) : undefined;
    const doing =
      a.state === "hunt" ? `going after ${prey?.name ?? "someone"}`
      : a.state === "flee" ? `running from ${prey?.name ?? "someone"}`
      : a.state === "leave" ? "leaving"
      : "wandering";
    const max = CONFIG.animals.health[a.kind] ?? 1;
    return [
      el("h2", { text: a.kind }),
      el("div", { class: "sub", text: a.kind === "wolf" ? "Hunts lone villagers at night." : a.kind === "boar" ? "Charges anyone who comes close." : "Game: runs from people; hunt it for meat." }),
      el("h3", { text: "Doing" }),
      el("div", { text: doing }),
      el("h3", { text: "Condition" }),
      bar((a.health / max) * 100, "#e57373", "health"),
    ];
  }

  private tile(x: number, y: number): HTMLElement[] {
    const w = this.app.world;
    const f = featureAt(w, x, y);
    const out: HTMLElement[] = [el("h2", { text: f !== "none" ? f : terrainAt(w, x, y) }), el("div", { class: "sub", text: `(${x}, ${y})` })];
    if (isBurning(w, x, y)) out.push(el("div", { class: "bad", text: "🔥 On fire" }));
    if (f === "tree" || f === "rock" || f === "bush") {
      const what = { tree: "wood", rock: "stone", bush: "berries" }[f];
      out.push(el("div", { text: `${amountAt(w, x, y)} ${what} left` }));
    }
    const places = w.places.filter((p) => Math.hypot(p.pos.x - x, p.pos.y - y) <= 5);
    if (places.length) {
      out.push(el("h3", { text: "Known as" }));
      out.push(el("ul", {}, ...places.map((p) => el("li", { text: `“${p.name}”, named by ${p.namedBy}` }))));
    }
    return out;
  }
}

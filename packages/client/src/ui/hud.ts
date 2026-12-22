import { WEATHER_KINDS, type WeatherKind } from "@avg/shared";
import { CREATIONS, PERSONAL_BLESSINGS, SMITES, CONFIG, MINUTES_PER_TICK, clock, dayNumber, editForecast, ritualInfo, villageSummary } from "@avg/sim";
import { ScriptedBrain } from "@avg/brain";
import type { App, Tool } from "../app.ts";
import { el, fmt } from "./dom.ts";
import { PopulationGraph } from "./popgraph.ts";

const WEATHER_ICON: Record<WeatherKind, string> = { clear: "☀️", rain: "🌧️", storm: "⛈️", blizzard: "🌨️", drought: "🔥" };
const TOOL_INFO: Record<Tool, { icon: string; label: string; key: string }> = {
  inspect: { icon: "🔍", label: "Inspect", key: "1" },
  nourish: { icon: "🍞", label: "Nourish", key: "2" },
  warmth: { icon: "🔥", label: "Warmth", key: "3" },
  rest: { icon: "💤", label: "Rest", key: "4" },
  heal: { icon: "✚", label: "Heal", key: "5" },
  tree: { icon: "🌳", label: "Tree", key: "6" },
  bush: { icon: "🫐", label: "Berries", key: "7" },
  rock: { icon: "🪨", label: "Rock", key: "8" },
  lightning: { icon: "⚡", label: "Lightning", key: "z" },
  fire: { icon: "🔥", label: "Fire", key: "x" },
  meteor: { icon: "☄️", label: "Meteor", key: "c" },
  famine: { icon: "🥀", label: "Famine", key: "v" },
};

const SMITE_TITLE: Record<string, string> = {
  lightning: "Lightning: strikes one spot (a villager, an animal, a building or a tree)",
  fire: "Fire: sets a spot alight; it spreads faster in wind and drought",
  meteor: "Meteor: smashes everything in a wide circle and leaves a crater",
  famine: "Famine: click anywhere; stored food rots, crops and berry bushes wither",
};

export class StatusBar {
  root = el("div", { class: "panel", attrs: { id: "status" } });
  private clockEl = el("span", { class: "clock" });
  private info = el("span");
  private pauseBtn: HTMLButtonElement;
  private app: App;
  /** Population by day (opened from the status bar). */
  graph: PopulationGraph;
  constructor(app: App) {
    this.app = app;
    this.graph = new PopulationGraph(app);
    this.pauseBtn = el("button", { text: "⏸", title: "Pause (Space)", on: { click: () => app.setPaused(!app.paused) } });
    const newBtn = el("button", {
      text: "⟳",
      title: "New world",
      on: {
        click: () => {
          const seed = prompt("Start a new world? The current village will be lost.\nSeed:", String(Math.floor(Math.random() * 1e6)));
          if (seed !== null) app.newWorld(Number(seed) || 1);
        },
      },
    });
    const graphBtn = el("button", { text: "📈", title: "Population by day", on: { click: () => this.graph.toggle() } });
    this.info.style.cursor = "pointer";
    this.info.title = "Click for population by day";
    this.info.addEventListener("click", () => this.graph.toggle());
    this.root.append(this.pauseBtn, newBtn, this.clockEl, this.info, graphBtn);
  }
  update() {
    const w = this.app.world;
    const s = villageSummary(w);
    this.clockEl.textContent = `Day ${dayNumber(w) + 1} · ${clock(w)}`;
    const dead = w.villagers.filter((v) => !v.alive);
    const bedsWarn = s.beds < s.population ? " ⚠" : "";
    const shrines = ritualInfo(w);
    const foodWarn = s.foodDays < 1.5 ? " ⚠" : "";
    this.info.textContent =
      `👥 ${s.population}   🪦 ${dead.length}   🛏 ${s.beds}${bedsWarn}   🌾 ${s.foodDays}d${foodWarn}   ` +
      `🪵 ${s.stores.wood ?? 0}   🪨 ${s.stores.stone ?? 0}   ⛩️ ${shrines.shrinesFree}/${shrines.shrines}`;
    this.info.title = dead.length
      ? `Deaths: ${dead.length}\n${dead.map((v) => `${v.name}: ${v.causeOfDeath ?? "unknown"}, day ${Math.floor((CONFIG.time.startMinute + (v.diedTick ?? 0) * MINUTES_PER_TICK) / 1440) + 1}`).join("\n")}`
      : "No deaths yet";
    this.info.title += `\nShrines that can still hold a ritual today: ${shrines.shrinesFree} of ${shrines.shrines}`;
    this.info.title += "\nClick for population by day";
    this.pauseBtn.textContent = this.app.paused ? "▶" : "⏸";
    this.graph.update();
  }
}

export class MetricsPanel {
  root = el("div", { class: "panel", attrs: { id: "metrics" } });
  /** Kept between updates: replacing it would restart its flashing. */
  private brain = el("div");
  private rows = el("div");
  private app: App;
  constructor(app: App) {
    this.app = app;
    this.root.append(this.brain, this.rows);
  }
  update() {
    const m = this.app.scheduler.metrics();
    const row = (k: string, v: string) => el("div", { class: "row" }, el("span", { text: k }), el("span", { text: v }));
    // Without a model the villagers aren't thinking for themselves: make that hard to miss.
    const scripted = this.app.scheduler.brain instanceof ScriptedBrain;
    this.brain.className = `brain${this.app.brainOk ? "" : " bad"}${scripted ? " scripted" : ""}`;
    this.brain.textContent = `Brain: ${m.brain}`;
    this.brain.title = this.app.brainStatus;
    this.rows.replaceChildren(
      el("div", { class: "row" }, el("span", { text: "tokens/s" }), el("span", { class: "big", text: fmt(m.genTps) })),
      row("prompt tok/s", fmt(m.promptTps)),
      row("decisions/s", fmt(m.decisionsPerSec, 1)),
      ...(m.reflectionsPerSec ? [row("reflections/s", fmt(m.reflectionsPerSec, 1))] : []),
      row("avg decision", m.avgDecisionMs ? `${fmt(m.avgDecisionMs / 1000, 1)} s` : "–"),
      row("queue / in flight", `${m.queued} / ${m.inFlight}`),
      ...(m.errors ? [row("errors", String(m.errors))] : []),
    );
  }
}

export class ForecastStrip {
  root = el("div", { class: "panel", attrs: { id: "forecast" } });
  menu = el("div", { class: "panel", attrs: { id: "forecast-menu" } });
  private editing: number | null = null;
  private app: App;
  constructor(app: App) {
    this.app = app;
    document.addEventListener("pointerdown", (e) => {
      if (!this.root.contains(e.target as Node) && !this.menu.contains(e.target as Node)) this.close();
    });
  }
  close() {
    this.editing = null;
    this.menu.classList.remove("open");
  }
  update() {
    const w = this.app.world;
    const today = dayNumber(w);
    this.root.replaceChildren(
      ...w.weather.forecast.map((d) => {
        const shown = d.day === today ? (w.weather.pending?.weather ?? w.weather.current) : d.weather;
        const label = d.day === today ? "Today" : d.day === today + 1 ? "Tomorrow" : `Day ${d.day + 1}`;
        return el(
          "div",
          {
            class: `fday${d.day === today ? " today" : ""}${d.edited ? " edited" : ""}`,
            title: `${label}: ${shown}, wind ${Math.round(d.windStrength * 100)}%${d.edited ? " (edited by you)" : ""}\nClick to change.`,
            on: { click: () => this.open(d.day) },
          },
          el("div", { class: "icon", text: WEATHER_ICON[shown] }),
          el("div", { class: "lbl", text: label }),
          el("div", { class: "lbl", text: `wind ${"·".repeat(1 + Math.round(d.windStrength * 2))}` }),
        );
      }),
    );
    if (this.editing !== null && !w.weather.forecast.some((d) => d.day === this.editing)) this.close();
  }
  private open(day: number) {
    this.editing = day;
    const w = this.app.world;
    const f = w.weather.forecast.find((d) => d.day === day);
    if (!f) return;
    const isToday = day === dayNumber(w);
    const set = (change: { weather?: WeatherKind; windStrength?: number }) => {
      editForecast(this.app.world, day, change);
      this.update();
      this.open(day);
    };
    this.menu.replaceChildren(
      el("div", { text: isToday ? "Change today's weather (arrives within the hour; villagers may notice)" : `Weather for day ${day + 1}` }),
      el(
        "div",
        { class: "opts" },
        ...WEATHER_KINDS.map((k) =>
          el("button", { class: f.weather === k ? "on" : "", text: `${WEATHER_ICON[k]} ${k}`, on: { click: () => set({ weather: k }) } }),
        ),
      ),
      el(
        "div",
        { class: "opts" },
        el("span", { class: "lbl", text: "Wind:" }),
        ...[0.1, 0.4, 0.7, 1].map((s, i) =>
          el("button", {
            class: Math.abs(f.windStrength - s) < 0.15 ? "on" : "",
            text: ["calm", "breeze", "strong", "gale"][i]!,
            on: { click: () => set({ windStrength: s }) },
          }),
        ),
      ),
    );
    this.menu.classList.add("open");
  }
}

export class Toolbar {
  root = el("div", { class: "panel", attrs: { id: "toolbar" } });
  private buttons = new Map<Tool, HTMLButtonElement>();
  private app: App;
  constructor(app: App) {
    this.app = app;
    const tools: Tool[] = ["inspect", ...PERSONAL_BLESSINGS, ...CREATIONS, ...SMITES];
    for (const t of tools) {
      const info = TOOL_INFO[t];
      const b = el(
        "button",
        {
          class: (SMITES as readonly string[]).includes(t) ? "smite" : undefined,
          title:
            (t === "inspect"
              ? "Click things to inspect them"
              : (CREATIONS as readonly string[]).includes(t)
                ? `Create: click or drag on empty land to make ${t === "bush" ? "berry bushes" : `${t}s`} appear`
                : (SMITES as readonly string[]).includes(t)
                  ? SMITE_TITLE[t]!
                  : `Blessing: click a villager to ${t} them`) + ` (key ${info.key.toUpperCase()})`,
          on: { click: () => app.setTool(app.tool === t ? "inspect" : t) },
        },
        el("span", { class: "icon", text: info.icon }),
        el("span", { class: "lbl", text: info.label }),
      );
      this.buttons.set(t, b);
      if (t === "nourish") this.root.append(el("span", { class: "group", text: "Bless" }));
      if (t === "tree") this.root.append(el("span", { class: "group", text: "Create" }));
      if (t === "lightning") this.root.append(el("span", { class: "group", text: "Smite" }));
      this.root.append(b);
    }
    addEventListener("keydown", (e) => {
      if ((e.target as HTMLElement).closest("textarea, input")) return;
      const t = tools.find((x) => TOOL_INFO[x].key === e.key);
      if (t) app.setTool(t);
    });
  }
  update() {
    for (const [t, b] of this.buttons) b.classList.toggle("on", this.app.tool === t);
  }
}

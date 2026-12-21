import { ScriptedBrain, runRitual, type CurrentProposal, type RitualLine, type RitualResult } from "@avg/brain";
import { CONFIG, describeSkills, proposalSkills, proposalWords, resolveRitual, type Villager, type World } from "@avg/sim";
import type { App } from "../app.ts";
import { el } from "./dom.ts";

const WORK_LABEL: Record<string, string> = {
  woodcutting: "Woodcutter",
  masonry: "Mason",
  building: "Builder",
  farming: "Farmer and forager",
  hunting: "Hunter",
};

/**
 * The shrine ritual pop-up: pauses the game, shows the founders' conversation as it happens and
 * the proposal they are shaping, then lets the player approve or deny what they agree on.
 */
/** After the founders agree, the request is granted if the player neither approves nor denies. */
const AUTO_APPROVE_MS = 30_000;
/** A failed ritual's pop-up closes by itself after this long. */
const AUTO_CLOSE_MS = 10_000;

export class RitualModal {
  root = el("div", { attrs: { id: "ritual" } });
  /** True while a ritual is on screen. */
  active = false;
  private app: App;
  private onDone: (born?: Villager) => void;
  private chat = el("div", { class: "chat" });
  private card = el("div", { class: "card" });
  private status = el("div", { class: "status" });
  private approveBtn = el("button", { class: "approve", text: "Approve" });
  private denyBtn = el("button", { class: "deny", text: "Deny" });
  private closeBtn = el("button", { text: "Close" });
  private thinking = el("div", { class: "thinking" });
  private abort?: AbortController;
  private timer?: ReturnType<typeof setInterval>;

  constructor(app: App, onDone: (born?: Villager) => void) {
    this.app = app;
    this.onDone = onDone;
  }

  /** Begin the ritual under way in the world (w.ritual must be set). */
  start(w: World) {
    const rit = w.ritual!;
    const founders = rit.founders.map((id) => w.villagers.find((v) => v.id === id)!);
    const [a, b] = founders as [Villager, Villager];
    const colorOf = new Map(founders.map((v) => [v.name, v.color]));
    const wasPaused = this.app.paused;
    this.active = true;
    this.app.setPaused(true);

    const name = (v: Villager) => el("span", { text: v.name, attrs: { style: `color:${v.color}` } });
    this.chat.replaceChildren();
    this.card.replaceChildren(el("div", { class: "empty", text: "No one proposed yet." }));
    this.thinking.textContent = "";
    this.chat.append(this.thinking);
    this.approveBtn.disabled = this.denyBtn.disabled = true;
    this.approveBtn.hidden = this.denyBtn.hidden = false;
    this.closeBtn.hidden = true;
    this.root.replaceChildren(
      el(
        "div",
        { class: "panel box" },
        el("h2", {}, name(a), " and ", name(b), " wish to bring a new soul into the village."),
        el("div", { class: "body" }, el("div", { class: "left" }, el("h3", { text: "At the shrine" }), this.chat), el("div", { class: "right" }, el("h3", { text: "They ask for" }), this.card)),
        el("div", { class: "foot" }, this.status, el("div", { class: "buttons" }, this.denyBtn, this.approveBtn, this.closeBtn)),
      ),
    );
    this.root.classList.add("open");

    const maxMs = CONFIG.ritual.maxSeconds * 1000;
    const t0 = performance.now();
    let messages = 0, result: RitualResult | undefined;
    const showStatus = () => {
      if (result) return;
      const secs = Math.max(0, Math.ceil((maxMs - (performance.now() - t0)) / 1000));
      this.status.textContent = `${messages} of ${CONFIG.ritual.maxMessages} messages · ${secs} s left`;
    };
    this.timer = setInterval(showStatus, 250);
    showStatus();

    const addLine = (l: RitualLine) => {
      messages += l.speakerId === undefined ? 0 : 1;
      const row =
        l.speakerId === undefined
          ? el("div", { class: "note", text: l.text })
          : el("div", { class: "line" }, el("b", { text: `${l.speaker}: `, attrs: { style: `color:${colorOf.get(l.speaker)}` } }), el("span", { text: l.text, attrs: { style: `color:${colorOf.get(l.speaker)}` } }));
      this.chat.insertBefore(row, this.thinking);
      this.thinking.textContent = "";
      this.chat.scrollTop = this.chat.scrollHeight;
      showStatus();
    };
    const showProposal = (c: CurrentProposal) => {
      const p = c.proposal;
      this.card.replaceChildren(
        el("div", { class: "pname", text: p.name }),
        el("div", { class: "pwork", text: WORK_LABEL[p.work] ?? p.work }),
        el("div", { class: "ppers", text: p.personality }),
        el("div", { class: "abilities" }, ...describeSkills(proposalSkills(p)).map((t, i) => el("div", { class: i === 0 ? "strong" : "weak", text: t }))),
        el("div", { class: "pmeta", text: `${proposalWords(p)} / ${CONFIG.ritual.maxProposalWords} words · proposed by ${c.by}` }),
        el(
          "div",
          { class: "pagree" },
          ...founders.map((f) => el("span", { class: c.supporters.includes(f.name) ? "yes" : "no", text: `${c.supporters.includes(f.name) ? "✓" : "…"} ${f.name}` })),
        ),
      );
    };

    const finish = (outcome: "approved" | "denied" | "failed") => {
      this.abort?.abort();
      clearInterval(this.timer);
      this.root.classList.remove("open");
      this.active = false;
      const born = this.app.world === w ? resolveRitual(w, outcome, result?.proposal) : undefined;
      this.app.setPaused(wasPaused);
      this.onDone(born);
    };
    this.approveBtn.onclick = () => finish("approved");
    this.denyBtn.onclick = () => finish("denied");
    this.closeBtn.onclick = () => finish("failed");

    this.abort = new AbortController();
    const brain = this.app.scheduler.brain;
    void runRitual(
      w,
      (input, v) => brain.ritualTurn(input, v),
      {
        onLine: addLine,
        onProposal: showProposal,
        onThinking: (n) => (this.thinking.textContent = `${n} is speaking…`),
        onStats: (s) => this.app.scheduler.record(s),
      },
      { signal: this.abort.signal, minTurnMs: brain instanceof ScriptedBrain ? 1500 : 0 },
    ).then((r) => {
      if (!this.active || this.app.world !== w) return;
      result = r;
      clearInterval(this.timer);
      this.thinking.textContent = "";
      if (r.agreed) {
        // If the Watcher says nothing, it is granted.
        const until = performance.now() + AUTO_APPROVE_MS;
        const tick = () => {
          const left = Math.ceil((until - performance.now()) / 1000);
          if (left <= 0) return finish("approved");
          this.status.textContent = `They have agreed. Will you grant it? (granted in ${left} s if you say nothing)`;
        };
        tick();
        this.timer = setInterval(tick, 250);
        this.approveBtn.disabled = this.denyBtn.disabled = false;
      } else {
        // Closes by itself after a while.
        const until = performance.now() + AUTO_CLOSE_MS;
        const tick = () => {
          const left = Math.ceil((until - performance.now()) / 1000);
          if (left <= 0) return finish("failed");
          this.status.textContent = `They could not agree (${r.reason}). The ritual failed. (closing in ${left} s)`;
        };
        tick();
        this.timer = setInterval(tick, 250);
        this.approveBtn.hidden = this.denyBtn.hidden = true;
        this.closeBtn.hidden = false;
      }
    });
  }

  /** Drop a ritual on screen without resolving it (a new world replaced this one). */
  cancel() {
    if (!this.active) return;
    this.abort?.abort();
    clearInterval(this.timer);
    this.root.classList.remove("open");
    this.active = false;
  }
}

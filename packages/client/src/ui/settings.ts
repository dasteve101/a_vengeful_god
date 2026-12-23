import { DEFAULT_URL, loadSettings, saveSettings, type BrainMode } from "../brainSettings.ts";
import { el } from "./dom.ts";

/** Brain settings panel: choose scripted villagers or a llama-server. */
export class SettingsPanel {
  root = el("div", { class: "panel", attrs: { id: "settings" } });
  private status = el("div", { class: "status" });
  private onApply: () => Promise<string>;

  constructor(onApply: () => Promise<string>) {
    this.onApply = onApply;
    const s = loadSettings();
    const mode = el("select", {}, ...(
      [["auto", "llama-server, or scripted if unreachable"], ["llama", "llama-server only"], ["scripted", "Scripted villagers (no model)"]] as const
    ).map(([v, label]) => {
      const o = el("option", { text: label, attrs: { value: v } });
      if (v === s.mode) o.selected = true;
      return o;
    }));
    const url = el("input", { attrs: { type: "text", value: s.url, spellcheck: "false" } });
    const apply = el("button", {
      text: "Connect",
      on: {
        click: async () => {
          saveSettings({ mode: mode.value as BrainMode, url: url.value.trim() || DEFAULT_URL });
          this.status.textContent = "Connecting…";
          this.status.textContent = await this.onApply();
        },
      },
    });
    const close = el("button", { class: "close", text: "×", on: { click: () => this.toggle(false) } });
    this.root.append(
      close,
      el("h3", { text: "Villager minds" }),
      el("label", {}, "Brain ", mode),
      el("label", {}, "llama-server URL ", url),
      el("div", { class: "row" }, apply),
      this.status,
      el(
        "p",
        { class: "hint" },
        "The villagers think with a model on your own graphics card (AMD, NVIDIA, Intel or Apple). Recommended: MiniCPM5-15B-A2.5B. ",
        el("a", { text: "How to set it up", attrs: { href: "https://github.com/dasteve101/a_vengeful_god#villager-minds-local-model-server", target: "_blank", rel: "noopener" } }),
        ". Your browser may ask to allow access to local network devices.",
      ),
    );
  }

  setStatus(text: string) {
    this.status.textContent = text;
  }

  toggle(open = !this.root.classList.contains("open")) {
    this.root.classList.toggle("open", open);
  }
}

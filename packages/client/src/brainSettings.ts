import { ChatBrain, LlamaBrain, ScriptedBrain, probeServer, type Brain } from "@avg/brain";

export type BrainMode = "auto" | "llama" | "scripted";
export interface BrainSettings {
  mode: BrainMode;
  url: string;
}

const KEY = "avg-brain-settings";
export const DEFAULT_URL = "http://127.0.0.1:8080";

export function loadSettings(): BrainSettings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<BrainSettings>;
    return { mode: s.mode ?? "auto", url: s.url || DEFAULT_URL };
  } catch {
    return { mode: "auto", url: DEFAULT_URL };
  }
}

export function saveSettings(s: BrainSettings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

export interface Connection {
  brain: Brain;
  /** Human-readable status for the UI. */
  status: string;
  ok: boolean;
  llama?: { url: string };
}

/** Pick a brain from the settings: llama-server if reachable, otherwise scripted. */
export async function connect(s: BrainSettings): Promise<Connection> {
  if (s.mode === "scripted") return { brain: new ScriptedBrain(), status: "Scripted villagers (no model).", ok: true };
  try {
    const info = await probeServer(s.url);
    return {
      // Each villager is one long chat if the server has room for it, otherwise prompted afresh each time.
      brain: ChatBrain.fits(info) ? new ChatBrain(s.url, info) : new LlamaBrain(s.url, info),
      status: `Connected to ${info.model} at ${s.url} (${info.slots} slots${info.thinking ? "; villagers think before they act" : ""}${info.vision ? "; villagers also see the map around them" : ""}).`,
      ok: true,
      llama: { url: s.url },
    };
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return {
      brain: new ScriptedBrain(),
      status: `Could not reach llama-server at ${s.url} (${why}). Using scripted villagers.`,
      ok: false,
    };
  }
}

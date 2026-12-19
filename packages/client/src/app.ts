import type { Scheduler } from "@avg/brain";
import type { Creation, PersonalBlessing, Smite, World } from "@avg/sim";
import type { Camera, Renderer } from "./render/renderer.ts";

export type Selection =
  | { kind: "villager"; id: number }
  | { kind: "building"; id: number }
  | { kind: "tile"; x: number; y: number }
  | { kind: "animal"; id: number }
  | null;

export type Tool = "inspect" | PersonalBlessing | Creation | Smite;

/** Shared state the UI pieces read and change. */
export interface App {
  world: World;
  scheduler: Scheduler;
  renderer: Renderer;
  cam: Camera;
  selection: Selection;
  tool: Tool;
  paused: boolean;
  follow: boolean;
  /** Brain connection status for the UI. */
  brainStatus: string;
  brainOk: boolean;
  /** llama-server URL when connected to one. */
  llamaUrl?: string;
  select(s: Selection): void;
  setTool(t: Tool): void;
  setPaused(p: boolean): void;
  newWorld(seed: number): void;
  centerOn(x: number, y: number): void;
}

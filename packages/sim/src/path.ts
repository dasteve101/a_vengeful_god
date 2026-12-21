import type { Vec } from "@avg/shared";
import { passable as walkable, type World } from "./world.ts";

// Reused scratch buffers (one search at a time; the sim is single-threaded).
let size = 0;
let gCost = new Float32Array(0);
let came = new Int32Array(0);
let stamp = new Uint32Array(0);
let closed = new Uint32Array(0);
let gen = 0;

function ensure(n: number) {
  if (n === size) return;
  size = n;
  gCost = new Float32Array(n);
  came = new Int32Array(n);
  stamp = new Uint32Array(n);
  closed = new Uint32Array(n);
  gen = 0;
}

const NEIGHBOURS = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
] as const;

export interface PathOptions {
  /** Point to steer towards (A* heuristic). Omit for a plain nearest-first (Dijkstra) search. */
  toward?: Vec;
  /** Give up after expanding this many tiles. */
  maxNodes?: number;
  /** Which tiles can be walked on (default: what villagers can walk on). */
  passable?: (w: World, x: number, y: number) => boolean;
}

/**
 * Find a walkable path from `start` to the closest tile satisfying `isGoal`.
 * Returns the tiles to step through (excluding start); [] if start is already a goal;
 * null if no goal is reachable within the node budget.
 */
export function findPath(
  w: World,
  start: Vec,
  isGoal: (x: number, y: number) => boolean,
  opts: PathOptions = {},
): Vec[] | null {
  if (isGoal(start.x, start.y)) return [];
  const W = w.width;
  ensure(W * w.height);
  gen++;
  if (gen === 0xffffffff) {
    stamp.fill(0);
    closed.fill(0);
    gen = 1;
  }
  const maxNodes = opts.maxNodes ?? 12000;
  const passable = opts.passable ?? walkable;
  const t = opts.toward;
  const h = t
    ? (x: number, y: number) => {
        const dx = Math.abs(x - t.x), dy = Math.abs(y - t.y);
        return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
      }
    : () => 0;

  const heap = new MinHeap();
  const s = start.y * W + start.x;
  gCost[s] = 0;
  stamp[s] = gen;
  came[s] = -1;
  heap.push(s, h(start.x, start.y));

  let expanded = 0;
  while (heap.size) {
    const cur = heap.pop();
    if (closed[cur] === gen) continue;
    closed[cur] = gen;
    const cx = cur % W, cy = (cur - cx) / W;
    if (cur !== s && isGoal(cx, cy)) return reconstruct(cur, s, W);
    if (++expanded > maxNodes) return null;
    const g = gCost[cur]!;
    for (const [dx, dy, cost] of NEIGHBOURS) {
      const nx = cx + dx, ny = cy + dy;
      if (!passable(w, nx, ny)) continue;
      // No cutting corners past obstacles.
      if (dx !== 0 && dy !== 0 && (!passable(w, cx + dx, cy) || !passable(w, cx, cy + dy))) continue;
      const n = ny * W + nx;
      if (closed[n] === gen) continue;
      const ng = g + cost;
      if (stamp[n] !== gen || ng < gCost[n]!) {
        stamp[n] = gen;
        gCost[n] = ng;
        came[n] = cur;
        heap.push(n, ng + h(nx, ny));
      }
    }
  }
  return null;
}

function reconstruct(end: number, start: number, W: number): Vec[] {
  const out: Vec[] = [];
  let c = end;
  while (c !== start && c !== -1) {
    out.push({ x: c % W, y: Math.floor(c / W) });
    c = came[c]!;
  }
  return out.reverse();
}

class MinHeap {
  private ids: number[] = [];
  private keys: number[] = [];
  get size() {
    return this.ids.length;
  }
  push(id: number, key: number) {
    const ids = this.ids, keys = this.keys;
    let i = ids.length;
    ids.push(id);
    keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p]! <= key) break;
      ids[i] = ids[p]!;
      keys[i] = keys[p]!;
      i = p;
    }
    ids[i] = id;
    keys[i] = key;
  }
  pop(): number {
    const ids = this.ids, keys = this.keys;
    const top = ids[0]!;
    const lastId = ids.pop()!;
    const lastKey = keys.pop()!;
    const n = ids.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && keys[r]! < keys[l]! ? r : l;
        if (keys[c]! >= lastKey) break;
        ids[i] = ids[c]!;
        keys[i] = keys[c]!;
        i = c;
      }
      ids[i] = lastId;
      keys[i] = lastKey;
    }
    return top;
  }
}

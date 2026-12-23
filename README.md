# A Vengeful God

A 2D top-down medieval village where small local language models control the villagers.
They must eat, sleep, keep warm and build to survive, and they try to please the god
watching them: you. See [DESIGN.md](DESIGN.md) for the full design.

**Play (early preview):** https://dasteve101.github.io/a_vengeful_god/

## In action

[![Lightning strikes a villager; click to watch all six clips](packages/client/public/clips/1-smite.gif)](https://dasteve101.github.io/a_vengeful_god/clips/#1)

**[▶ Watch the clips full size](https://dasteve101.github.io/a_vengeful_god/clips/)** · [Smite](https://dasteve101.github.io/a_vengeful_god/clips/#1) · [Blizzard](https://dasteve101.github.io/a_vengeful_god/clips/#2) · [Ritual](https://dasteve101.github.io/a_vengeful_god/clips/#3) · [Fire](https://dasteve101.github.io/a_vengeful_god/clips/#4) · [Meteor](https://dasteve101.github.io/a_vengeful_god/clips/#5) · [Wolves](https://dasteve101.github.io/a_vengeful_god/clips/#6)

The game runs entirely in the browser. The villagers' minds come from a language model
served by [llama.cpp](https://github.com/ggml-org/llama.cpp) running on your own machine.

## Status

- [x] Model benchmark (llama.cpp, Vulkan)
- [x] Simulation core (world, needs, actions, pathfinding, weather forecast, blessings)
- [x] Browser client (map, inspect, god speech, blessings, editable forecast, bubbles, saving)
- [x] Model-driven villagers (llama-server, model-invented founders)
- [x] Speech and cooperation (talk while working, addressed speech, Talk log)
- [x] Fire, animals, hazards (wolves, boars, game, hunting, fleeing, firefighting)
- [x] Watcher powers, reflection, beliefs (lightning, fire, meteor, famine; weather via the forecast)
- [x] Shrine ritual and population growth (founders talk it through; you approve or deny); villager strengths and weaknesses

## Development

Requires Node 24+ (TypeScript files run directly, no build step).

```sh
npm install
npm run dev                                # browser client at http://localhost:5173
npm test                                   # sim unit tests
npm run typecheck
node packages/sim/src/headless.ts 6 42     # run 6 days with scripted villagers, seed 42
```

URL options: `?seed=N` starts a fresh world from a seed, `?new` forces a new random world,
`?speed=N` runs the world N times faster (for testing). Otherwise the saved village is resumed.

### Villager minds (local model server)

The villagers think with a language model that runs on your own graphics card, served by
[llama.cpp](https://github.com/ggml-org/llama.cpp). Neither the model nor llama.cpp is in this repo.

**1. Get llama.cpp.** Download a build for your GPU from its
[releases](https://github.com/ggml-org/llama.cpp/releases) and unpack it into
`vendor/llama.cpp/current/`, so that `llama-server` is directly inside. The game is tested with
build [b13368](https://github.com/ggml-org/llama.cpp/releases/tag/b13368); much older ones cannot run the recommended model.

| GPU | Build to download |
|---|---|
| AMD | `vulkan` (or `rocm`) |
| NVIDIA | `cuda`, with the matching `cudart` file unpacked beside it; or `vulkan` |
| Intel | `vulkan` (or `sycl`) |
| Apple silicon | `macos-arm64` |

The game has only been tested on an AMD card (RX 6750 XT, 12 GB, Linux, Vulkan). The others are
supported by llama.cpp and should work the same way.

**2. Get the model.** Recommended:
[MiniCPM5-15B-A2.5B](https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B-GGUF) (Apache 2.0). It makes
sensible choices, and is quick for its size. Put
[MiniCPM5-15B-A2.5B-Q4_K_M.gguf](https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B-GGUF/resolve/main/MiniCPM5-15B-A2.5B-Q4_K_M.gguf)
(9.1 GB) into `models/`. A smaller choice is
[Qwen3-4B-Instruct-2507-Q4_K_M.gguf](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf) (2.5 GB).

**3. Start the server** with the line for your card's memory (model, slots, context per slot, port):

```sh
# 12 GB or more: all on the GPU (fills nearly all of a 12 GB card; for more room, lower 16384)
tools/bench/run-server.sh MiniCPM5-15B-A2.5B-Q4_K_M.gguf 8 16384 8080 -ctk q8_0 -ctv q8_0

# 6 to 10 GB: part of the model in ordinary memory (about 5 GB on the GPU; slower)
tools/bench/run-server.sh MiniCPM5-15B-A2.5B-Q4_K_M.gguf 8 6144 8080 -ctk q8_0 -ctv q8_0 --n-cpu-moe 18

# 8 GB, or a smaller model for speed: Qwen3-4B (about 6 GB on the GPU), but less sensible villagers
tools/bench/run-server.sh Qwen3-4B-Instruct-2507-Q4_K_M.gguf 8 6144 8080 -ctk q8_0 -ctv q8_0
```

With `--n-cpu-moe`, a lower number puts more on the GPU: use the lowest that fits. The script is for
bash (on Windows: Git Bash or WSL). It uses the first GPU llama.cpp lists; if that is the wrong one,
see the list with `llama-server --list-devices` and choose with `LLAMA_DEVICE`, e.g.
`LLAMA_DEVICE=Vulkan1 tools/bench/run-server.sh ...`. `LLAMA_SERVER` points it at another build.

**4. Open the game** (locally or on GitHub Pages). It connects to `http://127.0.0.1:8080`
automatically; change this with the ⚙ button. The browser may ask permission to access local
network devices. If "Brain: scripted (no model)" flashes in the corner, it did not find the server,
and the villagers follow simple scripted behaviour instead.

With 6,000 tokens or more per slot each villager is one long chat that is compacted when it fills
up (more context: longer memory). With less, they are prompted afresh for every decision. One slot
is kept for rituals and reflections, so 8 slots suit up to 7 villagers; more will be slower.

Other tools:

```sh
node packages/brain/src/live.ts 60      # run the village for 60 s in the terminal, printing decisions
FIRE_AT=40 FIRE_ON=granary node packages/brain/src/live.ts 120   # ...and set the granary alight at 40 s
WOLVES_AT=80 node packages/brain/src/live.ts 125                 # ...or send wolves at the loneliest villager
node tools/bench/src/bench.ts --label x # benchmark a model on sample villager prompts
```

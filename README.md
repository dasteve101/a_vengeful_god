# A Vengeful God

A 2D top-down medieval village where small local language models control the villagers.
They must eat, sleep, keep warm and build to survive, and they try to please the god
watching them: you. See [DESIGN.md](DESIGN.md) for the full design.

**Play (early preview):** https://dasteve101.github.io/a_vengeful_god/

## In action

[![Lightning strikes a villager; click to watch all six clips](packages/client/public/clips/1-smite.gif)](https://dasteve101.github.io/a_vengeful_god/clips/#1)

**[▶ Watch the clips full size](https://dasteve101.github.io/a_vengeful_god/clips/)** · [Smite](https://dasteve101.github.io/a_vengeful_god/clips/#1) · [Blizzard](https://dasteve101.github.io/a_vengeful_god/clips/#2) · [Ritual](https://dasteve101.github.io/a_vengeful_god/clips/#3) · [Fire](https://dasteve101.github.io/a_vengeful_god/clips/#4) · [Meteor](https://dasteve101.github.io/a_vengeful_god/clips/#5) · [Wolves](https://dasteve101.github.io/a_vengeful_god/clips/#6)

The game runs entirely in the browser. The villagers' minds will come from a language model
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

The villagers think with a model served by llama.cpp on your machine. Models and llama.cpp
binaries aren't in the repo: download a prebuilt llama.cpp release (Vulkan build works on AMD)
into `vendor/llama.cpp/current/` and a GGUF model into `models/`, then start the server:

```sh
tools/bench/run-server.sh Qwen3-4B-Instruct-2507-Q4_K_M.gguf 8 8192   # model, slots, context per slot
```

With 6,000 tokens or more per slot each villager is one long chat that is compacted when it fills
up (more context: longer memory). With less, they are prompted afresh for every decision.

Open the game (locally or on GitHub Pages). It connects to `http://127.0.0.1:8080`
automatically; change this with the ⚙ button. Without a server the villagers fall back to
simple scripted behaviour. The browser may ask permission to access local network devices.

Other tools:

```sh
node packages/brain/src/live.ts 60      # run the village for 60 s in the terminal, printing decisions
FIRE_AT=40 FIRE_ON=granary node packages/brain/src/live.ts 120   # ...and set the granary alight at 40 s
WOLVES_AT=80 node packages/brain/src/live.ts 125                 # ...or send wolves at the loneliest villager
node tools/bench/src/bench.ts --label x # benchmark a model on sample villager prompts
```

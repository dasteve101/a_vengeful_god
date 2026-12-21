# A Vengeful God

A 2D top-down medieval village where small local language models control the villagers.
They must eat, sleep, keep warm and build to survive, and they try to please the god
watching them: you. See [DESIGN.md](DESIGN.md) for the full design.

**Play (early preview):** https://dasteve101.github.io/a_vengeful_god/

## In action

Real play: every villager here is run by a small local model (Qwen3-4B) and decides for itself.
Clips play at about twice the speed of the game.

| | |
|:-:|:-:|
| ![Lightning strikes a villager](docs/clips/1-smite.gif) | ![A blizzard sweeps in](docs/clips/2-blizzard.gif) |
| **Smite.** Lightning strikes Eldrin and sets the shrine alight. The villagers shout for water, fight the fire, and each comes to their own belief about why the Watcher did it. | **Blizzard.** The Watcher turns the weather. Everyone crowds into the house (names over it); Ranulph, exhausted and caught out in the cold, freezes to death. |
| ![The shrine ritual](docs/clips/3-ritual.gif) | ![A forest fire](docs/clips/4-fire.gif) |
| **Ritual.** Fenris and Orin go to the shrine and argue out who the village needs, then ask the Watcher for him. Approved, Dael steps out at the shrine. | **Fire.** A spark from the Watcher in the forest by the village. It races through the trees while the villagers douse it. |
| ![A meteor hits the village](docs/clips/5-meteor.gif) | ![Wolves at night](docs/clips/6-wolves.gif) |
| **Meteor.** A falling star smashes the middle of the village. The shrine, a farm and the stone pile burn, and Thorne doesn't get out. | **Wolves.** Night, and a pack comes out of the woods for whoever is alone outside. Eldred and Mirelle are killed; Thorne fights back and kills one. |

The game runs entirely in the browser. The villagers' minds will come from a language model
served by [llama.cpp](https://github.com/ggml-org/llama.cpp) running on your own machine.

## Status

- [x] Model benchmark (llama.cpp, Vulkan)
- [x] Simulation core (world, needs, actions, pathfinding, weather forecast, blessings)
- [x] Browser client (map, inspect, god speech, blessings, editable forecast, bubbles, saving)
- [x] Model-driven villagers (llama-server, model-invented founders)
- [x] Speech and cooperation (talk while working, addressed speech, Talk log)
- [x] Fire, animals, hazards (wolves, boars, game, hunting, fleeing, firefighting)
- [x] Watcher powers, reflection, beliefs (lightning, fire, meteor, drought, famine; offerings)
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
tools/bench/run-server.sh Qwen3-4B-Instruct-2507-Q4_K_M.gguf 8 4096   # model, slots, context per slot
```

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

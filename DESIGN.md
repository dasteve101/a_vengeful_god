# A Vengeful God — Design

A 2D top-down medieval village sim. Small local language models control the villagers.
They must survive, follow their preferred work, cooperate (or not), and try to please the
player, **the Watcher**, who watches over them with the power to smite and bless. (Villagers
call the player "the Watcher" in every prompt and message; the game's title keeps "God".)

All numbers below are **starting values**: they live in one config file and get tuned by playing.

---

## 1. Core principles

- **The model decides; the code executes.** Villagers choose actions at the level of
  "move to nearest tree", "gather wood", "eat bread". Code handles pathfinding and
  animation. The model never steers tile by tile.
- **No survival reflexes.** Villagers must *choose* to eat, sleep, flee fire, or fight
  back. Villagers who forget to eat starve. Death is permanent.
- **Time keeps going while villagers think.** A villager keeps doing its current action
  until its next decision arrives. Slow thinking can kill.
- **The world never labels meaning.** Nothing is "sacred" or "cursed" in game data.
  Villagers invent their own explanations for the god's actions.
- **One model size for everything.** The same small model handles decisions, reflection,
  naming, and the shrine ritual. Models are swappable (any GGUF file).
- **Fully local.** Nothing leaves the machine.

---

## 2. Time

| Thing | Value |
|---|---|
| One in-game day | 120 s real time |
| One in-game hour | 5 s real |
| Simulation tick rate | 10 Hz (fixed step) |
| Night | 21:00–05:00 (dark tint, wolves active) |

Game time stops only when the game is paused (manual pause, or the shrine ritual pop-up).

---

## 3. World

- Tile grid, about 128×128 to start. Procedurally generated from a seed: grass, forest,
  rock outcrops, river/lake, berry patches, open fields.
- A **shrine** already exists near the village centre at world start.
- **View radius:** about 10 tiles (what a villager can see). **Hearing radius:** about 6 tiles.

### Resources

| Resource | Source | Notes |
|---|---|---|
| Wood | Trees | Trees can be felled; they regrow slowly as saplings |
| Stone | Rock outcrops | Depletes; very slow regeneration |
| Berries | Bushes | Regrow over days; eaten raw |
| Grain | Farms | Plant → grows over ~2 days → harvest; drought harms it |
| Meat | Hunted animals | Spoils after ~2 days unless stored in a granary |
| Water | River, lake, well | Carried in buckets to fight fires (there is no thirst stat) |

### Buildings

| Building | Purpose | Approx. cost |
|---|---|---|
| House | Sleeps 2. Resting in a bed restores energy twice as fast as on the ground and heals 4× as fast, and keeps you warm. Without a bed: villagers get cold, recover slowly and are exposed to wolves | 20 wood, 10 stone |
| Log pile | Wood store | 5 wood |
| Stone pile | Stone store | 5 wood |
| Granary | Food store; slows spoilage | 15 wood, 5 stone |
| Farm plot | Grows grain. Wild berries regrow too slowly to feed a growing village, so farms are essential | 8 wood, 4 stone |
| Well | Water near the village | 10 stone |
| Palisade segment | Blocks animals | 4 wood |
| Shrine | Prayer, offerings and the morning ritual. One exists at the start; villagers can build more | 10 stone, 5 wood |
| Temple | Prayer and offerings; gives more piety than a shrine | 30 stone, 20 wood |

Construction works like this: place a blueprint, deliver materials, then do build work.
Several villagers can contribute materials and work at the same time; each builder adds
their own work, so two builders finish twice as fast. Blueprints show how many are helping.

### Weather and hazards
- **Clear:** the normal day.
- **Rain:** puts out fires, waters crops, slows movement slightly.
- **Storms:** heavy rain, wind, random natural lightning strikes.
- **Drought:** crops wither, fire spreads faster.
- **Sleep check:** every 2 hours asleep, a villager stirs and is asked whether to keep
  sleeping (continue) or get up; skipped while too exhausted to rise.
- **Blizzard:** rare. Freezes anyone outside fast, day or night (about 3 hours from warm at
  night); crops stop growing. Only a house keeps you warm: villagers can `shelter` (go inside
  the nearest house and stay until the cold passes, no bed needed) or sleep in a bed, which they
  sleep through the blizzard in. Everyone outside is told when it starts and every hour after.

### Weather forecast (editable by the player)
- The game keeps a **5-day forecast**. Each day has a weather type (clear / rain / storm /
  drought) and a wind direction and strength. Weather can also change within a day, e.g.
  "storm in the afternoon".
- The natural weather generator rolls each new day onto the end of the forecast.
- **The player can edit any upcoming day** in a forecast strip on screen (click a day,
  pick its weather). Today can also be changed; the change takes effect after a short
  transition (~1 in-game hour).
- This replaces separate "rain", "storm" and "drought" powers: the god controls the
  weather through the forecast.
- **Villagers don't see the forecast.** They only see the current sky, plus a vague
  "clouds gathering" hint in the hours before rain or a storm. If the god changes the
  weather, villagers can reflect on it the same way as other divine acts, but only when
  the change happens suddenly (an edit to today); edits to future days look natural.
- **Fire:** spreads tile to tile across trees, bushes, grass and buildings, faster
  in wind and drought, slower in rain (which also puts fires out). Storms
  occasionally start fires with lightning. Burnt ground turns to ash and grows back to
  grass in ~3 days.
  - Standing in fire causes heavy damage; there is no reflex to step out.
  - Buildings burn slowly (a 2×2 building takes ~4 game hours, ~20 s real), so a bucket
    chain can save them. A building that burns down loses everything stored in it.
  - A bucket of water puts out a tile, soaks it (it can't relight for an hour) and
    splashes its neighbours.
  - Villagers are told when a building catches fire, and what is burning when they see
    a fire.

### Animals
| Animal | Behaviour |
|---|---|
| Deer, rabbits | Flee people within 5 tiles; can be hunted for meat (deer 6, rabbit 2). Slightly slower than villagers |
| Boar | Charges anyone within 2.5 tiles; hits hard; 60 health. Leaves when badly hurt |
| Wolves | Packs of 2–3 that may come on any night from the second on (60%). Go after villagers who are **alone and outside** (asleep on the ground counts), and back off once their prey reaches other people (unless it fought them). Leave at dawn or when badly hurt. A bite wakes a sleeper, however tired |

- Wild animals are kept topped up away from the village. Animals are drawn and can be
  clicked to inspect.
- Meat rots after 2 days unless stored in the granary.
- Villagers see animals (kind, count, direction, who they are hunting) and are prompted
  when a predator comes for them or someone near them, or when one attacks.

---|---|
| Deer, rabbits | Flee villagers; can be hunted for meat |
| Boar | Attack if a villager comes too close; dangerous to hunt |
| Wolves | Packs that come out at night; attack lone villagers; held off by palisades |

---

## 4. Villagers

### Stats (shown in the inspect panel; visible to other villagers within view radius)
| Stat | Range | Behaviour |
|---|---|---|
| Health | 0–100 | Lost through starvation, injury, fire and god powers. 0 = death |
| Hunger | 0–100 (0 = full, 100 = starved to death) | Rises ~40 per day, so death about 2.5 days after a full meal. Eating lowers it. Health only regenerates below 70 |
| Energy | 0–100 | Drops while awake. At 0 the villager collapses and sleeps where they are |
| Warmth | 0–100 | Drops outside at night, faster in rain/storm/wind. Restored in a house, or outdoors in dry daylight. Below 30: health loss and poor sleep. At 0 the villager freezes to death |
| Piety | 0–100 | Raised by prayer, offerings, temple work. Slowly decays |
| Inventory | ~10 item slots | What they're carrying |

### Identity
- **Name:** generated by the model. The starting 5 are named at world creation;
  new villagers are named by their founders. Names must be unique.
- **Colour:** a stable, distinct colour per villager, used for their name label,
  speech bubble border, ritual chat text and inspect panel.
- **Preference:** the work they *like* to do (e.g. "prefers woodcutting: likes the log
  pile well stocked"). It is a preference, not a hard goal.
- **Personality:** a short text description of who they are (no flaws written in).
- **Abilities:** one strength and one weakness that change how fast they work: e.g. "Gathers
  berries at 1.2× speed", "Builds at 0.8× speed". Skills: cutting wood, quarrying stone,
  gathering berries, planting and harvesting, building, hunting and fighting, walking.
  The starting five are strong (1.1–1.3×) at their preferred work and equally weak at one
  other thing; villagers made at the ritual get 1.2× and 0.8× in what the founders chose.
  Abilities are shown in the inspect panel and in the villager's own prompt.
- **Faith:** how much they care about the Watcher. It changes play:

  | Faith | Prayer and offerings | Longs to pray | Starting piety |
  |---|---|---|---|
  | Devout | 1.5× piety | every day | 60 |
  | Faithful | 1.2× | every 2 days | 40 |
  | Practical | 1× | every 4 days | 25 |
  | Doubting | 0.6× | never | 10 |

  "Longs to pray" is an alert like hunger ("You feel far from the Watcher: you have not prayed for a
  day…"), fired once when that long has passed since they last prayed or made an offering.
  The starting five span devout to doubting; ritual newcomers get a random faith. The model
  writes their personality to fit their faith. Shown in the inspect panel and their prompt.
- **Favourite buildings** (builders only): one or two building types they like (house, farm,
  granary, log pile, stone pile, shrine, well, palisade). They build those 1.15× faster, and it is
  in their abilities, so they lean towards them. Shown in the inspector (🔨).
- **Drive** (optional): what they want for the village. The **🌱 Expansionist**
  wants the village to grow. They think it can afford a new person with just a day's food
  (others want 2), feel an urge every 2 daytime hours to go to the shrine and ask someone to
  come (while a shrine is free and nobody waits), are nudged first, and would rather
  compromise at the ritual than leave with nobody. One of the founders is an expansionist;
  ritual newcomers are 15% of the time. The **❄️ Blizzard-wary** dreads the next blizzard and
  wants a place indoors for everyone (a house keeps 4 safe: 2 in beds, 2 sheltering). While there
  are fewer places than people, every 2 daytime hours they are told how many would be left
  outside, and that a house is needed; once everyone fits they are at ease. They don't know the
  forecast. Another of the founders is blizzard-wary; ritual newcomers are 15% of the time.

### Priorities (stated in every prompt)
1. **Survive:** eat, sleep, avoid danger.
2. **Keep the village alive:** if something essential is being neglected, do it,
   even if it isn't your preferred work. For example, a woodcutter who sees that the
   food will run out in a day and nobody is farming should go and get food.
3. **Your preferred work**, when the village's needs are covered.
4. **Help the village prosper**, and please the god.

To make gaps visible, every prompt includes a **village needs summary**: days of food
left at the current population, beds vs. villagers, store levels, and **who is doing
what right now** (e.g. "wood: Aldric; stone: nobody; food: nobody; building: Osric").
The prompt never tells a villager to switch jobs; it decides for itself.

### Starting villagers (5)
| Preference | Likes to… |
|---|---|
| Woodcutting | Keep the log pile well stocked |
| Masonry | Keep the stone pile well stocked |
| Building | See a bed for every villager |
| Farming/foraging | Keep the granary full |
| Hunting/guarding | Hunt game and protect the village from animals |

### Memory
- **Recent events:** a rolling log (last ~10 items) of what they did, saw and heard.
- **Notes:** a few short self-written memories (`remember` action).
- **Beliefs about the god:** up to 4 statements, each with a confidence and an optional
  place. Created and revised only by reflection (section 7).
- **Known places:** names they've given or heard, each tied to a location.

---

## 5. Actions (the model's choices)

Each decision returns JSON (constrained by a grammar):

```json
{ "thought": "<= 100 chars", "action": { "type": "...", ...args } }
```

`thought` is shown in the inspect panel; it gives the small model a moment to reason.

**Targets** can be written as: `nearest:<thing>`, `villager:<name>`, `place:<name>`,
`building:<type>` (nearest of that type), or `dir:<N|NE|…>:<tiles>`.

| Action | Arguments | Notes |
|---|---|---|
| `move_to` | target | Pathfinding by code |
| `gather` | resource | Gathers from the nearest source in reach, or walks to it |
| `deposit` | store, item, qty | |
| `take` | store, item, qty | |
| `eat` | item | Must be carrying food |
| `sleep` | — | Better in an owned or free bed; continues until woken or energy is full |
| `plant` / `harvest` | farm | |
| `place_blueprint` | building, target | |
| `build` | blueprint | Delivers carried materials, fetches missing ones from the stores, then does build work |
| `hunt` | animal kind | Chases and attacks the nearest one (within 25 tiles); also how you fight back. Kills give meat |
| `flee` | — | Runs ~10 tiles away from nearby predators and fire |
| `douse` | — | Fetches water (lake or well), throws it on the nearest fire, repeats until no fire is near |
| `pray` | — | Must be at the shrine or temple |
| `offer` | item, qty | Gives up resources at the shrine (destroyed) |
| `say` | text ≤ 140 chars | Heard within 6 tiles; 30 s cooldown (real time) |
| `give` | villager, item, qty | Must be adjacent |
| `name_place` | name | Names the place where the villager stands (radius ~5); a signpost with the name pops up there |
| `remember` | text ≤ 100 chars | Adds a note |
| `attend_ritual` | — | Go to the shrine for the morning ritual |
| `continue` | — | Keep doing the current task (e.g. after being spoken to) |

**Helping is a choice.** There is no help mechanic. Requests are made with `say`. The
listener sees the request in their next prompt and decides for themselves whether to
`give`, change task, or ignore it.

**Invalid or impossible actions** (no tree nearby, missing item) fail immediately.
The failure reason goes into the recent events log, and the villager thinks again.

---

## 6. Thinking and batching

### When a villager thinks
A villager starts a new decision when:
- its current action completes or fails;
- it is spoken to;
- it is damaged, or a hazard/animal enters view;
- a need crosses a threshold (hunger above 60, 80, 95; energy below 25, 10; warmth below 40, 20);
- a god event happens within view;
- 10 s real time pass with no decision (maximum wait).

Each villager has at most one request in progress. New triggers while waiting are
merged into the next prompt.

### Scheduler
- Requests are sent to `llama-server` (llama.cpp) running with N parallel slots
  (tunable, start at 8–16), which batches them automatically.
- Order is first in, first out: there is no danger priority, by design.
- **Late decisions:** a decision is checked against the *current* world when it
  arrives. If it's no longer valid, it fails like any invalid action.

### Prompt layout (ordered so llama.cpp can reuse its cache)
1. **Shared fixed text**, identical for every villager: world rules, god framing,
   action list, output format.
2. **Villager identity**, stable for each villager: name, personality, preference, beliefs, notes.
3. **Current state**, different every time: time/weather, stats, inventory, what they see
   (compact table), nearby villagers' stats and preferences, recent events and speech,
   village needs summary (food days left, beds vs. population, stores, who is doing
   what, average piety).

### One long chat per villager
Where the server has room (6,000 tokens or more per slot), a villager is not prompted afresh each
time: they are one long conversation (`brain/chat.ts`), kept with them in the save.
- **The start is fixed** and never compacted: the shared text, then who they are.
- **Each turn tells only what is new:** how they are now, what happened since their last choice,
  and facts that changed. Their own words and thoughts are already in the conversation, so they
  aren't repeated, and there are no notes to write (`remember`).
- **Compaction:** at 85% full (or 75% at bedtime) they write down, in the same conversation, what
  is new since their last memory: what happened, people, lessons, a plan. Code merges it: a diary
  of 8 entries, a line per person, 6 lessons, the latest plan. It replaces all but the last 3 turns.
  No figures are allowed in it, as stock counts go stale.
- Each villager has a server slot (least recently used first), so nearly all of the conversation
  stays cached; one slot is kept for reflections and rituals.

### The god framing (in the shared fixed text)
Villagers know they are watched by a god who can punish and reward. They don't know the
god's rules. Pleasing the god helps them and the village thrive.

---

## 7. The god (the player)

### Powers
| Punishments | Blessings |
|---|---|
| Lightning (one target) | Bountiful harvest (crops grow instantly / big yield) |
| Fire (starts a fire on a tile) | Healing light (heals a villager) |
| Meteor (area damage and crater) | Golden glow (piety and morale boost) |
| Famine (stored food rots, crops blight) | Gift (resources appear at the shrine) |

**Weather** (rain, storms, drought) is controlled through the editable forecast (section 3).

**Personal blessings** target one villager and cover every survival need, so the god can
keep a villager alive entirely by hand:

| Blessing | Effect |
|---|---|
| Nourish | Hunger to 0 (full) |
| Warmth | Warmth to full; no cold until the next dawn |
| Rest | Energy to full |
| Heal | Health to full |

**Smiting animals counts as protection.** Lightning, fire or a meteor aimed at a wolf,
boar or other animal is seen as the god protecting the village, not punishing it.
Villagers who see it (especially anyone the animal was attacking) reflect on it as a blessing.
Collateral damage still counts: a villager caught in the blast experiences a punishment.

### Creation
The god can make a **tree**, **berry bush** or **rock** appear on any empty land tile
(click, or drag to paint several). Villagers who see it happen remember it.

### Smiting (as built)
| Power | Effect |
|---|---|
| ⚡ Lightning (Z) | Strikes one spot, snapping to a villager or animal under the cursor: 70 damage on a direct hit, 12 nearby; kills animals; damages a building (and scorches a quarter of what it stores) and sets the spot alight |
| 🔥 Fire (X) | Sets a spot and some of its neighbours alight (divine fire burns even on bare ground); it then spreads like any fire |
| ☄️ Meteor (C) | A falling star: kills anyone within 1.5 tiles, badly hurts anyone within 3, kills animals, smashes buildings (and everything stored in them), flattens trees into a crater with a smoking stone in the middle, and sets the rim alight. Heard by everyone |
| 🏜️ Drought (V) | Today turns to drought within an hour (an edit to today's forecast, by divine will) |
| 🥀 Famine (B) | 60% of all stored and carried food rots, growing and ripe crops are blighted, berry bushes near the village are stripped |

The map shows each aimed power's area while the tool is held.

**What villagers make of it.** Everyone affected or watching gets a plain account of what
happened, from their own point of view: "Lightning killed a wolf that was attacking YOU, 2
tiles E of you, out of a clear sky." Harm to a villager is felt as punishment; killing a
predator that threatened someone is protection; anything else is a sign. The account goes
into their memory, prompts a decision (so they can react), and queues a reflection.

**Offerings.** Villagers can `offer` items at a shrine or temple; they are destroyed and
raise piety. The shrine's inspect panel shows what has been offered to the god.

### Villager speech
Every decision the model makes has a `say` field next to its action ("" = silence), so a
villager can answer, ask for help or warn while carrying on with their work. Speaking as a
separate action never happened in testing: the model always preferred doing something.
If a villager names someone, only the people named are prompted to respond; others in
earshot just overhear it. The 140-character cap and 30-second cooldown still apply. The
Talk tab in the log keeps a history of everything said.

### Speaking to villagers
Click a villager, type a message and press **Send**. Only that villager hears it, as the
voice of the god. Up to 200 characters; the last 5 messages are kept in a separate
"divine words" memory that doesn't scroll away. It doesn't interrupt them: it prompts a new
decision, and they can choose `continue` to keep doing what they were doing. Others only
learn of it if the villager tells them.

The player can also inspect anything, pause, and pan/zoom.

### Reflection
After any divine act (smite, personal blessing, sudden weather change), each villager who
was affected or saw it reflects on it in a separate model call, alongside their normal
decisions (it doesn't interrupt what they are doing). Acts they haven't got round to yet are all
thought about at once, and while anyone waits for a decision only one villager reflects at a time.
The reflection prompt gives:
- what happened, from their point of view;
- the circumstances at that moment: time of day, what they were doing (asleep in a bed,
  praying, carrying wood…), where (named places, nearby buildings);
- what they remember from just before;
- their personality, the god's words to them, and their numbered beliefs.

The model returns:

```json
{ "interpretation": "...", "belief": { "text": "...", "place": "", "confidence": 0-100 },
  "replaces": 0 }
```

`replaces` is the number of an existing belief to revise (0 = a new one). Villagers hold up
to 4 beliefs, never the same one twice; when full, the least confident is forgotten. A new or revised belief appears
in the event log ("Finn came to believe: …") and in the inspect panel, and shapes later
decisions through the prompt. Beliefs spread only through conversation, so villagers can
end up with conflicting theories.

Examples from Qwen3-4B: lightning killed a wolf attacking someone at prayer → "The god
protects those who pray at the shrine"; struck while asleep on the ground at night → "The
god strikes those who sleep outside at night"; nourished just after offering berries →
"The god rewards offerings made in clear weather."

The same flow will run after a **denied** ritual (section 8) and after a failed ritual.

**The game never shows villagers' raw memories or the model's prompts and replies**: only
what a watching god would see (what they do and say, their condition, beliefs, notes).

---

## 8. The shrine ritual (creating new villagers) ✅

**Why villagers want to grow the village:** more people means more hands to build, farm and
gather, and a better chance of getting through hard times (priority 4 in every prompt). The
village-needs line says whether the village is *ready for a new person*: 2+ days of food
stored (1+ if only 3 or fewer are left: a shrinking village needs hands most). Beds are not
required; the newcomer can help build one. While it is ready and nobody is waiting at a shrine,
every 4 daytime hours the two most devout villagers free to go each feel it is time, and are
named to each other ("You could go to the shrine with Isolde…"). They may still say no.

**Collapse and fainting** (energy runs out; hunger reaches 90, which makes them drop what they
are doing) are remembered and reflected on as *possibly* a slight punishment from the Watcher: the
reflection prompt says it may have been the Watcher's doing or only their body, and they decide.

1. **When:** any time of day. **Each shrine (or temple) holds one ritual a day**, so a
   village with two shrines can ask twice. Villagers choose `attend_ritual`: they walk to the
   nearest shrine that is still open today and wait. The first to arrive lets the village know
   one more person is needed. Anyone left waiting alone for 2 game hours gives up.
2. When **two** are waiting at the same open shrine, the first two become the founders. None
   at 50 villagers. Once a day, when the village first becomes able to afford another person,
   everyone awake is told so.
   - **Looks:** an open shrine has a lit flame and a warm glow; once it has held its ritual it
     goes cold and dark until tomorrow (the inspect panel says which).
3. **The game pauses** and a pop-up opens: *"Aldric and Maren wish to bring a new soul into
   the village."* Left: the conversation, each founder in their colour, with "… is speaking".
   Right: the current proposal (name, preferred work, personality, strength and weakness, word
   count, and who has agreed). No speech bubbles appear in the world.
4. **Conversation:** founders take turns. Each turn is a message (≤ 600 characters) and an
   action: `propose` (a new or changed proposal), `agree` (to the current one as it stands) or
   `discuss`. The opening message is always talk (what the village needs), not a proposal.
   A proposal is checked by code (one capitalised word as the name, not taken by anyone living
   or dead; strength ≠ weakness; ≤ 250 words); if rejected, both see why and the proposer is
   told on their next turn. Limits: 10 messages, 90 s real time.
   - **Success:** both founders back the same proposal (proposing it counts as backing it).
   - **Failure:** limits run out. The pop-up says so; closing it tells the founders they
     could not agree.
Founders must talk it over: agreement doesn't count before the 4th message, and each is told
to argue for what they think the village needs. Near the end they are pushed to compromise.
The new person's description must be a portrait of at least 40 words. If they deadlock, each
remembers it and resolves to try with someone else; the nudge won't pair them again for 3 days.
5. **Approve / Deny** become clickable once they agree. If the Watcher says nothing for 30 s, the
   request is granted (the pop-up counts down). If they could not agree, the pop-up closes
   by itself after 10 s.
   - **Approve:** the new villager appears beside the shrine, fed and rested, piety 40, with
     the agreed name, personality, work and abilities, knowing the places their founders
     know. The founders feel it as a blessing (and reflect); everyone else hears about it.
   - **Deny:** nobody appears; the founders experience a *refusal* and reflect on it.
6. The game resumes as it was when the pop-up closes.

Typical with Qwen3-4B: 4–6 messages, 5–10 s. Founders usually ask for what the village lacks
(farmers when there are no farms) and talk each other round.

---

## 9. Interface

- **Map:** PixiJS canvas, tile sprites (free tileset to start), day/night tint,
  rain/storm overlays, fire and lightning effects. Camera pans and zooms.
- **Speech bubbles:** above the speaker, bordered in their colour, shown for
  4 s + 50 ms × characters (140 chars ≈ 11 s).
- **Name labels** in each villager's colour.
- **Inspect panel** (click a villager): stats, inventory, preference, personality, current action,
  last thought, beliefs, notes, recent events, and a text box to speak to them as the god.
- **Event log:** deaths, births, god acts, rituals, fires, attacks.
- **Witch hut:** an optional building (none at the start). `heal` takes one person inside at a
  time: they heal about 20 health an hour and stay warm, but don't rest (energy keeps falling;
  they leave when healed or below 10 energy).
- **Population graph:** 📈 in the status bar (or click the counts) opens population at the end
  of each day, with births and deaths on hover and a table view. Rebuilt from when each
  villager appeared and died, so it covers old saves too.
- **Watcher toolbar:** select a power, then click a target.
- **Forecast strip:** the next 5 days, each with a weather icon and wind strength. Click a day to change it.
- **Top-right metrics:**
  - generated tokens/s
  - prompt tokens/s
  - queue depth
  - average decision time

  All are rolling averages over the last ~5 s, read from the timing data
  `llama-server` returns with each response.
- **Village summary:** population, stores, houses / capacity, average piety, day number.
- **Extinction screen** when the last villager dies.

---

## 10. Tech stack

All TypeScript, as npm workspaces. **The whole game runs in the browser** and is hosted
on GitHub Pages. Only the models run outside it.

```
packages/
  shared/   shared types: world state, actions, decisions
  sim/      pure deterministic simulation (no I/O). Fixed 10 Hz tick. World gen from seed,
            needs, pathfinding (A*), fire, weather, animals, buildings. Unit-tested with Vitest,
            can run headless in Node with scripted villagers.
  brain/    prompt builder, decision schema, request scheduler, model backends,
            reflection and ritual orchestration. Runs in the browser (and in Node for tests).
  client/   Vite + PixiJS: runs the sim loop, rendering, UI panels, god toolbar,
            forecast strip, ritual modal, metrics. Saves the village to browser storage.
tools/
  bench/    model benchmark against llama-server.
```

### Model backends (selectable in the UI)
1. **Local llama-server (default):** the page calls `http://localhost:8080`. This gives full native
   GPU speed with parallel batching. Browsers allow a public HTTPS page to reach localhost;
   Chrome may ask once for local network access. llama-server is started with `--cors`-friendly
   defaults and `--device Vulkan0` (the discrete GPU; otherwise it may split onto the iGPU).
2. **In-browser WebGPU (later, optional):** e.g. WebLLM. No install, but slower and with no
   parallel batching, so it suits small villages.

**Measured on this machine** (RX 6750 XT 12 GB, llama.cpp b13368 Vulkan, 8 slots):
Qwen3-4B-Instruct-2507 gives about 1.5 decisions/s with the best judgement (default);
Qwen3.5-2B about 2.6/s (fallback for bigger villages). 16 slots adds latency with no extra
throughput. The bottleneck is processing each prompt's uncached state text, so keeping that
short matters most.

**Saving:** the sim state is plain data and is saved to IndexedDB periodically, so a
refresh resumes the village. Closing the tab pauses the world.

---

## 11. Build plan

1. **Model benchmark + llama.cpp setup:** compare a few 0.6–4B models on speed and
   decision quality. (Done.)
2. **Simulation core:** world gen, resources, needs, actions, pathfinding, scripted villagers. (Done.)
3. **Client:** in-browser sim loop, rendering, inspect panel, speech bubbles, metrics HUD,
   GitHub Pages deployment.
4. **Brains:** scheduler, prompts, llama-server backend, model-chosen actions, death by neglect.
5. **Speech and cooperation:** `say`, `give`, hearing radius and cooldown.
6. **Hazards:** weather, fire, animals, hunting and protection. ✅ (protection by the god is in step 7)
7. ✅ **Watcher layer:** powers, blessings, piety, offerings, reflection, beliefs, place naming.
8. ✅ **Shrine ritual:** modal, founder conversation, approve/deny, population growth to 50.
9. **Balancing:** need rates, costs, spawn rates, decision triggers, slot count.

---

## 12. Open tuning questions

- Need decay rates versus how often villagers think. Starvation should be possible
  but not inevitable.
- Whether nearby villagers' full stats in the prompt cost too many tokens at 50 villagers
  (maybe include only the 3–5 closest).
- How villagers adopt beliefs they hear, versus beliefs they form themselves.
- The parallel slot count against GPU memory (12 GB) and the size of the cached fixed text.

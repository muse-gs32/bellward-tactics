# BELLWARD — Tactics of the Ninth Bell

![make.fun](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)
![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/muse-gs32/bellward-tactics/rank.svg)
![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/muse-gs32/bellward-tactics/reward.svg)

An original turn-based tactics game for the make.fun bounty
[Make the best turn-based tactics game](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600).

Four bell-wardens — Maren the Knight, Tilo the Archer, Sef the Tide-Mage and
Odile the Bell-Cleric — hold a drowned causeway against the Hollow Choir
across three chapters: the Sunken Causeway, the Reedwood Ambush, and the
Ninth Bell itself, where the Hollow Cantor waits.

## How it plays

- **Grid tactics**: an 11×8 board with terrain that matters — reedwood and
  barrow hills cost extra movement and grant cover, hills extend bow range,
  black water and broken walls block the way.
- **Move + act, any order**: every hero may move once and act once per turn.
  Blue tiles show reachable ground, red outlines show attackable foes, and
  hovering a foe shows a damage forecast including the counterattack.
- **Counterattacks & ranges**: swords answer swords, bows (range 2–3) cannot
  answer a blade in their face. Positioning is the whole game.
- **Skills**: one per hero per chapter — Bellstroke, Gull Volley, Drownfire,
  Second Peal.
- **Progression**: heroes gain XP, level up, and carry growth and wounds
  into the next chapter; fallen heroes return at half strength.
- **Enemy AI**: the Choir prefers kills and soft targets, keeps ranged units
  at spacing, and favours covered ground. Press **D** to see its danger zone.
- **Three difficulties** (Story / Warden / Drowned), undo-move, battle log,
  turn-order strip, and fully synthesized WebAudio sound — no assets, no
  network, one canvas.

## Run it

```sh
node serve.ts        # then open http://localhost:8080
```

Node 22.18+ and a desktop browser. `main.ts` is the make.fun entrypoint: it
copies `game/` and `screenshots/` to the output directory and writes the
judge's `dossier.json` with the vendored library in `vendor/`.

## Controls

Mouse to select / move / attack · keys 1–4 select heroes · Enter ends the
turn · D toggles the danger zone · U undoes a move · M mutes · Esc deselects.

MIT licensed. All art is drawn in code; all sound is synthesized.

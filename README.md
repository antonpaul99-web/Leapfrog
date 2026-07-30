# Leapfrog

A LAN-hosted multiplayer browser board game for 2–12 players. One machine runs the
server; everyone else joins from a phone or laptop on the same network — no accounts,
no internet dependency.

It's a race game where the interesting decisions come from one-use sabotage
abilities, not from the movement.

## Rules

**Board.** A 100-space track, drawn as 10 rows of 10 that snake left-to-right then
right-to-left.

**Turn.** Roll one d6 and move that many spaces. Landing on 100 *exactly* wins;
overshooting bounces you back by the excess.

**Abilities.** You hold up to 2 at a time, single-use, discarded when played. One is
dealt at the start, and you draw another on passing or landing on spaces 24, 50 and
76. Most are played on your own turn; ones marked *reaction* can be played any time.

**Immunity.** Players on spaces 91–100 can't be targeted by anything.

**Catch-up.** Cross a checkpoint while in last place and you draw two abilities and
keep one.

### The ability deck

Rarity drives how often a card appears: draw weight is `6 - tier`, so a ★1 is five
times likelier to turn up than a ★5.

| Ability | Tier | Effect |
|---|---|---|
| Swap Places | ★5 | Exchange board position with any other player |
| Cut Down | ★4 | Send a target back to half their current space |
| Double Roll | ★3 | Double your move this turn — play before rolling |
| Pickpocket | ★2 | Take one random unused ability from a target |
| Roadblock | ★2 | Your current space is impassable to others for 2 rounds |
| Mimic | ★2 | Copy the last ability played by anyone this game |
| Shove | ★1 | Either move forward 2, or send a target back 3 |
| Gamble | ★1 | Play before rolling: 3+ moves you up a full row, 1–2 moves you down one |
| Hop | ★1 | Move forward 1 and immediately draw another ability |
| Second Thoughts | ★1 | *Reaction* — force a reroll of the roll just made |

These tiers aren't guesses; see [Balance](#balance) below.

## Running it

Requires Node 20 or newer.

**For a game night (one process serves everything):**

```bash
cd client && npm install && npm run build
cd ../server && npm install && npm start
```

The server prints its LAN address on startup. Players visit it from their phones,
or scan the QR code shown in the lobby.

**For development (two processes, with hot reload):**

```bash
cd server && npm install && npm run dev     # :3001
cd client && npm install && npm run dev     # :5173, proxies sockets to :3001
```

Join via the client dev server on `:5173` — Vite is configured with `host: true`, so
it's reachable from other devices on the network too.

## Architecture

The server is authoritative. Clients send *intents* (`ROLL`, `PLAY_ABILITY`) and
never outcomes, so a tampered client can't cheat. Every roll and ability resolution
happens server-side, and clients receive full state snapshots rather than doing any
prediction.

All game state lives in a single object per room, mutated only by a pure
`reducer(state, action)` in `server/game/engine.js`. That engine imports nothing from
socket.io or Express, which is what lets the balance simulator run against it
directly.

Rooms are 4 uppercase letters, held in memory, and vanish on restart. SQLite is used
only for completed-game history — never for live state.

Rules constants (track length, checkpoints, hand size, immunity zone, Gamble's
threshold) all live in `server/game/config.js`.

```
server/
  game/
    config.js      tunable rules constants
    engine.js      pure reducer — no I/O
    abilities.js   the ten abilities, data-driven
    helpers.js     movement, bounce-back, roadblocks, win detection
  index.js         Express + socket.io, serves the built client
  rooms.js         in-memory room registry
  db.js            SQLite game history
  sim.js           balance simulator
client/
  src/screens/     Lobby, Game, Results
  src/components/  Board
```

## Balance

The star tiers were tuned against a headless simulator rather than guessed:

```bash
cd server && npm run sim -- --games=2000 --players=4
```

It reports game length, win rate by seat, and per-ability impact. Two impact metrics
are shown, because neither works alone:

- **relGain** — `selfDelta - mean(rivalDelta)`, the card's own contribution, in
  spaces. This is the right shape for a race, where only *self*-advancement crosses
  the finish line. It's blind to Pickpocket and Roadblock, which move no pawns.
- **Win lift** — win rate of players who played the card against the `1/N` baseline.
  It's the only handle on those two, but it's confounded by the catch-up rule, which
  hands extra cards to whoever is losing.

Seat order is fair (win rates sit within noise of `1/N` at every player count), and
ability power is monotonic in tier.

## Disconnects

A dropped player is skipped after 30 seconds. Rejoining with the same name reclaims
the original pawn, hand, position and stats.

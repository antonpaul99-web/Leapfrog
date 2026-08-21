# Leapfrog — full audit

Audit of the complete codebase at `616c773` (2,609 lines across server, client, and config).
Every finding below was reproduced against the running code — no finding is inferred from
reading alone.

## Method

- Installed both workspaces, ran `npm run lint`, `npm run build`, and `npm run sim`.
- Drove the pure reducer (`server/game/engine.js`) directly with scripted actions.
- Drove the real server over live socket.io connections for anything protocol-level.
- Ran 60,000 additional simulated games to test the README's balance claims.

Build, lint, and the simulator all pass cleanly. `npm audit` reports 0 vulnerabilities on the
server, 2 on the client (both build-time only, see L10).

## Summary

| ID | Severity | Finding |
|---|---|---|
| C1 | Critical | Any client can kill the server process with one malformed packet |
| C2 | Critical | `RECLAIM_PLAYER` is client-reachable and ignores the server-stamped `playerId` |
| H1 | High | A game containing a dropped player can never finish |
| H2 | High | The host can wipe an in-progress game by re-sending `start_game` |
| M1 | Medium | Abandoned in-progress rooms are never freed |
| M2 | Medium | No identity binding, no rate limiting, and a room-code enumeration oracle |
| M3 | Medium | The immunity zone does not cover Second Thoughts |
| M4 | Medium | Ability movement silently skips checkpoints |
| M5 | Medium | The Results "Sabotage" column credits the victim, not the saboteur |
| L1 | Low | Seat 1 has a real first-mover advantage at 2 players |
| L2 | Low | Roadblocks passed over during an overshoot bounce don't trigger |
| L3 | Low | `blockedSpaces` is never pruned |
| L4 | Low | The move log reports the roll, not the distance travelled |
| L5 | Low | The client never recovers from a socket reconnect |
| L6 | Low | `socket.on('connect')` is registered without cleanup |
| L7 | Low | The SPA catch-all swallows unknown `/api` routes |
| L8 | Low | `FORFEIT_TURN` is client-reachable |
| L9 | Low | No automated tests |
| L10 | Low | Build-time dependency advisories |
| L11 | Low | SQLite history is ephemeral on the Render free plan |

---

## C1 — Any client can kill the server process with one malformed packet

`server/index.js:80`, `:91`, `:120`

The socket handlers destructure their payload directly in the parameter list and call
`callback(...)` unconditionally. socket.io does not catch a throw inside an event handler, so
either mistake terminates the Node process. Because all room and game state is in memory
(`server/rooms.js:8`), every concurrent game is lost.

Five confirmed vectors, each a single emit from an unauthenticated connection that has joined
no room:

```
null_create   -> server alive: false     socket.emit('create_room', null, cb)
nocb_create   -> server alive: false     socket.emit('create_room', { name:'M' })
null_join     -> server alive: false     socket.emit('join_room', null, cb)
nocb_join     -> server alive: false     socket.emit('join_room', { name:'x', roomCode:'ZZZZ' })
null_start    -> server alive: false     socket.emit('start_game', null, cb)
```

```
TypeError: Cannot destructure property 'name' of 'object null' as it is null.
    at Socket.<anonymous> (file:///home/user/Leapfrog/server/index.js:80:31)
Node.js v22.22.2
```

`start_game` already uses `callback?.()` and survives a missing callback; `create_room` and
`join_room` do not. `game_action` survives both cases.

**Fix.** Default and validate the payload (`({ name } = {})`), use `callback?.(...)` everywhere,
and add a `process.on('uncaughtException')` guard so a single bad packet degrades one socket
instead of the whole server.

## C2 — `RECLAIM_PLAYER` is client-reachable and ignores the server-stamped `playerId`

`server/index.js:132-145`, `server/game/engine.js:228-263`

`game_action` forwards **any** `action.type` into the reducer:

```js
room.game = reducer(room.game, { ...action, playerId: socket.id });
```

The `playerId` stamp is the whole basis of the server-authoritative design, and it works for
`ROLL`, `RESOLVE_TURN`, `PLAY_ABILITY` and `CHOOSE_CATCHUP_ABILITY`. But `RECLAIM_PLAYER` is a
server-internal action that sits in the same `HANDLERS` table, and it reads `oldPlayerId` and
`newPlayerId` straight from the client payload — the stamp is never consulted.

Reproduced end-to-end over real sockets. Alice drops; Bob sends one hand-crafted event:

```
>>> Bob sends a hand-crafted game_action to seize Alice's pawn:
   server replied: {"ok":true}
   pawn owners now: Alice=NdFr7xq4haKDrH4PAAAD  Bob=NdFr7xq4haKDrH4PAAAD
   Bob owns both pawns: true

>>> Bob now plays Alice's turn as well as his own:
   ROLL as the active (Alice) pawn: {"ok":true} | dice: 5
   log tail: [ 'Alice reconnects and reclaims their pawn', 'Alice rolls 5' ]
```

Both pawns now carry the same id. Every lookup in the engine is
`state.players.find(p => p.id === ...)`, which returns the first match, so Bob drives Alice's
pawn. `newPlayerId` is also unvalidated — passing `'ghost'` assigns the pawn to a socket that
does not exist and marks it connected, stranding it.

**Fix.** Allowlist the action types the wire may submit:

```js
const CLIENT_ACTIONS = new Set(['ROLL', 'RESOLVE_TURN', 'PLAY_ABILITY', 'CHOOSE_CATCHUP_ABILITY']);
if (!CLIENT_ACTIONS.has(action?.type)) return callback?.({ ok: false, error: 'Unknown action' });
```

Splitting the internal actions into a separate table the socket layer cannot address would make
the boundary structural rather than a list to remember.

## H1 — A game containing a dropped player can never finish

`server/game/engine.js:79-96`

`advanceTurn` ends the game only when `state.players.every(p => p.finished)`, but it skips
players who are `!connected`. A player who drops and never returns therefore never finishes, and
the game never reaches `phase: 'finished'` — so history is never recorded and the Results screen
never appears.

It degrades further. Once no eligible candidate remains, `advanceTurn` leaves `turnIndex` where
it is, which may be a player who has already finished. That player keeps taking turns, and
because `applyMovement` bounces them back from any overshoot, the winner is dragged back off the
finish line:

```
Alice finished at position 100 rank 1
 turn 1: active=Alice Alice.position=95  finished=true
 turn 2: active=Alice Alice.position=100 finished=true
 turn 3: active=Alice Alice.position=97  finished=true
 turn 4: active=Alice Alice.position=98  finished=true
 turn 5: active=Alice Alice.position=97  finished=true
turnCount is still climbing: 47
```

No error is thrown and the loop never terminates. The 30-second forfeit timer in
`server/index.js:158` does not help: it only fires when the dropped player is the active one,
and forfeiting would not finish the game anyway.

**Fix.** End the game when every *still-eligible* player has finished, and treat a player who is
skipped past the disconnect timeout as retired rather than perpetually pending. Guard
`advanceTurn` so a finished player is never left holding the turn.

## H2 — The host can wipe an in-progress game by re-sending `start_game`

`server/rooms.js:58-71`, `server/index.js:120-130`

`startGame()` checks the host id and the player count but never checks `room.started`, and the
socket handler unconditionally reassigns `room.game = createInitialState(...)`.

```
mid-game positions: Alice@6 Bob@9 | turnCount 6

>>> host re-sends start_game mid-game:
   reply: {"ok":true}
   positions now: Alice@0 Bob@0 | turnCount 0
   game was wiped: true
```

`room.historyRecorded` is not reset either, so if the wiped room had already recorded a finished
game, the replacement game is never written to history.

**Fix.** Reject `start_game` when `room.started` is already true, or make it an explicit
"play again" action that resets `historyRecorded` too.

## M1 — Abandoned in-progress rooms are never freed

`server/index.js:147-178`

The disconnect handler returns early whenever `room.game.phase === 'playing'`, so `removePlayer`
is never called for a game in progress and the room is never deleted. A room whose players have
all left stays in the registry for the lifetime of the process:

```
started room JIQV
both players disconnected — room should be reclaimable
  join as a NEW name -> {"ok":false,"error":"Game already started"}
```

On a LAN session that is invisible. On the hosted Render deploy it is unbounded growth in both
the room map and the game state hanging off it.

**Fix.** Sweep rooms where every player has been disconnected longer than the forfeit timeout.

## M2 — No identity binding, no rate limiting, and a room-code enumeration oracle

`server/rooms.js:37-56`, `server/index.js:19, 61-77`

A player's only claim to their pawn is a case-insensitive name. Anyone who knows a name can take
the seat through the reclaim path — in the test above, a third party joined as "Alice" and was
handed her pawn.

Finding a room to attack is cheap. `join_room` returns distinguishable errors — `Room not found`
versus `Game already started` — which is an oracle, and nothing throttles attempts:

```
300 join_room attempts in 84ms — no throttling observed
```

At ~3,500 attempts/second from one socket the entire 26⁴ = 456,976 code space is enumerable in
about two minutes. `cors: { origin: '*' }` (`server/index.js:19`) means any web page a player
visits can do this.

For a LAN game night this is a reasonable trade. For the hosted deploy that `render.yaml`
describes it is not, and the README's "no accounts" framing does not distinguish the two.

**Fix.** Issue an opaque per-player token on join and require it to reclaim; return a single
generic error for both failure modes; rate-limit `join_room` per socket; scope CORS to the
deployed origin.

## M3 — The immunity zone does not cover Second Thoughts

`server/game/abilities.js:189-211`

The README states: *"Players on spaces 91–100 can't be targeted by anything."* Second Thoughts
resolves its target by hand instead of going through `requireOtherPlayer`, so it never checks
`IMMUNITY_ZONE_START`.

```
Alice at 95 (immune per README). Her roll: 4
Bob rerolled an immune player: ACCEPTED. new roll: 6
Cut Down on immune player: rejected -> Alice is in the immunity zone and cannot be targeted
```

The client makes this reachable in normal play: `handleCardTap` sends reaction abilities straight
at `active.id` (`client/src/screens/Game.jsx:57-60`), bypassing the target picker that would
otherwise grey out an immune player.

**Fix.** Decide which rule is true and align all three of engine, client, and README. If immunity
is meant to be absolute, add the zone check to `reroll`.

## M4 — Ability movement silently skips checkpoints

`server/game/helpers.js:16-20`, `server/game/engine.js:126-132`

Checkpoint crossing is handled only in `handleResolveTurn`, so it applies to the ordinary roll and
nothing else. Abilities that move a pawn forward past 24, 50 or 76 award no draw:

```
push : 23 -> 25 (crossed 24), new draws granted: 0
swap : 5  -> 60 (crossed 24 and 50), new draws granted: 0
roll : 23 -> 25 (crossed 24), new draws granted: 1
```

Hop appears to work but does not — its single draw is its own effect, granted whether or not a
checkpoint is involved:

```
hop from 23 -> 24: draws granted 1
hop from 40 -> 41: draws granted 1
```

The helper's comment documents this as deliberate, to keep `applyMovement` free of the ability
catalog. That is a sound reason, but the README describes the rule unconditionally — *"you draw
another on passing or landing on spaces 24, 50 and 76"* — so engine and rules disagree.

**Fix.** Either hoist checkpoint handling into `applyMovement` (passing the draw function in), or
state the restriction in the README.

## M5 — The Results "Sabotage" column credits the victim, not the saboteur

`client/src/screens/Results.jsx:6-12`

`play.deltas` records position changes keyed by the player who *moved*. Results sums them per
player, so damage lands on the person who suffered it and self-movement counts as sabotage.

Alice cuts Bob down from 80 to 40, then hops forward 1:

```
recorded plays: [{"by":"A","ab":"halve","deltas":{"B":-40}},{"by":"A","ab":"hop","deltas":{"A":1}}]
Results.jsx shows -> Alice: 1   Bob: -40
```

Alice did all the sabotaging and the table gives her +1 while showing her victim −40.

**Fix.** Attribute deltas to `play.playerId`, and separate spaces-taken-from-others from
spaces-gained-by-self — they are different statistics.

## L1 — Seat 1 has a real first-mover advantage at 2 players

The README states seat order is fair, with *"win rates within noise of 1/N at every player
count"*. That holds at 4 players but not at 2.

| Players | Games | Win rate by seat | Result |
|---|---|---|---|
| 2 | 20,000 | 51.7 / 48.3% | — |
| 2 | 20,000 (replication) | 51.3 / 48.7% | — |
| 2 | 40,000 pooled | **51.50%** seat 1 | z = 6.00, p ≈ 3.3 × 10⁻¹¹ |
| 4 | 20,000 | 25.3 / 25.4 / 24.8 / 24.5% | max 1.6σ — within noise |
| 6 | 20,000 | 16.2 / 16.7 / 16.8 / 16.8 / 16.4 / 17.2% | χ²(5) = 8.78 vs 11.07 — within noise |

This is structural rather than a defect: in a pure race where everyone eventually finishes, moving
first is worth something, and the effect dilutes as the field grows. It is gone by 4 players, and
at 6 players seat 1 is in fact the *lowest* of the six — consistent with no residual advantage at
all. The claim just needs the 2-player caveat.

Separately, Gamble measures at a 17.2% win rate against a 25% baseline (−7.8 lift) at 4 players.
The README already notes win lift is confounded by the catch-up rule and the simulator only plays
Gamble when behind, so this is likely measuring the situation rather than the card — but it is the
largest outlier in the table and worth a second look.

## L2 — Roadblocks passed over during an overshoot bounce don't trigger

`server/game/helpers.js:21-39`

The roadblock scan runs against the *final* position after bounce-back, so a block the pawn
travelled over on the way out is missed:

```
block@98:  96 +6 -> 102 -> bounce 98 | final 97 | stopped: true
block@99:  96 +6 -> 102 -> bounce 98 | final 98 | stopped: false
block@100: 96 +6 -> 102 -> bounce 98 | final 98 | stopped: false
```

A block at 98 stops the pawn; one at 99 or 100 does not, though it crossed both.

## L3 — `blockedSpaces` is never pruned

`server/game/abilities.js:99-108`

Entries are appended and filtered by expiry at read time, never removed. After 40 Roadblocks:

```
blockedSpaces length: 40, of which still live: 0
```

The array is deep-copied by `structuredClone` on every single action, so it is a small tax paid
on every turn for the rest of the game.

## L4 — The move log reports the roll, not the distance travelled

`server/game/engine.js:124`

The message interpolates the intended delta alongside the actual final position, which can
contradict itself after a bounce-back:

```
from 98 rolling 5 -> 97 | log: "Alice moves +5 to space 97"
```

## L5 — The client never recovers from a socket reconnect

`client/src/App.jsx:29-33`

`App` renders `<Game>` whenever `roomState?.started`, and `roomState` is the last snapshot
received. After a reconnect the socket has a new id with no server-side association, so the
player sees a board they cannot act on and there is no route back to the lobby. Only a manual
page refresh clears `roomState` and reaches the join form.

The reclaim machinery on the server works — the README's disconnect promise is true server-side.
The client just never invokes it.

**Fix.** On `disconnect`/`connect`, re-issue `join_room` with the stored name and room code.

## L6 — `socket.on('connect')` is registered without cleanup

`client/src/App.jsx:21-26`

The effect removes its `room_state` and `game_state` listeners but not `connect`, so the
listener accumulates across StrictMode's double-invoke and any future remount.

## L7 — The SPA catch-all swallows unknown `/api` routes

`server/index.js:36-38`

```
GET /api/does-not-exist  ->  status=200 type=text/html
```

An API typo returns the app shell instead of a 404, which will confuse anyone debugging against
the endpoint. Mount the catch-all so it excludes `/api`.

## L8 — `FORFEIT_TURN` is client-reachable

Same root cause as C2. The handler validates that it is the sender's turn, so the blast radius is
limited to skipping your own turn — but it lets a player decline a move rather than roll into a
roadblock, which is not a move the rules offer.

## L9 — No automated tests

There is no test runner, no test script, and no test files in either workspace. `sim.js` is a
balance instrument, not a regression suite — it exercises the happy path only and swallows
illegal plays by design (`sim.js:169-176`).

Every finding in this report was reachable with a script of roughly twenty lines against the
exported reducer. The architecture is unusually well set up for testing — `engine.js` is pure and
imports no I/O — so the gap is opportunity cost more than difficulty. C2, H1, H2 and M3–M5 would
all be caught by a modest `node --test` suite.

## L10 — Build-time dependency advisories

Client: `nanoid` (high, GHSA-2v37-7h3g-55p8) and `postcss` (moderate, GHSA-fxqj-rqcc-2cmp), both
transitive under Vite and used only at build time. `npm audit fix` clears both. Server reports 0
vulnerabilities. `express` resolves to 4.22.2, so the `app.get('*')` pattern is safe — it would
break under Express 5's path-to-regexp.

Minor: `server/package-lock.json` is out of sync with `package.json` (the `engines` field is
missing from the lockfile); any `npm install` produces a spurious diff.

## L11 — SQLite history is ephemeral on the Render free plan

`render.yaml` provisions a free-plan web service with no persistent disk, and `server/db.js`
writes to `server/data/leapfrog.db` on the container filesystem. History is wiped on every deploy
and every restart. The README presents history as a durable feature without noting this.

---

## What holds up well

These were checked rather than assumed:

- **Action atomicity.** The reducer clones state before mutating, so an ability that throws
  part-way through resolution discards the whole attempt. Verified byte-identical state after a
  failed Pickpocket into a full hand — the card is not silently consumed.
- **Server authority, for the actions it was designed around.** `ROLL`, `RESOLVE_TURN`,
  `PLAY_ABILITY` and `CHOOSE_CATCHUP_ABILITY` all reject spoofed play correctly ("It is not this
  player's turn", "You do not hold that ability"). C2 is a gap in the action surface, not a
  failure of the model.
- **Rules constants are genuinely centralised**, and all ten ability tiers agree across
  `server/game/abilities.js`, `client/src/lib/abilities.js` and the README table — verified
  programmatically against all three sources.
- **SQL is fully parameterised**; no injection surface in `db.js`.
- **The simulator is honest about its own limits.** The two-metric design, and the comments
  explaining why raw swing was rejected, are better reasoning than most balance tooling carries.
- **The existing fixes are well-reasoned.** The `mkdir` in `db.js` and the `--include=dev` note in
  `render.yaml` both document *why*, not just what.
- Build and lint are clean, and the boustrophedon board maths is correct.

## Suggested order

1. **C1** — one bad packet ends every game on the server. Smallest fix, largest consequence.
2. **C2** — the action allowlist is four lines and closes the authority gap.
3. **H1, H2** — both make a game unfinishable or destroy it outright.
4. **L9** — add `node --test` and lock the above in, before touching M-tier rules behaviour.
5. **M3, M4** — decide what the rules actually are, then align engine, client and README.
6. The rest as convenient.

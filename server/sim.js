import { createInitialState, reducer } from './game/engine.js';
import { ABILITIES, ABILITY_IDS } from './game/abilities.js';
import { IMMUNITY_ZONE_START, BOARD_COLS, GAMBLE_THRESHOLD } from './game/config.js';

// --- CLI args ---------------------------------------------------------

function parseArgs(argv) {
  const args = { games: 500, players: 4 };
  for (const arg of argv) {
    const match = /^--(games|players)=(\d+)$/.exec(arg);
    if (match) args[match[1]] = Number(match[2]);
  }
  return args;
}

const { games: GAME_COUNT, players: PLAYER_COUNT } = parseArgs(process.argv.slice(2));
const MAX_TURNS_PER_GAME = 20000; // safety valve against an unforeseen infinite loop

// --- Bot policy ---------------------------------------------------------
// Simple, uniform heuristics — not a strong AI. Good enough to reveal
// relative ability usage/impact for tuning the tier weights.

function validTargets(state, actorId, { requireHand = false } = {}) {
  return state.players.filter(
    (p) => p.id !== actorId && !p.finished && p.position < IMMUNITY_ZONE_START && (!requireHand || p.hand.length > 0)
  );
}

function leaderOf(players) {
  return players.reduce((best, p) => (p.position > best.position ? p : best));
}

function pickTarget(state, actorId, { preferAheadOf = null, requireHand = false } = {}) {
  let candidates = validTargets(state, actorId, { requireHand });
  if (preferAheadOf != null) {
    const ahead = candidates.filter((p) => p.position > preferAheadOf);
    if (ahead.length > 0) candidates = ahead;
  }
  if (candidates.length === 0) return null;
  return leaderOf(candidates).id;
}

// Returns null to skip playing this turn, or { targetId?, payload? } to play it.
function decide(abilityId, state, playerId) {
  const player = state.players.find((p) => p.id === playerId);
  switch (abilityId) {
    case 'double':
      return {};
    case 'gamble': {
      // Gamble is a desperation card: swapping a +3.5 average roll for a ±row
      // coin flip is only worth it when variance is what you need. Playing it
      // on a coin flip regardless of standing (as this bot used to) measures
      // the misuse, not the card.
      const leader = leaderOf(state.players);
      const behindBy = leader.position - player.position;
      return behindBy > BOARD_COLS ? {} : null;
    }
    case 'block': {
      // A Roadblock only does anything if someone is close enough behind to
      // actually run into it before it expires — dropping one with the field
      // far back, or already past, is a wasted card.
      const chasers = state.players.filter(
        (p) => p.id !== playerId && !p.finished && p.position < player.position && player.position - p.position <= 6
      );
      return chasers.length > 0 ? {} : null;
    }
    case 'hop':
      return {};
    case 'push': {
      const targetId = pickTarget(state, playerId);
      return targetId ? { targetId, payload: { mode: 'back' } } : { payload: { mode: 'forward' } };
    }
    case 'swap': {
      const targetId = pickTarget(state, playerId, { preferAheadOf: player.position });
      return targetId ? { targetId } : null;
    }
    case 'halve': {
      const targetId = pickTarget(state, playerId);
      return targetId ? { targetId } : null;
    }
    case 'steal': {
      const targetId = pickTarget(state, playerId, { requireHand: true });
      return targetId ? { targetId } : null;
    }
    case 'copy': {
      if (!state.lastAbilityPlayed || state.lastAbilityPlayed.id === 'copy') return null;
      return decide(state.lastAbilityPlayed.id, state, playerId);
    }
    default:
      return null;
  }
}

// --- Impact metrics ------------------------------------------------------
//
// Two metrics, because neither alone can rank the whole catalogue:
//
// `relGain` — relative advancement, in spaces, from the point of view of the
//   player who PLAYED the card: `selfDelta - mean(rivalDeltas)`. This is the
//   right shape for a race. Raw |swing| (the old metric) rewarded variance
//   over progress: it scored Gamble highly for moving a pawn 10 spaces
//   without noticing that half those moves are backwards. relGain also
//   correctly ranks Swap above Cut Down — Swap advances *you*, Cut Down only
//   demotes someone else, and only self-advancement crosses the finish line.
//
//   Some effects only materialise later (Double/Gamble alter the pending
//   move; Second Thoughts alters a die already rolled). For those we compute
//   the MARGINAL delta analytically — what the card added over not playing
//   it — rather than snapshotting positions, which would otherwise credit the
//   card with the ordinary roll that was going to happen anyway.
//
// `winLift` — win rate of players who played the card, against the 1/N
//   baseline. This is the only handle on Pickpocket, Roadblock and Second
//   Thoughts, whose whole value is card economy or denial and which are
//   therefore invisible to any position-based measure.

function positionsById(state) {
  return Object.fromEntries(state.players.map((p) => [p.id, p.position]));
}

// relGain from a map of per-player position deltas.
function relGainFromDeltas(deltas, actorId) {
  const rivalIds = Object.keys(deltas).filter((id) => id !== actorId);
  const self = deltas[actorId] ?? 0;
  if (rivalIds.length === 0) return self;
  const rivalMean = rivalIds.reduce((sum, id) => sum + (deltas[id] ?? 0), 0) / rivalIds.length;
  return self - rivalMean;
}

function deltasBetween(before, after) {
  const deltas = {};
  for (const id of Object.keys(before)) deltas[id] = after[id] - before[id];
  return deltas;
}

// A delta map where exactly one player moved — used for the marginal effects.
function singleDelta(state, playerId, amount) {
  const deltas = Object.fromEntries(state.players.map((p) => [p.id, 0]));
  deltas[playerId] = amount;
  return deltas;
}

// --- Stats -------------------------------------------------------------
// Drawn/played counts come straight from the engine's own state.abilityDraws
// / state.abilitiesPlayed logs (authoritative), scanned once per finished
// game.

function newStats(playerCount) {
  const perAbility = {};
  for (const id of ABILITY_IDS) {
    perAbility[id] = {
      drawn: 0,
      played: 0,
      heldAtEnd: 0, // still in hand when the game ended — not the same as "unplayable"
      relGainTotal: 0,
      relGainSamples: 0,
      playedGames: 0, // player-games in which this card was played
      playedWins: 0,
    };
  }
  return {
    gamesPlayed: 0,
    totalTurns: 0,
    winsBySeat: Array(playerCount).fill(0),
    perAbility,
  };
}

function tryPlayAbility(state, playerId, abilityId, targetId, payload, impactLog) {
  const before = positionsById(state);
  let next;
  try {
    next = reducer(state, { type: 'PLAY_ABILITY', playerId, abilityId, targetId, payload });
  } catch {
    return state; // bot's heuristic occasionally guesses an illegal play; just skip it
  }

  // Double, Gamble and Second Thoughts have no immediate positional effect —
  // they change the pending move instead, and are measured marginally at
  // resolve time (Double/Gamble) or from the die delta (Second Thoughts).
  if (abilityId === 'double' || abilityId === 'gamble') return next;

  if (abilityId === 'reroll') {
    // The reroll lands on whoever is currently rolling; its marginal worth is
    // the change in the die they will actually move on.
    const rollerId = next.players[next.turnIndex].id;
    const diceDelta = next.turn.dice - state.turn.dice;
    impactLog.push([abilityId, relGainFromDeltas(singleDelta(next, rollerId, diceDelta), playerId)]);
    return next;
  }

  impactLog.push([abilityId, relGainFromDeltas(deltasBetween(before, positionsById(next)), playerId)]);
  return next;
}

// --- One simulated game --------------------------------------------------

function simulateGame(playerCount, stats) {
  const players = Array.from({ length: playerCount }, (_, i) => ({ id: `p${i}`, name: `Bot${i}` }));
  let state = createInitialState(players);
  const impactLog = []; // [abilityId, relGain] pairs, tallied into stats at the end

  let turns = 0;
  while (state.phase === 'playing' && turns < MAX_TURNS_PER_GAME) {
    turns++;
    const activeId = state.players[state.turnIndex].id;

    // Ability phase: consider each currently-held, non-reaction ability once.
    const queue = [...state.players.find((p) => p.id === activeId).hand];
    for (const abilityId of queue) {
      if (ABILITIES[abilityId].reaction) continue;
      const current = state.players.find((p) => p.id === activeId);
      if (!current.hand.includes(abilityId)) continue;
      const decision = decide(abilityId, state, activeId);
      if (decision) {
        state = tryPlayAbility(state, activeId, abilityId, decision.targetId, decision.payload, impactLog);
      }
    }

    state = reducer(state, { type: 'ROLL', playerId: activeId });

    // Reaction window: active player rerolls their own bad roll; otherwise an
    // opponent holding Second Thoughts may reroll a suspiciously good one.
    const roller = state.players.find((p) => p.id === activeId);
    if (roller.hand.includes('reroll') && state.turn.dice <= 2) {
      state = tryPlayAbility(state, activeId, 'reroll', activeId, undefined, impactLog);
    } else if (state.turn.dice >= 5) {
      const spoiler = state.players.find((p) => p.id !== activeId && p.hand.includes('reroll'));
      if (spoiler) state = tryPlayAbility(state, spoiler.id, 'reroll', activeId, undefined, impactLog);
    }

    // Marginal worth of Double/Gamble: what the card added over the plain move
    // that would have happened anyway (+dice for Double; the fixed ±row swing
    // minus the forgone roll for Gamble).
    const dice = state.turn.dice;
    const marginal = state.turn.doubleActive
      ? ['double', dice]
      : state.turn.gambling
        ? ['gamble', (dice >= GAMBLE_THRESHOLD ? BOARD_COLS : -BOARD_COLS) - dice]
        : null;

    state = reducer(state, { type: 'RESOLVE_TURN', playerId: activeId });

    if (marginal) {
      impactLog.push([marginal[0], relGainFromDeltas(singleDelta(state, activeId, marginal[1]), activeId)]);
    }

    for (const p of state.players) {
      if (p.pendingCatchupChoice) {
        state = reducer(state, {
          type: 'CHOOSE_CATCHUP_ABILITY',
          playerId: p.id,
          chosenAbilityId: p.pendingCatchupChoice[0],
        });
      }
    }
  }

  stats.gamesPlayed++;
  stats.totalTurns += state.turnCount;
  const winner = state.players.find((p) => p.finishRank === 1);
  if (winner) {
    const seat = players.findIndex((p) => p.id === winner.id);
    stats.winsBySeat[seat]++;
  }

  for (const { abilityId } of state.abilityDraws) stats.perAbility[abilityId].drawn++;
  for (const { abilityId } of state.abilitiesPlayed) stats.perAbility[abilityId].played++;
  for (const [abilityId, relGain] of impactLog) {
    stats.perAbility[abilityId].relGainTotal += relGain;
    stats.perAbility[abilityId].relGainSamples++;
  }

  // Cards still in hand at the buzzer. The old "never played" figure lumped
  // these in with genuinely unplayable draws, which is why every ability
  // showed a near-identical ~14%.
  for (const p of state.players) {
    for (const abilityId of p.hand) stats.perAbility[abilityId].heldAtEnd++;
  }

  // Win-rate lift: did playing this card correlate with winning?
  for (const p of state.players) {
    const won = p.finishRank === 1;
    const playedHere = new Set(
      state.abilitiesPlayed.filter((a) => a.playerId === p.id).map((a) => a.abilityId)
    );
    for (const abilityId of playedHere) {
      stats.perAbility[abilityId].playedGames++;
      if (won) stats.perAbility[abilityId].playedWins++;
    }
  }
}

// --- Run + report --------------------------------------------------------

const stats = newStats(PLAYER_COUNT);
for (let i = 0; i < GAME_COUNT; i++) {
  try {
    simulateGame(PLAYER_COUNT, stats);
  } catch (err) {
    console.error(`Game ${i} crashed:`, err.message);
  }
}

console.log(`Leapfrog Balance Simulator`);
console.log(`Players per game: ${PLAYER_COUNT}`);
console.log(`Games simulated: ${stats.gamesPlayed}\n`);

console.log(`Average game length: ${(stats.totalTurns / stats.gamesPlayed).toFixed(1)} turns`);
console.log(`Average turns per player: ${(stats.totalTurns / stats.gamesPlayed / PLAYER_COUNT).toFixed(1)}\n`);

console.log('Win rate by starting position (seat order = turn order):');
stats.winsBySeat.forEach((wins, i) => {
  console.log(`  Seat ${i + 1}: ${((wins / stats.gamesPlayed) * 100).toFixed(1)}%`);
});

const baselineWinPct = 100 / PLAYER_COUNT;

function avgRelGain(s) {
  return s.relGainSamples > 0 ? s.relGainTotal / s.relGainSamples : 0;
}

// Power ranking: sorted by measured impact, so tier inversions are obvious at
// a glance rather than needing to be eyeballed against the tier column.
console.log(`\nPower ranking — sorted by relative gain (baseline win rate ${baselineWinPct.toFixed(1)}%):`);
console.log('  Ability           Tier  Drawn  Played  Play%   RelGain  Win%   Lift');
const ranked = [...ABILITY_IDS].sort(
  (a, b) => avgRelGain(stats.perAbility[b]) - avgRelGain(stats.perAbility[a])
);
for (const id of ranked) {
  const a = ABILITIES[id];
  const s = stats.perAbility[id];
  const playPct = s.drawn > 0 ? ((s.played / s.drawn) * 100).toFixed(1) : '0.0';
  const rel = s.relGainSamples > 0 ? avgRelGain(s).toFixed(1) : 'n/a';
  const winPct = s.playedGames > 0 ? (s.playedWins / s.playedGames) * 100 : null;
  const winStr = winPct === null ? 'n/a' : winPct.toFixed(1);
  const liftStr = winPct === null ? 'n/a' : `${winPct - baselineWinPct >= 0 ? '+' : ''}${(winPct - baselineWinPct).toFixed(1)}`;
  console.log(
    `  ${a.name.padEnd(17)} ★${a.tier}   ${String(s.drawn).padEnd(6)} ${String(s.played).padEnd(7)} ${playPct.padEnd(7)} ${rel.padEnd(8)} ${winStr.padEnd(6)} ${liftStr}`
  );
}

console.log('\nDead draws (drawn but never played, excluding cards still in hand at the buzzer):');
for (const id of ABILITY_IDS) {
  const s = stats.perAbility[id];
  if (s.drawn === 0) continue;
  const unplayable = Math.max(0, s.drawn - s.played - s.heldAtEnd);
  console.log(
    `  ${ABILITIES[id].name.padEnd(17)} ${String(unplayable).padStart(4)} of ${String(s.drawn).padEnd(5)} (${((unplayable / s.drawn) * 100).toFixed(1)}%)   [${s.heldAtEnd} still in hand at end]`
  );
}

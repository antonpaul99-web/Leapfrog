import { createInitialState, reducer } from './game/engine.js';
import { ABILITIES, ABILITY_IDS } from './game/abilities.js';
import { IMMUNITY_ZONE_START } from './game/config.js';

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
const GAMBLE_CHANCE = 0.5;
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
    case 'gamble':
      return Math.random() < GAMBLE_CHANCE ? {} : null;
    case 'block':
      return {};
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

// --- Stats -------------------------------------------------------------
// Drawn/played counts come straight from the engine's own state.abilityDraws
// / state.abilitiesPlayed logs (authoritative), scanned once per finished
// game. Only space-swing needs external before/after position snapshots,
// since the engine doesn't track that itself.

function newStats(playerCount) {
  const perAbility = {};
  for (const id of ABILITY_IDS) perAbility[id] = { drawn: 0, played: 0, swingTotal: 0, swingSamples: 0 };
  return {
    gamesPlayed: 0,
    totalTurns: 0,
    winsBySeat: Array(playerCount).fill(0),
    perAbility,
  };
}

function snapshotPositions(state) {
  return state.players.map((p) => p.position);
}

function swingBetween(before, after) {
  let total = 0;
  for (let i = 0; i < before.length; i++) total += Math.abs(after[i] - before[i]);
  return total;
}

function tryPlayAbility(state, playerId, abilityId, targetId, payload, swingLog) {
  const before = snapshotPositions(state);
  let next;
  try {
    next = reducer(state, { type: 'PLAY_ABILITY', playerId, abilityId, targetId, payload });
  } catch {
    return state; // bot's heuristic occasionally guesses an illegal play; just skip it
  }
  if (abilityId !== 'double' && abilityId !== 'gamble') {
    swingLog.push([abilityId, swingBetween(before, snapshotPositions(next))]);
  }
  return next;
}

// --- One simulated game --------------------------------------------------

function simulateGame(playerCount, stats) {
  const players = Array.from({ length: playerCount }, (_, i) => ({ id: `p${i}`, name: `Bot${i}` }));
  let state = createInitialState(players);
  const swingLog = []; // [abilityId, swing] pairs, tallied into stats at the end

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
        state = tryPlayAbility(state, activeId, abilityId, decision.targetId, decision.payload, swingLog);
      }
    }

    state = reducer(state, { type: 'ROLL', playerId: activeId });

    // Reaction window: active player rerolls their own bad roll; otherwise an
    // opponent holding Second Thoughts may reroll a suspiciously good one.
    const roller = state.players.find((p) => p.id === activeId);
    if (roller.hand.includes('reroll') && state.turn.dice <= 2) {
      state = tryPlayAbility(state, activeId, 'reroll', activeId, undefined, swingLog);
    } else if (state.turn.dice >= 5) {
      const spoiler = state.players.find((p) => p.id !== activeId && p.hand.includes('reroll'));
      if (spoiler) state = tryPlayAbility(state, spoiler.id, 'reroll', activeId, undefined, swingLog);
    }

    const doubleOrGamble = state.turn.doubleActive ? 'double' : state.turn.gambling ? 'gamble' : null;
    const beforeResolvePositions = snapshotPositions(state);

    state = reducer(state, { type: 'RESOLVE_TURN', playerId: activeId });

    if (doubleOrGamble) {
      swingLog.push([doubleOrGamble, swingBetween(beforeResolvePositions, snapshotPositions(state))]);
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
  for (const [abilityId, swing] of swingLog) {
    stats.perAbility[abilityId].swingTotal += swing;
    stats.perAbility[abilityId].swingSamples++;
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

console.log(`Average game length: ${(stats.totalTurns / stats.gamesPlayed).toFixed(1)} turns\n`);

console.log('Win rate by starting position (seat order = turn order):');
stats.winsBySeat.forEach((wins, i) => {
  console.log(`  Seat ${i + 1}: ${((wins / stats.gamesPlayed) * 100).toFixed(1)}%`);
});

console.log('\nAbility performance (draw weight = 6 - tier, higher tier = rarer):');
console.log('  Ability           Tier  Drawn  Played  Play%   Avg Swing');
for (const id of [...ABILITY_IDS].sort((a, b) => ABILITIES[b].tier - ABILITIES[a].tier)) {
  const a = ABILITIES[id];
  const s = stats.perAbility[id];
  const playPct = s.drawn > 0 ? ((s.played / s.drawn) * 100).toFixed(1) : '0.0';
  const avgSwing = s.swingSamples > 0 ? (s.swingTotal / s.swingSamples).toFixed(1) : 'n/a';
  console.log(
    `  ${a.name.padEnd(17)} ★${a.tier}   ${String(s.drawn).padEnd(6)} ${String(s.played).padEnd(7)} ${playPct.padEnd(7)} ${avgSwing}`
  );
}

console.log('\nNever played (drawn but never successfully played):');
for (const id of ABILITY_IDS) {
  const s = stats.perAbility[id];
  const neverPlayed = s.drawn - s.played;
  if (s.drawn > 0) {
    console.log(`  ${ABILITIES[id].name}: ${neverPlayed} of ${s.drawn} draws (${((neverPlayed / s.drawn) * 100).toFixed(1)}%)`);
  }
}

import { TRACK_LENGTH } from './config.js';

export function rollDie() {
  return 1 + Math.floor(Math.random() * 6);
}

export function pushLog(state, message) {
  state.log.push(message);
  if (state.log.length > 200) state.log.shift();
}

export function playerName(state, playerId) {
  return state.players.find((p) => p.id === playerId)?.name ?? 'Someone';
}

// Applies positional movement: overshoot bounce-back (forward only), floor
// at 0 (backward only), roadblock stop-short (forward only), and win
// detection. Checkpoint crossing / catch-up is intentionally NOT handled
// here — it's specific to the main per-turn move and lives in engine.js,
// to avoid this shared helper needing to know about the ability catalog.
export function applyMovement(state, player, delta) {
  let target = player.position + delta;

  if (delta > 0 && target > TRACK_LENGTH) {
    target = TRACK_LENGTH - (target - TRACK_LENGTH);
  } else if (delta < 0) {
    target = Math.max(0, target);
  }

  if (delta > 0) {
    const blockers = state.blockedSpaces.filter(
      (b) => b.ownerId !== player.id && b.expiresAtTurnCount > state.turnCount && b.space > player.position && b.space <= target
    );
    if (blockers.length > 0) {
      const blockingSpace = Math.min(...blockers.map((b) => b.space));
      target = blockingSpace - 1;
      pushLog(state, `${player.name} is stopped short by a roadblock at space ${blockingSpace}`);
    }
  }

  player.position = target;

  if (target === TRACK_LENGTH && !player.finished) {
    player.finished = true;
    player.finishRank = state.players.filter((p) => p.finished).length;
    pushLog(state, `${player.name} finishes in place ${player.finishRank}!`);
  }
}

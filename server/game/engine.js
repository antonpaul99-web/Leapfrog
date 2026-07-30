import { HAND_SIZE, CHECKPOINTS, BOARD_COLS, GAMBLE_THRESHOLD } from './config.js';
import { rollDie, pushLog, applyMovement } from './helpers.js';
import { ABILITIES, drawWeightedAbility } from './abilities.js';

function activePlayer(state) {
  return state.players[state.turnIndex];
}

function assertActingPlayer(state, playerId) {
  if (state.phase !== 'playing') {
    throw new Error('Game is not in progress');
  }
  const active = activePlayer(state);
  if (!active || active.id !== playerId) {
    throw new Error("It is not this player's turn");
  }
  return active;
}

function recordDraw(state, playerId, abilityId) {
  state.abilityDraws.push({ playerId, abilityId });
}

function drawAbility(state, player) {
  if (player.hand.length >= HAND_SIZE) {
    pushLog(state, `${player.name}'s hand is full — the draw is wasted`);
    return;
  }
  const id = drawWeightedAbility();
  player.hand.push(id);
  recordDraw(state, player.id, id);
  pushLog(state, `${player.name} draws ${ABILITIES[id].name}`);
}

function triggerCatchupDraw(state, player) {
  if (player.hand.length >= HAND_SIZE) {
    pushLog(state, `${player.name} is in last place but their hand is full — no catch-up draw`);
    return;
  }
  const a = drawWeightedAbility();
  const b = drawWeightedAbility();
  recordDraw(state, player.id, a);
  recordDraw(state, player.id, b);
  player.pendingCatchupChoice = [a, b];
  pushLog(state, `${player.name} is in last place and draws two abilities to choose from`);
}

function handleCheckpointCrossing(state, player) {
  pushLog(state, `${player.name} crosses a checkpoint`);
  const minPosition = Math.min(...state.players.map((p) => p.position));
  if (player.position === minPosition) {
    triggerCatchupDraw(state, player);
  } else {
    drawAbility(state, player);
  }
}

function updateLeadTracking(state) {
  const maxPosition = Math.max(...state.players.map((p) => p.position));
  const leaders = state.players.filter((p) => p.position === maxPosition);
  const soleLeaderId = leaders.length === 1 ? leaders[0].id : null;

  if (soleLeaderId && soleLeaderId === state.currentLeadStreak.leaderId) {
    state.currentLeadStreak.length += 1;
  } else if (soleLeaderId) {
    state.currentLeadStreak = { leaderId: soleLeaderId, length: 1 };
  } else {
    state.currentLeadStreak = { leaderId: null, length: 0 };
  }

  if (soleLeaderId) {
    const best = state.longestLead[soleLeaderId] || 0;
    if (state.currentLeadStreak.length > best) {
      state.longestLead[soleLeaderId] = state.currentLeadStreak.length;
    }
  }
}

function advanceTurn(state) {
  state.turn = { dice: null, doubleActive: false, gambling: false };
  if (state.players.every((p) => p.finished)) {
    state.phase = 'finished';
    return;
  }
  const n = state.players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (state.turnIndex + step) % n;
    const candidate = state.players[idx];
    if (!candidate.finished && candidate.connected) {
      state.turnIndex = idx;
      return;
    }
  }
  // No eligible player right now (all finished or disconnected) — leave
  // turnIndex as-is; the game resumes once someone reconnects.
}

function handleRoll(state, action) {
  const player = assertActingPlayer(state, action.playerId);
  if (state.turn.dice !== null) {
    throw new Error('Already rolled this turn');
  }
  state.turn.dice = rollDie();
  pushLog(state, `${player.name} rolls ${state.turn.dice}`);
}

function handleResolveTurn(state, action) {
  const player = assertActingPlayer(state, action.playerId);
  if (state.turn.dice === null) {
    throw new Error('Roll before resolving your turn');
  }

  const oldPosition = player.position;
  let delta;
  if (state.turn.gambling) {
    const paysOff = state.turn.dice >= GAMBLE_THRESHOLD;
    delta = paysOff ? BOARD_COLS : -BOARD_COLS;
    pushLog(state, `${player.name}'s gamble ${paysOff ? 'pays off' : 'backfires'} (rolled ${state.turn.dice})`);
  } else {
    delta = state.turn.doubleActive ? state.turn.dice * 2 : state.turn.dice;
  }

  applyMovement(state, player, delta);
  pushLog(state, `${player.name} moves ${delta >= 0 ? '+' : ''}${delta} to space ${player.position}`);

  if (delta > 0) {
    for (const checkpoint of CHECKPOINTS) {
      if (oldPosition < checkpoint && player.position >= checkpoint) {
        handleCheckpointCrossing(state, player);
      }
    }
  }

  state.turnCount += 1;
  updateLeadTracking(state);
  advanceTurn(state);
}

function handlePlayAbility(state, action) {
  const { playerId, abilityId, targetId, payload } = action;
  const player = state.players.find((p) => p.id === playerId);
  if (!player) {
    throw new Error('Player not found');
  }
  const handIndex = player.hand.indexOf(abilityId);
  if (handIndex === -1) {
    throw new Error('You do not hold that ability');
  }
  const ability = ABILITIES[abilityId];
  if (!ability) {
    throw new Error('Unknown ability');
  }

  if (ability.reaction) {
    if (state.phase !== 'playing') {
      throw new Error('Game is not in progress');
    }
    if (player.finished) {
      throw new Error('You have already finished and cannot play abilities');
    }
  } else {
    const active = activePlayer(state);
    if (state.phase !== 'playing' || !active || active.id !== playerId) {
      throw new Error("It is not this player's turn");
    }
  }

  const previousAbility = state.lastAbilityPlayed;
  const beforePositions = Object.fromEntries(state.players.map((p) => [p.id, p.position]));
  player.hand.splice(handIndex, 1);
  state.lastAbilityPlayed = { id: abilityId, targetId: targetId ?? null };
  ability.resolve(state, playerId, targetId, payload, drawAbility, previousAbility);

  const deltas = {};
  for (const p of state.players) {
    const delta = p.position - beforePositions[p.id];
    if (delta !== 0) deltas[p.id] = delta;
  }
  state.abilitiesPlayed.push({ playerId, abilityId, targetId: targetId ?? null, deltas });
}

function handleChooseCatchupAbility(state, action) {
  const player = state.players.find((p) => p.id === action.playerId);
  if (!player) {
    throw new Error('Player not found');
  }
  if (!player.pendingCatchupChoice) {
    throw new Error('No catch-up choice is pending');
  }
  if (!player.pendingCatchupChoice.includes(action.chosenAbilityId)) {
    throw new Error('That ability was not offered');
  }
  player.pendingCatchupChoice = null;
  if (player.hand.length >= HAND_SIZE) {
    pushLog(state, `${player.name}'s hand filled up before they could choose — the catch-up draw is wasted`);
    return;
  }
  player.hand.push(action.chosenAbilityId);
  pushLog(state, `${player.name} keeps ${ABILITIES[action.chosenAbilityId].name} from their catch-up draw`);
}

function handleSetConnected(state, action) {
  const player = state.players.find((p) => p.id === action.playerId);
  if (!player) {
    throw new Error('Player not found in this game');
  }
  player.connected = action.connected;
}

function handleForfeitTurn(state, action) {
  const active = activePlayer(state);
  if (state.phase !== 'playing' || !active || active.id !== action.playerId) {
    throw new Error("Cannot forfeit: not this player's turn");
  }
  pushLog(state, `${active.name} timed out and forfeits this turn`);
  state.turnCount += 1;
  updateLeadTracking(state);
  advanceTurn(state);
}

// Transplants a disconnected player's identity onto a new socket id, so
// someone who dropped mid-game can rejoin with the same name and reclaim
// their pawn, hand, and position rather than being locked out permanently.
// Historical records (abilityDraws, abilitiesPlayed, longestLead) are keyed
// by player id at the time they happened, so they're relabelled too —
// otherwise a reconnected player's Results-screen stats would silently
// undercount everything from before they reconnected.
function handleReclaimPlayer(state, action) {
  const { oldPlayerId, newPlayerId } = action;
  const player = state.players.find((p) => p.id === oldPlayerId);
  if (!player) {
    throw new Error('No disconnected player to reclaim');
  }
  if (player.connected) {
    throw new Error('That player is not disconnected');
  }
  player.id = newPlayerId;
  player.connected = true;

  for (const draw of state.abilityDraws) {
    if (draw.playerId === oldPlayerId) draw.playerId = newPlayerId;
  }
  for (const play of state.abilitiesPlayed) {
    if (play.playerId === oldPlayerId) play.playerId = newPlayerId;
    if (play.targetId === oldPlayerId) play.targetId = newPlayerId;
    if (play.deltas && oldPlayerId in play.deltas) {
      play.deltas[newPlayerId] = play.deltas[oldPlayerId];
      delete play.deltas[oldPlayerId];
    }
  }
  if (oldPlayerId in state.longestLead) {
    state.longestLead[newPlayerId] = state.longestLead[oldPlayerId];
    delete state.longestLead[oldPlayerId];
  }
  if (state.currentLeadStreak.leaderId === oldPlayerId) {
    state.currentLeadStreak.leaderId = newPlayerId;
  }
  if (state.lastAbilityPlayed?.targetId === oldPlayerId) {
    state.lastAbilityPlayed.targetId = newPlayerId;
  }

  pushLog(state, `${player.name} reconnects and reclaims their pawn`);
}

const HANDLERS = {
  ROLL: handleRoll,
  RESOLVE_TURN: handleResolveTurn,
  PLAY_ABILITY: handlePlayAbility,
  CHOOSE_CATCHUP_ABILITY: handleChooseCatchupAbility,
  SET_CONNECTED: handleSetConnected,
  FORFEIT_TURN: handleForfeitTurn,
  RECLAIM_PLAYER: handleReclaimPlayer,
};

export function createInitialState(playersInput) {
  const dealtAbilities = playersInput.map(() => drawWeightedAbility());
  const players = playersInput.map((p, i) => ({
    id: p.id,
    name: p.name,
    position: 0,
    connected: true,
    finished: false,
    finishRank: null,
    hand: [dealtAbilities[i]],
    pendingCatchupChoice: null,
  }));
  const state = {
    players,
    turnIndex: 0,
    turn: { dice: null, doubleActive: false, gambling: false },
    phase: 'playing',
    log: [`Game started with ${players.map((p) => p.name).join(', ')}`],
    lastAbilityPlayed: null,
    blockedSpaces: [],
    turnCount: 0,
    abilityDraws: [],
    abilitiesPlayed: [],
    longestLead: {},
    currentLeadStreak: { leaderId: null, length: 0 },
  };
  players.forEach((p, i) => recordDraw(state, p.id, dealtAbilities[i]));
  return state;
}

export function reducer(state, action) {
  const handler = HANDLERS[action.type];
  if (!handler) {
    throw new Error(`Unknown action type: ${action.type}`);
  }
  const next = structuredClone(state);
  handler(next, action);
  return next;
}

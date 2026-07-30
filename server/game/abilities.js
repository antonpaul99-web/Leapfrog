import { HAND_SIZE, IMMUNITY_ZONE_START, BLOCK_DURATION_ROUNDS } from './config.js';
import { applyMovement, pushLog, playerName, rollDie } from './helpers.js';

function requireOtherPlayer(state, actorId, targetId) {
  const target = state.players.find((p) => p.id === targetId);
  if (!target) {
    throw new Error('Target not found');
  }
  if (targetId === actorId) {
    throw new Error('Cannot target yourself with this ability');
  }
  if (target.finished) {
    throw new Error(`${target.name} has already finished and cannot be targeted`);
  }
  if (target.position >= IMMUNITY_ZONE_START) {
    throw new Error(`${target.name} is in the immunity zone and cannot be targeted`);
  }
  return target;
}

export const ABILITIES = {
  swap: {
    id: 'swap',
    name: 'Swap Places',
    tier: 5,
    reaction: false,
    needsTarget: true,
    resolve(state, playerId, targetId) {
      const actor = state.players.find((p) => p.id === playerId);
      const target = requireOtherPlayer(state, playerId, targetId);
      const temp = actor.position;
      actor.position = target.position;
      target.position = temp;
      pushLog(state, `${actor.name} swaps places with ${target.name}`);
    },
  },

  halve: {
    id: 'halve',
    name: 'Cut Down',
    tier: 4,
    reaction: false,
    needsTarget: true,
    resolve(state, playerId, targetId) {
      const target = requireOtherPlayer(state, playerId, targetId);
      const newPosition = Math.floor(target.position / 2);
      target.position = newPosition;
      pushLog(state, `${playerName(state, playerId)} cuts ${target.name} down to space ${newPosition}`);
    },
  },

  double: {
    id: 'double',
    name: 'Double Roll',
    tier: 3,
    reaction: false,
    needsTarget: false,
    resolve(state, playerId) {
      if (state.turn.dice !== null) {
        throw new Error('Double Roll must be played before rolling');
      }
      state.turn.doubleActive = true;
      pushLog(state, `${playerName(state, playerId)} plays Double Roll — this turn's move will be doubled`);
    },
  },

  steal: {
    id: 'steal',
    name: 'Pickpocket',
    // Was ★3. Measures at the baseline win rate with zero relative gain —
    // card economy is worth something, but not premium-rarity something.
    tier: 2,
    reaction: false,
    needsTarget: true,
    resolve(state, playerId, targetId) {
      const actor = state.players.find((p) => p.id === playerId);
      const target = requireOtherPlayer(state, playerId, targetId);
      if (target.hand.length === 0) {
        throw new Error(`${target.name} has no abilities to steal`);
      }
      if (actor.hand.length >= HAND_SIZE) {
        throw new Error('Your hand is full');
      }
      const idx = Math.floor(Math.random() * target.hand.length);
      const [stolen] = target.hand.splice(idx, 1);
      actor.hand.push(stolen);
      pushLog(state, `${actor.name} pickpockets an ability from ${target.name}`);
    },
  },

  block: {
    id: 'block',
    name: 'Roadblock',
    // Was ★3. Played well (only when a chaser is actually in range) it lands
    // at the baseline win rate — a fair denial card, but not a rare one.
    tier: 2,
    reaction: false,
    needsTarget: false,
    resolve(state, playerId) {
      const actor = state.players.find((p) => p.id === playerId);
      state.blockedSpaces.push({
        space: actor.position,
        ownerId: playerId,
        expiresAtTurnCount: state.turnCount + BLOCK_DURATION_ROUNDS * state.players.length,
      });
      pushLog(state, `${actor.name} drops a Roadblock at space ${actor.position}`);
    },
  },

  push: {
    id: 'push',
    name: 'Shove',
    // Was ★2, but measures identically to Hop and Second Thoughts (relative
    // gain 1.0), both of which are ★1.
    tier: 1,
    reaction: false,
    needsTarget: false, // only needed when payload.mode === 'back'
    resolve(state, playerId, targetId, payload) {
      const actor = state.players.find((p) => p.id === playerId);
      const mode = payload?.mode;
      if (mode === 'forward') {
        applyMovement(state, actor, 2);
        pushLog(state, `${actor.name} shoves forward 2 spaces`);
      } else if (mode === 'back') {
        const target = requireOtherPlayer(state, playerId, targetId);
        applyMovement(state, target, -3);
        pushLog(state, `${actor.name} shoves ${target.name} back 3 spaces`);
      } else {
        throw new Error('Shove requires payload.mode of "forward" or "back"');
      }
    },
  },

  gamble: {
    id: 'gamble',
    name: 'Gamble',
    // Was ★2. Even with the threshold corrected to break even, this is a
    // variance tool rather than a value one — you play it to change the shape
    // of the race, not to gain ground. That belongs at common rarity.
    tier: 1,
    reaction: false,
    needsTarget: false,
    resolve(state, playerId) {
      if (state.turn.dice !== null) {
        throw new Error('Gamble must be declared before rolling');
      }
      state.turn.gambling = true;
      pushLog(state, `${playerName(state, playerId)} declares Gamble!`);
    },
  },

  copy: {
    id: 'copy',
    name: 'Mimic',
    tier: 2,
    reaction: false,
    needsTarget: false, // may need one depending on the copied ability
    resolve(state, playerId, targetId, payload, drawAbility, previousAbility) {
      if (!previousAbility) {
        throw new Error('Nothing has been played yet to copy');
      }
      const copied = ABILITIES[previousAbility.id];
      if (!copied || copied.id === 'copy') {
        throw new Error('Cannot copy that');
      }
      if (copied.reaction) {
        throw new Error('Cannot mimic a reaction ability');
      }
      copied.resolve(state, playerId, targetId, payload, drawAbility);
      pushLog(state, `${playerName(state, playerId)} mimics ${copied.name}`);
      state.lastAbilityPlayed = { id: copied.id, targetId: targetId ?? null };
    },
  },

  hop: {
    id: 'hop',
    name: 'Hop',
    tier: 1,
    reaction: false,
    needsTarget: false,
    resolve(state, playerId, _targetId, _payload, drawAbility) {
      const actor = state.players.find((p) => p.id === playerId);
      applyMovement(state, actor, 1);
      pushLog(state, `${actor.name} hops forward 1 space`);
      drawAbility(state, actor);
    },
  },

  reroll: {
    id: 'reroll',
    name: 'Second Thoughts',
    tier: 1,
    reaction: true,
    needsTarget: true,
    resolve(state, playerId, targetId) {
      const target = state.players.find((p) => p.id === targetId);
      if (!target) {
        throw new Error('Target not found');
      }
      const active = state.players[state.turnIndex];
      if (!active || target.id !== active.id) {
        throw new Error('Second Thoughts can only target the player who is currently rolling');
      }
      if (state.turn.dice === null) {
        throw new Error('Nothing to reroll right now');
      }
      const fresh = rollDie();
      state.turn.dice = fresh;
      pushLog(state, `${playerName(state, playerId)} forces ${target.name} to reroll — new roll: ${fresh}`);
    },
  },
};

export const ABILITY_IDS = Object.keys(ABILITIES);

export function drawWeightedAbility() {
  const weights = ABILITY_IDS.map((id) => 6 - ABILITIES[id].tier);
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  let roll = Math.random() * totalWeight;
  for (let i = 0; i < ABILITY_IDS.length; i++) {
    roll -= weights[i];
    if (roll < 0) return ABILITY_IDS[i];
  }
  return ABILITY_IDS[ABILITY_IDS.length - 1];
}
